import type { StylePreset } from '@/data/styles'
import { STYLE_PRESETS } from '@/data/styles'
import { MATERIALS } from '@/data/materials'
import { MATERIAL_PICTURE } from '@/data/pictures'
import { useDesignStore } from '@/store/useDesignStore'

const parts = (p: StylePreset) => [p.floorMaterial, p.palette.wood, p.palette.panel, p.palette.upholstery]

/** A style repaints the walls, lays a floor and re-covers every piece, so each row shows exactly those. */
export function Styles() {
  const current = useDesignStore((s) => s.designStyle)
  const apply = useDesignStore((s) => s.applyStyle)
  return (
    <div className="p-3">
      <p className="mb-3 text-sm text-ink-2">Wall colour, floor, wood, fronts and fabric in one go. Sizes and positions stay as they are.</p>
      <ul className="-mx-2 space-y-1">
        {STYLE_PRESETS.map((p) => (
          <li key={p.id}>
            <button type="button" aria-pressed={p.id === current} onClick={() => apply(p.id)} className="w-full rounded-sm p-2 text-left outline-tape hover:bg-raised aria-pressed:bg-raised aria-pressed:outline-1">
              <span className="swatch relative mb-1.5 flex h-8 overflow-hidden rounded-sm" aria-hidden>
                <span className="flex-1" style={{ background: p.wallColor }} />
                {parts(p).map((m, i) => (
                  <img key={i} src={MATERIAL_PICTURE[m]} alt="" className="min-w-0 flex-1 bg-well object-cover" />
                ))}
              </span>
              <span className="block">{p.label}</span>
              <span className="block text-xs text-ink-3">
                {MATERIALS[p.floorMaterial].label} floor, {MATERIALS[p.palette.upholstery].label.toLowerCase()}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
