import { Plane, Raycaster, Vector2, Vector3, type PerspectiveCamera } from 'three'
import type { FurnitureItem, Vec2 } from '@/lib/types'
import { clamp } from '@/lib/utils'
import { useDesignStore } from '@/store/useDesignStore'
import type { Engine } from './engine'

/* ----------------------------------------------------------------------------
   Dragging. Moving, turning and resizing all work on the floor plane, so an item
   stays under the pointer instead of drifting with the camera angle. History is
   only written once something really moves; a plain click leaves no undo step.
---------------------------------------------------------------------------- */

const MIN_SIZE = 0.2
const MAX_SIZE = 6
const TURN = Math.PI / 12

export interface View {
  engine: Engine
  camera: PerspectiveCamera
  canvas: HTMLCanvasElement
  controls: { enabled: boolean } | null
}

/** Things can only be picked in the editor, and not while walking around. */
export const fixed = () => {
  const s = useDesignStore.getState()
  return s.phase !== 'editor' || s.viewOnly || s.view === 'firstPerson'
}

const ray = new Raycaster()

function cast({ camera, canvas }: View, e: { clientX: number; clientY: number }, plane: Plane): Vector3 | null {
  const r = canvas.getBoundingClientRect()
  ray.setFromCamera(new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera)
  return ray.ray.intersectPlane(plane, new Vector3())
}

export const floorPoint = (v: View, e: { clientX: number; clientY: number }, y = 0) => cast(v, e, new Plane(new Vector3(0, 1, 0), -y))

const current = (id: string) => useDesignStore.getState().furniture.find((f) => f.id === id)
const snapping = () => useDesignStore.getState().gridSnap

/** Follow one pointer until it lifts. */
export function follow(v: View | null, start: PointerEvent, cursor: string, onMove: (e: PointerEvent) => void) {
  let live = false
  const move = (e: PointerEvent) => {
    if (e.pointerId !== start.pointerId) return
    if (!live) {
      if (Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) < 3) return
      live = true
      useDesignStore.getState().beginInteraction()
      if (v) v.engine.active = true
      document.body.style.cursor = cursor
    }
    onMove(e)
  }
  const up = (e: PointerEvent) => {
    if (e.pointerId !== start.pointerId) return
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', up)
    document.body.style.cursor = ''
    if (!v) return
    if (v.controls) v.controls.enabled = true
    v.engine.held = null
    v.engine.active = false
    if (live) v.engine.touch()
  }
  if (v?.controls) v.controls.enabled = false
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', up)
}

export function startMove(v: View, item: FurnitureItem, e: PointerEvent, grabY: number) {
  const from = floorPoint(v, e, grabY)
  if (!from) return
  const off = { x: item.position.x - from.x, z: item.position.z - from.z }
  follow(v, e, 'grabbing', (ev) => {
    const hit = floorPoint(v, ev, grabY)
    if (!hit) return
    v.engine.held = item.id
    useDesignStore.getState().moveFurniture(item.id, { x: hit.x + off.x, z: hit.z + off.z })
  })
}

export function startTurn(v: View, item: FurnitureItem, e: PointerEvent) {
  const angle = (ev: PointerEvent) => {
    const hit = floorPoint(v, ev)
    const now = current(item.id)
    return hit && now ? Math.atan2(hit.x - now.position.x, hit.z - now.position.z) : null
  }
  const from = angle(e)
  if (from === null) return
  follow(v, e, 'grabbing', (ev) => {
    const a = angle(ev)
    if (a === null) return
    let turn = item.rotation + a - from
    if (snapping()) turn = Math.round(turn / TURN) * TURN
    // From where it stood, so a turn past a wall and back leaves it there.
    useDesignStore.getState().patchFurniture(item.id, { rotation: turn, position: item.position })
  })
}

export type Grip = { axis: 'w' | 'd'; sign: 1 | -1 } | { axis: 'h'; sign: 1 }

/** World directions of an item's own width and depth. */
export const axes = (rotation: number): { w: Vec2; d: Vec2 } => ({
  w: { x: Math.cos(rotation), z: -Math.sin(rotation) },
  d: { x: Math.sin(rotation), z: Math.cos(rotation) },
})

export function startResize(v: View, item: FurnitureItem, grip: Grip, e: PointerEvent) {
  const step = snapping() ? 0.05 : 0.01
  const tidy = (len: number, max: number) => clamp(Math.round(len / step) * step, MIN_SIZE, max)

  if (grip.axis === 'h') {
    const look = v.camera.getWorldDirection(new Vector3()).setY(0)
    if (look.lengthSq() < 1e-6) look.set(0, 0, 1)
    const plane = new Plane().setFromNormalAndCoplanarPoint(look.normalize(), new Vector3(item.position.x, 0, item.position.z))
    const from = cast(v, e, plane)
    if (!from) return
    const ceiling = useDesignStore.getState().room?.height ?? 4
    follow(v, e, 'ns-resize', (ev) => {
      const hit = cast(v, ev, plane)
      const now = current(item.id)
      if (hit && now) useDesignStore.getState().patchFurniture(item.id, { size: { ...now.size, h: tidy(item.size.h + hit.y - from.y, ceiling - now.elevation) } })
    })
    return
  }

  const dir = axes(item.rotation)[grip.axis]
  const ux = dir.x * grip.sign, uz = dir.z * grip.sign
  const start = item.size[grip.axis]
  // The opposite edge stays where it is.
  const ax = item.position.x - (ux * start) / 2, az = item.position.z - (uz * start) / 2
  const from = floorPoint(v, e)
  if (!from) return
  follow(v, e, 'grabbing', (ev) => {
    const hit = floorPoint(v, ev)
    const now = current(item.id)
    if (!hit || !now) return
    const len = tidy(start + (hit.x - from.x) * ux + (hit.z - from.z) * uz, MAX_SIZE)
    useDesignStore.getState().patchFurniture(item.id, {
      size: { ...now.size, [grip.axis]: len },
      position: { x: ax + (ux * len) / 2, z: az + (uz * len) / 2 },
    })
  })
}
