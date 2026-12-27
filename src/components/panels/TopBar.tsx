import { useState, type ReactNode } from 'react'
import { Download, FileJson, Image, PenLine, Plus, Redo2, Share2, Sheet, Undo2 } from 'lucide-react'
import type { Unit } from '@/lib/types'
import { ALL_UNITS } from '@/lib/units'
import { download, exportBOM, exportJSON, svgToPng } from '@/lib/export'
import { useDesignStore } from '@/store/useDesignStore'
import { useStage } from '@/scene/stage'
import { Button, IconButton, Logo, NameField } from '@/components/ui/controls'
import { theme } from '@/theme'
import { ShareDialog } from './ShareDialog'

export const Bar = ({ children }: { children: ReactNode }) => (
  <header className="flex min-w-0 items-center gap-2 bg-panel px-3 [grid-area:top] max-sm:gap-1">
    <Logo />
    {children}
  </header>
)

/** Words where there is room for them, an icon on phones. */
const Slim = ({ icon, children }: { icon: ReactNode; children: ReactNode }) => (
  <>
    <span className="sm:hidden [&_svg]:size-4">{icon}</span>
    <span className="max-sm:sr-only">{children}</span>
  </>
)
const SLIM = 'max-sm:w-row max-sm:px-0'

function UnitPicker() {
  const unit = useDesignStore((s) => s.unit)
  const setUnit = useDesignStore((s) => s.setUnit)
  return (
    <select aria-label="Units" title="Units" value={unit} onChange={(e) => setUnit(e.target.value as Unit)} className="h-row rounded-sm bg-frame px-2 font-mono text-sm text-ink-2 hover:text-ink">
      {ALL_UNITS.map((u) => (
        <option key={u}>{u}</option>
      ))}
    </select>
  )
}

/** The view on screen as a picture: the 3D render, or the plan as ink on white. */
async function savePicture() {
  const { room, view } = useDesignStore.getState()
  const plan = document.querySelector<SVGSVGElement>('svg#plan')
  const blob = view === 'plan2d' && plan ? await svgToPng(plan, theme.plan.sheet) : await useStage.getState().view?.engine.capture()
  if (blob) download(`${room!.name} ${view === 'plan2d' ? 'plan' : '3D'}.png`, blob)
}

function ExportMenu() {
  const [busy, setBusy] = useState(false)
  const { room, furniture, unit } = useDesignStore()
  const entries: [ReactNode, string, string, () => unknown][] = [
    [<Image key="i" />, 'Picture', 'What you see now, as a PNG', savePicture],
    [<Sheet key="i" />, 'Shopping list', 'Every piece with its size, as a CSV', () => exportBOM(furniture, unit)],
    [<FileJson key="i" />, 'Design file', 'Open it again here or on another computer', () => exportJSON(room!, furniture)],
  ]
  return (
    <>
      <Button look="quiet" popoverTarget="export" disabled={busy} className={SLIM}>
        <Slim icon={<Download />}>{busy ? 'Saving…' : 'Export'}</Slim>
      </Button>
      <div id="export" popover="auto" className="inset-[calc(var(--spacing-bar)+1px)_0_auto_auto] m-0 w-72 border-b border-l border-line bg-panel text-ink shadow-pop">
        {entries.map(([icon, name, what, run]) => (
          <button
            key={name}
            type="button"
            popoverTarget="export"
            popoverTargetAction="hide"
            onClick={async () => {
              setBusy(true)
              try {
                await run()
              } finally {
                setBusy(false)
              }
            }}
            className="flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-raised [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:text-ink-3"
          >
            {icon}
            <span>
              {name}
              <span className="block text-sm text-ink-3">{what}</span>
            </span>
          </button>
        ))}
      </div>
    </>
  )
}

export function TopBar() {
  const s = useDesignStore()
  const [sharing, setSharing] = useState(false)
  return (
    <Bar>
      <NameField label="Room name" value={s.room!.name} fallback="My room" onChange={(name) => s.patchRoom({ name })} onBegin={s.beginInteraction} className="field-sizing-content max-w-56 min-w-16 max-sm:max-w-24" />
      <span className="mx-1 h-4 w-px bg-line" />
      <IconButton label="Undo (Ctrl+Z)" disabled={!s.past.length} onClick={s.undo}>
        <Undo2 />
      </IconButton>
      <IconButton label="Redo (Ctrl+Shift+Z)" disabled={!s.future.length} onClick={s.redo}>
        <Redo2 />
      </IconButton>
      <span className="ml-auto" />
      <span className="max-sm:hidden">
        <UnitPicker />
      </span>
      <ExportMenu />
      <Button look="quiet" className={SLIM} onClick={() => setSharing(true)}>
        <Slim icon={<Share2 />}>Share</Slim>
      </Button>
      <Button className={SLIM} onClick={() => s.setPhase('onboarding')}>
        <Slim icon={<Plus />}>New room</Slim>
      </Button>
      <ShareDialog open={sharing} onClose={() => setSharing(false)} />
    </Bar>
  )
}

export function ViewerBar({ onEdit }: { onEdit: () => void }) {
  const room = useDesignStore((s) => s.room)
  return (
    <Bar>
      <span className="truncate font-medium">{room!.name}</span>
      <span className="text-sm text-ink-3 max-sm:hidden">Shared with you to look at</span>
      <span className="ml-auto" />
      <UnitPicker />
      <Button look="main" onClick={onEdit}>
        <PenLine className="size-3.5" /> Edit a copy
      </Button>
    </Bar>
  )
}
