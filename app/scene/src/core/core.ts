import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { HALVING_BLOCKS } from '../api'
import type { FrameContext, Layer, Pick } from '../contract'
import type { Feed } from '../feed'
import { blockWidth } from '../timechain/shape'
import { createRig, type Pose, type Rig, type Saved } from './rig'

export interface Core {
  home(): void
  onPick(listener: (pick: Pick | null) => void): () => void
  onHover(listener: (pick: Pick | null) => void): () => void
  hover(pick: Pick | null): void
  focus(pick: Pick | null): boolean
  setOrbit(on: boolean): void
  onOrbit(listener: (on: boolean) => void): () => void
  dispose(): void
  readonly rig: Rig
}

/** Native resolution up to 3 device pixels per CSS pixel, short of a 4K frame; always up to 2. */
const MAX_PIXEL_RATIO = 3
const FULL_PIXELS = 8.3e6
/** Where adaptive resolution stops, on a standard and on a dense display. */
const MIN_PIXEL_RATIO = 0.7
const MIN_QUALITY = 0.5
const SLOW_FRAME_MS = 21
/** Things too large for the ring that marks one. */
const REGIONS: Pick['kind'][] = ['mempool', 'network', 'era']
/** Every so many blocks of an era are enough to frame it by; a prime, so they fall all around its turns. */
const ERA_SAMPLE = 211
const STILL_FRAME_MS = 500
/** How often what lies under a resting pointer is looked up again, as the picture moves beneath it. */
const REST_SECONDS = 0.2

const isSector = (pick: Pick) => pick.kind === 'network' || pick.kind === 'era'
const same = (a: Pick | null, b: Pick | null) => JSON.stringify(a) === JSON.stringify(b)

const FINISH = {
  uniforms: {
    tDiffuse: { value: null },
    aspect: { value: 1 },
    dpr: { value: 1 },
    /** Centre in device pixels, radius in CSS pixels, opacity. */
    mark: { value: new THREE.Vector4() },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float aspect, dpr;
    uniform vec4 mark;
    varying vec2 vUv;

    float stroke(float d, float width) { return clamp((width - abs(d)) * dpr + 0.5, 0.0, 1.0); }

    void main() {
      vec2 p = (vUv - vec2(0.5, 0.55)) * vec2(min(aspect, 1.6), 1.0);
      vec3 c = mix(vec3(0.0026, 0.0034, 0.0078), vec3(0.0007, 0.0008, 0.0018), smoothstep(0.0, 0.85, length(p)));
      c += texture2D(tDiffuse, vUv).rgb;
      float peak = max(c.r, max(c.g, c.b));
      if (peak > 0.7) {
        float held = 1.0 - 0.09 / (peak - 0.4);
        c = mix(c * held / peak, vec3(held), 1.0 - 1.0 / (0.16 * (peak - held) + 1.0));
      }
      gl_FragColor = sRGBTransferOETF(vec4(c, 1.0));
      if (mark.w > 0.0) {
        vec2 q = (gl_FragCoord.xy - mark.xy) / dpr;
        float ring = length(q) - mark.z;
        vec2 a = abs(q);
        float tick = max(a.x, a.y) - mark.z - 6.0;
        float line = stroke(min(a.x, a.y), 0.75) * stroke(tick, 4.0);
        float shape = max(stroke(ring, 0.75), line);
        float shadow = max(smoothstep(3.0, 0.0, abs(ring)), smoothstep(4.0, 0.0, min(a.x, a.y)) * stroke(tick, 6.0));
        gl_FragColor.rgb *= 1.0 - 0.75 * shadow * mark.w;
        gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0), shape * mark.w);
      }
      // Dither: an 8-bit gradient this dark bands visibly without it.
      gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
    }`,
}

export function createCore(
  canvas: HTMLCanvasElement,
  feed: Feed,
  layers: Layer[],
  options: { reducedMotion: boolean; adaptive?: boolean },
): Core {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
  })
  renderer.setClearColor(0x000000)
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 3000)
  const composer = new EffectComposer(renderer)
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.5, 0, 0.6)
  bloom.compositeMaterial.uniforms.bloomFactors.value = [0.9, 0.7, 0.4, 0.12, 0.04]
  const finish = new ShaderPass(FINISH)
  composer.addPass(new RenderPass(scene, camera))
  composer.addPass(bloom)
  composer.addPass(finish)

  const ctx: FrameContext = {
    scene,
    camera,
    renderer,
    feed,
    time: 0,
    dt: 0,
    pixelRatio: 1,
    width: 1,
    height: 1,
    reducedMotion: options.reducedMotion,
  }

  let quality = 1
  let densest = 1
  let stale = true
  const invalidate = () => (stale = true)
  const raycaster = new THREE.Raycaster()
  /** Whether a block is drawn large enough to tell from its neighbours, and the ray falls on it. */
  const pointsAt = (pick: Pick, distance: number) => {
    const at = locate(pick)
    if (!at) return false
    const pixels = ctx.height / (2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))
    const width = blockWidth(Math.hypot(at.x, at.z)) * pixels
    return width > 4 && raycaster.ray.distanceToPoint(at) * pixels < width / 2 + 2
  }
  const thingAt = (clientX: number, clientY: number) => {
    const rect = canvas.getBoundingClientRect()
    camera.updateMatrixWorld()
    raycaster.setFromCamera(
      new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      ),
      camera,
    )
    let best: { pick: Pick; distance: number } | null = null
    let cloud: { pick: Pick; distance: number } | null = null
    let block: { pick: Pick; distance: number } | null = null
    for (const layer of live) {
      const hit = layer.pick?.(raycaster, ctx)
      if (!hit) continue
      // A lit block stands in front of whatever crosses it.
      const lit = focused?.pick
      if (
        hit.pick.kind === 'block' &&
        ((lit?.kind === 'blocks' && lit.heights.includes(hit.pick.height)) ||
          (lit?.kind === 'block' && lit.height === hit.pick.height))
      )
        return hit
      if (!best || hit.distance < best.distance) best = hit
      if (hit.pick.kind === 'block') block = hit
      if (hit.pick.kind === 'mempool' || hit.pick.kind === 'node') cloud = hit
    }
    // The wall of the chain is too fine from afar for a click through it to mean one of its blocks.
    if (cloud && best?.pick.kind === 'block' && !pointsAt(best.pick, best.distance)) return cloud
    // Faint stars drift across the face of the chain: there they are meant only while their own sector is in focus.
    if (block && best?.pick.kind === 'address' && !same(sectorOf(best.pick), scopeNow()) && sectorsUnder().some(({ pick }) => pick.kind === 'era')) return block
    return best
  }
  const sectorOf = (pick: Pick) => {
    for (const layer of live) {
      const sector = layer.sectorOf?.(pick, ctx)
      if (sector) return sector
    }
    return null
  }
  /** The sectors the ray passes through, nearest first. */
  const sectorsUnder = () =>
    live.flatMap((layer) => layer.sector?.(raycaster, ctx) ?? []).sort((a, b) => a.distance - b.distance)
  /** The sector in focus, or that of the thing in focus. */
  const scopeNow = () => focused && (isSector(focused.pick) ? focused.pick : sectorOf(focused.pick))
  /**
   * What a click chooses: a thing that stands alone, lies in the sector in focus or is one of the
   * blocks in focus, else a sector,
   * else null for empty space. Undefined where the sector in focus is itself empty.
   */
  const choose = (clientX: number, clientY: number): Pick | null | undefined => {
    const thing = thingAt(clientX, clientY)?.pick
    const scope = scopeNow()
    const lit = focused?.pick
    if (thing?.kind === 'block' && lit?.kind === 'blocks' && lit.heights.includes(thing.height)) return thing
    if (thing) {
      const own = isSector(thing) ? thing : sectorOf(thing)
      return !own || (same(own, scope) && !isSector(thing)) ? thing : own
    }
    const sector = sectorsUnder()[0]?.pick ?? null
    return sector && same(sector, scope) ? undefined : sector
  }
  const live: Layer[] = []
  const rig = createRig(canvas, camera, options.reducedMotion, invalidate, (x, y) => {
    const hit = thingAt(x, y)
    return hit && hit.distance * raycaster.ray.direction.dot(camera.getWorldDirection(new THREE.Vector3()))
  })

  const resize = () => {
    ctx.width = canvas.clientWidth || 1
    ctx.height = canvas.clientHeight || 1
    densest = Math.min(
      window.devicePixelRatio || 1,
      THREE.MathUtils.clamp(Math.sqrt(FULL_PIXELS / (ctx.width * ctx.height)), 2, MAX_PIXEL_RATIO),
    )
    ctx.pixelRatio = finish.uniforms.dpr.value = densest * quality
    renderer.setPixelRatio(ctx.pixelRatio)
    renderer.setSize(ctx.width, ctx.height, false)
    composer.setPixelRatio(ctx.pixelRatio)
    composer.setSize(ctx.width, ctx.height)
    bloom.setSize((ctx.width * ctx.pixelRatio) / 2, (ctx.height * ctx.pixelRatio) / 2)
    camera.aspect = finish.uniforms.aspect.value = ctx.width / ctx.height
    camera.updateProjectionMatrix()
    rig.reframe()
    invalidate()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()

  let disposed = false
  let highlighted: Pick | null = null
  let focused: { pick: Pick; at: THREE.Vector3; since: number } | null = null
  /** The camera before anything was in focus, and whether it was turning or has been told to since. */
  let before: (Saved & { orbit: boolean }) | null = null
  const unfocus = () => {
    focused = null
    rig.release()
    invalidate()
  }
  for (const layer of layers)
    Promise.resolve()
      .then(() => layer.init(ctx))
      .then(() => {
        if (disposed) return
        live.push(layer)
        highlighted = shown = null
        invalidate()
      })
      .catch((error) => console.error('scene layer failed to start', error))

  const pickListeners = new Set<(pick: Pick | null) => void>()
  const onClick = (e: MouseEvent) => {
    if (rig.dragged()) return
    const pick = choose(e.clientX, e.clientY)
    if (pick !== undefined) for (const listener of pickListeners) listener(pick)
  }
  canvas.addEventListener('click', onClick)

  const hoverListeners = new Set<(pick: Pick | null) => void>()
  /** What is under the pointer, what a control outside the scene stands for, and what the layers show of either. */
  let hovered: Pick | null = null
  let outside: Pick | null = null
  let shown: Pick | null = null
  let pointer: { x: number; y: number } | null = null
  let moved = false
  let lookedAt = 0
  let touch = window.matchMedia('(hover: none)').matches
  const onPointer = (e: PointerEvent) => {
    touch = e.pointerType === 'touch'
    if (touch) return
    // A click reports whole pixels.
    const x = Math.floor(e.clientX)
    const y = Math.floor(e.clientY)
    // Browsers also report a move when only the page under the pointer has changed.
    if (pointer?.x === x && pointer.y === y) return
    pointer = { x, y }
    moved = true
    outside = null
    invalidate()
  }
  const onLeave = () => {
    pointer = null
    moved = true
    invalidate()
  }
  canvas.addEventListener('pointermove', onPointer)
  canvas.addEventListener('pointerleave', onLeave)
  /** Whether the camera has flown since the pointer last moved, so it no longer points at what it was put on. */
  let swept = false
  /** The sector in focus while the pointer is over none of its things: a click there does nothing, but its label shows. */
  let vacant: Pick | null = null
  const setHovered = (pick: Pick | null) => {
    if (same(pick, hovered)) return
    hovered = pick
    canvas.style.cursor = pick ? 'pointer' : cursor
    for (const listener of hoverListeners) listener(pick)
  }
  /** Called as the camera takes off: of what is under the pointer, only the thing it flies to stays lit. */
  const sweep = () => {
    swept = true
    moved = false
    const kept = pointer && same(hovered, focused?.pick ?? null) ? hovered : null
    vacant = kept && isSector(kept) ? kept : null
    setHovered(vacant ? null : kept)
  }
  const lookUnder = () => {
    if ((moved || (pointer && !swept && ctx.time - lookedAt > REST_SECONDS)) && !rig.pressed()) {
      if (moved) swept = rig.flying()
      moved = false
      lookedAt = ctx.time
      const pick = pointer ? choose(pointer.x, pointer.y) : null
      vacant = pick === undefined && focused && isSector(focused.pick) ? focused.pick : null
      setHovered(pick ?? null)
    }
    // Nothing hovers over a touch screen, so there the sector in focus keeps its label.
    const next = outside ?? hovered ?? vacant ?? (touch && focused && isSector(focused.pick) ? focused.pick : null)
    if (same(next, shown)) return
    shown = next
    for (const layer of live) layer.hover?.(next, ctx)
    invalidate()
  }
  const { cursor } = canvas.style

  const offBlock = feed.on('block', (event) => {
    for (const layer of live) layer.onBlock?.(event, ctx)
  })
  let addrsVersion: number | null = null
  const offState = feed.onState(({ addrs }) => {
    // An address is known by its index, which names another one in the next list.
    if (addrs.version !== addrsVersion && focused?.pick.kind === 'address') unfocus()
    addrsVersion = addrs.version
    invalidate()
  })

  let last = 0
  let drawnAt = 0
  let frames = 0
  let slow = 0
  let spent = 0
  /** Quick windows in a row, how many it takes to try more pixels, and the pace before any were given up. */
  let quick = 0
  let patience = 2
  let raised = false
  let fullPace = 0
  let holdUntil = 0
  const setQuality = (next: number) => {
    quality = next
    quick = 0
    resize()
  }
  const adapt = (elapsed: number) => {
    if (ctx.time < 5) return
    frames++
    spent += elapsed
    if (elapsed > SLOW_FRAME_MS) slow++
    if (frames < 60) return
    const pace = spent / frames
    const floor = Math.min(1, Math.max(MIN_QUALITY, MIN_PIXEL_RATIO / densest))
    if (slow > 40) {
      if (raised) patience = Math.min(32, patience * 2)
      raised = false
      if (quality > floor && ctx.time > holdUntil) {
        if (quality === 1) fullPace = pace
        setQuality(Math.max(floor, quality * 0.8))
      } else if (quality < 1 && pace > fullPace * 0.85) {
        // Fewer pixels bought nothing: the frame rate is limited elsewhere.
        holdUntil = ctx.time + 300
        setQuality(1)
      }
    } else if (slow < 6 && quality < 1) {
      if (raised) patience = 2
      raised = false
      if (++quick >= patience) {
        setQuality(Math.min(1, quality / 0.8))
        raised = true
      }
    } else quick = 0
    frames = slow = spent = 0
  }

  const extent = (pick: Pick) => {
    for (const layer of live) {
      const sphere = layer.extent?.(pick, ctx)
      if (sphere) return sphere
    }
    return null
  }
  const locate = (pick: Pick) => {
    for (const layer of live) {
      const at = layer.locate?.(pick, ctx)
      if (at) return at
    }
    return extent(pick)?.center ?? null
  }
  const mark: THREE.Vector4 = finish.uniforms.mark.value
  const projected = new THREE.Vector3()
  const drawMark = () => {
    mark.w = 0
    const at = focused && locate(focused.pick)
    const lit = focused && at ? focused.pick : null
    if (lit !== highlighted) {
      highlighted = lit
      for (const layer of live) layer.highlight?.(lit, ctx)
      invalidate()
    }
    if (!focused || !at) return
    projected.copy(at).sub(focused.at)
    if (projected.lengthSq() > 0) {
      projected.multiplyScalar(options.reducedMotion ? 1 : 1 - Math.exp(-ctx.dt * 4))
      focused.at.add(projected)
      rig.shift(projected)
      invalidate()
    }
    // A region is its own mark.
    if (REGIONS.includes(focused.pick.kind)) return
    projected.copy(at).project(camera)
    if (projected.z > 1) return
    const arrive = options.reducedMotion ? 1 : THREE.MathUtils.smootherstep(ctx.time - focused.since, 0, 1.6)
    mark.set(
      (projected.x * 0.5 + 0.5) * Math.floor(ctx.width * ctx.pixelRatio),
      (projected.y * 0.5 + 0.5) * Math.floor(ctx.height * ctx.pixelRatio),
      20 + 30 * (1 - arrive),
      0.85 * arrive,
    )
  }

  /**
   * A close shot of a thing, from the nearest angle to the camera's own that shows it well. One the
   * camera is already close to is only centred.
   */
  const shot = (pick: Pick, { x, y, z }: THREE.Vector3): Pose => {
    const { clamp } = THREE.MathUtils
    const { pose } = rig
    const out = Math.hypot(x, z)
    const near = 1.6 + 0.9 * Math.sqrt(out)
    const distance =
      { node: 34, mempool: 23, peer: 26, address: 8, network: 26, era: 26, block: near, blocks: near, stale: 1.5 * near }[pick.kind] *
      clamp(1.2 / camera.aspect, 1, 1.5)
    const gap = Math.hypot(x - pose.x, y - pose.y, z - pose.z)
    if (pose.distance > distance * 0.3 && pose.distance < distance * 2 && gap < pose.distance)
      return { ...pose, x, y, z }
    const outward = Math.atan2(x, z)
    const turned = Math.atan2(Math.sin(pose.azimuth - outward), Math.cos(pose.azimuth - outward))
    const outside = outward + clamp(turned, -0.7, 0.7)
    const beside = outward + (turned < 0 ? -1 : 1) * clamp(Math.abs(turned), 1.5, 1.9)
    return {
      x,
      y,
      z,
      distance,
      // A block is seen from outside its turn; a thing in the sky side-on, which leaves the chain out of the way.
      azimuth: {
        node: pose.azimuth,
        mempool: pose.azimuth,
        network: pose.azimuth,
        era: pose.azimuth,
        block: outside,
        blocks: outside,
        // From the side, so its spur is seen along its length.
        stale: outward + (turned < 0 ? -1 : 1) * clamp(Math.abs(turned), 0.6, 1),
        peer: beside,
        address: beside,
      }[pick.kind],
      polar: pick.kind === 'block' || pick.kind === 'blocks' || pick.kind === 'stale' ? clamp(pose.polar, 0.95, 1.75) : clamp(pose.polar, 0.8, 1.2),
      roll: 0,
    }
  }

  /** The directions toward the camera, across the picture and up it. */
  const axes = (azimuth: number, polar: number, roll: number) => {
    const out = new THREE.Vector3().setFromSphericalCoords(1, polar, azimuth)
    const side = new THREE.Vector3(Math.cos(azimuth), 0, -Math.sin(azimuth))
    const up = out.clone().cross(side).applyAxisAngle(out, roll)
    return { out, side: side.applyAxisAngle(out, roll), up }
  }

  /**
   * The chain drawn back just far enough to show every one of several blocks, the newest facing the
   * camera; null when a close shot of the newest shows them all.
   */
  const wideShot = (heights: number[], newest: THREE.Vector3): Pose | null => {
    const points = heights.flatMap((height) => locate({ kind: 'block', height }) ?? [])
    const close = shot({ kind: 'blocks', heights }, newest)
    const tall = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    const wide = tall * camera.aspect
    if (points.every((p) => p.distanceTo(newest) < 0.7 * close.distance * Math.min(tall, wide))) return null
    const box = new THREE.Box3().setFromPoints(points)
    const { azimuth } = close
    const polar = 1.75
    // A long stretch of chain lies across a wide frame.
    const roll = 0.95 * THREE.MathUtils.smoothstep(camera.aspect, 1, 1.6) * THREE.MathUtils.smoothstep(box.max.y - box.min.y, 40, 110)
    const { out, side, up } = axes(azimuth, polar, roll)
    const centre = box.getCenter(new THREE.Vector3())
    const distance = points.reduce((most, p) => {
      p.sub(centre)
      return Math.max(most, p.dot(out) + Math.max(Math.abs(p.dot(side)) / wide, Math.abs(p.dot(up)) / tall) / 0.78)
    }, close.distance)
    return { x: centre.x, y: centre.y, z: centre.z, distance, azimuth, polar, roll }
  }

  /** The closest shot from an angle with every point in the part of the picture the dashboard leaves free. */
  const enclose = (points: THREE.Vector3[], azimuth: number, polar: number): Pose => {
    const { out, side, up } = axes(azimuth, polar, 0)
    const tall = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    // Between the side panels on a wide screen; above the panels, below the header, on a phone.
    const [across, low, high] = camera.aspect > 1 ? [0.53, -0.7, 0.7] : [0.94, -0.1, 0.7]
    /** Where a camera must stand along one axis for the points to lie between two edges, as limits that close in with distance. */
    const fit = (axis: THREE.Vector3, from: number, to: number) => {
      const least = Math.max(...points.map((p) => p.dot(axis) + to * p.dot(out)))
      const most = Math.min(...points.map((p) => p.dot(axis) + from * p.dot(out)))
      return {
        distance: (least - most) / (to - from),
        at: (distance: number) => (least + most - (from + to) * distance) / 2,
      }
    }
    const depth = points.reduce((sum, p) => sum + p.dot(out), 0) / points.length
    const x = fit(side, -across * tall * camera.aspect, across * tall * camera.aspect)
    const y = fit(up, low * tall, high * tall)
    const distance = Math.max(x.distance, y.distance)
    const target = new THREE.Vector3().addScaledVector(side, x.at(distance)).addScaledVector(up, y.at(distance)).addScaledVector(out, depth)
    return { x: target.x, y: target.y, z: target.z, distance: distance - depth, azimuth, polar, roll: 0 }
  }

  /** A region of the flat sky whole. */
  const regionShot = ({ center, radius }: { center: THREE.Vector3; radius: number }): Pose => {
    const { clamp } = THREE.MathUtils
    const { pose } = rig
    const reach = Math.hypot(center.x, center.z)
    const outward = Math.atan2(center.x, center.z)
    const near = (angle: number, turn: number) => pose.azimuth - angle - Math.round((pose.azimuth - angle) / turn) * turn
    const turned = near(outward, 2 * Math.PI)
    const azimuth =
      reach < 0.1 * radius
        ? // The label in the IPv4 disc reads level from here, and from right opposite.
          pose.azimuth - near(-0.54, Math.PI) + clamp(near(-0.54, Math.PI), -0.6, 0.6)
        : reach > 1.5 * radius
          ? // Side-on, which leaves the chain out of the picture.
            outward + (turned < 0 ? -1 : 1) * clamp(Math.abs(turned), 1.5, 1.9)
          : // From the outer side, with the chain behind.
            outward + clamp(turned, -0.6, 0.6)
    const rim = Array.from({ length: 64 }, (_, i) =>
      new THREE.Vector3(Math.cos((i * Math.PI) / 32), 0, Math.sin((i * Math.PI) / 32))
        .multiplyScalar(radius)
        .add(center),
    )
    return enclose(rim, azimuth, clamp(pose.polar, 0.75, 0.95))
  }

  /** An era of the chain whole: its side, from low enough that the sky stays behind it. */
  const eraShot = (era: number, { center, radius }: { center: THREE.Vector3; radius: number }): Pose => {
    const points: THREE.Vector3[] = []
    for (let height = era * HALVING_BLOCKS; height < (era + 1) * HALVING_BLOCKS; height += ERA_SAMPLE) {
      const at = locate({ kind: 'block', height })
      if (at && at.distanceTo(center) <= radius) points.push(at)
    }
    return enclose(points, rig.pose.azimuth, THREE.MathUtils.clamp(rig.pose.polar, 1.64, 1.8))
  }

  const orbitListeners = new Set<(on: boolean) => void>()
  let orbiting = !options.reducedMotion
  const setOrbit = (on: boolean) => {
    if (on === orbiting) return
    orbiting = on
    rig.setOrbit(on)
    for (const listener of orbitListeners) listener(on)
  }
  let frame = 0
  const tick = (now: number) => {
    frame = requestAnimationFrame(tick)
    const elapsed = last ? now - last : 0
    last = now
    ctx.dt = Math.min(elapsed / 1000, 0.1)
    ctx.time += ctx.dt
    // Layers load on their own schedule, so a still image is also redrawn at a slow beat.
    if (options.reducedMotion && !stale && now - drawnAt < STILL_FRAME_MS) return
    stale = false
    drawnAt = now
    if (options.adaptive !== false && !options.reducedMotion) adapt(elapsed)
    rig.update(ctx.dt)
    camera.updateMatrixWorld()
    lookUnder()
    for (const layer of live) layer.update(ctx)
    drawMark()
    // Among single blocks the glow of each would veil the gaps between them.
    bloom.strength = 0.2 + 0.3 * THREE.MathUtils.smoothstep(rig.pose.distance, 8, 50)
    composer.render(ctx.dt)
  }

  let lost = false
  const run = () => {
    cancelAnimationFrame(frame)
    last = 0
    frames = slow = spent = 0
    stale = true
    if (!disposed && !lost && !document.hidden) frame = requestAnimationFrame(tick)
  }
  const onLost = (e: Event) => {
    e.preventDefault()
    lost = true
    run()
  }
  const onRestored = () => {
    lost = false
    resize()
    run()
  }
  canvas.addEventListener('webglcontextlost', onLost)
  canvas.addEventListener('webglcontextrestored', onRestored)
  document.addEventListener('visibilitychange', run)
  run()

  return {
    rig,
    home() {
      focused = before = null
      rig.home()
      sweep()
    },
    onPick(listener) {
      pickListeners.add(listener)
      return () => pickListeners.delete(listener)
    },
    onHover(listener) {
      hoverListeners.add(listener)
      return () => hoverListeners.delete(listener)
    },
    hover(pick) {
      outside = pick
      invalidate()
    },
    setOrbit(on) {
      if (before) before.orbit = on
      setOrbit(on)
    },
    onOrbit(listener) {
      orbitListeners.add(listener)
      listener(orbiting)
      return () => orbitListeners.delete(listener)
    },
    focus(pick) {
      if (!pick) {
        unfocus()
        if (before) {
          rig.restore(before)
          sweep()
          setOrbit(before.orbit)
          before = null
        }
        return true
      }
      const at = locate(pick)
      if (!at) return false
      before ??= { ...rig.save(), orbit: orbiting }
      focused = { pick, at: at.clone(), since: ctx.time }
      setOrbit(false)
      const sphere = extent(pick)
      const wide = pick.kind === 'blocks' ? wideShot(pick.heights, at) : null
      rig.fly(
        !sphere ? (wide ?? shot(pick, at)) : pick.kind === 'era' ? eraShot(pick.era, sphere) : regionShot(sphere),
        !wide && pick.kind !== 'network' && pick.kind !== 'era',
      )
      sweep()
      return true
    },
    dispose() {
      disposed = true
      run()
      observer.disconnect()
      canvas.removeEventListener('click', onClick)
      canvas.removeEventListener('pointermove', onPointer)
      canvas.removeEventListener('pointerleave', onLeave)
      canvas.style.cursor = cursor
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', onRestored)
      document.removeEventListener('visibilitychange', run)
      pickListeners.clear()
      hoverListeners.clear()
      orbitListeners.clear()
      offBlock()
      offState()
      rig.dispose()
      for (const layer of layers) layer.dispose()
      for (const pass of composer.passes) pass.dispose()
      composer.dispose()
      renderer.dispose()
    },
  }
}
