import * as THREE from 'three'
import { BITCOIN_COLOR, HALO_RADIUS } from '../contract'
import { skyMaterial, type SkyUniforms } from './glsl'

const MAX_MOTES = 9000
/** The outermost shell of motes. */
export const CLOUD_RADIUS = HALO_RADIUS - 0.3

/** The node at the origin, and its mempool as the cloud around it. */
export function createNode(shared: SkyUniforms) {
  const own = {
    uColor: { value: new THREE.Color(BITCOIN_COLOR) },
    /** Transactions coming in, 0–1. */
    uBusy: { value: 0 },
    uFlash: { value: 0 },
    uMotes: { value: 0 },
    uSpin: { value: 0 },
    uChurn: { value: 0 },
    /** 0 at rest, 1 when the halo has fallen into the node. */
    uCollapse: { value: 0 },
    uGrow: { value: 1 },
  }
  const node = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    skyMaterial(
      shared,
      own,
      /* glsl */ `
        uniform float uFlash;
        varying vec2 vAt;
        varying float vReach, vScale, vNear;
        void main() {
          vec3 view = (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          vAt = position.xy;
          // Shrinks as the camera nears, so the halo is seen around it and not through its glare.
          float scale = clamp(-view.z / 130.0, 0.3, 1.4);
          vReach = 18.0 + uFlash * 26.0;
          vScale = scale * uPixels / -view.z;
          vNear = 1.0 - smoothstep(25.0, 110.0, -view.z);
          view.xy += position.xy * vReach * scale;
          gl_Position = projectionMatrix * vec4(view, 1.0);
        }`,
      /* glsl */ `
        uniform vec3 uColor;
        uniform float uBusy, uFlash, uFocusNode, uFocusMempool, uHoverNode, uHoverMempool;
        varying vec2 vAt;
        varying float vReach, vScale, vNear;
        void shade(inout vec3 light) {
          float world = length(vAt) * vReach;
          float edge = max(0.0, 1.0 - length(vAt));
          float limb = sqrt(max(0.0, 1.0 - world * world / 1.44));
          float heart = mix(exp(-world * world * 2.6), disc(world, 1.2, vScale) * (0.25 + 0.3 * limb), vNear);
          float corona = 0.6 / (world * world + 0.7) * edge * edge * mix(1.0, 0.35, vNear);
          vec2 a = abs(vAt) * vReach;
          float spikes = (exp(-a.x * 7.0) * exp(-a.y * 0.3) + exp(-a.y * 7.0) * exp(-a.x * 0.3)) * edge * edge * 0.3;
          light = vec3(1.0, 0.86, 0.66) * heart * 2.2;
          light += uColor * (corona * (1.0 + 0.7 * uBusy) + spikes);
          float gain = uFocusNode == 1.0 ? 1.35 : uFocusMempool == 1.0 ? 0.8 : uRest;
          gain = mix(uRest, gain, uFocus) + (uHoverNode == 1.0 ? 0.6 * uHover : 0.0);
          light *= mix(gain, 1.0 + uFlash * 3.0, uFlash);
        }`,
    ),
  )

  const seeds = new Float32Array(MAX_MOTES * 4)
  let state = 1
  for (let i = 0; i < seeds.length; i++) seeds[i] = (state = (state * 48271) % 2147483647) / 2147483647
  const halo = new THREE.Points(
    new THREE.BufferGeometry()
      .setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_MOTES * 3), 3))
      .setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4)),
    skyMaterial(
      shared,
      own,
      /* glsl */ `
        uniform vec3 uColor;
        uniform float uBusy, uMotes, uSpin, uChurn, uCollapse, uGrow, uFocusNode, uFocusMempool, uHoverNode, uHoverMempool;
        attribute vec4 aSeed;
        varying vec3 vLight;
        varying float vScale;
        void main() {
          float shell = 1.3 + ${(CLOUD_RADIUS - 1.3).toFixed(2)} * pow(aSeed.x, 0.8);
          // Eighths of a turn: uSpin wraps at eight turns.
          float turn = floor(mix(16.0, 3.0, aSeed.x)) / 8.0;
          float fall = 1.0 - uCollapse;
          float angle = 6.2831853 * aSeed.y + uSpin * turn + uCollapse * uCollapse * (3.0 + 5.0 * aSeed.w);
          float tilt = asin(aSeed.z * 2.0 - 1.0) * 0.62;
          float churn = sin(uChurn * floor(1.0 + 4.0 * aSeed.w) + 40.0 * aSeed.y);
          float r = shell * (1.0 + churn * (0.03 + 0.2 * uBusy) * (1.0 - 0.6 * aSeed.x));
          tilt += 0.35 * uBusy * sin(uChurn * floor(1.0 + 3.0 * aSeed.z) + 55.0 * aSeed.w);
          r = min(r, ${HALO_RADIUS.toFixed(1)}) * mix(0.02, 1.0, fall * uGrow);
          vec3 p = r * vec3(cos(angle) * cos(tilt), sin(tilt), sin(angle) * cos(tilt));
          vec4 view = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * view;
          float size = (0.07 + 0.09 * aSeed.w * aSeed.w) * uPixels / -view.z;
          gl_PointSize = max(tame(size, 4.0 * uDpr), 1.6 * uDpr);
          vScale = gl_PointSize * 0.5;
          float thin = clamp(size / (1.6 * uDpr), 0.14, 1.0);
          float there = smoothstep(0.0, 60.0, uMotes - float(gl_VertexID));
          vLight = mix(mix(uColor, vec3(1.0, 0.8, 0.5), aSeed.w * 0.6), uColor * vec3(1.0, 0.6, 0.35), aSeed.x * 0.7);
          vLight *= there * (0.16 + 0.55 * uCollapse) * uGrow * thin;
          float gain = uFocusMempool == 1.0 ? 2.6 : uFocusNode == 1.0 ? 1.4 : uRest;
          gain = mix(uRest, gain, uFocus) + (uHoverMempool == 1.0 ? 1.1 * uHover * (1.0 - (uFocusMempool == 1.0 ? uFocus : 0.0)) : 0.0);
          vLight *= max(gain, uCollapse);
        }`,
      /* glsl */ `
        varying vec3 vLight;
        varying float vScale;
        void shade(inout vec3 light) {
          vec2 q = gl_PointCoord * 2.0 - 1.0;
          float soft = max(0.0, 1.0 - dot(q, q));
          float near = smoothstep(1.2 * uDpr, 2.5 * uDpr, vScale);
          light = vLight * mix(soft * soft * 1.6, 1.5 * disc(length(q), 0.7, vScale), near);
        }`,
    ),
  )
  node.frustumCulled = halo.frustumCulled = false

  return {
    objects: [halo, node] as THREE.Object3D[],
    uniforms: own,
    /** How far the cloud reaches now: nothing while a block has pulled it in. */
    reach: () => (own.uMotes.value < 1 ? 0 : CLOUD_RADIUS * (1 - own.uCollapse.value) * own.uGrow.value),
    motesFor: (txCount: number) => MAX_MOTES * Math.min(1, Math.log10(1 + txCount) / 5.7) ** 3,
    update(dt: number) {
      halo.geometry.setDrawRange(0, Math.min(MAX_MOTES, Math.ceil(own.uMotes.value)))
      own.uSpin.value = (own.uSpin.value + dt * (0.16 + 0.5 * own.uBusy.value)) % (16 * Math.PI)
      own.uChurn.value = (own.uChurn.value + dt * (0.25 + 1.6 * own.uBusy.value)) % (2 * Math.PI)
    },
    dispose() {
      for (const object of [halo, node]) {
        object.removeFromParent()
        object.geometry.dispose()
        object.material.dispose()
      }
    },
  }
}
