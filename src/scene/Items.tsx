import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import type { Group, PerspectiveCamera } from 'three'
import type { FurnitureItem } from '@/lib/types'
import { sceneItems, useDesignStore } from '@/store/useDesignStore'
import { theme } from '@/theme'
import type { Engine } from './engine'
import { LINES, drawing } from './flat'
import { furnitureFor } from './furniture'
import { fixed, startMove, type View } from './interact'
import { getMaterial } from './materials'

const noRay = () => null
const GRAVITY = 9.81
const UNLIT = new Set(['glass', 'glow', 'shade'])

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** One piece of furniture: its meshes, a simple hit box, and its weight. */
const Item = memo(function Item({ item, engine }: { item: FurnitureItem; engine: Engine }) {
  const { gl, camera, controls } = useThree()
  const group = useRef<Group>(null)
  const hero = useDesignStore((s) => s.selectedId === item.id && !s.viewOnly)
  const lines = useDesignStore((s) => s.renderStyle === 'wireframe')
  const built = furnitureFor(item)
  const edges = useMemo(() => (lines ? drawing(built) : null), [lines, built])
  useEffect(() => () => edges?.dispose(), [edges])

  // Height above the floor, and the lean that comes from being pushed around.
  const body = useRef({ y: engine.ready && !calm() ? theme.motion.drop : 0, vy: 0, lx: 0, lz: 0, px: item.position.x, pz: item.position.z, vx: 0, vz: 0 })
  useEffect(() => engine.touch(true), [engine, item, hero, lines])
  useLayoutEffect(() => engine.admit(group.current!), [engine, built, lines, hero])

  useFrame((_, raw) => {
    const g = group.current
    if (!g) return
    const b = body.current
    const dt = Math.min(raw, 1 / 30)
    const held = engine.held === item.id && !calm()

    // Lifted while held, then dropped: gravity, one small bounce, rest.
    if (held) {
      b.y += (theme.motion.lift - b.y) * (1 - Math.exp(-dt * 18))
      b.vy = 0
    } else if (b.y > 0 || b.vy !== 0) {
      b.vy -= GRAVITY * dt
      b.y += b.vy * dt
      if (b.y <= 0) {
        // Air pushed aside by whatever just landed.
        if (b.vy < -0.7) engine.gust(Math.min(0.6, item.size.w * item.size.d * 0.35))
        b.y = 0
        b.vy = b.vy < -0.7 ? -b.vy * 0.16 : 0
      }
    }

    // Lean against the direction of acceleration, scaled by how tall the piece is.
    const vx = (item.position.x - b.px) / Math.max(dt, 1e-3)
    const vz = (item.position.z - b.pz) / Math.max(dt, 1e-3)
    const push = held ? Math.min(1, item.size.h) * 0.012 : 0
    const soft = 1 - Math.exp(-dt * 9)
    b.lx += (Math.max(-1.5, Math.min(1.5, vz)) * -push - b.lx) * soft
    b.lz += (Math.max(-1.5, Math.min(1.5, vx)) * push - b.lz) * soft
    b.px = item.position.x
    b.pz = item.position.z

    const resting = !held && b.y === 0 && b.vy === 0 && Math.abs(b.lx) + Math.abs(b.lz) < 1e-4
    if (resting) b.lx = b.lz = 0
    g.position.y = item.elevation + b.y
    g.rotation.set(b.lx, item.rotation, b.lz, 'YXZ')
    if (!resting) engine.touch(true)
  }, -1)

  const down = (e: ThreeEvent<PointerEvent>) => {
    if (fixed() || e.button !== 0) return
    e.stopPropagation()
    useDesignStore.getState().select(item.id)
    if (item.locked) return
    const view: View = { engine, camera: camera as PerspectiveCamera, canvas: gl.domElement, controls: controls as never }
    startMove(view, item, e.nativeEvent, e.point.y)
  }
  const over = (on: boolean) => (e: ThreeEvent<PointerEvent>) => {
    if (fixed()) return
    e.stopPropagation()
    useDesignStore.getState().hover(on ? item.id : null)
  }

  const { w, h, d } = item.size
  return (
    <group ref={group} position={[item.position.x, item.elevation, item.position.z]}>
      {lines ? (
        <>
          <mesh geometry={built.caster} material={LINES.fill} raycast={noRay} />
          <lineSegments geometry={edges!} material={hero ? LINES.hero : LINES.ink} raycast={noRay} />
        </>
      ) : (
        built.meshes.map((m) => (
          <mesh
            key={`${m.finish.kind}${m.finish.color ?? ''}`}
            geometry={m.geometry}
            material={getMaterial(gl, m.finish, { hero, vertexColors: !!m.geometry.getAttribute('color') })}
            castShadow={!UNLIT.has(m.finish.kind) && item.kind !== 'rug'}
            receiveShadow
            raycast={noRay}
          />
        ))
      )}
      <mesh visible={false} material={LINES.fill} position-y={Math.max(h, 0.05) / 2} onPointerDown={down} onPointerOver={over(true)} onPointerOut={over(false)}>
        <boxGeometry args={[w, Math.max(h, 0.05), d]} />
      </mesh>
    </group>
  )
})

export function Items({ engine }: { engine: Engine }) {
  const items = useDesignStore(sceneItems)
  return items.map((i) => <Item key={i.id} item={i} engine={engine} />)
}
