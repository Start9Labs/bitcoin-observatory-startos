//! `/api/era/<era>`: one halving era in figures, from the chain cache alone.

use std::{cmp::Reverse, fmt, sync::Arc};

use crate::{api::*, state::App};

const LISTED: usize = 5;

/// The part of the chain cache that one era is counted from.
pub struct EraBlocks {
    pub era: u32,
    /// Height of the first block in `times` and `tx_counts`.
    pub first: u32,
    /// Blocks of the era itself; the rest finish its last difficulty epoch.
    pub own: usize,
    pub times: Vec<u32>,
    pub tx_counts: Vec<u16>,
    pub previous_time: Option<u32>,
    /// Difficulty of every epoch of the chain.
    pub difficulty: Vec<f64>,
    /// Whether the next era has begun.
    pub complete: bool,
}

pub enum EraError {
    NotBegun,
    NotCached,
}

impl fmt::Display for EraError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str(match self {
            Self::NotBegun => "not found",
            Self::NotCached => "The server is still reading this part of the chain from Bitcoin.",
        })
    }
}

pub async fn detail(app: &App, era: u32) -> Result<Arc<EraDetail>, EraError> {
    let _building = app.era_build.lock().await;
    let (blocks, rewinds) = {
        let chain = app.chain.read().unwrap();
        if let Some(detail) = chain.counted_era(era) {
            return Ok(detail);
        }
        (chain.era_blocks(era)?, chain.rewinds())
    };
    let cached = blocks.first as usize + blocks.times.len();
    let detail = Arc::new(tokio::task::block_in_place(|| count(blocks)));
    let mut chain = app.chain.write().unwrap();
    if chain.rewinds() == rewinds {
        chain.keep_era(cached, detail.clone());
    }
    Ok(detail)
}

pub fn count(blocks: EraBlocks) -> EraDetail {
    let EraBlocks {
        era,
        first,
        own,
        times,
        tx_counts,
        ..
    } = blocks;
    let last = own - 1;
    // Only the chain's first block has none before it.
    let intervals: Vec<(u32, i64)> = blocks
        .previous_time
        .into_iter()
        .chain(times[..own].iter().copied())
        .zip(&times[usize::from(blocks.previous_time.is_none())..own])
        .zip(first + u32::from(blocks.previous_time.is_none())..)
        .map(|((before, time), height)| (height, i64::from(*time) - i64::from(before)))
        .collect();
    let mut sorted: Vec<i64> = intervals.iter().map(|(_, interval)| *interval).collect();
    sorted.sort_unstable();
    let transactions = |from: usize, to: usize| {
        let counts = tx_counts[from..=to].iter();
        counts.map(|count| u64::from(*count)).sum::<u64>()
    };
    let elapsed = |from: usize, to: usize| f64::from(times[to]) - f64::from(times[from]);
    let subsidy = 5_000_000_000u64.checked_shr(era).unwrap_or(0);
    let epochs = (first.div_ceil(EPOCH_BLOCKS)..)
        .map(|epoch| (epoch as usize, (epoch * EPOCH_BLOCKS - first) as usize))
        .take_while(|(_, from)| *from < own)
        .map(|(epoch, from)| {
            let to = (from + EPOCH_BLOCKS as usize).min(times.len()) - 1;
            let difficulty = blocks.difficulty[epoch];
            EraEpoch {
                first_height: first + from as u32,
                difficulty,
                change_pct: epoch
                    .checked_sub(1)
                    .map(|before| (difficulty / blocks.difficulty[before] - 1.0) * 100.0),
                blocks: to - from + 1,
                tx_count: transactions(from, to),
                mean_interval: if to > from {
                    elapsed(from, to) / (to - from) as f64
                } else {
                    600.0
                },
            }
        })
        .collect();
    EraDetail {
        era,
        first_height: first,
        last_height: first + last as u32,
        complete: blocks.complete,
        subsidy,
        issued: subsidy * own as u64,
        first_time: times[0],
        last_time: times[last],
        tx_count: transactions(0, last),
        empty_blocks: tx_counts[..own].iter().filter(|count| **count == 1).count(),
        mean_interval: elapsed(0, last) / last.max(1) as f64,
        median_interval: sorted.get(sorted.len() / 2).copied().unwrap_or(600),
        out_of_order: sorted.partition_point(|interval| *interval < 0),
        slowest: top(intervals)
            .into_iter()
            .map(|(height, interval)| SlowBlock { height, interval })
            .collect(),
        busiest: top((first..).zip(tx_counts[..own].iter().copied()).collect())
            .into_iter()
            .map(|(height, tx_count)| BusyBlock { height, tx_count })
            .collect(),
        epochs,
    }
}

/// The highest scores first, the lower height first among equals.
fn top<T: Ord + Copy>(mut scored: Vec<(u32, T)>) -> Vec<(u32, T)> {
    let order = |(height, score): &(u32, T)| (Reverse(*score), *height);
    if scored.len() > LISTED {
        scored.select_nth_unstable_by_key(LISTED, order);
        scored.truncate(LISTED);
    }
    scored.sort_unstable_by_key(order);
    scored
}

#[cfg(test)]
mod tests {
    use super::*;

    fn blocks(era: u32, times: Vec<u32>, tx_counts: Vec<u16>) -> EraBlocks {
        EraBlocks {
            era,
            first: era * HALVING_BLOCKS,
            own: times.len(),
            times,
            tx_counts,
            previous_time: (era > 0).then_some(900),
            difficulty: (0..200).map(|epoch| f64::from(epoch) + 1.0).collect(),
            complete: false,
        }
    }

    #[test]
    fn the_first_era_starts_without_an_interval() {
        let detail = count(blocks(
            0,
            vec![1000, 1600, 1500, 3000, 3600, 4200, 4800],
            vec![1, 1, 9, 2, 9, 1, 3],
        ));
        assert_eq!((detail.first_height, detail.last_height), (0, 6));
        assert_eq!(
            (detail.subsidy, detail.issued),
            (5_000_000_000, 35_000_000_000)
        );
        assert_eq!((detail.first_time, detail.last_time), (1000, 4800));
        assert_eq!((detail.tx_count, detail.empty_blocks), (26, 3));
        assert_eq!(detail.mean_interval, 3800.0 / 6.0);
        assert_eq!((detail.median_interval, detail.out_of_order), (600, 1));
        let slowest: Vec<_> = detail
            .slowest
            .iter()
            .map(|b| (b.height, b.interval))
            .collect();
        assert_eq!(slowest, [(3, 1500), (1, 600), (4, 600), (5, 600), (6, 600)]);
        let busiest: Vec<_> = detail
            .busiest
            .iter()
            .map(|b| (b.height, b.tx_count))
            .collect();
        assert_eq!(busiest, [(2, 9), (4, 9), (6, 3), (3, 2), (0, 1)]);
        assert_eq!(detail.epochs.len(), 1);
        assert_eq!(detail.epochs[0].change_pct, None);
        assert_eq!(
            (detail.epochs[0].blocks, detail.epochs[0].tx_count),
            (7, 26)
        );

        let genesis = count(blocks(0, vec![1000], vec![1]));
        assert_eq!((genesis.mean_interval, genesis.median_interval), (0.0, 600));
        assert!(genesis.slowest.is_empty());
        assert_eq!(genesis.epochs[0].mean_interval, 600.0);
    }

    #[test]
    fn a_later_era_counts_only_the_epochs_that_start_in_it() {
        // Era 1 begins 336 blocks into epoch 104.
        let length = 1680 + 2016 + 10;
        let detail = count(blocks(
            1,
            (0..length).map(|i| 1000 + i * 500).collect(),
            vec![2; length as usize],
        ));
        assert_eq!(
            (detail.first_height, detail.subsidy),
            (210_000, 2_500_000_000)
        );
        assert_eq!(
            (detail.slowest[0].height, detail.slowest[0].interval),
            (210_001, 500)
        );
        assert_eq!(detail.median_interval, 500);
        let epochs: Vec<_> = detail
            .epochs
            .iter()
            .map(|e| {
                (
                    e.first_height,
                    e.difficulty,
                    e.blocks,
                    e.tx_count,
                    e.mean_interval,
                )
            })
            .collect();
        assert_eq!(
            epochs,
            [
                (211_680, 106.0, 2016, 4032, 500.0),
                (213_696, 107.0, 10, 20, 500.0),
            ]
        );
        assert_eq!(
            detail.epochs[0].change_pct,
            Some((106.0 / 105.0 - 1.0) * 100.0)
        );
    }

    #[test]
    fn an_epoch_that_outlasts_the_era_is_counted_whole() {
        let mut blocks = blocks(1, (0..2100).map(|i| i * 600).collect(), vec![1; 2100]);
        blocks.own = 1700;
        let detail = count(blocks);
        assert_eq!((detail.last_height, detail.tx_count), (211_699, 1700));
        assert_eq!((detail.epochs.len(), detail.epochs[0].blocks), (1, 420));
    }
}
