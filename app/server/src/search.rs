//! `/api/search`: blocks and transactions from the node, Bitcoin addresses from the Electrum
//! server, peers and their addresses from memory.

use std::sync::Arc;

use serde::{Deserialize, de::IgnoredAny};
use serde_json::json;

use crate::{
    address::Address,
    api::*,
    indexer,
    node::{Header, IndexInfo, satoshis},
    rpc::{Rpc, RpcResult, optional},
    state::App,
};

const MAX_QUERY: usize = 100;
const MAX_RESULTS: usize = 20;

enum Query {
    Height(u32),
    Hash(String),
    Text(String),
    Nothing,
}

pub fn is_hash(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| b.is_ascii_hexdigit())
}

/// The RPC takes a height as a signed 32-bit number.
pub fn parse_height(text: &str) -> Option<u32> {
    text.parse()
        .ok()
        .filter(|height| *height <= i32::MAX as u32)
}

impl Query {
    fn parse(q: &str) -> Self {
        let q = q.trim().to_lowercase();
        if q.len() > MAX_QUERY {
            Self::Nothing
        } else if is_hash(&q) {
            Self::Hash(q)
        } else if !q.is_empty() && q.bytes().all(|b| b.is_ascii_digit()) {
            parse_height(&q).map_or(Self::Nothing, Self::Height)
        } else if q.chars().count() >= 3 {
            Self::Text(q)
        } else {
            Self::Nothing
        }
    }
}

#[derive(Deserialize)]
struct Transaction {
    vsize: u64,
    vin: Vec<IgnoredAny>,
    vout: Vec<Output>,
    blockhash: Option<String>,
    #[serde(default)]
    confirmations: u64,
}

#[derive(Deserialize)]
struct Output {
    value: f64,
}

#[derive(Deserialize)]
struct MempoolEntry {
    fees: Fees,
}

#[derive(Deserialize)]
struct Fees {
    base: f64,
}

pub async fn search(app: &Arc<App>, q: &str) -> SearchResponse {
    if let Some(address) = Address::parse(q.trim()) {
        return by_address(app, &address).await;
    }
    let found = match Query::parse(q) {
        Query::Nothing => Ok(SearchResponse::default()),
        Query::Text(text) => Ok(SearchResponse {
            results: search_memory(app, &text),
            note: None,
        }),
        Query::Height(height) => app.paced(block_at(&app.rpc, height)).await,
        Query::Hash(hash) => app.paced(by_hash(&app.rpc, &hash)).await,
    };
    found.unwrap_or_else(|e| SearchResponse {
        results: vec![],
        note: Some(e.to_string()),
    })
}

async fn by_address(app: &Arc<App>, address: &Address) -> SearchResponse {
    if !address.is_on(&app.chain_name()) {
        return SearchResponse::default();
    }
    match indexer::look_up(app, address).await {
        Ok(detail) => SearchResult::BitcoinAddress {
            address: detail.address,
            balance: detail.balance,
            tx_count: detail.tx_count,
        }
        .into(),
        Err(e) => SearchResponse {
            results: vec![],
            note: Some(e.to_string()),
        },
    }
}

fn block(header: Header) -> SearchResponse {
    SearchResult::Block {
        height: header.height,
        hash: header.hash,
        time: header.time,
        tx_count: header.n_tx,
    }
    .into()
}

async fn block_at(rpc: &Rpc, height: u32) -> RpcResult<SearchResponse> {
    let hash: Option<String> = optional(rpc.call("getblockhash", json!([height])).await)?;
    Ok(match hash {
        Some(hash) => block(rpc.call("getblockheader", json!([hash])).await?),
        None => SearchResponse::default(),
    })
}

async fn by_hash(rpc: &Rpc, hash: &str) -> RpcResult<SearchResponse> {
    if let Some(header) = optional(rpc.call("getblockheader", json!([hash])).await)? {
        return Ok(block(header));
    }
    let entry: Option<MempoolEntry> = optional(rpc.call("getmempoolentry", json!([hash])).await)?;
    let tx: Option<Transaction> = optional(rpc.call("getrawtransaction", json!([hash, 1])).await)?;
    let Some(tx) = tx else {
        return Ok(SearchResponse {
            results: vec![],
            note: missing_transaction_note(rpc).await?,
        });
    };
    let header: Option<Header> = match &tx.blockhash {
        Some(block) => Some(rpc.call("getblockheader", json!([block])).await?),
        None => None,
    };
    Ok(SearchResult::Tx {
        txid: hash.into(),
        height: header.as_ref().map(|header| header.height),
        time: header.as_ref().map(|header| header.time),
        confirmations: tx.confirmations,
        vsize: tx.vsize,
        inputs: tx.vin.len(),
        outputs: tx.vout.len(),
        output_value: tx.vout.iter().map(|output| satoshis(output.value)).sum(),
        fee: entry
            .filter(|_| header.is_none())
            .map(|entry| satoshis(entry.fees.base)),
    }
    .into())
}

async fn missing_transaction_note(rpc: &Rpc) -> RpcResult<Option<String>> {
    let indexes: std::collections::BTreeMap<String, IndexInfo> =
        rpc.call("getindexinfo", json!(["txindex"])).await?;
    Ok(match indexes.get("txindex") {
        None => Some(
            "This node keeps no transaction index, so only transactions in its mempool can be found."
                .into(),
        ),
        Some(index) if !index.synced => Some(
            "This node is still building its transaction index, so some transactions cannot be found yet."
                .into(),
        ),
        Some(_) => None,
    })
}

fn search_memory(app: &App, text: &str) -> Vec<SearchResult> {
    let mut peers: Vec<_> = app
        .snapshot
        .read()
        .unwrap()
        .peers
        .iter()
        .filter_map(|peer| {
            let rank = match peer.addr.trim_start_matches('[').find(text) {
                Some(0) => 0,
                Some(_) => 1,
                None if peer.addr.contains(text) => 1,
                None if peer.subver.to_lowercase().contains(text) => 2,
                None => return None,
            };
            let result = SearchResult::Peer {
                id: peer.id,
                addr: peer.addr.clone(),
                network: peer.network,
                subver: peer.subver.clone(),
            };
            Some((rank, result))
        })
        .collect();
    peers.sort_by_key(|(rank, _)| *rank);
    let mut results: Vec<_> = peers.into_iter().map(|(_, peer)| peer).collect();
    results.truncate(MAX_RESULTS);
    let room = MAX_RESULTS - results.len();
    results.extend(app.addrs.read().unwrap().search(text, room));
    results
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_heights_and_hashes_reach_the_node() {
        let kind = |q: &str| match Query::parse(q) {
            Query::Height(height) => format!("height {height}"),
            Query::Hash(hash) => format!("hash {}", hash.len()),
            Query::Text(text) => format!("text {text}"),
            Query::Nothing => "nothing".into(),
        };
        assert_eq!(kind(" 840000 "), "height 840000");
        assert_eq!(kind("2147483648"), "nothing");
        assert_eq!(kind(&"9".repeat(30)), "nothing");
        assert_eq!(kind(&"1".repeat(64)), "hash 64");
        assert_eq!(kind(&"Ab".repeat(32)), "hash 64");
        assert_eq!(kind(&"g".repeat(64)), format!("text {}", "g".repeat(64)));
        assert_eq!(kind("-12"), "text -12");
        assert_eq!(kind("SatosHi"), "text satoshi");
        assert_eq!(kind("ab"), "nothing");
        assert_eq!(kind(""), "nothing");
        assert_eq!(kind(&"a".repeat(101)), "nothing");
    }
}
