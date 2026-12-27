import { DataUtils } from 'three'
import type { Opening, Room } from '@/lib/types'
import { kelvin, theme, type RGB } from '@/theme'
import type { V3 } from './kit'
import { add, dot, luma, roomPlanes, sky, SIDES, wallPlane, windowsOf, type Box, type Plane, type Rig } from './light'

/* ----------------------------------------------------------------------------
   Bounce light. The room is cut into patches about 70 cm across; light is traced
   to each one, then passed between them until it settles. Two things come out:
   - glowing patches, which the light map baker samples for soft bounce shadows
   - a grid of points that know how much light reaches them and mostly from where,
     which lights the furniture
---------------------------------------------------------------------------- */

export interface Emitter {
  p: V3
  n: V3
  /** Half edges, for jittering a point across the patch. */
  u: V3
  v: V3
  area: number
  /** Light leaving the patch per square metre. */
  m: RGB
}

export interface Bounce {
  emitters: Emitter[]
  /** Mean irradiance on the floor and walls, used to set exposure. */
  mean: number
  /**
   * Half-float texels: mean light in x, its direction in yzw. Red, green and blue
   * are stacked along z, each padded by a copied slice at both ends.
   */
  probes: Uint16Array
  res: V3
  min: V3
  max: V3
}

interface Patch extends Emitter {
  rho: RGB
  floorOrWall: boolean
}

const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]

function tile(pl: Plane, nu: number, nv: number, rho: (cu: number, cv: number) => RGB, floorOrWall: boolean): Patch[] {
  const out: Patch[] = []
  const du = pl.lu / nu
  const dv = pl.lv / nv
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++)
      out.push({
        p: add(add(pl.o, pl.u, (i + 0.5) * du), pl.v, (j + 0.5) * dv),
        n: pl.n,
        u: scale(pl.u, du / 2),
        v: scale(pl.v, dv / 2),
        area: du * dv,
        m: [0, 0, 0],
        rho: rho((i + 0.5) * du, (j + 0.5) * dv),
        floorOrWall,
      })
  return out
}

function boxPatches(b: Box): Patch[] {
  const c = Math.cos(b.yaw)
  const s = Math.sin(b.yaw)
  const turn = (v: V3): V3 => [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]
  const [hx, hy, hz] = b.h
  const faces: [V3, V3, V3][] = [
    [[0, 1, 0], [hx, 0, 0], [0, 0, hz]],
    [[1, 0, 0], [0, hy, 0], [0, 0, hz]],
    [[-1, 0, 0], [0, hy, 0], [0, 0, hz]],
    [[0, 0, 1], [hx, 0, 0], [0, hy, 0]],
    [[0, 0, -1], [hx, 0, 0], [0, hy, 0]],
  ]
  const out: Patch[] = []
  for (const [n, u, v] of faces) {
    const lu = Math.hypot(...u) * 2
    const lv = Math.hypot(...v) * 2
    if (lu * lv < 0.02) continue
    const nu = lu > 1.3 ? 2 : 1
    const nv = lv > 1.3 ? 2 : 1
    const reach = Math.abs(n[0]) * hx + Math.abs(n[1]) * hy + Math.abs(n[2]) * hz
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; j++) {
        const local = add(add(scale(n, reach), u, nu === 1 ? 0 : i - 0.5), v, nv === 1 ? 0 : j - 0.5)
        out.push({
          p: add(b.c, turn(local)),
          n: turn(n),
          u: turn(scale(u, 1 / nu)),
          v: turn(scale(v, 1 / nv)),
          area: (lu * lv) / (nu * nv),
          m: [0, 0, 0],
          rho: b.rho,
          floorOrWall: false,
        })
      }
  }
  return out
}

export interface Reflectance {
  floor: RGB
  wall: RGB
  ceiling: RGB
}

export function solveBounce(room: Room, rig: Rig, boxes: Box[], rho: Reflectance): Bounce {
  const { width: W, length: L, height: H } = room
  const cells = (len: number, size: number, max: number) => Math.min(max, Math.max(2, Math.round(len / size)))
  const windows = windowsOf(room)

  // ── Patches
  const planes = roomPlanes(room)
  const covered = (o: Opening, cu: number, cv: number, du: number, dv: number) => {
    const ou = Math.max(0, Math.min(cu + du / 2, o.offset + o.width / 2) - Math.max(cu - du / 2, o.offset - o.width / 2))
    const ov = Math.max(0, Math.min(cv + dv / 2, o.sill + o.height) - Math.max(cv - dv / 2, o.sill))
    return (ou * ov) / (du * dv)
  }
  const patches: Patch[] = [
    ...tile(planes[0], cells(W, 0.7, 9), cells(L, 0.7, 9), () => rho.floor, true),
    ...tile(planes[1], cells(W, 0.95, 7), cells(L, 0.95, 7), () => rho.ceiling, false),
  ]
  SIDES.forEach((side, i) => {
    const pl = planes[2 + i]
    const nu = cells(pl.lu, 0.85, 8)
    const nv = 3
    patches.push(
      ...tile(pl, nu, nv, (cu, cv) => {
        // Glass gives back very little of what reaches it.
        const glass = windows.filter((o) => o.wall === side).reduce((s, o) => s + covered(o, cu, cv, pl.lu / nu, pl.lv / nv), 0)
        return scale(rho.wall, Math.max(0, 1 - glass)) as RGB
      }, true),
    )
  })
  for (const b of boxes) patches.push(...boxPatches(b))

  // ── Shadow rays against the furniture boxes
  const nb = boxes.length
  const bc = boxes.map((b) => Math.cos(b.yaw))
  const bs = boxes.map((b) => Math.sin(b.yaw))
  /** Is the segment from p along d (length included) blocked? Boxes that hold p are ignored. */
  const blocked = (p: V3, d: V3) => {
    for (let i = 0; i < nb; i++) {
      const b = boxes[i]
      const rx = p[0] - b.c[0], ry = p[1] - b.c[1], rz = p[2] - b.c[2]
      const lx = rx * bc[i] - rz * bs[i], lz = rx * bs[i] + rz * bc[i]
      const dx = d[0] * bc[i] - d[2] * bs[i], dz = d[0] * bs[i] + d[2] * bc[i]
      const [hx, hy, hz] = b.h
      if (Math.abs(lx) < hx && Math.abs(ry) < hy && Math.abs(lz) < hz) continue
      let t0 = 0, t1 = 0.999
      const slab = (o: number, v: number, h: number) => {
        if (Math.abs(v) < 1e-9) return Math.abs(o) < h
        const a = (-h - o) / v, c = (h - o) / v
        t0 = Math.max(t0, Math.min(a, c))
        t1 = Math.min(t1, Math.max(a, c))
        return t0 < t1
      }
      if (slab(lx, dx, hx) && slab(ry, d[1], hy) && slab(lz, dz, hz)) return true
    }
    return false
  }

  // ── Direct light
  const T = theme.light
  const sunColor = scale(kelvin(T.sun.kelvin), T.sun.irradiance * T.glazing)
  const lampColor = scale(kelvin(T.lamp.kelvin), T.lamp.flux)
  const soft = scale(kelvin(T.softbox.kelvin), T.softbox.radiance) as RGB

  const sunThrough = (p: V3) => {
    const s = rig.toSun
    if (!s) return false
    for (const o of windows) {
      const pl = wallPlane(room, o.wall)
      const slope = dot(s, pl.n)
      if (slope > -0.02) continue
      const inside = (depth: number) => {
        const t = (dot(pl.n, pl.o) - depth - dot(pl.n, p)) / slope
        const q = add(p, s, t)
        const a = dot(add(q, pl.o, -1), pl.u)
        return t > 0 && Math.abs(a - o.offset) < o.width / 2 && q[1] > o.sill && q[1] < o.sill + o.height
      }
      if (inside(0) && inside(room.wallThickness)) return true
    }
    return false
  }

  // Portals become a handful of small sources each.
  const sources = rig.portals.flatMap((q) => {
    const nu = Math.max(2, Math.min(4, Math.round(Math.hypot(...q.eu) / 0.5)))
    const nv = Math.max(2, Math.min(4, Math.round(Math.hypot(...q.ev) / 0.5)))
    return Array.from({ length: nu * nv }, (_, i) => ({
      p: add(add(q.o, q.eu, ((i % nu) + 0.5) / nu), q.ev, (Math.floor(i / nu) + 0.5) / nv),
      n: q.n,
      area: q.area / (nu * nv),
      sky: q.sky,
    }))
  })
  const portalLight = (dir: V3, fromSky: boolean): RGB => (fromSky ? (scale(sky(dir), T.glazing) as RGB) : soft)

  const N = patches.length
  const direct = new Float64Array(N * 3)
  const portalShare = new Float64Array(N)
  patches.forEach((pt, i) => {
    const o = add(pt.p, pt.n, 0.012)
    const put = (c: ArrayLike<number>, k: number) => {
      for (let q = 0; q < 3; q++) direct[i * 3 + q] += c[q] * k
    }
    if (rig.toSun) {
      const cos = dot(pt.n, rig.toSun)
      if (cos > 0) {
        let lit = 0
        for (let a = -1; a <= 1; a++)
          for (let b = -1; b <= 1; b++) {
            const s = add(add(o, pt.u, a * 0.66), pt.v, b * 0.66)
            if (sunThrough(s) && !blocked(s, scale(rig.toSun, 20))) lit++
          }
        put(sunColor, (cos * lit) / 9)
      }
    }
    for (const s of sources) {
      const d = add(s.p, o, -1)
      const r2 = dot(d, d)
      const dir = scale(d, 1 / Math.sqrt(r2))
      const ci = dot(dir, pt.n)
      const cs = -dot(dir, s.n)
      if (ci <= 0 || cs <= 0 || blocked(o, d)) continue
      const f = (ci * cs * s.area) / (r2 + s.area / Math.PI)
      put(portalLight(dir, s.sky), f)
      portalShare[i] += f / Math.PI
    }
    for (const l of rig.lamps) {
      const d = add(l, o, -1)
      const r2 = dot(d, d)
      const ci = dot(d, pt.n) / Math.sqrt(r2)
      if (ci > 0 && !blocked(o, d)) put(lampColor, ci / (4 * Math.PI * (r2 + 0.02)))
    }
  })

  // ── Form factors
  const F = new Float32Array(N * N)
  for (let i = 0; i < N; i++)
    for (let j = i + 1; j < N; j++) {
      const a = patches[i], b = patches[j]
      const d = add(b.p, a.p, -1)
      const ca = dot(d, a.n)
      const cb = -dot(d, b.n)
      if (ca <= 1e-4 || cb <= 1e-4) continue
      const r2 = dot(d, d)
      if (blocked(add(a.p, a.n, 0.012), d)) continue
      const g = (ca * cb) / r2
      F[i * N + j] = (g * b.area) / (Math.PI * r2 + b.area)
      F[j * N + i] = (g * a.area) / (Math.PI * r2 + a.area)
    }
  // A patch cannot see more than its own hemisphere, less whatever the windows take up.
  for (let i = 0; i < N; i++) {
    let sum = 0
    for (let j = 0; j < N; j++) sum += F[i * N + j]
    const most = Math.max(0.05, 1 - portalShare[i])
    if (sum > most) for (let j = 0; j < N; j++) F[i * N + j] *= most / sum
  }

  // ── Pass light around until it settles
  const E = Float64Array.from(direct)
  for (let k = 0; k < 6; k++) {
    for (let j = 0; j < N; j++) for (let q = 0; q < 3; q++) patches[j].m[q] = E[j * 3 + q] * patches[j].rho[q]
    for (let i = 0; i < N; i++) {
      let r = 0, g = 0, b = 0
      for (let j = 0; j < N; j++) {
        const f = F[i * N + j]
        if (!f) continue
        const m = patches[j].m
        r += f * m[0]
        g += f * m[1]
        b += f * m[2]
      }
      E[i * 3] = direct[i * 3] + r
      E[i * 3 + 1] = direct[i * 3 + 1] + g
      E[i * 3 + 2] = direct[i * 3 + 2] + b
    }
  }
  for (let j = 0; j < N; j++) for (let q = 0; q < 3; q++) patches[j].m[q] = E[j * 3 + q] * patches[j].rho[q]

  let sum = 0, area = 0
  patches.forEach((pt, i) => {
    if (!pt.floorOrWall) return
    sum += luma([E[i * 3], E[i * 3 + 1], E[i * 3 + 2]]) * pt.area
    area += pt.area
  })

  // ── Probe grid
  const inset = 0.12
  const min: V3 = [inset, inset, inset]
  const max: V3 = [W - inset, H - inset, L - inset]
  const res: V3 = [cells(W, 0.75, 9), 4, cells(L, 0.75, 9)]
  const [nx, ny, nz] = res
  const slices = nz + 2
  const probes = new Uint16Array(nx * ny * slices * 3 * 4)
  const c = new Float64Array(12)
  const gather = (d: V3, w: number, rgb: ArrayLike<number>) => {
    for (let q = 0; q < 3; q++) {
      const k = (w * rgb[q]) / (4 * Math.PI)
      c[q * 4] += k
      c[q * 4 + 1] += k * d[0]
      c[q * 4 + 2] += k * d[1]
      c[q * 4 + 3] += k * d[2]
    }
  }
  for (let iz = 0; iz < nz; iz++)
    for (let iy = 0; iy < ny; iy++)
      for (let ix = 0; ix < nx; ix++) {
        const p: V3 = [
          min[0] + ((max[0] - min[0]) * ix) / (nx - 1),
          min[1] + ((max[1] - min[1]) * iy) / (ny - 1),
          min[2] + ((max[2] - min[2]) * iz) / (nz - 1),
        ]
        c.fill(0)
        const see = (q: V3, n: V3, a: number, light: (dir: V3) => ArrayLike<number>, k: number) => {
          const d = add(q, p, -1)
          const r2 = dot(d, d)
          const dir = scale(d, 1 / Math.sqrt(r2 || 1))
          const cs = -dot(dir, n)
          if (cs <= 0 || blocked(p, d)) return
          gather(dir, ((a * cs) / (r2 + a / Math.PI)) * k, light(dir))
        }
        for (const pt of patches) see(add(pt.p, pt.n, 0.012), pt.n, pt.area, () => pt.m, 1 / Math.PI)
        for (const s of sources) see(s.p, s.n, s.area, (dir) => portalLight(dir, s.sky), 1)
        for (const l of rig.lamps) {
          const d = add(l, p, -1)
          const r2 = dot(d, d)
          if (!blocked(p, d)) gather(scale(d, 1 / Math.sqrt(r2 || 1)), 1 / (4 * Math.PI * (r2 + 0.09)), lampColor)
        }
        for (let q = 0; q < 3; q++)
          for (let ch = 0; ch < 4; ch++) {
            const v = DataUtils.toHalfFloat(c[q * 4 + ch])
            const at = (slice: number) => ((q * slices + slice) * ny + iy) * nx * 4 + ix * 4 + ch
            probes[at(iz + 1)] = v
            if (iz === 0) probes[at(0)] = v
            if (iz === nz - 1) probes[at(nz + 1)] = v
          }
      }

  return { emitters: patches, mean: sum / Math.max(area, 1e-6), probes, res, min, max }
}
