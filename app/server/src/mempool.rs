//! `/api/mempool`: the mempool in depth, from a random sample and the node's block template.

use std::{sync::Arc, time::Duration};

use serde::Deserialize;
use serde_json::{Value, json};
use tokio::{sync::Mutex, time::Instant};

use crate::{
    api::*,
    node::{FeeEstimate, MempoolState, fee_rate, satoshis},
    rpc::{Rpc, RpcResult, optional},
    state::{App, now_ms},
};

const KEPT: Duration = Duration::from_secs(30);
const FAILURE_KEPT: Duration = Duration::from_secs(5);
const TARGETS: [u32; 8] = [1, 2, 3, 6, 12, 24, 144, 1008];
const SAMPLE: usize = 1000;
const ENTRY_BATCH: usize = 250;
const TEMPLATE_LISTED: usize = 1000;
const SAMPLE_LISTED: usize = 200;
/// Upper bounds in sat/vB of all fee-rate bands but the last.
const BANDS: [f64; 11] = [0.11, 0.15, 0.2, 0.5, 1.0, 2.0, 5.0, 10.0, 20.0, 50.0, 100.0];

type Answer = RpcResult<Arc<MempoolDetail>>;

/// The last answer. Held while the next is built, so that everyone waiting shares it.
#[derive(Default)]
pub struct MempoolReport(Arc<Mutex<Option<(Instant, Answer)>>>);

pub async fn detail(app: &Arc<App>) -> Answer {
    let mut latest = app.mempool_report.0.clone().lock_owned().await;
    if let Some((at, answer)) = &*latest
        && at.elapsed() < if answer.is_ok() { KEPT } else { FAILURE_KEPT }
    {
        return answer.clone();
    }
    // A task of its own, since otherwise a client that hangs up would waste the node's work.
    let app = app.clone();
    tokio::spawn(async move {
        let answer = build(&app.rpc).await.map(Arc::new);
        *latest = Some((Instant::now(), answer.clone()));
        answer
    })
    .await
    .unwrap()
}

#[derive(Deserialize)]
struct Template {
    transactions: Vec<TemplateTx>,
}

#[derive(Deserialize)]
struct TemplateTx {
    txid: String,
    fee: u64,
    weight: u64,
}

#[derive(Deserialize)]
struct Entry {
    vsize: u64,
    time: u64,
    fees: Fees,
}

#[derive(Deserialize)]
struct Fees {
    base: f64,
}

async fn build(rpc: &Rpc) -> RpcResult<MempoolDetail> {
    let state: MempoolState = rpc.call("getmempoolinfo", json!([])).await?;
    let mut estimates = vec![];
    let answers = rpc
        .call_each::<FeeEstimate>("estimatesmartfee", &TARGETS.map(|blocks| json!([blocks])))
        .await?;
    for (blocks, answer) in TARGETS.into_iter().zip(answers) {
        estimates.push(TargetEstimate {
            blocks,
            fee_rate: optional(answer)?
                .and_then(|estimate| estimate.feerate)
                .map(fee_rate),
        });
    }

    let started = Instant::now();
    let template: Option<Template> = rpc
        .call("getblocktemplate", json!([{ "rules": ["segwit"] }]))
        .await
        .ok();
    let template_took = started.elapsed();

    let started = Instant::now();
    let mut txids: Vec<String> = rpc.call("getrawmempool", json!([])).await?;
    let (listed, list_took) = (txids.len(), started.elapsed());
    choose(&mut txids, SAMPLE);

    let started = Instant::now();
    let mut sample = Vec::with_capacity(txids.len());
    for txids in txids.chunks(ENTRY_BATCH) {
        let params: Vec<Value> = txids.iter().map(|txid| json!([txid])).collect();
        let entries = rpc.call_each::<Entry>("getmempoolentry", &params).await?;
        for (txid, entry) in txids.iter().zip(entries) {
            if let Some(entry) = optional(entry)? {
                let fee = satoshis(entry.fees.base);
                sample.push(transaction(
                    txid.clone(),
                    entry.vsize,
                    fee,
                    Some(entry.time),
                ));
            }
        }
    }
    if std::env::var_os("OBS_DEBUG").is_some() {
        eprintln!(
            "mempool: template {template_took:.0?}, {listed} txids {list_took:.0?}, {} entries {:.0?}",
            sample.len(),
            started.elapsed()
        );
    }

    Ok(MempoolDetail {
        at_ms: now_ms(),
        incremental_fee_rate: fee_rate(state.incrementalrelayfee),
        unbroadcast: state.unbroadcastcount,
        full_rbf: state.fullrbf,
        summary: state.summary(),
        estimates,
        next_block: template.map(next_block),
        sample: summarize(sample),
    })
}

fn transaction(txid: String, vsize: u64, fee: u64, entered_at: Option<u64>) -> MempoolTx {
    MempoolTx {
        txid,
        vsize,
        fee,
        fee_rate: (fee as f64 * 1000.0 / vsize as f64).round() / 1000.0,
        entered_at,
    }
}

/// Leaves `count` of `items`, chosen at random.
fn choose<T>(items: &mut Vec<T>, count: usize) {
    if items.len() <= count {
        return;
    }
    let mut random = vec![0; count * 8];
    getrandom::fill(&mut random).expect("the system provides randomness");
    for (i, bytes) in random.chunks_exact(8).enumerate() {
        let left = (items.len() - i) as u64;
        let pick = u64::from_le_bytes(bytes.try_into().unwrap()) % left;
        items.swap(i, i + pick as usize);
    }
    items.truncate(count);
}

fn next_block(template: Template) -> NextBlock {
    let weight = template.transactions.iter().map(|tx| tx.weight).sum();
    let total_fee = template.transactions.iter().map(|tx| tx.fee).sum();
    let mut weighed: Vec<(u64, MempoolTx)> = template
        .transactions
        .into_iter()
        .map(|tx| {
            let vsize = tx.weight.div_ceil(4);
            (tx.weight, transaction(tx.txid, vsize, tx.fee, None))
        })
        .collect();
    weighed.sort_by(|(_, a), (_, b)| b.fee_rate.total_cmp(&a.fee_rate));
    NextBlock {
        tx_count: weighed.len(),
        weight,
        total_fee,
        fee_rates: spread(&weighed, weight),
        transactions: weighed
            .into_iter()
            .take(TEMPLATE_LISTED)
            .map(|(_, tx)| tx)
            .collect(),
    }
}

/// Minimum, percentiles by weight as `getblockstats` takes them, and maximum. `weighed` has the
/// highest rate first.
fn spread(weighed: &[(u64, MempoolTx)], weight: u64) -> [f64; 7] {
    let rate = |tx: Option<&(u64, MempoolTx)>| tx.map_or(0.0, |(_, tx)| tx.fee_rate);
    let percentile = |percent: u64| {
        let mut below = 0;
        rate(weighed.iter().rev().find(|(own, _)| {
            below += own;
            below * 100 >= weight * percent
        }))
    };
    [
        rate(weighed.last()),
        percentile(10),
        percentile(25),
        percentile(50),
        percentile(75),
        percentile(90),
        rate(weighed.first()),
    ]
}

fn summarize(mut sample: Vec<MempoolTx>) -> MempoolSample {
    let mut bands: Vec<FeeBand> = BANDS
        .into_iter()
        .map(Some)
        .chain([None])
        .map(|up_to| FeeBand {
            up_to,
            tx_count: 0,
            vbytes: 0,
        })
        .collect();
    for tx in &sample {
        let band = &mut bands[BANDS.partition_point(|bound| *bound <= tx.fee_rate)];
        band.tx_count += 1;
        band.vbytes += tx.vsize;
    }
    let size = sample.len();
    sample.sort_by_key(|tx| std::cmp::Reverse(tx.entered_at));
    sample.truncate(SAMPLE_LISTED);
    MempoolSample {
        size,
        bands,
        transactions: sample,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn template(transactions: Value) -> NextBlock {
        next_block(serde_json::from_value(json!({ "transactions": transactions })).unwrap())
    }

    #[test]
    fn the_next_block_is_spread_by_weight() {
        let tx = |txid: &str, fee: u64, weight: u64| {
            json!({
                "data": "00", "txid": txid, "hash": txid, "depends": [], "fee": fee,
                "sigops": 1, "weight": weight,
            })
        };
        let block = template(json!([
            tx("low", 100, 2000),
            tx("high", 5000, 400),
            tx("middle", 401, 1601),
        ]));
        assert_eq!(
            (block.tx_count, block.weight, block.total_fee),
            (3, 4001, 5501)
        );
        let order: Vec<_> = block
            .transactions
            .iter()
            .map(|tx| tx.txid.as_str())
            .collect();
        assert_eq!(order, ["high", "middle", "low"]);
        assert_eq!(block.transactions[1].vsize, 401);
        assert_eq!(block.transactions[0].entered_at, None);
        assert_eq!(block.fee_rates, [0.2, 0.2, 0.2, 1.0, 1.0, 1.0, 50.0]);

        let many: Vec<_> = (0..1200).map(|fee| tx("t", fee, 400)).collect();
        let block = template(json!(many));
        assert_eq!((block.tx_count, block.transactions.len()), (1200, 1000));
        assert_eq!(block.transactions[0].fee, 1199);

        let empty = template(json!([]));
        assert_eq!((empty.tx_count, empty.fee_rates), (0, [0.0; 7]));
    }

    #[test]
    fn the_sample_falls_into_bands() {
        let sample = summarize(
            [
                (10, 100),
                (11, 100),
                (15, 100),
                (20, 100),
                (100, 100),
                (199, 100),
                (90_000, 300),
            ]
            .into_iter()
            .zip(1..)
            .map(|((fee, vsize), time)| transaction("t".into(), vsize, fee, Some(time)))
            .collect(),
        );
        let bands: Vec<_> = sample
            .bands
            .iter()
            .filter(|band| band.tx_count > 0)
            .map(|band| (band.up_to, band.tx_count, band.vbytes))
            .collect();
        assert_eq!(
            bands,
            [
                (Some(0.11), 1, 100),
                (Some(0.15), 1, 100),
                (Some(0.2), 1, 100),
                (Some(0.5), 1, 100),
                (Some(2.0), 2, 200),
                (None, 1, 300),
            ]
        );
        assert_eq!((sample.bands.len(), sample.size), (12, 7));
        assert_eq!(sample.transactions[0].entered_at, Some(7));

        let many = (0..500).map(|time| transaction("t".into(), 1, 1, Some(time)));
        let sample = summarize(many.collect());
        assert_eq!((sample.size, sample.transactions.len()), (500, 200));
        assert_eq!(sample.transactions[199].entered_at, Some(300));
    }

    #[test]
    fn choosing_takes_distinct_items_from_all_over() {
        let mut items: Vec<u32> = (0..50_000).collect();
        choose(&mut items, 1000);
        items.sort_unstable();
        items.dedup();
        assert_eq!(items.len(), 1000);
        assert!(items[0] < 5000 && items[999] >= 45_000);
        let mut few = vec![1, 2, 3];
        choose(&mut few, 3);
        assert_eq!(few, [1, 2, 3]);
    }
}
