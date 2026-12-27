import { useEffect, useState, type ReactNode } from 'react'
import type { FurnitureItem, Room } from '@/lib/types'
import { clearShareHash, decodeDesign, readShareCodeFromUrl } from '@/lib/share'
import { exportJSON } from '@/lib/export'
import { cn } from '@/lib/utils'
import { pausePersistence, resumePersistence, useDesignStore } from '@/store/useDesignStore'
import { useKeyboard } from '@/hooks/useKeyboard'
import { useMedia } from '@/hooks/useMeasure'
import { Button, Dialog } from '@/components/ui/controls'
import { Viewport } from '@/components/viewport/Viewport'
import { Details } from '@/components/panels/Details'
import { Library } from '@/components/panels/Library'
import { Outliner } from '@/components/panels/Outliner'
import { Report } from '@/components/panels/Report'
import { RoomPanel } from '@/components/panels/RoomPanel'
import { StatusBar } from '@/components/panels/StatusBar'
import { Styles } from '@/components/panels/Styles'
import { TopBar, ViewerBar } from '@/components/panels/TopBar'
import { Setup, SetupBar } from '@/components/setup/Setup'

const Inspector = () => (useDesignStore((s) => !!s.selectedId) ? <Details /> : <Report />)

const TABS: [string, () => ReactNode][] = [
  ['Library', Library],
  ['Styles', Styles],
  ['Room', RoomPanel],
]

/** Panels on the left, or along the bottom when the window is narrow. */
function Dock({ tabs }: { tabs: [string, () => ReactNode][] }) {
  const [open, setOpen] = useState(0)
  const Panel = tabs[Math.min(open, tabs.length - 1)][1]
  return (
    <aside className="flex min-h-0 flex-col bg-panel [grid-area:left]">
      <div role="tablist" className="flex h-[calc(var(--spacing-row)+10px)] shrink-0 border-b border-line px-1">
        {tabs.map(([name], i) => (
          <button
            key={i}
            type="button"
            role="tab"
            aria-selected={i === open}
            aria-controls="dock"
            onClick={() => setOpen(i)}
            className={cn('min-w-0 flex-1 truncate border-b-2 border-transparent px-2 text-ink-3 hover:text-ink', i === open && 'border-tape text-ink')}
          >
            {name}
          </button>
        ))}
      </div>
      <div id="dock" role="tabpanel" className="min-h-0 flex-1 overflow-y-auto">
        <Panel />
      </div>
    </aside>
  )
}

export default function App() {
  const editor = useDesignStore((s) => s.phase === 'editor' && !!s.room)
  const viewOnly = useDesignStore((s) => s.viewOnly)
  const narrow = useMedia('(max-width: 960px)')
  /** The visitor's own design, set aside while they look at a shared one. */
  const [own, setOwn] = useState<{ room: Room; furniture: FurnitureItem[] } | null>(null)
  const [asking, setAsking] = useState(false)
  const [broken, setBroken] = useState(false)
  // Only the name: the piece itself changes with every frame of a drag, and everything hangs off this component.
  const picked = useDesignStore((s) => s.furniture.find((f) => f.id === s.selectedId)?.name)
  useKeyboard()

  // A share link (#v=…) opens somebody else's design to look at.
  useEffect(() => {
    const open = () => {
      const code = readShareCodeFromUrl()
      if (code === null) return
      const d = decodeDesign(code)
      if (!d) return setBroken(true)
      const { room, furniture, viewOnly: already, loadDesign } = useDesignStore.getState()
      if (!already && room) setOwn({ room, furniture })
      pausePersistence()
      loadDesign(d.room, d.furniture, { viewOnly: true })
    }
    open()
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
  }, [])

  const takeCopy = () => {
    resumePersistence()
    clearShareHash()
    useDesignStore.setState({ viewOnly: false })
    setAsking(false)
    setOwn(null)
  }

  return (
    <div className="shell" data-mode={!editor ? 'setup' : viewOnly ? 'viewer' : 'editor'}>
      {!editor ? <SetupBar /> : viewOnly ? <ViewerBar onEdit={() => (own ? setAsking(true) : takeCopy())} /> : <TopBar />}
      {!editor ? <Setup /> : !viewOnly && <Dock tabs={narrow ? [...TABS, [picked ?? 'Details', Inspector]] : TABS} />}
      <Viewport />
      {editor && !viewOnly && !narrow && (
        <aside className="flex min-h-0 flex-col bg-panel [grid-area:right]">
          <Outliner />
          <div className="min-h-0 flex-1 overflow-y-auto">
            <Inspector />
          </div>
        </aside>
      )}
      {editor && !viewOnly && <StatusBar />}
      <Dialog
        title="This link does not work"
        open={broken}
        onClose={() => {
          clearShareHash()
          setBroken(false)
        }}
      >
        <p className="p-4 text-ink-2">Part of it is missing or was changed on the way. Ask for the link again, and copy all of it, including everything after the # sign.</p>
      </Dialog>
      <Dialog title="Replace your own design?" open={asking} onClose={() => setAsking(false)}>
        <div className="p-4">
          <p className="mb-4 text-ink-2">Only one design is kept in this browser. Editing this copy replaces your “{own?.room.name}”.</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={() => own && exportJSON(own.room, own.furniture)}>Save mine to a file</Button>
            <Button look="main" onClick={takeCopy}>
              Replace and edit
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}
