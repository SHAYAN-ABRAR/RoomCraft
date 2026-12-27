import { Grid2x2, Magnet, Ruler, Scan } from 'lucide-react'
import type { RenderStyle, ViewMode } from '@/lib/types'
import { useDesignStore } from '@/store/useDesignStore'
import { useStage } from '@/scene/stage'
import { IconButton, Segmented, type Choice } from '@/components/ui/controls'

const VIEWS: Choice<ViewMode>[] = [
  { value: 'orbit', label: '3D', hint: 'Look at the room from outside (1)' },
  { value: 'top', label: 'Top', hint: 'Straight down, in 3D (2)' },
  { value: 'plan2d', label: 'Plan', hint: 'Floor plan drawing (3)' },
  { value: 'firstPerson', label: 'Walk', hint: 'Stand in the room at eye height (4)' },
]
const LOOKS: Choice<RenderStyle>[] = [
  { value: 'realistic', label: 'Real', hint: 'Materials and light' },
  { value: 'section', label: 'Section', hint: 'Cut every wall down to a curb' },
  { value: 'wireframe', label: 'Lines', hint: 'Edges only' },
]

export function ViewportBar() {
  const s = useDesignStore()
  const drawn = s.view === 'plan2d'
  const looks = LOOKS.map((o) => ({ ...o, disabled: drawn || (o.value === 'section' && s.view === 'firstPerson') }))
  return (
    <div className="flex h-[calc(var(--spacing-row)+10px)] shrink-0 items-center gap-2 overflow-x-auto bg-panel px-2" role="toolbar" aria-label="View">
      <Segmented label="View" value={s.view} options={VIEWS} onChange={s.setView} />
      <Segmented label="Look" value={s.renderStyle} options={looks} onChange={s.setRenderStyle} />
      <div className="ml-auto flex shrink-0">
        {!s.viewOnly && (
          <>
            <IconButton label="Move in 5 cm steps (G)" on={s.gridSnap} onClick={s.toggleGridSnap}>
              <Grid2x2 />
            </IconButton>
            <IconButton label="Pull pieces flush to nearby walls (W)" on={s.snapToWalls} onClick={s.toggleWallSnap}>
              <Magnet />
            </IconButton>
          </>
        )}
        <IconButton label="Show dimensions (D)" on={s.showDimensions} onClick={s.toggleDimensions}>
          <Ruler />
        </IconButton>
        <IconButton label="Fit the room in view (F)" disabled={drawn} onClick={() => useStage.getState().view?.engine.reframe()}>
          <Scan />
        </IconButton>
      </div>
    </div>
  )
}
