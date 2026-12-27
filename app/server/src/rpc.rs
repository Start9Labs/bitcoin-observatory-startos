//! JSON-RPC over plain HTTP, authenticated with Bitcoin's cookie file.

use std::{
    path::PathBuf,
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use axum::{
    body::Bytes,
    http::{HeaderValue, Request, StatusCode, Uri, header},
};
use base64::{Engine, prelude::BASE64_STANDARD};
use http_body_util::{BodyExt, Full};
use hyper_util::{
    client::legacy::{Client, connect::HttpConnector},
    rt::{TokioExecutor, TokioTimer},
};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json, value::RawValue};

const TIMEOUT: Duration = Duration::from_secs(30);
const WARMUP: i64 = -28;

#[derive(Clone, Debug, PartialEq)]
pub enum RpcError {
    /// No node to talk to yet: absent, starting, or warming up.
    Offline(String),
    /// A node that is there but cannot be used.
    Failed(String),
    /// The node's answer to this one call.
    Node { code: i64, message: String },
}

impl std::fmt::Display for RpcError {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        match self {
            Self::Offline(message) | Self::Failed(message) => f.write_str(message),
            Self::Node { code, message } => write!(f, "{message} ({code})"),
        }
    }
}

pub type RpcResult<T> = Result<T, RpcError>;

/// Turns the node's refusal of one call into `None`; losing the node is still an error.
pub fn optional<T>(result: RpcResult<T>) -> RpcResult<Option<T>> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(RpcError::Node { .. }) => Ok(None),
        Err(e) => Err(e),
    }
}

#[derive(Deserialize)]
struct Reply<'a> {
    #[serde(default, borrow)]
    result: Option<&'a RawValue>,
    #[serde(default)]
    error: Option<ReplyError>,
    #[serde(default)]
    id: Value,
}

#[derive(Deserialize)]
struct ReplyError {
    code: i64,
    message: String,
}

impl Reply<'_> {
    fn decode<T: DeserializeOwned>(&self) -> RpcResult<T> {
        match &self.error {
            Some(e) if e.code == WARMUP => Err(RpcError::Offline(e.message.clone())),
            Some(e) => Err(RpcError::Node {
                code: e.code,
                message: e.message.clone(),
            }),
            None => serde_json::from_str(self.result.map_or("null", RawValue::get)).map_err(|e| {
                RpcError::Node {
                    code: 0,
                    message: format!("Unexpected answer from Bitcoin: {e}"),
                }
            }),
        }
    }
}

pub struct Rpc {
    url: Option<Uri>,
    cookie_file: PathBuf,
    http: Client<HttpConnector, Full<Bytes>>,
    auth: Mutex<Option<HeaderValue>>,
    batches: AtomicBool,
}

impl Rpc {
    pub fn new(url: Option<Uri>, cookie_file: PathBuf) -> Self {
        let mut connector = HttpConnector::new();
        connector.set_connect_timeout(Some(Duration::from_secs(5)));
        Self {
            url,
            cookie_file,
            http: Client::builder(TokioExecutor::new())
                .pool_timer(TokioTimer::new())
                // bitcoind closes a connection idle for 30 s.
                .pool_idle_timeout(Duration::from_secs(10))
                .build(connector),
            auth: Mutex::new(None),
            batches: AtomicBool::new(true),
        }
    }

    pub async fn call<T: DeserializeOwned>(&self, method: &str, params: Value) -> RpcResult<T> {
        let (status, body) = self.post(&request(0, method, &params)).await?;
        serde_json::from_slice::<Reply>(&body)
            .map_err(|_| not_json_rpc(status))?
            .decode()
    }

    /// One method over many parameter lists, answered in order.
    pub async fn call_many<T: DeserializeOwned>(
        &self,
        method: &str,
        params: &[Value],
    ) -> RpcResult<Vec<T>> {
        self.call_each(method, params).await?.into_iter().collect()
    }

    /// As `call_many`, where the node may refuse some of the calls.
    pub async fn call_each<T: DeserializeOwned>(
        &self,
        method: &str,
        params: &[Value],
    ) -> RpcResult<Vec<RpcResult<T>>> {
        let batched = self.batches.load(Ordering::Relaxed);
        if batched {
            match self.call_batch(method, params).await {
                Err(RpcError::Offline(_)) => {}
                done => return done,
            }
        }
        let mut results = Vec::with_capacity(params.len());
        for params in params {
            match self.call(method, params.clone()).await {
                Err(e @ (RpcError::Offline(_) | RpcError::Failed(_))) => return Err(e),
                answer => results.push(answer),
            }
            if batched && self.batches.swap(false, Ordering::Relaxed) {
                eprintln!("batched RPC requests are refused; sending them one at a time");
            }
        }
        Ok(results)
    }

    async fn call_batch<T: DeserializeOwned>(
        &self,
        method: &str,
        params: &[Value],
    ) -> RpcResult<Vec<RpcResult<T>>> {
        let requests = params.iter().enumerate();
        let (status, body) = self
            .post(&requests.map(|(id, p)| request(id, method, p)).collect())
            .await?;
        let mut replies: Vec<Reply> =
            serde_json::from_slice(&body).map_err(|_| not_json_rpc(status))?;
        replies.sort_by_key(|reply| reply.id.as_u64());
        if replies.len() != params.len() {
            return Err(not_json_rpc(status));
        }
        Ok(replies.iter().map(Reply::decode).collect())
    }

    async fn post(&self, body: &Value) -> RpcResult<(StatusCode, Bytes)> {
        let url = self
            .url
            .as_ref()
            .ok_or_else(|| RpcError::Offline("Bitcoin is not installed".into()))?;
        let body = Bytes::from(body.to_string());
        let mut failure = RpcError::Offline("Cannot reach Bitcoin".into());
        for _ in 0..2 {
            let request = Request::post(url)
                .header(header::AUTHORIZATION, self.auth()?)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Full::new(body.clone()))
                .unwrap();
            let exchange = async {
                let response = self.http.request(request).await.ok()?;
                let status = response.status();
                Some((
                    status,
                    response.into_body().collect().await.ok()?.to_bytes(),
                ))
            };
            match tokio::time::timeout(TIMEOUT, exchange).await {
                Err(_) => return Err(RpcError::Failed("Bitcoin is not answering".into())),
                Ok(Some((StatusCode::UNAUTHORIZED, _))) => {
                    failure = RpcError::Failed("Bitcoin refused the RPC credentials".into());
                }
                Ok(Some(answer)) => return Ok(answer),
                Ok(None) => failure = RpcError::Offline("Cannot reach Bitcoin".into()),
            }
            *self.auth.lock().unwrap() = None;
        }
        Err(failure)
    }

    fn auth(&self) -> RpcResult<HeaderValue> {
        let mut auth = self.auth.lock().unwrap();
        if auth.is_none() {
            let cookie = std::fs::read_to_string(&self.cookie_file).map_err(|_| {
                RpcError::Offline("Waiting for Bitcoin to create its RPC credentials".into())
            })?;
            *auth = format!("Basic {}", BASE64_STANDARD.encode(cookie.trim()))
                .parse()
                .ok();
        }
        Ok(auth.clone().unwrap())
    }
}

fn request(id: usize, method: &str, params: &Value) -> Value {
    json!({ "jsonrpc": "1.0", "id": id, "method": method, "params": params })
}

fn not_json_rpc(status: StatusCode) -> RpcError {
    RpcError::Offline(format!("Cannot reach Bitcoin (HTTP {})", status.as_u16()))
}
