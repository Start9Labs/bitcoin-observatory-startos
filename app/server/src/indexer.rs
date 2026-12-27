//! Address lookup: a client of the Electrum protocol, and what it makes of an address.

use std::{
    fmt, io,
    sync::{
        Arc, Mutex as SyncMutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json, value::RawValue};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::TcpStream,
    sync::{Mutex, OwnedMutexGuard},
    time::{Instant, timeout},
};

use crate::{address::Address, api::*, state::App};

/// For a connection, a greeting or a ping, which only a busy server delays.
const PROMPT: Duration = Duration::from_secs(if cfg!(test) { 1 } else { 10 });
/// For all of one address.
const LOOKUP_TIMEOUT: Duration = Duration::from_secs(if cfg!(test) { 2 } else { 30 });
/// About 150,000 transactions.
const MAX_ANSWER: u64 = 16 << 20;
const MAX_HISTORY: usize = 500;
const MAX_HEIGHTS: usize = 5000;
/// Long enough for a search and the detail that follows it to be one lookup.
const KEPT: Duration = Duration::from_secs(10);
const CHECK: Duration = Duration::from_secs(if cfg!(test) { 1 } else { 15 });
const PING: Duration = Duration::from_secs(60);

#[derive(Clone, Debug, PartialEq)]
pub enum IndexerError {
    Off,
    Unreachable,
    Syncing,
    /// The server, by name, ran out of time on an address.
    Slow(String),
    Busy,
    TooMuchHistory,
    Refused(String),
}

impl fmt::Display for IndexerError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str(match self {
            Self::Off => {
                "Address lookup is off. Turn it on with the Address Lookup action in StartOS."
            }
            Self::Unreachable => {
                "The Electrum server cannot be reached. It may still be starting or syncing."
            }
            Self::Syncing => "The Electrum server is still building its index.",
            Self::Slow(name) => {
                return write!(
                    f,
                    "This address has too much history for {name} to answer in time."
                );
            }
            Self::Busy => {
                "The Electrum server is still busy with an earlier lookup. Try again shortly."
            }
            Self::TooMuchHistory => "This address has too much history to look up.",
            Self::Refused(message) => {
                return write!(f, "The Electrum server could not answer: {message}");
            }
        })
    }
}

type IndexerResult<T> = Result<T, IndexerError>;

#[derive(Deserialize)]
struct Reply<'a> {
    #[serde(default)]
    id: Value,
    #[serde(default, borrow)]
    result: Option<&'a RawValue>,
    #[serde(default)]
    error: Option<ReplyError>,
}

#[derive(Deserialize)]
struct ReplyError {
    message: String,
}

impl From<ReplyError> for IndexerError {
    fn from(error: ReplyError) -> Self {
        let message = error.message.to_lowercase();
        if message.contains("unavailable index") {
            Self::Syncing
        } else if ["exceeds max history", "index entries", "too large"]
            .iter()
            .any(|words| message.contains(words))
        {
            Self::TooMuchHistory
        } else {
            Self::Refused(error.message)
        }
    }
}

#[derive(Deserialize)]
struct Balance {
    confirmed: u64,
    unconfirmed: i64,
}

#[derive(Deserialize)]
struct HistoryItem {
    tx_hash: String,
    /// 0 or -1 in the mempool.
    height: i64,
}

#[derive(Deserialize)]
struct FirstUse {
    /// 0 in the mempool.
    height: i64,
}

struct Connection {
    stream: BufReader<TcpStream>,
    requests: u64,
    /// Set once the stream can carry no further call.
    broken: bool,
}

impl Connection {
    /// The connection, and the name the server gives itself.
    async fn greet(stream: TcpStream) -> IndexerResult<(Self, String)> {
        let mut connection = Self {
            stream: BufReader::new(stream),
            requests: 0,
            broken: false,
        };
        let (name, _): (String, String) = connection
            .call("server.version", json!(["bitcoin-observatory", "1.4"]))
            .await?;
        Ok((connection, name))
    }

    async fn call<T: DeserializeOwned>(&mut self, method: &str, params: Value) -> IndexerResult<T> {
        self.requests += 1;
        let id = self.requests;
        let request = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
        let answer = self
            .exchange(id, format!("{request}\n"))
            .await
            .map_err(|e| {
                self.broken = true;
                match e.kind() {
                    io::ErrorKind::FileTooLarge => IndexerError::TooMuchHistory,
                    _ => IndexerError::Unreachable,
                }
            })?;
        let unexpected =
            |e: serde_json::Error| IndexerError::Refused(format!("unexpected answer, {e}"));
        let reply: Reply = serde_json::from_slice(&answer).map_err(unexpected)?;
        match reply.error {
            Some(error) => Err(error.into()),
            None => {
                serde_json::from_str(reply.result.map_or("null", RawValue::get)).map_err(unexpected)
            }
        }
    }

    /// Electrs keeps a subscribed script's status, and answers for it from that; for any other
    /// it computes the status again at every call.
    async fn look_up(&mut self, script_hash: &str) -> IndexerResult<(Balance, Vec<HistoryItem>)> {
        let script = json!([script_hash]);
        let _: Value = self
            .call("blockchain.scripthash.subscribe", script.clone())
            .await?;
        let found = self.look_up_subscribed(&script).await;
        let unsubscribed: IndexerResult<Value> =
            self.call("blockchain.scripthash.unsubscribe", script).await;
        // Closing the connection is the other way to end a subscription.
        self.broken |= unsubscribed.is_err();
        found
    }

    async fn look_up_subscribed(
        &mut self,
        script: &Value,
    ) -> IndexerResult<(Balance, Vec<HistoryItem>)> {
        let history: Vec<HistoryItem> = self
            .call("blockchain.scripthash.get_history", script.clone())
            .await?;
        // Past its limit Fulcrum answers with an empty history, not an error. Only Fulcrum
        // knows this method.
        if !history.iter().any(|item| item.height > 0) {
            let first_use: IndexerResult<Option<FirstUse>> = self
                .call("blockchain.scripthash.get_first_use", script.clone())
                .await;
            match first_use {
                Ok(Some(first_use)) if first_use.height > 0 => {
                    return Err(IndexerError::TooMuchHistory);
                }
                Ok(_) | Err(IndexerError::Refused(_)) => {}
                Err(e) => return Err(e),
            }
        }
        let balance = self
            .call("blockchain.scripthash.get_balance", script.clone())
            .await?;
        Ok((balance, history))
    }

    async fn exchange(&mut self, id: u64, request: String) -> io::Result<Vec<u8>> {
        self.stream.write_all(request.as_bytes()).await?;
        loop {
            let mut line = vec![];
            let mut limited = (&mut self.stream).take(MAX_ANSWER);
            limited.read_until(b'\n', &mut line).await?;
            if line.last() != Some(&b'\n') {
                return Err(if line.len() as u64 == MAX_ANSWER {
                    io::ErrorKind::FileTooLarge.into()
                } else {
                    io::ErrorKind::UnexpectedEof.into()
                });
            }
            // A notification carries no id.
            if serde_json::from_slice::<Reply>(&line)?.id == id {
                return Ok(line);
            }
        }
    }
}

pub struct Indexer {
    server: String,
    connection: Arc<Mutex<Option<Connection>>>,
    /// Set while the server, once reached, answers nothing. Electrs serves one request at a
    /// time and finishes even one whose client has gone.
    busy: AtomicBool,
    latest: SyncMutex<Option<(Instant, AddressDetail)>>,
}

impl Indexer {
    pub fn new(server: String) -> Self {
        Self {
            server,
            connection: Arc::default(),
            busy: AtomicBool::new(false),
            latest: SyncMutex::new(None),
        }
    }

    #[cfg(test)]
    pub fn forget(&self) {
        *self.latest.lock().unwrap() = None;
    }

    /// The answer to a lookup that needs no server: a recent result, or that it is busy.
    fn at_once(&self, address: &Address) -> Option<IndexerResult<AddressDetail>> {
        let latest = self.latest.lock().unwrap();
        latest
            .as_ref()
            .filter(|(at, detail)| detail.address == address.text && at.elapsed() < KEPT)
            .map(|(_, detail)| Ok(detail.clone()))
            .or_else(|| {
                self.busy
                    .load(Ordering::Relaxed)
                    .then_some(Err(IndexerError::Busy))
            })
    }

    /// A connection that has just answered: the one in `slot`, or else a new one.
    async fn connect(&self, app: &App, slot: &mut Option<Connection>) -> IndexerResult<Connection> {
        if let Some(mut connection) = slot.take() {
            let ping = connection.call::<Value>("server.ping", json!([]));
            if timeout(PROMPT, ping).await.is_err() {
                return Err(self.silent(app));
            }
            if !connection.broken {
                return Ok(connection);
            }
        }
        let greeted = match timeout(PROMPT, TcpStream::connect(&self.server)).await {
            Ok(Ok(stream)) => match timeout(PROMPT, Connection::greet(stream)).await {
                Ok(greeted) => greeted.ok(),
                Err(_) => return Err(self.silent(app)),
            },
            _ => None,
        };
        self.busy.store(false, Ordering::Relaxed);
        app.set_indexer(greeted.as_ref().map(|(_, name)| name.clone()));
        greeted
            .map(|(connection, _)| connection)
            .ok_or(IndexerError::Unreachable)
    }

    fn silent(&self, app: &App) -> IndexerError {
        if app.snapshot.read().unwrap().indexer.is_none() {
            return IndexerError::Unreachable;
        }
        self.busy.store(true, Ordering::Relaxed);
        IndexerError::Busy
    }

    async fn look_up(
        &self,
        app: &App,
        address: &Address,
        mut slot: OwnedMutexGuard<Option<Connection>>,
    ) -> IndexerResult<AddressDetail> {
        let mut connection = self.connect(app, &mut slot).await?;
        let script_hash = address.script_hash();
        let lookup = timeout(LOOKUP_TIMEOUT, connection.look_up(&script_hash));
        let Ok(found) = lookup.await else {
            self.busy.store(true, Ordering::Relaxed);
            let name = app.snapshot.read().unwrap().indexer.clone();
            return Err(IndexerError::Slow(
                name.unwrap_or("the Electrum server".into()),
            ));
        };
        if !connection.broken {
            *slot = Some(connection);
        }
        let (balance, history) = found?;
        let detail = detail(app, address, balance, history);
        *self.latest.lock().unwrap() = Some((Instant::now(), detail.clone()));
        Ok(detail)
    }
}

fn detail(
    app: &App,
    address: &Address,
    balance: Balance,
    mut history: Vec<HistoryItem>,
) -> AddressDetail {
    history.reverse();
    history.sort_by_key(|item| (item.height > 0, std::cmp::Reverse(item.height)));
    let mut heights: Vec<u32> = history
        .iter()
        .filter(|item| item.height > 0)
        .map(|item| item.height as u32)
        .collect();
    heights.dedup();
    heights.truncate(MAX_HEIGHTS);
    heights.reverse();
    let chain = app.chain.read().unwrap();
    AddressDetail {
        address: address.text.clone(),
        r#type: address.kind,
        balance: balance.confirmed,
        unconfirmed: balance.unconfirmed,
        tx_count: history.len(),
        heights,
        history: history
            .into_iter()
            .take(MAX_HISTORY)
            .map(|item| {
                let height = (item.height > 0).then_some(item.height as u32);
                AddressTx {
                    txid: item.tx_hash,
                    height,
                    time: height.and_then(|height| chain.time_at(height)),
                }
            })
            .collect(),
    }
}

pub async fn look_up(app: &Arc<App>, address: &Address) -> IndexerResult<AddressDetail> {
    let indexer = app.indexer.as_ref().ok_or(IndexerError::Off)?;
    if let Some(answer) = indexer.at_once(address) {
        return answer;
    }
    // Takes its turn without holding up the node's lookups for as long as the server needs.
    app.paced(async {}).await;
    let slot = indexer.connection.clone().lock_owned().await;
    if let Some(answer) = indexer.at_once(address) {
        return answer;
    }
    // A task of its own, since a client that hangs up would not stop the server's work.
    let (app, address) = (app.clone(), address.clone());
    tokio::spawn(async move {
        let indexer = app.indexer.as_ref().unwrap();
        indexer.look_up(&app, &address, slot).await
    })
    .await
    .unwrap()
}

/// Keeps `Snapshot::indexer` true while someone is watching, and finds when a busy server is
/// done.
pub async fn follow(app: Arc<App>) {
    let Some(indexer) = &app.indexer else { return };
    let mut checked: Option<Instant> = None;
    loop {
        let reachable = app.snapshot.read().unwrap().indexer.is_some();
        let due = checked.is_none_or(|at| {
            indexer.busy.load(Ordering::Relaxed)
                || app.watchers.load(Ordering::Relaxed) > 0 && (!reachable || at.elapsed() >= PING)
        });
        if due && let Ok(mut slot) = indexer.connection.try_lock() {
            *slot = indexer.connect(&app, &mut slot).await.ok();
            checked = Some(Instant::now());
        }
        tokio::time::sleep(CHECK).await;
    }
}
