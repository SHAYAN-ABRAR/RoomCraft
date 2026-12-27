import { Component, useEffect, useState, type ReactNode } from 'react'
import { sceneRoom, useDesignStore } from '@/store/useDesignStore'
import { RoomCanvas } from '@/scene/RoomCanvas'
import { floorPoint } from '@/scene/interact'
import { useStage } from '@/scene/stage'
import { useMedia } from '@/hooks/useMeasure'
import { Button } from '@/components/ui/controls'
import { CommandLine } from './CommandLine'
import { Hud } from './Hud'
import { PlanDrawing } from './PlanDrawing'
import { ViewportBar } from './ViewportBar'

const can3D = () => {
  const gl = document.createElement('canvas').getContext('webgl2')
  // Browsers only allow a handful of these at once.
  gl?.getExtension('WEBGL_lose_context')?.loseContext()
  return !!gl
}

/** An error in the 3D view stays in there, and does not take the page with it. */
class Guard extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch() {
    this.props.onFail()
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

const NOTE = 'absolute inset-x-0 bottom-0 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-frame/90 px-3 py-2 text-sm text-ink-2'

/** One canvas for the whole visit: the setup screen, the editor and shared designs all look through it. */
export function Viewport() {
  const [works] = useState(can3D)
  const room = useDesignStore(sceneRoom)
  const plan = useDesignStore((s) => s.view === 'plan2d')
  const walking = useDesignStore((s) => s.view === 'firstPerson')
  const setup = useDesignStore((s) => s.phase !== 'editor')
  const viewOnly = useDesignStore((s) => s.viewOnly)
  const view = useStage((s) => s.view)
  const loaded = useStage((s) => s.loaded)
  const touch = useMedia('(pointer: coarse)')
  // The 3D view can go at any time: a driver resets, a phone runs short of memory. The plan takes over, and
  // a fresh canvas starts from nothing: by itself the first time, by hand if that does not last either.
  const [stopped, setStopped] = useState(false)
  const [life, setLife] = useState(0)
  const restart = () => {
    setLife((n) => n + 1)
    setStopped(false)
  }
  useEffect(() => {
    if (!stopped || life) return
    const again = setTimeout(restart, 1500)
    return () => clearTimeout(again)
  }, [stopped, life])
  const drawing = plan || loaded < 1 || stopped

  useEffect(() => {
    if (!view) return
    const track = (e: PointerEvent) => useStage.setState({ cursor: floorPoint(view, e) })
    const leave = () => useStage.setState({ cursor: null })
    view.canvas.addEventListener('pointermove', track)
    view.canvas.addEventListener('pointerleave', leave)
    return () => {
      view.canvas.removeEventListener('pointermove', track)
      view.canvas.removeEventListener('pointerleave', leave)
    }
  }, [view])

  if (!room) return null
  return (
    <main className="flex min-h-0 min-w-0 flex-col gap-px [grid-area:view]">
      {!setup && <ViewportBar />}
      <div className="relative min-h-0 flex-1 overflow-hidden bg-well">
        {works && !stopped && (
          <Guard key={life} onFail={() => setStopped(true)}>
            <RoomCanvas room={room} hidden={plan} onLost={() => setStopped(true)} />
          </Guard>
        )}
        {view && !drawing && <Hud view={view} />}
        {drawing && <PlanDrawing id="plan" />}
        {!works && <p className="absolute inset-x-0 bottom-3 text-center text-sm text-ink-2">This browser cannot draw in 3D, so you are working on the floor plan.</p>}
        {stopped && !plan && (
          <div className={NOTE} role="status">
            The 3D view stopped. Your design is safe, and the plan still works.
            <Button onClick={restart}>Start 3D again</Button>
          </div>
        )}
        {works && !stopped && !plan && loaded < 1 && (
          <div className={NOTE} role="status">
            Preparing the 3D view. The first visit takes longest.
            <progress value={loaded} className="h-1 w-32 accent-tape" />
          </div>
        )}
        {walking && !drawing && (
          <p className="pointer-events-none absolute right-3 bottom-3 bg-frame/85 px-2 py-1 text-sm text-ink-2">
            {touch ? 'Drag to look around. Double-tap the floor to walk there.' : 'Drag to look around. Walk with W A S D or the arrow keys, or double-click the floor.'}
          </p>
        )}
      </div>
      {!setup && !viewOnly && <CommandLine />}
    </main>
  )
}
