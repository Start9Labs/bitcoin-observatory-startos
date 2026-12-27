import * as THREE from 'three'
import {
  BLOCK_EVENT,
  NEBULA_OUTER_RADIUS,
  SKY_INNER_RADIUS,
  SKY_OUTER_RADIUS,
  type FrameContext,
  type Layer,
  type Pick,
} from '../contract'
import { NETWORKS, type Network, type Peer } from '../api'
import type { AddrsData } from '../feed'
import { createUniforms } from './glsl'
import { createTag, wrap } from './label'
import { createNames } from './names'
import { CLOUD_RADIUS, createNode } from './node'
import { createPeers } from './peers'
import { ARC_GAP, NEBULA_MID, createPlace, type Arc } from './place'
import { createStars } from './stars'

const PEER_PICK_PIXELS = 16
const STAR_PICK_PIXELS = 8
const NODE_PICK_PIXELS = 12
/** The most of the cloud's radius another target may cover, so the rest of the cloud can be clicked. */
const CLOUD_SHARE = 1 / 3
/** Brightness of the sky around, and away from, the thing in focus. */
const RECEDED = 0.23
/** Seconds after the block between which the halo regrows, and the wave's afterglow fades. */
const REGROW = [BLOCK_EVENT.collapse[1], BLOCK_EVENT.collapse[1] + 3.5] as const
const AFTERGLOW = [2.2, 5] as const

const progress = ([from, to]: readonly [number, number], t: number) =>
  Math.min(1, Math.max(0, (t - from) / (to - from)))

/** The network the node knows: every address, every peer, and the mempool around the node. */
export function createSkyLayer(): Layer {
  const shared = createUniforms()
  const stars = createStars(shared)
  const peers = createPeers(shared)
  const node = createNode(shared)
  const names = createNames(shared)
  const tag = createTag(shared)
  const off: (() => void)[] = []
  let disposed = false
  let blockAt = -Infinity
  let motes = 0
  let arcs: Arc[] = []
  /** The address list on screen. */
  let loaded: AddrsData | null = null
  /** What is asked to be in focus, and what the shaders are showing, which follows once the last thing has faded. */
  let wanted: Pick | null = null
  let shown: Pick | null = null
  /** The same two for the thing under the pointer. */
  let pointed: Pick | null = null
  let lifted: Pick | null = null
  const point = new THREE.Vector3()
  const cursor = new THREE.Vector3()
  const toClip = new THREE.Matrix4()
  const cloud = new THREE.Sphere()

  const loadStars = async (ctx: FrameContext) => {
    const addrs = await ctx.feed.addrs()
    if (disposed || addrs.version === loaded?.version) return
    // An index names another address in another list, unless the record there is the same one.
    if (wanted?.kind === 'address' && loaded) {
      const i = wanted.index
      const same =
        addrs.network[i] === loaded.network[i] &&
        addrs.port[i] === loaded.port[i] &&
        loaded.addr.subarray(i * 16, i * 16 + 16).every((b, k) => b === addrs.addr[i * 16 + k])
      if (!same) wanted = null
    }
    loaded = addrs
    const placed = createPlace(addrs)
    const { place } = placed
    arcs = placed.arcs
    stars.load(addrs, place)
    stars.aim(arcs, shared.uFocusNetwork.value, shared.uHoverNetwork.value)
    if (lifted?.kind === 'network') nameNetwork(lifted.network)
    peers.setPlace(place)
    if (ctx.reducedMotion && ctx.feed.state) peers.setPeers(ctx.feed.state.peers, ctx.time, true)
  }

  const nameNetwork = (network: Network) => {
    const index = NETWORKS.indexOf(network)
    names.write(network, index, stars.counts[index] ?? 0)
  }

  const showTag = (ctx: FrameContext, lens: number) => {
    const ink = shared.uHover.value
    if (lifted?.kind === 'mempool' || lifted?.kind === 'node') {
      const count = ctx.feed.state?.mempool?.txCount
      const text =
        lifted.kind === 'node'
          ? 'This node'
          : `Mempool${count === undefined ? '' : ` · ${count.toLocaleString()} ${count === 1 ? 'transaction' : 'transactions'}`}`
      return tag.show(ctx, text, point.set(0, 0, 0), (CLOUD_RADIUS * lens) / ctx.camera.position.length(), ink)
    }
    const link = lifted?.kind === 'peer' ? peers.links.get(lifted.id) : undefined
    if (!link) return tag.hide()
    const { addr } = link.peer
    // An onion or I2P name runs to 60 letters: its two ends tell it apart.
    tag.show(ctx, addr.length > 47 ? `${addr.slice(0, 10)}…${addr.slice(-20)}` : addr, point.fromArray(link.at), 20, ink)
  }

  return {
    init(ctx) {
      ctx.scene.add(...stars.objects, ...peers.objects, ...node.objects, ...names.meshes, tag.mesh)
      let version = 0
      let peerList: unknown = null
      off.push(
        ctx.feed.onState((state) => {
          if (state.peers !== peerList) {
            peerList = state.peers
            peers.setPeers(state.peers, ctx.time, ctx.reducedMotion)
          }
          if (state.mempool) motes = node.motesFor(state.mempool.txCount)
          if (state.addrs.version !== version) {
            version = state.addrs.version
            loadStars(ctx).catch(() => (version = 0))
          }
        }),
      )
    },

    onBlock(event, ctx) {
      motes = node.motesFor(event.mempoolTxAfter)
      if (ctx.reducedMotion) return
      blockAt = ctx.time
      if (event.deliveredBy !== null) peers.flare(event.deliveredBy, ctx.time)
    },

    update(ctx) {
      const still = ctx.reducedMotion
      const dt = still ? 0 : ctx.dt
      shared.uTime.value = still ? 0 : ctx.time % 4096
      shared.uDpr.value = ctx.pixelRatio
      shared.uPixels.value =
        (ctx.height * ctx.pixelRatio) / (2 * Math.tan((ctx.camera.fov * Math.PI) / 360))

      peers.update(ctx.time, dt, still)

      if (wanted?.kind === 'peer' && peers.links.get(wanted.id)?.goneAt !== null) wanted = null
      const { uRest, uFocus, uFocusPeer, uFocusStar, uFocusNode, uFocusMempool, uFocusNetwork } = shared
      const toward = still ? 1 : 1 - Math.exp(-dt * 5)
      uRest.value += ((wanted ? RECEDED : 1) - uRest.value) * toward
      if (shown === wanted) uFocus.value += ((wanted ? 1 : 0) - uFocus.value) * toward
      else {
        uFocus.value *= still ? 0 : Math.exp(-dt * 12)
        if (uFocus.value < 0.02) {
          uFocus.value = still && wanted ? 1 : 0
          shown = wanted
          uFocusPeer.value = shown?.kind === 'peer' ? shown.id : -1
          uFocusStar.value = shown?.kind === 'address' ? shown.index : -1
          uFocusNode.value = shown?.kind === 'node' ? 1 : -1
          uFocusMempool.value = shown?.kind === 'mempool' ? 1 : -1
          uFocusNetwork.value = shown?.kind === 'network' ? NETWORKS.indexOf(shown.network) : -1
          stars.aim(arcs, uFocusNetwork.value, shared.uHoverNetwork.value)
        }
      }

      const { uHover, uHoverNetwork } = shared
      if (lifted === pointed) uHover.value += ((pointed ? 1 : 0) - uHover.value) * (still ? 1 : 1 - Math.exp(-dt * 12))
      else {
        uHover.value *= still ? 0 : Math.exp(-dt * 24)
        if (uHover.value < 0.05) {
          uHover.value = still && pointed ? 1 : 0
          lifted = pointed
          shared.uHoverPeer.value = lifted?.kind === 'peer' ? lifted.id : -1
          shared.uHoverStar.value = lifted?.kind === 'address' ? lifted.index : -1
          shared.uHoverNode.value = lifted?.kind === 'node' ? 1 : -1
          shared.uHoverMempool.value = lifted?.kind === 'mempool' ? 1 : -1
          uHoverNetwork.value = lifted?.kind === 'network' ? NETWORKS.indexOf(lifted.network) : -1
          if (lifted?.kind === 'network') nameNetwork(lifted.network)
          stars.aim(arcs, uFocusNetwork.value, uHoverNetwork.value)
        }
      }
      const lens = shared.uPixels.value / ctx.pixelRatio
      const unplaced = names.update(ctx.camera, lens, uHoverNetwork.value, arcs[uHoverNetwork.value], uHover.value)
      const region = stars.regions[uHoverNetwork.value]
      if (unplaced && region) tag.show(ctx, unplaced, region.center, 0, uHover.value)
      else showTag(ctx, lens)

      const t = ctx.time - blockAt
      const sweep = progress(BLOCK_EVENT.shockwave, t)
      shared.uShock.value = sweep > 0 ? (1 - (1 - sweep) ** 1.5) * (NEBULA_OUTER_RADIUS + 20) : -1000
      shared.uShockPower.value = 1 - progress(AFTERGLOW, t)

      const u = node.uniforms
      const fall = progress(BLOCK_EVENT.collapse, t)
      const regrow = progress(REGROW, t)
      u.uCollapse.value = regrow > 0 ? 0 : fall ** 2.2
      u.uGrow.value = fall < 1 ? 1 : 1 - (1 - regrow) ** 3
      u.uFlash.value =
        t < BLOCK_EVENT.collapse[1] ? fall ** 4 : Math.exp(-(t - BLOCK_EVENT.collapse[1]) * 2.2)
      const ease = still ? 1 : 1 - Math.exp(-dt * 1.5)
      if (fall === 0 || fall === 1) u.uMotes.value += (motes - u.uMotes.value) * (fall === 1 && regrow === 0 ? 1 : ease)
      u.uBusy.value += (Math.min(1, Math.log10(1 + peers.inflow / 300) / 2.8) - u.uBusy.value) * ease
      node.update(dt)
    },

    pick(raycaster, ctx) {
      const { camera } = ctx
      cursor.copy(raycaster.ray.direction).add(raycaster.ray.origin).project(camera)
      toClip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      const m = toClip.elements
      const lens = ctx.height / (2 * Math.tan((camera.fov * Math.PI) / 360))
      /** CSS pixels from the pointer to a point; leaves the point's depth in `depth`. */
      let depth = 0
      const pixels = (x: number, y: number, z: number) => {
        depth = m[3] * x + m[7] * y + m[11] * z + m[15]
        if (depth < camera.near) return Infinity
        const right = (m[0] * x + m[4] * y + m[8] * z + m[12]) / depth - cursor.x
        const up = (m[1] * x + m[5] * y + m[9] * z + m[13]) / depth - cursor.y
        return Math.hypot((right * ctx.width) / 2, (up * ctx.height) / 2)
      }

      const toNode = pixels(0, 0, 0)
      const nodeDepth = depth
      const nodeRadius = (1.2 * Math.min(1.4, Math.max(0.3, nodeDepth / 130)) * lens) / nodeDepth
      cloud.radius = node.reach()
      const share =
        node.uniforms.uMotes.value < 1 ? Infinity : (CLOUD_SHARE * CLOUD_RADIUS * lens) / nodeDepth
      const onNode = toNode < Math.min(Math.max(NODE_PICK_PIXELS, nodeRadius), share)
      let entry = Infinity
      // The node and its cloud hide what is behind them.
      let horizon = toNode < nodeRadius ? nodeDepth : Infinity
      if (!cloud.containsPoint(camera.position) && raycaster.ray.intersectSphere(cloud, point)) {
        entry = point.distanceTo(camera.position)
        pixels(point.x, point.y, point.z)
        horizon = depth
      }

      const crowding = entry < Infinity ? share : Infinity
      let nearest = Math.min(PEER_PICK_PIXELS, crowding)
      let peer: Peer | null = null
      for (const link of peers.links.values()) {
        const d = link.goneAt === null ? pixels(link.at[0], link.at[1], link.at[2]) : Infinity
        if (d < nearest && depth < horizon) {
          nearest = d
          peer = link.peer
        }
      }

      const { positions, looks } = stars
      const wave = shared.uShock.value
      const power = shared.uShockPower.value
      /** How far the passing wave has raised a star: the vertex shader's sum. */
      const lift = (x: number, z: number) => {
        if (wave < 0 || power === 0) return 0
        const past = wave - Math.hypot(x, z)
        const reach = Math.hypot(x - camera.position.x, camera.position.y, z - camera.position.z)
        return (
          2.2 * power * Math.min(1, reach / 120) * Math.exp(past < 0 ? -past * past * 0.35 : -past * 0.085)
        )
      }
      let best = Infinity
      let index = -1
      let toStar = Infinity
      for (let i = 0; i < positions.length / 3; i++) {
        const x = positions[i * 3]
        const z = positions[i * 3 + 2]
        const d = pixels(x, positions[i * 3 + 1] + (i === shared.uFocusStar.value ? 0 : lift(x, z)), z)
        if (d >= Math.min(STAR_PICK_PIXELS, crowding) || depth > horizon) continue
        // Weighed by the size of the drawn disc: its edge is nearer the pointer than a speck beside it.
        const drawn = ((0.29 + (0.48 * looks[i * 4 + 1]) / 255) * lens) / depth
        const score = d / (1.5 + 0.13 * (drawn < 8 ? drawn : 8 * (drawn / 8) ** 0.45))
        if (score < best) {
          best = score
          index = i
          toStar = d
        }
      }
      // A peer wins over the stars of its own network, among which it stands; against another's, the nearer wins.
      if (peer && (toStar >= nearest || NETWORKS[loaded!.network[index]] === peer.network)) {
        point.fromArray(peers.links.get(peer.id)!.at)
        return { pick: { kind: 'peer', id: peer.id }, distance: point.distanceTo(camera.position) }
      }
      if (index >= 0) {
        point.fromArray(positions, index * 3)
        return { pick: { kind: 'address', index }, distance: point.distanceTo(camera.position) }
      }
      if (onNode) return { pick: { kind: 'node' }, distance: Math.min(entry, camera.position.length()) }
      return entry < Infinity ? { pick: { kind: 'mempool' }, distance: entry } : null
    },

    sector({ ray }, { camera }) {
      if (!stars.regions.length) return null
      // A star may stand this far off the plane, so a region is as thick as that to a slanting ray.
      for (const height of [0, 7, -7]) {
        const distance = (height - ray.origin.y) / ray.direction.y
        if (!(distance > 0) || distance > camera.far) continue
        ray.at(distance, point)
        const r = Math.hypot(point.x, point.z)
        if (height === 0 && r >= SKY_INNER_RADIUS && r <= SKY_OUTER_RADIUS)
          return { pick: { kind: 'network', network: 'ipv4' }, distance }
        const angle = Math.atan2(point.z, point.x)
        const index = arcs.findIndex(
          (arc) => arc && Math.abs(wrap(angle - arc.middle)) <= (arc.width + ARC_GAP) / 2 &&
            Math.abs(r - NEBULA_MID) <= arc.half + 4,
        )
        if (stars.regions[index]) return { pick: { kind: 'network', network: NETWORKS[index] }, distance }
      }
      return null
    },

    sectorOf(pick) {
      if (pick.kind === 'address' && loaded && pick.index in loaded.network)
        return { kind: 'network', network: NETWORKS[loaded.network[pick.index]] }
      const link = pick.kind === 'peer' ? peers.links.get(pick.id) : undefined
      return link ? { kind: 'network', network: link.peer.network } : null
    },

    hover(pick) {
      pointed = pick
    },

    highlight(pick) {
      wanted = pick
    },

    locate(pick) {
      if (pick.kind === 'node' || pick.kind === 'mempool') return new THREE.Vector3()
      if (pick.kind === 'peer') {
        const link = peers.links.get(pick.id)
        return link && link.goneAt === null ? new THREE.Vector3().fromArray(link.at) : null
      }
      if (pick.kind === 'address' && stars.positions[pick.index * 3] !== undefined)
        return new THREE.Vector3().fromArray(stars.positions, pick.index * 3)
      if (pick.kind === 'network') return stars.regions[NETWORKS.indexOf(pick.network)]?.center.clone() ?? null
      return null
    },

    extent(pick) {
      const region = pick.kind === 'network' ? stars.regions[NETWORKS.indexOf(pick.network)] : undefined
      return region ? { center: region.center.clone(), radius: region.radius } : null
    },

    dispose() {
      disposed = true
      for (const stop of off) stop()
      stars.dispose()
      peers.dispose()
      node.dispose()
      names.dispose()
      tag.dispose()
    },
  }
}
