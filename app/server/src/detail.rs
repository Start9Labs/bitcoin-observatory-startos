//! `/api/block/<height>` and `/api/tx/<txid>`: one item in full, from the node.

use std::{collections::VecDeque, sync::Mutex};

use serde::Deserialize;
use serde_json::{Value, json};

use crate::{
    api::*,
    node::{Header, satoshis},
    rpc::{Rpc, RpcResult, optional},
    state::App,
};

const MAX_LISTED: usize = 100;
const CACHED_BLOCKS: usize = 32;
/// The shortest run of readable bytes that is text rather than chance.
const MIN_TAG_RUN: usize = 4;

const BLOCK_STATS: [&str; 20] = [
    "ins",
    "outs",
    "total_out",
    "totalfee",
    "subsidy",
    "avgfee",
    "medianfee",
    "minfee",
    "maxfee",
    "avgfeerate",
    "minfeerate",
    "maxfeerate",
    "feerate_percentiles",
    "avgtxsize",
    "mediantxsize",
    "mintxsize",
    "maxtxsize",
    "swtxs",
    "utxo_increase_actual",
    "utxo_size_inc_actual",
];

#[derive(Deserialize)]
struct FullHeader {
    #[serde(flatten)]
    header: Header,
    confirmations: i64,
    version: i64,
    #[serde(rename = "versionHex")]
    version_hex: String,
    merkleroot: String,
    nonce: u32,
    bits: String,
    chainwork: String,
    nextblockhash: Option<String>,
}

#[derive(Deserialize)]
struct Block {
    size: u64,
    strippedsize: u64,
    weight: u64,
    tx: Vec<String>,
}

/// `getblock` with its transactions in full.
#[derive(Deserialize)]
struct WholeBlock {
    tx: Vec<Transaction>,
}

/// What only a stored block can tell, which never changes for one hash.
#[derive(Clone, Default)]
struct Contents {
    size: Option<u64>,
    stripped_size: Option<u64>,
    weight: Option<u64>,
    stats: Option<BlockStats>,
    coinbase: Option<Coinbase>,
}

/// The contents of the blocks last asked for, by hash.
#[derive(Default)]
pub struct BlockContents(Mutex<VecDeque<(String, Contents)>>);

impl BlockContents {
    async fn of(&self, rpc: &Rpc, hash: &str) -> RpcResult<Contents> {
        let cached = self.0.lock().unwrap().iter().find(|b| b.0 == hash).cloned();
        if let Some((_, contents)) = cached {
            return Ok(contents);
        }
        let Some(block) = optional(rpc.call::<Block>("getblock", json!([hash, 1])).await)? else {
            return Ok(Contents::default());
        };
        let coinbase_tx = if block.tx.len() == 1 {
            // The only way to the first block's coinbase, which getrawtransaction refuses.
            optional(rpc.call("getblock", json!([hash, 2])).await)?
                .and_then(|mut whole: WholeBlock| whole.tx.pop())
        } else {
            optional(
                rpc.call("getrawtransaction", json!([block.tx[0], 1, hash]))
                    .await,
            )?
        };
        let contents = Contents {
            size: Some(block.size),
            stripped_size: Some(block.strippedsize),
            weight: Some(block.weight),
            stats: optional(rpc.call("getblockstats", json!([hash, BLOCK_STATS])).await)?,
            coinbase: coinbase_tx.map(coinbase),
        };
        let mut cache = self.0.lock().unwrap();
        cache.push_front((hash.into(), contents.clone()));
        cache.truncate(CACHED_BLOCKS);
        Ok(contents)
    }
}

#[derive(Deserialize)]
struct Transaction {
    txid: String,
    hash: String,
    version: i64,
    locktime: u32,
    size: u64,
    vsize: u64,
    weight: u64,
    vin: Vec<Input>,
    vout: Vec<Output>,
    fee: Option<f64>,
    blockhash: Option<String>,
    #[serde(default)]
    confirmations: u64,
}

#[derive(Deserialize)]
struct Input {
    coinbase: Option<String>,
    txid: Option<String>,
    vout: Option<u32>,
    sequence: u32,
    prevout: Option<Output>,
}

/// An output of a transaction, a `prevout`, or an answer of `gettxout`.
#[derive(Deserialize)]
struct Output {
    value: f64,
    #[serde(rename = "scriptPubKey")]
    script: Script,
}

#[derive(Deserialize)]
struct Script {
    address: Option<String>,
    r#type: String,
}

#[derive(Deserialize)]
struct MempoolEntry {
    time: u64,
    ancestorcount: u64,
    descendantcount: u64,
    fees: Fees,
}

#[derive(Deserialize)]
struct Fees {
    base: f64,
}

impl From<Output> for TxOutput {
    fn from(output: Output) -> Self {
        Self {
            value: satoshis(output.value),
            address: output.script.address,
            r#type: output.script.r#type,
        }
    }
}

fn coinbase(tx: Transaction) -> Coinbase {
    Coinbase {
        txid: tx.txid,
        tag: tx.vin[0].coinbase.as_deref().map(tag).unwrap_or_default(),
        outputs: tx.vout.into_iter().map(TxOutput::from).collect(),
    }
}

/// The readable text in a hex script.
fn tag(script: &str) -> String {
    let bytes: Vec<u8> = script
        .as_bytes()
        .chunks_exact(2)
        .filter_map(|pair| u8::from_str_radix(std::str::from_utf8(pair).ok()?, 16).ok())
        .collect();
    bytes
        .split(|byte| !matches!(byte, b' '..=b'~'))
        .filter(|run| run.len() >= MIN_TAG_RUN)
        .map(|run| match run {
            // The opcode pushing exactly this text, itself in the readable range.
            [push, text @ ..] if usize::from(*push) == text.len() => text,
            _ => run,
        })
        .map(|run| std::str::from_utf8(run).unwrap().trim())
        .filter(|run| !run.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

pub async fn block(app: &App, height: u32) -> RpcResult<Option<BlockDetail>> {
    let rpc = &app.rpc;
    let hash: Option<String> = optional(rpc.call("getblockhash", json!([height])).await)?;
    let Some(hash) = hash else { return Ok(None) };
    let full: FullHeader = rpc.call("getblockheader", json!([hash])).await?;
    let header = full.header;

    let cached = height
        .checked_sub(1)
        .and_then(|h| app.chain.read().unwrap().time_at(h));
    let previous_time = match (&header.previousblockhash, cached) {
        (None, _) => None,
        (_, Some(time)) => Some(time),
        (Some(previous), None) => {
            let previous: Header = rpc.call("getblockheader", json!([previous])).await?;
            Some(previous.time)
        }
    };
    // Asked for a pruned block, btc-rpc-proxy can download it from the network.
    let pruned = {
        let snapshot = app.snapshot.read().unwrap();
        let first_kept = snapshot.chain.as_ref().and_then(|chain| chain.prune_height);
        first_kept.is_some_and(|first| height < first)
    };
    let contents = if pruned {
        Contents::default()
    } else {
        app.block_contents.of(rpc, &hash).await?
    };
    Ok(Some(BlockDetail {
        height: header.height,
        hash,
        confirmations: full.confirmations,
        time: header.time,
        median_time: header.mediantime,
        interval: previous_time.map(|time| i64::from(header.time) - i64::from(time)),
        version: full.version,
        version_hex: full.version_hex,
        merkle_root: full.merkleroot,
        nonce: full.nonce,
        bits: full.bits,
        difficulty: header.difficulty,
        chainwork: full.chainwork,
        previous_hash: header.previousblockhash,
        next_hash: full.nextblockhash,
        tx_count: header.n_tx,
        size: contents.size,
        stripped_size: contents.stripped_size,
        weight: contents.weight,
        stats: contents.stats,
        coinbase: contents.coinbase,
    }))
}

pub async fn transaction(app: &App, txid: &str) -> RpcResult<Option<TxDetail>> {
    let rpc = &app.rpc;
    let mut tx: Option<Transaction> =
        optional(rpc.call("getrawtransaction", json!([txid, 2])).await)?;
    if tx.is_none() {
        tx = optional(rpc.call("getrawtransaction", json!([txid, 1])).await)?;
    }
    let Some(mut tx) = tx else { return Ok(None) };

    let mut header: Option<Header> = None;
    let mut entry: Option<MempoolEntry> = None;
    if let Some(block) = &tx.blockhash {
        header = Some(rpc.call("getblockheader", json!([block])).await?);
    } else {
        entry = optional(rpc.call("getmempoolentry", json!([txid])).await)?;
        find_prevouts(rpc, &mut tx.vin).await?;
    }
    let fee = tx
        .fee
        .or(entry.as_ref().map(|entry| entry.fees.base))
        .map(satoshis);
    Ok(Some(TxDetail {
        txid: tx.txid,
        wtxid: tx.hash,
        version: tx.version,
        locktime: tx.locktime,
        size: tx.size,
        vsize: tx.vsize,
        weight: tx.weight,
        height: header.as_ref().map(|header| header.height),
        block_hash: tx.blockhash,
        time: header.as_ref().map(|header| header.time),
        confirmations: tx.confirmations,
        fee,
        fee_rate: fee.map(|fee| fee as f64 / tx.vsize as f64),
        input_count: tx.vin.len(),
        output_count: tx.vout.len(),
        output_value: tx.vout.iter().map(|output| satoshis(output.value)).sum(),
        replaceable: tx
            .vin
            .iter()
            .any(|input| input.coinbase.is_none() && input.sequence < 0xffff_fffe),
        inputs: tx
            .vin
            .into_iter()
            .take(MAX_LISTED)
            .map(|input| {
                let (value, address) = input
                    .prevout
                    .map(|output| (satoshis(output.value), output.script.address))
                    .unzip();
                TxInput {
                    txid: input.txid,
                    vout: input.vout,
                    value,
                    address: address.flatten(),
                    sequence: input.sequence,
                }
            })
            .collect(),
        outputs: tx
            .vout
            .into_iter()
            .take(MAX_LISTED)
            .map(TxOutput::from)
            .collect(),
        mempool: entry.map(|entry| MempoolPlace {
            entered_at: entry.time,
            ancestors: entry.ancestorcount,
            descendants: entry.descendantcount,
        }),
    }))
}

/// `getrawtransaction` gives no prevouts for a mempool transaction. The confirmed ones are
/// still in the chain's unspent outputs.
async fn find_prevouts(rpc: &Rpc, inputs: &mut [Input]) -> RpcResult<()> {
    let listed = inputs.len().min(MAX_LISTED);
    let inputs = &mut inputs[..listed];
    let outpoints: Vec<Value> = inputs
        .iter()
        .map(|input| json!([input.txid, input.vout, false]))
        .collect();
    let spent: Option<Vec<Option<Output>>> = optional(rpc.call_many("gettxout", &outpoints).await)?;
    for (input, prevout) in inputs.iter_mut().zip(spent.unwrap_or_default()) {
        input.prevout = prevout;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tags_are_the_readable_runs() {
        let hex = |bytes: &[u8]| bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
        assert_eq!(
            tag(&hex(
                b"\x03\x62\xfb\x0e/Pool A/\xfa\xbemm\x01\x02by you \x00"
            )),
            "/Pool A/ by you"
        );
        assert_eq!(tag(&hex(b"\x03\x62\xfb\x0e    \x00")), "");
        assert_eq!(
            tag(&hex(
                b"\x04\xff\xff\0\x1d\x01\x04$a headline of thirty-six characters!"
            )),
            "a headline of thirty-six characters!"
        );
        assert_eq!(tag(""), "");
    }
}
