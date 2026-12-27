import { useEffect, useReducer, useRef, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Vector3 } from 'three'
import type { FurnitureItem, Opening, Room } from '@/lib/types'
import { footprintAabb, footprintCorners } from '@/lib/geometry'
import { formatLength } from '@/lib/units'
import { useSize } from '@/hooks/useMeasure'
import { sceneItems, sceneRoom, useDesignStore } from '@/store/useDesignStore'
import { axes, startResize, startTurn, type Grip, type View } from '@/scene/interact'
import type { V3 } from '@/scene/kit'
import { add, wallPlane } from '@/scene/light'

/* ----------------------------------------------------------------------------
   Measurements and handles, drawn over the model. Redrawn in the same frame as
   the model itself, so nothing swims while the camera moves.
---------------------------------------------------------------------------- */

type Pt = [number, number]
const TAPE = 'var(--color-tape)'
const QUIET = 'var(--color-ink-3)'
/** Width of one character of the 11 px mono face. */
const CHAR = 6.62

/** A number on a small plate, centred on a point. */
function Plate({ at, text, color, ink }: { at: Pt; text: string; color: string; ink: string }) {
  const w = text.length * CHAR + 10
  return (
    <g transform={`translate(${at[0]} ${at[1]})`}>
      <rect x={-w / 2} y={-8.5} width={w} height={17} fill={color} />
      <text textAnchor="middle" dominantBaseline="central" fill={ink} className="font-mono text-[11px] font-medium">
        {text}
      </text>
    </g>
  )
}

export function Hud({ view }: { view: View }) {
  const box = useRef<SVGSVGElement>(null)
  const [w, h] = useSize(box)
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    const now = () => flushSync(redraw)
    view.engine.onFrame.add(now)
    return () => void view.engine.onFrame.delete(now)
  }, [view])

  const room = useDesignStore(sceneRoom)
  const items = useDesignStore(sceneItems)
  const editing = useDesignStore((s) => s.phase === 'editor' && !s.viewOnly)
  const selectedId = useDesignStore((s) => s.selectedId)
  const hoveredId = useDesignStore((s) => s.hoveredId)
  const collisions = useDesignStore((s) => s.analysis.collisions)
  const measured = useDesignStore((s) => s.showDimensions)
  const mode = useDesignStore((s) => s.view)
  const unit = useDesignStore((s) => s.unit)

  const { camera, engine } = view
  const eye = camera.position
  const point = new Vector3()
  /** Where a point in the room lands on screen. Null behind the camera. */
  const see = (p: V3): Pt | null => {
    point.set(...p).project(camera)
    return point.z < 1 ? [((point.x + 1) / 2) * w, ((1 - point.y) / 2) * h] : null
  }
  /** Metres that cover this many pixels at a point. */
  const metres = (px: number, p: V3) => (px * 2 * -point.set(...p).applyMatrix4(camera.matrixWorldInverse).z) / (h * camera.projectionMatrix.elements[5])
  const path = (points: V3[], close = false) => {
    const s = points.map(see)
    return s.every((p) => p) ? `M${s.map((p) => p!.map((v) => v.toFixed(1)).join(' ')).join('L')}${close ? 'Z' : ''}` : ''
  }

  /** A length between two points, with a tick or a hook at each end. */
  const measure = (key: string, a: V3, b: V3, color: string, ink: string, hooks?: { a?: ReactNode; b?: ReactNode }, text?: string) => {
    const p = see(a), q = see(b)
    if (!p || !q) return null
    const dx = q[0] - p[0], dy = q[1] - p[1]
    const long = Math.hypot(dx, dy)
    if (long < 14) return null
    const label = text ?? formatLength(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), unit)
    const tx = (-dy / long) * 4, ty = (dx / long) * 4
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI
    const end = (at: Pt, hook: ReactNode) =>
      hook ? <g transform={`translate(${at[0]} ${at[1]}) rotate(${angle})`}>{hook}</g> : <path d={`M${at[0] - tx} ${at[1] - ty}L${at[0] + tx} ${at[1] + ty}`} stroke={color} />
    return (
      <g key={key}>
        <path d={`M${p}L${q}`} stroke={color} strokeWidth={hooks ? 2 : 1} />
        {long > label.length * CHAR + 26 && <Plate at={[(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]} text={label} color={color} ink={ink} />}
        {end(p, hooks?.a)}
        {end(q, hooks?.b)}
      </g>
    )
  }

  /** The eight corners of a piece: bottom four in footprint order, then the top four. */
  const corners = (i: FurnitureItem): V3[] => {
    const f = footprintCorners(i)
    return [i.elevation, i.elevation + i.size.h].flatMap((y) => f.map((p): V3 => [p.x, y, p.z]))
  }

  /** Short strokes at each corner that faces the camera. */
  const brackets = (i: FurnitureItem) => {
    const c = corners(i)
    const { w: u, d: v } = axes(i.rotation)
    const cx = i.position.x, cz = i.position.z
    // Is the camera on the outer side of each face?
    const along = (eye.x - cx) * u.x + (eye.z - cz) * u.z
    const across = (eye.x - cx) * v.x + (eye.z - cz) * v.z
    const facing = { left: along < -i.size.w / 2, right: along > i.size.w / 2, back: across < -i.size.d / 2, front: across > i.size.d / 2, top: eye.y > i.elevation + i.size.h }
    const arm = (a: V3, b: V3): V3 => {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1
      const k = Math.min(0.16, l * 0.3) / l
      return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]
    }
    return c
      .map((p, n) => {
        const k = n % 4, base = n - k
        const seen = (n > 3 && facing.top) || (k === 0 || k === 3 ? facing.left : facing.right) || (k < 2 ? facing.back : facing.front)
        if (!seen) return ''
        return [base + ((k + 1) % 4), base + ((k + 3) % 4), (n + 4) % 8].map((o) => path([p, arm(p, c[o])])).join('')
      })
      .join('')
  }

  const grip = (item: FurnitureItem, g: Grip) => (
    <g className="pointer-events-auto cursor-grab" onPointerDown={(e) => startResize(view, item, g, e.nativeEvent)}>
      <title>{`Drag to change the ${{ w: 'width', d: 'depth', h: 'height' }[g.axis]}`}</title>
      <rect x={-14} y={-14} width={28} height={28} fill="transparent" />
      <rect x={-2.5} y={-8} width={5} height={16} fill="#d8d8d8" stroke="#161616" />
    </g>
  )

  const own = (i: FurnitureItem) => {
    const held = engine.held === i.id
    const parts: ReactNode[] = [<path key="b" d={brackets(i)} stroke={TAPE} strokeWidth={2} />]
    if (held) {
      // In hand: what matters is the way left to each wall.
      const b = footprintAabb(i)
      const { x, z } = i.position
      const y = 0.01
      const gaps: [string, V3, V3][] = [
        ['w', [0, y, z], [b.minX, y, z]],
        ['e', [b.maxX, y, z], [room!.width, y, z]],
        ['n', [x, y, 0], [x, y, b.minZ]],
        ['s', [x, y, b.maxZ], [x, y, room!.length]],
      ]
      return [...parts, ...gaps.map(([k, a, c]) => measure(k, a, c, TAPE, 'var(--color-on-tape)'))]
    }
    const { w: u, d: v } = axes(i.rotation)
    const y = i.elevation + 0.005
    // Far enough out for the numbers to clear the piece, however small it looks.
    const out = Math.max(0.17, metres(26, [i.position.x, y, i.position.z]))
    const at = (a: number, b: number, up = y): V3 => [i.position.x + u.x * a + v.x * b, up, i.position.z + u.z * a + v.z * b]
    // Measure along the sides that face the camera, a little way out from the piece.
    const su = (eye.x - i.position.x) * u.x + (eye.z - i.position.z) * u.z < 0 ? -1 : 1
    const sv = (eye.x - i.position.x) * v.x + (eye.z - i.position.z) * v.z < 0 ? -1 : 1
    const hw = i.size.w / 2, hd = i.size.d / 2
    const free = !i.locked
    if (measured || free) {
      const ink = 'var(--color-on-tape)'
      const color = i.locked ? QUIET : TAPE
      parts.push(
        measure('w', at(-hw, sv * (hd + out)), at(hw, sv * (hd + out)), color, ink, free ? { a: grip(i, { axis: 'w', sign: -1 }), b: grip(i, { axis: 'w', sign: 1 }) } : undefined),
        measure('d', at(su * (hw + out), -hd), at(su * (hw + out), hd), color, ink, free ? { a: grip(i, { axis: 'd', sign: -1 }), b: grip(i, { axis: 'd', sign: 1 }) } : undefined),
      )
      if (mode !== 'top' && i.kind !== 'rug')
        parts.push(measure('h', at(su * (hw + out * 0.6), -sv * hd, i.elevation), at(su * (hw + out * 0.6), -sv * hd, i.elevation + i.size.h), color, ink, free ? { b: grip(i, { axis: 'h', sign: 1 }) } : undefined))
    }
    if (free) {
      // The knob also shows which way the piece faces.
      const from = see(at(0, hd))
      const knob = see(at(0, hd + Math.max(0.5, out * 2.2)))
      if (from && knob)
        parts.push(
          <g key="turn">
            <path d={`M${from}L${knob}`} stroke={TAPE} strokeDasharray="2 3" />
            <g transform={`translate(${knob[0]} ${knob[1]})`} className="pointer-events-auto cursor-grab" onPointerDown={(e) => startTurn(view, i, e.nativeEvent)}>
              <title>Drag to turn</title>
              <circle r={15} fill="transparent" />
              <circle r={9} fill="#161616" stroke={TAPE} strokeWidth={1.5} />
              <path d="M3.6-2.2A4.3 4.3 0 1 0 4.2 1M4.2-4.4v2.6H1.6" stroke={TAPE} strokeWidth={1.3} />
            </g>
          </g>,
        )
    }
    return parts
  }

  const opening = (o: Opening, r: Room, picked: boolean) => {
    const { o: from, u } = wallPlane(r, o.wall)
    const at = (t: number, y: number) => add(add(from, u, t), [0, y, 0])
    const a = o.offset - o.width / 2, b = o.offset + o.width / 2
    const top = o.sill + o.height
    const ink = 'var(--color-on-tape)'
    return (
      <>
        <path d={path([at(a, o.sill), at(b, o.sill), at(b, top), at(a, top)], true)} stroke={picked ? TAPE : 'var(--color-ink)'} strokeWidth={picked ? 2 : 1.5} />
        {picked && measured && (
          <>
            {measure('w', at(a, top + 0.12), at(b, top + 0.12), TAPE, ink)}
            {measure('h', at(b + 0.12, o.sill), at(b + 0.12, top), TAPE, ink)}
            {measure('l', at(0, 0.02), at(a, 0.02), TAPE, ink)}
            {measure('r', at(b, 0.02), at(wallPlane(r, o.wall).lu, 0.02), TAPE, ink)}
          </>
        )}
      </>
    )
  }

  const walls = (r: Room) => {
    // Along the outside of the two walls nearest the camera, where nothing else is.
    const top = mode === 'top'
    // From straight above, the tops of the walls hide the floor beside them.
    const y = top ? r.height : -0.15
    const mid: V3 = [r.width / 2, y, r.length / 2]
    const off = (px: number) => r.wallThickness + (top ? metres(px, mid) : Math.max(0.24, metres(30, mid)))
    const z = top || eye.z > r.length / 2 ? r.length + off(18) : -off(18)
    const x = !top && eye.x > r.width / 2 ? r.width + off(32) : -off(32)
    return (
      <>
        {measure('W', [0, y, z], [r.width, y, z], QUIET, '#161616')}
        {measure('L', [x, y, 0], [x, y, r.length], QUIET, '#161616')}
      </>
    )
  }

  const spin = (d: V3): Pt => {
    point.set(...d).transformDirection(camera.matrixWorldInverse)
    return [point.x * 21, -point.y * 21]
  }

  const selected = editing ? items.find((i) => i.id === selectedId) : undefined
  const hovered = editing && hoveredId !== selectedId ? items.find((i) => i.id === hoveredId) : undefined
  const walking = mode === 'firstPerson'

  return (
    <svg ref={box} className="pointer-events-none absolute inset-0 size-full select-none" fill="none" aria-hidden>
      {room && !walking && w > 0 && (
        <>
          {measured && walls(room)}
          {editing && items.map((i) => collisions.includes(i.id) && <path key={i.id} d={path(footprintCorners(i).map((p): V3 => [p.x, 0.01, p.z]), true)} fill="var(--color-bad)" fillOpacity={0.22} stroke="var(--color-bad)" strokeWidth={1.5} />)}
          {hovered && <path d={brackets(hovered)} stroke="var(--color-ink)" strokeWidth={1.5} />}
          {editing && room.openings.map((o) => (o.id === selectedId || o.id === hoveredId) && <g key={o.id}>{opening(o, room, o.id === selectedId)}</g>)}
          {selected && own(selected)}
        </>
      )}
      {/* On a phone the room itself fills this corner. */}
      <g transform={`translate(34 ${h - 34})`} className="font-mono text-[10px] font-semibold" textAnchor="middle" dominantBaseline="central">
        {w > 520 && (['x', 'y', 'z'] as const).map((k, n) => {
          const d = spin([+(n === 0), +(n === 1), +(n === 2)])
          const far = Math.hypot(...d) > 5
          return (
            <g key={k}>
              <path d={`M0 0L${d}`} stroke={`var(--color-${k})`} strokeWidth={1.75} />
              {far && <text x={d[0] * 1.38} y={d[1] * 1.38} fill={`var(--color-${k})`}>{k.toUpperCase()}</text>}
            </g>
          )
        })}
      </g>
    </svg>
  )
}
