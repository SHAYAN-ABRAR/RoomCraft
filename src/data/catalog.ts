import type {
  Dimensions,
  FurnitureItem,
  FurnitureKind,
  MaterialKind,
  Vec2,
} from '@/lib/types'
import { uid } from '@/lib/utils'

export type FurnitureCategory =
  | 'Bedroom'
  | 'Seating'
  | 'Tables'
  | 'Storage'
  | 'Office'
  | 'Decor'

export interface CatalogEntry {
  kind: FurnitureKind
  label: string
  category: FurnitureCategory
  size: Dimensions
  material: MaterialKind
  accent?: string
  params: Record<string, number | string | boolean>
}

/** The procedural furniture library. Dimensions are in meters. */
export const CATALOG: CatalogEntry[] = [
  {
    kind: 'bed',
    label: 'Bed',
    category: 'Bedroom',
    size: { w: 1.8, h: 1.1, d: 2.1 },
    material: 'fabricGrey',
    accent: '#3a3d46',
    params: { headboard: 1.0, mattress: 0.32, legs: 0.12 },
  },
  {
    kind: 'wardrobe',
    label: 'Wardrobe',
    category: 'Storage',
    size: { w: 1.4, h: 2.1, d: 0.62 },
    material: 'whiteMatte',
    accent: '#c7ccd3',
    params: { doors: 3, handles: true, plinth: 0.08 },
  },
  {
    kind: 'sofa',
    label: 'Sofa',
    category: 'Seating',
    size: { w: 2.2, h: 0.82, d: 0.95 },
    material: 'fabricBeige',
    accent: '#9c8a6c',
    params: { seats: 3, cushions: true, legs: 0.1 },
  },
  {
    kind: 'armchair',
    label: 'Armchair',
    category: 'Seating',
    size: { w: 0.85, h: 0.85, d: 0.88 },
    material: 'leatherBrown',
    params: { cushions: true, legs: 0.1 },
  },
  {
    kind: 'desk',
    label: 'Desk',
    category: 'Office',
    size: { w: 1.4, h: 0.75, d: 0.7 },
    material: 'oak',
    accent: '#2b2c31',
    params: { drawers: 2, panel: true },
  },
  {
    kind: 'diningTable',
    label: 'Dining table',
    category: 'Tables',
    size: { w: 1.7, h: 0.75, d: 0.95 },
    material: 'walnut',
    params: { thickness: 0.05, legType: 'block' },
  },
  {
    kind: 'coffeeTable',
    label: 'Coffee table',
    category: 'Tables',
    size: { w: 1.1, h: 0.42, d: 0.6 },
    material: 'walnut',
    accent: '#b7bcc2',
    params: { shelf: true },
  },
  {
    kind: 'chair',
    label: 'Dining chair',
    category: 'Seating',
    size: { w: 0.46, h: 0.92, d: 0.5 },
    material: 'oak',
    accent: '#3a3d46',
    params: { back: 0.45 },
  },
  {
    kind: 'bookshelf',
    label: 'Bookshelf',
    category: 'Storage',
    size: { w: 0.95, h: 1.85, d: 0.32 },
    material: 'oak',
    params: { shelves: 5, back: true },
  },
  {
    kind: 'tvUnit',
    label: 'TV cabinet',
    category: 'Storage',
    size: { w: 1.8, h: 0.45, d: 0.42 },
    material: 'walnut',
    accent: '#c7ccd3',
    params: { drawers: 2, led: true },
  },
  {
    kind: 'nightstand',
    label: 'Nightstand',
    category: 'Bedroom',
    size: { w: 0.48, h: 0.52, d: 0.42 },
    material: 'oak',
    accent: '#c7ccd3',
    params: { drawers: 2 },
  },
  {
    kind: 'dresser',
    label: 'Dresser',
    category: 'Storage',
    size: { w: 1.1, h: 0.82, d: 0.5 },
    material: 'whiteMatte',
    accent: '#c7ccd3',
    params: { drawers: 6 },
  },
  {
    kind: 'dressingTable',
    label: 'Dressing table',
    category: 'Bedroom',
    size: { w: 1.0, h: 1.5, d: 0.45 },
    material: 'whiteMatte',
    accent: '#c7ccd3',
    params: { drawers: 3, mirror: true },
  },
  {
    kind: 'cabinet',
    label: 'Cabinet',
    category: 'Storage',
    size: { w: 0.9, h: 0.95, d: 0.45 },
    material: 'whiteGloss',
    accent: '#c7ccd3',
    params: { doors: 2, handles: true },
  },
  {
    kind: 'rug',
    label: 'Rug',
    category: 'Decor',
    size: { w: 2.0, h: 0.02, d: 2.8 },
    material: 'fabricGrey',
    params: {},
  },
  {
    kind: 'plant',
    label: 'Plant',
    category: 'Decor',
    size: { w: 0.5, h: 1.35, d: 0.5 },
    material: 'blackMatte',
    accent: '#3f7d4f',
    params: {},
  },
  {
    kind: 'lamp',
    label: 'Floor lamp',
    category: 'Decor',
    size: { w: 0.4, h: 1.6, d: 0.4 },
    material: 'metal',
    accent: '#ffd9a0',
    params: { warm: true },
  },
]

export const CATALOG_BY_KIND: Record<FurnitureKind, CatalogEntry> =
  Object.fromEntries(CATALOG.map((c) => [c.kind, c])) as Record<
    FurnitureKind,
    CatalogEntry
  >

export const CATEGORIES: FurnitureCategory[] = [
  'Bedroom',
  'Seating',
  'Tables',
  'Storage',
  'Office',
  'Decor',
]

/** Build a fresh furniture item from a catalog kind. */
export function createFurniture(
  kind: FurnitureKind,
  overrides: Partial<FurnitureItem> & { position?: Vec2 } = {},
): FurnitureItem {
  const entry = CATALOG_BY_KIND[kind]
  const base: FurnitureItem = {
    id: uid('f'),
    kind,
    name: entry.label,
    position: { x: 0, z: 0 },
    elevation: 0,
    rotation: 0,
    size: { ...entry.size },
    material: entry.material,
    accent: entry.accent,
    locked: false,
    params: { ...entry.params },
  }
  return {
    ...base,
    ...overrides,
    size: { ...base.size, ...overrides.size },
    params: { ...base.params, ...overrides.params },
  }
}
