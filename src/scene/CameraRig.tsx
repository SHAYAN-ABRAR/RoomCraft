import { useEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { Box3, MathUtils, Raycaster, Vector2, Vector3, type PerspectiveCamera, type Scene } from 'three'
import type { OrbitControls as Orbit } from 'three-stdlib'
import type { FurnitureItem, Room } from '@/lib/types'
import { pointInItem } from '@/lib/geometry'
import { isTyping } from '@/lib/utils'
import { sceneItems, sceneRoom, useDesignStore } from '@/store/useDesignStore'
import { theme } from '@/theme'
import type { Engine } from './engine'
import { facing, heroPose, topPose, walkPose, type Pose } from './framing'
import { floorPoint } from './interact'

const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)
const STRIDE = 1.5 // m/s

/** Room to stand: inside the walls and not inside furniture. */
function canStand(x: number, z: number, room: Room, items: FurnitureItem[]) {
  if (x < 0.25 || z < 0.25 || x > room.width - 0.25 || z > room.length - 0.25) return false
  return !items.some((i) => i.kind !== 'rug' && i.elevation < 1.2 && pointInItem({ x, z }, { ...i, size: { ...i.size, w: i.size.w + 0.3, d: i.size.d + 0.3 } }))
}

const lens = new Raycaster()
const inside = new Box3()
const spot = new Vector3()
const MIDDLE = new Vector2()

/** Focus the way a camera does: on the chosen piece while it is in the picture, else on whatever is in the middle. */
function autofocus(focus: Vector3, camera: PerspectiveCamera, scene: Scene, room: Room, pick?: FurnitureItem) {
  if (pick) {
    focus.set(pick.position.x, pick.elevation + pick.size.h / 2, pick.position.z)
    const p = spot.copy(focus).project(camera)
    if (Math.abs(p.x) < 1 && Math.abs(p.y) < 1 && p.z < 1) return
  }
  lens.setFromCamera(MIDDLE, camera)
  const hit = lens.intersectObjects(scene.children)[0]
  if (hit) return void focus.copy(hit.point)
  // Nothing stands there, so it is the far side of the room: the first thing met when looking back from beyond it.
  lens.ray.recast(100).direction.negate()
  inside.min.setScalar(0)
  inside.max.set(room.width, room.height, room.length)
  if (!lens.ray.intersectBox(inside, focus)) focus.set(room.width / 2, 0.5, room.length / 2)
}

export function CameraRig({ room, engine }: { room: Room; engine: Engine }) {
  const camera = useThree((s) => s.camera) as PerspectiveCamera
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const size = useThree((s) => s.size)
  const view = useDesignStore((s) => s.view)
  const phase = useDesignStore((s) => s.phase)
  const orbit = useRef<Orbit>(null)
  const walking = view === 'firstPerson'

  const move = useRef<{ t: number; dur: number; from: Pose; to: Pose } | null>(null)
  const target = useRef(new Vector3())
  const framed = useRef(false)
  /** Set once the person has chosen their own angle; resizing then leaves it alone. */
  const own = useRef(false)
  const seen = useRef('')
  /** Which way the standard view looks. Chosen when a design opens or the view is reset, never while editing it. */
  const face = useRef(facing(room))

  const goal = (): Pose => (walking ? walkPose(room) : view === 'top' ? topPose(room, size) : heroPose(room, size, face.current))
  const apply = (p: Pose) => {
    camera.position.set(...p.eye)
    target.current.set(...p.target)
    camera.fov = p.fov
    camera.updateProjectionMatrix()
    camera.lookAt(target.current)
    orbit.current?.target.copy(target.current)
    engine.touch()
  }
  const go = (dur: number) => {
    const to = goal()
    own.current = false
    if (!framed.current || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      framed.current = true
      move.current = null
      apply(to)
      return
    }
    const t = orbit.current && !walking ? orbit.current.target : target.current
    move.current = { t: 0, dur, from: { eye: camera.position.toArray(), target: t.toArray(), fov: camera.fov }, to }
    engine.touch()
  }

  const latest = useRef(go)
  latest.current = go
  useEffect(() => {
    engine.reframe = () => {
      face.current = facing(sceneRoom(useDesignStore.getState())!)
      latest.current(theme.motion.view)
    }
  }, [engine])

  const shape = `${room.width}|${room.length}|${room.height}|${room.openings.map((o) => `${o.type}${o.wall}${o.width * o.height}`).join()}`
  useEffect(() => {
    const switched = seen.current !== phase + view
    seen.current = phase + view
    if (switched || !useDesignStore.getState().past.length) face.current = facing(room)
    if (switched || !own.current) return latest.current(switched ? theme.motion.view : 0.35)
    if (walking) {
      // Stay put, but inside.
      camera.position.x = MathUtils.clamp(camera.position.x, 0.2, room.width - 0.2)
      camera.position.z = MathUtils.clamp(camera.position.z, 0.2, room.length - 0.2)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, view, shape])
  useEffect(() => {
    if (!own.current && !move.current) apply(goal())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.width, size.height])

  // ── Walkthrough: drag to look, WASD or arrows to walk, double-click to go there.
  const look = useRef({ yaw: 0, pitch: 0 })
  const keys = useRef(new Set<string>())
  const path = useRef<Vector3 | null>(null)
  useEffect(() => {
    if (!walking) return
    const el = gl.domElement
    // Off the view switch, where the arrow keys would pick another view.
    el.tabIndex = -1
    el.focus({ preventScroll: true })
    let id: number | null = null
    let last = [0, 0]
    const aim = () => {
      own.current = true
      const d = camera.getWorldDirection(new Vector3())
      look.current = { yaw: Math.atan2(-d.x, -d.z), pitch: Math.asin(MathUtils.clamp(d.y, -1, 1)) }
    }
    const down = (e: PointerEvent) => {
      if (move.current) return
      id = e.pointerId
      last = [e.clientX, e.clientY]
      el.setPointerCapture(e.pointerId)
      aim()
    }
    const drag = (e: PointerEvent) => {
      if (e.pointerId !== id) return
      const k = (camera.fov * Math.PI) / 180 / el.clientHeight
      look.current.yaw += (e.clientX - last[0]) * k
      look.current.pitch = MathUtils.clamp(look.current.pitch + (e.clientY - last[1]) * k, -1.2, 1.2)
      last = [e.clientX, e.clientY]
      camera.rotation.set(look.current.pitch, look.current.yaw, 0, 'YXZ')
      engine.touch()
    }
    const up = () => {
      id = null
    }
    const jump = (e: MouseEvent) => {
      const hit = floorPoint({ engine, camera, canvas: el, controls: null }, e)
      if (hit) {
        own.current = true
        path.current = hit
        engine.touch()
      }
    }
    const press = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase()
      if (isTyping(e) || e.ctrlKey || e.metaKey || !/^(w|a|s|d|arrow(up|down|left|right))$/.test(k)) return
      e.preventDefault()
      aim()
      path.current = null
      keys.current.add(k)
      engine.touch()
    }
    const release = (e: KeyboardEvent) => keys.current.delete(e.key.toLowerCase())
    const held = keys.current
    const clear = () => held.clear()
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', drag)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('dblclick', jump)
    window.addEventListener('keydown', press)
    window.addEventListener('keyup', release)
    window.addEventListener('blur', clear)
    return () => {
      held.clear()
      path.current = null
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', drag)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      el.removeEventListener('dblclick', jump)
      window.removeEventListener('keydown', press)
      window.removeEventListener('keyup', release)
      window.removeEventListener('blur', clear)
    }
  }, [walking, camera, engine, gl])

  useFrame((_, raw) => {
    const dt = Math.min(raw, 0.05)
    const m = move.current
    if (m) {
      m.t = Math.min(1, m.t + dt / m.dur)
      const k = ease(m.t)
      const mix = (a: number, b: number) => a + (b - a) * k
      apply({
        eye: [0, 1, 2].map((i) => mix(m.from.eye[i], m.to.eye[i])) as Pose['eye'],
        target: [0, 1, 2].map((i) => mix(m.from.target[i], m.to.target[i])) as Pose['target'],
        fov: mix(m.from.fov, m.to.fov),
      })
      if (m.t >= 1) move.current = null
      return
    }

    if (walking) {
      const s = useDesignStore.getState()
      const k = keys.current
      const f = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0)
      const r = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0)
      let dx = 0, dz = 0
      if (f || r) {
        const { yaw } = look.current
        const l = Math.hypot(f, r)
        dx = ((-Math.sin(yaw) * f + Math.cos(yaw) * r) / l) * STRIDE * dt
        dz = ((-Math.cos(yaw) * f - Math.sin(yaw) * r) / l) * STRIDE * dt
      } else if (path.current) {
        const to = path.current
        const gx = to.x - camera.position.x, gz = to.z - camera.position.z
        const left = Math.hypot(gx, gz)
        const step = Math.min(left, STRIDE * 1.4 * dt)
        if (left < 0.03) path.current = null
        else {
          dx = (gx / left) * step
          dz = (gz / left) * step
        }
      }
      if (dx || dz) {
        const p = camera.position
        const items = sceneItems(s)
        const free = canStand(p.x, p.z, room, items)
        // Try each axis on its own, so you slide along a wall instead of sticking to it.
        const okX = !free || canStand(p.x + dx, p.z, room, items)
        const okZ = !free || canStand(p.x, p.z + dz, room, items)
        if (okX) p.x = MathUtils.clamp(p.x + dx, 0.2, room.width - 0.2)
        if (okZ) p.z = MathUtils.clamp(p.z + dz, 0.2, room.length - 0.2)
        if (!okX && !okZ) path.current = null
        engine.touch()
      }
    }

    const { furniture, selectedId } = useDesignStore.getState()
    autofocus(engine.focus, camera, scene, room, walking ? undefined : furniture.find((i) => i.id === selectedId))
  }, -3)

  const span = Math.max(room.width, room.length)
  return (
    <OrbitControls
      ref={orbit as never}
      makeDefault
      enabled={!walking}
      enableRotate={view !== 'top'}
      enableDamping
      dampingFactor={0.12}
      rotateSpeed={0.7}
      minDistance={1.6}
      maxDistance={span * 5}
      maxPolarAngle={1.45}
      onStart={() => {
        own.current = true
        move.current = null
      }}
    />
  )
}
