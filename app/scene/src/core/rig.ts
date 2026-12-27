import * as THREE from 'three'
import { NEBULA_OUTER_RADIUS } from '../contract'

/** Angles in radians. `azimuth` turns about +Y, `polar` falls from +Y, `roll` turns the frame. */
export interface Pose {
  x: number
  y: number
  z: number
  distance: number
  azimuth: number
  polar: number
  roll: number
}

export interface Saved {
  pose: Pose
  touched: boolean
}

export interface Rig {
  /** Flies to the whole picture, from wherever the user has taken the camera. */
  home(): void
  /** Flies to a pose, and with `hold` keeps its target in the centre while the user zooms. */
  fly(pose: Pose, hold: boolean): void
  /** Where the camera is or is making for, to `restore` later. */
  save(): Saved
  restore(saved: Saved): void
  /** Lets zoom follow the pointer again. */
  release(): void
  /** Carries the camera along with a held target that moved. */
  shift(by: THREE.Vector3): void
  setOrbit(on: boolean): void
  /** Where the camera is now. */
  readonly pose: Readonly<Pose>
  /** Jumps to a pose. */
  place(pose: Partial<Pose>): void
  /** Recomposes the whole picture for the camera's aspect, unless the user has moved it. */
  reframe(): void
  /** Whether the last press moved far enough to be a drag. */
  dragged(): boolean
  /** Whether a press is on now. */
  pressed(): boolean
  /** Whether the camera is on its way somewhere. */
  flying(): boolean
  update(dt: number): void
  dispose(): void
}

/** How long after the user lets go the turn takes up again. */
const RESUME_SECONDS = 1.5
const ORBIT_SPEED = (2 * Math.PI) / 300
const MIN_DISTANCE = 0.8
const MAX_ZOOM_OUT = 1.5
const DRAG_PIXELS = 5
const CHAIN_DEPTH = 220

const WIDE_ASPECT = 16 / 9
const TALL_ASPECT = 390 / 844
/** The whole picture, on a wide screen and on a phone held upright. */
const HOME: { wide: Pose; tall: Pose } = {
  wide: { x: 0, y: -70, z: 0, distance: 372, azimuth: 0.6, polar: 1.05, roll: 0 },
  tall: { x: 0, y: -78, z: 0, distance: 600, azimuth: 0.6, polar: 1.0, roll: 0 },
}
const KEYS = Object.keys(HOME.wide) as (keyof Pose)[]

export function createRig(
  canvas: HTMLCanvasElement,
  camera: THREE.PerspectiveCamera,
  still: boolean,
  invalidate: () => void,
  /** How far ahead of the camera the thing drawn under a point of the page lies. */
  depthAt: (clientX: number, clientY: number) => number | null,
): Rig {
  let orbit = !still
  /** The turn's speed as a share of full, which eases it in and out. */
  let turning = 0
  let touched = false
  let drawn = false
  let idle = Infinity
  let transition = 1
  let seconds = 1
  /** The distance a flight is making for, which follows the goal's if the user zooms on the way. */
  let landing = 0
  /** The point held in the centre while the user zooms. */
  let held: Pose | null = null
  const home = { ...HOME.wide }
  const goal = { ...home }
  const pose = { ...goal }
  const from = { ...goal }
  const right = new THREE.Vector3()
  const up = new THREE.Vector3()

  const measure = () => {
    const { wide, tall } = HOME
    const k = THREE.MathUtils.clamp(
      (camera.aspect - TALL_ASPECT) / (WIDE_ASPECT - TALL_ASPECT),
      0,
      1,
    )
    for (const key of KEYS) home[key] = tall[key] + (wide[key] - tall[key]) * k
  }
  /** Turns the goal to the equal angle nearest the camera's, so a long orbit never unwinds. */
  const unwind = () => {
    const turn = 2 * Math.PI
    goal.azimuth += Math.round((pose.azimuth - goal.azimuth) / turn) * turn
  }
  const depart = () => {
    unwind()
    idle = Infinity
    turning = 0
    if (still || !drawn) {
      Object.assign(pose, goal)
      transition = 1
    } else {
      Object.assign(from, pose)
      transition = 0
      landing = goal.distance
      const near = Math.max(from.distance, goal.distance)
      const effort =
        Math.abs(Math.log(from.distance / goal.distance)) +
        Math.log1p(Math.hypot(goal.x - from.x, goal.y - from.y, goal.z - from.z) / near) +
        Math.hypot(goal.azimuth - from.azimuth, goal.polar - from.polar, goal.roll - from.roll)
      seconds = THREE.MathUtils.clamp(0.6 + 0.6 * effort, 0.6, 2.8)
    }
    invalidate()
  }
  const act = () => {
    touched = true
    idle = 0
    invalidate()
  }
  /** The share of its way from the home target that a target keeps: all of it close in, none at the home distance. */
  const astray = (distance: number) =>
    1 - THREE.MathUtils.smoothstep(distance / home.distance, 0.25, 1)
  /** Keeps the target within the picture's reach of the sky's disc or the tapering chain below it. */
  const bound = () => {
    const out = Math.hypot(goal.x, goal.z) || 1
    const discOut = Math.min(out, NEBULA_OUTER_RADIUS)
    const chainY = THREE.MathUtils.clamp(goal.y, -CHAIN_DEPTH, 0)
    const chainOut = Math.min(out, 18 + (13 * chainY) / CHAIN_DEPTH)
    const toDisc = Math.hypot(out - discOut, goal.y)
    const toChain = Math.hypot(out - chainOut, goal.y - chainY)
    const reach = 0.25 * goal.distance * Math.min(1, camera.aspect)
    const off = Math.min(toDisc, toChain)
    if (off > reach) {
      const [nearOut, nearY] = toDisc < toChain ? [discOut, 0] : [chainOut, chainY]
      const newOut = nearOut + ((out - nearOut) * reach) / off
      goal.y = nearY + ((goal.y - nearY) * reach) / off
      goal.x *= newOut / out
      goal.z *= newOut / out
    }
  }
  const pan = (dx: number, dy: number) => {
    right.setFromMatrixColumn(camera.matrixWorld, 0)
    up.setFromMatrixColumn(camera.matrixWorld, 1)
    goal.x += right.x * dx + up.x * dy
    goal.y += right.y * dx + up.y * dy
    goal.z += right.z * dx + up.z * dy
    bound()
  }
  /** Centres what is held; far out, the home composition takes over. */
  const aim = () => {
    if (!held) return
    const k = astray(goal.distance)
    for (const key of ['x', 'y', 'z', 'roll'] as const)
      goal[key] = home[key] + (held[key] - home[key]) * k
  }
  /** World units one CSS pixel spans at the target. */
  const unitsPerPixel = () =>
    (2 * goal.distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / canvas.clientHeight
  /**
   * Moves the point orbited about to the depth of what lies under the pointer, leaving the camera
   * where it is, so zooming in closes on that thing rather than passing through it.
   */
  const grip = (clientX: number, clientY: number) => {
    const depth = held || transition < 1 ? null : depthAt(clientX, clientY)
    if (!depth || depth < MIN_DISTANCE) return
    const change = depth - pose.distance
    for (const p of [goal, pose]) {
      const by = p === goal ? Math.max(MIN_DISTANCE, goal.distance + change) - goal.distance : change
      p.x -= Math.sin(p.polar) * Math.sin(p.azimuth) * by
      p.y -= Math.cos(p.polar) * by
      p.z -= Math.sin(p.polar) * Math.cos(p.azimuth) * by
      p.distance += by
    }
  }
  const zoom = (factor: number, clientX: number, clientY: number) => {
    const scale = unitsPerPixel()
    const before = goal.distance
    goal.distance = THREE.MathUtils.clamp(before * factor, MIN_DISTANCE, MAX_ZOOM_OUT * home.distance)
    if (held) return aim()
    if (transition < 1) return
    if (goal.distance <= before) {
      const rect = canvas.getBoundingClientRect()
      const shift = (1 - goal.distance / before) * scale
      return pan(
        (clientX - rect.left - rect.width / 2) * shift,
        -(clientY - rect.top - rect.height / 2) * shift,
      )
    }
    // On the way out the picture comes home, over a few notches at least.
    const k = Math.max(
      astray(goal.distance) / (astray(before) || 1),
      (before / goal.distance) ** 6,
    )
    for (const key of ['x', 'y', 'z', 'roll'] as const)
      goal[key] = home[key] + (goal[key] - home[key]) * Math.min(1, k)
    bound()
  }

  const pointers = new Map<number, { x: number; y: number }>()
  let travel = 0
  let multi = false
  let wheeled = { at: -Infinity, x: 0, y: 0 }
  const dragged = () => multi || travel > DRAG_PIXELS
  const spread = () => {
    const [a, b] = [...pointers.values()]
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, gap: Math.hypot(a.x - b.x, a.y - b.y) || 1 }
  }
  const onDown = (e: PointerEvent) => {
    if (e.button) return
    if (!pointers.size) {
      travel = 0
      multi = false
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    multi ||= pointers.size > 1
    canvas.setPointerCapture(e.pointerId)
    if (pointers.size === 2) {
      act()
      const { x, y } = spread()
      grip(x, y)
    }
  }
  const onMove = (e: PointerEvent) => {
    const p = pointers.get(e.pointerId)
    if (!p) return
    const dx = e.clientX - p.x
    const dy = e.clientY - p.y
    travel += Math.hypot(dx, dy)
    if (!multi && travel <= DRAG_PIXELS) {
      p.x = e.clientX
      p.y = e.clientY
      return
    }
    const before = pointers.size === 2 ? spread() : null
    p.x = e.clientX
    p.y = e.clientY
    act()
    if (before) {
      const after = spread()
      zoom(before.gap / after.gap, after.x, after.y)
    } else if (pointers.size === 1) {
      const c = Math.cos(goal.roll)
      const s = Math.sin(goal.roll)
      const polar = THREE.MathUtils.clamp(goal.polar - (dx * s + dy * c) * 0.005, 0.05, Math.PI - 0.05)
      // A flight goes on under the drag, turned by as much.
      from.polar += polar - goal.polar
      goal.polar = polar
      from.azimuth -= (dx * c - dy * s) * 0.005
      goal.azimuth -= (dx * c - dy * s) * 0.005
    }
  }
  const onUp = (e: PointerEvent) => {
    pointers.delete(e.pointerId)
    if (dragged()) act()
  }
  const onWheel = (e: WheelEvent) => {
    e.preventDefault()
    act()
    if (e.deltaY < 0 && (e.timeStamp - wheeled.at > 250 || Math.hypot(e.clientX - wheeled.x, e.clientY - wheeled.y) > 12))
      grip(e.clientX, e.clientY)
    wheeled = { at: e.timeStamp, x: e.clientX, y: e.clientY }
    const pixels = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1)
    zoom(Math.exp(THREE.MathUtils.clamp(pixels, -240, 240) * 0.0014), e.clientX, e.clientY)
  }
  const { touchAction } = canvas.style
  canvas.style.touchAction = 'none'
  canvas.addEventListener('pointerdown', onDown)
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerup', onUp)
  canvas.addEventListener('pointercancel', onUp)
  canvas.addEventListener('wheel', onWheel, { passive: false })

  return {
    pose,
    home() {
      touched = false
      held = null
      measure()
      Object.assign(goal, home)
      depart()
    },
    save: () => ({ pose: { ...goal }, touched }),
    restore(saved) {
      touched = saved.touched
      held = null
      measure()
      Object.assign(goal, touched ? saved.pose : { ...home, azimuth: saved.pose.azimuth })
      depart()
    },
    release: () => void (held = null),
    fly(next, hold) {
      touched = true
      held = hold ? { ...next } : null
      Object.assign(goal, next)
      depart()
    },
    shift(by) {
      if (!held) return
      held.x += by.x
      held.y += by.y
      held.z += by.z
      if (transition === 1) {
        const k = astray(goal.distance)
        pose.x += by.x * k
        pose.y += by.y * k
        pose.z += by.z * k
      }
      aim()
    },
    setOrbit(on) {
      orbit = on
      idle = Infinity
      invalidate()
    },
    place(next) {
      touched = true
      held = null
      transition = 1
      Object.assign(goal, next)
      Object.assign(pose, goal)
      invalidate()
    },
    reframe() {
      measure()
      if (touched) return
      const { azimuth } = goal
      Object.assign(goal, home, { azimuth })
      if (transition === 1) Object.assign(pose, goal)
    },
    dragged,
    pressed: () => pointers.size > 0,
    flying: () => transition < 1,
    update(dt) {
      drawn = true
      if (!pointers.size) idle += dt
      const wanted = orbit && !pointers.size && idle > RESUME_SECONDS && transition === 1 ? 1 : 0
      turning += (wanted - turning) * (1 - Math.exp(-dt * (wanted ? 1.6 : 12)))
      if (wanted || turning > 0.01) {
        goal.azimuth += ORBIT_SPEED * turning * dt
        invalidate()
      }
      if (transition < 1) {
        transition = Math.min(1, transition + dt / seconds)
        const k = THREE.MathUtils.smootherstep(transition, 0, 1)
        for (const key of KEYS) pose[key] = from[key] + (goal[key] - from[key]) * k
        // Distance changes by ratio, backing off to cross a gap wider than the shots at its ends.
        landing += (goal.distance - landing) * (1 - Math.exp(-dt * 9))
        const nearer = Math.log(from.distance / landing)
        const gap = Math.hypot(goal.x - from.x, goal.y - from.y, goal.z - from.z)
        pose.distance =
          from.distance * Math.exp(-nearer * k) +
          4 * k * (1 - k) * Math.max(0, 0.4 * gap - 1.5 * Math.max(from.distance, landing))
        // The target leads on the way in and trails on the way out, which holds it in frame.
        const lead = 1 + Math.min(3, Math.abs(nearer))
        const along = nearer > 0 ? 1 - (1 - k) ** lead : k ** lead
        for (const key of ['x', 'y', 'z'] as const) pose[key] = from[key] + (goal[key] - from[key]) * along
      } else {
        const k = still ? 1 : 1 - Math.exp(-dt * (pointers.size ? 20 : 9))
        for (const key of KEYS) pose[key] += (goal[key] - pose[key]) * k
      }
      const flat = Math.sin(pose.polar) * pose.distance
      camera.position.set(
        pose.x + flat * Math.sin(pose.azimuth),
        pose.y + Math.cos(pose.polar) * pose.distance,
        pose.z + flat * Math.cos(pose.azimuth),
      )
      camera.lookAt(pose.x, pose.y, pose.z)
      camera.rotateZ(pose.roll)
    },
    dispose() {
      canvas.style.touchAction = touchAction
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('pointercancel', onUp)
      canvas.removeEventListener('wheel', onWheel)
    },
  }
}
