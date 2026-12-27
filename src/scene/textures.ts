import {
  BufferAttribute,
  BufferGeometry,
  Camera,
  Color,
  DataTexture,
  FloatType,
  GLSL3,
  HalfFloatType,
  LinearMipmapLinearFilter,
  Mesh,
  NearestFilter,
  NoBlending,
  RepeatWrapping,
  RGBAFormat,
  RGFormat,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  WebGLRenderTarget,
  type Material,
  type Texture,
  type WebGLRenderer,
} from 'three'
import { rng } from './kit'
import { FULLSCREEN_VERTEX, NORMAL_FRAGMENT, surfaceFragment, SURFACES } from './surfaces.glsl'

/** Colour with roughness in alpha, and surface slope with occlusion in blue. */
export interface MapSet {
  map: Texture
  normalMap: Texture
}

export interface SurfaceSpec {
  shader: string
  /** Real size of one repeat, in metres. */
  tile: number | [number, number]
  size: number
  rough?: number
  light?: string
  dark?: string
  pore?: string
  /** Wood: growth rings per metre of radius. */
  rings?: number
  /** Wood: metres the log strays from straight. Lacquer: how uneven its polish is. */
  bend?: number
  slabs?: number
}

/* ── Fullscreen draws ─────────────────────────────────────────────────────── */

const fullscreen = new BufferGeometry()
fullscreen.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
const quad = new Mesh(fullscreen)
quad.frustumCulled = false
const quadScene = new Scene()
quadScene.add(quad)
const quadCamera = new Camera()

/** Draw a fullscreen pass without disturbing the caller's render target. */
export function blit(gl: WebGLRenderer, material: Material, target: WebGLRenderTarget | null) {
  const prev = gl.getRenderTarget()
  const auto = gl.autoClear
  gl.autoClear = false
  quad.material = material
  gl.setRenderTarget(target)
  gl.render(quadScene, quadCamera)
  gl.setRenderTarget(prev)
  gl.autoClear = auto
}

function fill(gl: WebGLRenderer, target: WebGLRenderTarget, color: Color, alpha: number) {
  const prev = gl.getRenderTarget()
  const was = gl.getClearColor(new Color())
  const wasAlpha = gl.getClearAlpha()
  gl.setRenderTarget(target)
  gl.setClearColor(color, alpha)
  gl.clear(true, false, false)
  gl.setClearColor(was, wasAlpha)
  gl.setRenderTarget(prev)
}

/** Start linking a fullscreen shader in the background, for the kind of target it will draw to. */
export function warm(gl: WebGLRenderer, material: Material, target: WebGLRenderTarget | null) {
  const prev = gl.getRenderTarget()
  quad.material = material
  gl.setRenderTarget(target)
  gl.compile(quadScene, quadCamera)
  gl.setRenderTarget(prev)
}

/** True once a shader can be used without making the page wait for the driver. */
export function linked(gl: WebGLRenderer, material: Material) {
  const { currentProgram } = gl.properties.get(material) as { currentProgram?: { isReady(): boolean } }
  return !!currentProgram?.isReady()
}

/* ── Surfaces ─────────────────────────────────────────────────────────────── */

const LATTICE = 256
let lattice: DataTexture | null = null

function randomLattice() {
  if (lattice) return lattice
  const rand = rng(7)
  const d = new Float32Array(LATTICE * LATTICE * 4)
  for (let i = 0; i < d.length; i += 4) {
    const a = rand() * Math.PI * 2
    d[i] = rand()
    d[i + 1] = rand()
    d[i + 2] = Math.cos(a)
    d[i + 3] = Math.sin(a)
  }
  lattice = new DataTexture(d, LATTICE, LATTICE, RGBAFormat, FloatType)
  lattice.needsUpdate = true
  return lattice
}

const base = { glslVersion: GLSL3, vertexShader: FULLSCREEN_VERTEX, depthTest: false, depthWrite: false, blending: NoBlending } as const
const shaders = new Map<string, ShaderMaterial>()

/** One material per surface shader. Asking for it the first time also starts linking it. */
function surfaceMaterial(gl: WebGLRenderer, shader: string, target: WebGLRenderTarget) {
  let m = shaders.get(shader)
  if (!m) {
    m = new ShaderMaterial({
      ...base,
      fragmentShader: surfaceFragment(shader),
      uniforms: {
        uLattice: { value: randomLattice() },
        uMany: { value: 32 },
        uRelief: { value: false },
        uTile: { value: new Vector2() },
        uLight: { value: new Color() },
        uDark: { value: new Color() },
        uPore: { value: new Color() },
        uRough: { value: 0.5 },
        uRings: { value: 8 },
        uBend: { value: 1 },
        uSlabs: { value: 0 },
      },
    })
    shaders.set(shader, m)
    warm(gl, m, target)
  }
  return m
}

const normalMaterial = new ShaderMaterial({
  ...base,
  fragmentShader: NORMAL_FRAGMENT,
  uniforms: { uHeight: { value: null }, uTexel: { value: new Vector2() }, uTile: { value: new Vector2() } },
})

interface Baked {
  spec: SurfaceSpec
  set: MapSet
  color: WebGLRenderTarget
  relief: WebGLRenderTarget
}
const cache = new Map<SurfaceSpec, Baked>()
const queue = new Set<Baked>()
const tileOf = ({ tile }: SurfaceSpec) => (Array.isArray(tile) ? tile : [tile, tile])

/** Maps for a surface. `bakePending` fills them in, normally before the next frame is drawn. */
export function bakeSurface(gl: WebGLRenderer, spec: SurfaceSpec): MapSet {
  const hit = cache.get(spec)
  if (hit) return hit.set

  // Phones have a fraction of the texture memory and none of the screen to show it.
  const size = matchMedia('(pointer: coarse)').matches ? spec.size / 2 : spec.size
  const [tu, tv] = tileOf(spec)
  const target = () => {
    const t = new WebGLRenderTarget(size, size, {
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
      wrapS: RepeatWrapping,
      wrapT: RepeatWrapping,
      anisotropy: Math.min(4, gl.capabilities.getMaxAnisotropy()),
    })
    t.texture.repeat.set(1 / tu, 1 / tv)
    return t
  }
  const color = target()
  color.texture.colorSpace = SRGBColorSpace
  const relief = target()
  // Plain until the real thing is drawn, in case its shader still has to link.
  fill(gl, color, new Color(spec.light ?? '#d0d0d0'), 0.6)
  fill(gl, relief, new Color(0.5, 0.5, 1), 1)
  const baked = { spec, color, relief, set: { map: color.texture, normalMap: relief.texture } }
  cache.set(spec, baked)
  queue.add(baked)
  if (!shaders.size) warm(gl, normalMaterial, relief)
  surfaceMaterial(gl, spec.shader, color)
  return baked.set
}

/** Height needs more precision than the finished maps, but only until its slope is taken. */
const heightTarget = (size: number) =>
  new WebGLRenderTarget(size, size, {
    depthBuffer: false,
    format: RGFormat,
    type: HalfFloatType,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
    wrapS: RepeatWrapping,
    wrapT: RepeatWrapping,
  })

/** Link the surfaces nobody has asked for yet, so a later change of material shows at once. */
export function warmSurfaces(gl: WebGLRenderer) {
  const target = [...cache.values()][0]?.color
  if (target) for (const name of Object.keys(SURFACES)) surfaceMaterial(gl, name, target)
}

/** Draw every queued surface whose shader has linked. Returns how many are still waiting. */
export function bakePending(gl: WebGLRenderer): number {
  const heights = new Map<number, WebGLRenderTarget>()
  for (const b of queue) {
    const { spec, color, relief } = b
    const m = surfaceMaterial(gl, spec.shader, color)
    if (!linked(gl, m) || !linked(gl, normalMaterial)) continue
    const size = color.width
    const [tu, tv] = tileOf(spec)
    const u = m.uniforms
    u.uTile.value.set(tu, tv)
    u.uLight.value.set(spec.light ?? '#ffffff')
    u.uDark.value.set(spec.dark ?? '#000000')
    u.uPore.value.set(spec.pore ?? '#000000')
    u.uRough.value = spec.rough ?? 0.5
    u.uRings.value = spec.rings ?? 8
    u.uBend.value = spec.bend ?? 1
    u.uSlabs.value = spec.slabs ?? 0

    const height = heights.get(size) ?? heightTarget(size)
    heights.set(size, height)
    u.uRelief.value = false
    blit(gl, m, color)
    u.uRelief.value = true
    blit(gl, m, height)

    const n = normalMaterial.uniforms
    n.uHeight.value = height.texture
    n.uTexel.value.set(1 / size, 1 / size)
    n.uTile.value.set(tu, tv)
    blit(gl, normalMaterial, relief)
    queue.delete(b)
  }
  for (const t of heights.values()) t.dispose()
  return queue.size
}

/** Give back the memory of a surface no longer on show. */
export function dropSurface(spec: SurfaceSpec) {
  const b = cache.get(spec)
  if (!b) return
  b.color.dispose()
  b.relief.dispose()
  cache.delete(spec)
  queue.delete(b)
}

/** Forget everything drawn by a renderer that no longer exists. */
export function resetSurfaces() {
  for (const spec of [...cache.keys()]) dropSurface(spec)
  for (const m of shaders.values()) m.dispose()
  shaders.clear()
  normalMaterial.dispose()
}
