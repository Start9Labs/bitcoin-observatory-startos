//! The wire types of `app/scene/src/api.ts`.

use std::net::IpAddr;

use serde::{Deserialize, Serialize};

pub const EPOCH_BLOCKS: u32 = 2016;
pub const HALVING_BLOCKS: u32 = 210_000;
pub const CHUNK_BLOCKS: u32 = 50_400;
pub const RECENT_BLOCKS: usize = 24;
pub const HISTORY_SAMPLES: usize = 1440;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Network {
    Ipv4,
    Ipv6,
    Onion,
    I2p,
    Cjdns,
}

pub const NETWORKS: [Network; 5] = [
    Network::Ipv4,
    Network::Ipv6,
    Network::Onion,
    Network::I2p,
    Network::Cjdns,
];

impl Network {
    pub fn named(name: &str) -> Option<Self> {
        Some(match name {
            "ipv4" => Self::Ipv4,
            "ipv6" => Self::Ipv6,
            "onion" => Self::Onion,
            "i2p" => Self::I2p,
            "cjdns" => Self::Cjdns,
            _ => return None,
        })
    }

    pub fn of_address(address: &str) -> Option<Self> {
        if address.ends_with(".onion") {
            Some(Self::Onion)
        } else if address.ends_with(".b32.i2p") {
            Some(Self::I2p)
        } else {
            Some(match address.parse().ok()? {
                IpAddr::V4(_) => Self::Ipv4,
                IpAddr::V6(ip) if ip.octets()[0] == 0xfc => Self::Cjdns,
                IpAddr::V6(_) => Self::Ipv6,
            })
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Connecting,
    Ok,
    Error,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub at_ms: u64,
    #[serde(flatten)]
    pub status: StatusEvent,
    pub node: Option<NodeInfo>,
    pub chain: Option<ChainInfo>,
    pub mempool: Option<MempoolInfo>,
    pub network: Option<NetworkInfo>,
    pub traffic: Option<Traffic>,
    pub peers: Vec<Peer>,
    pub blocks: Vec<BlockSummary>,
    pub indexer: Option<String>,
    pub history: History,
    pub addrs: AddrsState,
    pub chain_cache: ChainCacheState,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusEvent {
    pub status: Status,
    pub status_message: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeInfo {
    pub version: u64,
    pub subversion: String,
    pub protocol_version: u64,
    pub services: Vec<String>,
    pub started_at: u64,
    pub memory: Memory,
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Memory {
    pub used: u64,
    pub free: u64,
    pub total: u64,
    pub locked: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChainInfo {
    pub chain: String,
    pub blocks: u32,
    pub headers: u32,
    pub best_block_hash: String,
    pub time: u64,
    pub median_time: u64,
    pub difficulty: f64,
    pub verification_progress: f64,
    pub initial_block_download: bool,
    pub size_on_disk: u64,
    pub pruned: bool,
    pub prune_height: Option<u32>,
    pub prune_target_size: Option<u64>,
    pub network_hashps: Option<f64>,
    pub warnings: Vec<String>,
    pub background_validation: Option<BackgroundValidation>,
    pub indexes: Vec<Index>,
    pub stale_tips: Vec<StaleTip>,
    pub deployments: Vec<Deployment>,
    pub retarget: Retarget,
    pub halving: Halving,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundValidation {
    pub blocks: u32,
    pub snapshot_height: u32,
}

#[derive(Clone, Serialize)]
pub struct Index {
    pub name: String,
    pub synced: bool,
    pub height: u32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StaleTip {
    pub height: u32,
    pub hash: String,
    pub branch_len: u32,
    pub status: String,
}

#[derive(Clone, Serialize)]
pub struct Deployment {
    pub name: String,
    pub r#type: String,
    pub active: bool,
    pub height: Option<u32>,
    pub bip9: Option<Bip9>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bip9 {
    pub status: String,
    pub start_time: i64,
    pub timeout: i64,
    pub signalling: Option<Signalling>,
}

#[derive(Clone, Serialize)]
pub struct Signalling {
    pub period: u32,
    pub threshold: u32,
    pub elapsed: u32,
    pub count: u32,
    pub possible: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Retarget {
    pub epoch: u32,
    pub blocks_into_epoch: u32,
    pub blocks_remaining: u32,
    pub epoch_start_time: u64,
    pub estimated_change_pct: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Halving {
    pub era: u32,
    pub next_height: u32,
    pub blocks_remaining: u32,
    pub subsidy: u64,
}

#[derive(Clone, Serialize)]
pub struct MempoolInfo {
    #[serde(flatten)]
    pub summary: MempoolSummary,
    pub estimates: Estimates,
}

/// What `MempoolInfo` and `MempoolDetail` share.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MempoolSummary {
    pub loaded: bool,
    pub tx_count: u64,
    pub vbytes: u64,
    pub memory_usage: u64,
    pub max_memory: u64,
    pub total_fee: u64,
    pub min_fee_rate: f64,
    pub relay_fee_rate: f64,
}

#[derive(Clone, Default, Serialize)]
pub struct Estimates {
    pub fast: Option<f64>,
    pub medium: Option<f64>,
    pub slow: Option<f64>,
}

#[derive(Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkInfo {
    pub network_active: bool,
    pub connections: usize,
    pub connections_in: usize,
    pub connections_out: usize,
    pub local_addresses: Vec<LocalAddress>,
    pub reach: Vec<Reach>,
}

#[derive(Clone, PartialEq, Serialize)]
pub struct LocalAddress {
    pub address: String,
    pub port: u16,
    pub score: i64,
    pub network: Network,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ReachState {
    Inbound,
    Outbound,
    Off,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reach {
    pub network: Network,
    pub state: ReachState,
    pub peers_in: usize,
    pub peers_out: usize,
    pub known: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Traffic {
    pub total_recv: u64,
    pub total_sent: u64,
    pub recv_rate: u64,
    pub send_rate: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Peer {
    pub id: i64,
    pub addr: String,
    pub network: Network,
    pub inbound: bool,
    pub connection_type: String,
    pub transport: String,
    pub connected_at: u64,
    pub ping_ms: Option<f64>,
    pub min_ping_ms: Option<f64>,
    pub version: u64,
    pub subver: String,
    pub services: Vec<String>,
    pub relay_txes: bool,
    pub synced_headers: i64,
    pub synced_blocks: i64,
    pub bytes_sent: u64,
    pub bytes_recv: u64,
    pub send_rate: u64,
    pub recv_rate: u64,
    pub tx_send_rate: u64,
    pub tx_recv_rate: u64,
    pub last_transaction: u64,
    pub last_block: u64,
    pub min_fee_filter: f64,
    pub hb_to: bool,
    pub hb_from: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockSummary {
    pub height: u32,
    pub hash: String,
    pub time: u64,
    pub median_time: u64,
    pub tx_count: u32,
    pub size: Option<u64>,
    pub weight: Option<u64>,
    pub total_fee: Option<u64>,
    pub subsidy: Option<u64>,
    pub fee_rates: Option<[f64; 7]>,
    pub received_at_ms: Option<u64>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct History {
    pub t: Vec<u64>,
    pub peers: Vec<u64>,
    pub mempool_tx: Vec<u64>,
    pub mempool_vbytes: Vec<u64>,
    pub recv_rate: Vec<u64>,
    pub send_rate: Vec<u64>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    pub t: u64,
    pub peers: u64,
    pub mempool_tx: u64,
    pub mempool_vbytes: u64,
    pub recv_rate: u64,
    pub send_rate: u64,
}

impl History {
    pub fn push(&mut self, sample: &Sample) {
        self.t.push(sample.t);
        self.peers.push(sample.peers);
        self.mempool_tx.push(sample.mempool_tx);
        self.mempool_vbytes.push(sample.mempool_vbytes);
        self.recv_rate.push(sample.recv_rate);
        self.send_rate.push(sample.send_rate);
        self.trim(sample.t);
    }

    pub fn trim(&mut self, now: u64) {
        let expired = self.t.partition_point(|t| t + 86_400 <= now);
        let excess = expired.max(self.t.len().saturating_sub(HISTORY_SAMPLES));
        for column in self.columns() {
            column.drain(..excess);
        }
    }

    pub fn is_consistent(&mut self) -> bool {
        let len = self.t.len();
        self.columns().iter().all(|column| column.len() == len)
    }

    fn columns(&mut self) -> [&mut Vec<u64>; 6] {
        [
            &mut self.t,
            &mut self.peers,
            &mut self.mempool_tx,
            &mut self.mempool_vbytes,
            &mut self.recv_rate,
            &mut self.send_rate,
        ]
    }
}

#[derive(Clone, Copy, Default, Serialize)]
pub struct AddrsState {
    pub version: u32,
    pub count: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct ChainCacheState {
    pub height: i64,
    pub complete: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockEvent {
    pub block: BlockSummary,
    pub delivered_by: Option<i64>,
    pub mempool_tx_before: u64,
    pub mempool_tx_after: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AddrDetail {
    pub address: String,
    pub port: u16,
    pub network: Network,
    pub services: Vec<String>,
    pub last_seen: u32,
}

#[derive(Serialize)]
pub struct Epochs {
    pub difficulty: Vec<f64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub authenticated: bool,
    pub password_set: bool,
}

#[derive(Default, Serialize)]
pub struct SearchResponse {
    pub results: Vec<SearchResult>,
    pub note: Option<String>,
}

impl From<SearchResult> for SearchResponse {
    fn from(result: SearchResult) -> Self {
        Self {
            results: vec![result],
            note: None,
        }
    }
}

#[derive(Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SearchResult {
    Block {
        height: u32,
        hash: String,
        time: u32,
        tx_count: u32,
    },
    Peer {
        id: i64,
        addr: String,
        network: Network,
        subver: String,
    },
    Address {
        index: usize,
        address: String,
        port: u16,
        network: Network,
    },
    BitcoinAddress {
        address: String,
        balance: u64,
        tx_count: usize,
    },
    Tx {
        txid: String,
        height: Option<u32>,
        time: Option<u32>,
        confirmations: u64,
        vsize: u64,
        inputs: usize,
        outputs: usize,
        output_value: u64,
        fee: Option<u64>,
    },
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerDetail {
    #[serde(flatten)]
    pub peer: Peer,
    pub addr_bind: Option<String>,
    pub addr_local: Option<String>,
    pub last_send: u64,
    pub last_recv: u64,
    pub time_offset: i64,
    pub permissions: Vec<String>,
    pub addr_relay_enabled: bool,
    pub addr_processed: u64,
    pub addr_rate_limited: u64,
    pub inflight: Vec<u32>,
    pub mapped_as: Option<u32>,
    pub sent_by_message: Vec<(String, u64)>,
    pub recv_by_message: Vec<(String, u64)>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockDetail {
    pub height: u32,
    pub hash: String,
    pub confirmations: i64,
    pub time: u32,
    pub median_time: u64,
    pub interval: Option<i64>,
    pub version: i64,
    pub version_hex: String,
    pub merkle_root: String,
    pub nonce: u32,
    pub bits: String,
    pub difficulty: f64,
    pub chainwork: String,
    pub previous_hash: Option<String>,
    pub next_hash: Option<String>,
    pub tx_count: u32,
    pub size: Option<u64>,
    pub stripped_size: Option<u64>,
    pub weight: Option<u64>,
    pub stats: Option<BlockStats>,
    pub coinbase: Option<Coinbase>,
}

/// Read from `getblockstats` under its names, written under the wire's.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all(serialize = "camelCase"))]
pub struct BlockStats {
    #[serde(rename(deserialize = "ins"))]
    pub inputs: u64,
    #[serde(rename(deserialize = "outs"))]
    pub outputs: u64,
    pub total_out: u64,
    #[serde(rename(deserialize = "totalfee"))]
    pub total_fee: u64,
    pub subsidy: u64,
    #[serde(rename(deserialize = "avgfee"))]
    pub avg_fee: u64,
    #[serde(rename(deserialize = "medianfee"))]
    pub median_fee: u64,
    #[serde(rename(deserialize = "minfee"))]
    pub min_fee: u64,
    #[serde(rename(deserialize = "maxfee"))]
    pub max_fee: u64,
    #[serde(rename(deserialize = "avgfeerate"))]
    pub avg_fee_rate: f64,
    #[serde(rename(deserialize = "minfeerate"))]
    pub min_fee_rate: f64,
    #[serde(rename(deserialize = "maxfeerate"))]
    pub max_fee_rate: f64,
    #[serde(rename(deserialize = "feerate_percentiles"))]
    pub fee_rate_percentiles: [f64; 5],
    #[serde(rename(deserialize = "avgtxsize"))]
    pub avg_tx_size: u64,
    #[serde(rename(deserialize = "mediantxsize"))]
    pub median_tx_size: u64,
    #[serde(rename(deserialize = "mintxsize"))]
    pub min_tx_size: u64,
    #[serde(rename(deserialize = "maxtxsize"))]
    pub max_tx_size: u64,
    #[serde(rename(deserialize = "swtxs"))]
    pub segwit_txs: u64,
    #[serde(rename(deserialize = "utxo_increase_actual"))]
    pub utxo_increase: i64,
    #[serde(rename(deserialize = "utxo_size_inc_actual"))]
    pub utxo_size_increase: i64,
}

#[derive(Clone, Serialize)]
pub struct Coinbase {
    pub txid: String,
    pub tag: String,
    pub outputs: Vec<TxOutput>,
}

#[derive(Clone, Serialize)]
pub struct TxOutput {
    pub value: u64,
    pub address: Option<String>,
    pub r#type: String,
}

#[derive(Serialize)]
pub struct TxInput {
    pub txid: Option<String>,
    pub vout: Option<u32>,
    pub value: Option<u64>,
    pub address: Option<String>,
    pub sequence: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TxDetail {
    pub txid: String,
    pub wtxid: String,
    pub version: i64,
    pub locktime: u32,
    pub size: u64,
    pub vsize: u64,
    pub weight: u64,
    pub height: Option<u32>,
    pub block_hash: Option<String>,
    pub time: Option<u32>,
    pub confirmations: u64,
    pub fee: Option<u64>,
    pub fee_rate: Option<f64>,
    pub input_count: usize,
    pub output_count: usize,
    pub inputs: Vec<TxInput>,
    pub outputs: Vec<TxOutput>,
    pub output_value: u64,
    pub replaceable: bool,
    pub mempool: Option<MempoolPlace>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MempoolPlace {
    pub entered_at: u64,
    pub ancestors: u64,
    pub descendants: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AddressDetail {
    pub address: String,
    pub r#type: &'static str,
    pub balance: u64,
    pub unconfirmed: i64,
    pub tx_count: usize,
    pub history: Vec<AddressTx>,
    pub heights: Vec<u32>,
}

#[derive(Clone, Serialize)]
pub struct AddressTx {
    pub txid: String,
    pub height: Option<u32>,
    pub time: Option<u32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MempoolDetail {
    pub at_ms: u64,
    #[serde(flatten)]
    pub summary: MempoolSummary,
    pub incremental_fee_rate: f64,
    pub unbroadcast: u64,
    pub full_rbf: Option<bool>,
    pub estimates: Vec<TargetEstimate>,
    pub next_block: Option<NextBlock>,
    pub sample: MempoolSample,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetEstimate {
    pub blocks: u32,
    pub fee_rate: Option<f64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NextBlock {
    pub tx_count: usize,
    pub weight: u64,
    pub total_fee: u64,
    pub fee_rates: [f64; 7],
    pub transactions: Vec<MempoolTx>,
}

#[derive(Serialize)]
pub struct MempoolSample {
    pub size: usize,
    pub bands: Vec<FeeBand>,
    pub transactions: Vec<MempoolTx>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeeBand {
    pub up_to: Option<f64>,
    pub tx_count: usize,
    pub vbytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MempoolTx {
    pub txid: String,
    pub vsize: u64,
    pub fee: u64,
    pub fee_rate: f64,
    pub entered_at: Option<u64>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkDetail {
    pub network: Network,
    pub version: u32,
    pub known: usize,
    pub tried: Option<u64>,
    pub fresh: Option<u64>,
    pub last_seen: Vec<LastSeenBand>,
    pub ports: Vec<PortCount>,
    pub other_ports: usize,
    pub services: Vec<ServiceCount>,
    pub blocks: Vec<BlockCount>,
}

#[derive(Clone, Serialize)]
pub struct LastSeenBand {
    pub within: Option<u32>,
    pub count: usize,
}

#[derive(Clone, Serialize)]
pub struct PortCount {
    pub port: u16,
    pub count: usize,
}

#[derive(Clone, Serialize)]
pub struct ServiceCount {
    pub name: String,
    pub count: usize,
}

#[derive(Clone, Serialize)]
pub struct BlockCount {
    pub prefix: String,
    pub count: usize,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EraDetail {
    pub era: u32,
    pub first_height: u32,
    pub last_height: u32,
    pub complete: bool,
    pub subsidy: u64,
    pub issued: u64,
    pub first_time: u32,
    pub last_time: u32,
    pub tx_count: u64,
    pub empty_blocks: usize,
    pub mean_interval: f64,
    pub median_interval: i64,
    pub out_of_order: usize,
    pub slowest: Vec<SlowBlock>,
    pub busiest: Vec<BusyBlock>,
    pub epochs: Vec<EraEpoch>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct SlowBlock {
    pub height: u32,
    pub interval: i64,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BusyBlock {
    pub height: u32,
    pub tx_count: u16,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EraEpoch {
    pub first_height: u32,
    pub difficulty: f64,
    pub change_pct: Option<f64>,
    pub blocks: usize,
    pub tx_count: u64,
    pub mean_interval: f64,
}
