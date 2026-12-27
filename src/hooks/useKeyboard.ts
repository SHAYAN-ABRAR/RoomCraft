import { useEffect } from 'react'
import type { ViewMode } from '@/lib/types'
import { isTyping } from '@/lib/utils'
import { useStage } from '@/scene/stage'
import { useDesignStore } from '@/store/useDesignStore'

const STEP = 0.05 // m
const TURN = Math.PI / 12
const VIEWS: Record<string, ViewMode> = { 1: 'orbit', 2: 'top', 3: 'plan2d', 4: 'firstPerson' }
const NUDGE: Record<string, [number, number]> = { ArrowUp: [0, -STEP], ArrowDown: [0, STEP], ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0] }

/** Editor shortcuts. Single keys stay out of the way of typing, dialogs and sliders. */
export function useKeyboard() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e)) return
      const s = useDesignStore.getState()
      if (s.phase !== 'editor') return
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
      // The first Escape closes an open menu, and nothing else.
      if (key === 'Escape' && document.querySelector(':popover-open')) return
      const mod = e.ctrlKey || e.metaKey
      const walking = s.view === 'firstPerson'
      const run = (f: () => unknown) => {
        e.preventDefault()
        f()
      }

      // Looking around works on shared designs too.
      if (!mod && !e.altKey) {
        if (VIEWS[key]) return s.setView(VIEWS[key])
        if (key === 'f') return useStage.getState().view?.engine.reframe()
        if (key === 'd' && !walking) return s.toggleDimensions()
        if (key === 'Escape' && walking) return s.setView('orbit')
      }
      if (s.viewOnly) return

      if (mod) {
        if (key === 'z') run(e.shiftKey ? s.redo : s.undo)
        else if (key === 'y') run(s.redo)
        else if (key === 'd' && s.selectedId) run(() => s.duplicateFurniture(s.selectedId!))
        return
      }
      if (e.altKey) return
      if (key === '/') return run(() => document.getElementById('command')?.focus())
      if (key === 'g') return s.toggleGridSnap()
      // In a walkthrough W, A, S, D and the arrows move the person, not the furniture.
      if (key === 'w' && !walking) return s.toggleWallSnap()

      const id = s.selectedId
      if (!id) return
      if (key === 'Escape') return s.select(null)
      if (key === 'Delete' || key === 'Backspace') return run(() => (s.furniture.some((f) => f.id === id) ? s.removeFurniture(id) : s.removeOpening(id)))
      if (key === 'r') return s.rotateFurniture(id, e.shiftKey ? -TURN : TURN)
      if (key === 'l') return s.toggleLock(id)
      const by = NUDGE[key]
      // Sliders and radio buttons use the arrow keys themselves.
      if (by && !walking && !(e.target as HTMLElement).closest('input'))
        run(() => {
          if (!e.repeat) s.beginInteraction()
          s.nudgeFurniture(id, ...by)
        })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
