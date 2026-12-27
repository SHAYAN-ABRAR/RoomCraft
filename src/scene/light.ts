import type { FurnitureItem, Opening, Room, WallSide } from '@/lib/types'
import { theme, type RGB } from '@/theme'
import type { V3 } from './kit'

/* ----------------------------------------------------------------------------
   The light rig, worked out from the room: where the sun stands, which openings
   let daylight in, where the lamps are. The light map, the bounce solver and
   the real-time shadow all read it from here, so they always agree.
---------------------------------------------------------------------------- */

export const SIDES: WallSide[] = ['north', 'south', 'east', 'west']

/** A flat interior surface: origin, two edge directions, inward normal, and size. */
export interface Plane {
  o: V3
  u: V3
  v: V3
  n: V3
  lu: number
  lv: number
}

export function wallPlane(room: Room, side: WallSide): Plane {
  const { width: W, length: L, height: H } = room
  const v: V3 = [0, 1, 0]
  switch (side) {
    case 'north':
      return { o: [0, 0, 0], u: [1, 0, 0], v, n: [0, 0, 1], lu: W, lv: H }
    case 'south':
      return { o: [0, 0, L], u: [1, 0, 0], v, n: [0, 0, -1], lu: W, lv: H }
    case 'east':
      return { o: [W, 0, 0], u: [0, 0, 1], v, n: [-1, 0, 0], lu: L, lv: H }
    case 'west':
      return { o: [0, 0, 0], u: [0, 0, 1], v, n: [1, 0, 0], lu: L, lv: H }
  }
}

/** Floor, ceiling, then the walls in SIDES order. */
export const roomPlanes = (room: Room): Plane[] => [
  { o: [0, 0, 0], u: [1, 0, 0], v: [0, 0, 1], n: [0, 1, 0], lu: room.width, lv: room.length },
  { o: [0, room.height, 0], u: [1, 0, 0], v: [0, 0, 1], n: [0, -1, 0], lu: room.width, lv: room.length },
  ...SIDES.map((s) => wallPlane(room, s)),
]

export const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const luma = (c: ArrayLike<number>) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]

/** A glazed opening (or the stand-in softbox) that light enters through. */
export interface Portal {
  /** Lower corner, and the full edge vectors. */
  o: V3
  eu: V3
  ev: V3
  n: V3
  area: number
  sky: boolean
}

export interface Rig {
  toSun: V3 | null
  portals: Portal[]
  lamps: V3[]
}

export const windowsOf = (room: Room) => room.openings.filter((o) => o.type === 'window')

export const mainWindow = (room: Room): Opening | null =>
  windowsOf(room).reduce<Opening | null>((best, o) => (!best || o.width * o.height > best.width * best.height ? o : best), null)

const rad = Math.PI / 180

export function lightRig(room: Room, items: FurnitureItem[]): Rig {
  const main = mainWindow(room)
  let toSun: V3 | null = null
  if (main) {
    const { u, n, lu } = wallPlane(room, main.wall)
    const { elevation, lateral } = theme.light.sun
    // Rake the light towards the deeper side of the room.
    const side = main.offset < lu / 2 ? -1 : 1
    const flat = Math.cos(elevation * rad)
    toSun = add([0, Math.sin(elevation * rad), 0], add([0, 0, 0], n, -Math.cos(lateral * rad) * flat))
    toSun = add(toSun, u, side * Math.sin(lateral * rad) * flat)
  }

  const portals = windowsOf(room).map((o): Portal => {
    const { o: c, u, n } = wallPlane(room, o.wall)
    return {
      o: add(add(add(c, u, o.offset - o.width / 2), [0, o.sill, 0]), n, 0.002),
      eu: [u[0] * o.width, 0, u[2] * o.width],
      ev: [0, o.height, 0],
      n,
      area: o.width * o.height,
      sky: true,
    }
  })
  if (!portals.length) {
    const { width: W, length: L, height: H } = room
    portals.push({ o: [W * 0.2, H - 0.01, L * 0.2], eu: [W * 0.6, 0, 0], ev: [0, 0, L * 0.6], n: [0, -1, 0], area: W * L * 0.36, sky: false })
  }

  const lamps = items
    .filter((i) => i.kind === 'lamp')
    .map((i): V3 => [i.position.x, i.elevation + i.size.h - Math.min(0.28, i.size.h * 0.22) * 0.5, i.position.z])
  return { toSun, portals, lamps }
}

/** Radiance of the sky, horizon and ground outside, looking along \`d\`. Same maths as SKY_GLSL. */
export function sky(d: V3): RGB {
  const { zenith, horizon, ground } = theme.light.sky
  const up = d[1] > 0
  const x = up ? 0 : Math.min(1, Math.max(0, (-d[1] - 0.02) / 0.3))
  const t = up ? Math.sqrt(d[1]) : x * x * (3 - 2 * x)
  const to = up ? zenith : ground
  return [0, 1, 2].map((i) => horizon[i] + (to[i] - horizon[i]) * t) as RGB
}

const vec = (c: readonly number[]) => `vec3(${c.map((v) => v.toFixed(4)).join(', ')})`
export const SKY_GLSL = /* glsl */ `
vec3 sky(vec3 d) {
  return d.y > 0.0
    ? mix(${vec(theme.light.sky.horizon)}, ${vec(theme.light.sky.zenith)}, sqrt(d.y))
    : mix(${vec(theme.light.sky.horizon)}, ${vec(theme.light.sky.ground)}, smoothstep(0.02, 0.32, -d.y));
}
`

/** Low-discrepancy points in the unit cube. Even coverage from the very first samples. */
export function r3(i: number): V3 {
  return [(0.5 + i * 0.8191725134) % 1, (0.5 + i * 0.6710436067) % 1, (0.5 + i * 0.5497004779) % 1]
}

export interface Box {
  c: V3
  h: V3
  yaw: number
  rho: RGB
}

/** How much of an item really blocks light, as [bottom, top, footprint scale]. Tables are mostly air. */
const SOLID: Partial<Record<FurnitureItem['kind'], [number, number, number]>> = {
  desk: [0.94, 1, 1],
  table: [0.94, 1, 1],
  diningTable: [0.94, 1, 1],
  coffeeTable: [0.88, 1, 1],
  chair: [0.44, 0.52, 0.95],
  bed: [0.1, 0.62, 0.98],
  sofa: [0.1, 0.6, 1],
  armchair: [0.1, 0.62, 1],
  dressingTable: [0.38, 0.52, 1],
  plant: [0.35, 0.95, 0.55],
}

/** Simplified furniture for the bounce solver. */
export function lightBoxes(items: FurnitureItem[], albedo: (i: FurnitureItem) => RGB): Box[] {
  return items
    .filter((i) => i.kind !== 'lamp')
    .map((i) => {
      const [b, t, k] = SOLID[i.kind] ?? [0, 1, 1]
      const { w, h, d } = i.size
      return {
        c: [i.position.x, i.elevation + (h * (b + t)) / 2, i.position.z],
        h: [(w * k) / 2, (h * (t - b)) / 2, (d * k) / 2],
        yaw: i.rotation,
        rho: albedo(i),
      }
    })
}
