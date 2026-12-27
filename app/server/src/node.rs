//! Bitcoin's RPC answers, and their conversion to the wire types.

use std::collections::{BTreeMap, HashMap};

use serde::Deserialize;

use crate::api::*;

/// BTC per kvB to sat/vB, exact to the satoshi per kvB.
pub fn fee_rate(btc_per_kvb: f64) -> f64 {
    (btc_per_kvb * 1e8).round() / 1000.0
}

pub fn satoshis(btc: f64) -> u64 {
    (btc * 1e8).round() as u64
}

pub fn rate(before: u64, after: u64, seconds: f64) -> u64 {
    (after.saturating_sub(before) as f64 / seconds).round() as u64
}

#[derive(Clone, Deserialize)]
pub struct BlockchainInfo {
    pub chain: String,
    pub blocks: u32,
    pub headers: u32,
    pub bestblockhash: String,
    pub difficulty: f64,
    #[serde(default)]
    pub time: u64,
    pub mediantime: u64,
    pub verificationprogress: f64,
    pub initialblockdownload: bool,
    pub size_on_disk: u64,
    pub pruned: bool,
    pub pruneheight: Option<u32>,
    pub prune_target_size: Option<u64>,
    pub warnings: Warnings,
}

/// One string before Core 28, a list since.
#[derive(Clone, Deserialize)]
#[serde(untagged)]
pub enum Warnings {
    One(String),
    Many(Vec<String>),
}

impl Warnings {
    pub fn list(&self) -> Vec<String> {
        match self {
            Self::One(warning) if warning.is_empty() => vec![],
            Self::One(warning) => vec![warning.clone()],
            Self::Many(warnings) => warnings.clone(),
        }
    }
}

#[derive(Clone, Deserialize)]
pub struct Header {
    pub hash: String,
    pub height: u32,
    pub time: u32,
    pub mediantime: u64,
    #[serde(rename = "nTx")]
    pub n_tx: u32,
    pub difficulty: f64,
    pub previousblockhash: Option<String>,
}

impl Header {
    pub fn summary(self, stats: Option<SummaryStats>, received_at_ms: Option<u64>) -> BlockSummary {
        let mut block = BlockSummary {
            height: self.height,
            hash: self.hash,
            time: self.time.into(),
            median_time: self.mediantime,
            tx_count: self.n_tx,
            size: None,
            weight: None,
            total_fee: None,
            subsidy: None,
            fee_rates: None,
            received_at_ms,
        };
        if let Some(stats) = stats {
            stats.fill(&mut block);
        }
        block
    }
}

pub const SUMMARY_STATS: [&str; 7] = [
    "total_size",
    "total_weight",
    "totalfee",
    "subsidy",
    "minfeerate",
    "maxfeerate",
    "feerate_percentiles",
];

#[derive(Deserialize)]
pub struct SummaryStats {
    total_size: u64,
    total_weight: u64,
    totalfee: u64,
    subsidy: u64,
    minfeerate: f64,
    maxfeerate: f64,
    feerate_percentiles: [f64; 5],
}

impl SummaryStats {
    pub fn fill(&self, block: &mut BlockSummary) {
        // getblockstats leaves the coinbase out of its totals.
        block.size = Some(self.total_size);
        block.weight = Some(self.total_weight);
        block.total_fee = Some(self.totalfee);
        block.subsidy = Some(self.subsidy);
        let [p10, p25, p50, p75, p90] = self.feerate_percentiles;
        block.fee_rates = Some([self.minfeerate, p10, p25, p50, p75, p90, self.maxfeerate]);
    }
}

#[derive(Deserialize)]
pub struct ChainTip {
    height: u32,
    hash: String,
    branchlen: u32,
    status: String,
}

pub fn stale_tips(mut tips: Vec<ChainTip>) -> Vec<StaleTip> {
    tips.retain(|tip| tip.status != "active" && tip.branchlen > 0);
    tips.sort_by_key(|tip| std::cmp::Reverse(tip.height));
    tips.truncate(64);
    tips.into_iter()
        .map(|tip| StaleTip {
            height: tip.height,
            hash: tip.hash,
            branch_len: tip.branchlen,
            status: tip.status,
        })
        .collect()
}

#[derive(Deserialize)]
pub struct MiningInfo {
    pub networkhashps: Option<f64>,
}

#[derive(Deserialize)]
pub struct FeeEstimate {
    pub feerate: Option<f64>,
}

#[derive(Deserialize)]
pub struct ChainStates {
    pub chainstates: Vec<ChainState>,
}

#[derive(Deserialize)]
pub struct ChainState {
    pub blocks: u32,
    pub snapshot_blockhash: Option<String>,
    pub validated: bool,
}

#[derive(Deserialize)]
pub struct IndexInfo {
    pub synced: bool,
    best_block_height: u32,
}

pub fn indexes(info: BTreeMap<String, IndexInfo>) -> Vec<Index> {
    info.into_iter()
        .map(|(name, index)| Index {
            name,
            synced: index.synced,
            height: index.best_block_height,
        })
        .collect()
}

#[derive(Deserialize)]
pub struct DeploymentInfo {
    deployments: BTreeMap<String, DeploymentState>,
}

#[derive(Deserialize)]
struct DeploymentState {
    r#type: String,
    active: bool,
    height: Option<u32>,
    bip9: Option<Bip9State>,
}

#[derive(Deserialize)]
struct Bip9State {
    status: String,
    start_time: i64,
    timeout: i64,
    statistics: Option<Statistics>,
}

/// Without `threshold` and `possible` once the deployment is locked in.
#[derive(Deserialize)]
struct Statistics {
    period: u32,
    threshold: Option<u32>,
    elapsed: u32,
    count: u32,
    possible: Option<bool>,
}

impl Bip9State {
    fn wire(self) -> Bip9 {
        Bip9 {
            signalling: self.statistics.and_then(|statistics| {
                Some(Signalling {
                    period: statistics.period,
                    threshold: statistics.threshold?,
                    elapsed: statistics.elapsed,
                    count: statistics.count,
                    possible: statistics.possible?,
                })
            }),
            status: self.status,
            start_time: self.start_time,
            timeout: self.timeout,
        }
    }
}

pub fn deployments(info: DeploymentInfo) -> Vec<Deployment> {
    let mut list: Vec<_> = info
        .deployments
        .into_iter()
        .map(|(name, state)| Deployment {
            name,
            r#type: state.r#type,
            active: state.active,
            height: state.height,
            bip9: state.bip9.map(Bip9State::wire),
        })
        .collect();
    list.sort_by_key(|deployment| deployment.height.unwrap_or(u32::MAX));
    list
}

#[derive(Deserialize)]
pub struct MempoolState {
    #[serde(default)]
    loaded: bool,
    size: u64,
    bytes: u64,
    usage: u64,
    #[serde(default)]
    total_fee: f64,
    maxmempool: u64,
    mempoolminfee: f64,
    minrelaytxfee: f64,
    #[serde(default)]
    pub incrementalrelayfee: f64,
    #[serde(default)]
    pub unbroadcastcount: u64,
    pub fullrbf: Option<bool>,
}

impl MempoolState {
    pub fn summary(&self) -> MempoolSummary {
        MempoolSummary {
            loaded: self.loaded,
            tx_count: self.size,
            vbytes: self.bytes,
            memory_usage: self.usage,
            max_memory: self.maxmempool,
            total_fee: satoshis(self.total_fee),
            min_fee_rate: fee_rate(self.mempoolminfee),
            relay_fee_rate: fee_rate(self.minrelaytxfee),
        }
    }

    pub fn wire(&self, estimates: Estimates) -> MempoolInfo {
        MempoolInfo {
            summary: self.summary(),
            estimates,
        }
    }
}

#[derive(Clone, Copy, Deserialize)]
pub struct NetTotals {
    pub totalbytesrecv: u64,
    pub totalbytessent: u64,
}

#[derive(Deserialize)]
pub struct MemoryInfo {
    pub locked: Memory,
}

#[derive(Deserialize)]
pub struct NetState {
    pub version: u64,
    pub subversion: String,
    pub protocolversion: u64,
    #[serde(default)]
    pub localservicesnames: Vec<String>,
    networkactive: bool,
    networks: Vec<NetworkRow>,
    localaddresses: Vec<LocalAddr>,
}

#[derive(Deserialize)]
struct NetworkRow {
    name: String,
    reachable: bool,
}

#[derive(Deserialize)]
struct LocalAddr {
    address: String,
    port: u16,
    score: i64,
}

impl NetState {
    pub fn wire(&self, peers: &[Peer], known: [u64; 5]) -> NetworkInfo {
        let connections_in = peers.iter().filter(|peer| peer.inbound).count();
        let local_addresses: Vec<_> = self
            .localaddresses
            .iter()
            .filter_map(|local| {
                Some(LocalAddress {
                    address: local.address.clone(),
                    port: local.port,
                    score: local.score,
                    network: Network::of_address(&local.address)?,
                })
            })
            .collect();
        let reach = NETWORKS.map(|network| {
            let on = |inbound| {
                peers
                    .iter()
                    .filter(|peer| peer.network == network && peer.inbound == inbound)
                    .count()
            };
            let peers_in = on(true);
            Reach {
                network,
                state: if !self
                    .networks
                    .iter()
                    .any(|row| row.reachable && Network::named(&row.name) == Some(network))
                {
                    ReachState::Off
                } else if peers_in > 0
                    || local_addresses.iter().any(|local| local.network == network)
                {
                    ReachState::Inbound
                } else {
                    ReachState::Outbound
                },
                peers_in,
                peers_out: on(false),
                known: known[network as usize],
            }
        });
        NetworkInfo {
            network_active: self.networkactive,
            connections: peers.len(),
            connections_in,
            connections_out: peers.len() - connections_in,
            local_addresses,
            reach: reach.into(),
        }
    }
}

#[derive(Clone, Deserialize)]
pub struct PeerInfo {
    pub id: i64,
    addr: String,
    #[serde(default)]
    network: String,
    #[serde(default)]
    servicesnames: Vec<String>,
    #[serde(default)]
    relaytxes: bool,
    #[serde(default)]
    last_transaction: u64,
    #[serde(default)]
    last_block: u64,
    pub bytessent: u64,
    pub bytesrecv: u64,
    conntime: u64,
    pingtime: Option<f64>,
    minping: Option<f64>,
    version: u64,
    subver: String,
    inbound: bool,
    #[serde(default)]
    bip152_hb_to: bool,
    #[serde(default)]
    bip152_hb_from: bool,
    #[serde(default)]
    synced_headers: i64,
    #[serde(default)]
    synced_blocks: i64,
    #[serde(default)]
    minfeefilter: f64,
    #[serde(default)]
    pub bytessent_per_msg: HashMap<String, u64>,
    #[serde(default)]
    pub bytesrecv_per_msg: HashMap<String, u64>,
    #[serde(default)]
    connection_type: String,
    transport_protocol_type: Option<String>,
    addrbind: Option<String>,
    addrlocal: Option<String>,
    #[serde(default)]
    lastsend: u64,
    #[serde(default)]
    lastrecv: u64,
    #[serde(default)]
    timeoffset: i64,
    #[serde(default)]
    permissions: Vec<String>,
    #[serde(default)]
    addr_relay_enabled: bool,
    #[serde(default)]
    addr_processed: u64,
    #[serde(default)]
    addr_rate_limited: u64,
    #[serde(default)]
    inflight: Vec<u32>,
    mapped_as: Option<u32>,
}

fn by_size(counts: HashMap<String, u64>) -> Vec<(String, u64)> {
    let mut counts: Vec<_> = counts.into_iter().collect();
    counts.sort_by(|(a, x), (b, y)| y.cmp(x).then_with(|| a.cmp(b)));
    counts
}

/// A peer's byte counters: sent, received, and the `tx` messages of each.
pub type Counters = [u64; 4];

impl PeerInfo {
    pub fn counters(&self) -> Counters {
        let tx = |counts: &HashMap<String, u64>| counts.get("tx").copied().unwrap_or(0);
        [
            self.bytessent,
            self.bytesrecv,
            tx(&self.bytessent_per_msg),
            tx(&self.bytesrecv_per_msg),
        ]
    }

    /// `before` is this peer's counters at the previous poll and the seconds since.
    pub fn wire(self, before: Option<(Counters, f64)>) -> PeerDetail {
        let now = self.counters();
        let [send_rate, recv_rate, tx_send_rate, tx_recv_rate] = match before {
            Some((before, seconds)) => std::array::from_fn(|i| rate(before[i], now[i], seconds)),
            None => [0; 4],
        };
        let peer = Peer {
            id: self.id,
            network: Network::named(&self.network).unwrap_or(if self.addr.starts_with('[') {
                Network::Ipv6
            } else {
                Network::Ipv4
            }),
            addr: self.addr,
            inbound: self.inbound,
            connection_type: self.connection_type,
            transport: self.transport_protocol_type.unwrap_or("v1".into()),
            connected_at: self.conntime,
            ping_ms: self.pingtime.map(|s| s * 1000.0),
            min_ping_ms: self.minping.map(|s| s * 1000.0),
            version: self.version,
            subver: self.subver,
            services: self.servicesnames,
            relay_txes: self.relaytxes,
            synced_headers: self.synced_headers,
            synced_blocks: self.synced_blocks,
            bytes_sent: self.bytessent,
            bytes_recv: self.bytesrecv,
            send_rate,
            recv_rate,
            tx_send_rate,
            tx_recv_rate,
            last_transaction: self.last_transaction,
            last_block: self.last_block,
            min_fee_filter: fee_rate(self.minfeefilter),
            hb_to: self.bip152_hb_to,
            hb_from: self.bip152_hb_from,
        };
        PeerDetail {
            peer,
            addr_bind: self.addrbind,
            addr_local: self.addrlocal,
            last_send: self.lastsend,
            last_recv: self.lastrecv,
            time_offset: self.timeoffset,
            permissions: self.permissions,
            addr_relay_enabled: self.addr_relay_enabled,
            addr_processed: self.addr_processed,
            addr_rate_limited: self.addr_rate_limited,
            inflight: self.inflight,
            mapped_as: self.mapped_as,
            sent_by_message: by_size(self.bytessent_per_msg),
            recv_by_message: by_size(self.bytesrecv_per_msg),
        }
    }
}

/// Blocks into an epoch before its pace says anything: one day's worth.
const RETARGET_MIN_BLOCKS: u32 = 144;

pub fn retarget(height: u32, tip_time: u64, epoch_start_time: u64) -> Retarget {
    let blocks_into_epoch = height % EPOCH_BLOCKS;
    Retarget {
        epoch: height / EPOCH_BLOCKS,
        blocks_into_epoch,
        blocks_remaining: EPOCH_BLOCKS - blocks_into_epoch,
        epoch_start_time,
        estimated_change_pct: (blocks_into_epoch >= RETARGET_MIN_BLOCKS).then(|| {
            let elapsed = tip_time.saturating_sub(epoch_start_time).max(1) as f64;
            // Consensus limits one retarget to a factor of four.
            ((f64::from(blocks_into_epoch) * 600.0 / elapsed).clamp(0.25, 4.0) - 1.0) * 100.0
        }),
    }
}

pub fn halving(height: u32) -> Halving {
    let era = height / HALVING_BLOCKS;
    let next_height = (era + 1) * HALVING_BLOCKS;
    Halving {
        era,
        next_height,
        blocks_remaining: next_height - height,
        subsidy: 5_000_000_000u64.checked_shr(era).unwrap_or(0),
    }
}

/// The names Bitcoin gives the set bits, as in its `servicesnames`.
pub fn service_names(services: u64) -> Vec<String> {
    (0..64)
        .filter(|bit| services >> bit & 1 == 1)
        .map(|bit| match bit {
            0 => "NETWORK".into(),
            2 => "BLOOM".into(),
            3 => "WITNESS".into(),
            6 => "COMPACT_FILTERS".into(),
            10 => "NETWORK_LIMITED".into(),
            11 => "P2P_V2".into(),
            _ => format!("UNKNOWN[2^{bit}]"),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn converts_units() {
        assert_eq!(fee_rate(0.00000129), 0.129);
        assert_eq!(fee_rate(0.00001), 1.0);
        assert_eq!(satoshis(0.05161618), 5_161_618);
        assert_eq!(satoshis(20_999_999.976_9), 2_099_999_997_690_000);
    }

    fn peer(patch: serde_json::Value) -> PeerInfo {
        let mut info = json!({
            "id": 3, "addr": "127.0.0.1:50000", "network": "not_publicly_routable",
            "bytessent": 1000, "bytesrecv": 2000, "conntime": 1, "version": 70016,
            "subver": "/Satoshi:32.0.0/", "inbound": true, "minfeefilter": 0.00001,
            "bytessent_per_msg": {"tx": 100}, "pingtime": 0.25,
        });
        info.as_object_mut()
            .unwrap()
            .extend(patch.as_object().unwrap().clone());
        serde_json::from_value(info).unwrap()
    }

    #[test]
    fn peer_rates_need_an_earlier_reading() {
        let before = peer(json!({})).counters();
        let later = || {
            peer(json!({
                "bytessent": 5000, "bytesrecv": 2000,
                "bytessent_per_msg": {"tx": 1100}, "bytesrecv_per_msg": {"tx": 50},
            }))
        };
        let moving = later().wire(Some((before, 2.0))).peer;
        assert_eq!(
            [
                moving.send_rate,
                moving.recv_rate,
                moving.tx_send_rate,
                moving.tx_recv_rate
            ],
            [2000, 0, 500, 25]
        );
        let first = later().wire(None).peer;
        assert_eq!((first.send_rate, first.tx_send_rate), (0, 0));
    }

    #[test]
    fn places_peers_bitcoin_does_not() {
        let v4 = peer(json!({})).wire(None).peer;
        assert_eq!((v4.network, v4.ping_ms), (Network::Ipv4, Some(250.0)));
        assert_eq!(v4.transport, "v1");
        let v6 = peer(json!({"addr": "[fc12::1]:8333"})).wire(None).peer;
        assert_eq!(v6.network, Network::Ipv6);
        let onion = peer(json!({"network": "onion"})).wire(None).peer;
        assert_eq!(onion.network, Network::Onion);
    }

    #[test]
    fn reach_per_network() {
        let row = |name, reachable| json!({"name": name, "reachable": reachable});
        let net: NetState = serde_json::from_value(json!({
            "version": 320000, "subversion": "", "protocolversion": 70016, "networkactive": true,
            "networks": [
                row("ipv4", true), row("ipv6", true), row("onion", true),
                row("i2p", true), row("cjdns", false),
            ],
            "localaddresses": [
                {"address": "example.b32.i2p", "port": 0, "score": 4},
                {"address": "fc00::7", "port": 8333, "score": 1},
                {"address": "2001:db8::7", "port": 8333, "score": 1},
            ],
        }))
        .unwrap();
        let peers = [
            peer(json!({"network": "onion"})).wire(None).peer,
            peer(json!({"network": "ipv4", "inbound": false}))
                .wire(None)
                .peer,
        ];
        let network = net.wire(&peers, [9, 0, 0, 0, 1]);
        let states: Vec<_> = network.reach.iter().map(|reach| reach.state).collect();
        use ReachState::*;
        assert_eq!(states, [Outbound, Inbound, Inbound, Inbound, Off]);
        assert_eq!(
            network.reach[0],
            Reach {
                network: Network::Ipv4,
                state: Outbound,
                peers_in: 0,
                peers_out: 1,
                known: 9,
            }
        );
        assert_eq!(network.local_addresses[1].network, Network::Cjdns);
        assert_eq!((network.connections_in, network.connections_out), (1, 1));
    }

    #[test]
    fn retarget_projects_the_pace_of_the_epoch() {
        let at = |into: u32, elapsed: u64| retarget(2016 * 5 + into, 1_000 + elapsed, 1_000);
        assert_eq!(at(143, 1).estimated_change_pct, None);
        assert_eq!(at(1000, 600_000).estimated_change_pct, Some(0.0));
        assert_eq!(at(1000, 480_000).estimated_change_pct, Some(25.0));
        assert_eq!(at(1000, 1).estimated_change_pct, Some(300.0));
        let last = at(2015, 1);
        assert_eq!(
            (last.epoch, last.blocks_into_epoch, last.blocks_remaining),
            (5, 2015, 1)
        );
        assert_eq!(retarget(2016, 0, 0).blocks_remaining, 2016);
    }

    #[test]
    fn halving_eras() {
        let at = |height| {
            let halving = halving(height);
            (
                halving.era,
                halving.next_height,
                halving.blocks_remaining,
                halving.subsidy,
            )
        };
        assert_eq!(at(0), (0, 210_000, 210_000, 5_000_000_000));
        assert_eq!(at(209_999), (0, 210_000, 1, 5_000_000_000));
        assert_eq!(at(981_858), (4, 1_050_000, 68_142, 312_500_000));
        assert_eq!(at(210_000 * 64).3, 0);
    }

    #[test]
    fn names_services_as_bitcoin_does() {
        assert_eq!(
            service_names(0xc4d | 1 << 24),
            [
                "NETWORK",
                "BLOOM",
                "WITNESS",
                "COMPACT_FILTERS",
                "NETWORK_LIMITED",
                "P2P_V2",
                "UNKNOWN[2^24]",
            ]
        );
    }

    #[test]
    fn stale_tips_leave_out_the_active_chain_and_bare_headers() {
        let tip = |height, branchlen, status| json!({"height": height, "hash": "", "branchlen": branchlen, "status": status});
        let tips = serde_json::from_value(json!([
            tip(5, 1, "valid-fork"),
            tip(9, 0, "active"),
            tip(7, 2, "headers-only"),
        ]))
        .unwrap();
        let heights: Vec<_> = stale_tips(tips).iter().map(|tip| tip.height).collect();
        assert_eq!(heights, [7, 5]);
    }

    #[test]
    fn warnings_in_either_form() {
        let list = |json| serde_json::from_value::<Warnings>(json).unwrap().list();
        assert!(list(json!("")).is_empty());
        assert_eq!(list(json!("old")), ["old"]);
        assert_eq!(list(json!(["a", "b"])), ["a", "b"]);
    }
}
