import LZString from 'lz-string'
import type { FurnitureItem, MaterialKind, Opening, Room, WallSide } from './types'
import { CATALOG_BY_KIND, createFurniture } from '@/data/catalog'
import { MATERIALS } from '@/data/materials'
import { clamp, uid } from './utils'

interface DesignPayload {
  v: number
  room: Room
  furniture: FurnitureItem[]
}

const num = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : fallback)
const text = (v: unknown, fallback: string) => (typeof v === 'string' && v.trim() ? v.slice(0, 60) : fallback)
const color = (v: unknown, fallback: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : fallback)
const material = (v: unknown, fallback: MaterialKind) => (typeof v === 'string' && Object.hasOwn(MATERIALS, v) ? (v as MaterialKind) : fallback)
const WALLS: WallSide[] = ['north', 'south', 'east', 'west']

/** Check a design from outside (a link or a file). Bad values are repaired, unknown pieces dropped. */
export function readDesign(data: unknown): { room: Room; furniture: FurnitureItem[] } | null {
  const d = data as { room?: Record<string, unknown>; furniture?: unknown } | null
  if (typeof d !== 'object' || !d?.room || typeof d.room !== 'object' || !Array.isArray(d.furniture)) return null
  const r = d.room
  const openings = (Array.isArray(r.openings) ? r.openings : []).slice(0, 24).flatMap((o: Partial<Opening> | null): Opening[] => {
    if (!o || !WALLS.includes(o.wall!) || (o.type !== 'door' && o.type !== 'window')) return []
    const door = o.type === 'door'
    return [{
      id: uid('o'),
      type: o.type,
      wall: o.wall!,
      offset: num(o.offset, 0, 20, 1),
      width: num(o.width, 0.3, 8, door ? 0.9 : 1.4),
      height: num(o.height, 0.3, 4, door ? 2.1 : 1.2),
      sill: door ? 0 : num(o.sill, 0, 3, 0.9),
      ...(o.curtains === false ? { curtains: false } : {}),
    }]
  })
  const room: Room = {
    name: text(r.name, 'My room'),
    width: num(r.width, 1.5, 12, 4.6),
    length: num(r.length, 1.5, 12, 5.2),
    height: num(r.height, 2.2, 4, 2.7),
    wallThickness: num(r.wallThickness, 0.05, 0.4, 0.12),
    shape: 'rectangle',
    openings,
    floorMaterial: material(r.floorMaterial, 'oak'),
    wallColor: color(r.wallColor, '#e9e7e2'),
  }
  const furniture = d.furniture.slice(0, 200).flatMap((f: Partial<FurnitureItem> | null): FurnitureItem[] => {
    if (!f || typeof f.kind !== 'string' || !Object.hasOwn(CATALOG_BY_KIND, f.kind)) return []
    const base = createFurniture(f.kind)
    const params = Object.entries(typeof f.params === 'object' && f.params ? f.params : {}).filter(([, v]) => ['number', 'string', 'boolean'].includes(typeof v))
    return [{
      ...base,
      name: text(f.name, base.name),
      position: { x: num(f.position?.x, 0, room.width, room.width / 2), z: num(f.position?.z, 0, room.length, room.length / 2) },
      elevation: num(f.elevation, 0, room.height, 0),
      rotation: num(f.rotation, -1e4, 1e4, 0),
      size: { w: num(f.size?.w, 0.1, 6, base.size.w), h: num(f.size?.h, 0.01, 4, base.size.h), d: num(f.size?.d, 0.1, 6, base.size.d) },
      material: material(f.material, base.material),
      accent: base.accent && color(f.accent, base.accent),
      locked: f.locked === true,
      params: { ...base.params, ...Object.fromEntries(params) },
    }]
  })
  return { room, furniture }
}

/** Compress a design into a URL-safe code. */
export function encodeDesign(room: Room, furniture: FurnitureItem[]): string {
  const payload: DesignPayload = { v: 1, room, furniture }
  return LZString.compressToEncodedURIComponent(JSON.stringify(payload))
}

/** Decode a share code OR a full share URL back into a design. */
export function decodeDesign(input: string): { room: Room; furniture: FurnitureItem[] } | null {
  try {
    let code = input.trim()
    const marker = code.indexOf('#v=')
    if (marker >= 0) code = code.slice(marker + 3)
    // strip any trailing params/fragments
    code = code.split('&')[0].split('#')[0].trim()
    if (!code) return null
    const json = LZString.decompressFromEncodedURIComponent(code)
    if (!json) return null
    return readDesign(JSON.parse(json))
  } catch {
    return null
  }
}

/** Build a full view-only share link for the current design. */
export function buildViewLink(room: Room, furniture: FurnitureItem[]): string {
  const { origin, pathname } = window.location
  return `${origin}${pathname}#v=${encodeDesign(room, furniture)}`
}

/** Read a share code from the current URL hash, if present. */
export function readShareCodeFromUrl(): string | null {
  const h = window.location.hash
  return h.startsWith('#v=') ? h.slice(3) : null
}

/** Remove the share fragment from the address bar without reloading. */
export function clearShareHash() {
  history.replaceState(null, '', window.location.pathname + window.location.search)
}
