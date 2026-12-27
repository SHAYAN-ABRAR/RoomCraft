import type { ReactNode } from 'react'
import { Lock, LockOpen } from 'lucide-react'
import { PIECE_PICTURE } from '@/data/pictures'
import { footprint } from '@/lib/units'
import { cn } from '@/lib/utils'
import { useDesignStore } from '@/store/useDesignStore'

/** One line of a list: a picture, a name, and its size on the right. */
export function Row({ icon, name, note, detail, on, bad, onClick, onHover, action }: { icon: ReactNode; name: string; note?: string; detail: string; on: boolean; bad?: boolean; onClick: () => void; onHover?: (over: boolean) => void; action?: ReactNode }) {
  return (
    <li className={cn('group flex items-center hover:bg-raised', on && 'bg-raised shadow-[inset_2px_0_0_var(--color-tape)]')} onPointerEnter={() => onHover?.(true)} onPointerLeave={() => onHover?.(false)}>
      <button type="button" aria-pressed={on} onClick={onClick} className="flex h-row min-w-0 flex-1 items-center gap-2 pl-3 text-left text-sm [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-ink-3">
        {icon}
        <span className={cn('truncate', bad && 'text-bad')}>{name}</span>
        {note && <span className="truncate text-ink-3">{note}</span>}
        <span className="ml-auto shrink-0 pr-3 font-mono text-xs text-ink-3">{detail}</span>
      </button>
      {action}
    </li>
  )
}

export function Outliner() {
  const { furniture, selectedId, unit, analysis, select, hover, toggleLock, clearFurniture } = useDesignStore()
  return (
    <section className="flex max-h-[38%] min-h-0 shrink-0 flex-col border-b border-line">
      <header className="flex h-bar shrink-0 items-center justify-between px-3">
        <h2 className="font-medium">
          In the room <span className="ml-1 font-mono text-ink-3">{furniture.length}</span>
        </h2>
        {furniture.length > 0 && (
          <button type="button" className="text-sm text-ink-3 hover:text-ink" onClick={clearFurniture}>
            Remove all
          </button>
        )}
      </header>
      {furniture.length ? (
        <ul className="min-h-0 overflow-y-auto pb-1">
          {furniture.map((f) => (
            <Row
              key={f.id}
              icon={<img src={PIECE_PICTURE[f.kind]} alt="" className="h-5 w-7 shrink-0 rounded-[1px] bg-well object-cover" />}
              name={f.name}
              detail={footprint(f.size.w, f.size.d, unit)}
              on={f.id === selectedId}
              bad={analysis.collisions.includes(f.id)}
              onClick={() => select(f.id)}
              onHover={(over) => hover(over ? f.id : null)}
              action={
                <button
                  type="button"
                  aria-label={f.locked ? `Unlock ${f.name}` : `Lock ${f.name} in place`}
                  title={f.locked ? 'Unlock' : 'Lock in place'}
                  onClick={() => toggleLock(f.id)}
                  className={cn('mr-2 grid size-6 place-items-center text-ink-3 hover:text-ink [&_svg]:size-3.5', !f.locked && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100')}
                >
                  {f.locked ? <Lock /> : <LockOpen />}
                </button>
              }
            />
          ))}
        </ul>
      ) : (
        <p className="px-3 pb-3 text-sm text-ink-2">Nothing yet. Pick a piece from the library and it goes to the best free spot.</p>
      )}
    </section>
  )
}
