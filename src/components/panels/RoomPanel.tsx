import { AppWindow, DoorOpen, Plus } from 'lucide-react'
import type { Room } from '@/lib/types'
import { FLOOR_KINDS } from '@/scene/materials'
import { STYLE_PRESETS } from '@/data/styles'
import { footprint } from '@/lib/units'
import { useDesignStore } from '@/store/useDesignStore'
import { Button, MaterialPicker, Section, Tape } from '@/components/ui/controls'
import { useGesture } from '@/hooks/useGesture'
import { Row } from './Outliner'

const WALL_COLORS = [...new Set(STYLE_PRESETS.map((p) => p.wallColor))]

const WALL_NAME = { north: 'North wall', south: 'South wall', east: 'East wall', west: 'West wall' }

export function RoomSize({ room, onChange, onBegin }: { room: Room; onChange: (patch: Partial<Room>) => void; onBegin?: () => void }) {
  const unit = useDesignStore((s) => s.unit)
  const common = { unit, onBegin }
  return (
    <div className="space-y-3">
      <Tape label="Width" value={room.width} min={1.5} max={12} onChange={(width) => onChange({ width })} {...common} />
      <Tape label="Length" value={room.length} min={1.5} max={12} onChange={(length) => onChange({ length })} {...common} />
      <Tape label="Ceiling height" value={room.height} min={2.2} max={4} onChange={(height) => onChange({ height })} {...common} />
    </div>
  )
}

export function RoomPanel() {
  const { room, unit, patchRoom, beginInteraction, addOpening, select, selectedId } = useDesignStore()
  // The browser's colour dialog reports every shade on the way to the final one.
  const mixing = useGesture(beginInteraction)
  if (!room) return null
  const paint = (wallColor: string) => {
    mixing.change()
    patchRoom({ wallColor })
  }
  return (
    <>
      <Section title="Size">
        {/* The last undo step is where everything stood when the tape was taken up. */}
        <RoomSize room={room} onChange={(size) => patchRoom(size, useDesignStore.getState().past.at(-1))} onBegin={beginInteraction} />
        <div className="mt-3">
          <Tape label="Wall thickness" value={room.wallThickness} min={0.05} max={0.4} unit={unit} onChange={(wallThickness) => patchRoom({ wallThickness })} onBegin={beginInteraction} />
        </div>
      </Section>
      <Section title="Doors and windows">
        <ul className="-mx-3">
          {room.openings.map((o) => (
            <Row key={o.id} icon={o.type === 'door' ? <DoorOpen /> : <AppWindow />} name={o.type === 'door' ? 'Door' : 'Window'} note={WALL_NAME[o.wall]} detail={footprint(o.width, o.height, unit)} on={o.id === selectedId} onClick={() => select(o.id)} />
          ))}
        </ul>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Button onClick={() => addOpening('door')}>
            <Plus className="size-3.5" /> Add door
          </Button>
          <Button onClick={() => addOpening('window')}>
            <Plus className="size-3.5" /> Add window
          </Button>
        </div>
      </Section>
      <Section title="Finishes">
        <MaterialPicker
          label="Floor"
          value={room.floorMaterial}
          kinds={FLOOR_KINDS}
          onChange={(floorMaterial) => {
            beginInteraction()
            patchRoom({ floorMaterial })
          }}
        />
        <div className="mt-3 mb-1.5 text-sm text-ink-2">Wall colour</div>
        <div className="grid grid-cols-6 gap-1">
          {WALL_COLORS.map((c) => (
            <button key={c} type="button" aria-label={`Paint the walls ${c}`} title={c} aria-pressed={c === room.wallColor} onPointerDown={mixing.start} onClick={() => paint(c)} className="swatch relative aspect-square rounded-sm outline-ink-3 hover:outline-1 aria-pressed:outline-2 aria-pressed:outline-tape" style={{ background: c }} />
          ))}
          <label title="Any colour" className="relative grid aspect-square place-items-center rounded-sm border border-line hover:border-ink-3">
            <Plus className="size-3.5 text-ink-2" />
            <input type="color" aria-label="Any wall colour" className="absolute inset-0 size-full cursor-pointer opacity-0" value={room.wallColor} onClick={mixing.start} onChange={(e) => paint(e.target.value)} />
          </label>
        </div>
      </Section>
    </>
  )
}
