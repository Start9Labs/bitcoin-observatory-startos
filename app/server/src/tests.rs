//! The whole server against a fake node.

use std::{
    io::Read,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    Router,
    body::{Body, Bytes},
    extract::State,
    http::{HeaderMap, Request, Response, StatusCode, header},
};
use base64::{Engine, prelude::BASE64_STANDARD};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::TcpListener,
};
use tower::ServiceExt;

use crate::{
    addrs,
    api::History,
    auth, chain, http,
    indexer::{self, Indexer},
    poller, rpc, state,
};

const PASSWORD: &str = "a fine password";

const WAITING_TX: &str = "11aa11aa11aa11aa11aa11aa11aa11aa11aa11aa11aa11aa11aa11aa11aa11aa";
const COINBASE_TX: &str = "33cc33cc33cc33cc33cc33cc33cc33cc33cc33cc33cc33cc33cc33cc33cc33cc";
const PARENT_TX: &str = "44dd44dd44dd44dd44dd44dd44dd44dd44dd44dd44dd44dd44dd44dd44dd44dd";
const MINED_TX: &str = "22bb22bb22bb22bb22bb22bb22bb22bb22bb22bb22bb22bb22bb22bb22bb22bb";

struct Node {
    cookie: String,
    warmup: Option<&'static str>,
    refuses_batches: bool,
    batches: usize,
    /// Hash by height.
    chain: Vec<String>,
    mempool: u64,
    last_block: u64,
    txindex: bool,
    /// Whether `getrawtransaction` knows verbosity 2.
    prevouts: bool,
    pruned_below: Option<usize>,
    peer_gone: bool,
    no_template: bool,
    /// Every request body received.
    requests: String,
}

type SharedNode = Arc<Mutex<Node>>;

impl Node {
    fn new(blocks: usize) -> SharedNode {
        Arc::new(Mutex::new(Self {
            cookie: "__cookie__:first".into(),
            warmup: None,
            refuses_batches: false,
            batches: 0,
            chain: (0..blocks).map(|height| format!("a{height}")).collect(),
            mempool: 500,
            last_block: 0,
            txindex: true,
            prevouts: true,
            pruned_below: None,
            peer_gone: false,
            no_template: false,
            requests: String::new(),
        }))
    }

    fn answer(&self, call: &Value) -> Value {
        let result = match self.warmup {
            Some(message) => Err((-28, message)),
            None => self.result(call["method"].as_str().unwrap(), &call["params"]),
        };
        match result {
            Ok(result) => json!({"result": result, "error": null, "id": call["id"]}),
            Err((code, message)) => {
                json!({"result": null, "error": {"code": code, "message": message}, "id": call["id"]})
            }
        }
    }

    fn is_pruned(&self, hash: &Value) -> bool {
        let height = self.chain.iter().position(|h| hash == h);
        height < self.pruned_below && height.is_some()
    }

    fn header(&self, hash: &str) -> Option<Value> {
        let height = self.chain.iter().position(|h| h == hash)?;
        let mut header = json!({
            "hash": hash, "height": height, "time": 1_700_000_000 + height * 600,
            "mediantime": 1_700_000_000 + height * 600 - 3000, "nTx": height + 1,
            "difficulty": 1.5 + (height / 2016) as f64,
            "confirmations": self.chain.len() - height, "version": 0x2000_0000,
            "versionHex": "20000000", "merkleroot": "4a", "nonce": 77, "bits": "207fffff",
            "chainwork": "10",
        });
        if let Some(next) = self.chain.get(height + 1) {
            header["nextblockhash"] = json!(next);
        }
        if height > 0 {
            header["previousblockhash"] = json!(self.chain[height - 1]);
        }
        Some(header)
    }

    fn result(&self, method: &str, params: &Value) -> Result<Value, (i64, &'static str)> {
        let height = self.chain.len() - 1;
        let best = self.chain.last().unwrap();
        Ok(match method {
            "getbestblockhash" => json!(best),
            "getblockchaininfo" => json!({
                "chain": "main", "blocks": height, "headers": height, "bestblockhash": best,
                "difficulty": 2.5, "time": 1_700_000_000 + height * 600, "mediantime": 1,
                "verificationprogress": 1.0000001, "initialblockdownload": false,
                "size_on_disk": 5, "pruned": false, "warnings": [],
            }),
            "getblockhash" => json!(
                self.chain
                    .get(params[0].as_u64().unwrap() as usize)
                    .ok_or((-8, "Block height out of range"))?
            ),
            "getblockheader" => self
                .header(params[0].as_str().unwrap())
                .ok_or((-5, "Block not found"))?,
            "getblock" | "getblockstats" if self.is_pruned(&params[0]) => {
                return Err((-1, "Block not available (pruned data)"));
            }
            "getblockstats" => json!({
                "total_size": 10, "total_weight": 40, "totalfee": 7, "subsidy": 312_500_000,
                "minfeerate": 0, "maxfeerate": 9, "feerate_percentiles": [1, 2, 3, 4, 5],
                "ins": 11, "outs": 12, "total_out": 13, "avgfee": 14, "medianfee": 15, "minfee": 16,
                "maxfee": 17, "avgfeerate": 18, "avgtxsize": 19, "mediantxsize": 20, "mintxsize": 21,
                "maxtxsize": 22, "swtxs": 23, "utxo_increase_actual": -24, "utxo_size_inc_actual": -25,
            }),
            "getblock" => json!({
                "size": 900, "strippedsize": 500, "weight": 2400, "tx": [COINBASE_TX, MINED_TX],
            }),
            "gettxout" if params[0] == PARENT_TX => json!({"value": 0.30000423, "scriptPubKey": {
                "address": "bcrt1qspent", "type": "witness_v0_keyhash",
            }}),
            "gettxout" => Value::Null,
            "getpeerinfo" if self.peer_gone => json!([]),
            "getpeerinfo" => json!([{
                "id": 4, "addr": "198.51.100.4:8333", "network": "ipv4", "servicesnames": ["NETWORK"],
                "relaytxes": true, "last_transaction": 0, "last_block": self.last_block,
                "bytessent": 10, "bytesrecv": 20, "conntime": 5, "version": 70016,
                "subver": "/Satoshi:32.0.0/", "inbound": false, "bip152_hb_to": false,
                "bip152_hb_from": true, "synced_headers": height, "synced_blocks": height,
                "minfeefilter": 0.00001, "addrbind": "192.0.2.1:50000", "lastsend": 6, "lastrecv": 7,
                "timeoffset": -2, "permissions": ["noban"], "addr_relay_enabled": true,
                "addr_processed": 8, "addr_rate_limited": 9, "inflight": [2101], "mapped_as": 64496,
                "bytessent_per_msg": {"inv": 5, "tx": 90, "ping": 5}, "bytesrecv_per_msg": {},
                "connection_type": "outbound-full-relay", "transport_protocol_type": "v2",
            }]),
            "getmempoolinfo" => json!({
                "loaded": true, "size": self.mempool, "bytes": 1000, "usage": 2000,
                "total_fee": 0.0001, "maxmempool": 300_000_000, "mempoolminfee": 0.00001,
                "minrelaytxfee": 0.00001, "incrementalrelayfee": 0.000001, "unbroadcastcount": 3,
            }),
            "getblocktemplate" if self.no_template => {
                return Err((-9, "Bitcoin is not connected!"));
            }
            "getblocktemplate" => json!({"version": 1, "transactions": [
                {"data": "00", "txid": WAITING_TX, "fee": 423, "weight": 561},
                {"data": "00", "txid": MINED_TX, "fee": 100, "weight": 400},
            ]}),
            "getrawmempool" => {
                assert_eq!(params, &json!([]));
                let txids = (0..self.mempool).map(|n| format!("{n:064}"));
                json!(txids.collect::<Vec<_>>())
            }
            "getmempoolentry" if params[0].as_str().unwrap().starts_with("00000") => {
                let n: u64 = params[0].as_str().unwrap().parse().unwrap();
                if n.is_multiple_of(10) {
                    return Err((-5, "Transaction not in mempool"));
                }
                json!({"vsize": 100, "weight": 400, "time": n, "fees": {"base": 0.00000050}})
            }
            "getnettotals" => json!({"totalbytesrecv": 20, "totalbytessent": 10}),
            "getnetworkinfo" => json!({
                "version": 320000, "subversion": "/Satoshi:32.0.0/", "protocolversion": 70016,
                "localservicesnames": ["NETWORK"], "networkactive": true, "localaddresses": [],
                "networks": [{"name": "ipv4", "reachable": true}],
            }),
            "getindexinfo" if !self.txindex => json!({}),
            "getindexinfo" => json!({"txindex": {"synced": true, "best_block_height": height}}),
            "getmempoolentry" if params[0] == WAITING_TX => json!({
                "vsize": 141, "time": 1_700_000_123, "ancestorcount": 2, "descendantcount": 1,
                "fees": {"base": 0.00000423},
            }),
            "getrawtransaction" if params[1] == 2 && !self.prevouts => {
                return Err((-8, "Invalid verbosity"));
            }
            "getrawtransaction" if params[0] == WAITING_TX => json!({
                "txid": WAITING_TX, "hash": "ee", "version": 2, "locktime": 9, "size": 222,
                "vsize": 141, "weight": 561,
                "vin": [
                    {"txid": PARENT_TX, "vout": 1, "sequence": 0xffff_fffdu32},
                    {"txid": MINED_TX, "vout": 0, "sequence": 0xffff_fffeu32},
                ],
                "vout": [
                    {"value": 0.1, "scriptPubKey": {"address": "bcrt1qone", "type": "witness_v0_keyhash"}},
                    {"value": 0.2, "scriptPubKey": {"type": "nulldata"}},
                ],
            }),
            "getrawtransaction" if params[0] == MINED_TX && self.txindex => {
                let mut input = json!({"txid": PARENT_TX, "vout": 0, "sequence": 0xffff_ffffu32});
                let mut tx = json!({
                    "txid": MINED_TX, "hash": MINED_TX, "version": 1, "locktime": 0, "size": 200,
                    "vsize": 200, "weight": 800,
                    "vout": vec![json!({"value": 0.5, "scriptPubKey": {"type": "nonstandard"}}); 101],
                    "blockhash": self.chain[7], "confirmations": height - 6, "blocktime": 5,
                });
                if params[1] == 2 {
                    tx["fee"] = json!(0.000003);
                    input["prevout"] = json!({"generated": false, "height": 1, "value": 0.25,
                        "scriptPubKey": {"address": "bcrt1qold", "type": "pubkeyhash"}});
                }
                tx["vin"] = json!(vec![input; 102]);
                tx
            }
            "getrawtransaction" if params[0] == COINBASE_TX && params[2].is_string() => json!({
                "txid": COINBASE_TX, "hash": "ff", "version": 2, "locktime": 0, "size": 150,
                "vsize": 150, "weight": 600,
                "vin": [{"coinbase": "0362fb0e2f506f6f6c2f00", "sequence": 0}],
                "vout": [{"value": 50.0, "scriptPubKey": {"address": "bcrt1qpool", "type": "pubkeyhash"}}],
            }),
            "getmempoolentry" | "getrawtransaction" => return Err((-5, "No such transaction")),
            "getchainstates" => json!({"chainstates": [{"blocks": height, "validated": true}]}),
            "getchaintips" => json!([
                {"height": height, "hash": best, "branchlen": 0, "status": "active"},
                {"height": 3, "hash": "b3", "branchlen": 1, "status": "valid-fork"},
            ]),
            "getmininginfo" => json!({"networkhashps": 1.5e20}),
            "estimatesmartfee" if params[0] == 1008 => return Err((-8, "Invalid conf_target")),
            "estimatesmartfee" if params[0] == 144 => json!({"feerate": 0.00000167, "blocks": 144}),
            "estimatesmartfee" => json!({"errors": ["Insufficient data"], "blocks": 2}),
            "getdeploymentinfo" => json!({"deployments": {
                "later": {"type": "bip9", "active": false, "bip9": {
                    "bit": 1, "start_time": 1_600_000_000, "timeout": 1_900_000_000,
                    "min_activation_height": 0, "status": "started", "since": 2016,
                    "status_next": "started", "signalling": "#-", "statistics": {
                        "period": 2016, "threshold": 1815, "elapsed": 84, "count": 60,
                        "possible": true,
                    },
                }},
                "sure": {"type": "bip9", "active": false, "bip9": {
                    "start_time": -1, "timeout": i64::MAX, "status": "locked_in",
                    "statistics": {"period": 2016, "elapsed": 84, "count": 60},
                }},
                "segwit": {"type": "buried", "active": true, "height": 481_824},
            }}),
            "getmemoryinfo" => json!({"locked": {"used": 1, "free": 2, "total": 3, "locked": 3}}),
            "uptime" => json!(100),
            "getnodeaddresses" => json!([{
                "time": 1_700_000_000, "services": 9, "address": "203.0.113.5", "port": 8333,
                "network": "ipv4",
            }]),
            _ => return Err((-32601, "Method not found")),
        })
    }
}

async fn rpc_endpoint(
    State(node): State<SharedNode>,
    headers: HeaderMap,
    body: Bytes,
) -> (StatusCode, String) {
    let mut node = node.lock().unwrap();
    let expected = format!("Basic {}", BASE64_STANDARD.encode(&node.cookie));
    if headers[header::AUTHORIZATION] != expected {
        return (StatusCode::UNAUTHORIZED, String::new());
    }
    node.requests += std::str::from_utf8(&body).unwrap();
    let call: Value = serde_json::from_slice(&body).unwrap();
    match call.as_array() {
        Some(_) if node.refuses_batches => (StatusCode::BAD_REQUEST, "no batches".into()),
        Some(calls) => {
            node.batches += 1;
            let answers: Vec<_> = calls.iter().rev().map(|call| node.answer(call)).collect();
            (StatusCode::OK, json!(answers).to_string())
        }
        None => (StatusCode::OK, node.answer(&call).to_string()),
    }
}

/// Waits for one of the ports when other tests hold them all.
async fn listen() -> TcpListener {
    for _ in 0..600 {
        for port in 8100..8110 {
            if let Ok(listener) = TcpListener::bind(("127.0.0.1", port)).await {
                return listener;
            }
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("ports 8100 to 8109 are all taken");
}

async fn serve_node(node: SharedNode) -> String {
    let listener = listen().await;
    let url = format!("http://{}", listener.local_addr().unwrap());
    let router = Router::new().fallback(rpc_endpoint).with_state(node);
    tokio::spawn(async { axum::serve(listener, router).await });
    url
}

struct TempDir(PathBuf);

impl TempDir {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("observatory-{name}-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("web")).unwrap();
        Self(dir)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

struct Server {
    app: Arc<state::App>,
    router: Router,
    cookie: String,
}

impl Server {
    async fn start(dir: &Path, url: Option<&str>) -> Self {
        Self::with_indexer(dir, url, None).await
    }

    async fn with_indexer(dir: &Path, url: Option<&str>, indexer: Option<String>) -> Self {
        let hash = auth::hash_password(PASSWORD).unwrap();
        let mut server = Self::new(dir, url, &hash, indexer);
        server.cookie = server.login(PASSWORD, "http").await.unwrap();
        server
    }

    fn locked(dir: &Path, url: Option<&str>, password_hash: &str) -> Self {
        Self::new(dir, url, password_hash, None)
    }

    fn new(dir: &Path, url: Option<&str>, password_hash: &str, indexer: Option<String>) -> Self {
        let rpc = rpc::Rpc::new(url.map(|url| url.parse().unwrap()), dir.join("cookie"));
        let auth = auth::Auth::new(password_hash, &dir.join("session.key")).unwrap();
        let (store, cache) = chain::Store::open(&dir.join("chain")).unwrap();
        let app = Arc::new(state::App::new(
            auth,
            rpc,
            indexer.map(Indexer::new),
            History::default(),
            cache,
        ));
        tokio::spawn(chain::follow(app.clone(), store));
        tokio::spawn(addrs::follow(app.clone()));
        tokio::spawn(indexer::follow(app.clone()));
        tokio::spawn(poller::Poller::new(app.clone(), dir.join("history.json")).run());
        let router = http::router(app.clone(), &dir.join("web"));
        Self {
            app,
            router,
            cookie: String::new(),
        }
    }

    /// The `name=value` of the session cookie, or the status that refused it.
    async fn login(&self, password: &str, proto: &str) -> Result<String, StatusCode> {
        let request = Request::post("/api/login")
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-forwarded-proto", proto)
            .body(Body::from(json!({ "password": password }).to_string()))
            .unwrap();
        let response = self.router.clone().oneshot(request).await.unwrap();
        if response.status() != 204 {
            assert!(!response.headers().contains_key(header::SET_COOKIE));
            return Err(response.status());
        }
        let cookie = response.headers()[header::SET_COOKIE].to_str().unwrap();
        assert_eq!(cookie.ends_with("; Secure"), proto == "https", "{cookie}");
        Ok(cookie.split_once(';').unwrap().0.into())
    }

    async fn search(&self, q: &str) -> Value {
        self.json(&format!("/api/search?q={q}")).await
    }

    async fn request(&self, path: &str, encoding: &str) -> Response<Body> {
        let request = Request::get(path)
            .header(header::ACCEPT_ENCODING, encoding)
            .header(header::COOKIE, &self.cookie)
            .body(Body::empty())
            .unwrap();
        self.router.clone().oneshot(request).await.unwrap()
    }

    async fn bytes(&self, path: &str) -> Bytes {
        let response = self.request(path, "identity").await;
        assert_eq!(response.status(), 200, "{path}");
        response.into_body().collect().await.unwrap().to_bytes()
    }

    async fn json(&self, path: &str) -> Value {
        serde_json::from_slice(&self.bytes(path).await).unwrap()
    }

    async fn until(&self, what: &str, ready: impl Fn(&Value) -> bool) -> Value {
        for _ in 0..200 {
            let snapshot = self.json("/api/snapshot").await;
            if ready(&snapshot) {
                return snapshot;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("timed out: {what}");
    }
}

struct Stream {
    body: Body,
    text: String,
}

impl Stream {
    async fn next(&mut self, name: &str) -> Value {
        loop {
            while let Some((event, rest)) = self.text.split_once("\n\n") {
                let (event, rest) = (event.to_owned(), rest.to_owned());
                self.text = rest;
                if let Some(data) = event.strip_prefix(&format!("event: {name}\ndata: ")) {
                    return serde_json::from_str(data).unwrap();
                }
            }
            let frame = tokio::time::timeout(Duration::from_secs(20), self.body.frame());
            let frame = frame.await.expect(name).unwrap().unwrap();
            self.text += std::str::from_utf8(frame.data_ref().unwrap()).unwrap();
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn follows_a_node_through_its_life() {
    let dir = TempDir::new("life");
    let node = Node::new(2100);
    node.lock().unwrap().warmup = Some("Loading block index…");
    let url = serve_node(node.clone()).await;
    let server = Server::start(&dir.0, Some(&url)).await;
    let response = server.request("/api/stream", "gzip").await;
    assert_eq!(
        response.headers()[header::CONTENT_TYPE],
        "text/event-stream"
    );
    assert!(!response.headers().contains_key(header::CONTENT_ENCODING));
    let mut stream = Stream {
        body: response.into_body(),
        text: String::new(),
    };

    server
        .until("waiting for the cookie", |s| {
            s["statusMessage"] == "Waiting for Bitcoin to create its RPC credentials"
        })
        .await;
    std::fs::write(dir.0.join("cookie"), "__cookie__:first").unwrap();
    let snapshot = server
        .until("warmup", |s| s["statusMessage"] == "Loading block index…")
        .await;
    assert_eq!(snapshot["status"], "connecting");
    assert_eq!(snapshot["chain"], Value::Null);

    node.lock().unwrap().warmup = None;
    let snapshot = server
        .until("backfill", |s| {
            s["chainCache"] == json!({"height": 2099, "complete": true})
                && s["addrs"]["count"] == 1
                && s["node"] != Value::Null
                && s["blocks"][23]["size"] == 10
        })
        .await;
    assert_eq!(snapshot["status"], "ok");
    assert_eq!(snapshot["blocks"][0]["receivedAtMs"], Value::Null);
    assert_eq!(
        snapshot["blocks"][0]["feeRates"],
        json!([0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 9.0])
    );
    assert_eq!(snapshot["chain"]["retarget"]["epoch"], 1);
    assert_eq!(
        snapshot["chain"]["retarget"]["epochStartTime"],
        1_700_000_000 + 2016 * 600
    );
    assert_eq!(snapshot["chain"]["staleTips"][0]["branchLen"], 1);
    assert_eq!(snapshot["chain"]["verificationProgress"], 1.0);
    assert_eq!(
        snapshot["chain"]["deployments"][0],
        json!({
            "name": "segwit", "type": "buried", "active": true, "height": 481_824, "bip9": null,
        })
    );
    assert_eq!(
        snapshot["chain"]["deployments"][1]["bip9"],
        json!({
            "status": "started", "startTime": 1_600_000_000, "timeout": 1_900_000_000,
            "signalling": {
                "period": 2016, "threshold": 1815, "elapsed": 84, "count": 60, "possible": true,
            },
        })
    );
    assert_eq!(
        snapshot["chain"]["deployments"][2]["bip9"]["signalling"],
        Value::Null
    );
    assert_eq!(snapshot["mempool"]["totalFee"], 10_000);
    assert_eq!(snapshot["mempool"]["estimates"]["fast"], Value::Null);
    assert!(node.lock().unwrap().batches > 0);
    assert_eq!(
        server.json("/api/epochs").await,
        json!({"difficulty": [1.5, 2.5]})
    );
    let detail = server.json("/api/addr/0").await;
    assert_eq!(detail["services"], json!(["NETWORK", "WITNESS"]));

    {
        let mut node = node.lock().unwrap();
        node.chain.push("a2100".into());
        node.mempool = 100;
        node.last_block = state::now_s();
    }
    let event = stream.next("block").await;
    assert_eq!(event["block"]["height"], 2100);
    assert_eq!(event["block"]["size"], 10);
    assert!(event["block"]["receivedAtMs"].is_u64());
    assert_eq!(event["deliveredBy"], 4);
    assert_eq!(event["mempoolTxBefore"], 500);
    assert_eq!(event["mempoolTxAfter"], 100);
    assert_eq!(stream.next("chain").await["blocks"], 2100);
    assert_eq!(stream.next("mempool").await["txCount"], 100);
    assert_eq!(stream.next("chainCache").await["height"], 2100);

    {
        let mut node = node.lock().unwrap();
        node.chain[2100] = "b2100".into();
        node.chain.push("b2101".into());
        node.last_block = 1;
    }
    let first = stream.next("block").await;
    let second = stream.next("block").await;
    assert_eq!(first["block"]["hash"], "b2100");
    assert_eq!(second["block"]["hash"], "b2101");
    assert_eq!(second["deliveredBy"], Value::Null);
    assert_eq!(stream.next("chainCache").await["height"], 2099);
    let snapshot = server
        .until("reorg", |s| s["chainCache"]["height"] == 2101)
        .await;
    let hashes: Vec<_> = (0..4)
        .map(|i| snapshot["blocks"][i]["hash"].clone())
        .collect();
    assert_eq!(hashes, ["b2101", "b2100", "a2099", "a2098"]);
    assert_eq!(snapshot["blocks"].as_array().unwrap().len(), 24);
    let chunk = server.bytes("/api/chain/0.bin").await;
    assert_eq!(chunk.len(), 16 + 6 * 2102);

    node.lock().unwrap().cookie = "__cookie__:second".into();
    let snapshot = server.until("refusal", |s| s["status"] == "error").await;
    assert_eq!(snapshot["peers"], json!([]));
    std::fs::write(dir.0.join("cookie"), "__cookie__:second").unwrap();
    server.until("new cookie", |s| s["status"] == "ok").await;

    let packed = server.request("/api/chain/0.bin", "gzip").await;
    assert_eq!(packed.headers()[header::CONTENT_ENCODING], "gzip");
    assert_eq!(packed.headers()[header::CACHE_CONTROL], "no-cache");
    let packed = packed.into_body().collect().await.unwrap().to_bytes();
    let mut unpacked = vec![];
    flate2::read::GzDecoder::new(&packed[..])
        .read_to_end(&mut unpacked)
        .unwrap();
    assert_eq!(unpacked, chunk);

    server.app.stop.send_replace(true);
    while let Some(frame) = stream.body.frame().await {
        frame.unwrap();
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn does_without_batches() {
    let dir = TempDir::new("unbatched");
    std::fs::write(dir.0.join("cookie"), "__cookie__:first").unwrap();
    let node = Node::new(500);
    node.lock().unwrap().refuses_batches = true;
    let url = serve_node(node.clone()).await;
    let server = Server::start(&dir.0, Some(&url)).await;
    let snapshot = server
        .until("backfill", |s| s["chainCache"]["complete"] == true)
        .await;
    assert_eq!(snapshot["chainCache"]["height"], 499);
    assert_eq!(snapshot["status"], "ok");
}

#[tokio::test(flavor = "multi_thread")]
async fn serves_without_a_node_or_a_web_app() {
    let dir = TempDir::new("bare");
    let server = Server::start(&dir.0, None).await;
    let snapshot = server.json("/api/snapshot").await;
    assert_eq!(snapshot["status"], "connecting");
    assert_eq!(
        snapshot["chainCache"],
        json!({"height": -1, "complete": false})
    );
    assert_eq!(server.bytes("/api/addrs.bin").await.len(), 16);
    for path in [
        "/",
        "/api/nope",
        "/api/chain/0.bin",
        "/api/addr/0",
        "/api/addr/x",
    ] {
        assert_eq!(
            server.request(path, "identity").await.status(),
            404,
            "{path}"
        );
    }

    let web = dir.0.join("web");
    std::fs::write(web.join("index.html"), "<!doctype html>".repeat(9)).unwrap();
    std::fs::write(web.join("main-5XHWQ2KD.js"), "x").unwrap();
    std::fs::write(web.join("favicon.ico"), "x").unwrap();
    for (path, cache) in [
        ("/", "no-cache"),
        ("/some/route", "no-cache"),
        ("/gone-5XHWQ2KD.js", "no-cache"),
        ("/favicon.ico", "no-cache"),
        ("/main-5XHWQ2KD.js", "public, max-age=31536000, immutable"),
    ] {
        let response = server.request(path, "gzip").await;
        assert_eq!(response.status(), 200, "{path}");
        assert_eq!(response.headers()[header::CACHE_CONTROL], cache, "{path}");
    }
    let index = server.request("/", "gzip").await;
    assert_eq!(index.headers()[header::CONTENT_ENCODING], "gzip");
}

#[tokio::test(flavor = "multi_thread")]
async fn guards_everything_but_the_open_routes() {
    let dir = TempDir::new("login");
    let hash = auth::hash_password(PASSWORD).unwrap();
    let mut server = Server::locked(&dir.0, None, &hash);
    let gated = [
        "/api/snapshot",
        "/api/stream",
        "/api/addrs.bin",
        "/api/addr/0",
        "/api/chain/0.bin",
        "/api/epochs",
        "/api/search?q=1",
        "/api/block/1",
        "/api/tx/1",
        "/api/peer/1",
        "/api/mempool",
        "/api/era/0",
        "/api/network/ipv4",
        "/api/address/1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa",
        "/api/nope",
    ];
    for path in gated {
        let response = server.request(path, "identity").await;
        assert_eq!(response.status(), 401, "{path}");
    }
    assert_eq!(
        server.json("/api/session").await,
        json!({"authenticated": false, "passwordSet": true})
    );
    assert_eq!(
        server.json("/api/health").await,
        json!({"status": "connecting", "statusMessage": "Bitcoin is not installed"})
    );
    assert_eq!(server.request("/", "identity").await.status(), 404);

    assert_eq!(
        server.login("wrong", "http").await,
        Err(StatusCode::UNAUTHORIZED)
    );
    assert!(server.login(PASSWORD, "https").await.is_ok());
    server.cookie = server.login(PASSWORD, "http").await.unwrap();
    assert_eq!(server.json("/api/session").await["authenticated"], true);
    assert_eq!(server.request("/api/stream", "gzip").await.status(), 200);
    assert_eq!(server.request("/api/nope", "gzip").await.status(), 404);

    for _ in 0..4 {
        assert_eq!(
            server.login("wrong", "http").await,
            Err(StatusCode::UNAUTHORIZED)
        );
    }
    assert_eq!(
        server.login(PASSWORD, "http").await,
        Err(StatusCode::TOO_MANY_REQUESTS)
    );
    assert_eq!(server.json("/api/session").await["authenticated"], true);

    let logout = Request::post("/api/logout").body(Body::empty()).unwrap();
    let response = server.router.clone().oneshot(logout).await.unwrap();
    assert_eq!(response.status(), 204);
    let cleared = response.headers()[header::SET_COOKIE].to_str().unwrap();
    assert!(cleared.starts_with("obs_session=;") && cleared.contains("Max-Age=0"));

    let mut restarted = Server::locked(&dir.0, None, &hash);
    restarted.cookie = server.cookie.clone();
    assert_eq!(
        restarted.request("/api/snapshot", "gzip").await.status(),
        200
    );

    let mut changed = Server::locked(&dir.0, None, &auth::hash_password("another").unwrap());
    changed.cookie = server.cookie.clone();
    for path in gated {
        assert_eq!(changed.request(path, "gzip").await.status(), 401, "{path}");
    }

    let mut unset = Server::locked(&dir.0, None, "");
    unset.cookie = server.cookie.clone();
    assert_eq!(
        unset.json("/api/session").await,
        json!({"authenticated": false, "passwordSet": false})
    );
    for password in ["", PASSWORD] {
        assert_eq!(
            unset.login(password, "http").await,
            Err(StatusCode::UNAUTHORIZED)
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn searches_the_node_and_its_own_memory() {
    let dir = TempDir::new("search");
    std::fs::write(dir.0.join("cookie"), "__cookie__:first").unwrap();
    let node = Node::new(30);
    let block = "cc".repeat(32);
    node.lock().unwrap().chain[20] = block.clone();
    let url = serve_node(node.clone()).await;
    let server = Server::start(&dir.0, Some(&url)).await;
    server
        .until("addresses and peers", |s| {
            s["addrs"]["count"] == 1 && s["peers"][0]["id"] == 4
        })
        .await;
    let nothing = json!({"results": [], "note": null});

    let found = json!({"results": [{
        "kind": "block", "height": 20, "hash": block, "time": 1_700_012_000, "txCount": 21,
    }], "note": null});
    assert_eq!(server.search("20").await, found);
    assert_eq!(server.search(&block.to_uppercase()).await, found);
    assert_eq!(server.search("30").await, nothing);
    assert_eq!(server.search("").await, nothing);
    assert_eq!(server.json("/api/search").await, nothing);

    let waiting = json!({"results": [{
        "kind": "tx", "txid": WAITING_TX, "height": null, "time": null, "confirmations": 0,
        "vsize": 141, "inputs": 2, "outputs": 2, "outputValue": 30_000_000, "fee": 423,
    }], "note": null});
    assert_eq!(server.search(WAITING_TX).await, waiting);
    assert_eq!(
        server.search(MINED_TX).await,
        json!({"results": [{
            "kind": "tx", "txid": MINED_TX, "height": 7, "time": 1_700_004_200,
            "confirmations": 23, "vsize": 200, "inputs": 102, "outputs": 101,
            "outputValue": 5_050_000_000u64, "fee": null,
        }], "note": null})
    );
    assert_eq!(server.search(&"dd".repeat(32)).await, nothing);
    node.lock().unwrap().txindex = false;
    let missing = server.search(MINED_TX).await;
    assert_eq!(missing["results"], json!([]));
    assert!(
        missing["note"]
            .as_str()
            .unwrap()
            .contains("no transaction index")
    );
    assert_eq!(server.search(WAITING_TX).await, waiting);

    let peer = json!({
        "kind": "peer", "id": 4, "addr": "198.51.100.4:8333", "network": "ipv4",
        "subver": "/Satoshi:32.0.0/",
    });
    assert_eq!(server.search("SATOSHI").await["results"], json!([peer]));
    assert_eq!(server.search("198.51").await["results"], json!([peer]));
    assert_eq!(
        server.search("113.5").await["results"],
        json!([{
            "kind": "address", "index": 0, "address": "203.0.113.5", "port": 8333, "network": "ipv4",
        }])
    );
    assert_eq!(server.search("%22getpeerinfo").await, nothing);
    let requests = node.lock().unwrap().requests.to_lowercase();
    for text in ["satoshi", "198.51", "113.5", "\\\"getpeerinfo"] {
        assert!(!requests.contains(text), "{text}");
    }

    node.lock().unwrap().warmup = Some("Loading block index…");
    assert_eq!(server.search("20").await["note"], "Loading block index…");
}

#[tokio::test(flavor = "multi_thread")]
async fn details_blocks_transactions_and_peers() {
    let dir = TempDir::new("detail");
    std::fs::write(dir.0.join("cookie"), "__cookie__:first").unwrap();
    let node = Node::new(30);
    let url = serve_node(node.clone()).await;
    let server = Server::start(&dir.0, Some(&url)).await;
    server.until("peers", |s| s["peers"][0]["id"] == 4).await;
    let status = async |path: String| server.request(&path, "identity").await.status();

    let block = server.json("/api/block/20").await;
    assert_eq!(
        block,
        json!({
            "height": 20, "hash": "a20", "confirmations": 10, "time": 1_700_012_000,
            "medianTime": 1_700_009_000, "interval": 600, "version": 0x2000_0000,
            "versionHex": "20000000", "merkleRoot": "4a", "nonce": 77, "bits": "207fffff",
            "difficulty": 1.5, "chainwork": "10", "previousHash": "a19", "nextHash": "a21",
            "txCount": 21, "size": 900, "strippedSize": 500, "weight": 2400,
            "stats": {
                "inputs": 11, "outputs": 12, "totalOut": 13, "totalFee": 7, "subsidy": 312_500_000,
                "avgFee": 14, "medianFee": 15, "minFee": 16, "maxFee": 17, "avgFeeRate": 18.0,
                "minFeeRate": 0.0, "maxFeeRate": 9.0,
                "feeRatePercentiles": [1.0, 2.0, 3.0, 4.0, 5.0], "avgTxSize": 19,
                "medianTxSize": 20, "minTxSize": 21, "maxTxSize": 22, "segwitTxs": 23,
                "utxoIncrease": -24, "utxoSizeIncrease": -25,
            },
            "coinbase": {
                "txid": COINBASE_TX, "tag": "/Pool/",
                "outputs": [{"value": 5_000_000_000u64, "address": "bcrt1qpool", "type": "pubkeyhash"}],
            },
        })
    );
    assert_eq!(server.json("/api/block/20").await, block);
    let fetches = node
        .lock()
        .unwrap()
        .requests
        .matches("\"getblock\"")
        .count();
    assert_eq!(fetches, 1);
    let first = server.json("/api/block/0").await;
    assert_eq!(
        (&first["interval"], &first["previousHash"]),
        (&Value::Null, &Value::Null)
    );
    assert_eq!(server.json("/api/block/29").await["nextHash"], Value::Null);

    node.lock().unwrap().pruned_below = Some(10);
    let pruned = server.json("/api/block/5").await;
    assert_eq!(
        (&pruned["hash"], &pruned["interval"]),
        (&json!("a5"), &json!(600))
    );
    for field in ["size", "strippedSize", "weight", "stats", "coinbase"] {
        assert_eq!(pruned[field], Value::Null, "{field}");
    }
    for height in ["30", "-1", "x", "4294967296"] {
        assert_eq!(
            status(format!("/api/block/{height}")).await,
            404,
            "{height}"
        );
    }

    let output =
        |value: u64, address, kind| json!({"value": value, "address": address, "type": kind});
    let waiting = json!({
        "txid": WAITING_TX, "wtxid": "ee", "version": 2, "locktime": 9, "size": 222, "vsize": 141,
        "weight": 561, "height": null, "blockHash": null, "time": null, "confirmations": 0,
        "fee": 423, "feeRate": 3.0, "inputCount": 2, "outputCount": 2,
        "inputs": [
            {"txid": PARENT_TX, "vout": 1, "value": 30_000_423, "address": "bcrt1qspent",
                "sequence": 0xffff_fffdu32},
            {"txid": MINED_TX, "vout": 0, "value": null, "address": null, "sequence": 0xffff_fffeu32},
        ],
        "outputs": [
            output(10_000_000, Some("bcrt1qone"), "witness_v0_keyhash"),
            output(20_000_000, None, "nulldata"),
        ],
        "outputValue": 30_000_000, "replaceable": true,
        "mempool": {"enteredAt": 1_700_000_123, "ancestors": 2, "descendants": 1},
    });
    assert_eq!(server.json(&format!("/api/tx/{WAITING_TX}")).await, waiting);

    let mined = server
        .json(&format!("/api/tx/{}", MINED_TX.to_uppercase()))
        .await;
    assert_eq!(
        (&mined["height"], &mined["blockHash"]),
        (&json!(7), &json!("a7"))
    );
    assert_eq!(
        (&mined["fee"], &mined["feeRate"]),
        (&json!(300), &json!(1.5))
    );
    assert_eq!(
        (&mined["inputCount"], &mined["outputCount"]),
        (&json!(102), &json!(101))
    );
    assert_eq!(mined["inputs"].as_array().unwrap().len(), 100);
    assert_eq!(mined["outputs"].as_array().unwrap().len(), 100);
    assert_eq!(mined["inputs"][0]["value"], 25_000_000);
    assert_eq!(mined["outputValue"], 5_050_000_000u64);
    assert_eq!(
        (&mined["replaceable"], &mined["mempool"]),
        (&json!(false), &Value::Null)
    );

    node.lock().unwrap().prevouts = false;
    assert_eq!(server.json(&format!("/api/tx/{WAITING_TX}")).await, waiting);
    let bare = server.json(&format!("/api/tx/{MINED_TX}")).await;
    assert_eq!(
        (&bare["fee"], &bare["feeRate"]),
        (&Value::Null, &Value::Null)
    );
    assert_eq!(bare["inputs"][0]["value"], Value::Null);
    assert_eq!(bare["confirmations"], 23);

    node.lock().unwrap().txindex = false;
    for txid in [MINED_TX, "abc", &"zz".repeat(32)] {
        assert_eq!(status(format!("/api/tx/{txid}")).await, 404, "{txid}");
    }

    let peer = server.json("/api/peer/4").await;
    let snapshot = server.json("/api/snapshot").await;
    for (field, value) in snapshot["peers"][0].as_object().unwrap() {
        assert_eq!(&peer[field], value, "{field}");
    }
    let sent = json!([["tx", 90], ["inv", 5], ["ping", 5]]);
    assert_eq!(
        (&peer["sentByMessage"], &peer["recvByMessage"]),
        (&sent, &json!([]))
    );
    assert_eq!(
        (&peer["addrBind"], &peer["addrLocal"]),
        (&json!("192.0.2.1:50000"), &Value::Null)
    );
    assert_eq!(
        (&peer["timeOffset"], &peer["mappedAs"]),
        (&json!(-2), &json!(64496))
    );
    assert_eq!(
        (&peer["inflight"], &peer["permissions"]),
        (&json!([2101]), &json!(["noban"]))
    );
    assert_eq!(status("/api/peer/5".into()).await, 404);
    assert_eq!(status("/api/peer/x".into()).await, 404);

    node.lock().unwrap().peer_gone = true;
    let _stream = server.request("/api/stream", "identity").await;
    server
        .until("the peer to go", |s| s["peers"] == json!([]))
        .await;
    assert_eq!(status("/api/peer/4".into()).await, 404);

    node.lock().unwrap().warmup = Some("Loading block index…");
    assert_eq!(status("/api/block/20".into()).await, 503);
}

/// The first block's address, and the hash of its script.
const ADDRESS: &str = "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa";
const SCRIPT_HASH: &str = "8b01df4e368ea28f8dc0423bcf7a4923e3a12d307c875e47a0cfbf90b5c39161";

#[derive(Default)]
struct Electrum {
    /// What the next history request meets.
    trouble: Option<Trouble>,
    connections: usize,
    /// Method names, in order.
    calls: Vec<String>,
    /// Times a script's status was worked out, as electrs would.
    computed: usize,
    /// Whether every request waits, on any connection.
    stuck: bool,
}

#[derive(Clone, Copy)]
enum Trouble {
    Error(&'static str),
    Endless,
    /// Fulcrum past its limit.
    Empty,
    /// No history at all, from a server without `get_first_use`.
    Unused,
    /// A status that takes until `stuck` is cleared.
    Silence,
    /// The connection turns out to be closed.
    HangUp,
}

async fn serve_electrum(electrum: Arc<Mutex<Electrum>>) -> (String, tokio::task::JoinHandle<()>) {
    let listener = listen().await;
    let address = listener.local_addr().unwrap().to_string();
    let serving = tokio::spawn(async move {
        let mut connections = tokio::task::JoinSet::new();
        loop {
            let (stream, _) = listener.accept().await.unwrap();
            electrum.lock().unwrap().connections += 1;
            connections.spawn(electrum_connection(stream, electrum.clone()));
        }
    });
    (address, serving)
}

async fn electrum_connection(mut stream: tokio::net::TcpStream, electrum: Arc<Mutex<Electrum>>) {
    let (reader, mut writer) = stream.split();
    let mut lines = BufReader::new(reader).lines();
    let mut subscribed = false;
    while let Ok(Some(line)) = lines.next_line().await {
        let call: Value = serde_json::from_str(&line).unwrap();
        let method = call["method"].as_str().unwrap();
        let trouble = {
            let mut electrum = electrum.lock().unwrap();
            electrum.calls.push(method.into());
            match electrum.trouble {
                Some(Trouble::Empty | Trouble::Unused) if method.ends_with("get_history") => {
                    electrum.trouble
                }
                Some(Trouble::Empty | Trouble::Unused) if method.ends_with("get_first_use") => {
                    electrum.trouble.take()
                }
                Some(Trouble::Endless) if method.ends_with("get_history") => {
                    electrum.trouble.take()
                }
                Some(Trouble::Error(_) | Trouble::Silence) if method.ends_with(".subscribe") => {
                    electrum.trouble.take()
                }
                Some(Trouble::HangUp) if method == "server.ping" => electrum.trouble.take(),
                _ => None,
            }
        };
        {
            let mut electrum = electrum.lock().unwrap();
            let needs_status = [".subscribe", "get_history", "get_balance"];
            if !subscribed && needs_status.iter().any(|name| method.ends_with(name)) {
                electrum.computed += 1;
            }
            if method.contains("subscribe") {
                subscribed = method.ends_with(".subscribe");
            }
            electrum.stuck |= matches!(trouble, Some(Trouble::Silence));
        }
        while electrum.lock().unwrap().stuck {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let tx = |height: i64, n: u32| json!({"height": height, "tx_hash": format!("{n:064}")});
        let result = match method {
            "server.version" => {
                assert_eq!(call["params"], json!(["bitcoin-observatory", "1.4"]));
                json!(["fake/1.0", "1.4"])
            }
            "server.ping" => Value::Null,
            _ if call["params"] != json!([SCRIPT_HASH]) => {
                panic!("asked about another script: {line}")
            }
            "blockchain.scripthash.subscribe" => json!("5c"),
            "blockchain.scripthash.unsubscribe" => json!(true),
            "blockchain.scripthash.get_balance" => {
                json!({"confirmed": 5_000_000_100u64, "unconfirmed": -70})
            }
            "blockchain.scripthash.get_first_use" => {
                json!({"block_hash": "aa", "height": 1, "tx_hash": "bb"})
            }
            _ if matches!(trouble, Some(Trouble::Empty | Trouble::Unused)) => json!([]),
            _ => {
                let old = (0..600).map(|n| tx(1 + i64::from(n) / 100, n));
                json!(
                    old.chain([tx(20, 600), tx(999, 601), tx(0, 602), tx(-1, 603)])
                        .collect::<Vec<_>>()
                )
            }
        };
        let mut answer = json!({"jsonrpc": "2.0", "id": call["id"], "result": result});
        match trouble {
            Some(Trouble::Unused) if method.ends_with("get_first_use") => {
                answer = json!({"jsonrpc": "2.0", "id": call["id"], "error": {"code": -32601, "message": "method not found"}});
            }
            None | Some(Trouble::Empty | Trouble::Unused | Trouble::Silence) => {}
            Some(Trouble::Error(message)) => {
                answer = json!({"jsonrpc": "2.0", "id": call["id"], "error": {"code": 1, "message": message}});
            }
            Some(Trouble::Endless) => {
                while writer.write_all(&[b' '; 65536]).await.is_ok() {}
                return;
            }
            Some(Trouble::HangUp) => return,
        }
        let notice =
            json!({"jsonrpc": "2.0", "method": "blockchain.headers.subscribe", "params": []});
        let _ = writer
            .write_all(format!("{notice}\n{answer}\n").as_bytes())
            .await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn looks_addresses_up_through_an_electrum_server() {
    let dir = TempDir::new("address");
    std::fs::write(dir.0.join("cookie"), "__cookie__:first").unwrap();
    let url = serve_node(Node::new(30)).await;
    let electrum = Arc::new(Mutex::new(Electrum::default()));
    let (address, serving) = serve_electrum(electrum.clone()).await;
    let server = Server::with_indexer(&dir.0, Some(&url), Some(address)).await;
    server
        .until("the chain and the indexer", |s| {
            s["chainCache"]["height"] == 29 && s["indexer"] == "fake/1.0"
        })
        .await;

    let path = format!("/api/address/{ADDRESS}");
    assert_eq!(
        server.search(ADDRESS).await,
        json!({"results": [{
            "kind": "bitcoinAddress", "address": ADDRESS, "balance": 5_000_000_100u64,
            "txCount": 604,
        }], "note": null})
    );
    let detail = server.json(&path).await;
    {
        let electrum = electrum.lock().unwrap();
        assert_eq!(electrum.computed, 1);
        let lookup = [
            "server.ping",
            "blockchain.scripthash.subscribe",
            "blockchain.scripthash.get_history",
            "blockchain.scripthash.get_balance",
            "blockchain.scripthash.unsubscribe",
        ];
        assert_eq!(electrum.calls[electrum.calls.len() - 5..], lookup);
    }
    assert_eq!(detail["type"], "pubkeyhash");
    assert_eq!(
        (&detail["balance"], &detail["unconfirmed"]),
        (&json!(5_000_000_100u64), &json!(-70))
    );
    assert_eq!(detail["txCount"], 604);
    assert_eq!(detail["heights"], json!([1, 2, 3, 4, 5, 6, 20, 999]));
    let history = detail["history"].as_array().unwrap();
    assert_eq!(history.len(), 500);
    let tx = |n: u32, height: Value, time: Value| json!({"txid": format!("{n:064}"), "height": height, "time": time});
    assert_eq!(history[0]["height"], Value::Null);
    assert_eq!(history[1]["height"], Value::Null);
    assert_eq!(history[2], tx(601, json!(999), Value::Null));
    assert_eq!(history[3], tx(600, json!(20), json!(1_700_012_000)));
    assert_eq!(history[4], tx(599, json!(6), json!(1_700_003_600)));

    let forget = || server.app.indexer.as_ref().unwrap().forget();
    let set = |trouble| electrum.lock().unwrap().trouble = Some(trouble);
    let failure = async || {
        let response = server.request(&path, "identity").await;
        assert_eq!(response.status(), 503);
        let body = response.into_body().collect().await.unwrap().to_bytes();
        let body: Value = serde_json::from_slice(&body).unwrap();
        body["error"].as_str().unwrap().to_owned()
    };
    for (trouble, message) in [
        (
            Trouble::Error("History for scripthash 8b exceeds max history 1000 with 2000 items!"),
            "This address has too much history to look up.",
        ),
        (
            Trouble::Endless,
            "This address has too much history to look up.",
        ),
        (
            Trouble::Error(">100 index entries, query may take too long"),
            "This address has too much history to look up.",
        ),
        (
            Trouble::Empty,
            "This address has too much history to look up.",
        ),
        (
            Trouble::Error("unavailable index"),
            "The Electrum server is still building its index.",
        ),
        (
            Trouble::Error("disk on fire"),
            "The Electrum server could not answer: disk on fire",
        ),
    ] {
        forget();
        set(trouble);
        assert_eq!(failure().await, message);
        assert_eq!(server.json(&path).await, detail, "after {message}");
    }
    forget();
    set(Trouble::Unused);
    let unused = server.json(&path).await;
    assert_eq!(
        (&unused["txCount"], &unused["heights"]),
        (&json!(0), &json!([]))
    );
    forget();
    set(Trouble::HangUp);
    let connections = electrum.lock().unwrap().connections;
    assert_eq!(server.json(&path).await, detail);
    assert_eq!(electrum.lock().unwrap().connections, connections + 1);

    let calls = electrum.lock().unwrap().calls.len();
    for text in [
        "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb",
        "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx",
        "satoshi",
    ] {
        let response = server
            .request(&format!("/api/address/{text}"), "identity")
            .await;
        assert_eq!(response.status(), 404, "{text}");
    }
    assert_eq!(
        server
            .search("tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx")
            .await,
        json!({"results": [], "note": null})
    );
    assert_eq!(electrum.lock().unwrap().calls.len(), calls);

    let response = server.request("/api/stream", "identity").await;
    let mut stream = Stream {
        body: response.into_body(),
        text: String::new(),
    };
    serving.abort();
    let _ = serving.await;
    forget();
    let unreachable = "The Electrum server cannot be reached. It may still be starting or syncing.";
    assert_eq!(failure().await, unreachable);
    assert_eq!(
        server.search(ADDRESS).await,
        json!({"results": [], "note": unreachable})
    );
    assert_eq!(stream.next("indexer").await, Value::Null);
    assert_eq!(server.json("/api/snapshot").await["indexer"], Value::Null);
}

#[tokio::test(flavor = "multi_thread")]
async fn says_when_address_lookup_is_off() {
    let dir = TempDir::new("no-indexer");
    let server = Server::start(&dir.0, None).await;
    let off = "Address lookup is off. Turn it on with the Address Lookup action in StartOS.";
    assert_eq!(
        server.search(ADDRESS).await,
        json!({"results": [], "note": off})
    );
    let response = server
        .request(&format!("/api/address/{ADDRESS}"), "identity")
        .await;
    assert_eq!(response.status(), 503);
    assert_eq!(server.json("/api/snapshot").await["indexer"], Value::Null);
}

#[tokio::test(flavor = "multi_thread")]
async fn leaves_a_busy_electrum_server_alone_until_it_answers() {
    let dir = TempDir::new("busy");
    let electrum = Arc::new(Mutex::new(Electrum::default()));
    let (address, _serving) = serve_electrum(electrum.clone()).await;
    let server = Server::with_indexer(&dir.0, None, Some(address)).await;
    server
        .until("the indexer", |s| s["indexer"] == "fake/1.0")
        .await;
    let response = server.request("/api/stream", "identity").await;
    let mut stream = Stream {
        body: response.into_body(),
        text: String::new(),
    };
    let subscriptions = || {
        let electrum = electrum.lock().unwrap();
        let calls = electrum.calls.iter();
        calls.filter(|call| call.ends_with(".subscribe")).count()
    };
    let note = async || server.search(ADDRESS).await["note"].clone();

    electrum.lock().unwrap().trouble = Some(Trouble::Silence);
    assert_eq!(
        note().await,
        "This address has too much history for fake/1.0 to answer in time."
    );
    let busy = "The Electrum server is still busy with an earlier lookup. Try again shortly.";
    let connections = electrum.lock().unwrap().connections;
    for _ in 0..12 {
        let asked = std::time::Instant::now();
        assert_eq!(note().await, busy);
        assert!(asked.elapsed() < Duration::from_millis(500));
        let path = format!("/api/address/{ADDRESS}");
        assert_eq!(server.request(&path, "identity").await.status(), 503);
        assert_eq!(server.json("/api/snapshot").await["indexer"], "fake/1.0");
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    assert_eq!(subscriptions(), 1);
    let probes = electrum.lock().unwrap().connections - connections;
    assert!((1..=4).contains(&probes), "{probes}");

    electrum.lock().unwrap().stuck = false;
    for _ in 0..50 {
        if note().await.is_null() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(server.search(ADDRESS).await["results"][0]["txCount"], 604);
    assert_eq!(subscriptions(), 2);

    server.app.stop.send_replace(true);
    let mut events = String::new();
    while let Some(Ok(frame)) = stream.body.frame().await {
        events += std::str::from_utf8(frame.data_ref().unwrap()).unwrap();
    }
    assert!(!events.contains("event: indexer"), "{events}");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_client_that_hangs_up_does_not_abandon_the_lookup() {
    let dir = TempDir::new("hang-up");
    let electrum = Arc::new(Mutex::new(Electrum::default()));
    let (address, _serving) = serve_electrum(electrum.clone()).await;
    let server = Server::with_indexer(&dir.0, None, Some(address)).await;
    server
        .until("the indexer", |s| s["indexer"] == "fake/1.0")
        .await;
    electrum.lock().unwrap().trouble = Some(Trouble::Silence);
    let hasty = tokio::time::timeout(Duration::from_millis(500), server.search(ADDRESS));
    assert!(hasty.await.is_err());
    electrum.lock().unwrap().stuck = false;
    assert_eq!(server.search(ADDRESS).await["results"][0]["txCount"], 604);
    assert_eq!(electrum.lock().unwrap().computed, 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn reports_the_mempool_and_each_network() {
    let dir = TempDir::new("reports");
    std::fs::write(dir.0.join("cookie"), "__cookie__:first").unwrap();
    let node = Node::new(30);
    node.lock().unwrap().mempool = 5000;
    let url = serve_node(node.clone()).await;
    let server = Server::start(&dir.0, Some(&url)).await;
    server
        .until("the addresses", |s| s["addrs"]["count"] == 1)
        .await;
    let asked = |method: &str| {
        let needle = format!("\"{method}\"");
        node.lock().unwrap().requests.matches(&needle).count()
    };
    assert_eq!((asked("getrawmempool"), asked("getblocktemplate")), (0, 0));

    let (mempool, again) = tokio::join!(server.json("/api/mempool"), server.json("/api/mempool"));
    assert_eq!(mempool, again);
    assert_eq!(server.json("/api/mempool").await, mempool);
    assert_eq!((asked("getrawmempool"), asked("getblocktemplate")), (1, 1));
    assert_eq!(
        (&mempool["txCount"], &mempool["totalFee"]),
        (&json!(5000), &json!(10_000))
    );
    assert_eq!(
        (&mempool["incrementalFeeRate"], &mempool["unbroadcast"]),
        (&json!(0.1), &json!(3))
    );
    assert_eq!(mempool["fullRbf"], Value::Null);
    let estimates = mempool["estimates"].as_array().unwrap();
    assert_eq!(estimates.len(), 8);
    assert_eq!(estimates[6], json!({"blocks": 144, "feeRate": 0.167}));
    assert_eq!(estimates[7], json!({"blocks": 1008, "feeRate": null}));
    assert_eq!(
        mempool["nextBlock"],
        json!({
            "txCount": 2, "weight": 961, "totalFee": 523,
            "feeRates": [1.0, 1.0, 1.0, 3.0, 3.0, 3.0, 3.0],
            "transactions": [
                {"txid": WAITING_TX, "vsize": 141, "fee": 423, "feeRate": 3.0, "enteredAt": null},
                {"txid": MINED_TX, "vsize": 100, "fee": 100, "feeRate": 1.0, "enteredAt": null},
            ],
        })
    );
    let sample = &mempool["sample"];
    let size = sample["size"].as_u64().unwrap();
    assert!((800..1000).contains(&size), "{size}");
    assert_eq!(
        sample["bands"][4],
        json!({"upTo": 1.0, "txCount": size, "vbytes": size * 100})
    );
    let transactions = sample["transactions"].as_array().unwrap();
    assert_eq!(transactions.len(), 200);
    assert!(
        transactions
            .windows(2)
            .all(|pair| { pair[0]["enteredAt"].as_u64() > pair[1]["enteredAt"].as_u64() })
    );

    let network = server.json("/api/network/ipv4").await;
    assert_eq!(
        (&network["network"], &network["known"]),
        (&json!("ipv4"), &json!(1))
    );
    assert_eq!(
        network["version"],
        server.json("/api/snapshot").await["addrs"]["version"]
    );
    assert_eq!(
        (&network["tried"], &network["fresh"]),
        (&Value::Null, &Value::Null)
    );
    assert_eq!(server.json("/api/network/i2p").await["known"], 0);
    let response = server.request("/api/network/tor", "identity").await;
    assert_eq!(response.status(), 404);
}

#[tokio::test(flavor = "multi_thread")]
async fn reports_the_mempool_without_a_template_or_batches() {
    let dir = TempDir::new("bare-mempool");
    std::fs::write(dir.0.join("cookie"), "__cookie__:first").unwrap();
    let node = Node::new(5);
    {
        let mut node = node.lock().unwrap();
        node.mempool = 25;
        node.no_template = true;
        node.refuses_batches = true;
    }
    let url = serve_node(node.clone()).await;
    let server = Server::start(&dir.0, Some(&url)).await;
    let mempool = server.json("/api/mempool").await;
    assert_eq!(mempool["nextBlock"], Value::Null);
    assert_eq!(mempool["sample"]["size"], 22);

    let elsewhere = TempDir::new("no-mempool");
    let away = Server::start(&elsewhere.0, None).await;
    let response = away.request("/api/mempool", "identity").await;
    assert_eq!(response.status(), 503);
}

#[tokio::test(flavor = "multi_thread")]
async fn counts_the_halving_eras() {
    let dir = TempDir::new("era");
    std::fs::write(dir.0.join("cookie"), "__cookie__:first").unwrap();
    let node = Node::new(30);
    let url = serve_node(node.clone()).await;
    let server = Server::start(&dir.0, Some(&url)).await;
    let _stream = server.request("/api/stream", "identity").await;
    server
        .until("the chain", |s| s["chainCache"]["complete"] == true)
        .await;
    let era = server.json("/api/era/0").await;
    assert_eq!(
        era["epochs"],
        json!([{
            "firstHeight": 0, "difficulty": 1.5, "changePct": null, "blocks": 30, "txCount": 465,
            "meanInterval": 600.0,
        }])
    );
    assert_eq!(
        (&era["lastHeight"], &era["complete"]),
        (&json!(29), &json!(false))
    );
    assert_eq!(era["busiest"][0], json!({"height": 29, "txCount": 30}));
    assert_eq!(era["slowest"][0], json!({"height": 1, "interval": 600}));
    assert_eq!(server.json("/api/era/0").await, era);

    node.lock().unwrap().chain.push("a30".into());
    server
        .until("a block", |s| s["chainCache"]["height"] == 30)
        .await;
    assert_eq!(server.json("/api/era/0").await["lastHeight"], 30);
    for era in ["1", "20452", "4294967295", "99999999999", "-1", "x"] {
        let response = server.request(&format!("/api/era/{era}"), "identity").await;
        assert_eq!(response.status(), 404, "{era}");
    }

    let elsewhere = TempDir::new("no-era");
    let away = Server::start(&elsewhere.0, None).await;
    assert_eq!(away.request("/api/era/0", "identity").await.status(), 503);
}
