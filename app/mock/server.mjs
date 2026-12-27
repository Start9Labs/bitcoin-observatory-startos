#!/usr/bin/env node
// Speaks the wire contract (app/ARCHITECTURE.md § Wire contract) from synthetic data.
//
//   node app/mock/server.mjs [--port 8088] [--block-seconds 30] [--peers 48] [--ibd] [--auth] [--no-password] [--signalling]
//
// --ibd starts the node at 35% of the chain and syncs it forward.
// --auth requires a login; the password is `observatory`. --no-password also leaves none set.
// --signalling adds a soft fork that miners are signalling for.
// --no-indexer turns address lookup off.

import { createHash } from 'node:crypto'
import { createServer } from 'node:http'

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i === -1 ? fallback : Number(process.argv[i + 1])
}
const PORT = arg('port', 8088)
const BLOCK_SECONDS = arg('block-seconds', 30)
const PEER_COUNT = arg('peers', 48)
const IBD = process.argv.includes('--ibd')
const NO_PASSWORD = process.argv.includes('--no-password')
const AUTH = NO_PASSWORD || process.argv.includes('--auth')
const INDEXER = process.argv.includes('--no-indexer') ? null : 'ElectrumX mock 1.4'
const BITCOIN_ADDRESS = /^(bc1[02-9ac-hj-np-z]{11,71}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/
const PASSWORD = 'observatory'
const COOKIE = 'obs_session=mock'

const NETWORKS = ['ipv4', 'ipv6', 'onion', 'i2p', 'cjdns']
const EPOCH_BLOCKS = 2016
const HALVING_BLOCKS = 210_000
const CHUNK_BLOCKS = 50_400
const GENESIS_TIME = 1231006505
const TIP_AT_START = 981_858

let seed = 0x0b5e77a7
const rand = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const randInt = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1))
const pick = (xs) => xs[Math.floor(rand() * xs.length)]
const weighted = (pairs) => {
  let r = rand() * pairs.reduce((s, [, w]) => s + w, 0)
  for (const [v, w] of pairs) if ((r -= w) < 0) return v
  return pairs[0][0]
}
const hex = (n) =>
  Array.from({ length: n }, () => randInt(0, 255).toString(16).padStart(2, '0')).join('')
const base32 = (n) =>
  Array.from({ length: n }, () => pick([...'abcdefghijklmnopqrstuvwxyz234567'])).join('')
const nowS = () => Math.floor(Date.now() / 1000)

// ---- chain ----

const startS = nowS()
const blockTimes = []
const blockTxs = []
const txCountAt = (h) => {
  if (rand() < 0.004) return 1
  const base =
    h < 120_000 ? 1 + (h / 120_000) * 4
    : h < 300_000 ? 5 + ((h - 120_000) / 180_000) * 400
    : h < 480_000 ? 400 + ((h - 300_000) / 180_000) * 1600
    : 2000 + ((h - 480_000) / 500_000) * 1500
  return Math.max(1, Math.round(base * (0.35 + rand() * 1.3)))
}
for (let h = 0; h <= TIP_AT_START; h++) {
  blockTimes.push(
    Math.round(GENESIS_TIME + (startS - 300 - GENESIS_TIME) * (h / TIP_AT_START) + (h ? (rand() - 0.5) * 900 : 0)),
  )
  blockTxs.push(txCountAt(h))
}
const epochDifficulty = []
{
  let d = 1
  for (let e = 0; e <= Math.floor(TIP_AT_START / EPOCH_BLOCKS); e++) {
    epochDifficulty.push(d)
    d *= e < 16 ? 1 : 1.0685 * (0.93 + rand() * 0.14)
  }
}
const headers = () => blockTimes.length - 1
let validated = IBD ? Math.floor(TIP_AT_START * 0.35) : TIP_AT_START
const hashOf = (h) =>
  '00000000000000000000' + createHash('sha256').update(`block${h}`).digest('hex').slice(0, 44)

const blockSummary = (h, receivedAtMs = null) => {
  const txCount = blockTxs[h]
  const weight = Math.min(3_999_000, 1200 + txCount * randInt(480, 640))
  const era = Math.floor(h / HALVING_BLOCKS)
  const rates = [1, 1, 2, 3, 5, 9, 40].map((r) => Math.round(r * (0.8 + rand())))
  return {
    height: h,
    hash: hashOf(h),
    time: blockTimes[h],
    medianTime: blockTimes[Math.max(0, h - 5)],
    txCount,
    size: Math.round(weight / 2.35),
    weight,
    totalFee: txCount * randInt(60, 400),
    subsidy: Math.floor(5_000_000_000 / 2 ** era),
    feeRates: rates.sort((a, b) => a - b),
    receivedAtMs,
  }
}
const blocks = Array.from({ length: 24 }, (_, i) => blockSummary(validated - i))

// ---- addresses ----

const blocks8 = Array.from({ length: 70 }, () => [randInt(1, 223), 0.2 + rand() ** 3 * 6])
const blocks16 = Array.from({ length: 900 }, () => [(weighted(blocks8) << 8) | randInt(0, 255), 0.3 + rand() ** 4 * 8])
const ipv4 = () => {
  const p = weighted(blocks16)
  return `${p >> 8}.${p & 255}.${randInt(0, 255)}.${randInt(1, 254)}`
}
const prefixes6 = Array.from({ length: 160 }, () => `2${hex(1).slice(0, 1)}0${hex(1).slice(0, 1)}:${hex(2)}`)
const ipv6 = () =>
  `${pick(prefixes6)}:${hex(2)}:${hex(2)}:${hex(2)}:${hex(2)}:${hex(2)}:${hex(2)}`.replace(/\b0+(?=[0-9a-f])/g, '')
const addressOn = (network) =>
  network === 'ipv4' ? ipv4()
  : network === 'ipv6' ? ipv6()
  : network === 'onion' ? `${base32(56)}.onion`
  : network === 'i2p' ? `${base32(52)}.b32.i2p`
  : `fc${hex(1)}:${hex(2)}:${hex(2)}:${hex(2)}:${hex(2)}:${hex(2)}:${hex(2)}:${hex(2)}`

const SERVICE_SETS = [
  ['NETWORK', 'WITNESS', 'NETWORK_LIMITED', 'P2P_V2'],
  ['NETWORK', 'WITNESS', 'COMPACT_FILTERS', 'NETWORK_LIMITED', 'P2P_V2'],
  ['NETWORK', 'WITNESS', 'NETWORK_LIMITED'],
  ['WITNESS', 'NETWORK_LIMITED', 'P2P_V2'],
]
const addrs = []
for (const [network, count] of [['ipv4', 46_800], ['ipv6', 8_800], ['onion', 13_100], ['i2p', 600], ['cjdns', 40]])
  for (let i = 0; i < count; i++)
    addrs.push({
      address: addressOn(network),
      port: rand() < 0.93 ? 8333 : randInt(1024, 65535),
      network,
      services: pick(SERVICE_SETS),
      lastSeen: startS - Math.floor(rand() ** 2.2 * 30 * 86400),
    })
let addrsVersion = 1

const ipBytes = (a) => {
  const out = Buffer.alloc(16)
  if (a.network === 'ipv4') a.address.split('.').forEach((o, i) => (out[i] = Number(o)))
  else if (a.network === 'ipv6' || a.network === 'cjdns') {
    const [head, tail = ''] = a.address.split('::')
    const h = head.split(':').filter(Boolean)
    const t = tail.split(':').filter(Boolean)
    const groups = [...h, ...Array(8 - h.length - t.length).fill('0'), ...t]
    groups.forEach((g, i) => out.writeUInt16BE(parseInt(g, 16), i * 2))
  } else createHash('sha256').update(a.address).digest().copy(out, 0, 0, 16)
  return out
}
const addrsBin = () => {
  const buf = Buffer.alloc(16 + addrs.length * 24)
  buf.write('OBSA', 0, 'latin1')
  buf[4] = 1
  buf.writeUInt32LE(addrs.length, 8)
  buf.writeUInt32LE(addrsVersion, 12)
  addrs.forEach((a, i) => {
    const o = 16 + i * 24
    buf[o] = NETWORKS.indexOf(a.network)
    buf.writeUInt16LE(a.port, o + 2)
    buf.writeUInt32LE(a.lastSeen, o + 4)
    ipBytes(a).copy(buf, o + 8)
  })
  return buf
}

const eraDetail = (era) => {
  const firstHeight = era * HALVING_BLOCKS
  const lastHeight = Math.min(validated, firstHeight + HALVING_BLOCKS - 1)
  const interval = (h) => blockTimes[h] - blockTimes[h - 1]
  const heights = Array.from({ length: lastHeight - firstHeight + 1 }, (_, i) => firstHeight + i)
  const gaps = heights.filter(Boolean).map(interval).sort((a, b) => a - b)
  const top = (score, n = 5) => [...heights].sort((a, b) => score(b) - score(a)).slice(0, n)
  const epochs = []
  for (let e = Math.ceil(firstHeight / EPOCH_BLOCKS); e * EPOCH_BLOCKS <= lastHeight; e++) {
    const from = e * EPOCH_BLOCKS
    const to = Math.min(validated, from + EPOCH_BLOCKS - 1)
    let txCount = 0
    for (let h = from; h <= to; h++) txCount += blockTxs[h]
    epochs.push({
      firstHeight: from,
      difficulty: epochDifficulty[e],
      changePct: e ? (epochDifficulty[e] / epochDifficulty[e - 1] - 1) * 100 : null,
      blocks: to - from + 1,
      txCount,
      meanInterval: to > from ? (blockTimes[to] - blockTimes[from]) / (to - from) : 600,
    })
  }
  const subsidy = Math.floor(5_000_000_000 / 2 ** era)
  return {
    era,
    firstHeight,
    lastHeight,
    complete: lastHeight === firstHeight + HALVING_BLOCKS - 1 && validated > lastHeight,
    subsidy,
    issued: subsidy * heights.length,
    firstTime: blockTimes[firstHeight],
    lastTime: blockTimes[lastHeight],
    txCount: heights.reduce((n, h) => n + blockTxs[h], 0),
    emptyBlocks: heights.filter((h) => blockTxs[h] === 1).length,
    meanInterval: (blockTimes[lastHeight] - blockTimes[firstHeight]) / Math.max(1, heights.length - 1),
    medianInterval: gaps[gaps.length >> 1] ?? 600,
    outOfOrder: gaps.filter((g) => g < 0).length,
    slowest: top((h) => (h ? interval(h) : 0)).map((height) => ({ height, interval: interval(height) })),
    busiest: top((h) => blockTxs[h]).map((height) => ({ height, txCount: blockTxs[height] })),
    epochs,
  }
}

const networkDetail = (network) => {
  const own = addrs.filter((a) => a.network === network)
  const tally = (keys) => {
    const counts = new Map()
    for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1)
    return [...counts].sort((a, b) => b[1] - a[1])
  }
  const now = Date.now() / 1000
  const bands = [3600, 86400, 7 * 86400, 30 * 86400, null]
  const ports = tally(own.map((a) => a.port))
  const prefix = (a) =>
    network === 'ipv4' ? `${a.address.split('.')[0]}.0.0.0/8` : `${a.address.split(':').slice(0, 2).join(':')}::/32`
  const tried = Math.round(own.length * 0.28)
  return {
    network,
    version: addrsVersion,
    known: own.length,
    tried,
    fresh: own.length - tried,
    lastSeen: bands.map((within, i) => ({
      within,
      count: own.filter((a) => now - a.lastSeen >= (bands[i - 1] ?? 0) && (within === null || now - a.lastSeen < within)).length,
    })),
    ports: ports.slice(0, 8).map(([port, count]) => ({ port, count })),
    otherPorts: ports.slice(8).reduce((n, [, c]) => n + c, 0),
    services: tally(own.flatMap((a) => a.services)).map(([name, count]) => ({ name, count })),
    blocks: network === 'ipv4' || network === 'ipv6' ? tally(own.map(prefix)).slice(0, 16).map(([prefix, count]) => ({ prefix, count })) : [],
  }
}

const chunkBin = (n) => {
  const start = n * CHUNK_BLOCKS
  const count = Math.min(CHUNK_BLOCKS, validated + 1 - start)
  if (count <= 0) return null
  const buf = Buffer.alloc(16 + count * 6)
  buf.write('OBSC', 0, 'latin1')
  buf[4] = 1
  buf.writeUInt32LE(start, 8)
  buf.writeUInt32LE(count, 12)
  for (let i = 0; i < count; i++) {
    buf.writeUInt32LE(blockTimes[start + i], 16 + i * 4)
    buf.writeUInt16LE(Math.min(65535, blockTxs[start + i]), 16 + count * 4 + i * 2)
  }
  return { buf, immutable: count === CHUNK_BLOCKS && validated >= start + CHUNK_BLOCKS + 99 }
}

// ---- peers ----

const SUBVERS = ['/Satoshi:32.1.0/', '/Satoshi:31.3.0/', '/Satoshi:30.5.0/', '/Satoshi:29.5.0/', '/Satoshi:28.4.0/', '/Satoshi:32.1.0/Knots:20261101/', '/btcd:0.25.0/']
let nextPeerId = 1
const newPeer = (inbound) => {
  const network = weighted([['ipv4', 5], ['ipv6', 1.2], ['onion', 3], ['i2p', 0.6], ['cjdns', 0.1]])
  const known = addrs[randInt(0, addrs.length - 1)]
  const host = !inbound && known.network === network ? known.address : addressOn(network)
  const loopback = inbound && network === 'onion'
  const addr = loopback ? `127.0.0.1:${randInt(30000, 60000)}` : network.startsWith('ip') || network === 'cjdns' ? (host.includes(':') ? `[${host}]:8333` : `${host}:8333`) : `${host}:${network === 'i2p' ? 0 : 8333}`
  const ping = network === 'onion' || network === 'i2p' ? randInt(250, 1400) : randInt(12, 280)
  return {
    id: nextPeerId++,
    addr,
    network,
    inbound,
    connectionType: inbound ? 'inbound' : weighted([['outbound-full-relay', 8], ['block-relay-only', 2], ['manual', 0.3]]),
    transport: rand() < 0.75 ? 'v2' : 'v1',
    connectedAt: nowS() - Math.floor(rand() ** 2 * 14 * 86400),
    pingMs: ping,
    minPingMs: Math.round(ping * 0.8),
    version: 70016,
    subver: pick(SUBVERS),
    services: pick(SERVICE_SETS),
    relayTxes: true,
    syncedHeaders: validated,
    syncedBlocks: validated,
    bytesSent: randInt(1e5, 4e8),
    bytesRecv: randInt(1e5, 6e8),
    sendRate: 0,
    recvRate: 0,
    txSendRate: 0,
    txRecvRate: 0,
    lastTransaction: nowS() - randInt(0, 30),
    lastBlock: 0,
    minFeeFilter: 1,
    hbTo: false,
    hbFrom: rand() < 0.08,
    _base: 200 + rand() ** 3 * 9000,
  }
}
let peers = Array.from({ length: PEER_COUNT }, (_, i) => newPeer(i >= 10))
for (const p of peers) if (p.connectionType === 'block-relay-only') p.relayTxes = false
const wire = (p) => {
  const { _base, ...rest } = p
  return rest
}

// ---- state ----

let mempoolTx = 138_000
const mempool = () => ({
  loaded: true,
  txCount: mempoolTx,
  vbytes: Math.round(mempoolTx * 288),
  memoryUsage: Math.round(mempoolTx * 1810),
  maxMemory: 300_000_000,
  totalFee: Math.round(mempoolTx * 37),
  minFeeRate: 1.35,
  relayFeeRate: 1,
  estimates: { fast: 4.1, medium: 1.67, slow: 1.02 },
})
let totalRecv = 1_365_000_000
let totalSent = 912_000_000
let traffic = { totalRecv, totalSent, recvRate: 0, sendRate: 0 }

const chain = () => {
  const epoch = Math.floor(validated / EPOCH_BLOCKS)
  const into = validated % EPOCH_BLOCKS
  const era = Math.floor(validated / HALVING_BLOCKS)
  const epochStartTime = blockTimes[epoch * EPOCH_BLOCKS]
  const syncing = validated < headers()
  return {
    chain: 'main',
    blocks: validated,
    headers: headers(),
    bestBlockHash: hashOf(validated),
    time: blockTimes[validated],
    medianTime: blockTimes[Math.max(0, validated - 5)],
    difficulty: epochDifficulty[epoch],
    verificationProgress: syncing ? (validated / headers()) ** 1.7 : 1,
    initialBlockDownload: syncing,
    sizeOnDisk: Math.round(904e9 * (validated / TIP_AT_START) ** 1.6),
    pruned: false,
    pruneHeight: null,
    pruneTargetSize: null,
    networkHashps: 1.03e21,
    warnings: [],
    backgroundValidation: null,
    indexes: [
      { name: 'txindex', synced: !syncing, height: syncing ? Math.max(0, validated - 1200) : validated },
      { name: 'basic block filter index', synced: !syncing, height: validated },
    ],
    staleTips: [975_625, 974_400, 966_210, 951_877, 940_031]
      .filter((h) => h < validated)
      .map((h, i) => ({ height: h, hash: hashOf(`stale${h}`), branchLen: 1, status: i % 2 ? 'valid-headers' : 'valid-fork' })),
    deployments: [
      ['bip34', 227931], ['bip66', 363725], ['bip65', 388381], ['csv', 419328], ['segwit', 481824], ['taproot', 709632],
    ]
      .map(([name, height]) => ({ name, type: 'buried', active: validated >= height, height, bip9: null }))
      .concat(
        process.argv.includes('--signalling')
          ? [{
              name: 'testdummy',
              type: 'bip9',
              active: false,
              height: null,
              bip9: {
                status: 'started',
                startTime: startS - 40 * 86400,
                timeout: startS + 300 * 86400,
                signalling: { period: 2016, threshold: 1815, elapsed: validated % 2016, count: Math.floor((validated % 2016) * 0.83), possible: true },
              },
            }]
          : [],
      ),
    retarget: {
      epoch,
      blocksIntoEpoch: into,
      blocksRemaining: EPOCH_BLOCKS - into,
      epochStartTime,
      estimatedChangePct: into > 20 ? ((into * 600) / Math.max(1, blockTimes[validated] - epochStartTime) - 1) * 100 : null,
    },
    halving: {
      era,
      nextHeight: (era + 1) * HALVING_BLOCKS,
      blocksRemaining: (era + 1) * HALVING_BLOCKS - validated,
      subsidy: Math.floor(5_000_000_000 / 2 ** era),
    },
  }
}

const network = () => {
  const localAddresses = [
    { address: '203.0.113.77', port: 8333, score: 42, network: 'ipv4' },
    { address: `${'observatorymock'.padEnd(56, 'a')}.onion`, port: 8333, score: 4, network: 'onion' },
  ]
  return {
    networkActive: true,
    connections: peers.length,
    connectionsIn: peers.filter((p) => p.inbound).length,
    connectionsOut: peers.filter((p) => !p.inbound).length,
    localAddresses,
    reach: NETWORKS.map((n) => {
      const on = peers.filter((p) => p.network === n)
      const peersIn = on.filter((p) => p.inbound).length
      return {
        network: n,
        state: n === 'cjdns' && !on.length ? 'off' : peersIn || localAddresses.some((a) => a.network === n) ? 'inbound' : 'outbound',
        peersIn,
        peersOut: on.length - peersIn,
        known: addrs.filter((a) => a.network === n).length,
      }
    }),
  }
}

const node = {
  version: 320100,
  subversion: '/Satoshi:32.1.0/',
  protocolVersion: 70017,
  services: ['NETWORK', 'WITNESS', 'NETWORK_LIMITED', 'P2P_V2'],
  startedAt: startS - 4 * 86400 - 7000,
  memory: { used: 640, free: 261504, total: 262144, locked: 262144 },
}

const history = { t: [], peers: [], mempoolTx: [], mempoolVbytes: [], recvRate: [], sendRate: [] }
for (let i = 1440; i > 0; i--) {
  const wave = Math.sin(i / 90) * 0.5 + 0.5
  history.t.push(startS - i * 60)
  history.peers.push(Math.round(PEER_COUNT - 6 + wave * 8 + rand() * 2))
  history.mempoolTx.push(Math.round(90_000 + wave * 60_000 + rand() * 4000))
  history.mempoolVbytes.push(Math.round((90_000 + wave * 60_000) * 288))
  history.recvRate.push(Math.round(20_000 + wave * 60_000 + rand() * 15_000))
  history.sendRate.push(Math.round(15_000 + wave * 40_000 + rand() * 10_000))
}

const snapshot = () => ({
  atMs: Date.now(),
  status: 'ok',
  statusMessage: null,
  node,
  chain: chain(),
  mempool: mempool(),
  network: network(),
  traffic,
  peers: peers.map(wire),
  blocks,
  indexer: INDEXER,
  history,
  addrs: { version: addrsVersion, count: addrs.length },
  chainCache: { height: validated, complete: true },
})

// ---- stream ----

const clients = new Set()
const send = (event, data) => {
  const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  for (const res of clients) res.write(frame)
}

setInterval(() => {
  let recv = 0
  let sent = 0
  for (const p of peers) {
    const burst = rand() < 0.12 ? 4 + rand() * 20 : 1
    p.txRecvRate = p.relayTxes ? Math.round(p._base * burst * rand()) : 0
    p.txSendRate = p.relayTxes ? Math.round(p._base * 0.4 * rand()) : 0
    p.recvRate = Math.round(p.txRecvRate * 1.3 + 150 * rand())
    p.sendRate = Math.round(p.txSendRate * 1.3 + 150 * rand())
    p.bytesRecv += p.recvRate * 2
    p.bytesSent += p.sendRate * 2
    if (p.txRecvRate > 0 && rand() < 0.5) p.lastTransaction = nowS()
    p.pingMs = Math.max(5, Math.round(p.minPingMs * (1 + rand() * 0.5)))
    recv += p.recvRate
    sent += p.sendRate
  }
  if (rand() < 0.06 && peers.length > 12) peers.splice(randInt(10, peers.length - 1), 1)
  if (rand() < 0.07 && peers.length < PEER_COUNT + 6) peers.push(newPeer(true))
  totalRecv += recv * 2
  totalSent += sent * 2
  traffic = { totalRecv, totalSent, recvRate: recv, sendRate: sent }
  send('peers', peers.map(wire))
}, 2000)

setInterval(() => {
  mempoolTx += randInt(8, 60)
  send('mempool', mempool())
  send('traffic', traffic)
}, 5000)

setInterval(() => {
  send('chain', chain())
  send('network', network())
}, 30_000)

setInterval(() => {
  const sample = {
    t: nowS(),
    peers: peers.length,
    mempoolTx,
    mempoolVbytes: mempoolTx * 288,
    recvRate: traffic.recvRate,
    sendRate: traffic.sendRate,
  }
  for (const k of Object.keys(sample)) {
    history[k].push(sample[k])
    if (history[k].length > 1440) history[k].shift()
  }
  send('sample', sample)
}, 60_000)

const connectBlock = () => {
  const height = validated + 1
  if (height > headers()) {
    blockTimes.push(nowS())
    blockTxs.push(randInt(1800, 6400))
    if (height % EPOCH_BLOCKS === 0) epochDifficulty.push(epochDifficulty.at(-1) * 1.03)
  }
  validated = height
  const block = blockSummary(height, Date.now())
  blocks.unshift(block)
  blocks.length = Math.min(blocks.length, 24)
  for (const p of peers) p.syncedHeaders = p.syncedBlocks = height
  return block
}

if (IBD) {
  setInterval(() => {
    if (validated >= TIP_AT_START) return
    const target = Math.min(TIP_AT_START, validated + randInt(900, 2600))
    while (validated < target) connectBlock()
    send('chain', chain())
    send('chainCache', { height: validated, complete: true })
  }, 2000)
}

setInterval(() => {
  if (validated < TIP_AT_START) return
  const before = mempoolTx
  const block = connectBlock()
  mempoolTx = Math.max(2000, mempoolTx - block.txCount)
  const from = pick(peers.filter((p) => !p.inbound))
  from.lastBlock = nowS()
  send('block', { block, deliveredBy: from.id, mempoolTxBefore: before, mempoolTxAfter: mempoolTx })
  send('chain', chain())
  send('mempool', mempool())
  send('chainCache', { height: validated, complete: true })
}, BLOCK_SECONDS * 1000)

setInterval(() => {
  for (let i = 0; i < 400; i++) addrs[randInt(0, addrs.length - 1)].lastSeen = nowS()
  addrsVersion++
  send('addrs', { version: addrsVersion, count: addrs.length })
}, 600_000)

setInterval(() => {
  for (const res of clients) res.write(': keepalive\n\n')
}, 15_000)

// ---- http ----

const json = (res, body, status = 200) => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}
const binary = (res, buf, cache) => {
  res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': cache, 'content-length': buf.length })
  res.end(buf)
}

const body = (req) =>
  new Promise((resolve) => {
    let text = ''
    req.on('data', (chunk) => (text += chunk))
    req.on('end', () => resolve(text))
  })

const txResult = (txid, height) => ({
  kind: 'tx',
  txid,
  height,
  time: height === null ? null : blockTimes[height],
  confirmations: height === null ? 0 : validated - height + 1,
  vsize: 141,
  inputs: 1,
  outputs: 2,
  outputValue: 4_217_334,
  fee: height === null ? 312 : null,
})

const output = (i) => ({
  value: 20_000 + ((i * 7919) % 9_000_000),
  address: i % 7 === 6 ? null : `bc1q${base32(38)}`,
  type: i % 7 === 6 ? 'nulldata' : i % 2 ? 'witness_v1_taproot' : 'witness_v0_keyhash',
})

const blockDetail = (h) => {
  const b = blockSummary(h)
  return {
    height: h,
    hash: b.hash,
    confirmations: validated - h + 1,
    time: b.time,
    medianTime: b.medianTime,
    interval: h ? blockTimes[h] - blockTimes[h - 1] : null,
    version: 0x20000000,
    versionHex: '20000000',
    merkleRoot: hex(32),
    nonce: randInt(0, 2 ** 32 - 1),
    bits: '170238da',
    difficulty: epochDifficulty[Math.floor(h / EPOCH_BLOCKS)],
    chainwork: hex(32),
    previousHash: h ? hashOf(h - 1) : null,
    nextHash: h < validated ? hashOf(h + 1) : null,
    txCount: b.txCount,
    size: b.size,
    strippedSize: Math.round(b.size * 0.42),
    weight: b.weight,
    stats: {
      inputs: b.txCount * 2,
      outputs: b.txCount * 3,
      totalOut: b.txCount * 41_000_000,
      totalFee: b.totalFee,
      subsidy: b.subsidy,
      avgFee: Math.round(b.totalFee / b.txCount),
      medianFee: 210,
      minFee: 14,
      maxFee: 204_800,
      avgFeeRate: 3.4,
      minFeeRate: b.feeRates[0],
      maxFeeRate: b.feeRates[6],
      feeRatePercentiles: b.feeRates.slice(1, 6),
      avgTxSize: 265,
      medianTxSize: 206,
      minTxSize: 150,
      maxTxSize: 37_067,
      segwitTxs: Math.round(b.txCount * 0.97),
      utxoIncrease: 4731,
      utxoSizeIncrease: 256_507,
    },
    coinbase: { txid: hex(32), tag: pick(['/Foundry USA Pool #dropgold/', '/AntPool/', 'Mined by ViaBTC', '/Ocean.xyz/']), outputs: [output(1), output(6)] },
  }
}

const txDetail = (txid) => {
  const height = txid.startsWith('0') ? null : parseInt(txid.slice(0, 6), 16) % Math.floor(TIP_AT_START * 0.35)
  return {
    txid,
    wtxid: hex(32),
    version: 2,
    locktime: 0,
    size: 222,
    vsize: 141,
    weight: 561,
    height,
    blockHash: height === null ? null : hashOf(height),
    time: height === null ? null : blockTimes[height],
    confirmations: height === null ? 0 : validated - height + 1,
    fee: 312,
    feeRate: 2.21,
    inputCount: 1,
    outputCount: 2,
    inputs: [{ txid: hex(32), vout: 0, value: 4_217_646, address: `bc1q${base32(38)}`, sequence: 4294967293 }],
    outputs: [output(1), output(2)],
    outputValue: 4_217_334,
    replaceable: true,
    mempool: height === null ? { enteredAt: nowS() - 95, ancestors: 1, descendants: 1 } : null,
  }
}

const peerDetail = (p) => ({
  ...wire(p),
  addrBind: '10.0.3.40:58333',
  addrLocal: '203.0.113.77:8333',
  lastSend: nowS() - 1,
  lastRecv: nowS() - 1,
  timeOffset: 0,
  permissions: [],
  addrRelayEnabled: p.relayTxes,
  addrProcessed: 6186,
  addrRateLimited: 0,
  inflight: [],
  mappedAs: null,
  sentByMessage: [['inv', Math.round(p.bytesSent * 0.5)], ['tx', Math.round(p.bytesSent * 0.3)], ['getdata', Math.round(p.bytesSent * 0.2)]],
  recvByMessage: [['tx', Math.round(p.bytesRecv * 0.7)], ['inv', Math.round(p.bytesRecv * 0.3)]],
})

const addressDetail = (address) => {
  let h = 0
  for (const c of address) h = (h * 31 + c.charCodeAt(0)) >>> 0
  const count = address.endsWith('q') ? 0 : 2 + (h % 9)
  const heights = Array.from({ length: count }, (_, i) => 480_000 + ((h >> 3) % 400_000) + i * (1 + (h % 4000)))
    .filter((x) => x <= validated)
    .sort((a, b) => a - b)
  return {
    address,
    type: address.startsWith('bc1p') ? 'witness_v1_taproot' : address.startsWith('bc1') ? 'witness_v0_keyhash' : address.startsWith('3') ? 'scripthash' : 'pubkeyhash',
    balance: heights.length % 2 ? 1_250_000 + (h % 90_000_000) : 0,
    unconfirmed: 0,
    txCount: heights.length,
    history: heights.map((x) => ({ txid: createHash('sha256').update(`${address}${x}`).digest('hex'), height: x, time: blockTimes[x] })).reverse(),
    heights,
  }
}

const mempoolEntry = (i, top) => {
  const feeRate = top ? Math.max(1.2, 40 * Math.exp(-i / 180) + rand()) : 0.1 + rand() ** 3 * 6
  const vsize = 110 + Math.floor(rand() ** 2 * 900)
  return { txid: '0' + createHash('sha256').update(`mp${top}${i}${Math.floor(Date.now() / 30000)}`).digest('hex').slice(1), vsize, fee: Math.round(feeRate * vsize), feeRate: Math.round(feeRate * 100) / 100, enteredAt: top ? null : nowS() - Math.floor(rand() ** 2 * 7200) }
}
const mempoolDetail = () => {
  const m = mempool()
  const top = Array.from({ length: 1000 }, (_, i) => mempoolEntry(i, true)).sort((a, b) => b.feeRate - a.feeRate)
  const sample = Array.from({ length: 200 }, (_, i) => mempoolEntry(i, false)).sort((a, b) => b.enteredAt - a.enteredAt)
  const bounds = [0.11, 0.15, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, null]
  const shares = [0.18, 0.14, 0.12, 0.16, 0.13, 0.1, 0.08, 0.05, 0.03, 0.01, 0, 0]
  return {
    atMs: Date.now(),
    loaded: true,
    txCount: m.txCount,
    vbytes: m.vbytes,
    memoryUsage: m.memoryUsage,
    maxMemory: m.maxMemory,
    totalFee: m.totalFee,
    minFeeRate: m.minFeeRate,
    relayFeeRate: m.relayFeeRate,
    incrementalFeeRate: 1,
    unbroadcast: 0,
    fullRbf: true,
    estimates: [1, 2, 3, 6, 12, 24, 144, 1008].map((blocks) => ({ blocks, feeRate: Math.round((4.1 / Math.sqrt(blocks) + 0.9) * 100) / 100 })),
    nextBlock: {
      txCount: 3412,
      weight: 3_991_840,
      totalFee: 7_412_330,
      feeRates: [1.2, 1.6, 2.4, 4.8, 9.1, 18.5, 41.3],
      transactions: top,
    },
    sample: {
      size: 1000,
      bands: bounds.map((upTo, i) => ({ upTo, txCount: Math.round(1000 * shares[i]), vbytes: Math.round(288_000 * shares[i]) })),
      transactions: sample,
    },
  }
}

const searchFor = (q) => {
  if (BITCOIN_ADDRESS.test(q)) {
    if (!INDEXER)
      return { results: [], note: 'Address lookup is off. Turn it on with the Address Lookup action in StartOS.' }
    const a = addressDetail(q)
    return { results: [{ kind: 'bitcoinAddress', address: q, balance: a.balance, txCount: a.txCount }], note: null }
  }
  const blockResult = (h) => ({ kind: 'block', height: h, hash: hashOf(h), time: blockTimes[h], txCount: blockTxs[h] })
  if (/^\d{1,7}$/.test(q))
    return Number(q) <= validated
      ? { results: [blockResult(Number(q))], note: null }
      : { results: [], note: null }
  if (/^[0-9a-f]{64}$/i.test(q)) {
    const lower = q.toLowerCase()
    const known = blocks.find((b) => b.hash === lower)
    if (known) return { results: [blockResult(known.height)], note: null }
    if (lower.startsWith('ff'))
      return { results: [], note: 'This node keeps no transaction index, so only transactions in its mempool can be found.' }
    return { results: [txResult(lower, lower.startsWith('0') ? null : parseInt(lower.slice(0, 6), 16) % validated)], note: null }
  }
  if (q.length < 3) return { results: [], note: null }
  const needle = q.toLowerCase()
  const results = peers
    .filter((p) => p.addr.toLowerCase().includes(needle) || p.subver.toLowerCase().includes(needle))
    .map((p) => ({ kind: 'peer', id: p.id, addr: p.addr, network: p.network, subver: p.subver }))
  for (let i = 0; i < addrs.length && results.length < 20; i++)
    if (addrs[i].address.includes(needle))
      results.push({ kind: 'address', index: i, address: addrs[i].address, port: addrs[i].port, network: addrs[i].network })
  return { results: results.slice(0, 20), note: null }
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x')
  const path = url.pathname
  let m
  const authenticated = !AUTH || (req.headers.cookie ?? '').includes(COOKIE)
  if (path === '/api/session') return json(res, { authenticated, passwordSet: !NO_PASSWORD })
  if (path === '/api/health') return json(res, { status: 'ok', statusMessage: null })
  if (path === '/api/login' && req.method === 'POST') {
    const ok = !NO_PASSWORD && JSON.parse((await body(req)) || '{}').password === PASSWORD
    res.writeHead(ok ? 204 : 401, ok ? { 'set-cookie': `${COOKIE}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000` } : {})
    return res.end()
  }
  if (path === '/api/logout' && req.method === 'POST') {
    res.writeHead(204, { 'set-cookie': 'obs_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' })
    return res.end()
  }
  if (path.startsWith('/api/') && !authenticated) return json(res, { error: 'unauthorized' }, 401)
  if (path === '/api/search') return json(res, searchFor((url.searchParams.get('q') ?? '').trim()))
  if (path === '/api/mempool') return json(res, mempoolDetail())
  if ((m = path.match(/^\/api\/era\/(\d+)$/)))
    return Number(m[1]) * HALVING_BLOCKS <= validated ? json(res, eraDetail(Number(m[1]))) : json(res, { error: 'not found' }, 404)
  if ((m = path.match(/^\/api\/network\/([a-z0-9]+)$/)))
    return NETWORKS.includes(m[1]) ? json(res, networkDetail(m[1])) : json(res, { error: 'not found' }, 404)
  if ((m = path.match(/^\/api\/block\/(\d+)$/)))
    return Number(m[1]) <= validated ? json(res, blockDetail(Number(m[1]))) : json(res, { error: 'not found' }, 404)
  if ((m = path.match(/^\/api\/tx\/([0-9a-f]{64})$/)))
    return m[1].startsWith('ff') ? json(res, { error: 'not found' }, 404) : json(res, txDetail(m[1]))
  if ((m = path.match(/^\/api\/address\/([0-9A-Za-z]+)$/))) {
    if (!BITCOIN_ADDRESS.test(m[1])) return json(res, { error: 'not found' }, 404)
    return INDEXER ? json(res, addressDetail(m[1])) : json(res, { error: 'Address lookup is off.' }, 503)
  }
  if ((m = path.match(/^\/api\/peer\/(\d+)$/))) {
    const p = peers.find((p) => p.id === Number(m[1]))
    return p ? json(res, peerDetail(p)) : json(res, { error: 'not found' }, 404)
  }
  if (path === '/api/snapshot') return json(res, snapshot())
  if (path === '/api/stream') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
    res.write(': open\n\n')
    clients.add(res)
    req.on('close', () => clients.delete(res))
    return
  }
  if (path === '/api/addrs.bin') return binary(res, addrsBin(), 'no-cache')
  if ((m = path.match(/^\/api\/addr\/(\d+)$/))) {
    const a = addrs[Number(m[1])]
    return a ? json(res, a) : json(res, { error: 'not found' }, 404)
  }
  if ((m = path.match(/^\/api\/chain\/(\d+)\.bin$/))) {
    const chunk = chunkBin(Number(m[1]))
    return chunk
      ? binary(res, chunk.buf, chunk.immutable ? 'public, max-age=31536000, immutable' : 'no-cache')
      : json(res, { error: 'not found' }, 404)
  }
  if (path === '/api/epochs') return json(res, { difficulty: epochDifficulty })
  json(res, { error: 'not found' }, 404)
}).listen(PORT, '127.0.0.1', () => console.log(`mock observatory on http://127.0.0.1:${PORT}`))
