import * as THREE from 'three'
import type { FrameContext } from '../contract'
import { skyMaterial, type SkyUniforms } from './glsl'

const FONT = 'system-ui, sans-serif'
/** Type size on the canvas of a label lying in the scene, and the margin around it, in canvas pixels. */
const DRAWN = 128
const MARGIN = 40
/** Below the bloom threshold, so a letter keeps its edge. */
const INK = 0.55
const TAG_PIXELS = 15
const TAG_GAP = 10

/** A line of type, sized against the label's own. */
interface Line {
  text: string
  size: number
}

/** Type in the red channel, and in the green a soft veil behind it that holds back what it lies on. */
function createType(shared: SkyUniforms, vertex: string, own: Record<string, THREE.IUniform>) {
  const canvas = document.createElement('canvas')
  const pen = canvas.getContext('2d')!
  const texture = new THREE.CanvasTexture(canvas)
  texture.anisotropy = 8
  const uniforms = {
    ...own,
    uText: { value: texture },
    uTint: { value: new THREE.Color(1, 0.8, 0.55) },
    uInk: { value: 0 },
  }
  const material = skyMaterial(
    shared,
    uniforms,
    vertex,
    /* glsl */ `
      uniform sampler2D uText;
      uniform vec3 uTint;
      uniform float uInk;
      varying vec2 vAt;
      void shade(inout vec3 light) {
        vec2 type = texture2D(uText, vAt).rg;
        light = uTint * type.r * uInk * ${INK};
        veil = min(1.0, type.g * 1.8) * uInk * 0.85;
      }`,
  )
  material.blendDst = THREE.OneMinusSrcAlphaFactor
  material.blendSrcAlpha = THREE.ZeroFactor
  material.blendDstAlpha = THREE.OneFactor
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 48, 1), material)
  mesh.frustumCulled = mesh.visible = false
  mesh.renderOrder = 10
  return {
    mesh,
    uniforms,
    canvas,
    write(lines: Line[], em: number, margin: number) {
      const font = (size: number) => `500 ${size * em}px ${FONT}`
      const widths = lines.map(({ text, size }) => {
        pen.font = font(size)
        return pen.measureText(text).width
      })
      canvas.width = Math.ceil(Math.max(...widths) + margin * 2)
      canvas.height = Math.ceil(lines.reduce((sum, { size }) => sum + size * em * 1.2, 0) + margin * 2)
      pen.fillStyle = '#000'
      pen.fillRect(0, 0, canvas.width, canvas.height)
      pen.globalCompositeOperation = 'lighter'
      pen.textAlign = 'center'
      pen.textBaseline = 'middle'
      let y = margin
      for (const { text, size } of lines) {
        pen.font = font(size)
        y += size * em * 0.6
        pen.shadowColor = '#0f0'
        pen.shadowBlur = margin * 0.8
        pen.fillStyle = '#0f0'
        for (let i = 0; i < 3; i++) pen.fillText(text, canvas.width / 2, y)
        pen.shadowColor = 'transparent'
        pen.fillStyle = '#f00'
        pen.fillText(text, canvas.width / 2, y)
        y += size * em * 0.6
      }
      texture.dispose()
      texture.needsUpdate = true
    },
    dispose() {
      mesh.removeFromParent()
      mesh.geometry.dispose()
      material.dispose()
      texture.dispose()
    },
  }
}

export const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))

/** The angle on the plane, about the node, that faces the camera. */
export const facing = (camera: THREE.Camera) => {
  const e = camera.matrixWorld.elements
  return Math.atan2(e[2], e[0]) + Math.PI / 2
}

/** A label lying in the plane of the sky, along a circle around the node. */
export function createFlatLabel(shared: SkyUniforms) {
  const own = {
    /** Radius and angle of its middle. */
    uPolar: { value: new THREE.Vector2() },
    uSize: { value: new THREE.Vector2() },
    uTwist: { value: 0 },
    /** Toward the camera on the plane, as long as the type is drawn out that way. */
    uDepth: { value: new THREE.Vector2() },
    uTurn: { value: new THREE.Vector2(1, 1) },
  }
  const type = createType(
    shared,
    /* glsl */ `
      uniform vec2 uPolar, uSize, uTurn, uDepth;
      uniform float uTwist;
      varying vec2 vAt;
      void main() {
        vAt = (uv - 0.5) * uTurn + 0.5;
        float angle = uPolar.y + position.x * uSize.x / uPolar.x;
        vec2 middle = uPolar.x * vec2(cos(uPolar.y), sin(uPolar.y));
        vec2 off = (uPolar.x + position.y * uSize.y) * vec2(cos(angle), sin(angle)) - middle;
        float c = cos(uTwist), s = sin(uTwist);
        off = vec2(c * off.x - s * off.y, s * off.x + c * off.y);
        float drawnOut = length(uDepth);
        vec2 at = middle + off + uDepth / drawnOut * (drawnOut - 1.0) * dot(off, uDepth / drawnOut);
        gl_Position = projectionMatrix * viewMatrix * vec4(at.x, 0.0, at.y, 1.0);
      }`,
    own,
  )
  let written = ''
  const view = new THREE.Vector3()
  const along = new THREE.Vector3()
  const across = new THREE.Vector3()
  const world = new THREE.Vector3()

  return {
    mesh: type.mesh,
    tint: type.uniforms.uTint.value,
    write(...lines: Line[]) {
      const next = JSON.stringify(lines)
      if (next === written) return
      written = next
      type.write(lines, DRAWN, MARGIN)
    },
    /** World width at a type size of one. */
    span: () => type.canvas.width / DRAWN,
    /** World units in a CSS pixel at a place on the plane. */
    grain(camera: THREE.PerspectiveCamera, radius: number, angle: number, lens: number) {
      view.set(radius * Math.cos(angle), 0, radius * Math.sin(angle)).applyMatrix4(camera.matrixWorldInverse)
      return Math.max(0, -view.z) / lens
    },
    /** Whether a label `half` as wide, facing the camera on its circle, would be on the screen. */
    fits(camera: THREE.PerspectiveCamera, radius: number, angle: number, half: number) {
      const e = camera.matrixWorld.elements
      const right = Math.hypot(e[0], e[2]) || 1
      return [-half, half].every((off) => {
        world
          .set(radius * Math.cos(angle) + (e[0] / right) * off, 0, radius * Math.sin(angle) + (e[2] / right) * off)
          .project(camera)
        return world.z < 1 && Math.abs(world.x) < 0.97 && Math.abs(world.y) < 0.93
      })
    },
    /** How far type is drawn out in depth at a place, so that a low camera does not flatten it. */
    drawnOut(camera: THREE.PerspectiveCamera, radius: number, angle: number) {
      world.set(radius * Math.cos(angle), 0, radius * Math.sin(angle)).sub(camera.position).normalize()
      return THREE.MathUtils.clamp(0.62 / Math.abs(world.y), 1, 2.6)
    },
    /**
     * Lays the label with type `em` world units high. `lean` is how far, in radians, its line may tilt on
     * the screen before it leaves its circle to stay readable; without one it keeps to the circle and
     * fades as it turns on its side. Hidden where the type would be under `least` CSS pixels.
     */
    lay(
      camera: THREE.PerspectiveCamera,
      lens: number,
      { radius, angle, em, ink, lean, least }: {
        radius: number
        angle: number
        em: number
        ink: number
        lean?: number
        least: number
      },
    ) {
      const e = camera.matrixWorld.elements
      let twist = 0
      if (lean !== undefined) {
        let tilt = wrap(angle + Math.PI / 2 - Math.atan2(e[2], e[0]))
        if (Math.abs(tilt) > Math.PI / 2) tilt = wrap(tilt + Math.PI)
        twist = THREE.MathUtils.clamp(tilt, -lean, lean) - tilt
      }
      const a = angle + twist
      along.set(-Math.sin(a), 0, Math.cos(a)).transformDirection(camera.matrixWorldInverse)
      across.set(Math.cos(a), 0, Math.sin(a)).transformDirection(camera.matrixWorldInverse)
      const grain = this.grain(camera, radius, angle, lens)
      const stretch = this.drawnOut(camera, radius, angle)
      const tall = Math.abs(world.y)
      const flat = Math.hypot(world.x, world.z) || 1
      own.uDepth.value.set((-world.x / flat) * stretch, (-world.z / flat) * stretch)
      own.uPolar.value.set(radius, angle)
      own.uTwist.value = twist
      own.uSize.value.set((em * type.canvas.width) / DRAWN, (em * type.canvas.height) / DRAWN)
      own.uTurn.value.set(Math.sign(along.x) || 1, Math.sign(across.y) || 1)
      const height = grain > 0 ? (em * stretch * tall) / grain : 0
      type.uniforms.uInk.value =
        ink *
        THREE.MathUtils.smoothstep(height, least * 0.95, least * 1.1) *
        (lean === undefined ? THREE.MathUtils.smoothstep(Math.abs(along.x), 0.1, 0.45) : 1)
      type.mesh.visible = type.uniforms.uInk.value > 0.001
    },
    dispose: type.dispose,
  }
}
export type FlatLabel = ReturnType<typeof createFlatLabel>

/** A label that faces the camera, above a thing too small to write on, at a fixed size on the screen. */
export function createTag(shared: SkyUniforms) {
  const own = {
    uMiddle: { value: new THREE.Vector2() },
    uExtent: { value: new THREE.Vector2() },
  }
  const type = createType(
    shared,
    /* glsl */ `
      uniform vec2 uMiddle, uExtent;
      varying vec2 vAt;
      void main() {
        vAt = uv;
        gl_Position = vec4(uMiddle + position.xy * uExtent, 0.0, 1.0);
      }`,
    own,
  )
  type.mesh.material.depthTest = false
  type.uniforms.uTint.value.setRGB(1.25, 1.17, 1.06)
  let written = ''
  const at = new THREE.Vector3()

  return {
    mesh: type.mesh,
    /** Writes `text` above `place`, clear of a thing `clear` CSS pixels in radius there, inside the canvas. */
    show(ctx: FrameContext, text: string, place: THREE.Vector3, clear: number, ink: number) {
      const { pixelRatio, width, height, camera } = ctx
      at.copy(place).project(camera)
      type.uniforms.uInk.value = Math.abs(at.z) > 1 ? 0 : ink
      type.mesh.visible = type.uniforms.uInk.value > 0.001
      if (!type.mesh.visible) return
      const next = `${text} ${pixelRatio}`
      if (next !== written) {
        written = next
        type.write([{ text, size: 1 }], TAG_PIXELS * pixelRatio, 10 * pixelRatio)
      }
      const w = Math.floor(width * pixelRatio)
      const h = Math.floor(height * pixelRatio)
      const { width: across, height: tall } = type.canvas
      const keep = (middle: number, half: number, size: number) =>
        Math.round(Math.max(half, Math.min(size - half, middle)) - half) + half
      const x = keep((at.x * 0.5 + 0.5) * w, across / 2, w)
      const rise = (clear + TAG_GAP) * pixelRatio
      const y = keep((at.y * 0.5 + 0.5) * h + rise + TAG_PIXELS * 0.5 * pixelRatio, tall / 2, h)
      own.uMiddle.value.set((x / w) * 2 - 1, (y / h) * 2 - 1)
      own.uExtent.value.set((across / w) * 2, (tall / h) * 2)
    },
    hide() {
      type.mesh.visible = false
    },
    dispose: type.dispose,
  }
}
