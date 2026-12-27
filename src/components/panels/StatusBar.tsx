import { useStage } from '@/scene/stage'
import { SAMPLES } from '@/scene/engine'
import { formatLength } from '@/lib/units'
import { useInsights } from '@/hooks/useInsights'
import { useDesignStore } from '@/store/useDesignStore'

function Cursor() {
  const p = useStage((s) => s.cursor)
  const room = useDesignStore((s) => s.room)
  const unit = useDesignStore((s) => s.unit)
  if (!p || !room || p.x < 0 || p.z < 0 || p.x > room.width || p.z > room.length) return null
  const show = (v: number) => formatLength(v, unit).padStart(8)
  return (
    <span className="whitespace-pre max-sm:hidden">
      <span className="text-x">X</span>
      {show(p.x)} <span className="text-z">Z</span>
      {show(p.z)}
    </span>
  )
}

function Renderer() {
  const t = useStage((s) => s.telemetry)
  const canvas = useStage((s) => s.view?.canvas)
  const drawn = useDesignStore((s) => s.view === 'plan2d')
  if (!t || !canvas || drawn) return null
  const still = t.samples >= SAMPLES
  return (
    <span className="ml-auto flex gap-4 whitespace-pre">
      <span className="max-md:hidden" title="Size of the picture, and the share of it being drawn while things move">
        {canvas.width}×{canvas.height} {String(Math.round(t.scale * 100)).padStart(3)}%
      </span>
      <span className="max-md:hidden" title="Once the picture is still, frames are averaged for smooth edges, soft shadows and lens blur">
        {t.baking ? 'light' : 'refine'} {String(t.samples).padStart(2)}/{SAMPLES}
      </span>
      <span title="The renderer stops when nothing moves">{still ? '  idle ' : `${String(Math.round(t.fps)).padStart(3)} fps`}</span>
    </span>
  )
}

export function StatusBar() {
  const failed = useDesignStore((s) => s.saveFailed)
  const bad = useInsights().filter((i) => i.tone !== 'good').length
  const select = useDesignStore((s) => s.select)
  return (
    <footer className="flex items-center gap-4 overflow-hidden bg-panel px-3 font-mono text-xs text-ink-3 [grid-area:status] max-[960px]:hidden">
      {failed ? <span className="text-bad">Not saved: this browser refuses to store the design. Export it to keep it.</span> : <span>Saved in this browser</span>}
      <button type="button" className="hover:text-ink" title="Show the checks" onClick={() => select(null)}>
        {bad ? <span className="text-warn">{bad === 1 ? '1 thing to check' : `${bad} things to check`}</span> : 'No problems'}
      </button>
      <Cursor />
      <Renderer />
    </footer>
  )
}
