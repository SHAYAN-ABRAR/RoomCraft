import type { DesignStyle, FurnitureKind, MaterialKind } from '@/lib/types'

export interface StylePreset {
  id: DesignStyle
  label: string
  wallColor: string
  floorMaterial: MaterialKind
  palette: {
    wood: MaterialKind
    upholstery: MaterialKind
    panel: MaterialKind
  }
}

export const STYLE_PRESETS: StylePreset[] = [
  {
    id: 'modern',
    label: 'Modern',
    wallColor: '#e9e7e2',
    floorMaterial: 'oak',
    palette: { wood: 'oak', upholstery: 'fabricGrey', panel: 'whiteMatte' },
  },
  {
    id: 'minimal',
    label: 'Minimal',
    wallColor: '#f4f4f2',
    floorMaterial: 'whiteMatte',
    palette: { wood: 'oak', upholstery: 'fabricGrey', panel: 'whiteGloss' },
  },
  {
    id: 'luxury',
    label: 'Luxury',
    wallColor: '#221d1a',
    floorMaterial: 'marble',
    palette: { wood: 'walnut', upholstery: 'leatherBrown', panel: 'walnut' },
  },
  {
    id: 'industrial',
    label: 'Industrial',
    wallColor: '#4b4d52',
    floorMaterial: 'blackMatte',
    palette: { wood: 'walnut', upholstery: 'leatherBrown', panel: 'blackMatte' },
  },
  {
    id: 'japandi',
    label: 'Japandi',
    wallColor: '#ddd6c9',
    floorMaterial: 'oak',
    palette: { wood: 'oak', upholstery: 'fabricBeige', panel: 'oak' },
  },
  {
    id: 'scandinavian',
    label: 'Scandinavian',
    wallColor: '#f3f1ec',
    floorMaterial: 'oak',
    palette: { wood: 'oak', upholstery: 'fabricGrey', panel: 'whiteMatte' },
  },
  {
    id: 'bohemian',
    label: 'Bohemian',
    wallColor: '#cbb8a0',
    floorMaterial: 'walnut',
    palette: { wood: 'walnut', upholstery: 'fabricBeige', panel: 'walnut' },
  },
  {
    id: 'classic',
    label: 'Classic',
    wallColor: '#e7ddcb',
    floorMaterial: 'walnut',
    palette: { wood: 'walnut', upholstery: 'fabricBeige', panel: 'whiteMatte' },
  },
  {
    id: 'dark',
    label: 'Dark',
    wallColor: '#1c1d22',
    floorMaterial: 'blackMatte',
    palette: { wood: 'walnut', upholstery: 'blackMatte', panel: 'blackMatte' },
  },
  {
    id: 'bright',
    label: 'Bright',
    wallColor: '#fbfbfd',
    floorMaterial: 'whiteMatte',
    palette: { wood: 'oak', upholstery: 'fabricGrey', panel: 'whiteGloss' },
  },
]

export const STYLE_BY_ID: Record<DesignStyle, StylePreset> = Object.fromEntries(
  STYLE_PRESETS.map((s) => [s.id, s]),
) as Record<DesignStyle, StylePreset>

const UPHOLSTERED = new Set<FurnitureKind>(['sofa', 'armchair', 'bed'])
const PANELS = new Set<FurnitureKind>(['wardrobe', 'cabinet', 'dresser'])
const WOOD = new Set<FurnitureKind>([
  'desk',
  'table',
  'diningTable',
  'coffeeTable',
  'chair',
  'bookshelf',
  'tvUnit',
  'nightstand',
  'dressingTable',
])

/** Pick the right material for a furniture kind under a given style. */
export function styleMaterialFor(
  kind: FurnitureKind,
  style: StylePreset,
): MaterialKind | null {
  if (UPHOLSTERED.has(kind)) return style.palette.upholstery
  if (PANELS.has(kind)) return style.palette.panel
  if (WOOD.has(kind)) return style.palette.wood
  return null // decor (rug/plant/lamp) keeps its own material
}
