import { BufferAttribute, BufferGeometry, Euler, Matrix3, Matrix4, Quaternion, Vector3 } from 'three'
import type { MaterialKind } from '@/lib/types'

/* ----------------------------------------------------------------------------
   Geometry kit. Furniture is assembled from bevelled boxes, puffed cushions,
   turned parts and draped sheets, then merged into one mesh per finish.

   Units are metres and every UV is in metres too, so a texture keeps its real
   scale no matter how a piece is resized. Textures run their grain along V.

   Each part also writes a coarse copy into a caster mesh, which the light baker
   uses for shadows. It never needs the bevels.
---------------------------------------------------------------------------- */

export type V3 = [number, number, number]
export type Axis = 'x' | 'y' | 'z'

/** Finishes beyond the ones a user can pick for an item. */
export type SurfaceKind = MaterialKind | 'linen' | 'sheer' | 'leaf' | 'shade' | 'paint' | 'mirror' | 'glow'

export interface Finish {
  kind: SurfaceKind
  color?: string
}

export interface BuiltMesh {
  finish: Finish
  geometry: BufferGeometry
}

interface Buf {
  pos: number[]
  nor: number[]
  uv: number[]
  col: number[]
  idx: number[]
}
const newBuf = (): Buf => ({ pos: [], nor: [], uv: [], col: [], idx: [] })

/** Deterministic random numbers, so a design looks the same every time it opens. */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const hash3 = (x: number, y: number, z: number) => {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453
  return n - Math.floor(n)
}

/** Smooth value noise in [-1, 1]. */
export function noise3(x: number, y: number, z: number) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z)
  const s = (t: number) => t * t * (3 - 2 * t)
  const fx = s(x - ix), fy = s(y - iy), fz = s(z - iz)
  const mix = (a: number, b: number, t: number) => a + (b - a) * t
  const corner = (dx: number, dy: number, dz: number) => hash3(ix + dx, iy + dy, iz + dz)
  return (
    mix(
      mix(mix(corner(0, 0, 0), corner(1, 0, 0), fx), mix(corner(0, 1, 0), corner(1, 1, 0), fx), fy),
      mix(mix(corner(0, 0, 1), corner(1, 0, 1), fx), mix(corner(0, 1, 1), corner(1, 1, 1), fx), fy),
      fz,
    ) * 2 - 1
  )
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const unit = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}

/** Evenly spaced values from a to b, n segments. */
export const span = (a: number, b: number, n: number) =>
  Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n)

const FACES: { a: number; b: number; c: number }[] = [
  { a: 0, b: 1, c: 2 },
  { a: 1, b: 2, c: 0 },
  { a: 2, b: 0, c: 1 },
]
const AXIS: Record<Axis, number> = { x: 0, y: 1, z: 2 }

interface BoxOpts {
  /** Edge radius (m). */
  r?: number
  /** Axis the wood grain or weave runs along. Defaults to the longest side. */
  grain?: Axis
  cast?: boolean
}

interface SoftOpts extends BoxOpts {
  /** How far each pair of faces swells outwards (m). */
  puff?: V3
  /** Wrinkle height (m). */
  wrinkle?: number
  /** Leave the underside flat. */
  flatBase?: boolean
  /** Longest gap between vertices (m). */
  detail?: number
  /** Sew a cord around the top edge. */
  piping?: Finish
}

interface GridOpts {
  normal?: (u: number, v: number) => V3
  uv?: (u: number, v: number, p: V3) => [number, number]
  color?: V3 | ((u: number, v: number) => V3)
  flip?: boolean
  /** False for no shadow, or a coarser set of u and v values to use for it. */
  cast?: boolean | [number[], number[]]
}

export class Kit {
  private bufs = new Map<string, { finish: Finish; buf: Buf }>()
  private casters = newBuf()
  private strokes: number[] = []
  private m = new Matrix4()
  private n = new Matrix3()
  readonly rand: () => number

  constructor(seed = 1) {
    this.rand = rng(seed)
  }

  /** Run `fn` in a moved and rotated frame. */
  at(p: V3, rot: V3, fn: () => void) {
    const prev = this.m.clone()
    this.m.multiply(
      new Matrix4().compose(
        new Vector3(...p),
        new Quaternion().setFromEuler(new Euler(...rot)),
        new Vector3(1, 1, 1),
      ),
    )
    this.n.getNormalMatrix(this.m)
    fn()
    this.m.copy(prev)
    this.n.getNormalMatrix(this.m)
  }

  private buf(f: Finish): Buf {
    const key = `${f.kind}|${f.color ?? ''}`
    let e = this.bufs.get(key)
    if (!e) this.bufs.set(key, (e = { finish: f, buf: newBuf() }))
    return e.buf
  }

  private tmp = new Vector3()

  private vertex(b: Buf, p: V3, n: V3, uv: [number, number], col?: V3) {
    this.tmp.set(...p).applyMatrix4(this.m)
    b.pos.push(this.tmp.x, this.tmp.y, this.tmp.z)
    this.tmp.set(...n).applyMatrix3(this.n).normalize()
    b.nor.push(this.tmp.x, this.tmp.y, this.tmp.z)
    b.uv.push(uv[0], uv[1])
    if (col) b.col.push(...col)
  }

  /** A line for the line drawing, for parts the light caster is too coarse to show. */
  stroke(path: V3[]) {
    const p = path.map((q) => this.tmp.set(...q).applyMatrix4(this.m).toArray())
    for (let i = 1; i < p.length; i++) this.strokes.push(...p[i - 1], ...p[i])
  }

  private castGrid(us: readonly number[], vs: readonly number[], point: (u: number, v: number) => V3) {
    const c = this.casters
    const base = c.pos.length / 3
    for (const v of vs)
      for (const u of us) {
        this.tmp.set(...point(u, v)).applyMatrix4(this.m)
        c.pos.push(this.tmp.x, this.tmp.y, this.tmp.z)
      }
    quads(c.idx, base, us.length, vs.length, false)
  }

  /** A parametric surface sampled at the given u and v values. */
  grid(f: Finish, us: number[], vs: number[], point: (u: number, v: number) => V3, o: GridOpts = {}) {
    const b = this.buf(f)
    const base = b.pos.length / 3
    const eu = (us[us.length - 1] - us[0]) * 1e-3
    const ev = (vs[vs.length - 1] - vs[0]) * 1e-3
    const sign = o.flip ? -1 : 1
    for (const v of vs)
      for (const u of us) {
        const p = point(u, v)
        let n: V3
        if (o.normal) n = o.normal(u, v)
        else {
          const du = sub(point(u + eu, v), point(u - eu, v))
          const dv = sub(point(u, v + ev), point(u, v - ev))
          n = unit(cross(du, dv))
          n = [n[0] * sign, n[1] * sign, n[2] * sign]
        }
        const col = typeof o.color === 'function' ? o.color(u, v) : o.color
        this.vertex(b, p, n, o.uv ? o.uv(u, v, p) : [u, v], col)
      }
    quads(b.idx, base, us.length, vs.length, !!o.flip)
    if (o.cast !== false) this.castGrid(...(Array.isArray(o.cast) ? o.cast : ([thin(us), thin(vs)] as const)), point)
  }

  private boxFaces(
    f: Finish,
    half: V3,
    r: number,
    lines: (axis: number) => number[],
    warp: ((p: V3) => V3) | null,
    grain: number,
    color?: V3,
  ) {
    const b = this.buf(f)
    const inner: V3 = [half[0] - r, half[1] - r, half[2] - r]
    const off: [number, number] = [this.rand() * 9, this.rand() * 9]

    const round = (p: V3): { pos: V3; n: V3 } => {
      const q = p.map((v, i) => Math.min(inner[i], Math.max(-inner[i], v))) as V3
      const n = unit(sub(p, q))
      return { pos: [q[0] + n[0] * r, q[1] + n[1] * r, q[2] + n[2] * r], n }
    }

    for (const { a, b: B, c: C } of FACES)
      for (const s of [1, -1]) {
        const us = lines(B)
        const vs = lines(C)
        const base = b.pos.length / 3
        const at = (u: number, v: number): V3 => {
          const p: V3 = [0, 0, 0]
          p[a] = half[a] * s
          p[B] = u
          p[C] = v
          return p
        }
        for (const v of vs)
          for (const u of us) {
            const rp = round(at(u, v))
            let pos = rp.pos
            let n = rp.n
            if (warp) {
              pos = warp(rp.pos)
              const e = 1e-3
              const cu = Math.min(half[B] - e, Math.max(e - half[B], u))
              const cv = Math.min(half[C] - e, Math.max(e - half[C], v))
              const du = sub(warp(round(at(cu + e, cv)).pos), warp(round(at(cu - e, cv)).pos))
              const dv = sub(warp(round(at(cu, cv + e)).pos), warp(round(at(cu, cv - e)).pos))
              const wn = unit(cross(du, dv))
              // Keep the analytic normal on the rim, where neighbouring faces must agree.
              const rim = Math.min(1, Math.min(half[B] - Math.abs(u), half[C] - Math.abs(v)) / Math.max(r, 1e-4))
              n = unit([
                n[0] * (1 - rim) + wn[0] * s * rim,
                n[1] * (1 - rim) + wn[1] * s * rim,
                n[2] * (1 - rim) + wn[2] * s * rim,
              ])
            }
            const uv: [number, number] = grain === B ? [v + off[0], u + off[1]] : [u + off[0], v + off[1]]
            this.vertex(b, pos, n, uv, color)
          }
        quads(b.idx, base, us.length, vs.length, s < 0)
      }
  }

  private castBox([x, y, z]: V3) {
    const c = this.casters
    const base = c.pos.length / 3
    for (let i = 0; i < 8; i++) {
      this.tmp.set(i & 1 ? x : -x, i & 2 ? y : -y, i & 4 ? z : -z).applyMatrix4(this.m)
      c.pos.push(this.tmp.x, this.tmp.y, this.tmp.z)
    }
    for (const q of [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]])
      c.idx.push(base + q[0], base + q[1], base + q[2], base + q[0], base + q[2], base + q[3])
  }

  /** Bevelled box, centred on `p`. */
  box(f: Finish, size: V3, p: V3, o: BoxOpts & { color?: V3 } = {}) {
    const half = size.map((v) => Math.max(v, 1e-3) / 2) as V3
    const r = Math.min(o.r ?? 0.004, Math.min(...half) * 0.95)
    const grain = o.grain ? AXIS[o.grain] : size.indexOf(Math.max(...size))
    const t = r > 0.012 ? [0, 0.414, 1] : [0, 1]
    const lines = (i: number) => {
      const h = half[i]
      const edge = t.map((k) => -h + r * k)
      return [...edge, ...edge.map((v) => -v).reverse()]
    }
    this.at(p, [0, 0, 0], () => {
      this.boxFaces(f, half, r, lines, null, grain, o.color)
      if (o.cast !== false) this.castBox(half)
    })
  }

  /** Upholstered box: swells between its edges and creases a little. */
  soft(f: Finish, size: V3, p: V3, o: SoftOpts = {}) {
    const half = size.map((v) => Math.max(v, 4e-3) / 2) as V3
    const r = Math.min(o.r ?? 0.03, Math.min(...half) * 0.95)
    const puff = o.puff ?? [0.008, 0.015, 0.008]
    const wr = o.wrinkle ?? 0
    const seed = this.rand() * 50
    const detail = o.detail ?? 0.09
    const grain = o.grain ? AXIS[o.grain] : size.indexOf(Math.max(...size))

    const lines = (i: number) => {
      const h = half[i]
      const n = Math.max(2, Math.min(16, Math.ceil((2 * (h - r)) / detail)))
      return [-h, -h + r * 0.414, ...span(-h + r, h - r, n), h - r * 0.414, h]
    }
    const crown = (t: number) => 1 - t * t
    const warp = (q: V3): V3 => {
      const x = q[0] / half[0], y = q[1] / half[1], z = q[2] / half[2]
      const cx = crown(x), cy = crown(y), cz = crown(z)
      const w = wr ? noise3(q[0] * 9 + seed, q[1] * 9, q[2] * 9 - seed) * wr * (0.35 + 0.65 * cx * cz) : 0
      const up = o.flatBase && y < 0 ? 0 : puff[1]
      return [q[0] + puff[0] * x * cy * cz, q[1] + up * y * cx * cz + w * Math.max(0, y), q[2] + puff[2] * z * cx * cy]
    }
    this.at(p, [0, 0, 0], () => {
      this.boxFaces(f, half, r, lines, warp, grain)
      if (o.cast !== false) this.castBox(half)
      if (o.piping) {
        const k = 1 / Math.SQRT2
        const edge = (x: number, z: number, nx: number, nz: number): V3 => {
          const l = Math.hypot(nx, nz) || 1
          const n: V3 = [(nx / l) * k, k, (nz / l) * k]
          return warp([x + n[0] * r, half[1] - r + n[1] * r, z + n[2] * r])
        }
        const hx = half[0] - r, hz = half[2] - r
        const nx = Math.max(3, Math.ceil(hx / 0.05)), nz = Math.max(3, Math.ceil(hz / 0.05))
        const path: V3[] = [
          ...span(-hx, hx, nx).map((x) => edge(x, -hz, 0, -1)),
          ...span(-hz, hz, nz).map((z) => edge(hx, z, 1, 0)),
          ...span(hx, -hx, nx).map((x) => edge(x, hz, 0, 1)),
          ...span(hz, -hz, nz).map((z) => edge(-hx, z, -1, 0)),
        ]
        this.tube(o.piping, path, 0.0045, { closed: true })
      }
    })
  }

  /** Turned part: a [radius, height] profile spun around Y. */
  lathe(f: Finish, profile: [number, number][], p: V3 = [0, 0, 0], o: { seg?: number; cast?: boolean; color?: V3 } = {}) {
    const seg = o.seg ?? 28
    const b = this.buf(f)
    const dir = (i: number): [number, number] => {
      const [r0, y0] = profile[i]
      const [r1, y1] = profile[i + 1]
      const l = Math.hypot(r1 - r0, y1 - y0) || 1
      return [(y1 - y0) / l, -(r1 - r0) / l]
    }
    const blend = (i: number, j: number): [number, number] => {
      const a = dir(i)
      if (j < 0 || j > profile.length - 2) return a
      const c = dir(j)
      if (a[0] * c[0] + a[1] * c[1] < 0.8) return a // keep hard edges hard
      const l = Math.hypot(a[0] + c[0], a[1] + c[1]) || 1
      return [(a[0] + c[0]) / l, (a[1] + c[1]) / l]
    }
    this.at(p, [0, 0, 0], () => {
      let run = 0
      for (let i = 0; i < profile.length - 1; i++) {
        const ends = [
          { q: profile[i], n: blend(i, i - 1), v: run },
          { q: profile[i + 1], n: blend(i, i + 1), v: 0 },
        ]
        run += Math.hypot(profile[i + 1][0] - profile[i][0], profile[i + 1][1] - profile[i][1])
        ends[1].v = run
        const base = b.pos.length / 3
        const rm = Math.max(profile[i][0], profile[i + 1][0])
        for (const e of ends)
          for (let s = 0; s <= seg; s++) {
            const t = (s / seg) * Math.PI * 2
            const c = Math.cos(t), sn = Math.sin(t)
            this.vertex(b, [e.q[0] * c, e.q[1], e.q[0] * sn], [e.n[0] * c, e.n[1], e.n[0] * sn], [t * rm, e.v], o.color)
          }
        quads(b.idx, base, seg + 1, 2, true)
      }
      if (o.cast !== false)
        this.castGrid(span(0, Math.PI * 2, 8), profile.map((_, i) => i), (t, i) => {
          const q = profile[Math.round(i)]
          return [q[0] * Math.cos(t), q[1], q[0] * Math.sin(t)]
        })
    })
  }

  /** Round bar from a to b, optionally tapered. */
  bar(f: Finish, a: V3, b: V3, r0: number, r1 = r0, cast = true) {
    const from = new Vector3(...a)
    const d = new Vector3(...b).sub(from)
    const len = d.length()
    const e = new Euler().setFromQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), d.divideScalar(len || 1)))
    const c = Math.min(r0, r1, len / 2) * 0.25
    this.at(a, [e.x, e.y, e.z], () => {
      this.lathe(f, [[0, 0], [r0 - c, 0], [r0, c], [r1, len - c], [r1 - c, len], [0, len]], [0, 0, 0], { seg: 12, cast: false })
      if (cast) this.castGrid(span(0, Math.PI * 2, 5), [0, len], (t, y) => [Math.cos(t) * (y ? r1 : r0), y, Math.sin(t) * (y ? r1 : r0)])
    })
  }

  /** Cord or rod following a path. Too thin to matter to the light, unless told otherwise. */
  tube(f: Finish, path: V3[], r: number, o: { closed?: boolean; seg?: number; cast?: boolean } = {}) {
    const seg = o.seg ?? 5
    const n = path.length
    const b = this.buf(f)
    const base = b.pos.length / 3
    let side: V3 = [0, 0, 0]
    let run = 0
    const rings = o.closed ? n + 1 : n
    const frames: [V3, V3][] = []
    for (let i = 0; i < rings; i++) {
      const p = path[i % n]
      const prev = o.closed ? path[(i - 1 + n) % n] : path[Math.max(0, i - 1)]
      const next = o.closed ? path[(i + 1) % n] : path[Math.min(n - 1, i + 1)]
      const t = unit(sub(next, prev))
      if (i === 0) side = unit(cross(t, Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]))
      const up = unit(cross(side, t))
      side = unit(cross(t, up))
      frames.push([side, up])
      if (i) run += Math.hypot(...sub(p, path[(i - 1) % n]))
      for (let s = 0; s <= seg; s++) {
        const a = (s / seg) * Math.PI * 2
        const c = Math.cos(a), sn = Math.sin(a)
        const nn: V3 = [side[0] * c + up[0] * sn, side[1] * c + up[1] * sn, side[2] * c + up[2] * sn]
        this.vertex(b, [p[0] + nn[0] * r, p[1] + nn[1] * r, p[2] + nn[2] * r], nn, [a * r, run])
      }
    }
    quads(b.idx, base, seg + 1, rings, true)
    if (o.cast)
      this.castGrid(span(0, Math.PI * 2, 4), frames.map((_, i) => i), (a, i) => {
        const [s, u] = frames[i], p = path[i % n], c = Math.cos(a) * r, d = Math.sin(a) * r
        return [p[0] + s[0] * c + u[0] * d, p[1] + s[1] * c + u[1] * d, p[2] + s[2] * c + u[2] * d]
      })
  }

  /** Stuffed cushion with pinched corners, lying flat and centred on `p`. */
  pillow(f: Finish, [w, t, d]: V3, p: V3, rot: V3 = [0, 0, 0]) {
    const seed = this.rand() * 40
    const ts = [-1, -0.94, -0.8, -0.55, -0.25, 0, 0.25, 0.55, 0.8, 0.94, 1]
    const pinch = 0.07
    const shape = (side: number) => (u: number, v: number): V3 => {
      const cu = Math.min(1, Math.abs(u)), cv = Math.min(1, Math.abs(v))
      const h = (t / 2) * Math.sqrt(Math.max(0, 1 - cu ** 3.2)) * Math.sqrt(Math.max(0, 1 - cv ** 3.2))
      const crease = noise3(u * 2.6 + seed, v * 2.6, side) * t * 0.05 * (1 - cu * cu) * (1 - cv * cv)
      return [u * (w / 2) * (1 - pinch * (1 - v * v)), side * h + crease, v * (d / 2) * (1 - pinch * (1 - u * u))]
    }
    const off = this.rand() * 5
    this.at(p, rot, () => {
      for (const s of [1, -1])
        this.grid(f, ts, ts, shape(s), {
          flip: s > 0,
          uv: (u, v) => [(u * w) / 2 + off, (v * d) / 2 + off],
          cast: s > 0,
        })
    })
  }

  build(): { meshes: BuiltMesh[]; caster: BufferGeometry; strokes: number[] } {
    const meshes = [...this.bufs.values()].map(({ finish, buf }) => ({ finish, geometry: toGeometry(buf) }))
    return { meshes, caster: toGeometry(this.casters), strokes: this.strokes }
  }
}

/** Two triangles per cell for an nu by nv vertex grid. */
function quads(idx: number[], base: number, nu: number, nv: number, flip: boolean) {
  for (let j = 0; j < nv - 1; j++)
    for (let i = 0; i < nu - 1; i++) {
      const a = base + j * nu + i
      const b = a + 1
      const c = a + nu
      const d = c + 1
      if (flip) idx.push(a, c, b, b, c, d)
      else idx.push(a, b, c, b, d, c)
    }
}

/** About every third sample, always keeping both ends. */
function thin(a: number[]) {
  if (a.length <= 4) return a
  const step = Math.max(2, Math.round(a.length / 5))
  return a.filter((_, i) => i === a.length - 1 || (i % step === 0 && a.length - 1 - i >= step / 2))
}

function toGeometry(b: Buf): BufferGeometry {
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(b.pos), 3))
  if (b.nor.length) g.setAttribute('normal', new BufferAttribute(new Float32Array(b.nor), 3))
  if (b.uv.length) g.setAttribute('uv', new BufferAttribute(new Float32Array(b.uv), 2))
  if (b.col.length) g.setAttribute('color', new BufferAttribute(new Float32Array(b.col), 3))
  g.setIndex(b.pos.length / 3 > 65535 ? new BufferAttribute(new Uint32Array(b.idx), 1) : new BufferAttribute(new Uint16Array(b.idx), 1))
  g.computeBoundingBox()
  g.computeBoundingSphere()
  return g
}
