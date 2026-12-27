import type { FurnitureItem, FurnitureKind, Opening, Room, Vec2, WallSide } from './types'
import { clampToRoom, footprintAabb, itemsCollide } from './geometry'
import { createFurniture } from '@/data/catalog'

/* ----------------------------------------------------------------------------
   Where things go. New pieces stand where a person would put them: storage with
   its back to a free wall, nothing in a doorway, nothing tall across a window.
---------------------------------------------------------------------------- */

interface Rect {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

/** Yaw that turns a piece's back to each wall. */
const FACING: Record<WallSide, number> = { north: 0, south: Math.PI, west: Math.PI / 2, east: -Math.PI / 2 }
const OPPOSITE: Record<WallSide, WallSide> = { north: 'south', south: 'north', east: 'west', west: 'east' }

const BACKED = new Set<FurnitureKind>(['bed', 'wardrobe', 'sofa', 'desk', 'bookshelf', 'tvUnit', 'nightstand', 'dresser', 'dressingTable', 'cabinet'])
/** These look at home in a corner; the rest start from the middle of the wall. */
const CORNER = new Set<FurnitureKind>(['wardrobe', 'bookshelf', 'cabinet', 'dresser', 'nightstand'])

export const wallLength = (room: Room, wall: WallSide) => (wall === 'north' || wall === 'south' ? room.width : room.length)

/** Floor in front of a door or window, `depth` metres into the room. */
export function clearZone(o: Opening, room: Room, depth: number): Rect {
  const a = o.offset - o.width / 2
  const b = o.offset + o.width / 2
  switch (o.wall) {
    case 'north':
      return { minX: a, maxX: b, minZ: 0, maxZ: depth }
    case 'south':
      return { minX: a, maxX: b, minZ: room.length - depth, maxZ: room.length }
    case 'west':
      return { minX: 0, maxX: depth, minZ: a, maxZ: b }
    case 'east':
      return { minX: room.width - depth, maxX: room.width, minZ: a, maxZ: b }
  }
}

export const rectsOverlap = (a: Rect, b: Rect) => a.minX < b.maxX && a.maxX > b.minX && a.minZ < b.maxZ && a.maxZ > b.minZ

/** Nothing in the way, no doorway blocked, no window covered. */
export function isFree(item: FurnitureItem, room: Room, items: FurnitureItem[]): boolean {
  const b = footprintAabb(item)
  if (b.minX < -1e-6 || b.minZ < -1e-6 || b.maxX > room.width + 1e-6 || b.maxZ > room.length + 1e-6) return false
  if (item.kind === 'rug') return true
  if (items.some((o) => o.kind !== 'rug' && itemsCollide(item, o))) return false
  return !room.openings.some((o) => rectsOverlap(b, clearZone(o, room, o.type === 'door' ? 0.85 : item.size.h > o.sill + 0.05 ? 0.15 : 0)))
}

/** Stand an item with its back to a wall, `along` metres from that wall's start. */
export function against<T extends FurnitureItem>(item: T, room: Room, wall: WallSide, along: number, gap = 0): T {
  const depth = item.size.d / 2 + gap
  const position: Vec2 =
    wall === 'north' ? { x: along, z: depth } : wall === 'south' ? { x: along, z: room.length - depth } : wall === 'west' ? { x: depth, z: along } : { x: room.width - depth, z: along }
  return { ...item, position, rotation: FACING[wall] }
}

/** A good spot for a new piece. Falls back to the middle of the room when nothing is free. */
export function place(room: Room, items: FurnitureItem[], item: FurnitureItem): FurnitureItem {
  if (BACKED.has(item.kind)) {
    // Walls without a door first, then the longest.
    const doors = (w: WallSide) => room.openings.filter((o) => o.wall === w && o.type === 'door').length
    const walls = (Object.keys(FACING) as WallSide[]).sort((a, b) => doors(a) - doors(b) || wallLength(room, b) - wallLength(room, a))
    for (const wall of walls) {
      const lu = wallLength(room, wall)
      const half = item.size.w / 2
      const stops: number[] = []
      for (let t = half + 0.02; t <= lu - half - 0.02 + 1e-9; t += 0.1) stops.push(t)
      const mid = lu / 2
      stops.sort((a, b) => (CORNER.has(item.kind) ? -1 : 1) * (Math.abs(a - mid) - Math.abs(b - mid)))
      for (const t of stops) {
        const c = against(item, room, wall, t)
        if (isFree(c, room, items)) return c
      }
    }
  }
  // Otherwise the free spot nearest the middle.
  const b = footprintAabb({ ...item, position: { x: 0, z: 0 } })
  const spots: Vec2[] = []
  for (let x = b.maxX + 0.05; x <= room.width - b.maxX - 0.05; x += 0.2) for (let z = b.maxZ + 0.05; z <= room.length - b.maxZ - 0.05; z += 0.2) spots.push({ x, z })
  const centre = { x: room.width / 2, z: room.length / 2 }
  const away = (p: Vec2) => (p.x - centre.x) ** 2 + (p.z - centre.z) ** 2
  spots.push(centre)
  spots.sort((p, q) => away(p) - away(q))
  for (const position of spots) {
    const c = { ...item, position }
    if (isFree(c, room, items)) return c
  }
  return { ...item, position: clampToRoom({ ...item, position: centre }, room) }
}

/** A furnished bedroom that fits the given room. Whatever does not fit is left out. */
export function sampleLayout(room: Room): FurnitureItem[] {
  const out: FurnitureItem[] = []
  const add = (item: FurnitureItem) => {
    // Stable ids, so editing the room moves pieces instead of replacing them.
    const placed = { ...item, id: `sample_${out.length}_${item.kind}` }
    const ok = isFree(placed, room, out)
    if (ok) out.push(placed)
    return ok
  }
  const window = room.openings.filter((o) => o.type === 'window').sort((a, b) => b.width * b.height - a.width * a.height)[0]
  const door = room.openings.find((o) => o.type === 'door')
  const front: WallSide = window?.wall ?? 'north'
  const back = OPPOSITE[front]
  const sides: WallSide[] = front === 'north' || front === 'south' ? ['west', 'east'] : ['north', 'south']
  // The bed takes the side wall away from the door and the window.
  const start = (w: WallSide) => (w === 'west' || w === 'north' ? 0 : 1)
  const along = window ? window.offset / wallLength(room, front) : 0.5
  const bedWall = door && sides.includes(door.wall) ? OPPOSITE[door.wall] : along > 0.5 ? sides[0] : sides[1]
  const faced = OPPOSITE[bedWall]
  /** Metres along a side wall, counted from the window. */
  const from = (t: number) => (front === 'north' || front === 'west' ? t : wallLength(room, bedWall) - t)
  /** Metres along the window wall or the one opposite, counted from the bed's wall. */
  const over = (t: number) => (start(bedWall) === 0 ? t : wallLength(room, front) - t)
  const deep = wallLength(room, bedWall)
  const wide = wallLength(room, front)

  const wardrobe = createFurniture('wardrobe', { material: 'walnut' })
  const wardrobeFits = add(against(wardrobe, room, front, over(wardrobe.size.w / 2 + 0.3)))

  const bed = createFurniture('bed', { size: { w: Math.min(1.8, Math.max(1.2, deep - 3)), h: 1.05, d: 2.1 } })
  const bedAt = Math.min(deep - bed.size.w / 2 - 0.1, Math.max(bed.size.w / 2 + (wardrobeFits ? 1.35 : 0.6), deep * 0.46))
  const laid = against(bed, room, bedWall, from(bedAt))
  if (add(laid))
    for (const s of [-1, 1]) add(against(createFurniture('nightstand'), room, bedWall, from(bedAt + s * (bed.size.w / 2 + 0.29))))

  const rug = createFurniture('rug', { material: 'fabricBeige', size: { w: Math.min(2.2, deep * 0.5), h: 0.02, d: Math.min(2.6, wide * 0.52) } })
  add({ ...against(rug, room, bedWall, from(bedAt)), position: middle(room, bedWall, wide * 0.56, from(bedAt)) })

  // A place to read, turned towards the room from the corner by the window.
  const chair = createFurniture('armchair')
  const cornerIn = 0.78
  const corner = middle(room, bedWall, wide - cornerIn, from(cornerIn))
  const centre = { x: room.width / 2, z: room.length / 2 }
  add({ ...chair, position: corner, rotation: Math.atan2(centre.x - corner.x, centre.z - corner.z) })
  add({ ...createFurniture('lamp'), position: middle(room, bedWall, wide - 0.27, from(0.27)) })
  if (window) {
    const beside = window.offset + (over(0) < window.offset ? -1 : 1) * (window.width / 2 + 0.52)
    add(against(createFurniture('plant'), room, front, beside, 0.12))
  }

  add(against(createFurniture('tvUnit'), room, faced, from(bedAt)))
  const table = createFurniture('coffeeTable')
  add({ ...table, rotation: FACING[bedWall], position: middle(room, bedWall, Math.min(wide - 1.35, 2.1 + 0.95), from(bedAt)) })

  const desk = createFurniture('desk')
  for (const t of [wide * 0.56, wide * 0.42, wide * 0.7]) {
    const d = against(desk, room, back, over(t))
    if (!add(d)) continue
    // Tucked under the desk, facing it.
    const inward = 0.62
    add({ ...createFurniture('chair', { rotation: FACING[front] }), position: middle(room, bedWall, t, from(deep - desk.size.d - inward + 0.25)) })
    break
  }
  add(against(createFurniture('bookshelf'), room, bedWall, from(deep - 0.6)))
  return out
}

/** A point `out` metres from the bed's wall and `t` metres along it. */
function middle(room: Room, wall: WallSide, out: number, t: number): Vec2 {
  switch (wall) {
    case 'west':
      return { x: out, z: t }
    case 'east':
      return { x: room.width - out, z: t }
    case 'north':
      return { x: t, z: out }
    case 'south':
      return { x: t, z: room.length - out }
  }
}
