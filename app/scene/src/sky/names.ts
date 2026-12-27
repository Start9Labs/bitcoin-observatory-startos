import type * as THREE from 'three'
import type { Network } from '../api'
import { NETWORK_COLORS, SKY_OUTER_RADIUS } from '../contract'
import { createFlatLabel, facing, wrap } from './label'
import type { SkyUniforms } from './glsl'
import { NEBULA_MID, type Arc } from './place'

const NAMES: Record<Network, string> = {
  ipv4: 'IPv4',
  ipv6: 'IPv6',
  onion: 'Tor',
  i2p: 'I2P',
  cjdns: 'CJDNS',
}
/** CSS pixels the type of a sector's name aims for, and the most world units it may take to get there. */
const NAME_PIXELS = 21
const NAME_EM = 9
/** The parts of the IPv4 map no node can use that are large enough to write on, by the middle place.ts gives each. */
const GAPS = [
  { lines: [{ text: '224 – 255', size: 1.25 }, { text: 'multicast and reserved', size: 1 }], radius: 77, angle: -1.03, em: 5.6 },
  { lines: [{ text: '0 · reserved', size: 1 }], radius: 94, angle: -2.356, em: 3 },
  { lines: [{ text: '10 · private', size: 1 }], radius: 58.5, angle: -2.356, em: 3 },
]

/** What a hovered sector is called, written on the plane beside it, and the names of the gaps in the IPv4 map. */
export function createNames(shared: SkyUniforms) {
  const name = createFlatLabel(shared)
  const gaps = GAPS.map((gap) => {
    const label = createFlatLabel(shared)
    label.write(...gap.lines)
    return { ...gap, label }
  })
  /** The place in `places` the name has taken, kept while it fits. */
  let taken = 0
  let text = ''

  return {
    meshes: [name.mesh, ...gaps.map((gap) => gap.label.mesh)],
    write(network: Network, index: number, count: number) {
      text = `${NAMES[network]} · ${count.toLocaleString()} ${count === 1 ? 'address' : 'addresses'}`
      name.write({ text, size: 1 })
      name.tint.set(NETWORK_COLORS[index]).lerp({ r: 1, g: 1, b: 1 } as THREE.Color, 0.45)
      taken = 0
    },
    /** `index` is the hovered network's, or -1; `arc` is its nebula's. Returns the name when no place for it on the plane is on the screen. */
    update(camera: THREE.PerspectiveCamera, lens: number, index: number, arc: Arc | undefined, ink: number): string | null {
      for (const { label, radius, angle, em } of gaps)
        label.lay(camera, lens, { radius, angle, em, ink: index === 0 ? ink : 0, lean: 1, least: 8 })
      name.mesh.visible = false
      if (index < 0 || ink < 0.001) return null
      const front = facing(camera)
      const places: { radius: number; angle: number; em: number }[] = []
      /** Offers a place clear of the circle `edge`, outside it or inside. */
      const put = (edge: number, angle: number, side: 1 | -1) => {
        const em = Math.min(NAME_EM, NAME_PIXELS * name.grain(camera, edge, angle, lens))
        const away = Math.cos(angle - front) < -0.5
        // Stars stand off the plane, and from a low camera those of a far edge rise in front of what lies past it.
        const rise = away && side > 0 ? Math.min(40, (9 * camera.position.length()) / Math.abs(camera.position.y)) : 0
        places.push({ radius: edge + side * (3 + em * 0.6 * name.drawnOut(camera, edge, angle)) + rise, angle, em })
      }
      if (index === 0 || !arc) {
        // Beside the chain, which hangs in front of the nearest part of the rim.
        for (const angle of [0.62, -0.62, 1.1, -1.1, 0, Math.PI]) put(SKY_OUTER_RADIUS, front + angle, 1)
      } else {
        const em = Math.min(NAME_EM, NAME_PIXELS * name.grain(camera, NEBULA_MID, arc.middle, lens))
        const room = Math.max(0, arc.width / 2 - (em * name.span()) / NEBULA_MID / 2)
        const slide = (to: number) => arc.middle + Math.max(-room, Math.min(room, wrap(to - arc.middle)))
        const far = Math.cos(arc.middle - front) < 0
        const aims = far ? [front + Math.PI, arc.middle] : [front + 0.45, front - 0.45, front, arc.middle]
        for (const side of [1, -1] as const)
          for (const aim of aims) put(NEBULA_MID + side * arc.half, slide(aim), side)
      }
      const fits = ({ radius, angle, em }: (typeof places)[number]) =>
        name.fits(camera, radius, angle, (em * name.span()) / 2)
      if (!places[taken] || !fits(places[taken])) taken = places.findIndex(fits)
      if (taken < 0) return text
      name.lay(camera, lens, { ...places[taken], ink, lean: 0.7, least: 5 })
      return null
    },
    dispose() {
      name.dispose()
      for (const { label } of gaps) label.dispose()
    },
  }
}
