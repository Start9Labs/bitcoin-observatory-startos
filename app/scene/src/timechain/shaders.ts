import { CHAIN_PITCH } from '../contract'
import { EPOCH_BLOCKS, HALVING_BLOCKS } from '../api'
import { INTERVAL_REACH, INTERVAL_UNITS } from './shape'

const COMMON = /* glsl */ `
  uniform float uTime, uPixels, uDpr, uHead, uDim;
  const float TAU = 6.283185307179586;
  const float EPOCH = ${EPOCH_BLOCKS}.0;

  uniform vec4 uEra; // number and emphasis of the halving era in focus, then of the one before
  uniform vec4 uHoverEra; // the same, of the era under the pointer
  float share(vec4 pair, float of) { return of == pair.x ? pair.y : of == pair.z ? pair.w : 0.0; }

  float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }

  /* A point smaller than a pixel is drawn as one pixel and dimmed by the area it lost. */
  float plot(vec3 p, float size, float most) {
    vec4 view = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * view;
    float pixels = size * uPixels / max(0.02, -view.z);
    gl_PointSize = clamp(pixels, 1.0, most * uDpr);
    return min(1.0, pixels * pixels);
  }
`

const SPRITE = /* glsl */ `
  varying vec3 vColor;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = dot(p, p);
    if (r > 1.0) discard;
    gl_FragColor = vec4(vColor * exp(-3.5 * r) * (1.0 - r), 1.0);
  }
`

/* A block a few pixels wide is a soft glow; up close it hardens into a disc with a one-pixel edge. */
export const CHAIN_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying vec2 vDisc; // edge width, hardness
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = dot(p, p);
    if (r > 1.0) discard;
    float soft = exp(-3.5 * r) * (1.0 - r);
    float hard = 0.85 * (1.0 - smoothstep(0.58 - vDisc.x, 0.58 + vDisc.x, sqrt(r))) + 0.15 * soft;
    gl_FragColor = vec4(vColor * mix(soft, hard, vDisc.y), 1.0);
  }
`

export const CHAIN_VERTEX = /* glsl */ `
  attribute vec2 block; // transaction count, interval code
  attribute float marked; // 1 in focus, 2 in focus before that, 3 both
  uniform highp sampler2D uEpochs; // radius, time lit
  uniform float uFront, uFrontWidth, uWave, uWaveGain, uFlash;
  uniform vec4 uFocus; // emphasis and crowding of what is in focus, then of what was before
  uniform vec4 uHover; // height and emphasis of the block under the pointer, then of the one before
  uniform vec3 uEras[6];
  varying vec3 vColor;
  varying vec2 vDisc;
  ${COMMON}

  void main() {
    float h = float(gl_VertexID);
    float epoch = floor(h / EPOCH);
    float angle = (h - epoch * EPOCH) / EPOCH * TAU;
    vec2 turn = texelFetch(uEpochs, ivec2(int(epoch), 0), 0).xy;
    float lit = h <= uFront ? clamp((uTime - turn.y) * 1.5, 0.0, 1.0) : 0.0;

    vec3 normal = vec3(cos(angle), 0.0, sin(angle));
    float reach = (block.y / 65535.0 * ${INTERVAL_REACH.toFixed(2)} - ${INTERVAL_UNITS.toFixed(2)}) * lit;
    vec3 p = normal * (turn.x + reach);
    p.y = (h - uHead) / EPOCH * ${CHAIN_PITCH};

    float behind = max(0.0, uFront - h);
    float tx = block.x;
    float load = 0.12 + 0.18 * log(1.0 + tx) / 8.7 + 0.80 * pow(min(tx / 4000.0, 1.8), 2.0);
    float front = exp(-behind / uFrontWidth);
    float tip = exp(-behind / 1.5);
    float wave = uWaveGain * exp(-pow((behind - uWave) / (140.0 + 0.14 * uWave), 2.0));

    float swell = 1.0 + 0.7 * front + (3.0 + 42.0 * uFlash) * tip;
    float cover = plot(p, mix(0.10, 0.13 * swell, lit), 96.0);

    // Up close, where glows would overlap, a point shrinks to its share of the turn's space.
    float glow = gl_PointSize;
    float room = 0.024 * sqrt(turn.x) * swell * uPixels / max(0.02, -(modelViewMatrix * vec4(p, 1.0)).z);
    gl_PointSize = min(glow, clamp(room, 2.0 * uDpr, 20.0 * uDpr * (1.0 + 5.0 * uFlash * tip)));
    float focus = marked > 2.5 ? 1.0 : marked > 1.5 ? uFocus.z : marked > 0.5 ? uFocus.x : 0.0;
    float crowd = marked > 1.5 && marked < 2.5 ? uFocus.w : uFocus.y;
    float shrunk = glow / gl_PointSize;
    float touched = share(uHover, h);
    gl_PointSize = mix(gl_PointSize, max(6.0 * uDpr, 1.5 * gl_PointSize), touched);
    gl_PointSize = mix(gl_PointSize, max(mix(9.0, 3.5, crowd) * uDpr, mix(2.0, 1.15, crowd) * gl_PointSize), focus);
    vDisc = vec2(1.5 / gl_PointSize, smoothstep(2.5, 6.0, gl_PointSize / uDpr));

    float facing = dot(normal, normalize(cameraPosition - (modelMatrix * vec4(p, 1.0)).xyz));
    float shade = mix(0.35, 1.0, smoothstep(-0.35, 0.45, facing)) * (0.72 + 0.45 * pow(1.0 - abs(facing), 2.0));

    float halvings = floor(h / ${HALVING_BLOCKS}.0);
    float held = lit * share(uEra, halvings);
    float lift = lit * share(uHoverEra, halvings);
    int era = min(int(halvings), 5);
    vec3 color = mix(uEras[era], vec3(1.0, 0.86, 0.66), clamp(0.55 * front + 0.6 * wave, 0.0, 0.9));
    float ignite = 1.0 + 3.0 * lit * (1.0 - lit) * 4.0;
    // It keeps the light it had, held under the bloom threshold so its neighbours stay dark between.
    float light = 1.35 * load * shade * min(shrunk * shrunk, 6.0);
    light = mix(light, 0.72 * (1.0 - exp(-2.0 * light)), smoothstep(2.6, 7.0, glow / uDpr));
    // An era in focus is even enough for its own turns to read, whether its blocks were near empty or full.
    light = mix(light, 0.09 + 0.65 * (1.0 - exp(-1.2 * light)), held);
    color *= light * ignite * (1.0 + 1.6 * front + 2.5 * tip * (1.0 + 2.0 * uFlash) + 7.0 * wave);
    vColor = mix(vec3(0.09, 0.15, 0.27) * turn.x / 9.0 * shade, color, lit) * cover;
    vColor *= (1.0 - 0.77 * uDim * (1.0 - held)) * (1.0 + 0.6 * lift);
    vec3 hue = mix(vec3(0.45, 0.65, 1.0), uEras[era], lit);
    vec3 own = hue / max(hue.r, max(hue.g, hue.b));
    vColor = mix(vColor, 1.1 * mix(own, vec3(1.0), 0.25), touched);
    vColor = mix(vColor, mix(3.2, 0.62, crowd) * mix(own, vec3(1.0), 0.45), focus);

    if (lit == 0.0 && mod(h, 6.0) != 0.0 && focus == 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
`

/** One particle per transaction in the new block, leaving the node and condensing at the tip; the first is the block they become. */
export const FLIGHT_VERTEX = /* glsl */ `
  uniform float uStart, uEnd;
  uniform vec3 uTo;
  varying vec3 vColor;
  ${COMMON}

  void main() {
    float i = float(gl_VertexID);
    float a = hash(i + 1.0), b = hash(i + 17.3), c = hash(i + 91.7);
    float span = uEnd - uStart;
    float t = clamp((uTime - uStart - span * 0.42 * a) / (span * 0.58), 0.0, 1.0);
    float k = t * t * (3.0 - 2.0 * t);

    vec3 side = normalize(vec3(-uTo.z, 0.0, uTo.x));
    vec3 lift = vec3(0.0, 34.0, 0.0);
    vec3 over = uTo * 1.2 + vec3(0.0, 20.0, 0.0) - side * 9.0;
    float m = 1.0 - k;
    vec3 p = 3.0 * m * m * k * lift + 3.0 * m * k * k * over + k * k * k * uTo;
    float spin = TAU * (c + 1.5 * k);
    float wide = 3.4 * sqrt(b) * sin(3.14159265 * min(1.0, k * 1.02));
    p += wide * (cos(spin) * side + sin(spin) * vec3(0.0, 1.0, 0.0));

    float alive = step(0.001, t) * step(uTime, uEnd + 0.05);
    vColor = mix(vec3(1.0, 0.50, 0.12), vec3(1.0, 0.85, 0.62), k) * plot(p, 0.32, 24.0) * 1.5 * alive
      * mix(1.0, 0.01, smoothstep(0.75, 1.0, k)); // thousands of points share the last pixel
    if (gl_VertexID == 0) {
      float gathered = smoothstep(0.5, 1.0, (uTime - uStart) / span);
      vColor = vec3(1.0, 0.86, 0.66) * plot(uTo, 0.4 + 5.6 * gathered, 96.0) * 3.0 * gathered;
    } else if (alive == 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
`

export const FLIGHT_FRAGMENT = SPRITE

export const SPUR_VERTEX = /* glsl */ `
  attribute vec3 spur; // 1 at the tip and 0 at the fork, which spur, its halving era
  uniform vec4 uStale; // spur in focus and its emphasis, spur under the pointer and its emphasis
  varying vec3 vColor;
  ${COMMON}
  void main() {
    float focus = spur.y == uStale.x ? uStale.y : 0.0;
    float touched = spur.y == uStale.z ? uStale.w : 0.0;
    float cover = plot(position, 0.75 * (1.0 + 0.5 * touched + focus), 14.0 + 6.0 * touched + 12.0 * focus);
    float rest = 1.0 - 0.77 * uDim * (1.0 - max(share(uEra, spur.z), focus));
    vColor = mix(vec3(0.42, 0.66, 1.0), vec3(0.8, 0.9, 1.0), focus) * (0.35 + 1.4 * spur.x) * max(cover, 0.35)
      * rest * (1.0 + 0.5 * share(uHoverEra, spur.z) + 0.8 * touched + 1.2 * focus);
  }
`

export const SPUR_LINE_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  void main() { gl_FragColor = vec4(vColor * 0.8, 1.0); }
`
export const SPUR_POINT_FRAGMENT = SPRITE
