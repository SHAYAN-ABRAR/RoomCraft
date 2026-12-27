import { useRef, type CSSProperties, type ReactNode } from 'react'
import type { FurnitureItem, FurnitureKind, Opening, Vec2, WallSide } from '@/lib/types'
import { footprintAabb } from '@/lib/geometry'
import { formatLength } from '@/lib/units'
import { clamp } from '@/lib/utils'
import { useSize } from '@/hooks/useMeasure'
import { sceneItems, sceneRoom, useDesignStore } from '@/store/useDesignStore'
import { follow } from '@/scene/interact'
import { SIDES, wallPlane } from '@/scene/light'
import { useStage } from '@/scene/stage'
import { theme } from '@/theme'

/* ----------------------------------------------------------------------------
   The floor plan: north wall at the top, walls in solid section, doors with
   their swing, furniture as plan symbols. Its colours are variables on the
   drawing itself, so the exported sheet can be ink on white.
---------------------------------------------------------------------------- */

const MONO = 'JetBrains Mono, Consolas, monospace'
const CHAR = 6.62

const box = (x0: number, z0: number, x1: number, z1: number) => `M${x0} ${z0}H${x1}V${z1}H${x0}Z`
const line = (x0: number, z0: number, x1: number, z1: number) => `M${x0} ${z0}L${x1} ${z1}`
const ring = (x: number, z: number, r: number) => `M${x - r} ${z}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`

/** Inner lines of each plan symbol. The piece's back is at -z, its front at +z. */
function symbol(i: FurnitureItem): string {
  const w = i.size.w / 2, d = i.size.d / 2
  // As many as the model can have, whatever a link or the assistant asks for.
  const seats = typeof i.params.seats === 'number' ? clamp(Math.round(i.params.seats), 1, 6) : 3
  const split = (n: number, a: number, b: number, z0: number, z1: number) => Array.from({ length: n - 1 }, (_, k) => a + ((b - a) * (k + 1)) / n).map((x) => line(x, z0, x, z1)).join('')
  const arm = Math.min(0.2, w * 0.24)
  const draw: Record<FurnitureKind, () => string> = {
    bed: () => {
      const p = w > 0.7 ? [-w / 2, w / 2] : [0]
      const half = w > 0.7 ? w * 0.4 : w * 0.75
      return line(-w, -d + 0.08, w, -d + 0.08) + p.map((x) => box(x - half, -d + 0.15, x + half, -d + 0.52)).join('') + line(-w, -d + 0.68, w, -d + 0.68) + line(-w, -d + 0.92, w, -d + 0.92)
    },
    sofa: () => line(-w, -d + 0.2, w, -d + 0.2) + line(-w + arm, -d + 0.2, -w + arm, d) + line(w - arm, -d + 0.2, w - arm, d) + split(seats, -w + arm, w - arm, -d + 0.2, d),
    armchair: () => line(-w + arm, -d + 0.2, w - arm, -d + 0.2) + line(-w + arm, -d + 0.2, -w + arm, d) + line(w - arm, -d + 0.2, w - arm, d),
    desk: () => line(-w, -d + 0.06, w, -d + 0.06) + line(w * 0.35, d, w * 0.35, d - 0.08) + line(w * 0.35, d - 0.08, w, d - 0.08),
    table: () => '',
    diningTable: () => '',
    coffeeTable: () => box(-w + 0.06, -d + 0.06, w - 0.06, d - 0.06),
    chair: () => line(-w, -d + 0.07, w, -d + 0.07),
    bookshelf: () => line(-w, -d, w, d) + line(-w, d, w, -d),
    wardrobe: () => line(-w, d - 0.05, w, d - 0.05) + line(-w + 0.06, -d * 0.1, w - 0.06, -d * 0.1) + Array.from({ length: Math.floor((2 * w - 0.2) / 0.14) }, (_, k) => line(-w + 0.14 + k * 0.14, -d * 0.1 - 0.16, -w + 0.17 + k * 0.14, -d * 0.1 + 0.16)).join(''),
    cabinet: () => line(-w, -d, w, d) + line(-w, d - 0.03, w, d - 0.03),
    dresser: () => line(-w, d - 0.04, w, d - 0.04) + line(0, d - 0.04, 0, d),
    nightstand: () => line(-w, d - 0.04, w, d - 0.04),
    dressingTable: () => line(-w, -d + 0.05, w, -d + 0.05) + line(-w, d - 0.04, w, d - 0.04),
    tvUnit: () => line(-w, d - 0.04, w, d - 0.04) + box(-w * 0.62, -d * 0.35, w * 0.62, -d * 0.35 + 0.06),
    rug: () => box(-w + 0.07, -d + 0.07, w - 0.07, d - 0.07),
    plant: () => Array.from({ length: 9 }, (_, k) => {
      const a = (k / 9) * Math.PI * 2
      return line(0, 0, Math.cos(a) * w * (k % 2 ? 0.92 : 0.7), Math.sin(a) * d * (k % 2 ? 0.92 : 0.7))
    }).join(''),
    lamp: () => ring(0, 0, w * 0.3) + line(-w, 0, w, 0) + line(0, -d, 0, d),
  }
  return draw[i.kind]()
}

const outline = (i: FurnitureItem) => (i.kind === 'plant' || i.kind === 'lamp' ? ring(0, 0, Math.min(i.size.w, i.size.d) / 2) : box(-i.size.w / 2, -i.size.d / 2, i.size.w / 2, i.size.d / 2))

export function PlanDrawing({ id }: { id?: string }) {
  const frame = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const [w, h] = useSize(frame)
  const room = useDesignStore(sceneRoom)
  const items = useDesignStore(sceneItems)
  const unit = useDesignStore((s) => s.unit)
  const measured = useDesignStore((s) => s.showDimensions)
  const editing = useDesignStore((s) => s.phase === 'editor' && !s.viewOnly)
  const selectedId = useDesignStore((s) => (editing ? s.selectedId : null))
  const hoveredId = useDesignStore((s) => (editing ? s.hoveredId : null))
  const collisions = useDesignStore((s) => s.analysis.collisions)
  if (!room) return null

  const { width: W, length: L, wallThickness: t } = room
  const holes = (side: WallSide) => room.openings.filter((o) => o.wall === side).sort((a, b) => a.offset - b.offset)
  // Clear of the edge, plus the dimension lines on that side.
  const margin = (side: WallSide) => {
    const lines = side === 'north' || side === 'west' ? (holes(side).length ? 60 : 38) : holes(side).length ? 30 : 0
    return Math.min(32, h / 20) + (measured ? lines : 0)
  }
  const left = margin('west'), top = margin('north')
  const across = w - left - margin('east'), down = h - top - margin('south')
  const s = Math.max(1, Math.min(across / (W + 2 * t), down / (L + 2 * t)))
  const ox = left + (across - W * s) / 2, oz = top + (down - L * s) / 2
  const X = (x: number) => ox + x * s
  const Z = (z: number) => oz + z * s
  const floorAt = (e: { clientX: number; clientY: number }): Vec2 => {
    const r = svg.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left - ox) / s, z: (e.clientY - r.top - oz) / s }
  }

  const grab = (i: FurnitureItem) => (e: React.PointerEvent) => {
    if (!editing || e.button !== 0) return
    e.stopPropagation()
    useDesignStore.getState().select(i.id)
    if (i.locked) return
    const from = floorAt(e)
    follow(useStage.getState().view, e.nativeEvent, 'grabbing', (ev) => {
      const now = floorAt(ev)
      useDesignStore.getState().moveFurniture(i.id, { x: i.position.x + now.x - from.x, z: i.position.z + now.z - from.z })
    })
  }

  /** Dimension line through a row of points, with a slash at each and the length between. */
  const chain = (key: string, vertical: boolean, stops: number[], at: number, inside = false): ReactNode => {
    const color = inside ? 'var(--mark)' : 'var(--faint)'
    const [P, Q] = vertical ? [Z, X] : [X, Z]
    const q = Q(0) + at
    const pt = (p: number, k: number) => (vertical ? `${k} ${p}` : `${p} ${k}`)
    return (
      <g key={key} stroke={color}>
        <path d={`M${pt(P(stops[0]) - 5, q)}L${pt(P(stops.at(-1)!) + 5, q)}`} />
        {stops.map((p, n) => <path key={n} d={`M${pt(P(p) - 3.5, q + (vertical ? -3.5 : 3.5))}L${pt(P(p) + 3.5, q + (vertical ? 3.5 : -3.5))}`} strokeWidth={1.5} />)}
        {stops.slice(1).map((b, n) => {
          const a = stops[n]
          const text = formatLength(b - a, unit)
          if ((b - a) * s < text.length * CHAR + 6) return null
          const mid = P((a + b) / 2)
          return (
            <text key={n} transform={vertical ? `translate(${q - 9} ${mid}) rotate(-90)` : `translate(${mid} ${q - 9})`} textAnchor="middle" dominantBaseline="central" fill={color} stroke={inside ? 'var(--floor)' : 'none'} strokeWidth={5} paintOrder="stroke" fontFamily={MONO} fontSize={11}>
              {text}
            </text>
          )
        })}
      </g>
    )
  }

  /** Wall, gap, wall, gap… along one side. */
  const stops = (side: WallSide, lu: number) => [0, ...holes(side).flatMap((o) => [o.offset - o.width / 2, o.offset + o.width / 2]), lu]

  const opening = (o: Opening) => {
    const { o: from, u, n } = wallPlane(room, o.wall)
    const a = o.offset - o.width / 2, b = o.offset + o.width / 2
    const mark = o.id === selectedId || o.id === hoveredId
    return (
      // Drawn as if the wall ran left to right with the room below it.
      <g
        key={o.id}
        transform={`matrix(${u[0]} ${u[2]} ${n[0]} ${n[2]} ${from[0]} ${from[2]})`}
        stroke={mark ? 'var(--mark)' : 'var(--ink)'}
        strokeWidth={mark ? 2 : 1}
        onPointerDown={(e) => {
          if (!editing) return
          e.stopPropagation()
          useDesignStore.getState().select(o.id)
        }}
      >
        <path d={box(a, -t, b, 0)} fill="var(--floor)" vectorEffect="non-scaling-stroke" />
        {o.type === 'window' ? (
          <path d={line(a, -t / 2, b, -t / 2)} vectorEffect="non-scaling-stroke" />
        ) : (
          <>
            {/* All of the swing can be clicked. */}
            <path d={`M${a} 0V${o.width}A${o.width} ${o.width} 0 0 0 ${b} 0Z`} fill="transparent" stroke="none" />
            <path d={box(a, 0, a + 0.04, o.width)} fill="var(--floor)" vectorEffect="non-scaling-stroke" />
            <path d={`M${a} ${o.width}A${o.width} ${o.width} 0 0 0 ${b} 0`} vectorEffect="non-scaling-stroke" strokeOpacity={0.6} />
          </>
        )}
      </g>
    )
  }

  const selected = items.find((i) => i.id === selectedId)
  const reach = selected && footprintAabb(selected)
  // Rugs lie under everything.
  const order = [...items].sort((a, b) => +(b.kind === 'rug') - +(a.kind === 'rug'))

  return (
    <div ref={frame} className="absolute inset-0 bg-well">
      <svg
        id={id}
        ref={svg}
        width={w}
        height={h}
        style={theme.plan.screen as CSSProperties}
        fill="none"
        className="block touch-none select-none"
        role="img"
        aria-label={`Floor plan, ${formatLength(W, unit)} by ${formatLength(L, unit)}, ${items.length} pieces of furniture`}
        onPointerDown={(e) => e.button === 0 && editing && useDesignStore.getState().select(null)}
        onPointerMove={(e) => useStage.setState({ cursor: floorAt(e) })}
        onPointerLeave={() => useStage.setState({ cursor: null })}
      >
        {w > 0 && (
          <>
            <g transform={`translate(${ox} ${oz}) scale(${s})`}>
              <path d={box(-t, -t, W + t, L + t)} fill="var(--wall)" />
              <path d={box(0, 0, W, L)} fill="var(--floor)" />
              {room.openings.map(opening)}
              {order.map((i) => {
                const mark = i.id === selectedId || i.id === hoveredId
                const bad = editing && collisions.includes(i.id)
                const color = mark ? 'var(--mark)' : bad ? 'var(--bad)' : 'var(--ink)'
                return (
                  <g
                    key={i.id}
                    transform={`translate(${i.position.x} ${i.position.z}) rotate(${(-i.rotation * 180) / Math.PI})`}
                    stroke={color}
                    className={editing ? (i.locked ? 'cursor-default' : 'cursor-grab') : undefined}
                    onPointerDown={grab(i)}
                    onPointerEnter={() => editing && useDesignStore.getState().hover(i.id)}
                    onPointerLeave={() => editing && useDesignStore.getState().hover(null)}
                  >
                    <path d={outline(i)} fill={bad ? 'var(--bad)' : 'var(--floor)'} fillOpacity={bad ? 0.18 : i.kind === 'rug' ? 0 : 1} pointerEvents="all" strokeWidth={mark ? 2 : 1.25} strokeDasharray={i.kind === 'rug' ? '4 3' : undefined} vectorEffect="non-scaling-stroke" />
                    <path d={symbol(i)} strokeOpacity={0.55} strokeDasharray={i.kind === 'rug' ? '2 3' : undefined} vectorEffect="non-scaling-stroke" />
                  </g>
                )
              })}
            </g>
            {order.map((i) => {
              const b = footprintAabb(i)
              if (i.kind === 'rug' || (b.maxX - b.minX) * s < i.name.length * CHAR + 8 || (b.maxZ - b.minZ) * s < 24) return null
              return (
                <text key={i.id} x={X(i.position.x)} y={Z(i.position.z)} textAnchor="middle" dominantBaseline="central" fill="var(--ink)" stroke="var(--floor)" strokeWidth={5} paintOrder="stroke" fontFamily="Geist, Segoe UI, sans-serif" fontSize={11} pointerEvents="none">
                  {i.name}
                </text>
              )
            })}
            {measured && (
              <g pointerEvents="none">
                {chain('W', false, [0, W], -t * s - (holes('north').length ? 44 : 22))}
                {chain('L', true, [0, L], -t * s - (holes('west').length ? 44 : 22))}
                {SIDES.map((side) => {
                  if (!holes(side).length) return null
                  const flat = side === 'north' || side === 'south'
                  const near = side === 'north' || side === 'west'
                  return chain(side, !flat, stops(side, flat ? W : L), near ? -t * s - 18 : (flat ? L : W) * s + t * s + 26)
                })}
                {selected && reach && ([[false, 0, reach.minX], [false, reach.maxX, W], [true, 0, reach.minZ], [true, reach.maxZ, L]] as const).map(([vertical, a, b], n) =>
                  // The way left to each wall.
                  b - a > 0.02 && chain(`gap${n}`, vertical, [a, b], (vertical ? selected.position.x : selected.position.z) * s, true),
                )}
              </g>
            )}
          </>
        )}
      </svg>
    </div>
  )
}
