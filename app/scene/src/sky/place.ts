import { NETWORKS, type Network, type Peer } from '../api'
import {
  NEBULA_INNER_RADIUS,
  NEBULA_OUTER_RADIUS,
  SKY_INNER_RADIUS,
  SKY_OUTER_RADIUS,
} from '../contract'
import type { AddrsData } from '../feed'

export type Place = (network: number, addr: Uint8Array, offset: number, out: Float32Array, o: number) => void

const IPV4 = NETWORKS.indexOf('ipv4')
const IPV6 = NETWORKS.indexOf('ipv6')
/** Around the circle from -Z, so the two large nebulae face each other. */
const ARC_ORDER: Network[] = ['onion', 'i2p', 'ipv6', 'cjdns']
export const ARC_GAP = 0.16
export const NEBULA_MID = (NEBULA_INNER_RADIUS + NEBULA_OUTER_RADIUS) / 2
const NEBULA_HALF = (NEBULA_OUTER_RADIUS - NEBULA_INNER_RADIUS) / 2

/** Prefix lengths in bits: addresses sharing a prefix share the cluster it names. */
const HASH_LEVELS = [
  { bits: 5, spread: 0 },
  { bits: 9, spread: 11 },
  { bits: 13, spread: 5 },
  { bits: 128, spread: 3.2 },
]

/** A uniform number in [0, 1) from the first `bits` bits of an address. */
function hash(addr: Uint8Array, offset: number, bits: number, salt: number) {
  let h = 0x811c9dc5 ^ Math.imul(salt + 1, 0x9e3779b1)
  const whole = bits >> 3
  for (let i = 0; i < whole; i++) h = Math.imul(h ^ addr[offset + i], 0x01000193)
  if (bits & 7) h = Math.imul(h ^ (addr[offset + whole] >> (8 - (bits & 7))), 0x01000193)
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

function gauss(addr: Uint8Array, offset: number, bits: number, salt: number) {
  return (
    Math.sqrt(-2 * Math.log(1 - hash(addr, offset, bits, salt))) *
    Math.cos(2 * Math.PI * hash(addr, offset, bits, salt + 100))
  )
}

const u32 = (b: Uint8Array, o: number) =>
  ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0

/** The part of the nebula band that belongs to a network: an angle, in radians, and how far it reaches either side of the band's middle. */
export interface Arc {
  middle: number
  width: number
  half: number
}

/** Maps addresses to world space, given what else the node knows. `arcs` is by network; IPv4 has none. */
export function createPlace(addrs: AddrsData | null): { place: Place; arcs: Arc[] } {
  const known = [0, 0, 0, 0, 0]
  const per16 = new Uint32Array(65536)
  const per32 = new Map<number, number>()
  for (let i = 0; i < (addrs?.count ?? 0); i++) {
    const net = addrs!.network[i]
    known[net]++
    const prefix = u32(addrs!.addr, i * 16)
    if (net === IPV4) per16[prefix >>> 16]++
    else if (net === IPV6) per32.set(prefix, (per32.get(prefix) ?? 0) + 1)
  }

  // Rounded to half powers of two so a refresh of the address list does not shift every star.
  const extent = ARC_ORDER.map((n) =>
    Math.sqrt(2 ** (Math.round(Math.log2(Math.max(16, known[NETWORKS.indexOf(n)])) * 2) / 2)),
  )
  const radians = (2 * Math.PI - ARC_ORDER.length * ARC_GAP) / extent.reduce((a, b) => a + b)
  const arcs: Arc[] = []
  let edge = -Math.PI / 2 - (extent[0] * radians) / 2
  ARC_ORDER.forEach((n, i) => {
    const width = extent[i] * radians
    arcs[NETWORKS.indexOf(n)] = {
      middle: edge + width / 2,
      width,
      half: Math.min(NEBULA_HALF, 6 + (width * NEBULA_MID) / 2),
    }
    edge += width + ARC_GAP
  })

  const place: Place = (network, addr, offset, out, o) => {
    if (network === IPV4) {
      let x = 0
      let y = 0
      const ip = u32(addr, offset)
      for (let s = 1, t = ip; s < 65536; s *= 2, t >>>= 2) {
        const rx = 1 & (t >>> 1)
        const ry = 1 & (t ^ rx)
        if (!ry) {
          if (rx) {
            x = s - 1 - x
            y = s - 1 - y
          }
          const swap = x
          x = y
          y = swap
        }
        x += s * rx
        y += s * ry
      }
      // Shirley and Chiu's concentric map takes the square to a disc; its centre is then opened into the inner radius. Both keep area.
      const a = (2 * (x + 0.5)) / 65536 - 1
      const b = (2 * (y + 0.5)) / 65536 - 1
      const wide = Math.abs(a) > Math.abs(b)
      const signed = wide ? a : b
      const angle = wide ? ((Math.PI / 4) * b) / a : Math.PI / 2 - ((Math.PI / 4) * a) / b
      const r =
        Math.sign(signed) *
        Math.sqrt(SKY_INNER_RADIUS ** 2 + signed ** 2 * (SKY_OUTER_RADIUS ** 2 - SKY_INNER_RADIUS ** 2))
      out[o] = r * Math.cos(angle)
      out[o + 1] = gauss(addr, offset, 32, 0) * 0.06 * Math.log2(2 + per16[ip >>> 16])
      out[o + 2] = r * Math.sin(angle)
      return
    }
    const { middle, width } = arcs[network]
    const levels =
      network === IPV6
        ? [
            { bits: 32, spread: 0 },
            { bits: 48, spread: 0.55 * Math.cbrt(per32.get(u32(addr, offset)) ?? 1) },
            { bits: 128, spread: 0.35 * Math.cbrt(per32.get(u32(addr, offset)) ?? 1) },
          ]
        : HASH_LEVELS
    // A small nebula shrinks in every direction, not only along its arc.
    const scale = Math.min(1, (width * NEBULA_MID) / (NEBULA_HALF * 2))
    const root = levels[0].bits
    let along = (hash(addr, offset, root, 1) - 0.5) * width * NEBULA_MID * 0.86
    let across = (hash(addr, offset, root, 2) - 0.5) * 1.7 * NEBULA_HALF * scale
    let up = gauss(addr, offset, root, 3) * 3.5 * scale
    for (const { bits, spread } of levels) {
      if (!spread) continue
      along += gauss(addr, offset, bits, 4) * spread * scale
      across += gauss(addr, offset, bits, 5) * spread * scale
      up += gauss(addr, offset, bits, 6) * spread * scale * 0.6
    }
    const angle = middle + along / NEBULA_MID
    const r = NEBULA_MID + NEBULA_HALF * Math.tanh(across / NEBULA_HALF)
    out[o] = r * Math.cos(angle)
    out[o + 1] = up
    out[o + 2] = r * Math.sin(angle)
  }
  return { place, arcs }
}

const K = new Uint32Array(64)
const H0 = new Uint32Array(8)
for (let n = 2, i = 0; i < 64; n++) {
  let prime = true
  for (let d = 2; d * d <= n; d++) if (n % d === 0) prime = false
  if (!prime) continue
  if (i < 8) H0[i] = (Math.sqrt(n) % 1) * 2 ** 32
  K[i++] = (Math.cbrt(n) % 1) * 2 ** 32
}

/** Here because `crypto.subtle` is missing on a plain-HTTP origin. */
export function sha256(text: string): Uint8Array {
  const input = new TextEncoder().encode(text)
  const data = new Uint8Array(((input.length + 72) >> 6) << 6)
  data.set(input)
  data[input.length] = 0x80
  const view = new DataView(data.buffer)
  view.setUint32(data.length - 4, input.length * 8)
  const h = H0.slice()
  const w = new Uint32Array(64)
  const rot = (x: number, n: number) => (x >>> n) | (x << (32 - n))
  for (let block = 0; block < data.length; block += 64) {
    for (let i = 0; i < 64; i++)
      w[i] =
        i < 16
          ? view.getUint32(block + i * 4)
          : (rot(w[i - 2], 17) ^ rot(w[i - 2], 19) ^ (w[i - 2] >>> 10)) +
            w[i - 7] +
            (rot(w[i - 15], 7) ^ rot(w[i - 15], 18) ^ (w[i - 15] >>> 3)) +
            w[i - 16]
    let [a, b, c, d, e, f, g, last] = h
    for (let i = 0; i < 64; i++) {
      const t1 =
        last + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]
      const t2 = (rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))
      last = g
      g = f
      f = e
      e = (d + t1) | 0
      d = c
      c = b
      b = a
      a = (t1 + t2) | 0
    }
    ;[a, b, c, d, e, f, g, last].forEach((v, i) => (h[i] += v))
  }
  const out = new Uint8Array(32)
  h.forEach((v, i) => new DataView(out.buffer).setUint32(i * 4, v))
  return out
}

/** The peer's address as `addrs.bin` packs it, or null where it names no place on the public network. */
export function peerAddr(peer: Peer): Uint8Array | null {
  const host = peer.addr.replace(/:\d+$/, '').replace(/^\[|\]$/g, '')
  if (/\.(onion|i2p)$/.test(host)) return sha256(host).subarray(0, 16)
  const out = new Uint8Array(16)
  if (/^\d+(\.\d+){3}$/.test(host)) {
    host.split('.').forEach((part, i) => (out[i] = Number(part)))
    const [a, b] = out
    const local =
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >> 6 === 1) || (a === 169 && b === 254) ||
      (a === 172 && b >> 4 === 1) || (a === 192 && b === 168)
    return local || peer.network !== 'ipv4' ? null : out
  }
  if (!/^[0-9a-f:]+$/i.test(host)) return null
  const [head, tail] = host.split('::').map((side) => side.split(':').filter(Boolean))
  const put = (groups: string[], at: number) =>
    groups.forEach((group, i) => {
      out[at + i * 2] = parseInt(group, 16) >> 8
      out[at + i * 2 + 1] = parseInt(group, 16) & 255
    })
  put(head, 0)
  if (tail) put(tail, 16 - tail.length * 2)
  const wanted = peer.network === 'cjdns' ? out[0] === 0xfc : peer.network === 'ipv6' && out[0] >> 5 === 1
  return wanted ? out : null
}

/** Where a peer stands: on its own star, or placed by its id when its address is not a public one. */
export function placePeer(peer: Peer, place: Place, out: Float32Array) {
  const addr = peerAddr(peer)
  const network = NETWORKS.indexOf(peer.network)
  if (addr) return place(network, addr, 0, out, 0)
  const id = sha256(`peer ${peer.id}`)
  if (network !== IPV4) return place(network, id, 0, out, 0)
  const angle = hash(id, 0, 128, 0) * 2 * Math.PI
  out[0] = (SKY_INNER_RADIUS - 3) * Math.cos(angle)
  out[1] = 0
  out[2] = (SKY_INNER_RADIUS - 3) * Math.sin(angle)
}
