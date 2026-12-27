import * as THREE from 'three'

/** Brightness of the whole sky: the one number to change when the bloom pass does. */
export const SKY_GAIN = 1

/** Shared by every material in the layer, by reference. */
export const createUniforms = () => ({
  uTime: { value: 0 },
  /** Device pixels covered by one world unit at a distance of one. */
  uPixels: { value: 1 },
  uDpr: { value: 1 },
  uShock: { value: -1000 },
  uShockPower: { value: 0 },
  /** Brightness of whatever is not in focus: 1 while nothing is. */
  uRest: { value: 1 },
  /** How far the thing in focus has come forward, 0–1, and which it is: -1 for none of that kind. */
  uFocus: { value: 0 },
  uFocusPeer: { value: -1 },
  uFocusStar: { value: -1 },
  uFocusNode: { value: -1 },
  uFocusMempool: { value: -1 },
  /** Index into `NETWORKS`. */
  uFocusNetwork: { value: -1 },
  /** The same for the thing under the pointer, which lifts and dims nothing. */
  uHover: { value: 0 },
  uHoverPeer: { value: -1 },
  uHoverStar: { value: -1 },
  uHoverNode: { value: -1 },
  uHoverMempool: { value: -1 },
  uHoverNetwork: { value: -1 },
})
export type SkyUniforms = ReturnType<typeof createUniforms>

const COMMON = /* glsl */ `
  uniform float uTime, uPixels, uDpr, uShock, uShockPower, uRest, uFocus, uFocusNetwork, uHover, uHoverNetwork;
  // Brightness of a star, peer or pulse on a network, before any emphasis of its own.
  float lit(float network) {
    float focus = network == uFocusNetwork ? uFocus : 0.0;
    return mix(uRest, 1.2, focus) + (network == uHoverNetwork ? 0.5 * uHover * (1.0 - focus) : 0.0);
  }
  float shock(float r) {
    float d = uShock - r;
    return uShockPower * (d < 0.0 ? exp(-d * d * 0.35) : exp(-d * 0.085));
  }
  // Past knee pixels a sprite grows slower than perspective, so close-up neighbours stay apart.
  float tame(float pixels, float knee) {
    return pixels < knee ? pixels : knee * pow(pixels / knee, 0.45);
  }
  // A disc with a one-pixel edge; scale is device pixels per unit of r.
  float disc(float r, float radius, float scale) {
    return clamp((radius - r) * scale + 0.5, 0.0, 1.0);
  }
`

export function skyMaterial(
  shared: SkyUniforms,
  own: Record<string, THREE.IUniform>,
  vertex: string,
  fragment: string,
) {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, ...own },
    vertexShader: COMMON + vertex,
    fragmentShader: `
      ${COMMON}
      void main() {
        vec3 light = vec3(0.0);
        shade(light);
        gl_FragColor = vec4(light * ${SKY_GAIN.toFixed(3)}, veil);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`.replace('void main', `float veil = 1.0;\n${fragment}\nvoid main`),
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
  })
}
