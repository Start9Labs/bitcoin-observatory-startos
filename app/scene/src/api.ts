/**
 * The wire contract between the server and every client. The server's Rust
 * types serialize to exactly these shapes; `app/ARCHITECTURE.md` § Wire
 * contract describes the endpoints, events and binary formats around them.
 *
 * Units: `*At`/`time` fields are unix seconds unless named `*Ms`; sizes are
 * bytes (or virtual bytes where named `vbytes`); rates are bytes per second;
 * fee rates are sat/vB; amounts are satoshis.
 */

export type Network = 'ipv4' | 'ipv6' | 'onion' | 'i2p' | 'cjdns'

/** `network` byte in `addrs.bin`, by index. */
export const NETWORKS: readonly Network[] = [
  'ipv4',
  'ipv6',
  'onion',
  'i2p',
  'cjdns',
]

export type Status = 'connecting' | 'ok' | 'error'

export interface Snapshot {
  atMs: number
  status: Status
  /** Bitcoin's own warmup or error text while `status` is not `ok`. */
  statusMessage: string | null
  node: NodeInfo | null
  chain: ChainInfo | null
  mempool: MempoolInfo | null
  network: NetworkInfo | null
  traffic: Traffic | null
  peers: Peer[]
  /** Newest first, at most 24. */
  blocks: BlockSummary[]
  /** The Electrum server answering address lookups, as it names itself; null when address lookup is off or the server cannot be reached. */
  indexer: string | null
  history: History
  addrs: AddrsState
  chainCache: ChainCacheState
}

export interface NodeInfo {
  version: number
  subversion: string
  protocolVersion: number
  services: string[]
  startedAt: number
  memory: { used: number; free: number; total: number; locked: number }
}

export interface ChainInfo {
  chain: string
  blocks: number
  headers: number
  bestBlockHash: string
  time: number
  medianTime: number
  difficulty: number
  /** 0 to 1. */
  verificationProgress: number
  initialBlockDownload: boolean
  sizeOnDisk: number
  pruned: boolean
  pruneHeight: number | null
  pruneTargetSize: number | null
  networkHashps: number | null
  warnings: string[]
  /** Set while a loaded UTXO snapshot's history is still being validated. */
  backgroundValidation: { blocks: number; snapshotHeight: number } | null
  indexes: { name: string; synced: boolean; height: number }[]
  /** Tips off the active chain with a branch of at least one block, newest first, at most 64. */
  staleTips: { height: number; hash: string; branchLen: number; status: string }[]
  deployments: Deployment[]
  retarget: {
    epoch: number
    blocksIntoEpoch: number
    blocksRemaining: number
    epochStartTime: number
    /** Projected difficulty change at the next retarget, in percent. */
    estimatedChangePct: number | null
  }
  halving: {
    era: number
    nextHeight: number
    blocksRemaining: number
    subsidy: number
  }
}

export interface Deployment {
  name: string
  /** `buried` for a rule fixed at a height, `bip9` for one activated by miner signalling. */
  type: string
  active: boolean
  height: number | null
  /** Set for a `bip9` deployment. */
  bip9: {
    /** `defined`, `started`, `locked_in`, `active` or `failed`. */
    status: string
    startTime: number
    timeout: number
    /** Signalling in the current period, while `started`. */
    signalling: {
      period: number
      threshold: number
      elapsed: number
      count: number
      possible: boolean
    } | null
  } | null
}

export interface MempoolInfo {
  loaded: boolean
  txCount: number
  vbytes: number
  memoryUsage: number
  maxMemory: number
  totalFee: number
  minFeeRate: number
  relayFeeRate: number
  /** `estimatesmartfee` for 1, 6 and 144 blocks. */
  estimates: { fast: number | null; medium: number | null; slow: number | null }
}

export interface NetworkInfo {
  networkActive: boolean
  connections: number
  connectionsIn: number
  connectionsOut: number
  localAddresses: {
    address: string
    port: number
    score: number
    network: Network
  }[]
  reach: Reach[]
}

/** One row per network, in `NETWORKS` order. */
export interface Reach {
  network: Network
  /** `inbound`: accepting and making connections. `outbound`: making only. `off`: not in use. */
  state: 'inbound' | 'outbound' | 'off'
  peersIn: number
  peersOut: number
  /** Addresses the node knows on this network. */
  known: number
}

export interface Traffic {
  totalRecv: number
  totalSent: number
  recvRate: number
  sendRate: number
}

export interface Peer {
  id: number
  /** As Bitcoin reports it, port included. Loopback for a Tor peer arriving through the onion relay: read `network`. */
  addr: string
  network: Network
  inbound: boolean
  /** `outbound-full-relay`, `block-relay-only`, `inbound`, `manual`, `feeler` or `addr-fetch`. */
  connectionType: string
  transport: 'v1' | 'v2' | 'detecting'
  connectedAt: number
  pingMs: number | null
  minPingMs: number | null
  version: number
  subver: string
  services: string[]
  relayTxes: boolean
  syncedHeaders: number
  syncedBlocks: number
  bytesSent: number
  bytesRecv: number
  /** All traffic over the last poll interval. */
  sendRate: number
  recvRate: number
  /** `tx` messages alone over the last poll interval: transactions relayed to and from this peer. */
  txSendRate: number
  txRecvRate: number
  /** When this peer last gave the node a transaction or block it accepted; 0 for never. */
  lastTransaction: number
  lastBlock: number
  minFeeFilter: number
  /** BIP152 high-bandwidth compact-block relay, in each direction. */
  hbTo: boolean
  hbFrom: boolean
}

export interface BlockSummary {
  height: number
  hash: string
  time: number
  medianTime: number
  txCount: number
  /**
   * The block statistics below exclude the coinbase transaction. They are null
   * where the node cannot compute them (a pruned block) and until the server
   * has fetched them: during initial sync and just after it starts. A mined
   * block's fee rates are whole sat/vB, rounded down, as the node gives them.
   */
  size: number | null
  weight: number | null
  totalFee: number | null
  subsidy: number | null
  /** min, 10th, 25th, 50th, 75th, 90th percentile, max. */
  feeRates: [number, number, number, number, number, number, number] | null
  /** When the server saw the block arrive; null for a block older than the server's start. */
  receivedAtMs: number | null
}

/** Parallel arrays, one sample a minute, oldest first, at most 1440. */
export interface History {
  t: number[]
  peers: number[]
  mempoolTx: number[]
  mempoolVbytes: number[]
  recvRate: number[]
  sendRate: number[]
}

export interface AddrsState {
  /** The unix time `/api/addrs.bin` was last rebuilt; 0 before the first is ready. */
  version: number
  count: number
}

export interface ChainCacheState {
  /** Blocks 0 to `height` are in the chunk files; -1 before any are. A reorg lowers it to the fork point, and chunks from there on must be fetched again. */
  height: number
  /** False while the one-time backfill is still running. */
  complete: boolean
}

export interface BlockEvent {
  block: BlockSummary
  /** Id of the peer that delivered the block first, where one can be named. */
  deliveredBy: number | null
  mempoolTxBefore: number
  mempoolTxAfter: number
}

/** SSE event name → payload. */
export interface StreamEvents {
  status: { status: Status; statusMessage: string | null }
  indexer: string | null
  node: NodeInfo
  chain: ChainInfo
  mempool: MempoolInfo
  network: NetworkInfo
  traffic: Traffic
  peers: Peer[]
  block: BlockEvent
  sample: {
    t: number
    peers: number
    mempoolTx: number
    mempoolVbytes: number
    recvRate: number
    sendRate: number
  }
  addrs: AddrsState
  chainCache: ChainCacheState
}

/** `GET /api/addr/<index>`: one record of `addrs.bin`, in full. */
export interface AddrDetail {
  address: string
  port: number
  network: Network
  services: string[]
  lastSeen: number
}

/** `GET /api/session`. */
export interface Session {
  authenticated: boolean
  /** False until a password has been set in StartOS: nobody can log in. */
  passwordSet: boolean
}

/** `GET /api/health`, which needs no login. */
export interface Health {
  status: Status
  statusMessage: string | null
}

export type SearchResult =
  | { kind: 'block'; height: number; hash: string; time: number; txCount: number }
  | { kind: 'peer'; id: number; addr: string; network: Network; subver: string }
  | { kind: 'address'; index: number; address: string; port: number; network: Network }
  /** A Bitcoin address, found through the Electrum server. */
  | { kind: 'bitcoinAddress'; address: string; balance: number; txCount: number }
  | {
      kind: 'tx'
      txid: string
      /** Null for a transaction still in the mempool. */
      height: number | null
      time: number | null
      confirmations: number
      vsize: number
      inputs: number
      outputs: number
      outputValue: number
      /** Known for a mempool transaction alone. */
      fee: number | null
    }

/** `GET /api/search?q=`. */
export interface SearchResponse {
  /** Best match first, at most 20. */
  results: SearchResult[]
  /** Why a query that looked valid found nothing, where the node's setup or state is the reason. */
  note: string | null
}

/** `GET /api/block/<height>`: everything the node knows about one block. */
export interface BlockDetail {
  height: number
  hash: string
  confirmations: number
  time: number
  medianTime: number
  /** Seconds since the block before it; null for the first block. */
  interval: number | null
  version: number
  versionHex: string
  merkleRoot: string
  nonce: number
  bits: string
  difficulty: number
  chainwork: string
  previousHash: string | null
  nextHash: string | null
  txCount: number
  /** These, `stats` and `coinbase` are null for a block the node no longer has (pruned). */
  size: number | null
  strippedSize: number | null
  weight: number | null
  stats: BlockStats | null
  coinbase: Coinbase | null
}

/** Over the block's transactions other than the coinbase. Its fee rates are whole sat/vB, rounded down. */
export interface BlockStats {
  inputs: number
  outputs: number
  totalOut: number
  totalFee: number
  subsidy: number
  avgFee: number
  medianFee: number
  minFee: number
  maxFee: number
  avgFeeRate: number
  minFeeRate: number
  maxFeeRate: number
  /** 10th, 25th, 50th, 75th and 90th percentile. */
  feeRatePercentiles: [number, number, number, number, number]
  avgTxSize: number
  medianTxSize: number
  minTxSize: number
  maxTxSize: number
  segwitTxs: number
  /** Change in the number of unspent outputs, and in their size in bytes. */
  utxoIncrease: number
  utxoSizeIncrease: number
}

export interface Coinbase {
  txid: string
  /** The readable text miners leave in the coinbase input, usually naming the pool. */
  tag: string
  outputs: TxOutput[]
}

export interface TxOutput {
  value: number
  /** Null for an output that pays no address, such as `OP_RETURN` data. */
  address: string | null
  /** The script type as Bitcoin names it: `witness_v1_taproot`, `nulldata`… */
  type: string
}

export interface TxInput {
  /** The output it spends; both null for a coinbase input. */
  txid: string | null
  vout: number | null
  /** Known where the node can see the spent output: a block with its undo data, or a mempool transaction spending a confirmed output. */
  value: number | null
  address: string | null
  sequence: number
}

/** `GET /api/tx/<txid>`. */
export interface TxDetail {
  txid: string
  wtxid: string
  version: number
  locktime: number
  size: number
  vsize: number
  weight: number
  /** Null while it is in the mempool. */
  height: number | null
  blockHash: string | null
  time: number | null
  confirmations: number
  /** Known where every input's value is. */
  fee: number | null
  feeRate: number | null
  /** At most 100 of each are listed; the counts are of them all. */
  inputCount: number
  outputCount: number
  inputs: TxInput[]
  outputs: TxOutput[]
  outputValue: number
  /** Signals that it may be replaced by a higher-fee version (BIP125). */
  replaceable: boolean
  /** Set while it is in the mempool. */
  mempool: {
    enteredAt: number
    ancestors: number
    descendants: number
  } | null
}

/** `GET /api/mempool`: the mempool in detail. Built only when asked for, and at most every 30 seconds. */
export interface MempoolDetail {
  atMs: number
  loaded: boolean
  txCount: number
  vbytes: number
  memoryUsage: number
  maxMemory: number
  totalFee: number
  minFeeRate: number
  relayFeeRate: number
  incrementalFeeRate: number
  /** Transactions this node has not yet seen any peer accept. */
  unbroadcast: number
  /** Whether the node replaces transactions that do not signal for it; null where the node does not say. */
  fullRbf: boolean | null
  /** `estimatesmartfee` for 1, 2, 3, 6, 12, 24, 144 and 1008 blocks. */
  estimates: { blocks: number; feeRate: number | null }[]
  /** What the node would mine next, from its block template, leaving out the coinbase; null while it cannot build one. */
  nextBlock: {
    txCount: number
    weight: number
    totalFee: number
    /** min, 10th, 25th, 50th, 75th, 90th percentile, max. */
    feeRates: [number, number, number, number, number, number, number]
    /** Highest fee rate first, at most 1000. */
    transactions: MempoolTx[]
  } | null
  /** A random sample of the whole mempool, which stands for it in proportion. */
  sample: {
    size: number
    /** Fee-rate bands, lowest first; `upTo` is a band's upper bound, null for the last. */
    bands: { upTo: number | null; txCount: number; vbytes: number }[]
    /** Newest first, at most 200. */
    transactions: MempoolTx[]
  }
}

export interface MempoolTx {
  txid: string
  vsize: number
  fee: number
  feeRate: number
  /** When it entered the mempool; null where the block template alone lists it. */
  enteredAt: number | null
}

/** `GET /api/era/<era>`: one halving era of the chain, counted from 0, from the chain cache. */
export interface EraDetail {
  era: number
  firstHeight: number
  /** The tip, for the era still running. */
  lastHeight: number
  /** True once the next era's first block has arrived. */
  complete: boolean
  /** New coins per block, and all those issued in the era so far. */
  subsidy: number
  issued: number
  firstTime: number
  lastTime: number
  /** Transactions in all its blocks, coinbases included. */
  txCount: number
  /** Blocks holding a coinbase alone. */
  emptyBlocks: number
  /** Seconds between blocks; 0 for an era of one block. */
  meanInterval: number
  medianInterval: number
  /** Blocks whose timestamp is earlier than the block before. */
  outOfOrder: number
  /** The longest waits for a block, longest first, at most 5; `interval` is the seconds since the block before. */
  slowest: { height: number; interval: number }[]
  /** The blocks with the most transactions, most first, at most 5. */
  busiest: { height: number; txCount: number }[]
  /** One entry per difficulty epoch that starts in the era, oldest first: about 104 for a whole era. The last one runs on into the next era and is counted whole, so these do not add up to the era's own figures. `changePct` is the retarget that opened it, null for the first epoch of the chain. */
  epochs: {
    firstHeight: number
    difficulty: number
    changePct: number | null
    blocks: number
    txCount: number
    meanInterval: number
  }[]
}

/** `GET /api/network/<network>`: what the node's address book holds for one network. */
export interface NetworkDetail {
  network: Network
  /** The `AddrsState.version` it was counted from. */
  version: number
  /** Addresses on this network in `addrs.bin`; the bands, ports and blocks below add up to it. */
  known: number
  /** Addresses the node has connected to (`tried`) and has only heard of (`fresh`), over its whole address table, which also holds addresses too stale for `addrs.bin`; null where the node does not say. */
  tried: number | null
  fresh: number | null
  /** By how long ago an address was last seen, most recent band first; `within` is a band's upper bound in seconds, null for the last. */
  lastSeen: { within: number | null; count: number }[]
  /** Most common first, at most 8; `otherPorts` counts the addresses on any other port. */
  ports: { port: number; count: number }[]
  otherPorts: number
  /** Each service flag and how many addresses advertise it, most common first. Bits Bitcoin has no name for come as `UNKNOWN[2^n]`. */
  services: { name: string; count: number }[]
  /** The busiest blocks of the address space, at most 16: by /8 for IPv4, by /32 for IPv6; empty for the other networks. */
  blocks: { prefix: string; count: number }[]
}

/** `GET /api/address/<address>`: a Bitcoin address, from the Electrum server. */
export interface AddressDetail {
  address: string
  /** The script type as Bitcoin names it: `witness_v0_keyhash`, `scripthash`… */
  type: string
  /** Confirmed, and the net of what is in the mempool. */
  balance: number
  unconfirmed: number
  txCount: number
  /** Newest first: mempool transactions, then by height. At most 500; `txCount` counts them all. */
  history: {
    txid: string
    /** Null while it is in the mempool. */
    height: number | null
    /** Also null, briefly, for a block the chain cache has not reached. */
    time: number | null
  }[]
  /** Heights of every block holding one of its transactions, ascending; the newest 5000 where there are more. */
  heights: number[]
}

/** `GET /api/peer/<id>`. */
export interface PeerDetail extends Peer {
  /** This node's end of the connection, and this node's address as the peer sees it. */
  addrBind: string | null
  addrLocal: string | null
  lastSend: number
  lastRecv: number
  /** The peer's clock minus this node's, in seconds. */
  timeOffset: number
  permissions: string[]
  addrRelayEnabled: boolean
  addrProcessed: number
  addrRateLimited: number
  /** Heights of the blocks being fetched from it now. */
  inflight: number[]
  /** The autonomous system its address belongs to, where the node has a map of them. */
  mappedAs: number | null
  /** Bytes by message type, largest first. */
  sentByMessage: [string, number][]
  recvByMessage: [string, number][]
}

/** `GET /api/epochs`: difficulty of each 2016-block epoch, index 0 first. */
export interface Epochs {
  difficulty: number[]
}

export const EPOCH_BLOCKS = 2016
export const HALVING_BLOCKS = 210_000
/** Blocks per chain chunk file: 25 epochs. */
export const CHUNK_BLOCKS = 50_400
export const ADDR_RECORD_BYTES = 24
export const ADDRS_HEADER_BYTES = 16
export const CHUNK_HEADER_BYTES = 16
