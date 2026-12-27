//! The chain cache: time and transaction count of every validated block.

use std::{
    collections::HashMap,
    fs::{File, OpenOptions},
    io,
    os::unix::fs::FileExt,
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};

use axum::body::Bytes;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::{
    api::*,
    era::{EraBlocks, EraError},
    node::Header,
    rpc::{RpcError, RpcResult},
    state::{App, write_atomic},
};

const RECORD_BYTES: usize = 6;
/// Recent block hashes kept to find the fork point of a reorg.
const RECENT_HASHES: usize = 200;
/// Blocks on top of one that no longer changes.
const SETTLED: usize = 100;
const BATCH: u32 = 200;
const COMMIT_EVERY: Duration = Duration::from_secs(10);
const RETRY: Duration = Duration::from_secs(5);

#[derive(Default)]
pub struct ChainCache {
    times: Vec<u32>,
    tx_counts: Vec<u16>,
    index: Index,
    /// Eras counted so far, each with the number of blocks cached at the time.
    eras: HashMap<u32, (usize, Arc<EraDetail>)>,
    /// How often a block has been dropped.
    rewinds: u64,
}

/// Heights at which an era ends and at which its last difficulty epoch does.
fn era_ends(era: u32) -> Option<(usize, usize)> {
    let end = era.checked_add(1)?.checked_mul(HALVING_BLOCKS)?;
    let epochs_end = end.checked_next_multiple_of(EPOCH_BLOCKS)?;
    Some((end as usize, epochs_end as usize))
}

/// `index.json`: what of `blocks.bin` is valid, and what does not fit in it.
#[derive(Clone, Default, Serialize, Deserialize)]
struct Index {
    blocks: usize,
    complete: bool,
    epochs: Vec<f64>,
    /// Hashes of the newest blocks, oldest first.
    recent: Vec<String>,
}

impl ChainCache {
    pub fn state(&self) -> ChainCacheState {
        ChainCacheState {
            height: self.times.len() as i64 - 1,
            complete: self.index.complete,
        }
    }

    pub fn epochs(&self) -> Vec<f64> {
        self.index.epochs.clone()
    }

    pub fn time_at(&self, height: u32) -> Option<u32> {
        self.times.get(height as usize).copied()
    }

    pub fn rewinds(&self) -> u64 {
        self.rewinds
    }

    /// The era as last counted, if nothing in it can have changed since.
    pub fn counted_era(&self, era: u32) -> Option<Arc<EraDetail>> {
        let (cached, detail) = self.eras.get(&era)?;
        let settled = era_ends(era)?.1 + SETTLED;
        (*cached == self.times.len() || *cached >= settled).then(|| detail.clone())
    }

    pub fn keep_era(&mut self, cached: usize, detail: Arc<EraDetail>) {
        self.eras.insert(detail.era, (cached, detail));
    }

    /// A copy of what an era is counted from.
    pub fn era_blocks(&self, era: u32) -> Result<EraBlocks, EraError> {
        let (end, epochs_end) = era_ends(era).ok_or(EraError::NotBegun)?;
        let cached = self.times.len();
        let first = end - HALVING_BLOCKS as usize;
        if self.index.complete && cached <= first {
            return Err(EraError::NotBegun);
        }
        if !self.index.complete && cached < epochs_end {
            return Err(EraError::NotCached);
        }
        // Enough beyond the era to tell a settled count from one that may still change.
        let to = cached.min(epochs_end + SETTLED);
        Ok(EraBlocks {
            era,
            first: first as u32,
            own: cached.min(end) - first,
            times: self.times[first..to].to_vec(),
            tx_counts: self.tx_counts[first..to].to_vec(),
            previous_time: first.checked_sub(1).map(|before| self.times[before]),
            difficulty: self.index.epochs.clone(),
            complete: cached > end,
        })
    }

    /// Chunk `n` packed, and whether it can no longer change.
    pub fn chunk(&self, n: usize) -> Option<(Bytes, bool)> {
        let start = n.checked_mul(CHUNK_BLOCKS as usize)?;
        let end = self
            .times
            .len()
            .min(start.checked_add(CHUNK_BLOCKS as usize)?);
        let times = self
            .times
            .get(start..end)
            .filter(|times| !times.is_empty())?;
        let mut out = Vec::with_capacity(16 + times.len() * RECORD_BYTES);
        out.extend(b"OBSC\x01\0\0\0");
        out.extend((start as u32).to_le_bytes());
        out.extend((times.len() as u32).to_le_bytes());
        out.extend(times.iter().flat_map(|time| time.to_le_bytes()));
        out.extend(
            self.tx_counts[start..end]
                .iter()
                .flat_map(|n| n.to_le_bytes()),
        );
        let settled = self.times.len() >= start + CHUNK_BLOCKS as usize + SETTLED;
        Some((out.into(), settled))
    }

    /// Appends the headers that extend the tip; false if one does not.
    fn append(&mut self, headers: Vec<Header>) -> bool {
        for header in headers {
            if header.height as usize != self.times.len()
                || header.previousblockhash.as_ref() != self.index.recent.last()
            {
                return false;
            }
            if header.height.is_multiple_of(EPOCH_BLOCKS) {
                self.index.epochs.push(header.difficulty);
            }
            self.times.push(header.time);
            self.tx_counts
                .push(header.n_tx.try_into().unwrap_or(u16::MAX));
            self.index.recent.push(header.hash);
        }
        let excess = self.index.recent.len().saturating_sub(RECENT_HASHES);
        self.index.recent.drain(..excess);
        true
    }

    /// Drops the tip, or everything once the fork point is out of reach.
    fn pop(&mut self) {
        self.eras.clear();
        self.rewinds += 1;
        self.index.recent.pop();
        if self.index.recent.is_empty() {
            *self = Self {
                rewinds: self.rewinds,
                ..Self::default()
            };
        } else {
            self.times.pop();
            self.tx_counts.pop();
            self.index
                .epochs
                .truncate(self.times.len().div_ceil(EPOCH_BLOCKS as usize));
        }
    }
}

/// The cache on disk. `blocks.bin` holds one (u32 time, u16 count) record per
/// block; a record past `Index::blocks` is unfinished work.
pub struct Store {
    index: PathBuf,
    blocks: File,
    saved: usize,
}

impl Store {
    pub fn open(dir: &Path) -> io::Result<(Self, ChainCache)> {
        std::fs::create_dir_all(dir)?;
        let index_path = dir.join("index.json");
        let blocks_path = dir.join("blocks.bin");
        let blocks = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(&blocks_path)?;
        let cache = std::fs::read(&index_path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Index>(&bytes).ok())
            .and_then(|index| Self::load(index, std::fs::read(&blocks_path).ok()?))
            .unwrap_or_default();
        let store = Self {
            index: index_path,
            blocks,
            saved: cache.times.len(),
        };
        Ok((store, cache))
    }

    fn load(index: Index, bytes: Vec<u8>) -> Option<ChainCache> {
        if index.recent.is_empty()
            || index.recent.len() > index.blocks
            || index.epochs.len() != index.blocks.div_ceil(EPOCH_BLOCKS as usize)
        {
            return None;
        }
        let records = bytes.get(..index.blocks * RECORD_BYTES)?;
        let (times, tx_counts) = records
            .chunks_exact(RECORD_BYTES)
            .map(|r| {
                (
                    u32::from_le_bytes([r[0], r[1], r[2], r[3]]),
                    u16::from_le_bytes([r[4], r[5]]),
                )
            })
            .unzip();
        Some(ChainCache {
            times,
            tx_counts,
            index,
            ..ChainCache::default()
        })
    }

    fn commit(&mut self, cache: &ChainCache) -> io::Result<()> {
        let blocks = cache.times.len();
        if blocks > self.saved {
            let records: Vec<u8> = cache.times[self.saved..]
                .iter()
                .zip(&cache.tx_counts[self.saved..])
                .flat_map(|(time, count)| {
                    let [a, b, c, d] = time.to_le_bytes();
                    let [e, f] = count.to_le_bytes();
                    [a, b, c, d, e, f]
                })
                .collect();
            self.blocks
                .write_all_at(&records, (self.saved * RECORD_BYTES) as u64)?;
            self.blocks.sync_data()?;
        }
        let index = Index {
            blocks,
            ..cache.index.clone()
        };
        write_atomic(&self.index, &serde_json::to_vec(&index)?)?;
        self.saved = blocks;
        Ok(())
    }
}

pub async fn follow(app: Arc<App>, store: Store) {
    let mut tip = app.tip.subscribe();
    let mut follower = Follower {
        app,
        store,
        dirty: false,
        committed: Instant::now(),
        emitted: Instant::now(),
    };
    while tip.wait_for(Option::is_some).await.is_ok() {
        if let Err(e) = follower.sync().await {
            eprintln!("chain cache: {e}");
            tokio::time::sleep(RETRY).await;
            continue;
        }
        tokio::select! {
            changed = tip.changed() => if changed.is_err() { return },
            () = tokio::time::sleep(COMMIT_EVERY), if follower.dirty => follower.commit(),
        }
    }
}

struct Follower {
    app: Arc<App>,
    store: Store,
    dirty: bool,
    committed: Instant,
    emitted: Instant,
}

impl Follower {
    /// Brings the cache to the node's tip, which may move meanwhile.
    async fn sync(&mut self) -> RpcResult<()> {
        self.rewind().await?;
        loop {
            let Some(tip) = self.app.tip.borrow().clone() else {
                return Ok(());
            };
            let next = (self.app.chain.read().unwrap().state().height + 1) as u32;
            if next > tip.height {
                break;
            }
            let started = Instant::now();
            let heights: Vec<Value> = (next..=tip.height.min(next + BATCH - 1))
                .map(|height| json!([height]))
                .collect();
            let hashes: Vec<String> = self.app.rpc.call_many("getblockhash", &heights).await?;
            let hashes: Vec<Value> = hashes.into_iter().map(|hash| json!([hash])).collect();
            let headers = self.app.rpc.call_many("getblockheader", &hashes).await?;
            let extended = self.app.chain.write().unwrap().append(headers);
            self.dirty = true;
            if !extended {
                self.rewind().await?;
            }
            if self.committed.elapsed() >= COMMIT_EVERY {
                self.commit();
            }
            if self.emitted.elapsed() >= Duration::from_secs(1) {
                self.publish();
            }
            if heights.len() as u32 == BATCH {
                // Leaves the node two thirds of one RPC thread's time.
                tokio::time::sleep(started.elapsed() * 2).await;
            }
        }
        self.app.chain.write().unwrap().index.complete = true;
        if self.app.snapshot.read().unwrap().chain_cache != self.app.chain.read().unwrap().state() {
            self.dirty = true;
            self.publish();
        }
        if self.dirty && self.committed.elapsed() >= COMMIT_EVERY {
            self.commit();
        }
        Ok(())
    }

    /// Drops the blocks the node no longer has on its active chain.
    async fn rewind(&mut self) -> RpcResult<()> {
        loop {
            let (height, hash) = {
                let chain = self.app.chain.read().unwrap();
                (chain.state().height, chain.index.recent.last().cloned())
            };
            let Some(hash) = hash else { break };
            match self
                .app
                .rpc
                .call::<String>("getblockhash", json!([height]))
                .await
            {
                Ok(active) if active == hash => break,
                Ok(_) | Err(RpcError::Node { .. }) => self.app.chain.write().unwrap().pop(),
                Err(e) => return Err(e),
            }
        }
        // The index must stop claiming the dropped blocks before their records are overwritten.
        if self.store.saved > self.app.chain.read().unwrap().times.len() {
            self.commit();
            if self.dirty {
                return Err(RpcError::Failed("cannot save the rewound chain".into()));
            }
        }
        if self.app.snapshot.read().unwrap().chain_cache.height
            > self.app.chain.read().unwrap().state().height
        {
            self.publish();
        }
        Ok(())
    }

    fn commit(&mut self) {
        self.committed = Instant::now();
        let chain = self.app.chain.read().unwrap();
        let result = tokio::task::block_in_place(|| self.store.commit(&chain));
        self.dirty = result.is_err();
        if let Err(e) = result {
            eprintln!("saving the chain cache: {e}");
        }
    }

    fn publish(&mut self) {
        self.emitted = Instant::now();
        let state = self.app.chain.read().unwrap().state();
        self.app.snapshot.write().unwrap().chain_cache = state;
        self.app.emit("chainCache", &state);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn header(height: u32, branch: &str) -> Header {
        Header {
            hash: format!("{branch}{height}"),
            height,
            time: 1_000_000 + height,
            mediantime: 0,
            n_tx: if height == 1 { 70_000 } else { height + 1 },
            difficulty: f64::from(height / EPOCH_BLOCKS) + 1.1,
            previousblockhash: height.checked_sub(1).map(|h| format!("a{h}")),
        }
    }

    fn cache(blocks: u32) -> ChainCache {
        let mut cache = ChainCache::default();
        assert!(cache.append((0..blocks).map(|h| header(h, "a")).collect()));
        cache
    }

    #[test]
    fn packs_the_documented_layout() {
        let (bytes, settled) = cache(3).chunk(0).unwrap();
        let mut expected = b"OBSC\x01\0\0\0\0\0\0\0\x03\0\0\0".to_vec();
        for time in [1_000_000u32, 1_000_001, 1_000_002] {
            expected.extend(time.to_le_bytes());
        }
        expected.extend([1, 0, 0xff, 0xff, 3, 0]);
        assert_eq!(bytes, expected);
        assert!(!settled);
        assert!(cache(3).chunk(1).is_none());
        assert!(cache(3).chunk(usize::MAX).is_none());
        assert!(cache(0).chunk(0).is_none());
    }

    #[test]
    fn a_chunk_settles_a_hundred_blocks_deep() {
        let mut chain = cache(CHUNK_BLOCKS + 99);
        assert!(!chain.chunk(0).unwrap().1);
        assert!(chain.append(vec![header(CHUNK_BLOCKS + 99, "a")]));
        let (bytes, settled) = chain.chunk(0).unwrap();
        assert!(settled);
        assert_eq!(bytes.len(), 16 + 6 * CHUNK_BLOCKS as usize);
        let (bytes, settled) = chain.chunk(1).unwrap();
        assert!(!settled);
        assert_eq!(bytes[8..16], [0xe0, 0xc4, 0, 0, 100, 0, 0, 0]);
    }

    #[test]
    fn survives_a_restart_at_every_stage_of_a_reorg() {
        let dir = std::env::temp_dir().join(format!("observatory-chain-{}", std::process::id()));
        let reload = || Store::open(&dir).unwrap().1;
        let (mut store, empty) = Store::open(&dir).unwrap();
        assert_eq!(empty.state().height, -1);

        let mut chain = cache(EPOCH_BLOCKS + 1);
        chain.index.complete = true;
        store.commit(&chain).unwrap();
        let loaded = reload();
        assert_eq!(loaded.chunk(0), chain.chunk(0));
        assert_eq!(loaded.epochs(), [1.1, 2.1]);
        assert_eq!(loaded.state(), chain.state());

        chain.pop();
        assert_eq!(chain.epochs(), [1.1]);
        store.commit(&chain).unwrap();
        assert_eq!(reload().state().height, i64::from(EPOCH_BLOCKS) - 1);

        store
            .blocks
            .write_all_at(&[9; 6], (store.saved * RECORD_BYTES) as u64)
            .unwrap();
        assert_eq!(reload().chunk(0), chain.chunk(0));

        assert!(!chain.append(vec![header(EPOCH_BLOCKS + 1, "b")]));
        assert!(chain.append(vec![header(EPOCH_BLOCKS, "b")]));
        store.commit(&chain).unwrap();
        assert_eq!(reload().chunk(0), chain.chunk(0));

        std::fs::write(dir.join("blocks.bin"), [0; 12]).unwrap();
        assert_eq!(reload().state().height, -1);
        for file in ["blocks.bin", "index.json"] {
            std::fs::remove_file(dir.join(file)).unwrap();
        }
        std::fs::remove_dir(&dir).unwrap();
    }

    #[test]
    fn an_era_is_kept_until_its_blocks_can_change() {
        let count = |chain: &ChainCache, era: u32| {
            let blocks = chain.era_blocks(era).ok().unwrap();
            (blocks.first as usize + blocks.times.len(), blocks)
        };
        let keep = |chain: &mut ChainCache, era: u32| {
            let (cached, blocks) = count(chain, era);
            chain.keep_era(cached, Arc::new(crate::era::count(blocks)));
        };
        let extend = |chain: &mut ChainCache, blocks: u32| {
            let next = chain.times.len() as u32;
            assert!(chain.append((next..next + blocks).map(|h| header(h, "a")).collect()));
        };
        // Era 0 ends 336 blocks into an epoch that ends at 211,680.
        let mut chain = cache(211_679);
        assert!(matches!(chain.era_blocks(0), Err(EraError::NotCached)));
        assert!(matches!(chain.era_blocks(1), Err(EraError::NotCached)));
        extend(&mut chain, 1);
        assert_eq!(count(&chain, 0).1.own, HALVING_BLOCKS as usize);

        chain.index.complete = true;
        assert!(matches!(chain.era_blocks(2), Err(EraError::NotBegun)));
        assert!(matches!(
            chain.era_blocks(u32::MAX),
            Err(EraError::NotBegun)
        ));
        extend(&mut chain, 99);
        for era in [0, 1] {
            assert!(chain.counted_era(era).is_none());
            keep(&mut chain, era);
            assert!(chain.counted_era(era).is_some());
        }
        let running = chain.counted_era(1).unwrap();
        assert_eq!((running.complete, running.last_height), (false, 211_778));
        assert!(chain.counted_era(0).unwrap().complete);

        extend(&mut chain, 1);
        assert!(chain.counted_era(0).is_none() && chain.counted_era(1).is_none());
        keep(&mut chain, 0);
        extend(&mut chain, 1);
        assert_eq!(
            chain.counted_era(0).unwrap().epochs.last().unwrap().blocks,
            2016
        );

        let rewinds = chain.rewinds();
        chain.pop();
        assert!(chain.counted_era(0).is_none() && chain.rewinds() > rewinds);
    }
}
