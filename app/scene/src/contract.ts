import type * as THREE from 'three'
import type { BlockEvent, Network } from './api'
import type { Feed } from './feed'

/**
 * World space. The node is at the origin and +Y is up. The sky lies in the XZ
 * plane around it; the chain hangs beneath it along -Y, its tip at the node.
 */

/** The IPv4 disc: the Hilbert map of the address space, between these radii. */
export const SKY_INNER_RADIUS = 18
export const SKY_OUTER_RADIUS = 100
/** IPv6, Tor, I2P and CJDNS addresses, between these radii. */
export const NEBULA_INNER_RADIUS = 112
export const NEBULA_OUTER_RADIUS = 160
/** The mempool halo around the node. */
export const HALO_RADIUS = 5
/** The chain spiral: one turn per difficulty epoch, each turn `CHAIN_PITCH` below the last. A turn's radius follows its epoch's difficulty, up to 15; this is the nominal one. */
export const CHAIN_RADIUS = 9
export const CHAIN_PITCH = 0.45

/** Seconds after a block arrives at which each part of its event starts and ends. */
export const BLOCK_EVENT = {
  /** The delivering peer flares. */
  flare: [0, 0.6],
  /** A shockwave crosses the sky outward from the node. */
  shockwave: [0.2, 3],
  /** The halo collapses into the node. */
  collapse: [0.3, 1.6],
  /** The new block rises from the node onto the tip of the chain. */
  attach: [1.4, 3.2],
} as const

/**
 * A thing in the picture. A sector is a region that is focused as a whole: a
 * network of the sky or a halving era of the chain. The other kinds are
 * things; a peer or address belongs to its network's sector, a block or stale
 * block to its era's, and the node and the mempool stand alone.
 */
export type Pick =
  | { kind: 'peer'; id: number }
  | { kind: 'address'; index: number }
  | { kind: 'block'; height: number }
  /** Several blocks at once, such as those holding a Bitcoin address's transactions; the camera goes to the newest. */
  | { kind: 'blocks'; heights: number[] }
  /** A block that lost the race for its height: the tip of a branch in `ChainInfo.staleTips`, drawn as a spur off the chain. */
  | { kind: 'stale'; hash: string }
  /** The node itself. */
  | { kind: 'node' }
  /** The mempool: the cloud around the node. */
  | { kind: 'mempool' }
  /** A sector of the sky: every address and peer on one network. */
  | { kind: 'network'; network: Network }
  /** A sector of the chain: a halving era, counted from 0, every block from `era × HALVING_BLOCKS` up to the next halving. */
  | { kind: 'era'; era: number }

export interface FrameContext {
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  renderer: THREE.WebGLRenderer
  feed: Feed
  /** Seconds since the scene started, and since the last frame. */
  time: number
  dt: number
  /** Device pixels per CSS pixel in use, and the canvas size in CSS pixels. */
  pixelRatio: number
  width: number
  height: number
  /** Draw a still frame: no motion that the data does not cause. */
  reducedMotion: boolean
}

export interface Layer {
  init(ctx: FrameContext): void | Promise<void>
  update(ctx: FrameContext): void
  onBlock?(event: BlockEvent, ctx: FrameContext): void
  /** What lies under the ray, with its distance from the camera. */
  pick?(raycaster: THREE.Raycaster, ctx: FrameContext): { pick: Pick; distance: number } | null
  /** Where a thing of this layer's stands, or null when it is another layer's or not there. */
  locate?(pick: Pick, ctx: FrameContext): THREE.Vector3 | null
  /** For a thing that is a region, the sphere that holds it; the camera frames that sphere instead of closing in on `locate`'s point. */
  extent?(pick: Pick, ctx: FrameContext): { center: THREE.Vector3; radius: number } | null
  /** The sector of this layer's that the ray passes through, with its distance from the camera. */
  sector?(raycaster: THREE.Raycaster, ctx: FrameContext): { pick: Pick; distance: number } | null
  /** The sector a thing of this layer's belongs to; null for a sector, for a thing that stands alone, and for another layer's. */
  sectorOf?(pick: Pick, ctx: FrameContext): Pick | null
  /** The thing under the pointer, or null for none: it lights a little and shows its label in the scene, and nothing else recedes. */
  hover?(pick: Pick | null, ctx: FrameContext): void
  /** The thing in focus, or null for none: it stands out, and while anything is in focus the rest recedes. */
  highlight?(pick: Pick | null, ctx: FrameContext): void
  dispose(): void
}

/** One colour per network, in `NETWORKS` order, shared by the scene and the dashboard. */
export const NETWORK_COLORS = ['#ffb454', '#5ad1ff', '#b28cff', '#5dffb0', '#ff6b9a'] as const
/** One colour per halving era of the chain, oldest first, shared by the scene and the dashboard; every era past the last takes the last. */
export const ERA_COLORS = ['#d81a44', '#ff3d14', '#ff7d0c', '#ffab3d', '#ffe4c8', '#d6e6ff'] as const
/** The node, the chain and anything else that stands for Bitcoin itself. */
export const BITCOIN_COLOR = '#f7931a'
