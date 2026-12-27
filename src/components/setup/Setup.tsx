import { useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { Unit } from '@/lib/types'
import { ALL_UNITS } from '@/lib/units'
import { exportJSON } from '@/lib/export'
import { sceneItems, useDesignStore } from '@/store/useDesignStore'
import { Button, Check, Segmented } from '@/components/ui/controls'
import { Bar } from '@/components/panels/TopBar'
import { RoomSize } from '@/components/panels/RoomPanel'
import { OpenDialog } from './OpenDialog'
import { TracePlan } from './TracePlan'

const UNITS = ALL_UNITS.map((value: Unit) => ({ value, label: <span className="font-mono">{value}</span> }))

export function SetupBar() {
  const { room, setPhase } = useDesignStore()
  return (
    <Bar>
      <span className="font-medium">RoomCraft</span>
      {room && (
        <Button look="quiet" className="ml-auto" onClick={() => setPhase('editor')}>
          <ArrowLeft className="size-3.5" /> Back to {room.name}
        </Button>
      )}
    </Bar>
  )
}

/** Sizing a room: the form on the left is the room on the right. */
export function Setup() {
  const s = useDesignStore()
  const [plan, setPlan] = useState<File | null>(null)
  const [opening, setOpening] = useState(false)
  const chooser = useRef<HTMLInputElement>(null)
  return (
    <div className="flex flex-col overflow-y-auto bg-panel p-6 [grid-area:left]">
      <h1 className="text-xl font-semibold text-balance">Start with your room’s size</h1>
      <p className="mt-2 mb-6 text-ink-2">Pull a tape or type a measurement. Doors, windows and furniture come next, and every number can still change.</p>
      <RoomSize room={s.draft} onChange={s.setDraft} />
      <Segmented label="Units" value={s.unit} options={UNITS} onChange={s.setUnit} className="mt-6" />
      <div className="mt-3">
        <Check label="Start with sample furniture" checked={s.furnished} onChange={s.setFurnished} />
      </div>
      <Button look="main" className="mt-4 h-10 text-base" onClick={() => s.createRoom(s.draft, sceneItems(s))}>
        Start planning
      </Button>
      {s.room && (
        <p className="mt-2 text-sm text-ink-2">
          This replaces “{s.room.name}”, which is only saved in this browser.{' '}
          <button type="button" className="text-ink underline underline-offset-2" onClick={() => exportJSON(s.room!, s.furniture)}>
            Save it to a file first
          </button>
        </p>
      )}
      <div className="mt-8 grid grid-cols-2 gap-2 border-t border-line pt-4">
        <Button onClick={() => chooser.current!.click()}>Trace a floor plan</Button>
        <Button onClick={() => setOpening(true)}>Open a design</Button>
      </div>
      <input
        ref={chooser}
        type="file"
        accept="image/*"
        aria-label="Picture of a floor plan"
        className="hidden"
        onChange={(e) => {
          setPlan(e.target.files?.[0] ?? null)
          // Choosing the same file again should open it again.
          e.target.value = ''
        }}
      />
      <TracePlan
        file={plan}
        unit={s.unit}
        onClose={() => setPlan(null)}
        onDone={(size) => {
          s.setDraft(size)
          setPlan(null)
        }}
      />
      <OpenDialog open={opening} onClose={() => setOpening(false)} />
    </div>
  )
}
