import * as THREE from 'three'
import { NETWORKS, type Peer } from '../api'
import { BLOCK_EVENT, NETWORK_COLORS } from '../contract'
import { skyMaterial, type SkyUniforms } from './glsl'
import { createPlace, placePeer, type Place } from './place'

const MAX_PEERS = 1024
const BEAM_SEGMENTS = 48
const MAX_PULSES = 6000
/** Bytes of `tx` traffic one pulse stands for: about one transaction. */
const PULSE_BYTES = 400
/** Pulses a second on one link, each way, past which pulses grow instead of multiplying. */
const MAX_PULSE_RATE = 3
const FADE_SECONDS = 2.5
const NEVER = 1000

interface Link {
  peer: Peer
  at: Float32Array
  color: THREE.Color
  bornAt: number
  /** When the peer left the list; null while it is connected. */
  goneAt: number | null
  flaredAt: number
  traffic: number
  recv: number
  send: number
  nextRecv: number
  nextSend: number
}

/** The arc from the node (s = 0) to a peer (s = 1). */
const ARC = /* glsl */ `
  vec3 arc(vec3 end, float lift, float s) {
    return end * s + vec3(0.0, lift * length(end.xz) * s * (1.0 - s), 0.0);
  }
`
const OUTBOUND_LIFT = 0.62
const INBOUND_LIFT = 0.24
const liftOf = (peer: Peer) => (peer.inbound ? INBOUND_LIFT : OUTBOUND_LIFT)

const travelSeconds = (peer: Peer) => 1.4 + 0.19 * Math.sqrt(peer.pingMs ?? 200)

export function createPeers(shared: SkyUniforms) {
  const links = new Map<number, Link>()
  let { place } = createPlace(null)
  let first = true
  let nextPulse = 0

  const instanced = (size: number) =>
    new THREE.InstancedBufferAttribute(new Float32Array(MAX_PEERS * size), size).setUsage(
      THREE.DynamicDrawUsage,
    )
  const end = instanced(3)
  /** Colour, and the peer's id. */
  const color = instanced(4)
  /** Lift, traffic 0–1, inbound, v1. */
  const linkData = instanced(4)
  /** Reveal 0–1, brightness 0–1, seconds since the flare, seconds since it connected. */
  const live = instanced(4)
  const network = instanced(1)
  const perPeer = [end, color, linkData, live, network]
  const shape = (geometry: THREE.BufferGeometry) => {
    const g = new THREE.InstancedBufferGeometry()
    g.index = geometry.index
    g.setAttribute('position', geometry.getAttribute('position'))
    g.setAttribute('aEnd', end)
    g.setAttribute('aColor', color)
    g.setAttribute('aLink', linkData)
    g.setAttribute('aLive', live)
    g.setAttribute('aNetwork', network)
    g.instanceCount = 0
    return g
  }

  const beams = new THREE.Mesh(
    shape(new THREE.PlaneGeometry(1, 2, BEAM_SEGMENTS, 1).translate(0.5, 0, 0)),
    skyMaterial(
      shared,
      {},
      /* glsl */ `
        attribute vec3 aEnd;
        attribute vec4 aColor, aLink, aLive;
        attribute float aNetwork;
        uniform float uFocusPeer, uHoverPeer;
        varying float vFocus, vRest;
        varying vec3 vColor;
        varying vec4 vLink, vLive;
        varying vec3 vAlong;
        varying float vHalf;
        ${ARC}
        void main() {
          vFocus = max(aColor.a == uFocusPeer ? uFocus : 0.0, aColor.a == uHoverPeer ? 0.75 * uHover : 0.0);
          vRest = lit(aNetwork);
          float s = position.x;
          vec3 at = arc(aEnd, aLink.x, s);
          vec3 view = (modelViewMatrix * vec4(at, 1.0)).xyz;
          vec3 ahead = (modelViewMatrix * vec4(arc(aEnd, aLink.x, s + 0.01), 1.0)).xyz;
          vec3 side = normalize(cross(ahead - view, view));
          float flare = exp(-aLive.z * 1.5);
          float half_ = 0.09 + 0.42 * aLink.y * aLink.y + flare * 1.5;
          float pixel = uDpr * -view.z / uPixels;
          float least = 1.6 * pixel;
          vAlong = vec3(s, position.y, length(aEnd) * s);
          half_ = clamp(half_, mix(least, 4.5 * pixel, vFocus), 7.0 * pixel);
          vHalf = half_ / pixel * uDpr;
          view += side * position.y * half_;
          vColor = aColor.rgb * min(1.0, 0.35 + half_ / least * 0.65);
          vLink = aLink;
          vLive = aLive;
          gl_Position = projectionMatrix * vec4(view, 1.0);
        }`,
      /* glsl */ `
        varying vec3 vColor;
        varying vec4 vLink, vLive;
        varying vec3 vAlong;
        varying float vHalf, vFocus, vRest;
        void shade(inout vec3 light) {
          float s = vAlong.x;
          float inbound = vLink.z;
          float across = max(0.0, 1.0 - vAlong.y * vAlong.y);
          float body = across * across * across;
          float line = disc(abs(vAlong.y), 0.3, vHalf) + 0.12 * body;
          body = mix(body, line, smoothstep(2.5 * uDpr, 5.0 * uDpr, vHalf));
          // The end that opened the connection is the bright one.
          float opener = mix(1.0 - s, s, inbound);
          float glow = 0.10 + 0.34 * opener * opener;
          glow = mix(glow * (0.35 + 0.9 * vLink.y) * vRest, 0.75 + 0.5 * opener, vFocus);
          float dash = smoothstep(0.42, 0.5, abs(fract(vAlong.z / 3.2) - 0.5) * 2.0);
          glow *= mix(1.0, 0.1 + 1.15 * dash, vLink.w);
          glow *= smoothstep(1.0, 16.0, vAlong.z) * vLive.y;
          float reach = mix(s, 1.0 - s, inbound);
          glow *= 1.0 - smoothstep(vLive.x * 1.05 - 0.05, vLive.x * 1.05, reach);

          float since = vLive.z;
          float front = 1.0 - clamp(since / ${BLOCK_EVENT.flare[1].toFixed(2)}, 0.0, 1.0);
          float behind = s - front;
          float comet = behind < 0.0 ? exp(-behind * behind * 4000.0) : exp(-behind * 3.0);
          float flare = comet * exp(-since * 1.6) * smoothstep(0.0, 0.05, since);
          light = vColor * body * glow;
          light += mix(vColor, vec3(1.0, 0.8, 0.55), 0.75) * flare * body * 9.0 * mix(sqrt(vRest), 1.0, vFocus);
        }`,
    ),
  )

  const stars = new THREE.Mesh(
    shape(new THREE.PlaneGeometry(2, 2)),
    skyMaterial(
      shared,
      {},
      /* glsl */ `
        attribute vec3 aEnd;
        attribute vec4 aColor, aLink, aLive;
        attribute float aNetwork;
        uniform float uFocusPeer, uHoverPeer;
        varying float vFocus, vRest;
        varying vec3 vColor;
        varying vec2 vAt;
        varying float vBurst, vAge, vScale;
        void main() {
          vFocus = max(aColor.a == uFocusPeer ? uFocus : 0.0, aColor.a == uHoverPeer ? 0.75 * uHover : 0.0);
          vRest = lit(aNetwork);
          vec3 view = (modelViewMatrix * vec4(aEnd, 1.0)).xyz;
          float flare = exp(-aLive.z * 1.3);
          float birth = exp(-aLive.w * 1.6);
          float wave = shock(length(aEnd.xz));
          float size = 2.6 + 2.6 * aLink.y + 16.0 * flare + 5.0 * birth + 1.6 * wave;
          size = clamp(size, 9.0 * uDpr * -view.z / uPixels, 90.0 * uDpr * -view.z / uPixels);
          size *= 1.0 + 0.5 * vFocus;
          view.xy += position.xy * size;
          vScale = size * uPixels / -view.z;
          vAt = position.xy;
          vBurst = flare * 3.0 + birth * 1.6 + wave;
          vAge = aLive.w;
          vColor = aColor.rgb * mix(aLive.y * mix(vRest, sqrt(vRest), max(flare, wave)), min(1.0, aLive.y * 2.2) * 1.5, vFocus);
          gl_Position = projectionMatrix * vec4(view, 1.0);
        }`,
      /* glsl */ `
        varying vec3 vColor;
        varying vec2 vAt;
        varying float vBurst, vAge, vScale;
        void shade(inout vec3 light) {
          float r = length(vAt);
          float edge = max(0.0, 1.0 - r);
          float near = smoothstep(35.0 * uDpr, 80.0 * uDpr, vScale);
          float core = mix(exp(-r * r * 90.0), 0.7 * disc(r, 0.09, vScale), near);
          float glow = 0.028 / (r * r + 0.03) * edge * edge * mix(1.0, 0.22, near);
          // Close up, a hairline ring sets a peer apart from the stars around it.
          float hair = disc(abs(r - 0.2), 0.6 * uDpr / vScale, vScale) * near * 0.7;
          vec2 a = abs(vAt);
          float spikes = (exp(-a.x * 42.0) + exp(-a.y * 42.0)) * edge * edge * edge * 0.22;
          float ring = exp(-pow((r - min(0.9, vAge * 0.9)) * 22.0, 2.0)) * exp(-vAge * 2.0);
          light = vColor * (glow + spikes * (1.0 - 0.6 * near) + ring + hair) * (1.0 + vBurst);
          light += mix(vColor, vec3(dot(vColor, vec3(0.5))), 0.6) * core * (2.4 + vBurst * 2.0);
        }`,
    ),
  )

  /** Where the pulse's peer stands, and its id. */
  const pulseEnd = new THREE.BufferAttribute(new Float32Array(MAX_PULSES * 4), 4)
  /** Colour, and the lift of the pulse's arc. */
  const pulseColor = new THREE.BufferAttribute(new Float32Array(MAX_PULSES * 4), 4)
  /** Birth, seconds to travel, 1 toward the node or 0 away from it, size. */
  const pulseLife = new THREE.BufferAttribute(new Float32Array(MAX_PULSES * 4), 4)
  const pulseNetwork = new THREE.BufferAttribute(new Float32Array(MAX_PULSES), 1)
  const pulseData = [pulseEnd, pulseColor, pulseLife, pulseNetwork]
  for (const attribute of pulseData) attribute.setUsage(THREE.DynamicDrawUsage)
  const clock = { value: 0 }
  const pulses = new THREE.Points(
    new THREE.BufferGeometry()
      .setAttribute('position', pulseEnd)
      .setAttribute('at', pulseEnd)
      .setAttribute('aColor', pulseColor)
      .setAttribute('aLife', pulseLife)
      .setAttribute('aNetwork', pulseNetwork),
    skyMaterial(
      shared,
      { uClock: clock },
      /* glsl */ `
        uniform float uClock;
        uniform float uFocusPeer, uHoverPeer;
        attribute vec4 at, aColor, aLife;
        attribute float aNetwork;
        varying vec3 vLight;
        varying float vScale;
        ${ARC}
        void main() {
          float t = (uClock - aLife.x) / max(aLife.y, 0.001);
          if (t < 0.0 || t > 1.0) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            gl_PointSize = 1.0;
            return;
          }
          vec4 view = modelViewMatrix * vec4(arc(at.xyz, aColor.a, mix(t, 1.0 - t, aLife.z)), 1.0);
          gl_Position = projectionMatrix * view;
          gl_PointSize = clamp(0.9 * aLife.w * uPixels / -view.z, 3.6 * uDpr, 26.0 * uDpr);
          vScale = gl_PointSize * 0.5;
          float ends = smoothstep(0.0, 0.05, t) * smoothstep(1.0, 0.96, t);
          vLight = mix(aColor.rgb, vec3(1.0), aLife.z * 0.3) * ends * mix(0.55, 1.25, aLife.z) * mix(pow(lit(aNetwork), 1.5), 1.6, max(at.w == uFocusPeer ? uFocus : 0.0, at.w == uHoverPeer ? 0.75 * uHover : 0.0));
        }`,
      /* glsl */ `
        varying vec3 vLight;
        varying float vScale;
        void shade(inout vec3 light) {
          vec2 q = gl_PointCoord * 2.0 - 1.0;
          float r2 = dot(q, q);
          float near = smoothstep(3.5 * uDpr, 8.0 * uDpr, vScale);
          light = vLight * (mix(exp(-r2 * 14.0) * 1.6, 1.2 * disc(sqrt(r2), 0.3, vScale), near) + mix(0.25, 0.08, near) * pow(max(0.0, 1.0 - r2), 3.0));
        }`,
    ),
  )
  for (const object of [beams, stars, pulses]) object.frustumCulled = false

  const emit = (link: Link, birth: number, inward: boolean, size: number) => {
    pulseEnd.setXYZW(nextPulse, link.at[0], link.at[1], link.at[2], link.peer.id)
    pulseColor.setXYZW(nextPulse, link.color.r, link.color.g, link.color.b, liftOf(link.peer))
    pulseLife.setXYZW(nextPulse, birth, travelSeconds(link.peer), inward ? 1 : 0, size)
    pulseNetwork.setX(nextPulse, NETWORKS.indexOf(link.peer.network))
    nextPulse = (nextPulse + 1) % MAX_PULSES
    for (const attribute of pulseData) attribute.needsUpdate = true
  }
  const pulseRate = (bytes: number) => Math.min(MAX_PULSE_RATE, bytes / PULSE_BYTES)
  const pulseSize = (bytes: number) => Math.cbrt(Math.max(1, bytes / PULSE_BYTES / MAX_PULSE_RATE))
  /** Exponential gaps: transactions arrive at random, not on a beat. */
  const gap = () => -Math.log(1 - Math.random())

  const stillPulses = () => {
    pulseLife.array.fill(0)
    nextPulse = 0
    for (const link of links.values())
      for (const inward of [true, false]) {
        const bytes = inward ? link.peer.txRecvRate : link.peer.txSendRate
        const seconds = travelSeconds(link.peer)
        const count = Math.round(pulseRate(bytes) * seconds)
        for (let i = 0; i < count; i++)
          emit(link, clock.value - ((i + 0.5) / count) * seconds, inward, pulseSize(bytes))
      }
    pulseLife.needsUpdate = true
  }

  return {
    objects: [beams, pulses, stars] as THREE.Object3D[],
    links,
    /** Sum over peers of transaction bytes a second coming in, eased. */
    inflow: 0,
    setPlace(next: Place) {
      place = next
      for (const link of links.values()) placePeer(link.peer, next, link.at)
    },
    setPeers(peers: Peer[], time: number, still: boolean) {
      const present = new Set(peers.map((p) => p.id))
      for (const [id, link] of links)
        if (!present.has(id)) {
          if (still) links.delete(id)
          else link.goneAt ??= time
        }
      peers.forEach((peer, i) => {
        const known = links.get(peer.id)
        if (known) {
          known.peer = peer
          known.goneAt = null
          return
        }
        const link: Link = {
          peer,
          at: new Float32Array(3),
          color: new THREE.Color(NETWORK_COLORS[NETWORKS.indexOf(peer.network)]),
          bornAt: first ? time + 0.4 + (i / peers.length) * 1.6 : time,
          goneAt: null,
          flaredAt: -NEVER,
          traffic: 0,
          recv: 0,
          send: 0,
          nextRecv: gap(),
          nextSend: gap(),
        }
        placePeer(peer, place, link.at)
        links.set(peer.id, link)
      })
      if (peers.length) first = false
      if (still) stillPulses()
    },
    flare(id: number, time: number) {
      const link = links.get(id)
      if (link) link.flaredAt = time
    },
    update(time: number, dt: number, still: boolean) {
      clock.value += dt
      if (clock.value > 1000) {
        clock.value -= 1000
        for (let i = 0; i < MAX_PULSES; i++) pulseLife.setX(i, pulseLife.getX(i) - 1000)
        pulseLife.needsUpdate = true
      }
      const ease = still ? 1 : 1 - Math.exp(-dt * 1.4)
      let inflow = 0
      let i = 0
      for (const link of links.values()) {
        const { peer } = link
        const gone = link.goneAt === null ? 0 : (time - link.goneAt) / FADE_SECONDS
        if (gone >= 1) {
          links.delete(peer.id)
          continue
        }
        const traffic = Math.min(
          1,
          Math.max(0, Math.log10(1 + peer.sendRate + peer.recvRate) - 1.5) / 3.2,
        )
        link.traffic += (traffic - link.traffic) * ease
        link.recv += (peer.txRecvRate - link.recv) * ease
        link.send += (peer.txSendRate - link.send) * ease
        inflow += link.recv
        const age = still ? NEVER : time - link.bornAt
        if (!still && age > 1 && link.goneAt === null) {
          link.nextRecv -= pulseRate(link.recv) * dt
          if (link.nextRecv < 0) {
            emit(link, clock.value, true, pulseSize(link.recv))
            link.nextRecv = gap()
          }
          link.nextSend -= pulseRate(link.send) * dt
          if (link.nextSend < 0) {
            emit(link, clock.value, false, pulseSize(link.send))
            link.nextSend = gap()
          }
        }
        if (i === MAX_PEERS) continue
        const reveal = Math.min(1, Math.max(0, age / 1.1))
        const quiet = peer.connectionType === 'block-relay-only' ? 0.45 : 1
        end.setXYZ(i, link.at[0], link.at[1], link.at[2])
        color.setXYZW(i, link.color.r, link.color.g, link.color.b, peer.id)
        network.setX(i, NETWORKS.indexOf(peer.network))
        linkData.setXYZW(i, liftOf(peer), link.traffic * quiet, peer.inbound ? 1 : 0, peer.transport === 'v1' ? 1 : 0)
        live.setXYZW(
          i,
          1 - (1 - reveal) ** 2,
          age < 0 ? 0 : (1 - gone) ** 2 * quiet,
          Math.min(NEVER, time - link.flaredAt),
          Math.max(0, Math.min(NEVER, age)),
        )
        i++
      }
      this.inflow = inflow
      beams.geometry.instanceCount = stars.geometry.instanceCount = i
      for (const attribute of perPeer) attribute.needsUpdate = true
    },
    dispose() {
      for (const object of [beams, stars, pulses]) {
        object.removeFromParent()
        object.geometry.dispose()
        object.material.dispose()
      }
    },
  }
}
