import type { FurnitureItem, FurnitureKind } from '@/lib/types'
import { Kit, noise3, span, type BuiltMesh, type Finish, type V3 } from './kit'
import type { BufferGeometry } from 'three'

/* ----------------------------------------------------------------------------
   Furniture, built the way a joiner or upholsterer would: carcass, 3 mm gaps,
   bar pulls, piped cushions. Local space, centred on x/z, standing on y = 0,
   front facing +z. Every part stays inside the item's own size.
---------------------------------------------------------------------------- */

type Params = FurnitureItem['params']
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const count = (v: unknown, fallback: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.round(num(v, fallback))))

const LINEN: Finish = { kind: 'linen' }
const DARK: Finish = { kind: 'blackMatte' }
const GAP = 0.003

interface Build {
  k: Kit
  w: number
  h: number
  d: number
  mat: Finish
  accent?: string
  p: Params
}

/** Four tapered legs. Splayed ones lean outwards but stay inside the footprint. */
function legs(k: Kit, f: Finish, w: number, d: number, h: number, inset: number, r: number, splay = 0) {
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const x = sx * (w / 2 - inset)
      const z = sz * (d / 2 - inset)
      k.bar(f, [x, 0, z], [x - sx * splay, h, z - sz * splay], r * 0.62, r)
    }
}

/** Bar pull on two posts, centred on (x, y) and standing off the face at z. */
function pull(k: Kit, f: Finish, x: number, y: number, z: number, len: number, upright = false) {
  const off = 0.02
  const half = len / 2
  const at = (t: number, dz: number): V3 => (upright ? [x, y + t, z + dz] : [x + t, y, z + dz])
  k.bar(f, at(-half, off), at(half, off), 0.0048, 0.0048, false)
  for (const t of [-half * 0.78, half * 0.78]) k.bar(f, at(t, 0), at(t, off), 0.0036, 0.0036, false)
  k.stroke([at(-half, off), at(half, off)])
}

interface Face {
  x0: number
  x1: number
  y0: number
  y1: number
  /** Outer surface of the fronts. */
  z: number
}

/**
 * Doors or drawer fronts with an even gap all round. The dark backing comes up to just behind their rounded
 * edges: a gap is far too narrow for the lighting to know it should be dark in there.
 */
function fronts(
  k: Kit,
  f: Finish,
  { x0, x1, y0, y1, z }: Face,
  cols: number,
  rows: number,
  each: (x: number, y: number, w: number, h: number, col: number, row: number) => void,
  grain: 'x' | 'y' = 'y',
) {
  const T = 0.019
  k.box(DARK, [x1 - x0 - 0.004, y1 - y0 - 0.004, T], [(x0 + x1) / 2, (y0 + y1) / 2, z - 0.002 - T / 2], { r: 0.0005 })
  const cw = (x1 - x0) / cols
  const ch = (y1 - y0) / rows
  for (let c = 0; c < cols; c++)
    for (let r = 0; r < rows; r++) {
      const x = x0 + cw * (c + 0.5)
      const y = y0 + ch * (r + 0.5)
      k.box(f, [cw - GAP, ch - GAP, T], [x, y, z - T / 2], { r: 0.0018, grain, cast: false })
      k.stroke([[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([sx, sy]): V3 => [x + (sx * cw) / 2, y + (sy * ch) / 2, z]))
      each(x, y, cw - GAP, ch - GAP, c, r)
    }
}

/** A closed case: sides, top and base around a solid core, leaving room for fronts. */
function carcass(k: Kit, f: Finish, w: number, h: number, d: number, y: number, dz = 0) {
  const T = 0.019
  k.box(f, [w - 2 * T, h - 2 * T, d - 0.004], [0, y + h / 2, dz], { r: 0.001, cast: false })
  for (const s of [-1, 1]) k.box(f, [T, h, d], [(s * (w - T)) / 2, y + h / 2, dz], { r: 0.0018, grain: 'y', cast: false })
  k.box(f, [w - 2 * T, T, d], [0, y + h - T / 2, dz], { r: 0.0018, grain: 'x', cast: false })
  k.box(f, [w - 2 * T, T, d], [0, y + T / 2, dz], { r: 0.0018, grain: 'x' })
}

/** Cloth laid over a box: flat on top, rounding over the edges and hanging with soft folds. */
function drape(
  top: number,
  hx: number,
  z0: number,
  hz: number,
  seed: number,
  lift: number,
): (u: number, v: number) => V3 {
  const R = 0.045 + lift
  return (u, v) => {
    const cx = Math.max(-hx, Math.min(hx, u))
    const cz = Math.min(hz, v)
    const ox = u - cx
    const oz = v - cz
    const over = Math.hypot(ox, oz)
    const nx = over ? ox / over : 0
    const nz = over ? oz / over : 0
    const a = Math.min(over / R, Math.PI / 2)
    const below = Math.max(0, over - (R * Math.PI) / 2)
    // Folds deepen towards the hem and run straight down it.
    const along = Math.abs(nx) > 0.7 ? v : u
    const fold = Math.min(1, below / 0.16) * 0.011 * (Math.sin(along * 21 + seed) + 0.7 * Math.sin(along * 33 + seed * 2.3))
    const r = R * Math.sin(a) + fold
    const flat = 1 - Math.min(1, over / 0.05)
    const loft =
      flat * (0.011 * noise3(u * 3.1 + seed, v * 2.7, 0) + 0.008 * noise3(u * 7.7, v * 6.3 + seed, 4) + 0.004 * noise3(u * 17, v * 15, seed))
    const near = Math.min(1, Math.max(0, (v - z0) / 0.06))
    return [cx + nx * r, top + lift - R * (1 - Math.cos(a)) - below + loft * near, cz + nz * r]
  }
}

function bed({ k, w, h, d, mat, accent, p }: Build) {
  const leg = num(p.legs, 0.12)
  const railH = 0.2
  const matT = Math.min(num(p.mattress, 0.3), Math.max(0.12, h - leg - railH))
  const headT = 0.1
  const top = leg + railH - 0.05 + matT

  // Channelled headboard.
  const n = Math.max(4, Math.round(w / 0.19))
  const cw = w / n
  k.soft(mat, [w - 0.012, h - leg - 0.012, 0.04], [0, (h + leg) / 2, -d / 2 + 0.022], { r: 0.014, puff: [0, 0, 0.002], grain: 'y', detail: 0.4 })
  for (let i = 0; i < n; i++)
    k.soft(mat, [cw - 0.001, h - leg, headT - 0.032], [-w / 2 + cw * (i + 0.5), (h + leg) / 2, -d / 2 + 0.03 + (headT - 0.03) / 2], {
      r: 0.03,
      puff: [0, 0, 0.014],
      grain: 'y',
      detail: 0.2,
    })

  // Rails and slat deck.
  const rz = headT / 2
  for (const s of [-1, 1])
    k.soft(mat, [0.06, railH, d - headT], [(s * (w - 0.06)) / 2, leg + railH / 2, rz], { r: 0.018, puff: [0.002, 0.002, 0], grain: 'z', detail: 0.4 })
  k.soft(mat, [w - 0.118, railH, 0.06], [0, leg + railH / 2, d / 2 - 0.03], { r: 0.018, puff: [0, 0.002, 0.002], grain: 'x', detail: 0.4 })
  k.box(DARK, [w - 0.11, 0.03, d - headT - 0.05], [0, leg + railH - 0.08, rz - 0.02])

  const hx = w / 2 - 0.075
  const z0 = -d / 2 + headT + 0.012
  const z1 = d / 2 - 0.075
  k.soft(LINEN, [hx * 2, matT, z1 - z0], [0, top - matT / 2, (z0 + z1) / 2], { r: 0.05, puff: [0.004, 0.012, 0.004], piping: LINEN })

  // Duvet, turned back at the pillows.
  const seed = k.rand() * 20
  const hang = Math.min(0.3, matT + 0.02)
  const start = z0 + Math.min(0.62, (z1 - z0) * 0.36)
  const over = (lift: number) => drape(top, hx - 0.012, start, z1 - 0.012, seed, lift)
  const across = (reach: number) => {
    const e = hx - 0.012
    return [...span(-e - reach, -e, 9), ...span(-e, e, Math.ceil(w / 0.055)).slice(1, -1), ...span(e, e + reach, 9)]
  }
  k.grid(mat, across(hang), [...span(start, z1 - 0.012, 30).slice(0, -1), ...span(z1 - 0.012, z1 + 0.13, 6)], over(0.034), { flip: true })
  k.grid(LINEN, across(hang * 0.94), span(start - 0.03, start + 0.3, 9), over(0.05), { flip: true, cast: false })
  // The rolled edge gives the turn-back its thickness.
  k.tube(LINEN, span(-hx - 0.02, hx + 0.02, 18).map((x) => {
    const q = over(0.034)(x, start - 0.012)
    return [q[0], q[1], q[2]] as V3
  }), 0.017, { seg: 8 })

  if (accent)
    k.grid({ kind: 'fabricGrey', color: accent }, across(hang * 0.8), span(z1 - 0.62, z1 - 0.2, 8), over(0.043), { flip: true, cast: false })

  // Pillows lean on the headboard.
  const pw = Math.min(0.72, w / 2 - 0.08)
  const cols = w > 1.25 ? [-1, 1] : [0]
  for (const s of cols) {
    const x = s * (w / 4 + 0.005)
    k.pillow(LINEN, [pw, 0.17, 0.46], [x, top + 0.15, z0 + 0.15], [1.02, 0, s * 0.02])
    k.pillow(mat, [pw * 0.92, 0.15, 0.42], [x * 0.98, top + 0.145, z0 + 0.3], [0.86, s * -0.05, 0])
  }
  k.pillow({ kind: 'leatherBrown' }, [Math.min(0.62, w * 0.5), 0.13, 0.27], [0.03, top + 0.13, z0 + 0.45], [0.72, 0.06, 0])

  legs(k, DARK, w, d, leg + 0.03, 0.09, 0.026, 0.01)
}

function sofa({ k, w, h, d, mat, accent, p }: Build, seats: number, single: boolean) {
  const leg = num(p.legs, 0.1)
  const arm = single ? 0.13 : 0.17
  const seatTop = Math.min(0.46, h * 0.55)
  const cushT = 0.17
  const backT = 0.17
  const armTop = Math.min(h - 0.06, seatTop + 0.17)
  const inner = w - arm * 2
  const baseTop = seatTop - cushT + 0.012

  k.soft(mat, [w - 0.02, baseTop - leg, d - 0.03], [0, (leg + baseTop) / 2, -0.005], { r: 0.02, puff: [0, 0, 0.003], grain: 'x', detail: 0.3 })
  k.soft(mat, [w - 0.012, h - 0.05 - leg, backT], [0, (h - 0.05 + leg) / 2, -d / 2 + backT / 2 + 0.006], {
    r: 0.05,
    puff: [0, 0.008, 0.01],
    grain: 'x',
    piping: mat,
  })
  for (const s of [-1, 1])
    k.soft(mat, [arm - 0.008, armTop - leg, d - 0.024], [(s * (w - arm)) / 2, (armTop + leg) / 2, 0], {
      r: 0.048,
      puff: [0.004, 0.012, 0.006],
      grain: 'z',
      piping: mat,
    })

  const cw = inner / seats
  const cz0 = -d / 2 + backT * 0.8
  const cz1 = d / 2 - 0.018
  for (let i = 0; i < seats; i++) {
    const x = -inner / 2 + cw * (i + 0.5)
    k.soft(mat, [cw - 0.006, cushT, cz1 - cz0], [x, seatTop - cushT / 2, (cz0 + cz1) / 2], {
      r: 0.045,
      puff: [0.002, 0.026, 0.008],
      wrinkle: 0.005,
      flatBase: true,
      grain: 'x',
      piping: mat,
    })
    const bh = h - seatTop
    k.at([x, seatTop + bh / 2 - 0.015, -d / 2 + backT + 0.075], [-0.2, 0, 0], () =>
      k.soft(mat, [cw - 0.012, bh, 0.17], [0, 0, 0], { r: 0.055, puff: [0.002, 0.012, 0.03], wrinkle: 0.008, grain: 'x', piping: mat }),
    )
  }

  if (p.cushions !== false) {
    // Tall enough to show, never taller than the sofa.
    const most = (h - seatTop - 0.035) / 0.89
    const throwIn = (x: number, want: number, f: Finish, yaw: number) => {
      const size = Math.min(want, most)
      k.pillow(f, [size, size * 0.34, size], [x, seatTop + size * 0.42, -d / 2 + backT + 0.235], [1.18, yaw, 0])
    }
    const tone: Finish = { kind: 'linen', color: accent ?? '#b7a58a' }
    if (single) throwIn(0.01, 0.4, tone, 0.06)
    else {
      throwIn(-inner / 2 + 0.23, 0.46, tone, 0.2)
      throwIn(-inner / 2 + 0.52, 0.38, LINEN, 0.05)
      throwIn(inner / 2 - 0.24, 0.44, tone, -0.22)
    }
  }
  legs(k, single ? { kind: 'walnut' } : { kind: 'metal', color: accent ?? '#8a7a5e' }, w, d, leg + 0.02, 0.075, 0.017, 0.012)
}

function table({ k, w, h, d, mat, p }: Build, low: boolean) {
  const t = low ? 0.034 : num(p.thickness, 0.042)
  const leg = low ? 0.044 : 0.07
  const inset = low ? 0.05 : 0.075
  k.box(mat, [w, t, d], [0, h - t / 2, 0], { r: 0.007, grain: 'x' })
  // Chamfered underside, so the top reads thinner than it is.
  k.box(mat, [w - 0.05, 0.012, d - 0.05], [0, h - t - 0.005, 0], { r: 0.004, grain: 'x', cast: false })

  const rail = low ? 0.045 : 0.075
  const y = h - t - 0.01 - rail / 2
  for (const s of [-1, 1]) {
    k.box(mat, [w - inset * 2 - leg, rail, 0.02], [0, y, s * (d / 2 - inset)], { r: 0.002, grain: 'x' })
    k.box(mat, [0.02, rail, d - inset * 2 - leg], [s * (w / 2 - inset), y, 0], { r: 0.002, grain: 'z' })
    for (const q of [-1, 1])
      k.box(mat, [leg, h - t, leg], [s * (w / 2 - inset), (h - t) / 2, q * (d / 2 - inset)], { r: 0.006, grain: 'y' })
  }
  if (low && p.shelf !== false) {
    const n = Math.max(4, Math.round((d - inset * 2) / 0.062))
    const span0 = d - inset * 2 - 0.02
    for (let i = 0; i < n; i++)
      k.box(mat, [w - inset * 2 - 0.01, 0.014, span0 / n - 0.014], [0, Math.min(0.12, h * 0.3), -span0 / 2 + (span0 / n) * (i + 0.5)], { r: 0.003, grain: 'x' })
  }
}

function desk({ k, w, h, d, mat, p }: Build) {
  const t = 0.032
  const drawers = count(p.drawers, 2, 0, 5)
  k.box(mat, [w, t, d], [0, h - t / 2, 0], { r: 0.005, grain: 'x' })

  const frame = (x: number) => {
    const s = 0.028
    for (const z of [-1, 1]) k.box(DARK, [s, h - t, s], [x, (h - t) / 2, z * (d / 2 - 0.05)], { r: 0.003 })
    k.box(DARK, [s, s, d - 0.1], [x, s / 2, 0], { r: 0.003 })
    k.box(DARK, [s, s, d - 0.1], [x, h - t - s / 2, 0], { r: 0.003 })
  }
  frame(-w / 2 + 0.045)

  if (drawers) {
    const pw = Math.min(0.42, w * 0.36)
    const y0 = 0.045
    const y1 = h - t - 0.012
    const x = w / 2 - pw / 2 - 0.02
    k.at([x, 0, 0], [0, 0, 0], () => {
      k.box(DARK, [pw - 0.05, y0, d - 0.12], [0, y0 / 2, 0], { r: 0.002 })
      carcass(k, mat, pw, y1 - y0, d - 0.07, y0, -0.014)
      fronts(k, mat, { x0: -pw / 2, x1: pw / 2, y0, y1, z: d / 2 - 0.027 }, 1, drawers, (cx, cy, cw, ch) =>
        pull(k, DARK, cx, cy + ch / 2 - 0.045, d / 2 - 0.027, cw * 0.42), 'x')
    })
  } else frame(w / 2 - 0.045)

  if (p.panel !== false) k.box(mat, [w - 0.12, 0.26, 0.016], [-0.02, h - t - 0.13, -d / 2 + 0.055], { r: 0.002, grain: 'x' })
}

function chair({ k, w, h, d, mat, accent }: Build) {
  const seat = Math.min(0.46, h * 0.5)
  const legR = 0.017
  // The back legs carry on up as the back posts, raked a little.
  for (const s of [-1, 1]) {
    k.bar(mat, [s * (w / 2 - 0.028), 0, d / 2 - 0.035], [s * (w / 2 - 0.05), seat - 0.03, d / 2 - 0.06], legR * 0.68, legR)
    k.tube(mat, [
      [s * (w / 2 - 0.03), 0, -d / 2 + 0.02],
      [s * (w / 2 - 0.045), seat * 0.55, -d / 2 + 0.06],
      [s * (w / 2 - 0.05), seat, -d / 2 + 0.065],
      [s * (w / 2 - 0.048), (seat + h) / 2, -d / 2 + 0.05],
      [s * (w / 2 - 0.044), h - 0.03, -d / 2 + 0.024],
    ], legR * 0.92, { seg: 10, cast: true })
    k.box(mat, [0.02, 0.036, d - 0.13], [s * (w / 2 - 0.05), seat - 0.045, 0], { r: 0.005, grain: 'z' })
  }
  for (const z of [d / 2 - 0.06, -d / 2 + 0.065]) k.box(mat, [w - 0.1, 0.036, 0.02], [0, seat - 0.045, z], { r: 0.005, grain: 'x' })
  k.soft(accent ? { kind: 'fabricGrey', color: accent } : LINEN, [w - 0.02, 0.052, d - 0.055], [0, seat - 0.004, 0.018], {
    r: 0.022,
    puff: [0.003, 0.012, 0.003],
    grain: 'x',
  })
  // Two steamed rails, curved to the sitter's back.
  const rail = (y: number, rh: number, z: number) => {
    const half = w / 2 - 0.036
    const bow = (x: number) => z - 0.022 * (1 - (x / half) ** 2)
    const faces: [number, boolean][] = [[0.009, false], [-0.009, true]]
    for (const [o, flip] of faces)
      k.grid(mat, span(-half, half, 10), [y - rh / 2, y - rh / 2 + 0.004, y + rh / 2 - 0.004, y + rh / 2], (x, v) => {
        const edge = Math.min(1, (rh / 2 - Math.abs(v - y)) / 0.004)
        return [x, v, bow(x) + o * (0.55 + 0.45 * edge)]
      }, { flip, uv: (x, v) => [v, x] })
    k.grid(mat, span(-half, half, 10), [-0.005, 0.005], (x, t) => [x, y + rh / 2, bow(x) - t], { uv: (x, v) => [v, x], cast: false })
  }
  rail(h - 0.055, 0.1, -d / 2 + 0.034)
  rail(h - 0.2, 0.045, -d / 2 + 0.048)
}

const SPINES: V3[] = [
  [0.23, 0.05, 0.035],
  [0.028, 0.07, 0.09],
  [0.55, 0.43, 0.25],
  [0.1, 0.12, 0.06],
  [0.66, 0.6, 0.5],
  [0.04, 0.04, 0.042],
  [0.32, 0.15, 0.05],
  [0.15, 0.2, 0.22],
  [0.4, 0.33, 0.25],
]

function bookshelf({ k, w, h, d, mat, p }: Build) {
  const shelves = count(p.shelves, 5, 2, 9)
  const T = 0.022
  const gap = (h - T) / shelves
  const print: Finish = { kind: 'paint', color: '#fffffe' }
  if (p.back !== false) k.box(mat, [w - T, h - 0.004, 0.008], [0, h / 2, -d / 2 + 0.006], { r: 0.001, grain: 'y' })
  for (const s of [-1, 1]) k.box(mat, [T, h, d], [(s * (w - T)) / 2, h / 2, 0], { r: 0.002, grain: 'y' })
  for (let i = 0; i <= shelves; i++) k.box(mat, [w - T * 2, T, d - 0.01], [0, i * gap + T / 2, -0.003], { r: 0.002, grain: 'x' })

  const book = (size: V3, pos: V3, rot: V3, color: V3) =>
    k.at(pos, rot, () => {
      k.box(print, size, [0, size[1] / 2, 0], { r: 0.0022, color, cast: false })
      // Paper block, just proud of the top edge so pages show from above.
      k.box(print, [size[0] * 0.74, 0.002, size[2] * 0.93], [0, size[1] + 0.0003, -size[2] * 0.02], { r: 0.0004, color: [0.62, 0.56, 0.45], cast: false })
    })

  const left = -w / 2 + T + 0.004
  const right = w / 2 - T - 0.004
  for (let i = 0; i < shelves; i++) {
    const y = i * gap + T
    const room = gap - T
    let x = left + k.rand() * 0.04
    const stop = left + (right - left) * (0.42 + k.rand() * 0.5)
    const y0 = y
    const from = x
    while (x < stop) {
      const t = 0.014 + k.rand() ** 2 * 0.032
      const bh = Math.min(room * 0.9, 0.17 + k.rand() * 0.11)
      const bd = Math.min(d - 0.05, 0.13 + k.rand() * 0.08)
      if (x + t > right) break
      const last = x + t >= stop && x + t + bh * 0.24 < right
      book([t, bh, bd], [x + t / 2, y0, d / 2 - 0.022 - bd / 2 - k.rand() * 0.012], [0, 0, last ? -0.17 : 0], SPINES[Math.floor(k.rand() * SPINES.length)])
      x += t + 0.0008
    }
    k.at([(from + x) / 2, y0 + room * 0.36, 0], [0, 0, 0], () => k.box(DARK, [x - from, room * 0.72, d * 0.5], [0, 0, -0.03], { r: 0.001 }))
    const free = right - x - 0.06
    if (free > 0.16 && i % 2 === 0) {
      let sy = y0
      const sx = right - free / 2
      for (let j = 0; j < 3; j++) {
        const t = 0.018 + k.rand() * 0.016
        const bw = Math.min(free - 0.02, 0.2 - j * 0.018)
        k.at([sx, sy + t / 2, 0.01], [0, (k.rand() - 0.5) * 0.3, 0], () =>
          k.box(print, [bw, t, Math.min(d - 0.07, 0.15)], [0, 0, 0], { r: 0.002, color: SPINES[Math.floor(k.rand() * SPINES.length)] }))
        sy += t
      }
    } else if (free > 0.12) {
      const r = Math.min(0.055, free / 2.4)
      const s = Math.min(1, (room * 0.8) / (r * 3.6))
      k.lathe({ kind: 'marble' }, [[0, 0], [r * 0.6, 0], [r, r * 1.1 * s], [r * 0.92, r * 2 * s], [r * 0.42, r * 3 * s], [r * 0.5, r * 3.5 * s], [r * 0.44, r * 3.5 * s], [0, r * 3 * s]], [right - free / 2, y0, 0])
    }
  }
}

/** Chest, nightstand, TV bench, wardrobe: one case, different fronts. */
function storage({ k, w, h, d, mat, accent, p }: Build, kind: FurnitureKind) {
  const metal: Finish = { kind: 'metal', color: accent }
  const handles = p.handles !== false
  const plinth = kind === 'wardrobe' ? num(p.plinth, 0.08) : kind === 'tvUnit' ? 0.07 : kind === 'cabinet' ? 0.1 : 0.09
  const z = d / 2 - 0.026
  const onLegs = kind === 'nightstand' || kind === 'dresser' || kind === 'cabinet'

  if (onLegs) legs(k, kind === 'cabinet' ? metal : mat, w, d, plinth + 0.01, 0.055, 0.017, 0.008)
  else k.box(DARK, [w - 0.08, plinth, d - 0.1], [0, plinth / 2, -0.02], { r: 0.002 })

  const lid = onLegs ? 0.02 : 0
  const body = h - plinth - lid
  carcass(k, mat, w - (lid ? 0.008 : 0), body, d - 0.048, plinth, -0.022)
  k.at([0, plinth + body / 2, -0.022], [0, 0, 0], () => k.box(DARK, [w - 0.02, body - 0.01, d - 0.06], [0, 0, 0], { r: 0.001 }))
  if (lid) k.box(mat, [w, lid, d - 0.002], [0, h - lid / 2, 0], { r: 0.0035, grain: 'x' })

  const face: Face = { x0: -w / 2 + (lid ? 0.006 : 0.002), x1: w / 2 - (lid ? 0.006 : 0.002), y0: plinth, y1: plinth + body - (lid ? 0.004 : 0.002), z }

  if (kind === 'wardrobe') {
    const doors = count(p.doors, 3, 1, 8)
    fronts(k, mat, face, doors, 1, (x, y, cw, ch, c) => {
      if (!handles) return
      const side = c % 2 === 0 && c < doors - 1 ? 1 : -1
      pull(k, metal, x + side * (cw / 2 - 0.035), Math.min(y, plinth + 0.98), z, Math.min(0.42, ch * 0.4), true)
    })
  } else if (kind === 'cabinet') {
    // Reeded doors: half-round ribs cut across each leaf.
    const doors = count(p.doors, 2, 1, 6)
    fronts(k, mat, { ...face, z: z - 0.009 }, doors, 1, (x, y, cw, ch, c) => {
      const n = Math.round((cw - 0.01) / 0.021)
      const pitch = (cw - 0.004) / n
      const us = span(0, n, n * 6)
      k.grid(mat, us, [y - ch / 2 + 0.002, y + ch / 2 - 0.002], (u, v) => {
        const t = (u % 1) * 2 - 1
        return [x - cw / 2 + 0.002 + u * pitch, v, z - 0.009 + Math.sqrt(Math.max(0, 1 - t * t)) * 0.0088]
      }, {
        cast: false,
        normal: (u) => {
          const t = Math.max(-0.96, Math.min(0.96, (u % 1) * 2 - 1))
          return [t, 0, Math.sqrt(1 - t * t)]
        },
        uv: (u, v) => [u * pitch, v],
      })
      if (handles) pull(k, metal, x + (c % 2 === 0 && c < doors - 1 ? 1 : -1) * (cw / 2 - 0.03), y, z, Math.min(0.2, ch * 0.4), true)
    })
  } else {
    const n = count(p.drawers, kind === 'dresser' ? 6 : 2, 1, 12)
    const cols = kind === 'dresser' ? Math.min(2, n) : kind === 'tvUnit' ? n : 1
    fronts(k, mat, face, cols, Math.ceil(n / cols), (x, y, cw, ch) => {
      if (handles) pull(k, metal, x, y + (kind === 'tvUnit' ? ch / 2 - 0.05 : 0), z, Math.min(0.24, cw * 0.42))
    }, 'x')
    if (kind === 'tvUnit' && p.led !== false)
      k.box({ kind: 'glow' }, [w - 0.16, 0.006, 0.008], [0, plinth - 0.004, d / 2 - 0.085], { r: 0.001, cast: false })
  }
}

function dressingTable({ k, w, h, d, mat, accent, p }: Build) {
  const top = Math.min(0.76, h * 0.52)
  const metal: Finish = { kind: 'metal', color: accent }
  const boxH = 0.13
  k.box(mat, [w, 0.02, d], [0, top - 0.01, 0], { r: 0.0035, grain: 'x' })
  const bw = w - 0.05
  k.at([0, 0, 0], [0, 0, 0], () => {
    carcass(k, mat, bw, boxH, d - 0.075, top - 0.02 - boxH, -0.016)
    fronts(k, mat, { x0: -bw / 2, x1: bw / 2, y0: top - 0.02 - boxH, y1: top - 0.022, z: d / 2 - 0.03 }, count(p.drawers, 3, 1, 6), 1, (x, y, cw) =>
      pull(k, metal, x, y, d / 2 - 0.03, Math.min(0.14, cw * 0.4)), 'x')
  })
  legs(k, mat, w, d, top - 0.02 - boxH + 0.01, 0.05, 0.02, 0.006)

  if (p.mirror === false) return
  const r = Math.min(w * 0.4, (h - top - 0.05) / 2)
  const y = h - r - 0.006
  const z = -d / 2 + 0.05
  k.at([0, y, z], [Math.PI / 2, 0, 0], () => {
    k.lathe(metal, [[0, -0.012], [r - 0.004, -0.012], [r, -0.008], [r, 0.01], [r - 0.006, 0.01], [r - 0.006, 0.004]], [0, 0, 0], { seg: 64 })
    k.lathe({ kind: 'mirror' }, [[r - 0.005, 0.005], [0, 0.005]], [0, 0, 0], { seg: 64, cast: false })
  })
  k.bar(metal, [0, top, z - 0.018], [0, y, z - 0.018], 0.007)
  k.lathe(metal, [[0, 0.008], [0.05, 0.008], [0.055, 0.004], [0.055, 0]].map(([a, b]) => [Math.min(a, d / 4), b]) as [number, number][], [0, top, z])
}

function rug({ k, w, h, d, mat }: Build) {
  const pile = Math.max(0.008, h)
  const fringe = Math.min(0.055, d * 0.04)
  const L = d - fringe * 2
  const edge = 0.012
  // A woven border needs vertices exactly on its lines.
  const zs = [0, 0.001, 0.1, 0.101, 0.125, 0.126, 0.155, 0.156, 0.168, 0.169]
  const ladder = (half: number, extra: number[]) => {
    const inner = span(-(half - 0.2), half - 0.2, Math.max(4, Math.round(half / 0.09)))
    const rim = [0, edge * 0.3, edge, ...extra]
    return [...rim.map((e) => -half + e), ...inner, ...rim.map((e) => half - e).reverse()].sort((a, b) => a - b)
  }
  const top = (x: number, z: number): V3 => {
    const e = Math.min(1, Math.min(w / 2 - Math.abs(x), L / 2 - Math.abs(z)) / edge)
    const round = Math.sqrt(Math.max(0, 1 - (1 - e) ** 2))
    return [x, pile * (0.12 + 0.88 * round) - 0.0025 * (0.5 + 0.5 * noise3(x * 2.4, z * 2.4, 1)) * e, z]
  }
  k.grid(mat, ladder(w / 2, []), ladder(L / 2, zs.map((v) => v + 0.05)), top, {
    flip: true,
    color: (_x, z) => {
      const e = L / 2 - Math.abs(z) - 0.05
      const band = (e > 0.0995 && e < 0.1255) || (e > 0.1555 && e < 0.1685)
      return band ? [0.32, 0.31, 0.3] : [1, 1, 1]
    },
  })
  const n = Math.round(w / 0.017)
  for (const s of [-1, 1])
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + (w * (i + 0.5)) / n
      const lean = (k.rand() - 0.5) * 0.014
      const len = fringe * (0.78 + k.rand() * 0.2)
      const y = pile * 0.25
      k.grid({ kind: 'linen', color: '#d8cfbf' }, [-0.0042, 0, 0.0042], [0, 0.5, 1], (u, v) => [
        x + u * (1 - v * 0.5) + lean * v * v,
        y * (1 - v * 0.75) + (u === 0 ? 0.003 : 0),
        s * (L / 2 - 0.004 + v * len),
      ], { flip: s > 0, cast: false })
    }
}

function plant({ k, w, h, mat, accent }: Build) {
  const R = Math.min(w * 0.36, h * 0.16)
  const pot = Math.min(h * 0.24, R * 1.8)
  k.lathe(mat, [[0, 0], [R * 0.7, 0], [R * 0.74, 0.008], [R, pot - 0.012], [R, pot], [R * 0.9, pot], [R * 0.88, pot - 0.03]], [0, 0, 0], { seg: 40 })
  k.lathe({ kind: 'paint', color: '#2a1d14' }, [[R * 0.89, pot - 0.03], [R * 0.4, pot - 0.022], [0, pot - 0.02]], [0, 0, 0], { cast: false })

  const bark: Finish = { kind: 'walnut' }
  const green = accent ?? '#3f7d4f'
  const leafLen = Math.min(0.26, h * 0.19, w * 0.46)
  const stems = 5
  for (let s = 0; s < stems; s++) {
    const a0 = (s / stems) * Math.PI * 2 + k.rand()
    const reach = s === 0 ? 0.02 : w * (0.1 + 0.08 * k.rand())
    const tip = pot + (h - pot - leafLen * 0.75) * (s === 0 ? 1 : 0.55 + k.rand() * 0.35)
    const stem = (t: number): V3 => {
      const r = 0.015 + reach * t ** 1.4
      const a = a0 + t * 0.5
      return [Math.cos(a) * r, pot - 0.03 + (tip - pot + 0.03) * t, Math.sin(a) * r]
    }
    k.tube(bark, span(0, 1, 9).map(stem), 0.0055 * (h / 1.35), { seg: 6 })
    k.stroke(span(0, 1, 9).map(stem))

    const n = Math.round(7 + tip * 3.5)
    for (let i = 0; i < n; i++) {
      const t = 0.3 + (0.7 * (i + 0.6)) / n
      const at = stem(t)
      const yaw = a0 + i * 2.4 + k.rand() * 0.5
      const pitch = 0.35 + 0.75 * t + (k.rand() - 0.5) * 0.35
      const horizontal = Math.max(0.1, w / 2 - 0.006 - Math.hypot(at[0], at[2]))
      const len = Math.min(leafLen * (0.72 + 0.4 * k.rand()), (h - at[1]) / Math.max(0.35, Math.sin(pitch)), horizontal / (Math.cos(pitch) + 0.36 * Math.sin(pitch)))
      const wide = len * (0.27 + 0.05 * k.rand())
      const shade = 0.72 + 0.5 * k.rand()
      const twist = (k.rand() - 0.5) * 0.5
      // Yaw about Y points the leaf outwards; pitch lifts it; twist rolls it about its rib.
      k.at(at, [0, -yaw, 0], () =>
        k.at([0, 0, 0], [twist, 0, pitch], () =>
          k.grid({ kind: 'leaf', color: green }, [-1, -0.6, -0.12, 0.12, 0.6, 1], span(0, 1, 8), (u, v) => {
            const half = wide * Math.sin(Math.PI * Math.min(1, 0.04 + v * 0.96) ** 0.82) ** 0.75
            const droop = -len * 0.34 * v * v
            const cup = Math.abs(u) * half * 0.3 + Math.sin(v * 13 + u * 2) * 0.003 * Math.abs(u)
            return [v * len * 0.96, droop + cup, u * half]
          }, { uv: (u, v) => [u * 0.5 + 0.5, v], color: [shade, shade, shade * 0.95], cast: [[-1, 1], [0, 0.45, 1]] }),
        ),
      )
    }
  }
}

function lamp({ k, w, h, d, mat }: Build) {
  const r = Math.min(w, d) / 2
  const shadeH = Math.min(0.28, h * 0.22)
  const y0 = h - shadeH - 0.004
  k.lathe(mat, [[0, 0], [r * 0.68, 0], [r * 0.7, 0.004], [r * 0.7, 0.013], [r * 0.67, 0.017], [0.02, 0.021], [0, 0.021]], [0, 0, 0], { seg: 48 })
  k.bar(mat, [0, 0.018, 0], [0, y0 + shadeH * 0.38, 0], 0.0085)
  k.lathe(mat, [[0.008, 0], [0.017, 0.004], [0.017, 0.05], [0.012, 0.056]], [0, y0 + shadeH * 0.3, 0], { cast: false })
  k.lathe({ kind: 'glow', color: '#ffc78a' }, [[0, 0], [0.024, 0.012], [0.032, 0.036], [0.022, 0.06], [0, 0.07]], [0, y0 + shadeH * 0.48, 0], { cast: false })
  k.lathe({ kind: 'shade' }, [[r - 0.006, y0], [r * 0.9 - 0.006, y0 + shadeH]], [0, 0, 0], { seg: 56, cast: false })
  const rim = (rr: number, y: number) => (a: number): V3 => [Math.cos(a) * rr, y, Math.sin(a) * rr]
  const rims = [rim(r - 0.005, y0), rim(r * 0.9 - 0.005, y0 + shadeH)]
  const turn = span(0, Math.PI * 2, 48)
  for (const at of rims) {
    k.tube(LINEN, turn.slice(0, -1).map(at), 0.0035, { closed: true })
    k.stroke(turn.map(at))
  }
  for (const a of turn.filter((_, i) => i % 6 === 0)) k.stroke(rims.map((at) => at(a)))
}

export interface Built {
  meshes: BuiltMesh[]
  /** Coarse silhouette for the light baker. */
  caster: BufferGeometry
  /** Extra line segments for the line drawing. */
  strokes: number[]
}

export function buildFurniture(item: Pick<FurnitureItem, 'kind' | 'size' | 'material' | 'accent' | 'params'>): Built {
  // Seeded by kind, so resizing a bookshelf does not reshuffle its books.
  const k = new Kit([...item.kind].reduce((a, c) => a * 31 + c.charCodeAt(0), 7))
  const b: Build = { k, ...item.size, mat: { kind: item.material }, accent: item.accent, p: item.params }
  switch (item.kind) {
    case 'bed':
      bed(b)
      break
    case 'sofa':
      sofa(b, count(item.params.seats, 3, 1, 6), false)
      break
    case 'armchair':
      sofa(b, 1, true)
      break
    case 'desk':
      desk(b)
      break
    case 'table':
    case 'diningTable':
      table(b, false)
      break
    case 'coffeeTable':
      table(b, true)
      break
    case 'chair':
      chair(b)
      break
    case 'bookshelf':
      bookshelf(b)
      break
    case 'wardrobe':
    case 'cabinet':
    case 'dresser':
    case 'nightstand':
    case 'tvUnit':
      storage(b, item.kind)
      break
    case 'dressingTable':
      dressingTable(b)
      break
    case 'rug':
      rug(b)
      break
    case 'plant':
      plant(b)
      break
    case 'lamp':
      lamp(b)
      break
  }
  return k.build()
}

type Buildable = Pick<FurnitureItem, 'kind' | 'size' | 'material' | 'accent' | 'params'>
const keyOf = (i: Buildable) => JSON.stringify([i.kind, i.size, i.material, i.accent, i.params])
const built = new Map<string, Built>()

/** Geometry is shared between identical pieces and survives undo. */
export function furnitureFor(item: Buildable): Built {
  const key = keyOf(item)
  let b = built.get(key)
  if (!b) built.set(key, (b = buildFurniture(item)))
  return b
}

/** Free what a long resize drag leaves behind. */
export function releaseUnused(items: Buildable[]) {
  if (built.size < 60) return
  const used = new Set(items.map(keyOf))
  for (const [key, b] of built)
    if (!used.has(key)) {
      for (const m of b.meshes) m.geometry.dispose()
      b.caster.dispose()
      built.delete(key)
    }
}
