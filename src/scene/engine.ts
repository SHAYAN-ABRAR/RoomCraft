import {
  BufferAttribute,
  BufferGeometry,
  Color,
  CubeCamera,
  Data3DTexture,
  DirectionalLight,
  Euler,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  PMREMGenerator,
  Quaternion,
  RGBAFormat,
  Vector2,
  Vector3,
  WebGLCubeRenderTarget,
  type Material,
  type Mesh,
  type Object3D,
  type PerspectiveCamera,
  type Scene,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three'
import type { EffectComposer } from 'postprocessing'
import type { FurnitureItem, Room } from '@/lib/types'
import { kelvin, theme } from '@/theme'
import { probeSpot } from './framing'
import { furnitureFor } from './furniture'
import { lightBoxes, lightRig, r3, roomPlanes, type Rig } from './light'
import { LightMapBaker } from './lightmap'
import { albedo, claimMaterials, roomUniforms, setEnvironment, setLightMap } from './materials'
import { solveBounce, type Bounce } from './radiosity'
import { ResolvePass } from './resolve'
import type { Shell } from './shell'
import { bakePending, linked, warmSurfaces } from './textures'

/* ----------------------------------------------------------------------------
   Decides what each frame has to do. Nothing is drawn unless something changed;
   once the picture is still it refines for about a second, then stops.
---------------------------------------------------------------------------- */

/** Still frames averaged before the renderer goes idle. */
export const SAMPLES = 64
const SHADOW = 2048
/** Moving frames slower than this (ms) are drawn with fewer pixels. 60 fps with a little to spare. */
const BUDGET = 17.4
const LEAST = 0.55

const halton = (i: number, base: number) => {
  let f = 1, r = 0
  for (let n = i; n > 0; n = Math.floor(n / base)) {
    f /= base
    r += f * (n % base)
  }
  return r
}

/** Every item's silhouette, in room space, as one mesh. */
function mergeCasters(items: FurnitureItem[]): BufferGeometry | null {
  const parts = items.map((i) => ({ g: furnitureFor(i).caster, i }))
  const nv = parts.reduce((s, p) => s + p.g.getAttribute('position').count, 0)
  if (!nv) return null
  const pos = new Float32Array(nv * 3)
  const idx = new Uint32Array(parts.reduce((s, p) => s + p.g.getIndex()!.count, 0))
  const m = new Matrix4()
  const q = new Quaternion()
  let v = 0, k = 0
  for (const { g, i } of parts) {
    m.compose(new Vector3(i.position.x, i.elevation, i.position.z), q.setFromEuler(new Euler(0, i.rotation, 0)), new Vector3(1, 1, 1))
    const e = m.elements
    const src = g.getAttribute('position').array
    for (let j = 0; j < src.length; j += 3) {
      pos[v * 3 + j] = e[0] * src[j] + e[4] * src[j + 1] + e[8] * src[j + 2] + e[12]
      pos[v * 3 + j + 1] = e[1] * src[j] + e[5] * src[j + 1] + e[9] * src[j + 2] + e[13]
      pos[v * 3 + j + 2] = e[2] * src[j] + e[6] * src[j + 1] + e[10] * src[j + 2] + e[14]
    }
    const ix = g.getIndex()!.array
    for (let j = 0; j < ix.length; j++) idx[k + j] = ix[j] + v
    v += src.length / 3
    k += ix.length
  }
  const out = new BufferGeometry()
  out.setAttribute('position', new BufferAttribute(pos, 3))
  out.setIndex(new BufferAttribute(idx, 1))
  return out
}

/** The parts of PMREMGenerator that three keeps to itself, needed to link its shaders ahead of time. */
interface PmremInternals {
  _setSize(size: number): void
  _allocateTargets(): WebGLRenderTarget
  _compileMaterial(m: Material): void
  _ggxMaterial: Material
}

export interface Telemetry {
  samples: number
  fps: number
  baking: boolean
  /** Share of full resolution on each axis. Below 1 only while moving on a slow graphics chip. */
  scale: number
}

export class Engine {
  readonly resolve = new ResolvePass()
  readonly sun = new DirectionalLight()
  readonly baker: LightMapBaker
  focus = new Vector3()
  /** True while a person is dragging something. */
  active = false
  /** Item in hand, if any. */
  held: string | null = null
  /** False until every shader has linked. Nothing is drawn before that. */
  loaded = false
  /** False until the first room is on screen, so opening a design does not drop its furniture. */
  ready = false
  reframe: () => void = () => {}
  /** Share of the shaders that have linked. */
  onProgress: (share: number) => void = () => {}
  /** About ten times a second, and once more when the picture has settled. */
  onTelemetry: (t: Telemetry) => void = () => {}
  /** Called after every drawn frame, with the camera where that frame saw it. */
  readonly onFrame = new Set<() => void>()

  private gl: WebGLRenderer
  private scene: Scene
  private camera: PerspectiveCamera
  private invalidate: () => void
  private cube: WebGLCubeRenderTarget
  private cubeCamera: CubeCamera
  private pmrem: PMREMGenerator
  private env: WebGLRenderTarget
  private layoutNow: { room: Room; items: FurnitureItem[]; shell: Shell } | null = null
  private rig: Rig = { toSun: null, portals: [], lamps: [] }
  private bounce: Bounce | null = null
  private casters: BufferGeometry | null = null
  private solveAt = 0
  private probeDue = false
  private bakeDue = false
  private exposure = 0
  private lastView = new Matrix4()
  private lastProj = new Matrix4()
  private savedPos = new Vector3()
  private savedProj = new Matrix4()
  private jittered = false
  private tick = 0
  private sunWasJittered = false
  private moved = true
  private movedAt = 0
  private toSun = new Vector3(0, 1, 0)
  private centre = new Vector3()
  private last = 0
  private pace: number[] = []
  private composer: EffectComposer | null = null
  private linking: Set<Material> | null = null
  private toLink = 0
  private late = new Set<Mesh>()
  private wind = 0
  private waiting: (() => void)[] = []
  private scale = 1
  private strain = 0
  private run = 0
  private told = 0

  constructor(gl: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, invalidate: () => void) {
    this.gl = gl
    this.scene = scene
    this.camera = camera
    this.invalidate = invalidate
    claimMaterials(gl)
    // Reading a shader's log makes the page wait for the driver, so only do it while developing.
    gl.debug.checkShaderErrors = import.meta.env.DEV
    this.baker = new LightMapBaker(gl)
    this.resolve.sun = this.sun

    this.cube = new WebGLCubeRenderTarget(256, { type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter })
    this.cubeCamera = new CubeCamera(0.05, 40, this.cube)
    this.pmrem = new PMREMGenerator(gl)
    // Start with flat grey reflections in a map of the final size, so nothing has to recompile
    // when the real ones arrive. The filter shaders link meanwhile; left alone they stall the page.
    const inner = this.pmrem as unknown as PmremInternals
    inner._setSize(this.cube.width)
    this.env = inner._allocateTargets()
    const clear = gl.getClearColor(new Color())
    const alpha = gl.getClearAlpha()
    gl.setRenderTarget(this.env)
    gl.setClearColor(0x808080, 1)
    gl.clear()
    inner._compileMaterial(inner._ggxMaterial)
    this.pmrem.compileCubemapShader()
    gl.setClearColor(clear, alpha)
    gl.setRenderTarget(null)
    this.resolve.warm(gl)

    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(SHADOW, SHADOW)
    this.sun.shadow.bias = -0.0004
    this.sun.shadow.normalBias = 0.012
    this.sun.shadow.radius = 1.6
    gl.shadowMap.autoUpdate = false
  }

  /** Adopt the composer, and drop the parts of its set-up this pipeline has no use for. */
  attach(composer: EffectComposer | null) {
    this.composer = composer
    if (!composer) return
    // Not in the constructor: while developing, React builds a second engine and throws it away.
    setEnvironment(this.env.texture)
    setLightMap(this.baker.texture, this.baker.intensity)
    // Only the scene itself needs a depth buffer. Everything after it is fullscreen.
    composer.outputBuffer.depthBuffer = false
    composer.passes[0].needsDepthBlit = false
  }

  /**
   * Link every shader side by side in the background. Left to itself three links
   * each one on first use, which freezes the page for seconds.
   */
  private load() {
    const gl = this.gl
    if (!this.linking) {
      if (!this.composer) return
      gl.setRenderTarget(this.composer.inputBuffer)
      this.linking = gl.compile(this.scene, this.camera) as Set<Material>
      gl.setRenderTarget(null)
    }
    for (const m of this.linking) if (linked(gl, m)) this.linking.delete(m)
    const waiting = bakePending(gl) + this.linking.size + this.resolve.materials.filter((m) => !linked(gl, m)).length + (this.baker.linked ? 0 : 1)
    this.toLink = Math.max(this.toLink, waiting)
    this.loaded = !waiting
    this.onProgress(this.loaded ? 1 : 1 - waiting / (this.toLink + 1))
    if (waiting) return
    this.linking = null
    this.gust()
    warmSurfaces(gl)
  }

  /** New meshes stay hidden until their shaders have linked, so adding a piece never freezes the page. */
  admit(object: Object3D) {
    if (!this.loaded) return
    const gl = this.gl
    const fresh: Mesh[] = []
    object.traverse((o) => {
      const m = o as Mesh
      if (m.isMesh && (m.visible || this.late.has(m)) && !linked(gl, m.material as Material)) fresh.push(m)
    })
    if (!fresh.length) return
    const prev = gl.getRenderTarget()
    gl.setRenderTarget(this.composer!.inputBuffer)
    gl.compile(object, this.camera, this.scene)
    gl.setRenderTarget(prev)
    for (const m of fresh)
      if (!linked(gl, m.material as Material)) {
        m.visible = false
        this.late.add(m)
      }
    this.invalidate()
  }

  /** A breath of air through the curtains: when the room appears, and when something heavy lands. */
  gust(strength = 1) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    this.wind = Math.max(this.wind, strength)
    this.invalidate()
  }

  /** The finished picture as a PNG. The browser does not keep the drawing, so it is redrawn right before it is read. */
  async capture(): Promise<Blob | null> {
    if (this.resolve.still < SAMPLES) await new Promise<void>((done) => this.waiting.push(done))
    this.composer!.render(0)
    return new Promise((done) => this.gl.domElement.toBlob(done, 'image/png'))
  }

  /** Something visible changed. Drop the averaged picture and start refining again. */
  touch(shadows = false) {
    this.moved = true
    if (shadows) this.gl.shadowMap.needsUpdate = true
    this.invalidate()
  }

  setLayout(room: Room, items: FurnitureItem[], shell: Shell) {
    this.layoutNow = { room, items, shell }
    const rig = (this.rig = lightRig(room, items))
    const { width: W, length: L, height: H } = room

    roomUniforms.uBoxMin.value.set(0, 0, 0)
    roomUniforms.uBoxMax.value.set(W, H, L)
    this.resolve.uniforms.uMin.value.set(0, 0, 0)
    this.resolve.uniforms.uMax.value.set(W, H, L)

    const { sun } = theme.light
    const [r, g, b] = kelvin(sun.kelvin)
    this.centre.set(W / 2, H / 2, L / 2)
    this.toSun.set(...(rig.toSun ?? [0, 1, 0])).normalize()
    this.sun.color.setRGB(r, g, b)
    this.sun.intensity = rig.toSun ? sun.irradiance * theme.light.glazing : 0
    this.resolve.uniforms.uSunColor.value.set(r, g, b).multiplyScalar(this.sun.intensity)
    this.resolve.uniforms.uSunDir.value.copy(this.toSun)
    const reach = Math.hypot(W, L, H) / 2 + 0.3
    const cam = this.sun.shadow.camera
    cam.left = cam.bottom = -reach
    cam.right = cam.top = reach
    cam.near = 0.1
    cam.far = reach * 2 + 1
    cam.updateProjectionMatrix()
    this.placeSun(0)

    // Bounce light waits for the hand to let go; everything else follows live.
    if (!this.bounce) this.solve()
    else this.solveAt = performance.now() + 90
    this.rebake()
    this.touch(true)
  }

  private solve() {
    const l = this.layoutNow
    if (!l) return
    this.solveAt = 0
    const boxes = lightBoxes(l.items, (i) => albedo({ kind: i.material, color: i.kind === 'plant' ? i.accent : undefined }))
    this.bounce = solveBounce(l.room, this.rig, boxes, {
      floor: albedo({ kind: l.room.floorMaterial }, true),
      wall: albedo({ kind: 'paint', color: l.room.wallColor }),
      ceiling: albedo({ kind: 'paint', color: '#ffffff' }),
    })
    this.setProbes(this.bounce)
    const mean = Math.max(this.bounce.mean, 1e-3)
    roomUniforms.uInvMean.value = 1 / mean
    this.resolve.uniforms.uAirColor.value.setScalar(mean * theme.post.air)
  }

  private setProbes(b: Bounce) {
    const [nx, ny, nz] = b.res
    const t = new Data3DTexture(b.probes as Uint16Array<ArrayBuffer>, nx, ny, 3 * (nz + 2))
    t.format = RGBAFormat
    t.type = HalfFloatType
    t.minFilter = t.magFilter = LinearFilter
    t.needsUpdate = true
    roomUniforms.uProbes.value.dispose()
    roomUniforms.uProbes.value = t
    roomUniforms.uProbeMin.value.set(...b.min)
    roomUniforms.uProbeSpan.value.set(...b.max).sub(roomUniforms.uProbeMin.value)
    roomUniforms.uProbeRes.value.set(nx, ny, nz)
  }

  private rebake() {
    // Restarting on every move would never finish a map, so one that has begun reaches the screen first.
    this.bakeDue = !this.baker.showing
    if (this.bakeDue) return
    const l = this.layoutNow!
    const old = this.casters
    this.casters = mergeCasters(l.items)
    this.baker.restart({
      planes: roomPlanes(l.room),
      rig: this.rig,
      emitters: this.bounce!.emitters,
      furniture: this.casters,
      sunCaster: l.shell.sunCaster,
      softCaster: l.shell.softCaster,
    })
    old?.dispose()
    this.probeDue = true
  }

  private placeSun(sample: number) {
    const d = this.toSun.clone()
    if (sample > 0) {
      const [a, b] = r3(sample)
      const r = Math.sqrt(a) * Math.tan((theme.light.sun.angularRadius * Math.PI) / 180)
      const right = new Vector3(d.z, 0, -d.x).normalize()
      const up = d.clone().cross(right)
      d.addScaledVector(right, r * Math.cos(b * 6.2832)).addScaledVector(up, r * Math.sin(b * 6.2832)).normalize()
    }
    const cam = this.sun.shadow.camera
    this.sun.target.position.copy(this.centre)
    this.sun.position.copy(this.centre).addScaledVector(d, cam.far / 2)
    this.sun.target.updateMatrixWorld()
    this.sun.updateMatrixWorld()
  }

  /** What stands in the room, as rough and mirrored surfaces will see it. */
  private renderProbe() {
    this.probeDue = false
    const cut = [...roomUniforms.uCut.value]
    roomUniforms.uCut.value.fill(99)
    this.cubeCamera.position.set(...probeSpot(this.layoutNow!.room, this.layoutNow!.items))
    roomUniforms.uBoxEye.value.copy(this.cubeCamera.position)
    this.cubeCamera.updateMatrixWorld()
    this.cubeCamera.update(this.gl, this.scene)
    this.pmrem.fromCubemap(this.cube.texture, this.env)
    roomUniforms.uCut.value.splice(0, 4, ...cut)
  }

  /** Before the scene is drawn. */
  begin(dt: number) {
    if (!this.loaded) {
      this.load()
      this.invalidate()
      return
    }
    if (bakePending(this.gl) || this.late.size) this.invalidate()
    for (const m of this.late)
      if (linked(this.gl, m.material as Material)) {
        m.visible = true
        this.late.delete(m)
        this.touch(true)
      }
    if (this.wind) {
      this.wind *= Math.exp(-dt / theme.motion.draught)
      if (this.wind < 0.01) this.wind = 0
      roomUniforms.uTime.value += dt
      roomUniforms.uWind.value = this.wind
      this.moved = true
    }
    const now = performance.now()
    const cam = this.camera
    cam.updateMatrixWorld()
    if (!this.lastView.equals(cam.matrixWorld) || !this.lastProj.equals(cam.projectionMatrix)) {
      this.lastView.copy(cam.matrixWorld)
      this.lastProj.copy(cam.projectionMatrix)
      this.moved = true
    }
    if (!this.layoutNow) return

    if (this.solveAt && !this.active && now >= this.solveAt) {
      this.solve()
      this.rebake()
    } else if (this.bakeDue) this.rebake()

    const baking = !this.baker.done
    if (baking) {
      // Moving frames only have a few milliseconds to spare, and a hand that drags something does not
      // move in every one of them. The very first frame has to show something.
      if (this.moved) this.movedAt = now
      this.baker.step(this.ready && now - this.movedAt < 150 ? 2 : 10)
      setLightMap(this.baker.texture, this.baker.intensity)
    }

    const want = theme.post.key / Math.max(this.bounce?.mean ?? 1, 1e-3)
    if (!this.exposure) this.exposure = want
    else if (Math.abs(want / this.exposure - 1) > 0.002) {
      this.exposure += (want - this.exposure) * Math.min(1, dt * 7)
      this.moved = true
    }
    this.resolve.uniforms.uExposure.value = this.exposure
    roomUniforms.uUnexpose.value = 1 / this.exposure

    if (this.probeDue && this.baker.done && !this.active) {
      this.placeSun(0)
      this.gl.shadowMap.needsUpdate = true
      this.renderProbe()
      this.moved = true
    }

    const busy = this.moved || baking || this.solveAt > 0
    this.resolve.still = busy ? 0 : Math.min(this.resolve.still + 1, SAMPLES)
    const i = this.resolve.still
    if (i === 0) {
      if (this.sunWasJittered) {
        this.placeSun(0)
        this.gl.shadowMap.needsUpdate = true
        this.sunWasJittered = false
      }
    } else if (i < SAMPLES) {
      if (this.rig.toSun) {
        this.placeSun(i)
        this.gl.shadowMap.needsUpdate = true
        this.sunWasJittered = true
      }
    }

    if (this.baker.done) this.ready = true
    this.report(now, busy, baking)
    this.resize(busy ? this.scale : 1)
    if (busy || i < SAMPLES) {
      this.resolve.prepare(this.composer!, cam)
      this.jitter(i, busy ? this.scale : 1)
    }
    this.moved = false
    if (busy || i < SAMPLES) this.invalidate()
    else for (const done of this.waiting.splice(0)) done()
  }

  /** Shift the pixel grid and, once still, the lens. Points at the focus distance stay put; the rest blurs. */
  private jitter(i: number, scale: number) {
    const cam = this.camera
    const size = this.gl.getDrawingBufferSize(new Vector2())
    this.savedPos.copy(cam.position)
    this.savedProj.copy(cam.projectionMatrix)
    const [a, b] = r3(i)
    const k = 1 + (this.tick++ % 64)
    const f = Math.max(0.5, this.focus.clone().sub(cam.position).dot(cam.getWorldDirection(new Vector3())))
    // Stopped down up close and behind the wide lens of the walkthrough, or only a sliver would be sharp.
    const r = i ? Math.sqrt(a) * theme.post.aperture * Math.min(1, f / 6) * (theme.camera.fov / cam.fov) ** 2 : 0
    const lx = r * Math.cos(b * 6.2832)
    const ly = r * Math.sin(b * 6.2832)
    const right = new Vector3().setFromMatrixColumn(cam.matrixWorld, 0)
    const up = new Vector3().setFromMatrixColumn(cam.matrixWorld, 1)
    cam.position.addScaledVector(right, lx).addScaledVector(up, ly)
    const e = cam.projectionMatrix.elements
    e[8] += -(e[0] * lx) / f + ((halton(k, 2) - 0.5) * 2) / (size.x * scale)
    e[9] += -(e[5] * ly) / f + ((halton(k, 3) - 0.5) * 2) / (size.y * scale)
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert()
    cam.updateMatrixWorld()
    this.jittered = true
  }

  /** After the scene is drawn. */
  end() {
    if (this.jittered) {
      const cam = this.camera
      cam.position.copy(this.savedPos)
      cam.projectionMatrix.copy(this.savedProj)
      cam.projectionMatrixInverse.copy(this.savedProj).invert()
      cam.updateMatrixWorld()
      this.jittered = false
    }
    for (const f of this.onFrame) f()
  }

  /** Draw into a corner of the buffers; the resolve pass stretches it back. Nothing is reallocated. */
  private resize(scale: number) {
    const b = this.composer!.inputBuffer
    const w = Math.round(b.width * scale)
    const h = Math.round(b.height * scale)
    b.viewport.set(0, 0, w, h)
    this.resolve.uniforms.uUsed.value.set(w / b.width, h / b.height)
  }

  /** Trade resolution for speed while things move, only as far as this machine needs. */
  private pacing(gap: number, busy: boolean) {
    if (!busy) {
      this.run = 0
      return
    }
    // The first frames after a pause, and one-off hitches, say nothing about steady speed.
    if (++this.run < 4 || gap > 120) return
    this.strain += (gap - this.strain) * 0.2
    if (this.run % 8) return
    if (this.strain > BUDGET) this.scale = Math.max(LEAST, this.scale - 0.07)
    else if (this.strain < BUDGET * 0.6) this.scale = Math.min(1, this.scale + 0.04)
  }

  private report(now: number, busy: boolean, baking: boolean) {
    const gap = now - this.last
    this.last = now
    this.pacing(gap, busy)
    // Gaps longer than this mean the renderer was idle, not slow.
    if (gap < 250) this.pace.push(gap)
    if (this.pace.length > 30) this.pace.shift()
    const samples = busy ? 0 : this.resolve.still
    if (now - this.told < 100 && samples < SAMPLES) return
    this.told = now
    const mean = this.pace.reduce((s, v) => s + v, 0) / Math.max(1, this.pace.length)
    this.onTelemetry({ samples, fps: mean ? 1000 / mean : 0, baking, scale: busy ? this.scale : 1 })
  }

  get sunlit() {
    return this.rig.toSun !== null
  }

  dispose() {
    this.baker.dispose()
    this.cube.dispose()
    this.pmrem.dispose()
    this.env.dispose()
    this.casters?.dispose()
    this.sun.dispose()
    this.bounce = null
    this.layoutNow = null
  }
}
