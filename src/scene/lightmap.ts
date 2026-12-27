import {
  AddEquation,
  Camera,
  Color,
  CustomBlending,
  DoubleSide,
  GLSL3,
  HalfFloatType,
  InstancedBufferGeometry,
  LinearFilter,
  Mesh,
  MinEquation,
  NearestFilter,
  OneFactor,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type BufferGeometry,
  type WebGLRenderer,
} from 'three'
import { kelvin, theme, type RGB } from '@/theme'
import type { V3 } from './kit'
import { add, luma, r3, SKY_GLSL, type Plane, type Rig } from './light'
import type { Emitter } from './radiosity'
import { ATLAS, TILES } from './shell'
import { blit, linked, warm } from './textures'
import { FULLSCREEN_VERTEX } from './surfaces.glsl'

/* ----------------------------------------------------------------------------
   Progressive light map for the walls, floor and ceiling.

   Each pass picks four light points (sun, window, bounce, lamp or bounce) and flattens
   all furniture onto every room surface as seen from each of them, one colour
   channel per light. A second draw adds that light wherever nothing was in the
   way. After a hundred or so passes the hard edges average into soft area
   shadows. Two maps take turns, so a restart never shows a half-lit room.
---------------------------------------------------------------------------- */

const PASSES = 112
/** Passes needed before a fresh map is good enough to put on screen. */
const PREVIEW = 6

const SUN = 0
const SKY = 1
const SOFTBOX = 2
const BOUNCE = 3
const LAMP = 4

const MASK_VERTEX = /* glsl */ `
uniform vec4 uPos[4];
uniform vec3 uO[6], uU[6], uV[6], uN[6];
uniform vec2 uSize[6];
uniform vec4 uTile[6];
uniform bool uSunOnly;
flat out int vLight;
flat out vec4 vTile;
void main() {
  int light = uSunOnly ? 0 : gl_InstanceID & 3;
  int pl = uSunOnly ? gl_InstanceID : gl_InstanceID >> 2;
  vLight = light;
  vTile = uTile[pl];
  vec3 rel = position - uO[pl];
  float height = dot(rel, uN[pl]);
  vec2 at;
  float w;
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  if (uPos[light].w < 0.5) {
    float slope = dot(uPos[light].xyz, uN[pl]);
    if (slope <= 0.0 || uPos[light].xyz == vec3(0.0)) return;
    vec3 hit = rel - uPos[light].xyz * height / slope;
    at = vec2(dot(hit, uU[pl]), dot(hit, uV[pl]));
    w = 1.0;
  } else {
    vec3 lp = uPos[light].xyz - uO[pl];
    float h = dot(lp, uN[pl]);
    if (h <= 0.004) return;
    // Projective, so triangles behind the light are clipped by the GPU for free.
    w = h - height;
    vec2 a = vec2(dot(lp, uU[pl]), dot(lp, uV[pl]));
    vec2 b = vec2(dot(rel, uU[pl]), dot(rel, uV[pl]));
    at = a * w + (b - a) * h;
  }
  vec2 ndc = 2.0 * at / uSize[pl] - w;
  vec2 centre = (uTile[pl].xy + uTile[pl].zw * 0.5) / ${ATLAS / 2}.0 - 1.0;
  vec2 extent = uTile[pl].zw / ${ATLAS}.0;
  // z clips anything lying on or behind the receiving surface.
  gl_Position = vec4(centre * w + extent * ndc, w - (height - 0.004) * 0.02, w);
}`

const MASK_FRAGMENT = /* glsl */ `
precision highp float;
uniform float uThrough;
flat in int vLight;
flat in vec4 vTile;
layout(location = 0) out vec4 o;
void main() {
  vec2 p = gl_FragCoord.xy - vTile.xy;
  if (p.x < 0.0 || p.y < 0.0 || p.x >= vTile.z || p.y >= vTile.w) discard;
  o = mix(vec4(1.0), vec4(uThrough), equal(ivec4(vLight), ivec4(0, 1, 2, 3)));
}`

const GATHER_FRAGMENT = /* glsl */ `
precision highp float;
uniform sampler2D uMask;
uniform vec4 uPos[4], uNor[4];
uniform vec3 uCol[4];
uniform vec3 uO[6], uU[6], uV[6], uN[6];
uniform vec2 uSize[6];
uniform vec4 uTile[6];
layout(location = 0) out vec4 o;
${SKY_GLSL}
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  int pl = px.x < ${ATLAS / 2} ? px.y / ${ATLAS / 2} : 2 + px.y / ${ATLAS / 4};
  vec2 f = (vec2(px) - uTile[pl].xy) / (uTile[pl].zw - 1.0) * uSize[pl];
  vec3 x = uO[pl] + uU[pl] * f.x + uV[pl] * f.y;
  vec3 n = uN[pl];
  vec4 mask = texelFetch(uMask, px, 0);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    int type = int(uPos[i].w + 0.5);
    if (type == ${SUN}) { sum += mask[i] * uCol[i] * max(0.0, dot(n, uPos[i].xyz)); continue; }
    vec3 d = uPos[i].xyz - x;
    float r2 = dot(d, d);
    vec3 dir = d / sqrt(max(r2, 1e-6));
    float ci = max(0.0, dot(n, dir));
    if (type == ${LAMP}) {
      // A drum shade: open above and below, dimmed through the linen between.
      float open = smoothstep(0.62, 0.74, abs(dir.y));
      sum += mask[i] * uCol[i] * ci * mix(0.55, 1.75, open) / (r2 + 0.02);
      continue;
    }
    float cs = max(0.0, -dot(uNor[i].xyz, dir));
    vec3 c = uCol[i];
    if (type == ${SKY}) c *= sky(dir);
    sum += mask[i] * c * ci * cs / (r2 + uNor[i].w);
  }
  o = vec4(sum, 1.0);
}`

interface Sample {
  pos: Vector4
  nor: Vector4
  col: Vector3
}

export interface BakeInput {
  planes: Plane[]
  rig: Rig
  emitters: Emitter[]
  furniture: BufferGeometry | null
  sunCaster: BufferGeometry
  softCaster: BufferGeometry | null
}

const camera = new Camera()
const v3 = (a: V3, w: number) => new Vector4(a[0], a[1], a[2], w)

export class LightMapBaker {
  private maps: [WebGLRenderTarget, WebGLRenderTarget]
  private mask: WebGLRenderTarget
  private work = 0
  private count = 0
  private total = 0
  private shown = 0
  private slots: Sample[][] = []
  private scene = new Scene()
  private solid: ShaderMaterial
  private sunOnly: ShaderMaterial
  private soft: ShaderMaterial
  private gather: ShaderMaterial
  private shared = {
    uPos: { value: [0, 1, 2, 3].map(() => new Vector4()) },
    uNor: { value: [0, 1, 2, 3].map(() => new Vector4()) },
    uCol: { value: [0, 1, 2, 3].map(() => new Vector3()) },
    uO: { value: TILES.map(() => new Vector3()) },
    uU: { value: TILES.map(() => new Vector3()) },
    uV: { value: TILES.map(() => new Vector3()) },
    uN: { value: TILES.map(() => new Vector3()) },
    uSize: { value: TILES.map(() => new Vector2()) },
    uTile: { value: TILES.map((t) => new Vector4(...t)) },
  }
  private meshes: Mesh<InstancedBufferGeometry, ShaderMaterial>[]
  private gl: WebGLRenderer

  constructor(gl: WebGLRenderer) {
    this.gl = gl
    const map = () => {
      const t = new WebGLRenderTarget(ATLAS, ATLAS, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false })
      t.texture.channel = 1 // read through the second UV set
      return t
    }
    this.maps = [map(), map()]
    this.mask = new WebGLRenderTarget(ATLAS, ATLAS, { minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false })

    const mask = (sunOnly: boolean, through: number) =>
      new ShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: MASK_VERTEX,
        fragmentShader: MASK_FRAGMENT,
        uniforms: { ...this.shared, uSunOnly: { value: sunOnly }, uThrough: { value: through } },
        side: DoubleSide,
        depthTest: false,
        depthWrite: false,
        blending: CustomBlending,
        blendEquation: MinEquation,
        blendSrc: OneFactor,
        blendDst: OneFactor,
      })
    this.solid = mask(false, 0)
    this.sunOnly = mask(true, 0)
    this.soft = mask(false, 0.5)
    this.meshes = [this.solid, this.sunOnly, this.soft].map((m) => {
      const mesh = new Mesh(new InstancedBufferGeometry(), m)
      mesh.frustumCulled = false
      mesh.visible = false
      this.scene.add(mesh)
      return mesh
    })
    this.gather = new ShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: GATHER_FRAGMENT,
      uniforms: { ...this.shared, uMask: { value: this.mask.texture } },
      depthTest: false,
      depthWrite: false,
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneFactor,
    })
    warm(gl, this.gather, this.maps[0])
    gl.setRenderTarget(this.mask)
    gl.compile(this.scene, camera)
    gl.setRenderTarget(null)
  }

  get linked() {
    return [this.solid, this.sunOnly, this.soft, this.gather].every((m) => linked(this.gl, m))
  }
  get done() {
    return this.count >= PASSES
  }
  /** False while a restarted map is still too rough to show. */
  get showing() {
    return this.shown === this.work
  }
  get progress() {
    return this.count / PASSES
  }
  /** The map to display, and what to multiply it by. */
  get texture() {
    return this.maps[this.shown].texture
  }
  get intensity() {
    return 1 / Math.max(1, this.showing ? this.count : this.total)
  }

  /** Start over with a new layout. The old map stays up until the new one is ready. */
  restart(input: BakeInput) {
    if (this.showing) this.total = this.count
    this.work = 1 - this.shown
    this.count = 0

    input.planes.forEach((p, i) => {
      this.shared.uO.value[i].set(...p.o)
      this.shared.uU.value[i].set(...p.u)
      this.shared.uV.value[i].set(...p.v)
      this.shared.uN.value[i].set(...p.n)
      this.shared.uSize.value[i].set(p.lu, p.lv)
    })
    const adopt = (mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>, g: BufferGeometry | null, instances: number) => {
      mesh.visible = !!g && instances > 0
      if (!g) return
      // Attributes belong to the caller; only the VAO is ours to drop.
      mesh.geometry.dispose()
      mesh.geometry = new InstancedBufferGeometry()
      mesh.geometry.setAttribute('position', g.getAttribute('position'))
      mesh.geometry.setIndex(g.getIndex())
      mesh.geometry.instanceCount = instances
    }
    adopt(this.meshes[0], input.furniture, 24)
    adopt(this.meshes[1], input.sunCaster, input.rig.toSun ? 6 : 0)
    adopt(this.meshes[2], input.softCaster, 24)
    this.slots = plan(input)

    const gl = this.gl
    const prev = gl.getRenderTarget()
    const color = gl.getClearColor(new Color())
    const alpha = gl.getClearAlpha()
    gl.setRenderTarget(this.maps[this.work])
    gl.setClearColor(0, 0)
    gl.clear(true, false, false)
    gl.setClearColor(color, alpha)
    gl.setRenderTarget(prev)
  }

  step(passes: number) {
    const gl = this.gl
    const prev = gl.getRenderTarget()
    const color = gl.getClearColor(new Color())
    const alpha = gl.getClearAlpha()
    const auto = gl.autoClear
    gl.autoClear = false
    gl.setClearColor(0xffffff, 1)
    for (let i = 0; i < passes && this.count < PASSES; i++, this.count++) {
      this.slots.forEach((slot, s) => {
        const q = slot[this.count]
        this.shared.uPos.value[s].copy(q.pos)
        this.shared.uNor.value[s].copy(q.nor)
        this.shared.uCol.value[s].copy(q.col)
      })
      gl.setRenderTarget(this.mask)
      gl.clear(true, false, false)
      gl.render(this.scene, camera)
      blit(gl, this.gather, this.maps[this.work])
    }
    gl.autoClear = auto
    gl.setClearColor(color, alpha)
    gl.setRenderTarget(prev)
    if (this.count >= PREVIEW) this.shown = this.work
  }

  dispose() {
    for (const t of [...this.maps, this.mask]) t.dispose()
    for (const m of [this.solid, this.sunOnly, this.soft, this.gather]) m.dispose()
    for (const m of this.meshes) m.geometry.dispose()
  }
}

/** Choose every light point up front, spread so that any prefix already covers the room evenly. */
function plan({ rig, emitters }: BakeInput): Sample[][] {
  const T = theme.light
  const off = (): Sample => ({ pos: new Vector4(0, 0, 0, SUN), nor: new Vector4(), col: new Vector3() })
  const make = (pos: V3, type: number, n: V3, soften: number, col: ArrayLike<number>, k: number): Sample => ({
    pos: v3(pos, type),
    nor: v3(n, soften),
    col: new Vector3(col[0] * k, col[1] * k, col[2] * k),
  })

  const sunColor = kelvin(T.sun.kelvin)
  const spread = Math.tan((T.sun.angularRadius * Math.PI) / 180)
  const sun = (i: number): Sample => {
    if (!rig.toSun) return off()
    const [a, b] = r3(i)
    const r = Math.sqrt(a) * spread
    const t = b * Math.PI * 2
    const s = rig.toSun
    const side: V3 = [s[2], 0, -s[0]]
    const l = Math.hypot(...side) || 1
    const right: V3 = [side[0] / l, 0, side[2] / l]
    const up: V3 = [s[1] * right[2], s[2] * right[0] - s[0] * right[2], -s[1] * right[0]]
    const d = add(add(s, right, r * Math.cos(t)), up, r * Math.sin(t))
    const n = Math.hypot(...d)
    return make([d[0] / n, d[1] / n, d[2] / n], SUN, [0, 0, 0], 0, sunColor, T.sun.irradiance * T.glazing)
  }

  const area = rig.portals.reduce((s, p) => s + p.area, 0)
  const soft = kelvin(T.softbox.kelvin)
  const portal = (i: number): Sample => {
    const [a, b, c] = r3(i)
    let t = a * area
    let p = rig.portals[0]
    for (const q of rig.portals) {
      p = q
      if (t < q.area) break
      t -= q.area
    }
    const at = add(add(p.o, p.eu, b), p.ev, c)
    const softening = area / 24 / Math.PI
    return p.sky
      ? make(at, SKY, p.n, softening, [1, 1, 1], area * T.glazing)
      : make(at, SOFTBOX, p.n, softening, soft, area * T.softbox.radiance)
  }

  // A lamp is nearly a point, so every other pass is plenty. Bounce light comes from everywhere and takes the rest.
  const lit = rig.lamps.length > 0
  const share = lit ? 2 / 3 : 1 / 2

  // Bounce points land on patches in proportion to the light they give off.
  const power = emitters.map((e) => luma(e.m) * e.area)
  const all = power.reduce((s, v) => s + v, 0)
  const bounce = (i: number): Sample => {
    if (all <= 0) return off()
    const [a, b, c] = r3(i + 0.37)
    let t = a * all
    let j = 0
    while (j < power.length - 1 && t >= power[j]) t -= power[j++]
    const e = emitters[j]
    const at = add(add(add(e.p, e.u, b * 2 - 1), e.v, c * 2 - 1), e.n, 0.02)
    const k = (share * all) / Math.max(1e-6, luma(e.m)) / Math.PI
    // Each point stands in for this much surface. Spreading it that wide avoids hot spots on nearby walls.
    return make(at, BOUNCE, e.n, Math.max(0.08, (3 * k) / PASSES), e.m as RGB, k)
  }

  const lampColor = kelvin(T.lamp.kelvin)
  const lamp = (i: number): Sample => {
    const [a, b, c] = r3(i)
    const l = rig.lamps[i % rig.lamps.length]
    const at = add(l, [(a - 0.5) * 0.06, (b - 0.5) * 0.08, (c - 0.5) * 0.06])
    return make(at, LAMP, [0, 0, 0], 0, lampColor, (2 * T.lamp.flux * rig.lamps.length) / (4 * Math.PI))
  }

  const list = (f: (i: number) => Sample) => Array.from({ length: PASSES }, (_, i) => f(i))
  return [list(sun), list(portal), list((i) => bounce(2 * i)), list((i) => (lit && i % 2 === 0 ? lamp(i / 2) : bounce(2 * i + 1)))]
}
