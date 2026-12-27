import { Copy, Lock, LockOpen, RotateCcw, RotateCw, Trash2 } from 'lucide-react'
import type { FurnitureItem, FurnitureKind, Opening, Room, WallSide } from '@/lib/types'
import { distanceToNearestWall } from '@/lib/geometry'
import { wallLength } from '@/lib/layout'
import { CATALOG_BY_KIND } from '@/data/catalog'
import { formatLength } from '@/lib/units'
import { clamp } from '@/lib/utils'
import { useDesignStore, useSelectedItem, useSelectedOpening } from '@/store/useDesignStore'
import { Button, Check, IconButton, LengthField, MaterialPicker, NameField, Section, Segmented, Stepper, Tape } from '@/components/ui/controls'

/** The parts each kind of furniture can be built with: counts as [default, least, most], switches as a name. */
const PARTS: Partial<Record<FurnitureKind, Record<string, [string, number, number, number] | string>>> = {
  wardrobe: { doors: ['Doors', 3, 1, 8], handles: 'Handles' },
  cabinet: { doors: ['Doors', 2, 1, 6], handles: 'Handles' },
  dresser: { drawers: ['Drawers', 6, 1, 12], handles: 'Handles' },
  nightstand: { drawers: ['Drawers', 2, 1, 4], handles: 'Handles' },
  tvUnit: { drawers: ['Drawers', 2, 1, 6], handles: 'Handles', led: 'Light strip' },
  dressingTable: { drawers: ['Drawers', 3, 1, 6], mirror: 'Mirror' },
  desk: { drawers: ['Drawers', 2, 0, 5], panel: 'Back panel' },
  bookshelf: { shelves: ['Shelves', 5, 2, 9], back: 'Back panel' },
  sofa: { seats: ['Seats', 3, 1, 6], cushions: 'Cushions' },
  armchair: { cushions: 'Cushions' },
  coffeeTable: { shelf: 'Lower shelf' },
}

const degrees = (rad: number) => ((Math.round((rad * 180) / Math.PI) % 360) + 360) % 360

function Furniture({ item, room }: { item: FurnitureItem; room: Room }) {
  const s = useDesignStore()
  const { unit } = s
  /** One finished change, recorded as one undo step. */
  const set = (patch: Partial<FurnitureItem>) => {
    s.beginInteraction()
    s.patchFurniture(item.id, patch)
  }
  const size = (axis: 'w' | 'h' | 'd') => (v: number) => s.patchFurniture(item.id, { size: { ...item.size, [axis]: v } })
  const parts = Object.entries(PARTS[item.kind] ?? {})
  const flat = item.kind === 'rug'
  return (
    <>
      <div className="flex h-bar shrink-0 items-center gap-1 border-b border-line pr-2 pl-3">
        <NameField label="Name" value={item.name} fallback={CATALOG_BY_KIND[item.kind].label} onChange={(name) => s.patchFurniture(item.id, { name })} onBegin={s.beginInteraction} className="-ml-1 flex-1" />
        <IconButton label="Duplicate (Ctrl+D)" onClick={() => s.duplicateFurniture(item.id)}>
          <Copy />
        </IconButton>
        <IconButton label={item.locked ? 'Unlock (L)' : 'Lock in place (L)'} on={item.locked} onClick={() => s.toggleLock(item.id)}>
          {item.locked ? <Lock /> : <LockOpen />}
        </IconButton>
        <IconButton label="Remove (Delete)" className="hover:text-bad" onClick={() => s.removeFurniture(item.id)}>
          <Trash2 />
        </IconButton>
      </div>
      <Section title="Size">
        <div className="space-y-3">
          <Tape label="Width" value={item.size.w} min={0.2} max={4} unit={unit} onChange={size('w')} onBegin={s.beginInteraction} />
          <Tape label="Depth" value={item.size.d} min={0.2} max={4} unit={unit} onChange={size('d')} onBegin={s.beginInteraction} />
          {!flat && <Tape label="Height" value={item.size.h} min={0.2} max={4} unit={unit} onChange={(h) => size('h')(Math.min(h, room.height))} onBegin={s.beginInteraction} />}
        </div>
      </Section>
      <Section title="Position">
        <div className="grid grid-cols-2 gap-2">
          <LengthField label="Position across the room" prefix={<span className="pl-2 text-x">X</span>} value={item.position.x} min={0} max={room.width} unit={unit} onChange={(x) => set({ position: { ...item.position, x } })} />
          <LengthField label="Position along the room" prefix={<span className="pl-2 text-z">Z</span>} value={item.position.z} min={0} max={room.length} unit={unit} onChange={(z) => set({ position: { ...item.position, z } })} />
        </div>
        <div className="mt-2 flex items-center justify-between text-sm text-ink-2">
          Turned
          <span className="flex items-center gap-1">
            <IconButton label="Turn 15° left (R)" onClick={() => s.rotateFurniture(item.id, Math.PI / 12)}>
              <RotateCcw />
            </IconButton>
            <output className="w-10 text-center font-mono text-ink">{degrees(-item.rotation)}°</output>
            <IconButton label="Turn 15° right (Shift+R)" onClick={() => s.rotateFurniture(item.id, -Math.PI / 12)}>
              <RotateCw />
            </IconButton>
            <Button className="ml-1" onClick={() => s.rotateFurniture(item.id, -Math.PI / 2)}>
              Turn 90°
            </Button>
          </span>
        </div>
        <p className="mt-2 flex justify-between text-sm text-ink-2">
          Gap to the nearest wall <span className="font-mono text-ink">{formatLength(distanceToNearestWall(item, room), unit)}</span>
        </p>
      </Section>
      <Section title="Finish">
        <MaterialPicker label="Material" value={item.material} onChange={(material) => set({ material })} />
      </Section>
      {parts.length > 0 && (
        <Section title="Parts">
          {parts.map(([key, p]) => {
            const v = item.params[key]
            return typeof p === 'string' ? (
              <Check key={key} label={p} checked={v !== false} onChange={(on) => set({ params: { ...item.params, [key]: on } })} />
            ) : (
              <Stepper key={key} label={p[0]} value={typeof v === 'number' ? clamp(Math.round(v), p[2], p[3]) : p[1]} min={p[2]} max={p[3]} onChange={(n) => set({ params: { ...item.params, [key]: n } })} />
            )
          })}
        </Section>
      )}
    </>
  )
}

const WALLS: { value: WallSide; label: string }[] = [
  { value: 'north', label: 'North' },
  { value: 'east', label: 'East' },
  { value: 'south', label: 'South' },
  { value: 'west', label: 'West' },
]

function Hole({ opening: o, room }: { opening: Opening; room: Room }) {
  const s = useDesignStore()
  const door = o.type === 'door'
  const name = door ? 'Door' : 'Window'
  const common = { unit: s.unit, onBegin: s.beginInteraction }
  const set = (patch: Partial<Opening>) => s.patchOpening(o.id, patch)
  return (
    <>
      <div className="flex h-bar shrink-0 items-center justify-between border-b border-line pr-2 pl-3">
        <h3 className="font-medium">{name}</h3>
        <IconButton label="Remove (Delete)" className="hover:text-bad" onClick={() => s.removeOpening(o.id)}>
          <Trash2 />
        </IconButton>
      </div>
      <Section title="Place">
        <Segmented
          label="Wall"
          value={o.wall}
          options={WALLS}
          onChange={(wall) => {
            s.beginInteraction()
            set({ wall })
          }}
          className="mb-3"
        />
        <Tape label="Centre, from the corner" value={o.offset} min={0} max={wallLength(room, o.wall)} onChange={(offset) => set({ offset })} {...common} />
      </Section>
      <Section title="Size">
        <div className="space-y-3">
          <Tape label="Width" value={o.width} min={0.4} max={Math.min(4, wallLength(room, o.wall))} onChange={(width) => set({ width })} {...common} />
          <Tape label="Height" value={o.height} min={door ? 1.6 : 0.4} max={Math.min(2.6, room.height)} onChange={(height) => set({ height })} {...common} />
          {!door && <Tape label="Sill above the floor" value={o.sill} min={0} max={1.8} onChange={(sill) => set({ sill })} {...common} />}
        </div>
        {!door && (
          <div className="mt-2">
            <Check
              label="Curtains"
              checked={o.curtains !== false}
              onChange={(curtains) => {
                s.beginInteraction()
                set({ curtains })
              }}
            />
          </div>
        )}
      </Section>
    </>
  )
}

/** Whatever is selected, or null when nothing is. */
export function Details() {
  const room = useDesignStore((s) => s.room)
  const item = useSelectedItem()
  const opening = useSelectedOpening()
  if (!room) return null
  return item ? <Furniture key={item.id} item={item} room={room} /> : opening ? <Hole key={opening.id} opening={opening} room={room} /> : null
}
