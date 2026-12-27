# Architecture

Bitcoin Observatory reads one Bitcoin node over JSON-RPC and shows it in a browser: a dashboard of the node's state and a live 3D scene of the network it knows and the chain it holds.

```
Bitcoin node ──JSON-RPC──▶ server (one poller, in-memory state) ──HTTP + SSE──▶ browser (dashboard + scene)
```

| Directory | What it is |
| --- | --- |
| `server/` | The Rust binary `observatory`: the poller, the state it holds, the HTTP API, and the static file server for the built web app |
| `scene/` | A framework-free TypeScript library: the wire types (`src/api.ts`), the feed client (`src/feed.ts`), and the three.js scene (`src/index.ts`) |
| `web/` | The Angular + Taiga UI app: shell, dashboard panels, and the host for the scene |
| `mock/` | `server.mjs`, a dependency-free Node server that speaks the wire contract from synthetic data, for developing the browser side without a node |

## Wire contract

Every JSON shape is a type in `scene/src/api.ts`, which also states the units.

| Request | Response |
| --- | --- |
| `GET /api/session` | `Session`. Needs no login |
| `POST /api/login` | Body `{"password": "…"}`. `204` with the session cookie, `401` for a wrong password or when none is set, `429` after too many attempts. Needs no login |
| `POST /api/logout` | `204`, clearing the cookie. Needs no login |
| `GET /api/health` | `Health`. Needs no login |
| `GET /api/search?q=` | `SearchResponse` (below) |
| `GET /api/mempool` | `MempoolDetail`; `503` while the node cannot answer |
| `GET /api/block/<height>` | `BlockDetail`, or `404`; `503` while the node cannot answer |
| `GET /api/tx/<txid>` | `TxDetail`, or `404`; a confirmed transaction needs the node's transaction index. `503` while the node cannot answer |
| `GET /api/peer/<id>` | `PeerDetail`, or `404` once the peer has gone |
| `GET /api/era/<era>` | `EraDetail`, or `404` for an era that has not begun; `503` until the chain cache reaches it |
| `GET /api/network/<network>` | `NetworkDetail` for a member of `NETWORKS`, or `404` |
| `GET /api/address/<address>` | `AddressDetail` for a Bitcoin address, or `404` for text that is not one; `503` with `{"error": "…"}` when address lookup is off, the Electrum server cannot answer, or the address has more history than it will return |
| `GET /api/snapshot` | `Snapshot`, the whole current state |
| `GET /api/stream` | Server-sent events; each event's name is a key of `StreamEvents` and its `data` is that key's type as JSON. A comment line every 15 s keeps the connection open |
| `GET /api/addrs.bin` | Every address the node knows, packed (below) |
| `GET /api/addr/<index>` | `AddrDetail` for record `<index>` of the current `addrs.bin` |
| `GET /api/chain/<n>.bin` | Chunk `<n>` of the chain cache, packed (below) |
| `GET /api/epochs` | `Epochs` |
| anything else | The built web app, with `index.html` for an unknown path |

A client loads the snapshot, opens the stream, and applies each event over the matching field of the snapshot. `block` prepends to `blocks`, replacing any block held at that height or above; `sample` appends to `history`. During initial sync the server sends no `block` events.

The server polls at its fast cadence only while at least one stream is open.

### Login

Every `/api` route but the four marked answers `401` without a valid session; the web app's files need none. The server is given the password as an Argon2id hash in PHC format and never holds the password itself. `observatory hash-password` prints the hash of the password in `OBS_PASSWORD`, or of the one on standard input when that is unset.

A session is the cookie `obs_session`: `HttpOnly`, `SameSite=Strict`, `Path=/`, 30 days, and `Secure` when the request arrived over HTTPS (`X-Forwarded-Proto: https`). It is stateless, signed with a key kept in the data directory and bound to the password hash, so sessions outlive a restart and end when the password changes.

### Address lookup

A node keeps no index of addresses, so a Bitcoin address is looked up through an Electrum server (electrs or Fulcrum) named in `OBS_ELECTRUM_ADDR` as `host:port`, plaintext TCP. Unset, address lookup is off. The server speaks the Electrum protocol to it: the address becomes the hash of its script, which is subscribed to, asked for its history and balance, and unsubscribed from.

### Search

The query decides what is looked up:

| Query | Looks up |
| --- | --- |
| A whole number | The block at that height |
| 64 hex digits | A block by hash, then a transaction by id: the mempool first, then the chain, which needs the node's transaction index. Without one, `note` says so |
| A Bitcoin address | The address, through the Electrum server. With address lookup off, `note` says how to turn it on |
| Any other text of three characters or more | Connected peers by address or client, then known addresses by address, case-insensitively |

### `addrs.bin`

Little-endian. A 16-byte header, then `count` records of 24 bytes.

| Offset | Type | Field |
| --- | --- | --- |
| 0 | 4 bytes | `OBSA` |
| 4 | u8 | format version, `1` |
| 5 | 3 bytes | zero |
| 8 | u32 | `count` |
| 12 | u32 | `AddrsState.version` |

| Offset | Type | Field |
| --- | --- | --- |
| 0 | u8 | network, an index into `NETWORKS` |
| 1 | u8 | zero |
| 2 | u16 | port |
| 4 | u32 | last seen, unix seconds |
| 8 | 16 bytes | IPv4: the address in bytes 0–3, network order, the rest zero. IPv6 and CJDNS: the 16 address bytes. Tor and I2P: the first 16 bytes of the SHA-256 of the address string |

Records are in a stable order for one `version`, so an index names the same address in `/api/addr/<index>`.

### Chain chunks

The chain cache holds every block the node has validated, as chunks of `CHUNK_BLOCKS` blocks; chunk `n` starts at height `n × CHUNK_BLOCKS`. Little-endian. A 16-byte header, then `count` block times, then `count` transaction counts.

| Offset | Type | Field |
| --- | --- | --- |
| 0 | 4 bytes | `OBSC` |
| 4 | u8 | format version, `1` |
| 5 | 3 bytes | zero |
| 8 | u32 | start height |
| 12 | u32 | `count` |
| 16 | u32 × count | block time, unix seconds |
| 16 + 4 × count | u16 × count | transaction count, saturating at 65535 |

A chunk is served `Cache-Control: immutable` once it is full and its last block is 100 deep; the newest chunk is `no-cache`. A chunk past `ChainCacheState.height` is `404`.

## Server

One binary, three background tasks and an HTTP server around one in-memory state (`state.rs`).

| Module | Holds |
| --- | --- |
| `rpc.rs` | JSON-RPC over plain HTTP: cookie authentication, batches, and the error classes that decide `status` |
| `node.rs` | Bitcoin's RPC answers and their conversion to the wire types |
| `api.rs` | The wire types |
| `poller.rs` | The poller task: cadence, tip changes, block events, history samples |
| `chain.rs` | The chain cache, its files, and the task that keeps it at the node's tip |
| `addrs.rs` | The address book, `addrs.bin`, and the task that refreshes it |
| `http.rs` | The API routes, the event stream, and the web app's files |
| `auth.rs` | The password check, the session cookie, and the limit on wrong guesses |
| `search.rs` | `/api/search`: blocks and transactions from the node, Bitcoin addresses from the Electrum server, peers and their addresses from memory |
| `address.rs` | Bitcoin address decoding: the chains an address is valid on, its script type, and its script hash |
| `indexer.rs` | Address lookup: the Electrum client, and the check that keeps `Snapshot.indexer` current |
| `detail.rs` | `/api/block` and `/api/tx`: one block or transaction in full, from the node |
| `mempool.rs` | `/api/mempool`: the mempool in depth, from a random sample and the node's block template |
| `era.rs` | `/api/era`: one halving era in figures, counted from the chain cache |

The poller writes each answer into the snapshot and emits the matching event. It publishes the node's validated tip on a channel, empty while the node cannot be used; the chain and address tasks wait on that channel. With no stream open the poller runs once a minute; opening a stream wakes it at once. A stream whose client falls behind is closed, so that the client reconnects and reloads the snapshot.

An unreachable or warming-up node is `connecting`. Refused credentials or a call unanswered for 30 seconds is `error`. An error answer to a single call leaves the connection up. The cookie file is read again after any 401 or failed connection. If a batch fails and the same calls succeed singly, batches stay off until the server restarts.

A session is its expiry time and an HMAC-SHA256 over that time and the password hash. Password checks run one at a time. Five wrong guesses in a row are allowed, then one every 12 seconds, counted across all clients because an address behind the proxy can be forged; a correct password uses up no guess.

A client's request reaches the node only as a height or 64 hex digits. Searches and the block and transaction details share one queue: one lookup at a time, at least 100 ms apart. Any other search text is matched against the peers and addresses in memory, and a peer's detail comes from the poller's last list.

A block's sizes, statistics and coinbase never change for one hash, so those of the last 32 blocks asked for are kept in memory; the header is fetched each time. The server does not ask for a block below the node's prune height, because btc-rpc-proxy can download a missing block from the network. Bitcoin reports no spent outputs for a mempool transaction, so its confirmed inputs are looked up in the unspent outputs.

An address is decoded and its checksum verified before anything is sent; the Electrum server only ever receives a script hash. A lookup takes its turn in the shared queue but does not hold it while the Electrum server works. Lookups use one connection, one at a time, checked with a ping before each. The script is subscribed to first because electrs works out an unsubscribed script's whole status again for every call, and unsubscribed from afterwards so that it is not kept up to date at every block. An answer may be 16 MB, and a lookup may take 30 seconds. It runs to its end even if the client hangs up, and its result is kept for 10 seconds, so that a search and the detail after it are one lookup.

Electrs serves one request at a time and finishes a request whose client has gone. After a lookup runs out of time, or a ping goes unanswered for 10 seconds, the server is therefore marked busy: lookups are refused at once, and a new connection is tried every 15 seconds until one is answered. `Snapshot.indexer` keeps the server's name meanwhile, and is null only when the server refuses or drops the connection or has never answered.

Past its history limit electrs answers with an error, but Fulcrum with an empty history and a wrong balance. An address with no confirmed history is therefore checked with Fulcrum's `blockchain.scripthash.get_first_use`, which electrs does not have.

The mempool report is built only when asked for and kept for 30 seconds, a failure for 5; requests that arrive during a build share it. It stays outside the lookup queue, because the list of transaction ids alone can be 11 MB. The server never asks for the verbose mempool: it picks 1,000 ids at random and fetches their entries 250 at a time. A node that will not give a block template leaves `nextBlock` null. With `OBS_DEBUG` set, each build logs how long the template, the id list and the entries took.

Each network's figures are counted once, when the address book is refreshed. They count the address list, which leaves out addresses the node holds but considers stale, so they add up to less than `getaddrmaninfo` reports.

A halving era is counted only when asked for, from a copy of its blocks, so that the chain task never waits for it. The result is kept with the chain cache: for good once the era's last difficulty epoch, which runs on into the next era, is 100 blocks deep, and until the next block otherwise. Any dropped block clears them all. During the backfill an era answers `503` until all the blocks it is counted from are cached.

### Files

| Path under `OBS_DATA_DIR` | Contents |
| --- | --- |
| `history.json` | The history samples, saved every 10 minutes and on shutdown |
| `session.key` | The 32 random bytes that sign sessions, mode 0600, created when missing. Replacing it ends every session |
| `chain/blocks.bin` | One 6-byte record per block, by height: u32 time, u16 transaction count, little-endian |
| `chain/index.json` | How many records are valid, whether the backfill is complete, each epoch's difficulty, and the newest 200 block hashes |

`index.json` is the authority: records are written and synced first, then the index is replaced atomically. A record past the index's count is unfinished work. On a reorg the index is cut back to the fork point before any record is overwritten. The recent hashes locate the fork point; a fork deeper than 200 blocks, or another chain, rebuilds the cache from genesis.

The backfill fetches 200 blocks at a time and rests for twice as long as each fetch took. While a UTXO snapshot's history is being validated, the cache follows the background validation's height, since later blocks have no transaction counts yet.

## Scene

World space, the layer interface and the block-event timeline are `scene/src/contract.ts`. `createScene` in `scene/src/index.ts` is the library's one entry point.

The core owns the camera. It remembers the pose from before anything was in focus and returns to it when focus is dismissed; going home forgets it. A layer answers `locate` for a point and `extent` for a region.

The sky places each IPv4 address by its distance along an order-16 Hilbert curve, whose square is mapped onto a ring without changing areas; `sky/place.ts` holds the mapping. Every other network is a nebula outside it, with an arc length that follows the square root of its known addresses. The empty wedge of the ring is 224.0.0.0 to 255.255.255.255. A network's `extent` is the sphere around its stars.

Each network is a sector: IPv4 is the whole ring, gaps included, and every other network its part of the nebula band. Hovering a sector lifts it and writes its name and known address count on the plane beside it, or in an upright tag where that would fall off the screen; nothing else dims. While IPv4 is hovered, its unusable ranges large enough to write on are named too: 224 to 255, 0 and 10. Labels take no part in picking.

A halving era's `extent` is the sphere around its turns, up to the newest block; it is null while any of the era's blocks are still to load. The core frames an era by its blocks and a network by its circle, both in the part of the canvas the dashboard leaves free.

A click chooses a sector first, a network or a halving era, and a thing inside it once that sector, or something in it, is in focus. The node and the mempool are chosen at once. Hover resolves the same choice and lights it. After a flight, the pointer counts again only once it moves. A sector in focus shows its label while the pointer is over its empty space, or always on a touch screen. Each spur off the chain ends in a stale block, which belongs to the era of its height.
