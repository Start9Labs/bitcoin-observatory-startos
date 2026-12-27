import * as THREE from 'three'
import { CHUNK_BLOCKS, EPOCH_BLOCKS, HALVING_BLOCKS, type BlockEvent, type Snapshot } from '../api'
import { BLOCK_EVENT, CHAIN_PITCH, ERA_COLORS, type FrameContext, type Layer, type Pick } from '../contract'
import { createCaption, type Caption } from './label'
import {
  CHAIN_FRAGMENT,
  CHAIN_VERTEX,
  FLIGHT_FRAGMENT,
  FLIGHT_VERTEX,
  SPUR_LINE_FRAGMENT,
  SPUR_POINT_FRAGMENT,
  SPUR_VERTEX,
} from './shaders'
import { blockWidth, epochRadius, INTERVAL_REACH, INTERVAL_UNITS, heightAngle, heightY, intervalCode, intervalOffset } from './shape'

const EPOCHS = 1024
const CAPACITY = EPOCHS * EPOCH_BLOCKS
const EPOCHS_PER_CHUNK = CHUNK_BLOCKS / EPOCH_BLOCKS
const FETCHES = 3
const REFETCH_MS = 2500
const RETRY_MS = 4000
const WAVE_SECONDS = 5
const SECTORS = 48
const SECTOR_BLOCKS = EPOCH_BLOCKS / SECTORS
const PICK_PIXELS = 9

const heightsOf = (pick: Pick | null) =>
  pick?.kind === 'block' ? [pick.height] : pick?.kind === 'blocks' ? pick.heights : []

/** Eases one emphasis in and the one before it out. */
const toward = (pair: THREE.Vector4, on: boolean, by: number) => {
  pair.y += ((on ? 1 : 0) - pair.y) * by
  pair.w -= pair.w * by
}

export function createTimechainLayer(): Layer {
  const blocks = new Uint16Array(CAPACITY * 2)
  const attribute = new THREE.BufferAttribute(blocks, 2)
  const marked = new THREE.BufferAttribute(new Uint8Array(CAPACITY), 1)
  const epochs = new Float32Array(EPOCHS * 2)
  for (let e = 0; e < EPOCHS; e++) {
    epochs[e * 2] = epochRadius(1, 1)
    epochs[e * 2 + 1] = Infinity
  }
  const epochTexture = new THREE.DataTexture(epochs, EPOCHS, 1, THREE.RGFormat, THREE.FloatType)

  const shared = { uTime: { value: 0 }, uPixels: { value: 1 }, uDpr: { value: 1 }, uHead: { value: 0 }, uDim: { value: 0 },
    uEra: { value: new THREE.Vector4(-1, 0, -1, 0) },
    uHoverEra: { value: new THREE.Vector4(-1, 0, -1, 0) },
  }
  const material = (vertexShader: string, fragmentShader: string, uniforms = {}) =>
    new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: { ...shared, ...uniforms },
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
    })

  const chainUniforms = {
    uEpochs: { value: epochTexture },
    uEras: { value: ERA_COLORS.map((c) => new THREE.Color(c)) },
    uFront: { value: -1 },
    uFrontWidth: { value: 100 },
    uWave: { value: 0 },
    uWaveGain: { value: 0 },
    uFlash: { value: 0 },
    uFocus: { value: new THREE.Vector4() },
    uHover: { value: new THREE.Vector4(-1, 0, -1, 0) },
  }
  const chain = new THREE.Points(
    new THREE.BufferGeometry().setAttribute('block', attribute).setAttribute('marked', marked),
    material(CHAIN_VERTEX, CHAIN_FRAGMENT, chainUniforms),
  )
  const flightUniforms = {
    uStart: { value: 0 },
    uEnd: { value: 0 },
    uTo: { value: new THREE.Vector3() },
  }
  const flight = new THREE.Points(
    new THREE.BufferGeometry(),
    material(FLIGHT_VERTEX, FLIGHT_FRAGMENT, flightUniforms),
  )
  chain.geometry.setDrawRange(0, 0)
  flight.visible = false
  const spurs = new THREE.Group()
  const spurGeometry = new THREE.BufferGeometry()
  const spurUniforms = { uStale: { value: new THREE.Vector4(-1, 0, -1, 0) } }
  spurs.add(
    new THREE.LineSegments(spurGeometry, material(SPUR_VERTEX, SPUR_LINE_FRAGMENT, spurUniforms)),
    new THREE.Points(spurGeometry, material(SPUR_VERTEX, SPUR_POINT_FRAGMENT, spurUniforms)),
  )
  spurs.visible = false
  const objects = [chain, flight, ...(spurs.children as (THREE.Points | THREE.LineSegments)[])]
  for (const object of objects) object.frustumCulled = false
  const label = createCaption()

  /** Blocks held per chunk, and the times at each chunk's ends, which join it to its neighbours. */
  const held: number[] = []
  const firstTime: number[] = []
  const lastTime: number[] = []
  const fetching = new Set<number>()
  const notBefore = new Map<number, number>()
  const timers = new Set<ReturnType<typeof setTimeout>>()

  let ctx: FrameContext
  let offState = () => {}
  let disposed = false
  /** Highest block whose light belongs on the chain, and the height drawn at the node. */
  let top = -1
  let head = -1
  let started = false
  let cachedTo = -1
  let epochsFor = -1
  let epochsBusy = false
  let spurKey = ''
  let landing: { height: number; at: number } | null = null
  let landedAt = -Infinity
  let highlighted: Pick | null = null
  let hovered: Pick | null = null
  /** The spurs' tips, as they stand when height 0 is at the node. */
  let tips: { hash: string; height: number; at: THREE.Vector3 }[] = []
  /** The heights marked as in focus, and as in focus before that. */
  let focus: number[] = []
  let faded: number[] = []

  const later = (ms: number) => {
    const timer = setTimeout(() => {
      timers.delete(timer)
      sync()
    }, ms)
    timers.add(timer)
  }

  const put = (height: number, txCount: number, seconds: number) => {
    blocks[height * 2] = txCount
    blocks[height * 2 + 1] = intervalCode(seconds)
  }
  const upload = (height: number, count: number) => {
    attribute.addUpdateRange(height * 2, count * 2)
    attribute.needsUpdate = true
  }
  attribute.onUpload(() => attribute.clearUpdateRanges())

  const loadChunk = async (n: number) => {
    fetching.add(n)
    try {
      const chunk = await ctx.feed.chainChunk(n)
      if (disposed) return
      if (!chunk?.count) throw new Error(`chain chunk ${n} is missing`)
      const { start, count, time, txCount } = chunk
      const fresh = epochs[n * EPOCHS_PER_CHUNK * 2 + 1] === Infinity
      for (let i = 0; i < count; i++)
        put(start + i, txCount[i], i ? time[i] - time[i - 1] : time[0] - (lastTime[n - 1] ?? time[0] - 600))
      upload(start, count)
      held[n] = Math.max(held[n] ?? 0, count)
      firstTime[n] = time[0]
      lastTime[n] = time[count - 1]
      if (count === CHUNK_BLOCKS && held[n + 1]) {
        blocks[(start + count) * 2 + 1] = intervalCode(firstTime[n + 1] - lastTime[n])
        upload(start + count, 1)
      }
      if (fresh) {
        for (let i = 0; i < EPOCHS_PER_CHUNK; i++)
          epochs[(n * EPOCHS_PER_CHUNK + i) * 2 + 1] = ctx.reducedMotion
            ? -10
            : ctx.time + (EPOCHS_PER_CHUNK - 1 - i) * 0.03
        epochTexture.needsUpdate = true
      }
      top = Math.max(top, start + count - 1)
      notBefore.set(n, performance.now() + REFETCH_MS)
    } catch {
      notBefore.set(n, performance.now() + RETRY_MS)
    } finally {
      fetching.delete(n)
      if (!disposed) sync()
    }
  }

  const loadEpochs = async (epoch: number) => {
    epochsBusy = true
    try {
      const { difficulty } = await ctx.feed.epochs()
      if (disposed || !difficulty.length) return
      for (let e = 0; e < EPOCHS; e++)
        epochs[e * 2] = epochRadius(
          difficulty[Math.min(e, difficulty.length - 1)],
          difficulty[Math.min(Math.max(0, e - 1), difficulty.length - 1)],
        )
      epochTexture.needsUpdate = true
      epochsFor = epoch
      spurKey = ''
    } catch {
      // Asked again below.
    } finally {
      epochsBusy = false
      if (!disposed) later(RETRY_MS)
    }
  }

  const drawSpurs = (stale: { hash: string; height: number; branchLen: number }[]) => {
    const position = new Float32Array(stale.length * 6)
    const spur = new Float32Array(stale.length * 6)
    tips = stale.map(({ hash, height, branchLen }, i) => {
      const fork = height - branchLen
      const angle = heightAngle(height)
      const inner = epochs[Math.floor(fork / EPOCH_BLOCKS) * 2]
      const outer = inner + 2.2 + 0.6 * Math.min(branchLen, 8)
      position.set(
        [
          Math.cos(heightAngle(fork)) * inner,
          heightY(fork, 0),
          Math.sin(heightAngle(fork)) * inner,
          Math.cos(angle) * outer,
          heightY(height, 0) + 0.6,
          Math.sin(angle) * outer,
        ],
        i * 6,
      )
      const era = Math.floor(height / HALVING_BLOCKS)
      spur.set([0, i, era, 1, i, era], i * 6)
      return { hash, height, at: new THREE.Vector3().fromArray(position, i * 6 + 3) }
    })
    spurGeometry.dispose()
    spurGeometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
    spurGeometry.setAttribute('spur', new THREE.BufferAttribute(spur, 3))
    spurs.visible = tips.length > 0
  }

  const sync = (state: Snapshot | null = ctx.feed.state) => {
    if (disposed || !state?.chain) return
    const { chain: info, chainCache } = state
    if (chainCache.height < cachedTo) {
      // A reorg: everything from the chunk it cuts into is fetched afresh.
      held.length = Math.min(held.length, Math.floor((chainCache.height + 1) / CHUNK_BLOCKS))
      notBefore.clear()
      top = chainCache.height
      landing = null
      flight.visible = false
    }
    cachedTo = chainCache.height
    head = Math.min(CAPACITY - 1, Math.max(info.headers, info.blocks, chainCache.height, top))

    const epoch = Math.floor(Math.max(0, chainCache.height) / EPOCH_BLOCKS)
    if (!epochsBusy && epochsFor !== epoch) loadEpochs(epoch)

    const cached = Math.min(chainCache.height + 1, CAPACITY)
    const now = performance.now()
    let wait = Infinity
    for (let n = Math.ceil(cached / CHUNK_BLOCKS) - 1; n >= 0 && fetching.size < FETCHES; n--) {
      if ((held[n] ?? 0) >= Math.min(CHUNK_BLOCKS, cached - n * CHUNK_BLOCKS) || fetching.has(n)) continue
      const due = notBefore.get(n) ?? 0
      if (due <= now) loadChunk(n)
      else wait = Math.min(wait, due - now)
    }
    if (wait < Infinity && !timers.size) later(wait + 10)

    const key = info.staleTips.map((t) => t.hash).join()
    if (key !== spurKey && epochsFor >= 0) {
      spurKey = key
      drawSpurs(info.staleTips.filter((t) => t.height - t.branchLen >= 0 && t.height < CAPACITY))
    }
  }

  const place = (height: number, target: THREE.Vector3, lit = 1) => {
    const angle = heightAngle(height)
    const radius =
      epochs[Math.floor(height / EPOCH_BLOCKS) * 2] + intervalOffset(blocks[height * 2 + 1]) * lit
    return target.set(
      Math.cos(angle) * radius,
      heightY(height, shared.uHead.value),
      Math.sin(angle) * radius,
    )
  }

  /** The sphere around an era's turns, as far as the chain is lit; null while any of it is still to load. */
  const eraSphere = (era: number) => {
    const from = era * HALVING_BLOCKS
    const to = Math.min(from + HALVING_BLOCKS - 1, top)
    if (epochsFor < 0 || !Number.isInteger(era) || from < 0 || from > to) return null
    const first = Math.floor(from / EPOCH_BLOCKS)
    const last = Math.floor(to / EPOCH_BLOCKS)
    const head = shared.uHead.value
    const center = new THREE.Vector3(0, (heightY(from, head) + heightY(to, head)) / 2, 0)
    let radius = 0
    for (let e = first; e <= last; e++) {
      if (epochs[e * 2 + 1] === Infinity) return null
      const y = Math.max(...[e, e + 1].map((n) => Math.abs(heightY(THREE.MathUtils.clamp(n * EPOCH_BLOCKS, from, to), head) - center.y)))
      radius = Math.max(radius, Math.hypot(epochs[e * 2] + INTERVAL_REACH - INTERVAL_UNITS, y))
    }
    return { center, radius }
  }

  const eraOf = (height: number): Pick => ({ kind: 'era', era: Math.floor(height / HALVING_BLOCKS) })
  const tipOf = (pick: Pick | null) => (pick?.kind === 'stale' ? tips.findIndex((t) => t.hash === pick.hash) : -1)

  const captionOf = (pick: Pick): Caption | null => {
    const count = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 8 })
    if (pick.kind === 'block') return { title: `Block ${count(pick.height)}` }
    if (pick.kind === 'stale') {
      const tip = tips[tipOf(pick)]
      return tip ? { title: `Stale block ${count(tip.height)}` } : null
    }
    if (pick.kind !== 'era') return null
    const from = pick.era * HALVING_BLOCKS
    const to = from + HALVING_BLOCKS
    return {
      title: `${count(50 / 2 ** pick.era)} BTC`,
      detail: to > top ? `block ${count(from)} onward` : `blocks ${count(from)} – ${count(to - 1)}`,
    }
  }
  const projected = new THREE.Vector3()
  /** The CSS pixels a hovered thing covers, for its caption to stand beside. */
  const spanOf = (pick: Pick, { camera, width, height }: FrameContext) => {
    const pixels = height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))
    const project = (at: THREE.Vector3) => {
      const depth = -projected.copy(at).applyMatrix4(camera.matrixWorldInverse).z
      projected.copy(at).project(camera)
      return depth < 0.1 ? null : { x: ((projected.x + 1) * width) / 2, y: ((1 - projected.y) * height) / 2, scale: pixels / depth }
    }
    if (pick.kind !== 'era') {
      const at = layer.locate!(pick, ctx)
      const p = at && project(at)
      // Outside the ring that marks a thing in focus.
      const ringed = pick.kind === 'stale' ? highlighted?.kind === 'stale' && highlighted.hash === pick.hash : pick.kind === 'block' && heightsOf(highlighted).includes(pick.height)
      const gap = ringed ? 34 : 16
      return p && { left: p.x - gap, right: p.x + gap, y: p.y }
    }
    const from = pick.era * HALVING_BLOCKS
    const axis = (h: number) => project(new THREE.Vector3(0, heightY(h, shared.uHead.value), 0))
    const low = axis(from)
    const high = axis(Math.min(from + HALVING_BLOCKS, top))
    if (!low || !high) return null
    // Beside the middle of as much of the stretch as is in the picture.
    const inside = (y: number) => THREE.MathUtils.clamp(y, 0.1 * height, 0.9 * height)
    const y = (inside(low.y) + inside(high.y)) / 2
    const share = low.y === high.y ? 0.5 : THREE.MathUtils.clamp((y - low.y) / (high.y - low.y), 0, 1)
    const at = low.x + (high.x - low.x) * share
    const scale = low.scale + (high.scale - low.scale) * share
    const reach =
      (epochs[Math.floor((from + share * (Math.min(from + HALVING_BLOCKS, top) - from)) / EPOCH_BLOCKS) * 2] + 1.5) * scale + 12
    return { left: at - reach, right: at + reach, y }
  }

  /** The tip of a spur whose disc the ray falls on, unless the chain's own wall stands before it. */
  const spurUnder = ({ ray }: THREE.Raycaster, pixelAngle: number): ReturnType<NonNullable<Layer['pick']>> => {
    let best = Infinity
    let found: ReturnType<NonNullable<Layer['pick']>> = null
    for (const { hash, height, at } of tips) {
      const p = at.clone()
      p.y += heightY(0, shared.uHead.value)
      const distance = p.distanceTo(ray.origin)
      const pixels = ray.distanceToPoint(p) / (distance * pixelAngle)
      if (pixels > Math.max(6, Math.min(7, 0.375 / (distance * pixelAngle)) + 2) || pixels >= best) continue
      const wall = wallUnder(ray)
      if (wall && wall.distance < distance - 1 && height < top) continue
      best = pixels
      found = { pick: { kind: 'stale', hash }, distance }
    }
    return found
  }

  /** Where a ray first meets the chain's surface, each turn a band as tall as the pitch, and the height it meets there. */
  const wallUnder = ({ origin: o, direction: d }: THREE.Ray) => {
    const flat = d.x * d.x + d.z * d.z
    const across = o.x * d.x + o.z * d.z
    let found: { height: number; distance: number } | null = null
    for (let e = 0; e * EPOCH_BLOCKS <= top; e++) {
      const r = epochs[e * 2] + 0.3
      const root = across * across - flat * (o.x * o.x + o.z * o.z - r * r)
      if (root < 0 || flat === 0) continue
      const y = heightY((e + 0.5) * EPOCH_BLOCKS, shared.uHead.value)
      for (const t of [(-across - Math.sqrt(root)) / flat, (-across + Math.sqrt(root)) / flat]) {
        const off = o.y + d.y * t - y
        // The bands overlap, so a ray cannot slip between two turns of different radius.
        if (t <= 0 || Math.abs(off) > 0.8 * CHAIN_PITCH || (found && t >= found.distance)) continue
        const height = Math.round((e + 0.5 + off / CHAIN_PITCH) * EPOCH_BLOCKS)
        if (height <= top + EPOCH_BLOCKS) found = { height: THREE.MathUtils.clamp(height, 0, top), distance: t }
      }
    }
    return found
  }

  const layer: Layer = {
    init(context) {
      ctx = context
      ctx.scene.add(chain, spurs, flight, label.mesh)
      offState = ctx.feed.onState(sync)
    },

    update(frame) {
      const { time, dt, camera, height, pixelRatio, reducedMotion } = frame
      if (head < 0) return
      shared.uTime.value = time
      shared.uPixels.value =
        (height * pixelRatio) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))
      shared.uDpr.value = pixelRatio
      const ease = reducedMotion || !started ? 1 : 1 - Math.exp(-dt * 1.2)
      shared.uHead.value += (head - shared.uHead.value) * ease
      spurs.position.y = heightY(0, shared.uHead.value)
      chain.geometry.setDrawRange(0, Math.ceil(shared.uHead.value) + 1)

      if (landing && time >= landing.at) {
        landedAt = landing.at
        landing = null
        flight.visible = false
      }
      const shift = reducedMotion ? 1 : 1 - Math.exp(-dt * 3.5)
      shared.uDim.value += ((highlighted ? 1 : 0) - shared.uDim.value) * shift
      const emphasis = chainUniforms.uFocus.value
      emphasis.x += (heightsOf(highlighted).length ? 1 - emphasis.x : -emphasis.x) * shift
      emphasis.z -= emphasis.z * shift
      toward(shared.uEra.value, highlighted?.kind === 'era', shift)
      const quick = reducedMotion ? 1 : 1 - Math.exp(-dt * 12)
      toward(shared.uHoverEra.value, hovered?.kind === 'era', quick)
      toward(chainUniforms.uHover.value, hovered?.kind === 'block', quick)
      const stale = spurUniforms.uStale.value
      const inFocus = tipOf(highlighted)
      const under = tipOf(hovered)
      if (inFocus >= 0 && inFocus !== stale.x) stale.set(inFocus, 0, stale.z, stale.w)
      if (under >= 0 && under !== stale.z) stale.set(stale.x, stale.y, under, 0)
      stale.y += ((inFocus >= 0 ? 1 : 0) - stale.y) * shift
      stale.w += ((under >= 0 ? 1 : 0) - stale.w) * quick

      const lit = landing ? landing.height - 1 : top
      const front = chainUniforms.uFront
      front.value = Math.abs(lit - front.value) < 3 ? lit : front.value + (lit - front.value) * ease
      if (top >= 0) started = true
      const syncing = head - top > 100
      chainUniforms.uFrontWidth.value = syncing ? 1500 : 100

      const since = time - landedAt
      chainUniforms.uFlash.value = Math.exp(-since * 1.1)
      const travelled = Math.min(1, since / WAVE_SECONDS)
      chainUniforms.uWave.value = shared.uHead.value * travelled ** 2.6
      chainUniforms.uWaveGain.value = 1 - travelled
      if (landing) place(landing.height, flightUniforms.uTo.value)

      label.update(hovered && captionOf(hovered), hovered && spanOf(hovered, frame), frame)
    },

    onBlock({ block }: BlockEvent, { time, reducedMotion }) {
      const n = Math.floor(block.height / CHUNK_BLOCKS)
      const offset = block.height - n * CHUNK_BLOCKS
      if (block.height >= CAPACITY || offset > (held[n] ?? 0)) return
      const before = offset ? lastTime[n] : (lastTime[n - 1] ?? block.time - 600)
      put(block.height, block.txCount, block.time - before)
      upload(block.height, 1)
      if (!held[n]) {
        firstTime[n] = block.time
        for (let i = 0; i < EPOCHS_PER_CHUNK; i++) epochs[(n * EPOCHS_PER_CHUNK + i) * 2 + 1] = -10
        epochTexture.needsUpdate = true
      }
      held[n] = Math.max(held[n] ?? 0, offset + 1)
      lastTime[n] = block.time
      top = block.height
      head = Math.max(head, top)
      if (reducedMotion) return
      chainUniforms.uFront.value = Math.min(chainUniforms.uFront.value, block.height - 1)
      flightUniforms.uStart.value = time + BLOCK_EVENT.attach[0]
      flightUniforms.uEnd.value = time + BLOCK_EVENT.attach[1]
      flight.geometry.setDrawRange(0, block.txCount)
      flight.visible = true
      landing = { height: block.height, at: flightUniforms.uEnd.value }
    },

    pick(raycaster, { camera, height }) {
      const front = Math.min(CAPACITY - 1, Math.floor(chainUniforms.uFront.value))
      const { origin, direction } = raycaster.ray
      const pixelAngle = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / height
      const p = new THREE.Vector3()
      let best = Infinity
      let hit: { height: number; distance: number } | null = null
      /** Tangent of the angle between the ray and `p`, in pixels, and the distance along the ray. */
      const measure = () => {
        p.sub(origin)
        const along = p.dot(direction)
        const off = Math.sqrt(Math.max(0, p.lengthSq() - along * along))
        return { along, off }
      }
      const consider = (h: number) => {
        place(h, p)
        const outward = (origin.x - p.x) * p.x + (origin.z - p.z) * p.z
        const { along, off } = measure()
        const pixels = off / (along * pixelAngle)
        if (along <= 0 || pixels > PICK_PIXELS) return
        const score = pixels + (outward < 0 ? PICK_PIXELS : 0)
        if (score < best) {
          best = score
          hit = { height: h, distance: along }
        }
      }
      /** A lit block takes any click on its disc, whose size the shader gives as here, or just beside it. */
      const considerLit = (h: number) => {
        place(h, p)
        const { along, off } = measure()
        if (along <= 0) return
        const room = blockWidth(epochs[Math.floor(h / EPOCH_BLOCKS) * 2])
        const swell = 1 + 3 * Math.exp((h - front) / 1.5) + 0.7 * Math.exp((h - front) / chainUniforms.uFrontWidth.value)
        const size = Math.min(20, (room * swell) / (along * pixelAngle)) * (2 - 0.85 * chainUniforms.uFocus.value.y)
        const pixels = off / (along * pixelAngle)
        if (pixels > Math.max(PICK_PIXELS, 0.3 * size + 4) || pixels >= best) return
        best = pixels
        hit = { height: h, distance: along }
      }
      const found = (): ReturnType<NonNullable<Layer['pick']>> =>
        hit && { pick: { kind: 'block', height: hit.height }, distance: hit.distance }
      // Blocks lit among a million others are what a click near them means.
      if (heightsOf(highlighted).length) for (const h of focus) if (h <= front) considerLit(h)
      if (hit) return found()
      const spur = spurUnder(raycaster, pixelAngle)
      if (spur) return spur
      for (let start = 0; start <= front; start += SECTOR_BLOCKS) {
        const epoch = Math.floor(start / EPOCH_BLOCKS)
        if (start % EPOCH_BLOCKS === 0) {
          p.set(0, heightY(start + EPOCH_BLOCKS / 2, shared.uHead.value), 0)
          const turn = measure()
          if (turn.off > epochs[epoch * 2] + 4 + Math.max(0, turn.along + 20) * pixelAngle * PICK_PIXELS) {
            start += EPOCH_BLOCKS - SECTOR_BLOCKS
            continue
          }
        }
        const angle = heightAngle(start + SECTOR_BLOCKS / 2)
        const radius = epochs[epoch * 2] + 1.2
        p.set(
          Math.cos(angle) * radius,
          heightY(start + SECTOR_BLOCKS / 2, shared.uHead.value),
          Math.sin(angle) * radius,
        )
        const sector = measure()
        if (sector.along <= 0 || sector.off > 2.4 + sector.along * pixelAngle * PICK_PIXELS) continue
        for (let h = start; h < start + SECTOR_BLOCKS && h <= front; h++) {
          const n = Math.floor(h / CHUNK_BLOCKS)
          if (h - n * CHUNK_BLOCKS >= (held[n] ?? 0)) continue
          consider(h)
        }
      }
      return found()
    },

    sector({ ray }) {
      const wall = epochsFor < 0 ? null : wallUnder(ray)
      return wall && { pick: eraOf(wall.height), distance: wall.distance }
    },

    sectorOf(pick) {
      if (pick.kind === 'block') return eraOf(pick.height)
      const tip = tips[tipOf(pick)]
      return tip ? eraOf(tip.height) : null
    },

    extent: (pick) => (pick.kind === 'era' ? eraSphere(pick.era) : null),

    locate(pick, { time }) {
      if (pick.kind === 'era') return eraSphere(pick.era)?.center ?? null
      if (epochsFor < 0) return null
      if (pick.kind === 'stale') {
        const at = tips[tipOf(pick)]?.at.clone()
        if (at) at.y += heightY(0, shared.uHead.value)
        return at ?? null
      }
      const heights = heightsOf(pick)
      let i = heights.length - 1
      while (heights[i] > head) i--
      const height = heights[i]
      if (!Number.isInteger(height) || height < 0) return null
      const shown = height <= chainUniforms.uFront.value || landing?.height === height
      const since = time - epochs[Math.floor(height / EPOCH_BLOCKS) * 2 + 1]
      // As the shader has it, a block stands on its turn until its light grows it outward.
      return place(height, new THREE.Vector3(), shown ? THREE.MathUtils.clamp(since * 1.5, 0, 1) : 0)
    },

    hover(pick) {
      hovered = pick
      const era = shared.uHoverEra.value
      const block = chainUniforms.uHover.value
      if (pick?.kind === 'era' && pick.era !== era.x) era.set(pick.era, 0, era.x, era.y)
      if (pick?.kind === 'block' && pick.height !== block.x) block.set(pick.height, 0, block.x, block.y)
    },

    highlight(pick) {
      highlighted = pick
      const era = shared.uEra.value
      if (pick?.kind === 'era' && pick.era !== era.x) era.set(pick.era, 0, era.x, era.y)
      const heights = heightsOf(pick).filter((h) => h >= 0 && h < CAPACITY)
      if (!heights.length || (heights.length === focus.length && heights.every((h, i) => h === focus[i])))
        return
      let low = CAPACITY
      let high = 0
      const mark = (list: number[], bit: number) => {
        for (const h of list) {
          marked.array[h] = bit && marked.array[h] | bit
          low = Math.min(low, h)
          high = Math.max(high, h)
        }
      }
      mark(faded, 0)
      mark(focus, 0)
      mark(focus, 2)
      mark(heights, 1)
      marked.addUpdateRange(low, high - low + 1)
      marked.needsUpdate = true
      faded = focus
      focus = heights
      const emphasis = chainUniforms.uFocus.value
      // The more there are, the plainer each is drawn, or their glows would run together.
      emphasis.set(0, THREE.MathUtils.smoothstep(Math.log(heights.length), Math.log(8), Math.log(5000)), emphasis.x, emphasis.y)
    },

    dispose() {
      disposed = true
      offState()
      for (const timer of timers) clearTimeout(timer)
      chain.removeFromParent()
      flight.removeFromParent()
      spurs.removeFromParent()
      for (const object of objects) {
        object.geometry.dispose()
        ;(object.material as THREE.Material).dispose()
      }
      epochTexture.dispose()
      label.dispose()
    },
  }
  return layer
}
