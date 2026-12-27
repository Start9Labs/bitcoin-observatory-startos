//! The one poller: asks the node, updates the snapshot, emits the events.

use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, atomic::Ordering},
    time::Duration,
};

use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use tokio::time::Instant;

use crate::{
    api::*,
    node::*,
    rpc::{Rpc, RpcError, RpcResult, optional},
    state::{App, Tip, now_ms, now_s, write_atomic},
};

const FAST: Duration = Duration::from_secs(2);
const MID: Duration = Duration::from_secs(5);
const SLOW: Duration = Duration::from_secs(30);
const MINUTE: Duration = Duration::from_secs(60);
const RARE: Duration = Duration::from_secs(600);
const RECONNECT_IDLE: Duration = Duration::from_secs(10);
/// A longer gap between polls makes an average, not a rate.
const RATE_WINDOW: Duration = Duration::from_secs(10);
/// Block events for one change of tip.
const EVENT_BLOCKS: usize = 6;

pub struct Poller {
    app: Arc<App>,
    history_file: PathBuf,
    connected: bool,
    watched: bool,
    fast: Instant,
    mid: Instant,
    slow: Instant,
    rare: Instant,
    sample: Instant,
    save: Instant,
    info: Option<BlockchainInfo>,
    /// When the node was last seen on the current tip, unix seconds.
    tip_seen_at: u64,
    net: Option<NetState>,
    peer_counters: Option<(Instant, HashMap<i64, Counters>)>,
    totals: Option<(Instant, NetTotals)>,
    sampled_totals: Option<(Instant, NetTotals)>,
    estimates: Estimates,
    network_hashps: Option<f64>,
    stale_tips: Vec<StaleTip>,
    deployments: Vec<Deployment>,
    indexes: Vec<Index>,
    background: Option<BackgroundValidation>,
    /// First height of an epoch and its time.
    epoch_start: Option<(u32, u64)>,
}

impl Poller {
    pub fn new(app: Arc<App>, history_file: PathBuf) -> Self {
        let now = Instant::now();
        Self {
            app,
            history_file,
            connected: false,
            watched: false,
            fast: now,
            mid: now,
            slow: now,
            rare: now,
            sample: now + MINUTE,
            save: now + RARE,
            info: None,
            tip_seen_at: 0,
            net: None,
            peer_counters: None,
            totals: None,
            sampled_totals: None,
            estimates: Estimates::default(),
            network_hashps: None,
            stale_tips: vec![],
            deployments: vec![],
            indexes: vec![],
            background: None,
            epoch_start: None,
        }
    }

    pub async fn run(mut self) {
        loop {
            let watched = self.app.watchers.load(Ordering::Relaxed) > 0;
            let now = Instant::now();
            if watched && !self.watched {
                (self.fast, self.mid, self.slow) = (now, now, now);
            } else if !watched {
                (self.fast, self.mid, self.slow) = (self.sample, self.sample, self.sample);
            }
            self.watched = watched;
            match self.tick().await {
                Ok(()) => {}
                Err(e @ RpcError::Node { .. }) => eprintln!("poll: {e}"),
                Err(e) => self.disconnect(e),
            }
            if Instant::now() >= self.sample {
                self.sample = Instant::now() + MINUTE;
                if self.connected {
                    self.take_sample();
                }
            }
            if Instant::now() >= self.save {
                self.save = Instant::now() + RARE;
                save_history(&self.app, &self.history_file);
            }
            let next = if self.connected {
                self.fast.min(self.mid).min(self.slow).min(self.rare)
            } else {
                Instant::now() + if self.watched { FAST } else { RECONNECT_IDLE }
            };
            tokio::select! {
                () = tokio::time::sleep_until(next.min(self.sample)) => {}
                () = self.app.wake.notified() => {}
            }
        }
    }

    async fn get<T: DeserializeOwned>(&self, method: &str) -> RpcResult<T> {
        self.app.rpc.call(method, json!([])).await
    }

    async fn tick(&mut self) -> RpcResult<()> {
        if !self.connected {
            self.get::<Value>("getblockchaininfo")
                .await
                .map_err(|e| match e {
                    RpcError::Node { .. } => RpcError::Failed(e.to_string()),
                    e => e,
                })?;
            self.connected = true;
            self.peer_counters = None;
            self.totals = None;
            self.sampled_totals = None;
            let now = Instant::now();
            (self.fast, self.mid, self.slow, self.rare) = (now, now, now, now);
            self.set_status(Status::Ok, None);
        }
        if Instant::now() >= self.slow {
            self.slow = Instant::now() + SLOW;
            self.poll_slow().await?;
        }
        if Instant::now() >= self.mid {
            self.mid = Instant::now() + MID;
            self.poll_totals().await?;
            self.poll_mempool().await?;
        }
        if Instant::now() >= self.fast {
            self.fast = Instant::now() + FAST;
            let best: String = self.get("getbestblockhash").await?;
            let moved = self
                .info
                .as_ref()
                .is_none_or(|info| info.bestblockhash != best);
            if moved {
                let info = self.get("getblockchaininfo").await?;
                self.advance(info).await?;
            } else {
                self.tip_seen_at = now_s();
                self.poll_peers().await?;
            }
        }
        if Instant::now() >= self.rare {
            self.rare = Instant::now() + RARE;
            self.poll_rare().await?;
        }
        Ok(())
    }

    fn disconnect(&mut self, e: RpcError) {
        self.connected = false;
        self.app.tip.send_if_modified(|tip| tip.take().is_some());
        let status = match e {
            RpcError::Offline(_) => Status::Connecting,
            _ => Status::Error,
        };
        self.set_status(status, Some(e.to_string()));
        self.app.peers.write().unwrap().clear();
        let peers = std::mem::take(&mut self.app.snapshot.write().unwrap().peers);
        if !peers.is_empty() {
            self.app.emit("peers", &[(); 0]);
        }
    }

    fn set_status(&self, status: Status, status_message: Option<String>) {
        let next = StatusEvent {
            status,
            status_message,
        };
        let mut snapshot = self.app.snapshot.write().unwrap();
        if snapshot.status != next {
            eprintln!(
                "bitcoin: {}",
                next.status_message.as_deref().unwrap_or("connected")
            );
            self.app.emit("status", &next);
            snapshot.status = next;
        }
    }

    async fn poll_slow(&mut self) -> RpcResult<()> {
        self.net = Some(self.get("getnetworkinfo").await?);
        if self.watched || self.info.is_none() || self.background.is_some() {
            self.indexes = optional(self.get("getindexinfo").await)?
                .map(indexes)
                .unwrap_or_default();
            self.background = match optional(self.get("getchainstates").await)? {
                Some(states) => self.background_validation(states).await?,
                None => None,
            };
        }
        let info: BlockchainInfo = self.get("getblockchaininfo").await?;
        if info.initialblockdownload {
            self.load_recent(&info.bestblockhash).await?;
        }
        let moved = self
            .info
            .as_ref()
            .is_none_or(|old| old.bestblockhash != info.bestblockhash);
        if moved {
            self.advance(info).await?;
        } else {
            self.tip_seen_at = now_s();
            self.info = Some(info);
            self.publish_chain().await?;
        }
        self.publish_network(true);
        Ok(())
    }

    async fn background_validation(
        &self,
        states: ChainStates,
    ) -> RpcResult<Option<BackgroundValidation>> {
        let (snapshots, full): (Vec<_>, Vec<_>) = states
            .chainstates
            .into_iter()
            .partition(|state| state.snapshot_blockhash.is_some() && !state.validated);
        let (Some(snapshot), Some(full)) = (snapshots.first(), full.first()) else {
            return Ok(None);
        };
        let base: Header = self
            .app
            .rpc
            .call("getblockheader", json!([snapshot.snapshot_blockhash]))
            .await?;
        Ok(Some(BackgroundValidation {
            blocks: full.blocks,
            snapshot_height: base.height,
        }))
    }

    async fn poll_rare(&mut self) -> RpcResult<()> {
        self.poll_deployments().await?;
        self.publish_chain().await?;
        let uptime: u64 = self.get("uptime").await?;
        let memory: Option<MemoryInfo> = optional(self.get("getmemoryinfo").await)?;
        let Some(net) = &self.net else {
            return Ok(());
        };
        let node = NodeInfo {
            version: net.version,
            subversion: net.subversion.clone(),
            protocol_version: net.protocolversion,
            services: net.localservicesnames.clone(),
            started_at: now_s().saturating_sub(uptime),
            memory: memory.map(|memory| memory.locked).unwrap_or_default(),
        };
        self.app.emit("node", &node);
        self.app.snapshot.write().unwrap().node = Some(node);
        Ok(())
    }

    async fn poll_deployments(&mut self) -> RpcResult<()> {
        self.deployments = optional(self.get("getdeploymentinfo").await)?
            .map(deployments)
            .unwrap_or_default();
        Ok(())
    }

    async fn poll_totals(&mut self) -> RpcResult<()> {
        let totals: NetTotals = self.get("getnettotals").await?;
        let now = Instant::now();
        let (recv_rate, send_rate) = rates(self.totals, (now, totals));
        self.totals = Some((now, totals));
        self.sampled_totals.get_or_insert((now, totals));
        let traffic = Traffic {
            total_recv: totals.totalbytesrecv,
            total_sent: totals.totalbytessent,
            recv_rate,
            send_rate,
        };
        self.app.emit("traffic", &traffic);
        self.app.snapshot.write().unwrap().traffic = Some(traffic);
        Ok(())
    }

    async fn poll_mempool(&mut self) -> RpcResult<()> {
        let mempool: MempoolState = self.get("getmempoolinfo").await?;
        let mempool = mempool.wire(self.estimates.clone());
        self.app.emit("mempool", &mempool);
        self.app.snapshot.write().unwrap().mempool = Some(mempool);
        Ok(())
    }

    async fn poll_peers(&mut self) -> RpcResult<()> {
        let infos: Vec<PeerInfo> = self.get("getpeerinfo").await?;
        let now = Instant::now();
        self.fast = now + FAST;
        let counters = infos
            .iter()
            .map(|peer| (peer.id, peer.counters()))
            .collect();
        let before = self
            .peer_counters
            .replace((now, counters))
            .filter(|(at, _)| now - *at <= RATE_WINDOW);
        let details: Vec<PeerDetail> = infos
            .into_iter()
            .map(|peer| {
                let before = before.as_ref().and_then(|(at, counters)| {
                    Some((*counters.get(&peer.id)?, (now - *at).as_secs_f64()))
                });
                peer.wire(before)
            })
            .collect();
        let peers: Vec<Peer> = details.iter().map(|detail| detail.peer.clone()).collect();
        *self.app.peers.write().unwrap() = details;
        self.app.emit("peers", &peers);
        self.app.snapshot.write().unwrap().peers = peers;
        self.publish_network(false);
        Ok(())
    }

    fn publish_network(&self, always: bool) {
        let Some(net) = &self.net else { return };
        let known = self.app.addrs.read().unwrap().known;
        let mut snapshot = self.app.snapshot.write().unwrap();
        let network = net.wire(&snapshot.peers, known);
        if always || snapshot.network.as_ref() != Some(&network) {
            self.app.emit("network", &network);
            snapshot.network = Some(network);
        }
    }

    /// Takes the node to a new tip.
    async fn advance(&mut self, info: BlockchainInfo) -> RpcResult<()> {
        // Tolerates a node clock slightly behind this one.
        let arrived_after = self.tip_seen_at.saturating_sub(2);
        let live = !info.initialblockdownload
            && self
                .info
                .as_ref()
                .is_some_and(|old| !old.initialblockdownload);
        let mut arrived = vec![];
        if !info.initialblockdownload {
            arrived = self.load_recent(&info.bestblockhash).await?;
            if live {
                arrived.truncate(EVENT_BLOCKS);
                let received_at_ms = now_ms();
                for block in &mut arrived {
                    block.received_at_ms = Some(received_at_ms);
                    if let Some(stats) = block_stats(&self.app.rpc, &block.hash).await? {
                        stats.fill(block);
                    }
                    self.replace_block(block);
                }
            }
            tokio::spawn(fill_stats(self.app.clone()));
            self.poll_tip_details().await?;
        }
        let mempool: MempoolState = self.get("getmempoolinfo").await?;
        let mempool = mempool.wire(self.estimates.clone());
        self.poll_peers().await?;
        let before = self
            .app
            .snapshot
            .write()
            .unwrap()
            .mempool
            .replace(mempool.clone())
            .map_or(mempool.summary.tx_count, |mempool| mempool.summary.tx_count);
        self.info = Some(info);
        self.tip_seen_at = now_s();
        if live {
            let delivered_by = {
                let snapshot = self.app.snapshot.read().unwrap();
                let latest = snapshot.peers.iter().max_by_key(|peer| peer.last_block);
                latest
                    .filter(|peer| peer.last_block > 0 && peer.last_block >= arrived_after)
                    .map(|peer| peer.id)
            };
            let oldest = arrived.len().saturating_sub(1);
            for (age, block) in arrived.into_iter().enumerate().rev() {
                self.app.emit(
                    "block",
                    &BlockEvent {
                        block,
                        delivered_by: delivered_by.filter(|_| age == 0),
                        mempool_tx_before: if age == oldest {
                            before
                        } else {
                            mempool.summary.tx_count
                        },
                        mempool_tx_after: mempool.summary.tx_count,
                    },
                );
            }
        }
        self.publish_chain().await?;
        self.app.emit("mempool", &mempool);
        Ok(())
    }

    /// Brings `Snapshot::blocks` to `best` and returns the blocks that were not in it, newest first.
    async fn load_recent(&self, best: &str) -> RpcResult<Vec<BlockSummary>> {
        let known: Vec<String> = {
            let snapshot = self.app.snapshot.read().unwrap();
            snapshot.blocks.iter().map(|b| b.hash.clone()).collect()
        };
        let mut added = vec![];
        let mut next = Some(best.to_owned());
        let mut kept = known.len();
        while let Some(hash) = next.filter(|_| added.len() < RECENT_BLOCKS) {
            if let Some(at) = known.iter().position(|known| *known == hash) {
                kept = at;
                break;
            }
            let header: Header = self.app.rpc.call("getblockheader", json!([hash])).await?;
            next = header.previousblockhash.clone();
            added.push(header.summary(None, None));
        }
        let mut snapshot = self.app.snapshot.write().unwrap();
        snapshot.blocks.drain(..kept);
        snapshot.blocks.splice(0..0, added.iter().cloned());
        snapshot.blocks.truncate(RECENT_BLOCKS);
        Ok(added)
    }

    fn replace_block(&self, block: &BlockSummary) {
        let mut snapshot = self.app.snapshot.write().unwrap();
        if let Some(slot) = snapshot.blocks.iter_mut().find(|b| b.hash == block.hash) {
            *slot = block.clone();
        }
    }

    async fn poll_tip_details(&mut self) -> RpcResult<()> {
        self.poll_deployments().await?;
        self.stale_tips = optional(self.get("getchaintips").await)?
            .map(stale_tips)
            .unwrap_or_default();
        self.network_hashps = optional(self.get::<MiningInfo>("getmininginfo").await)?
            .and_then(|mining| mining.networkhashps);
        let mut estimates = [None; 3];
        for (blocks, estimate) in [1, 6, 144].into_iter().zip(&mut estimates) {
            *estimate = optional(
                self.app
                    .rpc
                    .call::<FeeEstimate>("estimatesmartfee", json!([blocks]))
                    .await,
            )?
            .and_then(|estimate| estimate.feerate)
            .map(fee_rate);
        }
        let [fast, medium, slow] = estimates;
        self.estimates = Estimates { fast, medium, slow };
        Ok(())
    }

    async fn publish_chain(&mut self) -> RpcResult<()> {
        let Some(info) = self.info.clone() else {
            return Ok(());
        };
        let epoch_height = info.blocks - info.blocks % EPOCH_BLOCKS;
        let epoch_start_time = match self.epoch_start {
            Some((height, time)) if height == epoch_height => time,
            _ => {
                let cached = self.app.chain.read().unwrap().time_at(epoch_height);
                let time = match cached {
                    Some(time) => time,
                    None => {
                        let hash: String = self
                            .app
                            .rpc
                            .call("getblockhash", json!([epoch_height]))
                            .await?;
                        let header: Header =
                            self.app.rpc.call("getblockheader", json!([hash])).await?;
                        header.time
                    }
                };
                self.epoch_start = Some((epoch_height, time.into()));
                time.into()
            }
        };
        self.app.tip.send_if_modified(|tip| {
            let next = Some(Tip {
                hash: info.bestblockhash.clone(),
                height: self.background.as_ref().map_or(info.blocks, |b| b.blocks),
            });
            let moved = *tip != next;
            *tip = next;
            moved
        });
        let chain = ChainInfo {
            retarget: retarget(info.blocks, info.time, epoch_start_time),
            halving: halving(info.blocks),
            chain: info.chain,
            blocks: info.blocks,
            headers: info.headers,
            best_block_hash: info.bestblockhash,
            time: info.time,
            median_time: info.mediantime,
            difficulty: info.difficulty,
            verification_progress: info.verificationprogress.min(1.0),
            initial_block_download: info.initialblockdownload,
            size_on_disk: info.size_on_disk,
            pruned: info.pruned,
            prune_height: info.pruneheight,
            prune_target_size: info.prune_target_size,
            network_hashps: self.network_hashps,
            warnings: info.warnings.list(),
            background_validation: self.background.clone(),
            indexes: self.indexes.clone(),
            stale_tips: self.stale_tips.clone(),
            deployments: self.deployments.clone(),
        };
        self.app.emit("chain", &chain);
        self.app.snapshot.write().unwrap().chain = Some(chain);
        Ok(())
    }

    fn take_sample(&mut self) {
        let mut snapshot = self.app.snapshot.write().unwrap();
        let (Some(totals), Some(mempool)) = (self.totals, &snapshot.mempool) else {
            return;
        };
        let (recv_rate, send_rate) = rates(self.sampled_totals.replace(totals), totals);
        let sample = Sample {
            t: now_s(),
            peers: snapshot.peers.len() as u64,
            mempool_tx: mempool.summary.tx_count,
            mempool_vbytes: mempool.summary.vbytes,
            recv_rate,
            send_rate,
        };
        snapshot.history.push(&sample);
        self.app.emit("sample", &sample);
    }
}

/// Bytes per second received and sent between two readings.
fn rates(before: Option<(Instant, NetTotals)>, now: (Instant, NetTotals)) -> (u64, u64) {
    match before {
        Some((at, before)) if at < now.0 => {
            let seconds = (now.0 - at).as_secs_f64();
            (
                rate(before.totalbytesrecv, now.1.totalbytesrecv, seconds),
                rate(before.totalbytessent, now.1.totalbytessent, seconds),
            )
        }
        _ => (0, 0),
    }
}

async fn block_stats(rpc: &Rpc, hash: &str) -> RpcResult<Option<SummaryStats>> {
    optional(
        rpc.call("getblockstats", json!([hash, SUMMARY_STATS]))
            .await,
    )
}

/// Completes the recent blocks that were loaded from their headers alone.
async fn fill_stats(app: Arc<App>) {
    let hashes: Vec<String> = {
        let snapshot = app.snapshot.read().unwrap();
        let bare = snapshot.blocks.iter().filter(|b| b.size.is_none());
        bare.map(|b| b.hash.clone()).collect()
    };
    for hash in hashes {
        match block_stats(&app.rpc, &hash).await {
            Ok(Some(stats)) => {
                let mut snapshot = app.snapshot.write().unwrap();
                if let Some(block) = snapshot.blocks.iter_mut().find(|b| b.hash == hash) {
                    stats.fill(block);
                }
            }
            Ok(None) => {}
            Err(_) => return,
        }
    }
}

pub fn save_history(app: &App, path: &std::path::Path) {
    let json = serde_json::to_vec(&app.snapshot.read().unwrap().history).unwrap();
    if let Err(e) = tokio::task::block_in_place(|| write_atomic(path, &json)) {
        eprintln!("saving the history: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn totals_become_rates_over_the_time_that_passed() {
        let start = Instant::now();
        let totals = |recv, sent| NetTotals {
            totalbytesrecv: recv,
            totalbytessent: sent,
        };
        let before = (start, totals(1000, 500));
        let after = (start + Duration::from_millis(2500), totals(6000, 400));
        assert_eq!(rates(Some(before), after), (2000, 0));
        assert_eq!(rates(None, after), (0, 0));
        assert_eq!(rates(Some(before), before), (0, 0));
    }
}
