import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { Minus, Plus, X } from 'lucide-react'
import type { MaterialKind, Unit } from '@/lib/types'
import { ALL_MATERIALS, MATERIALS } from '@/data/materials'
import { MATERIAL_PICTURE } from '@/data/pictures'
import { formatLength, parseDimension, tapeMarks } from '@/lib/units'
import { clamp, cn } from '@/lib/utils'
import { useGesture } from '@/hooks/useGesture'

/** A door and its swing, the first symbol anyone learns to read on a floor plan. */
export const Logo = () => (
  <svg viewBox="0 0 20 20" className="size-5 shrink-0" fill="none" aria-hidden>
    <path d="M5 16V5a11 11 0 0 1 11 11" stroke="var(--color-tape)" strokeWidth="1.5" />
    <path d="M0 16h5M16 16h4" stroke="var(--color-ink)" strokeWidth="2.5" />
  </svg>
)

const LOOKS = {
  main: 'bg-tape font-medium text-on-tape hover:bg-[#ffd355]',
  plain: 'border border-line bg-raised text-ink hover:border-ink-3',
  quiet: 'text-ink-2 hover:bg-raised hover:text-ink',
}

export function Button({ look = 'plain', className, ...rest }: ComponentProps<'button'> & { look?: keyof typeof LOOKS }) {
  return (
    <button
      type="button"
      className={cn('inline-flex h-row shrink-0 items-center justify-center gap-1.5 rounded-sm px-2.5 text-sm whitespace-nowrap disabled:pointer-events-none disabled:opacity-40', LOOKS[look], className)}
      {...rest}
    />
  )
}

/** `on` makes it a switch that stays pressed. */
export function IconButton({ label, on, className, ...rest }: ComponentProps<'button'> & { label: string; on?: boolean }) {
  return (
    <Button
      look="quiet"
      title={label}
      aria-label={label}
      aria-pressed={on}
      className={cn('w-row px-0 [&_svg]:size-4', on && 'bg-line text-ink', className)}
      {...rest}
    />
  )
}

export interface Choice<T extends string> {
  value: T
  label: ReactNode
  hint?: string
  disabled?: boolean
}

/** One of a few. Real radio buttons underneath, so arrow keys work. */
export function Segmented<T extends string>({ label, value, options, onChange, className }: { label: string; value: T; options: Choice<T>[]; onChange: (v: T) => void; className?: string }) {
  const name = useId()
  return (
    <fieldset className={cn('relative flex h-row shrink-0 rounded-sm bg-frame p-0.5', className)}>
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <label
          key={o.value}
          title={o.hint}
          className="relative flex flex-1 items-center justify-center gap-1.5 rounded-[1px] px-2.5 text-sm text-ink-3 hover:text-ink has-checked:bg-line has-checked:text-ink has-disabled:opacity-40 has-focus-visible:outline-2 has-focus-visible:outline-tape"
        >
          <input type="radio" name={name} className="sr-only" checked={o.value === value} disabled={o.disabled} onChange={() => onChange(o.value)} />
          {o.label}
        </label>
      ))}
    </fieldset>
  )
}

/** A name that can be edited where it stands. Left empty, it goes back to `fallback`. */
export function NameField({ label, value, fallback, onChange, onBegin, className }: { label: string; value: string; fallback: string; onChange: (name: string) => void; onBegin: () => void; className?: string }) {
  const gesture = useGesture(onBegin)
  return (
    <input
      aria-label={label}
      value={value}
      maxLength={60}
      onFocus={gesture.start}
      onChange={(e) => {
        gesture.change()
        onChange(e.target.value)
      }}
      onBlur={() => value.trim() || onChange(fallback)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && e.currentTarget.blur()}
      className={cn('h-row min-w-0 truncate rounded-sm bg-transparent px-1 font-medium outline-none hover:bg-raised focus:bg-well', className)}
    />
  )
}

/** Type a length the way you would say it: 2.4 m, 240cm, 7' 10". */
export function LengthField({ label, value, min, max, unit, onChange, className, prefix }: { label: string; value: number; min: number; max: number; unit: Unit; onChange: (m: number) => void; className?: string; prefix?: ReactNode }) {
  // Null while nobody is typing; the field then follows the value.
  const [text, setText] = useState<string | null>(null)
  const dropped = useRef(false)
  const shown = formatLength(value, unit)
  const commit = () => {
    const m = text === null || text === shown || dropped.current ? null : parseDimension(text, unit)
    dropped.current = false
    setText(null)
    if (m !== null) onChange(clamp(m, min, max))
  }
  return (
    <span className={cn('flex h-6 items-center rounded-sm bg-well font-mono text-sm outline-line focus-within:outline-1 has-aria-invalid:outline-bad pointer-coarse:h-9', className)}>
      {prefix}
      <input
        aria-label={label}
        aria-invalid={(text !== null && parseDimension(text, unit) === null) || undefined}
        title={`Between ${formatLength(min, unit)} and ${formatLength(max, unit)}`}
        value={text ?? shown}
        onFocus={(e) => {
          setText(shown)
          const field = e.currentTarget
          requestAnimationFrame(() => field.select())
        }}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Escape') dropped.current = true
          if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
        }}
        className="h-full w-full min-w-0 bg-transparent px-1.5 text-right outline-none"
      />
    </span>
  )
}

/**
 * A steel tape. The blade runs out to the value and carries a true scale in the
 * chosen unit; drag the hook at its end, or type in the field.
 */
export function Tape({ label, value, min, max, unit, onChange, onBegin }: { label: string; value: number; min: number; max: number; unit: Unit; onChange: (m: number) => void; onBegin?: () => void }) {
  const gesture = useGesture(onBegin)
  const change = (m: number) => {
    const v = clamp(m, min, max)
    if (v === value) return
    gesture.change()
    onChange(v)
  }
  const at = (m: number) => `${(m / max) * 100}%`
  const marks = tapeMarks(max, unit)
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-sm text-ink-2">{label}</span>
        <LengthField label={label} value={value} min={min} max={max} unit={unit} className="w-24" onChange={(m) => { gesture.start(); change(m) }} />
      </div>
      <div className="relative h-5 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-tape pointer-coarse:h-8">
        <svg className="absolute inset-0 size-full bg-well" aria-hidden>
          {marks.map((m) => m.major && <line key={m.at} x1={at(m.at)} x2={at(m.at)} y1="60%" y2="100%" stroke="var(--color-line)" />)}
        </svg>
        <svg className="absolute inset-0 size-full bg-tape" style={{ clipPath: `inset(0 calc(100% - ${at(value)}) 0 0)` }} aria-hidden>
          {marks.map((m) => (
            <line key={m.at} x1={at(m.at)} x2={at(m.at)} y1={m.major ? '35%' : '78%'} y2="100%" stroke="var(--color-on-tape)" strokeOpacity={m.major ? 1 : 0.55} />
          ))}
          {marks.map((m) => m.major && m.at <= value && (
            <text key={m.at} x={at(m.at)} dx={-3} y="42%" dominantBaseline="central" textAnchor="end" className="fill-on-tape font-mono text-[10px] font-semibold">
              {m.major}
            </text>
          ))}
        </svg>
        {/* The hook. */}
        <span className="pointer-events-none absolute -top-0.5 -bottom-1 w-1 -translate-x-px bg-[#d8d8d8]" style={{ left: at(value) }} />
        <input
          type="range"
          className="bare-range absolute inset-0 size-full"
          aria-label={label}
          aria-valuetext={formatLength(value, unit)}
          min={0}
          max={max}
          step={unit === 'ft' || unit === 'in' ? 0.0127 : 0.01}
          value={value}
          onPointerDown={gesture.start}
          onKeyDown={(e) => !e.repeat && gesture.start()}
          onChange={(e) => change(e.target.valueAsNumber)}
        />
      </div>
    </div>
  )
}

export function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <div className="flex h-row items-center justify-between text-sm text-ink-2">
      {label}
      <span className="flex items-center rounded-sm bg-well">
        <IconButton label={`Fewer ${label.toLowerCase()}`} disabled={value <= min} onClick={() => onChange(value - 1)}>
          <Minus />
        </IconButton>
        <output className="w-6 text-center font-mono text-ink">{value}</output>
        <IconButton label={`More ${label.toLowerCase()}`} disabled={value >= max} onClick={() => onChange(value + 1)}>
          <Plus />
        </IconButton>
      </span>
    </div>
  )
}

export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex h-row items-center justify-between text-sm text-ink-2 hover:text-ink">
      {label}
      <input type="checkbox" className="size-4 accent-tape" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  )
}

/** Photographs of the materials themselves, with the name of the current one spelled out. */
export function MaterialPicker({ label, value, kinds = ALL_MATERIALS, onChange }: { label: string; value: MaterialKind; kinds?: MaterialKind[]; onChange: (m: MaterialKind) => void }) {
  const name = useId()
  return (
    <fieldset>
      <legend className="mb-1.5 flex w-full justify-between text-sm text-ink-2">
        {label}
        <span className="text-ink">{MATERIALS[value].label}</span>
      </legend>
      <div className="grid grid-cols-6 gap-1">
        {kinds.map((m) => (
          <label key={m} title={MATERIALS[m].label} className="relative aspect-square overflow-hidden rounded-sm bg-well outline-tape hover:outline-1 hover:outline-ink-3 has-checked:outline-2 has-checked:outline-tape has-focus-visible:outline-2 has-focus-visible:outline-offset-2 swatch">
            <input type="radio" name={name} className="sr-only" checked={m === value} onChange={() => onChange(m)} />
            <img src={MATERIAL_PICTURE[m]} alt={MATERIALS[m].label} className="size-full object-cover" draggable={false} />
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export function Section({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('border-b border-line p-3', className)}>
      <header className="mb-2 flex h-6 items-center justify-between">
        <h3 className="font-medium">{title}</h3>
        {aside}
      </header>
      {children}
    </section>
  )
}

/** The browser's own dialog: focus stays inside, Escape closes it. */
export function Dialog({ title, open, onClose, children, className }: { title: string; open: boolean; onClose: () => void; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (open) ref.current!.showModal()
    else ref.current!.close()
  }, [open])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={onClose}
      onPointerDown={(e) => e.target === ref.current && onClose()}
      className={cn('w-[min(92vw,460px)] border border-line bg-panel text-ink shadow-pop', className)}
    >
      {open && (
        <>
          <header className="flex h-bar items-center justify-between border-b border-line pr-2 pl-4">
            <h2 className="text-lg font-medium">{title}</h2>
            <IconButton label="Close" onClick={onClose}>
              <X />
            </IconButton>
          </header>
          {children}
        </>
      )}
    </dialog>
  )
}

