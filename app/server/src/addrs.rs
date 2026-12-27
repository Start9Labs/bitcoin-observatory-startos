//! Every address the node knows, as `addrs.bin` and one record at a time.

use std::{
    cmp::Reverse,
    collections::{BTreeMap, HashMap},
    net::{IpAddr, Ipv6Addr},
    sync::Arc,
    time::Duration,
};

use axum::body::Bytes;
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};

use crate::{
    api::*,
    node::service_names,
    rpc::RpcResult,
    state::{App, now_s},
};

const REFRESH: Duration = Duration::from_secs(600);
const RETRY: Duration = Duration::from_secs(60);
/// A node with fewer addresses than this has only just started collecting them.
const YOUNG: usize = 1000;
const HOUR: u32 = 3600;
const DAY: u32 = 24 * HOUR;
/// Upper bounds in seconds of all last-seen bands but the last.
const LAST_SEEN: [u32; 4] = [HOUR, DAY, 7 * DAY, 30 * DAY];
const MAX_PORTS: usize = 8;
const MAX_BLOCKS: usize = 16;

#[derive(Deserialize)]
struct NodeAddress {
    time: u32,
    services: u64,
    address: Box<str>,
    port: u16,
    #[serde(default)]
    network: String,
}

#[derive(Deserialize)]
struct AddrmanCount {
    new: u64,
    tried: u64,
    total: u64,
}

struct Record {
    network: Network,
    key: [u8; 16],
    port: u16,
    last_seen: u32,
    services: u64,
    address: Box<str>,
}

pub struct AddrBook {
    version: u32,
    records: Vec<Record>,
    /// Addresses known per network, by `NETWORKS` index.
    pub known: [u64; 5],
    networks: [NetworkDetail; 5],
}

impl Default for AddrBook {
    fn default() -> Self {
        Self::new(0, vec![], 0)
    }
}

impl AddrBook {
    fn new(version: u32, addresses: Vec<NodeAddress>, now: u32) -> Self {
        let mut records: Vec<_> = addresses
            .into_iter()
            .filter_map(|entry| {
                let network = Network::named(&entry.network)
                    .or_else(|| Network::of_address(&entry.address))?;
                Some(Record {
                    network,
                    key: key(network, &entry.address)?,
                    port: entry.port,
                    last_seen: entry.time,
                    services: entry.services,
                    address: entry.address,
                })
            })
            .collect();
        records.sort_unstable_by_key(|record| (record.network, record.key, record.port));
        let mut known = [0; 5];
        for record in &records {
            known[record.network as usize] += 1;
        }
        Self {
            networks: NETWORKS.map(|network| count(network, version, &records, now)),
            version,
            records,
            known,
        }
    }

    pub fn network(&self, network: Network) -> &NetworkDetail {
        &self.networks[network as usize]
    }

    pub fn state(&self) -> AddrsState {
        AddrsState {
            version: self.version,
            count: self.records.len(),
        }
    }

    pub fn pack(&self) -> Bytes {
        let mut out = Vec::with_capacity(16 + self.records.len() * 24);
        out.extend(b"OBSA\x01\0\0\0");
        out.extend((self.records.len() as u32).to_le_bytes());
        out.extend(self.version.to_le_bytes());
        for record in &self.records {
            out.extend([record.network as u8, 0]);
            out.extend(record.port.to_le_bytes());
            out.extend(record.last_seen.to_le_bytes());
            out.extend(record.key);
        }
        out.into()
    }

    pub fn detail(&self, index: usize) -> Option<AddrDetail> {
        let record = self.records.get(index)?;
        Some(AddrDetail {
            address: record.address.to_string(),
            port: record.port,
            network: record.network,
            services: service_names(record.services),
            last_seen: record.last_seen,
        })
    }

    /// Addresses containing `text`, those starting with it first. Bitcoin writes them in lower case.
    pub fn search(&self, text: &str, limit: usize) -> Vec<SearchResult> {
        let (mut starting, mut containing) = (vec![], vec![]);
        for (index, record) in self.records.iter().enumerate() {
            match record.address.find(text) {
                Some(0) => starting.push(index),
                Some(_) => containing.push(index),
                None => {}
            }
            if starting.len() == limit {
                break;
            }
        }
        let matches = starting.into_iter().chain(containing).take(limit);
        matches
            .map(|index| {
                let record = &self.records[index];
                SearchResult::Address {
                    index,
                    address: record.address.to_string(),
                    port: record.port,
                    network: record.network,
                }
            })
            .collect()
    }
}

/// `items` counted by `key`, most common first.
fn tally<K: Ord + Copy>(items: impl Iterator<Item = K>) -> Vec<(K, usize)> {
    let mut counts = BTreeMap::new();
    for key in items {
        *counts.entry(key).or_insert(0) += 1;
    }
    let mut counts: Vec<_> = counts.into_iter().collect();
    counts.sort_by_key(|(_, count)| Reverse(*count));
    counts
}

fn count(network: Network, version: u32, records: &[Record], now: u32) -> NetworkDetail {
    let own = || records.iter().filter(|record| record.network == network);
    let known = own().count();
    let mut last_seen: Vec<_> = LAST_SEEN
        .into_iter()
        .map(Some)
        .chain([None])
        .map(|within| LastSeenBand { within, count: 0 })
        .collect();
    for record in own() {
        let age = now.saturating_sub(record.last_seen);
        last_seen[LAST_SEEN.partition_point(|within| *within <= age)].count += 1;
    }
    let ports: Vec<_> = tally(own().map(|record| record.port))
        .into_iter()
        .take(MAX_PORTS)
        .map(|(port, count)| PortCount { port, count })
        .collect();
    let services = tally(own().flat_map(|record| {
        (0..64)
            .map(|bit| 1 << bit)
            .filter(|flag| record.services & flag != 0)
    }));
    let bytes = match network {
        Network::Ipv4 => 1,
        Network::Ipv6 => 4,
        _ => 0,
    };
    let blocks = tally(own().filter(|_| bytes > 0).map(|record| {
        let mut prefix = record.key;
        prefix[bytes..].fill(0);
        prefix
    }));
    NetworkDetail {
        network,
        version,
        known,
        tried: None,
        fresh: None,
        last_seen,
        other_ports: known - ports.iter().map(|port| port.count).sum::<usize>(),
        ports,
        services: services
            .into_iter()
            .map(|(flag, count)| ServiceCount {
                name: service_names(flag).remove(0),
                count,
            })
            .collect(),
        blocks: blocks
            .into_iter()
            .take(MAX_BLOCKS)
            .map(|(prefix, count)| BlockCount {
                prefix: if network == Network::Ipv4 {
                    format!("{}.0.0.0/8", prefix[0])
                } else {
                    format!("{}/32", Ipv6Addr::from(prefix))
                },
                count,
            })
            .collect(),
    }
}

fn key(network: Network, address: &str) -> Option<[u8; 16]> {
    match network {
        Network::Onion | Network::I2p => Sha256::digest(address)[..16].try_into().ok(),
        _ => Some(match address.parse().ok()? {
            IpAddr::V4(ip) => {
                let mut key = [0; 16];
                key[..4].copy_from_slice(&ip.octets());
                key
            }
            IpAddr::V6(ip) => ip.octets(),
        }),
    }
}

pub async fn follow(app: Arc<App>) {
    let mut tip = app.tip.subscribe();
    while tip.wait_for(Option::is_some).await.is_ok() {
        let pause = match refresh(&app).await {
            Ok(count) if count >= YOUNG => REFRESH,
            Ok(_) => RETRY,
            Err(e) => {
                eprintln!("address refresh: {e}");
                RETRY
            }
        };
        tokio::time::sleep(pause).await;
    }
}

async fn refresh(app: &App) -> RpcResult<usize> {
    let addresses = app.rpc.call("getnodeaddresses", json!([0])).await?;
    let counts: RpcResult<HashMap<String, AddrmanCount>> =
        app.rpc.call("getaddrmaninfo", json!([])).await;
    let now = now_s() as u32;
    let mut book = tokio::task::block_in_place(|| AddrBook::new(now, addresses, now));
    for (name, count) in counts.unwrap_or_default() {
        if let Some(network) = Network::named(&name) {
            book.known[network as usize] = count.total;
            let detail = &mut book.networks[network as usize];
            (detail.tried, detail.fresh) = (Some(count.tried), Some(count.new));
        }
    }
    let state = book.state();
    *app.addrs.write().unwrap() = book;
    app.snapshot.write().unwrap().addrs = state;
    app.emit("addrs", &state);
    Ok(state.count)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packs_the_documented_layout() {
        let onion = format!("{}.onion", "a".repeat(56));
        let entry = |address: &str, network: &str, port| NodeAddress {
            time: 0x0102_0304,
            services: 0xc09,
            address: address.into(),
            port,
            network: network.into(),
        };
        let book = AddrBook::new(
            7,
            vec![
                entry(&onion, "onion", 8333),
                entry("fc00::1", "cjdns", 8333),
                entry("2001:db8::ff", "ipv6", 8333),
                entry("not an address", "ipv4", 8333),
                entry("elsewhere", "unheard-of", 8333),
                entry("203.0.113.9", "ipv4", 0x1234),
            ],
            0,
        );
        let mut expected = b"OBSA\x01\0\0\0\x04\0\0\0\x07\0\0\0".to_vec();
        expected.extend([0, 0, 0x34, 0x12, 4, 3, 2, 1, 203, 0, 113, 9]);
        expected.extend([0; 12]);
        expected.extend([1, 0, 0x8d, 0x20, 4, 3, 2, 1, 0x20, 1, 0x0d, 0xb8]);
        expected.extend([0; 11]);
        expected.push(0xff);
        expected.extend([2, 0, 0x8d, 0x20, 4, 3, 2, 1]);
        expected.extend(&Sha256::digest(&onion)[..16]);
        expected.extend([4, 0, 0x8d, 0x20, 4, 3, 2, 1, 0xfc]);
        expected.extend([0; 14]);
        expected.push(1);
        assert_eq!(book.pack(), expected);
        assert_eq!(book.known, [1, 1, 1, 0, 1]);

        let detail = book.detail(0).unwrap();
        assert_eq!(
            (detail.address.as_str(), detail.port),
            ("203.0.113.9", 0x1234)
        );
        assert_eq!(
            detail.services,
            ["NETWORK", "WITNESS", "NETWORK_LIMITED", "P2P_V2"]
        );
        assert!(book.detail(4).is_none());
    }

    #[test]
    fn search_puts_prefixes_first() {
        let entry = |address: &str| NodeAddress {
            time: 0,
            services: 0,
            address: address.into(),
            port: 8333,
            network: "ipv4".into(),
        };
        let book = AddrBook::new(
            1,
            vec![entry("10.0.0.7"), entry("1.10.0.0"), entry("9.9.9.9")],
            0,
        );
        let found = |limit| -> Vec<_> {
            let results = book.search("10.0", limit).into_iter();
            results
                .map(|result| match result {
                    SearchResult::Address { index, address, .. } => (index, address),
                    _ => unreachable!(),
                })
                .collect()
        };
        assert_eq!(found(20), [(2, "10.0.0.7".into()), (0, "1.10.0.0".into())]);
        assert_eq!(found(1).len(), 1);
        assert!(found(0).is_empty());
    }

    #[test]
    fn counts_each_network() {
        let now = 100 * DAY;
        let entry = |address: String, network: &str, port, age, services| NodeAddress {
            time: now - age,
            services,
            address: address.into(),
            port,
            network: network.into(),
        };
        let mut addresses = vec![
            entry("2001:0:1::1".into(), "ipv6", 8333, 0, 1),
            entry("2001:0:2::1".into(), "ipv6", 8333, 0, 1),
            entry("2001:db8::1".into(), "ipv6", 8333, 0, 0),
            entry(format!("{}.onion", "a".repeat(56)), "onion", 8333, 0, 1),
        ];
        for (i, age) in [0, HOUR - 1, HOUR, DAY, 7 * DAY, 30 * DAY, 90 * DAY]
            .into_iter()
            .enumerate()
        {
            let services = if i < 5 { 0x409 } else { 0x401 };
            addresses.push(entry(format!("10.0.0.{i}"), "ipv4", 8333, age, services));
        }
        for i in 0..20u16 {
            addresses.push(entry(format!("{}.0.0.1", 20 + i), "ipv4", 1000 + i, 0, 0));
        }
        let book = AddrBook::new(7, addresses, now);

        let v4 = serde_json::to_value(book.network(Network::Ipv4)).unwrap();
        assert_eq!((&v4["version"], &v4["known"]), (&json!(7), &json!(27)));
        assert_eq!((&v4["tried"], &v4["fresh"]), (&json!(null), &json!(null)));
        assert_eq!(
            v4["lastSeen"],
            json!([
                {"within": 3600, "count": 22},
                {"within": 86_400, "count": 1},
                {"within": 604_800, "count": 1},
                {"within": 2_592_000, "count": 1},
                {"within": null, "count": 2},
            ])
        );
        assert_eq!(v4["ports"][0], json!({"port": 8333, "count": 7}));
        assert_eq!(v4["ports"].as_array().unwrap().len(), 8);
        assert_eq!(v4["otherPorts"], 13);
        assert_eq!(
            v4["services"],
            json!([
                {"name": "NETWORK", "count": 7},
                {"name": "NETWORK_LIMITED", "count": 7},
                {"name": "WITNESS", "count": 5},
            ])
        );
        assert_eq!(v4["blocks"][0], json!({"prefix": "10.0.0.0/8", "count": 7}));
        assert_eq!(v4["blocks"].as_array().unwrap().len(), 16);

        let v6 = serde_json::to_value(book.network(Network::Ipv6)).unwrap();
        assert_eq!(
            v6["blocks"],
            json!([
                {"prefix": "2001::/32", "count": 2},
                {"prefix": "2001:db8::/32", "count": 1},
            ])
        );
        let onion = book.network(Network::Onion);
        assert_eq!((onion.known, onion.blocks.len()), (1, 0));
        assert_eq!(book.network(Network::Cjdns).known, 0);
    }
}
