import {
  GLSL3,
  HalfFloatType,
  LinearFilter,
  Matrix4,
  NoBlending,
  RGFormat,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type DirectionalLight,
  type PerspectiveCamera,
  type Texture,
  type WebGLRenderer,
} from 'three'
import { Pass, type EffectComposer } from 'postprocessing'
import { theme } from '@/theme'
import { FULLSCREEN_VERTEX } from './surfaces.glsl'
import { blit, warm } from './textures'

/* ----------------------------------------------------------------------------
   Runs between the scene and the grade:
   - contact shading, at half size, for the creases the light map cannot reach
   - light shafts, by marching the view ray through the room's air
   - exposure
   - anti-aliasing over time. Every frame is drawn a fraction of a pixel off and
     blended with the last one, moved to where things were. Once nothing moves this
     becomes a plain average, with the lens and the sun nudged too, so edges end up
     clean, depth of field real and shadows soft.
---------------------------------------------------------------------------- */

const LENS = /* glsl */ `
precision highp float;
in vec2 vUv;
layout(location = 0) out vec4 o;
uniform sampler2D tDepth;
uniform vec4 uLens;   // focal length and shift, straight from the projection matrix
uniform vec2 uDepth;  // turns a depth sample into metres
uniform vec2 uUsed;   // share of the buffers in use; less than 1 while moving on a slow machine
uniform int uFrame;
float metres(vec2 uv) { return uDepth.x / (2.0 * textureLod(tDepth, uv * uUsed, 0.0).r - 1.0 + uDepth.y); }
vec3 viewAt(vec2 uv, float m) { return vec3((uv * 2.0 - 1.0 + uLens.zw) / uLens.xy, -1.0) * m; }
float dither() {
  return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + float(uFrame) * 0.618034);
}
`

// Scalable ambient obscurance (McGuire et al. 2012): how much nearby geometry rises above the surface.
const CONTACT = /* glsl */ `
${LENS}
const int TAPS = 8;
const float R = ${theme.post.ao.radius.toFixed(3)};
void main() {
  float m = metres(vUv);
  o = vec4(1.0, m, 0.0, 1.0);
  if (m > 60.0) return;
  vec3 p = viewAt(vUv, m);
  vec2 px = 1.0 / (vec2(textureSize(tDepth, 0)) * uUsed);
  vec2 x = vec2(px.x, 0.0), y = vec2(0.0, px.y);
  float l = metres(vUv - x), r = metres(vUv + x), d = metres(vUv - y), u = metres(vUv + y);
  // Take each slope from the nearer neighbour, so it never spans an edge.
  vec3 dx = abs(l - m) < abs(r - m) ? p - viewAt(vUv - x, l) : viewAt(vUv + x, r) - p;
  vec3 dy = abs(d - m) < abs(u - m) ? p - viewAt(vUv - y, d) : viewAt(vUv + y, u) - p;
  vec3 n = normalize(cross(dx, dy));

  float spin = dither() * 6.2831853;
  vec2 reach = R / (2.0 * m) * uLens.xy;
  float sum = 0.0;
  for (int i = 0; i < TAPS; i++) {
    float a = (float(i) + 0.5) / float(TAPS);
    float t = a * 18.85 + spin;
    vec2 uv = clamp(vUv + vec2(cos(t), sin(t)) * a * reach, vec2(0.0), vec2(1.0));
    vec3 v = viewAt(uv, metres(uv)) - p;
    float vv = dot(v, v), f = max(0.0, 1.0 - vv / (R * R));
    sum += f * f * f * max(0.0, dot(v, n) - 0.004 - 0.0012 * m) / (vv + 0.0004);
  }
  o.r = max(0.0, 1.0 - sum * ${(theme.post.ao.intensity * theme.post.ao.radius).toFixed(4)} / float(TAPS));
}`

const RESOLVE = /* glsl */ `
${LENS}
precision highp sampler2DShadow;
uniform sampler2D tColor;
uniform sampler2D tContact;
uniform sampler2D tHistory;
uniform sampler2DShadow tShadow;
uniform mat4 uViewInv, uSunMatrix, uWas;
uniform vec3 uSunDir, uSunColor, uAirColor, uMin, uMax;
uniform float uHaze, uExposure, uFresh;
uniform bool uSteady;

const int STEPS = 5;
const vec2 TAP[4] = vec2[4](vec2(-0.5, -1.5), vec2(1.5, -0.5), vec2(0.5, 1.5), vec2(-1.5, 0.5));
const vec2 SIDE[4] = vec2[4](vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0));
float luma(vec3 c) { return dot(c, vec3(0.21, 0.72, 0.07)); }

void main() {
  vec2 texel = 1.0 / vec2(textureSize(tColor, 0));
  vec2 end = uUsed - 0.5 * texel;
  vec2 at = min(vUv * uUsed, end);
  vec3 color = max(texture(tColor, at).rgb, 0.0);
  float m = metres(vUv);

  // Contact shading comes in at half size; only neighbours at the same depth count.
  vec2 px = 1.0 / vec2(textureSize(tContact, 0));
  float shade = 0.0, weight = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 s = texture(tContact, vUv * uUsed + TAP[i] * px).rg;
    float w = exp2(-abs(s.y - m) / (0.006 * m + 0.008)) + 1e-3;
    shade += s.x * w;
    weight += w;
  }
  // Light that arrives directly is not blocked by nearby surfaces, so bright areas keep most of theirs.
  float gain = mix(shade / weight, 1.0, smoothstep(0.5, 2.2, luma(color) * uExposure) * 0.7);
  vec3 lift = vec3(0.0), slack = vec3(0.0);

  if (uHaze > 0.0) {
    vec3 eye = uViewInv[3].xyz;
    vec3 ray = mat3(uViewInv) * viewAt(vUv, m);
    float len = length(ray);
    ray /= len;
    // Only the stretch inside the room holds any haze.
    vec3 a = (uMin - eye) / ray, b = (uMax - eye) / ray;
    vec3 lo = min(a, b), hi = max(a, b);
    float t0 = max(0.0, max(lo.x, max(lo.y, lo.z)));
    float t1 = min(len, min(hi.x, min(hi.y, hi.z)));
    if (t1 > t0) {
      float dt = (t1 - t0) / float(STEPS), noise = dither(), lit = 0.0;
      for (int i = 0; i < STEPS; i++) {
        vec4 s = uSunMatrix * vec4(eye + ray * (t0 + (float(i) + noise) * dt), 1.0);
        lit += texture(tShadow, s.xyz / s.w);
      }
      // Dust scatters mostly forwards, so shafts brighten when you look towards the sun.
      const float g = 0.55;
      float phase = (1.0 - g * g) / (12.566 * pow(1.0 + g * g - 2.0 * g * dot(ray, uSunDir), 1.5));
      vec3 beam = uSunColor * phase / float(STEPS);
      float fade = exp(-uHaze * (t1 - t0));
      gain *= fade;
      lift = (beam * lit + uAirColor * 0.0796) * (1.0 - fade) * uExposure;
      // Frame to frame the dithered march is off by a step. History may differ that much and still be right.
      slack = beam * (1.0 - fade) * uExposure;
    }
  }
  gain *= uExposure;
  vec3 now = color * gain + lift;

  vec3 was = now;
  if (uSteady) was = texture(tHistory, vUv).rgb;
  else if (uFresh < 1.0) {
    // Follow the nearest surface, so an edge moves with the thing in front.
    vec3 lo = now, hi = now;
    float near = m;
    for (int i = 0; i < 4; i++) {
      vec2 o = SIDE[i] * texel;
      vec3 c = max(texture(tColor, clamp(at + o, vec2(0.0), end)).rgb, 0.0) * gain + lift;
      lo = min(lo, c);
      hi = max(hi, c);
      near = min(near, metres(vUv + o / uUsed));
    }
    vec4 p = uWas * vec4((uViewInv * vec4(viewAt(vUv, near), 1.0)).xyz, 1.0);
    vec2 before = p.xy / p.w * 0.5 + 0.5;
    // History that no longer matches its surroundings is pulled back to them, which stops ghosts.
    if (all(equal(before, clamp(before, 0.0, 1.0)))) was = clamp(texture(tHistory, before).rgb, lo - slack, hi + slack);
  }
  // Weigh by brightness, or a single hot sample outvotes the rest and edges against windows stay jagged.
  float a = uFresh / (1.0 + luma(now)), b = (1.0 - uFresh) / (1.0 + luma(was));
  o = vec4((now * a + was * b) / (a + b), 1.0);
}`

const half = { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false } as const

export class ResolvePass extends Pass {
  readonly uniforms = {
    tColor: { value: null as Texture | null },
    tDepth: { value: null as Texture | null },
    tContact: { value: null as Texture | null },
    tHistory: { value: null as Texture | null },
    tShadow: { value: null as Texture | null },
    uLens: { value: new Vector4() },
    uDepth: { value: new Vector2() },
    uUsed: { value: new Vector2(1, 1) },
    uViewInv: { value: new Matrix4() },
    uWas: { value: new Matrix4() },
    uSunMatrix: { value: new Matrix4() },
    uSunDir: { value: new Vector3(0, 1, 0) },
    uSunColor: { value: new Vector3() },
    uAirColor: { value: new Vector3() },
    uMin: { value: new Vector3() },
    uMax: { value: new Vector3(1, 1, 1) },
    uHaze: { value: 0 },
    uExposure: { value: 1 },
    uFresh: { value: 1 },
    uSteady: { value: false },
    uFrame: { value: 0 },
  }
  /** Frames averaged so far. 0 while anything moves. */
  still = 0
  /** Line drawings have no air to light up. */
  plain = false
  sun: DirectionalLight | null = null
  readonly materials: ShaderMaterial[]
  private contact = new WebGLRenderTarget(1, 1, { ...half, format: RGFormat })
  private history: WebGLRenderTarget | null = null
  private blank = true
  private now = new Matrix4()

  constructor() {
    super('ResolvePass')
    this.needsDepthTexture = true
    const base = { glslVersion: GLSL3, vertexShader: FULLSCREEN_VERTEX, depthTest: false, depthWrite: false, blending: NoBlending }
    this.materials = [CONTACT, RESOLVE].map((fragmentShader) => new ShaderMaterial({ ...base, fragmentShader, uniforms: this.uniforms }))
    this.uniforms.tContact.value = this.contact.texture
  }

  /** Start linking in the background. */
  warm(gl: WebGLRenderer) {
    for (const m of this.materials) warm(gl, m, this.contact)
  }

  /** Call before the frame is drawn, with the camera where it really is: not yet nudged. */
  prepare(composer: EffectComposer, view: PerspectiveCamera) {
    const u = this.uniforms
    // Last frame's picture becomes the history, and its old history the canvas for this one.
    const last = composer.outputBuffer
    composer.outputBuffer = this.history ?? last.clone()
    this.history = last

    const e = view.projectionMatrix.elements
    u.uLens.value.set(e[0], e[5], e[8], e[9])
    u.uDepth.value.set(e[14], e[10])
    u.uViewInv.value.copy(view.matrixWorld)
    u.uWas.value.copy(this.now)
    this.now.multiplyMatrices(view.projectionMatrix, view.matrixWorldInverse)
    u.uFrame.value = (u.uFrame.value + 1) % 64
    u.uSteady.value = this.still > 0
    // Later still frames weigh more, so what is left of the moving picture fades to nothing.
    u.uFresh.value = this.blank ? 1 : this.still ? 3 / (this.still + 8) : 0.14
    this.blank = false
  }

  // The composer offers a second copy of the depth buffer. The original is right here and saves the copy.
  override setDepthTexture() {}

  override setSize(w: number, h: number) {
    this.history?.setSize(w, h)
    this.contact.setSize(Math.ceil(w / 2), Math.ceil(h / 2))
    this.still = 0
    this.blank = true
  }

  override render(gl: WebGLRenderer, input: WebGLRenderTarget, output: WebGLRenderTarget) {
    const u = this.uniforms
    u.tColor.value = input.texture
    u.tDepth.value = input.depthTexture
    u.tHistory.value = this.history!.texture
    // Read here, not earlier: the shadow map is drawn along with the scene, just before this pass.
    const shadow = this.sun?.shadow
    const map = shadow?.map?.depthTexture ?? null
    u.tShadow.value = map
    if (shadow) u.uSunMatrix.value.copy(shadow.matrix)
    u.uHaze.value = map && this.sun!.intensity > 0 && !this.plain ? theme.post.haze : 0

    this.contact.viewport.set(0, 0, Math.ceil(this.contact.width * u.uUsed.value.x), Math.ceil(this.contact.height * u.uUsed.value.y))
    blit(gl, this.materials[0], this.contact)
    blit(gl, this.materials[1], output)
  }

  override dispose() {
    this.history?.dispose()
    this.contact.dispose()
    for (const m of this.materials) m.dispose()
    super.dispose()
  }
}
