import { create } from 'zustand'
import type { Vec2 } from '@/lib/types'
import type { Telemetry } from './engine'
import type { View } from './interact'

/** What the interface needs to know about the picture while it runs. None of it belongs to a design. */
interface Stage {
  /** Null until the canvas exists, and for good when the browser cannot draw in 3D. */
  view: View | null
  /** Share of the materials that are ready. The first picture appears at 1. */
  loaded: number
  telemetry: Telemetry | null
  /** Floor position under the pointer. */
  cursor: Vec2 | null
}

export const useStage = create<Stage>(() => ({ view: null, loaded: 0, telemetry: null, cursor: null }))
