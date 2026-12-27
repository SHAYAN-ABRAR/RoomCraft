import type { MaterialKind } from '@/lib/types'

/** Names only. How each one looks is defined where it is drawn, in scene/materials.ts. */
export const MATERIALS: Record<MaterialKind, { label: string }> = {
  oak: { label: 'Oak' },
  walnut: { label: 'Walnut' },
  whiteMatte: { label: 'Matt white' },
  whiteGloss: { label: 'Gloss white' },
  blackMatte: { label: 'Matt black' },
  fabricGrey: { label: 'Grey fabric' },
  fabricBeige: { label: 'Beige fabric' },
  leatherBrown: { label: 'Brown leather' },
  metal: { label: 'Brushed metal' },
  marble: { label: 'Marble' },
  glass: { label: 'Glass' },
}

export const ALL_MATERIALS = Object.keys(MATERIALS) as MaterialKind[]
