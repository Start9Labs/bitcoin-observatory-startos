import * as THREE from 'three'
import { NEBULA_OUTER_RADIUS, NETWORK_COLORS, SKY_INNER_RADIUS, SKY_OUTER_RADIUS } from '../contract'
import type { AddrsData } from '../feed'
import { skyMaterial, type SkyUniforms } from './glsl'
import { ARC_GAP, NEBULA_MID, type Arc, type Place } from './place'

const HAZE_CELLS = 384
const HAZE_HALF = NEBULA_OUTER_RADIUS + 14
const DAY = 86400

/** The IPv4 map is its whole disc; a nebula is the smallest sphere around its stars, by Badoiu and Clarkson's walk. */
function regionsOf(addrs: AddrsData, position: Float32Array) {
  const members = NETWORK_COLORS.map((): number[] => [])
  for (let i = 0; i < addrs.count; i++) members[addrs.network[i]].push(i * 3)
  return members.map((own, network) => {
    if (network === 0) return new THREE.Sphere(new THREE.Vector3(), SKY_OUTER_RADIUS)
    if (!own.length) return undefined
    const center = new THREE.Vector3().fromArray(position, own[0])
    let radius = 0
    for (let step = 1; step <= 60; step++) {
      let far = own[0]
      radius = 0
      for (const o of own) {
        const d = Math.hypot(position[o] - center.x, position[o + 1] - center.y, position[o + 2] - center.z)
        if (d > radius) {
          radius = d
          far = o
        }
      }
      if (step === 60) break
      center.x += (position[far] - center.x) / (step + 1)
      center.y += (position[far + 1] - center.y) / (step + 1)
      center.z += (position[far + 2] - center.z) / (step + 1)
    }
    return new THREE.Sphere(center, radius)
  })
}

/** Every address the node knows, and the diffuse light of the same stars where they crowd. */
export function createStars(shared: SkyUniforms) {
  const colors = NETWORK_COLORS.map((hex) => new THREE.Color(hex))
  const stars = new THREE.Points(
    new THREE.BufferGeometry(),
    skyMaterial(
      shared,
      { uColors: { value: colors } },
      /* glsl */ `
        uniform vec3 uColors[${NETWORK_COLORS.length}];
        /** Network, how recently seen, how crowded its patch of sky is. */
        attribute vec3 aStar;
        uniform float uFocusStar, uHoverStar;
        varying vec3 vLight;
        varying float vNear, vScale;
        void main() {
          vec3 color = uColors[int(aStar.x + 0.5)];
          float fresh = aStar.y / 255.0;
          float focus = float(gl_VertexID) == uFocusStar ? uFocus : 0.0;
          float hover = float(gl_VertexID) == uHoverStar ? 0.6 * uHover : 0.0;
          float wave = shock(length(position.xz));
          vec3 p = position;
          p.y += (1.0 - focus) * wave * 2.2 * min(1.0, distance(cameraPosition, position) / 120.0);
          vec4 view = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * view;
          float phase = fract(sin(dot(position.xz, vec2(12.9898, 78.233))) * 43758.5453);
          // Whole cycles per 4096 s, where uTime wraps.
          float shimmer = sin(6.2831853 * (uTime * floor(900.0 + 900.0 * phase) / 4096.0 + phase));
          float size = (0.13 + 0.22 * fresh + 0.45 * wave) * uPixels / -view.z;
          float least = 1.7 * uDpr;
          float drawn = max(tame(size * 2.2, 8.0 * uDpr), least);
          drawn = mix(drawn, max(drawn * 1.5, 38.0 * uDpr), max(focus, hover));
          gl_PointSize = drawn;
          vScale = drawn * 0.5;
          vNear = smoothstep(4.0 * uDpr, 11.0 * uDpr, drawn);
          float light = 0.05 + 0.62 * fresh * fresh * (1.0 + 0.35 * shimmer) + 0.1 * fresh;
          light = max(light, 0.2 * vNear);
          // Crowded stars share their light until the camera is near enough to tell them apart.
          float crowd = exp2(aStar.z / 24.0) - 1.0;
          float merged = 1.0 - smoothstep(0.05, 0.6, uPixels / uDpr / -view.z / 100.0);
          float share = 1.0 / (1.0 + 0.09 * crowd * mix(0.04, 1.0, merged));
          // In a sparse network's focus its few stars have to carry the picture.
          if (aStar.x == uFocusNetwork) light *= 1.0 + uFocus * (aStar.x == 0.0 ? 0.25 : 1.2) / (1.0 + 0.15 * crowd);
          vLight = mix(color, vec3(1.0, 0.72, 0.42), min(0.6, wave * 0.6)) * (light * share * lit(aStar.x) + sqrt(lit(aStar.x)) * wave * 0.6 / (1.0 + 0.09 * crowd * mix(0.4, 1.0, merged)));
          vLight += vec3(light * fresh * fresh * 0.12 * share * lit(aStar.x));
          vLight = mix(vLight, mix(color, vec3(1.0), 0.45) * 1.3, max(focus, hover));
        }`,
      /* glsl */ `
        varying vec3 vLight;
        varying float vNear, vScale;
        void shade(inout vec3 light) {
          vec2 q = gl_PointCoord * 2.0 - 1.0;
          float r2 = dot(q, q);
          float far = max(0.0, 1.0 - r2);
          float near = disc(sqrt(r2), 0.26, vScale) * 1.4 + 0.07 * far * far * far;
          light = vLight * mix(far, near, vNear);
        }`,
    ),
  )
  const haze = new THREE.Mesh(
    new THREE.PlaneGeometry(HAZE_HALF * 2, HAZE_HALF * 2).rotateX(Math.PI / 2),
    skyMaterial(
      shared,
      { uDensity: { value: null }, uHoverColor: { value: new THREE.Color() }, uFocusArc: { value: new THREE.Vector3() }, uHoverArc: { value: new THREE.Vector3() } },
      /* glsl */ `
        varying vec2 vAt;
        void main() {
          vAt = position.xz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      /* glsl */ `
        uniform sampler2D uDensity;
        uniform vec3 uHoverColor;
        /** Middle and half width, in radians, and half depth of the nebula in focus and of the one under the pointer. */
        uniform vec3 uFocusArc, uHoverArc;
        varying vec2 vAt;
        // The /8 boundaries of the IPv4 map: a 16 by 16 grid, by the inverse of the mapping in place.ts.
        float grid() {
          float r = length(vAt);
          float disc = sqrt(max(0.0, (r * r - ${(SKY_INNER_RADIUS ** 2).toFixed(1)}) / ${(SKY_OUTER_RADIUS ** 2 - SKY_INNER_RADIUS ** 2).toFixed(1)}));
          vec2 a = abs(vAt);
          vec2 square = disc * vec2(1.0, atan(min(a.x, a.y), max(a.x, a.y)) * 1.2732395);
          vec2 cell = square * 8.0;
          vec2 off = abs(cell - floor(cell + 0.5)) / max(fwidth(cell), 1e-4);
          vec2 line = max(vec2(0.0), 1.0 - off / uDpr);
          return max(line.x, line.y) * step(0.001, disc) * step(disc, 1.004);
        }
        // How far a point is inside a network's region.
        float inside(float network, vec3 arc, float r) {
          float band = smoothstep(100.0, 116.0, r);
          float within = smoothstep(cos(arc.y + 0.05), cos(arc.y - 0.05), dot(vAt, vec2(cos(arc.x), sin(arc.x))) / max(r, 1.0));
          float depth = 1.0 - smoothstep(arc.z, arc.z + 10.0, abs(r - ${NEBULA_MID.toFixed(1)}));
          return network == 0.0 ? 1.0 - band : band * within * depth;
        }
        void shade(inout vec3 light) {
          vec3 d = texture2D(uDensity, vAt / ${(HAZE_HALF * 2).toFixed(1)} + 0.5).rgb;
          float r = length(vAt);
          float focus = uFocusNetwork < 0.0 ? 0.0 : uFocus * inside(uFocusNetwork, uFocusArc, r);
          float hover = uHoverNetwork < 0.0 ? 0.0 : uHover * inside(uHoverNetwork, uHoverArc, r);
          float rest = mix(uRest, 1.2, focus) + 0.8 * hover * (1.0 - focus);
          float wave = shock(r) * smoothstep(${HAZE_HALF.toFixed(1)}, 130.0, r);
          // The haze stands for stars too far to tell apart, so it clears where they are resolved.
          float unresolved = smoothstep(20.0, 150.0, distance(cameraPosition, vec3(vAt.x, 0.0, vAt.y)));
          wave *= sqrt(rest);
          light = d * unresolved * (0.03 * rest + 0.1 * wave) + vec3(0.012, 0.0055, 0.0016) * wave;
          float front = (uShock - r) / 1.3;
          light += vec3(0.16, 0.075, 0.022) * uShockPower * sqrt(rest) * exp(-front * front) * smoothstep(${HAZE_HALF.toFixed(1)}, 120.0, r);
          light += vec3(1.0, 0.62, 0.28) * grid() * (0.004 * rest + 0.012 * max(uFocusNetwork == 0.0 ? uFocus : 0.0, uHoverNetwork == 0.0 ? uHover : 0.0) + 0.16 * wave);
          // The whole region answers the pointer, its empty parts too.
          light += uHoverColor * hover * (1.0 - focus) * 0.007 * smoothstep(${SKY_INNER_RADIUS.toFixed(1)}, ${(SKY_INNER_RADIUS + 3).toFixed(1)}, r);
          // One step of dither: the haze is dark enough for 8-bit banding to show.
          light += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 900.0 * step(0.0004, light.r + light.g + light.b);
          light = max(light, 0.0);
        }`,
    ),
  )
  stars.frustumCulled = haze.frustumCulled = false
  haze.renderOrder = -1
  stars.visible = haze.visible = false
  return {
    objects: [haze, stars] as THREE.Object3D[],
    /** World positions in `addrs.bin` order, and the `aStar` attribute. */
    positions: new Float32Array(0),
    looks: new Uint8Array(0),
    /** The sphere around every star of each network, by network; none for one with no stars. */
    regions: [] as (THREE.Sphere | undefined)[],
    /** Addresses on each network. */
    counts: [] as number[],
    /** Tells the haze which nebulae are in focus and under the pointer, by network. */
    aim(arcs: Arc[], focus: number, hover: number) {
      const { uFocusArc, uHoverArc, uHoverColor } = haze.material.uniforms
      if (arcs[focus]) uFocusArc.value.set(arcs[focus].middle, Math.min(Math.PI, arcs[focus].width / 2 + ARC_GAP / 2), arcs[focus].half)
      if (arcs[hover]) uHoverArc.value.set(arcs[hover].middle, Math.min(Math.PI, arcs[hover].width / 2 + ARC_GAP / 2), arcs[hover].half)
      if (colors[hover]) uHoverColor.value.copy(colors[hover])
    },
    load(addrs: AddrsData, place: Place) {
      const position = new Float32Array(addrs.count * 3)
      const star = new Uint8Array(addrs.count * 4)
      const cells = new Uint32Array(addrs.count)
      const crowd = new Uint16Array(HAZE_CELLS * HAZE_CELLS)
      let density = new Float32Array(HAZE_CELLS * HAZE_CELLS * 4)
      const now = Date.now() / 1000
      for (let i = 0; i < addrs.count; i++) {
        place(addrs.network[i], addrs.addr, i * 16, position, i * 3)
        const fresh = 1 / (1 + Math.max(0, now - addrs.lastSeen[i]) / (2 * DAY))
        const color = colors[addrs.network[i]]
        star[i * 4] = addrs.network[i]
        star[i * 4 + 1] = fresh * 255
        const x = Math.floor((position[i * 3] / HAZE_HALF / 2 + 0.5) * HAZE_CELLS)
        const z = Math.floor((position[i * 3 + 2] / HAZE_HALF / 2 + 0.5) * HAZE_CELLS)
        const cell = (z * HAZE_CELLS + x) * 4
        cells[i] = z * HAZE_CELLS + x
        crowd[cells[i]]++
        density[cell] += color.r * (0.3 + fresh)
        density[cell + 1] += color.g * (0.3 + fresh)
        density[cell + 2] += color.b * (0.3 + fresh)
      }
      for (let i = 0; i < addrs.count; i++)
        star[i * 4 + 2] = Math.min(255, Math.log2(crowd[cells[i]]) * 24)
      for (const radius of [1, 2, 3, 4, 5])
        for (const step of [4, HAZE_CELLS * 4]) {
          const blurred = new Float32Array(density.length)
          const behind = (radius + 1) * step
          const ahead = radius * step
          for (let line = 0; line < step; line++) {
            let sum = 0
            for (let i = line - ahead; i < density.length; i += step) {
              if (i + ahead < density.length) sum += density[i + ahead]
              if (i >= behind) sum -= density[i - behind]
              if (i >= 0) blurred[i] = Math.max(0, sum) / (2 * radius + 1)
            }
          }
          density = blurred
        }
      const texture = new THREE.DataTexture(
        Uint16Array.from(density, (d) => THREE.DataUtils.toHalfFloat(d)),
        HAZE_CELLS,
        HAZE_CELLS,
        THREE.RGBAFormat,
        THREE.HalfFloatType,
      )
      texture.minFilter = texture.magFilter = THREE.LinearFilter
      texture.needsUpdate = true
      haze.material.uniforms.uDensity.value?.dispose()
      haze.material.uniforms.uDensity.value = texture

      stars.geometry.dispose()
      stars.geometry = new THREE.BufferGeometry()
        .setAttribute('position', new THREE.BufferAttribute(position, 3))
        .setAttribute('aStar', new THREE.BufferAttribute(star, 4))
      stars.visible = haze.visible = true
      this.positions = position
      this.regions = regionsOf(addrs, position)
      this.counts = colors.map(() => 0)
      for (const network of addrs.network) this.counts[network]++
      this.looks = star
    },
    dispose() {
      haze.material.uniforms.uDensity.value?.dispose()
      for (const object of [stars, haze]) {
        object.removeFromParent()
        object.geometry.dispose()
        object.material.dispose()
      }
    },
  }
}
