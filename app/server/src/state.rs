//! What the tasks share: the current state, the event stream, and the node's tip.

use std::{
    fs::File,
    io::{self, Write},
    path::Path,
    sync::{Arc, RwLock, atomic::AtomicUsize},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tokio::{
    sync::{Mutex, Notify, broadcast, watch},
    time::Instant,
};

use crate::{
    addrs::AddrBook, api::*, auth::Auth, chain::ChainCache, detail::BlockContents,
    indexer::Indexer, mempool::MempoolReport, rpc::Rpc,
};

const LOOKUP_INTERVAL: Duration = Duration::from_millis(100);

#[derive(Clone)]
pub struct Event {
    pub name: &'static str,
    pub data: Arc<str>,
}

/// How far the node has validated. `hash` is its best block, which a loaded
/// UTXO snapshot puts above `height`.
#[derive(Clone, PartialEq)]
pub struct Tip {
    pub hash: String,
    pub height: u32,
}

pub struct App {
    pub auth: Auth,
    pub rpc: Rpc,
    /// `None` while address lookup is off.
    pub indexer: Option<Indexer>,
    /// When the next lookup may ask the node.
    lookup_turn: Mutex<Instant>,
    pub block_contents: BlockContents,
    pub mempool_report: MempoolReport,
    /// Held while an era is counted, so that everyone waiting shares it.
    pub era_build: Mutex<()>,
    pub peers: RwLock<Vec<PeerDetail>>,
    pub snapshot: RwLock<Snapshot>,
    pub addrs: RwLock<AddrBook>,
    pub chain: RwLock<ChainCache>,
    pub events: broadcast::Sender<Event>,
    /// Open streams.
    pub watchers: AtomicUsize,
    /// Signalled when a stream opens.
    pub wake: Notify,
    /// `None` while the node cannot be used.
    pub tip: watch::Sender<Option<Tip>>,
    pub stop: watch::Sender<bool>,
}

impl App {
    pub fn new(
        auth: Auth,
        rpc: Rpc,
        indexer: Option<Indexer>,
        history: History,
        chain: ChainCache,
    ) -> Self {
        Self {
            auth,
            rpc,
            indexer,
            lookup_turn: Mutex::new(Instant::now()),
            block_contents: BlockContents::default(),
            mempool_report: MempoolReport::default(),
            era_build: Mutex::default(),
            peers: RwLock::default(),
            snapshot: RwLock::new(Snapshot {
                at_ms: 0,
                status: StatusEvent {
                    status: Status::Connecting,
                    status_message: Some("Connecting to Bitcoin".into()),
                },
                node: None,
                chain: None,
                mempool: None,
                network: None,
                traffic: None,
                peers: vec![],
                blocks: vec![],
                indexer: None,
                history,
                addrs: AddrsState::default(),
                chain_cache: chain.state(),
            }),
            addrs: RwLock::default(),
            chain: RwLock::new(chain),
            events: broadcast::channel(256).0,
            watchers: AtomicUsize::new(0),
            wake: Notify::new(),
            tip: watch::channel(None).0,
            stop: watch::channel(false).0,
        }
    }

    /// Runs a client's lookup alone and no sooner than `LOOKUP_INTERVAL` after the last.
    pub async fn paced<T>(&self, lookup: impl Future<Output = T>) -> T {
        let mut turn = self.lookup_turn.lock().await;
        tokio::time::sleep_until(*turn).await;
        // Set before as well, since a client that hangs up cancels the lookup.
        *turn = Instant::now() + LOOKUP_INTERVAL;
        let found = lookup.await;
        *turn = Instant::now() + LOOKUP_INTERVAL;
        found
    }

    /// The node's chain, as `getblockchaininfo` names it.
    pub fn chain_name(&self) -> String {
        let snapshot = self.snapshot.read().unwrap();
        let chain = snapshot.chain.as_ref();
        chain.map_or("main".into(), |chain| chain.chain.clone())
    }

    /// Records the Electrum server's name, `None` while it cannot be reached.
    pub fn set_indexer(&self, name: Option<String>) {
        let mut snapshot = self.snapshot.write().unwrap();
        if snapshot.indexer != name {
            self.emit("indexer", &name);
            snapshot.indexer = name;
        }
    }

    pub fn emit(&self, name: &'static str, payload: &impl Serialize) {
        if self.events.receiver_count() > 0 {
            let data = serde_json::to_string(payload).unwrap().into();
            let _ = self.events.send(Event { name, data });
        }
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64
}

pub fn now_s() -> u64 {
    now_ms() / 1000
}

pub fn load_history(path: &Path) -> History {
    let mut history: History = std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    if !history.is_consistent() {
        return History::default();
    }
    history.trim(now_s());
    history
}

/// Replaces `path` so that a crash leaves either the old contents or the new.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let staged = path.with_extension("tmp");
    let mut file = File::create(&staged)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    std::fs::rename(&staged, path)?;
    File::open(path.parent().unwrap())?.sync_all()
}
