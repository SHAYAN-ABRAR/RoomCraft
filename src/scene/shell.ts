import { BufferAttribute, BufferGeometry } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Opening, Room, WallSide } from '@/lib/types'
import { Kit, span, type BuiltMesh, type Finish, type V3 } from './kit'
import { add, roomPlanes, SIDES, wallPlane, type Plane } from './light'

/* ----------------------------------------------------------------------------
   The room itself: floor, ceiling, walls with real openings, frames, skirting,
   curtains. Every wall vertex carries the side it belongs to, so a shader can
   cut that wall down when it stands between the camera and the room.
---------------------------------------------------------------------------- */

/** Height that cut-away walls sink to (m): just enough to hide the skirting behind them. */
export const CURB = 0.11
const SLAB = 0.16

export const ATLAS = 1024
/** Where each plane sits in the light map: x, y, width, height in texels. */
export const TILES: [number, number, number, number][] = [
  [0, 0, 512, 512],
  [0, 512, 512, 512],
  [512, 0, 512, 256],
  [512, 256, 512, 256],
  [512, 512, 512, 256],
  [512, 768, 512, 256],
]

class Sheet {
  pos: number[] = []
  nor: number[] = []
  uv: number[] = []
  uv1: number[] = []
  side: number[] = []
  extra: number[] = []
  idx: number[] = []

  quad(corners: [V3, V3, V3, V3], n: V3, o: { side?: number; uv?: [number, number][]; uv1?: [number, number][]; extra?: number[] } = {}) {
    const base = this.pos.length / 3
    // Wind to face the normal, whatever order the corners came in.
    const [a, b, c] = corners
    const e1 = add(b, a, -1), e2 = add(c, a, -1)
    const facing =
      (e1[1] * e2[2] - e1[2] * e2[1]) * n[0] + (e1[2] * e2[0] - e1[0] * e2[2]) * n[1] + (e1[0] * e2[1] - e1[1] * e2[0]) * n[2]
    corners.forEach((p, i) => {
      this.pos.push(...p)
      this.nor.push(...n)
      this.uv.push(...(o.uv?.[i] ?? [0, 0]))
      this.uv1.push(...(o.uv1?.[i] ?? [0, 0]))
      this.side.push(o.side ?? 0)
      if (o.extra) this.extra.push(...o.extra)
    })
    if (facing > 0) this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
    else this.idx.push(base, base + 2, base + 1, base, base + 3, base + 2)
  }

  build(extraName?: string, extraSize = 2) {
    const g = new BufferGeometry()
    const set = (name: string, data: number[], size: number) => g.setAttribute(name, new BufferAttribute(new Float32Array(data), size))
    set('position', this.pos, 3)
    set('normal', this.nor, 3)
    set('uv', this.uv, 2)
    set('uv1', this.uv1, 2)
    set('side', this.side, 1)
    if (extraName) set(extraName, this.extra, extraSize)
    g.setIndex(this.idx)
    return g
  }
}

/** Light map coordinates: the first and last texel centres land exactly on the plane's edges. */
function atlasUv(plane: number, fu: number, fv: number): [number, number] {
  const [x, y, w, h] = TILES[plane]
  return [(x + 0.5 + fu * (w - 1)) / ATLAS, (y + 0.5 + fv * (h - 1)) / ATLAS]
}

interface Cell {
  a0: number
  a1: number
  b0: number
  b1: number
}

/** Split a wall into rectangles that leave its openings clear. */
function solidCells(lu: number, lv: number, openings: Opening[]): Cell[] {
  const cuts = (max: number, vals: number[]) =>
    [...new Set([0, max, ...vals.map((v) => Math.min(max, Math.max(0, v)))])].sort((p, q) => p - q)
  const as = cuts(lu, openings.flatMap((o) => [o.offset - o.width / 2, o.offset + o.width / 2]))
  const bs = cuts(lv, openings.flatMap((o) => [o.sill, o.sill + o.height]))
  const out: Cell[] = []
  for (let i = 0; i < as.length - 1; i++)
    for (let j = 0; j < bs.length - 1; j++) {
      const a = (as[i] + as[i + 1]) / 2
      const b = (bs[j] + bs[j + 1]) / 2
      if (!openings.some((o) => Math.abs(a - o.offset) < o.width / 2 && b > o.sill && b < o.sill + o.height))
        out.push({ a0: as[i], a1: as[i + 1], b0: bs[j], b1: bs[j + 1] })
    }
  return out
}

const on = (pl: Plane, a: number, b: number, depth = 0): V3 => add(add(add(pl.o, pl.u, a), pl.v, b), pl.n, depth)

/** Joinery is drawn in a wall's own frame: x along it, y up, z into the room. */
const YAW: Record<WallSide, number> = { north: 0, south: Math.PI, east: -Math.PI / 2, west: Math.PI / 2 }
const along = (side: WallSide) => (side === 'north' || side === 'east' ? 1 : -1)

export interface Shell {
  floor: BufferGeometry
  ceiling: BufferGeometry
  walls: BufferGeometry
  /** Outer faces, slab and cut ends, drawn as solid section. */
  solid: BufferGeometry
  /** Tops of the walls. The shader sets their height and hides them across openings. */
  caps: BufferGeometry
  sky: BufferGeometry | null
  curtains: BufferGeometry | null
  trim: BuiltMesh[]
  /** What stops the sun: walls with window holes, roof, frames. */
  sunCaster: BufferGeometry
  /** Curtains, which only dim it. */
  softCaster: BufferGeometry | null
}

const plainPos = (g: BufferGeometry) => {
  const p = new BufferGeometry()
  p.setAttribute('position', g.getAttribute('position'))
  p.setIndex(g.getIndex())
  return p
}
export const withSide = (g: BufferGeometry, side: number) => {
  g.setAttribute('side', new BufferAttribute(new Float32Array(g.getAttribute('position').count).fill(side), 1))
  return g
}

export function buildShell(room: Room, wallFinish: Finish): Shell {
  const { width: W, length: L, height: H, wallThickness: t } = room
  const planes = roomPlanes(room)

  const flat = (plane: number, uvOf: (a: number, b: number) => [number, number]) => {
    const s = new Sheet()
    const pl = planes[plane]
    const c: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]]
    s.quad(c.map(([a, b]) => on(pl, a * pl.lu, b * pl.lv)) as [V3, V3, V3, V3], pl.n, {
      uv: c.map(([a, b]) => uvOf(a * pl.lu, b * pl.lv)),
      uv1: c.map(([a, b]) => atlasUv(plane, a, b)),
    })
    return s.build()
  }

  const walls = new Sheet()
  const solid = new Sheet()
  const caps = new Sheet()
  const sky = new Sheet()
  const shade = new Sheet()
  const trims: BuiltMesh[] = []
  const frameCasters: BufferGeometry[] = []
  const cloth: BufferGeometry[] = []

  SIDES.forEach((name, side) => {
    const pl = wallPlane(room, name)
    const openings = room.openings.filter((o) => o.wall === name)
    const windows = openings.filter((o) => o.type === 'window')
    // North and south walls own the corners.
    const ext = side < 2 ? t : 0
    const rect = (c: Cell, depth: number): [V3, V3, V3, V3] => [on(pl, c.a0, c.b0, depth), on(pl, c.a1, c.b0, depth), on(pl, c.a1, c.b1, depth), on(pl, c.a0, c.b1, depth)]

    for (const c of solidCells(pl.lu, H, openings)) {
      const q: [number, number][] = [[c.a0, c.b0], [c.a1, c.b0], [c.a1, c.b1], [c.a0, c.b1]]
      walls.quad(rect(c, 0), pl.n, {
        side,
        uv: q.map(([a, b]) => [a + side * 0.37, b]),
        uv1: q.map(([a, b]) => atlasUv(2 + side, a / pl.lu, b / H)),
      })
    }

    const out: V3 = [-pl.n[0], 0, -pl.n[2]]
    const shifted = openings.map((o) => ({ ...o, offset: o.offset + ext }))
    const outer: Plane = { ...pl, o: add(pl.o, pl.u, -ext), lu: pl.lu + ext * 2 }
    for (const c of solidCells(outer.lu, H, shifted)) solid.quad([on(outer, c.a0, c.b0, -t), on(outer, c.a1, c.b0, -t), on(outer, c.a1, c.b1, -t), on(outer, c.a0, c.b1, -t)], out, { side })
    // Wall ends, seen once the neighbouring wall is cut away.
    for (const [a, dir] of [[0, -1], [outer.lu, 1]] as const)
      solid.quad([on(outer, a, 0, 0), on(outer, a, 0, -t), on(outer, a, H, -t), on(outer, a, H, 0)], [pl.u[0] * dir, 0, pl.u[2] * dir], { side })
    if (ext)
      for (const [a0, a1] of [[-t, 0], [pl.lu, pl.lu + t]])
        solid.quad([on(pl, a0, 0), on(pl, a1, 0), on(pl, a1, H), on(pl, a0, H)], pl.n, { side })

    // Section caps, split at every opening so they can vanish across it.
    const cuts = [...new Set([0, outer.lu, ...shifted.flatMap((o) => [o.offset - o.width / 2, o.offset + o.width / 2])])].sort((p, q) => p - q)
    for (let i = 0; i < cuts.length - 1; i++) {
      const mid = (cuts[i] + cuts[i + 1]) / 2
      const o = shifted.find((q) => Math.abs(mid - q.offset) < q.width / 2)
      caps.quad([on(outer, cuts[i], 0, 0), on(outer, cuts[i + 1], 0, 0), on(outer, cuts[i + 1], 0, -t), on(outer, cuts[i], 0, -t)], [0, 1, 0], {
        side,
        extra: o ? [o.sill, o.sill + o.height] : [-1, -1],
      })
    }

    // Sun blockers: both faces, holed only by windows. The outer one reaches past the roof, so no light slips in between.
    for (const c of solidCells(pl.lu, H, windows)) shade.quad(rect(c, 0), pl.n)
    for (const c of solidCells(outer.lu, H + 0.02, windows.map((o) => ({ ...o, offset: o.offset + ext })))) shade.quad([on(outer, c.a0, c.b0, -t), on(outer, c.a1, c.b0, -t), on(outer, c.a1, c.b1, -t), on(outer, c.a0, c.b1, -t)], out)

    // ── Joinery, in the wall's own frame
    const k = new Kit(side + 11)
    const s = along(name)
    k.at(pl.o, [0, YAW[name], 0], () => {
      const x = (o: Opening) => s * o.offset
      const white: Finish = { kind: 'whiteMatte' }

      for (const o of openings) {
        const [ow, oh] = [o.width, o.height]
        const mid = o.sill + oh / 2
        const lining = 0.012
        // Plastered reveal.
        for (const q of [-1, 1]) k.box(wallFinish, [lining, oh, t], [x(o) + q * (ow / 2 + lining / 2 - 0.001), mid, -t / 2], { r: 0.0008, cast: false })
        k.box(wallFinish, [ow + lining * 2, lining, t], [x(o), o.sill + oh + lining / 2 - 0.001, -t / 2], { r: 0.0008, cast: false })

        if (o.type === 'window') {
          const f = 0.046
          const z = -t * 0.62
          for (const q of [-1, 1]) k.box(white, [f, oh, 0.055], [x(o) + q * (ow / 2 - f / 2), mid, z], { r: 0.003 })
          for (const y of [o.sill + f / 2, o.sill + oh - f / 2]) k.box(white, [ow - f * 2, f, 0.055], [x(o), y, z], { r: 0.003 })
          const lights = Math.max(1, Math.round(ow / 0.72))
          for (let i = 1; i < lights; i++) k.box(white, [0.036, oh - f * 2, 0.045], [x(o) - ow / 2 + (ow * i) / lights, mid, z], { r: 0.003 })
          if (oh > 1.05) k.box(white, [ow - f * 2, 0.024, 0.036], [x(o), o.sill + oh * 0.68, z], { r: 0.003 })
          k.box(white, [ow + 0.09, 0.026, t * 0.5 + 0.045], [x(o), o.sill - 0.012, 0.045 - (t * 0.5 + 0.045) / 2], { r: 0.005, cast: false })
          k.box({ kind: 'glass' }, [ow - f * 2, oh - f * 2, 0.004], [x(o), mid, z], { r: 0.0005, cast: false })
        } else {
          const c = 0.068
          for (const q of [-1, 1]) k.box(white, [c, oh + c, 0.018], [x(o) + q * (ow / 2 + c / 2 - 0.004), (oh + c) / 2, 0.009], { r: 0.003, grain: 'y', cast: false })
          k.box(white, [ow + c * 2 - 0.008, c, 0.018], [x(o), oh + c / 2 - 0.004, 0.0095], { r: 0.003, cast: false })
          const z = -0.045
          k.box(white, [ow - 0.006, oh - 0.006, 0.036], [x(o), oh / 2, z], { r: 0.003, grain: 'y', cast: false })
          // Two raised panels.
          for (const [y0, y1] of [[0.18, oh * 0.44], [oh * 0.44 + 0.12, oh - 0.13]]) {
            const pw = ow - 0.24
            for (const q of [-1, 1]) k.box(white, [0.014, y1 - y0, 0.012], [x(o) + q * (pw / 2), (y0 + y1) / 2, z + 0.021], { r: 0.004, cast: false })
            for (const y of [y0, y1]) k.box(white, [pw + 0.014, 0.014, 0.012], [x(o), y, z + 0.021], { r: 0.004, cast: false })
          }
          const steel: Finish = { kind: 'metal' }
          const hx = x(o) + ow / 2 - 0.07
          k.at([hx, 1.0, z + 0.018], [Math.PI / 2, 0, 0], () => k.lathe(steel, [[0, 0.007], [0.025, 0.007], [0.026, 0]], [0, 0, 0], { cast: false }))
          k.bar(steel, [hx, 1.0, z + 0.018], [hx, 1.0, z + 0.062], 0.009)
          k.bar(steel, [hx + 0.008, 1.0, z + 0.06], [hx - 0.115, 1.0, z + 0.06], 0.0085, 0.0075)
        }

        if (o.type === 'window' && o.curtains !== false) {
          const railY = Math.min(H - 0.05, o.sill + oh + 0.12)
          const reach = Math.min(0.2, 0.12 + ow * 0.05)
          k.bar({ kind: 'blackMatte' }, [x(o) - ow / 2 - reach - 0.05, railY, 0.085], [x(o) + ow / 2 + reach + 0.05, railY, 0.085], 0.0095)
          for (const q of [-1, 1]) {
            k.bar({ kind: 'blackMatte' }, [x(o) + q * (ow / 2 + reach), railY, 0], [x(o) + q * (ow / 2 + reach), railY, 0.085], 0.006)
            const pw = Math.min(0.5, Math.max(0.26, ow * 0.25))
            cloth.push(curtain(pl, name, x(o) + q * (ow / 2 + reach - 0.01), -q, pw, railY - 0.012, side, k.rand() * 9))
          }
        }
      }

      // Skirting, broken at doors.
      const doors = openings.filter((o) => o.type === 'door' || o.sill < 0.1).map((o) => [o.offset - o.width / 2 - 0.06, o.offset + o.width / 2 + 0.06])
      let from = 0
      for (const [a, b] of [...doors.sort((p, q) => p[0] - q[0]), [pl.lu, pl.lu]]) {
        if (a - from > 0.02) k.box(white, [a - from, 0.085, 0.014], [(s * (a + from)) / 2, 0.0425, 0.007], { r: 0.004, cast: false })
        from = Math.max(from, b)
      }
    })
    const built = k.build()
    for (const m of built.meshes) trims.push({ finish: m.finish, geometry: withSide(m.geometry, side) })
    if (built.caster.getAttribute('position').count) frameCasters.push(plainPos(built.caster))

    for (const o of windows)
      sky.quad(rect({ a0: o.offset - o.width / 2, a1: o.offset + o.width / 2, b0: o.sill, b1: o.sill + o.height }, -t * 0.9), pl.n, { side })
  })

  // Without a window the light comes from a panel in the ceiling. Seen from below only.
  if (!sky.idx.length) {
    const panel = new Sheet()
    const [px, pz] = [W * 0.2, L * 0.2]
    panel.quad([[px, H - 0.008, pz], [W - px, H - 0.008, pz], [W - px, H - 0.008, L - pz], [px, H - 0.008, L - pz]], [0, -1, 0], { side: 4 })
    trims.push({ finish: { kind: 'glow', color: '#b9bcc2' }, geometry: panel.build() })
  }

  // Slab under everything.
  const [x0, x1, z0, z1] = [-t, W + t, -t, L + t]
  const slabSides: [V3, V3, V3][] = [
    [[x0, 0, z0], [x1, 0, z0], [0, 0, -1]],
    [[x0, 0, z1], [x1, 0, z1], [0, 0, 1]],
    [[x0, 0, z0], [x0, 0, z1], [-1, 0, 0]],
    [[x1, 0, z0], [x1, 0, z1], [1, 0, 0]],
  ]
  for (const [a, b, n] of slabSides) solid.quad([a, b, [b[0], -SLAB, b[2]], [a[0], -SLAB, a[2]]], n, { side: 4 })
  shade.quad([[x0, H + 0.01, z0], [x1, H + 0.01, z0], [x1, H + 0.01, z1], [x0, H + 0.01, z1]], [0, 1, 0])

  return {
    floor: flat(0, (a, b) => (room.length >= room.width ? [a, b] : [b, a])),
    ceiling: flat(1, (a, b) => [a, b]),
    walls: walls.build(),
    solid: solid.build(),
    caps: caps.build('gap', 2),
    sky: sky.idx.length ? sky.build() : null,
    curtains: cloth.length ? mergeGeometries(cloth) : null,
    trim: mergeByFinish(trims),
    sunCaster: mergeGeometries([plainPos(shade.build()), ...frameCasters].map((g) => g.toNonIndexed()))!,
    softCaster: cloth.length ? mergeGeometries(cloth.map((g) => plainPos(g).toNonIndexed())) : null,
  }
}

/** One gathered curtain, hanging from \`edge\` and drawn \`dir\` along the wall, in room space. */
function curtain(pl: Plane, side: WallSide, edge: number, dir: number, width: number, top: number, sideIndex: number, seed: number) {
  const s = along(side)
  const pleats = Math.max(3, Math.round(width / 0.072))
  const us = span(0, 1, pleats * 8)
  const vs = [0, 0.02, 0.06, ...span(0.14, 1, 14)]
  const drop = top - 0.012
  const g = new Sheet()
  const point = (u: number, v: number): V3 => {
    const phase = u * pleats * Math.PI * 2
    // Pinched at the rail, opening into rounder, slightly uneven folds below.
    const depth = 0.014 + 0.024 * Math.min(1, v * 2.2) + 0.006 * Math.sin(u * 9 + seed) * v
    const wander = 0.012 * v * Math.sin(v * 3.1 + u * 5 + seed)
    const along = edge + dir * (u * width * (1 + 0.05 * v) + 0.008 * Math.sin(phase * 2) * v)
    return add(add(add(pl.o, pl.u, s * along), [0, 1, 0], top - v * drop), pl.n, 0.085 + depth * Math.sin(phase) + wander)
  }
  const nu = us.length
  const hang: number[] = []
  const inward: number[] = []
  for (const v of vs)
    for (const u of us) {
      const e = 1e-3
      const du = add(point(u + e, v), point(u - e, v), -1)
      const dv = add(point(u, v + e), point(u, v - e), -1)
      const n: V3 = [du[1] * dv[2] - du[2] * dv[1], du[2] * dv[0] - du[0] * dv[2], du[0] * dv[1] - du[1] * dv[0]]
      const l = Math.hypot(...n) * (n[0] * pl.n[0] + n[2] * pl.n[2] < 0 ? -1 : 1) || 1
      g.pos.push(...point(u, v))
      g.nor.push(n[0] / l, n[1] / l, n[2] / l)
      g.uv.push(u * width * 1.9, v * drop)
      g.uv1.push(0, 0)
      g.side.push(sideIndex)
      hang.push(v, u * width)
      inward.push(...pl.n)
    }
  for (let j = 0; j < vs.length - 1; j++)
    for (let i = 0; i < nu - 1; i++) {
      const a = j * nu + i
      // Both faces show, so winding only has to agree with the stored normal.
      const front = [a, a + nu, a + 1, a + 1, a + nu, a + nu + 1]
      const [p, q, r] = front.slice(0, 3).map((n) => g.pos.slice(n * 3, n * 3 + 3) as V3)
      const e1 = add(q, p, -1), e2 = add(r, p, -1)
      const c: V3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
      const agree = c[0] * g.nor[a * 3] + c[1] * g.nor[a * 3 + 1] + c[2] * g.nor[a * 3 + 2] > 0
      g.idx.push(...(agree ? front : [a, a + 1, a + nu, a + 1, a + nu + 1, a + nu]))
    }
  const geo = g.build()
  geo.setAttribute('hang', new BufferAttribute(new Float32Array(hang), 2))
  geo.setAttribute('inward', new BufferAttribute(new Float32Array(inward), 3))
  return geo
}

function mergeByFinish(meshes: BuiltMesh[]): BuiltMesh[] {
  const groups = new Map<string, BuiltMesh[]>()
  for (const m of meshes) {
    const key = `${m.finish.kind}|${m.finish.color ?? ''}`
    groups.set(key, [...(groups.get(key) ?? []), m])
  }
  return [...groups.values()].map((g) => ({ finish: g[0].finish, geometry: mergeGeometries(g.map((m) => m.geometry))! }))
}
