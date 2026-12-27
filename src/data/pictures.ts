import type { FurnitureKind, MaterialKind } from '@/lib/types'

/* Photographs of the real 3D models and materials, taken by scripts/pictures.mjs.
   Run it again after changing a model, a material or the light. */

const byName = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).map(([path, url]) => [path.split('/').pop()!.split('.')[0], url]))

export const PIECE_PICTURE = byName(import.meta.glob('../assets/pieces/*.webp', { eager: true, query: '?no-inline', import: 'default' })) as Partial<Record<FurnitureKind, string>>
export const MATERIAL_PICTURE = byName(import.meta.glob('../assets/materials/*.webp', { eager: true, query: '?no-inline', import: 'default' })) as Partial<Record<MaterialKind, string>>
