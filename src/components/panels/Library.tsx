import { CATALOG, CATEGORIES } from '@/data/catalog'
import { PIECE_PICTURE } from '@/data/pictures'
import { footprint } from '@/lib/units'
import { useDesignStore } from '@/store/useDesignStore'

/** Everything that can stand in a room. One click puts a piece in the best free spot. */
export function Library() {
  const unit = useDesignStore((s) => s.unit)
  const add = useDesignStore((s) => s.addFurniture)
  return CATEGORIES.map((c) => (
    <section key={c} className="px-3 pb-4">
      <h3 className="sticky top-0 z-10 -mx-3 bg-panel px-3 py-2 font-medium">{c}</h3>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-2">
        {CATALOG.filter((e) => e.category === c).map((e) => (
          <button key={e.kind} type="button" title={`Add ${e.label.toLowerCase()}`} onClick={() => add(e.kind)} className="group text-left">
            <img src={PIECE_PICTURE[e.kind]} alt="" draggable={false} className="aspect-4/3 w-full rounded-sm bg-well object-cover outline-ink-3 group-hover:outline-1 group-active:outline-2 group-active:outline-tape" />
            <span className="mt-1 block truncate text-sm">{e.label}</span>
            <span className="block truncate font-mono text-xs text-ink-3">{footprint(e.size.w, e.size.d, unit)}</span>
          </button>
        ))}
      </div>
    </section>
  ))
}
