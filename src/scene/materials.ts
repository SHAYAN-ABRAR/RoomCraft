import {
  Color,
  Data3DTexture,
  DoubleSide,
  FrontSide,
  MeshBasicMaterial,
  MeshStandardMaterial,
  ShaderChunk,
  Vector3,
  type Material,
  type Texture,
  type WebGLRenderer,
} from 'three'
import type { MaterialKind } from '@/lib/types'
import { kelvin, theme, type RGB } from '@/theme'
import type { Finish, SurfaceKind } from './kit'
import { bakeSurface, dropSurface, resetSurfaces, type SurfaceSpec } from './textures'

/* ----------------------------------------------------------------------------
   One physically based material per finish. All of them share the same patches:
   - two packed maps carry colour, roughness, relief and occlusion
   - reflections are bent to meet the room box, so they line up with the walls
   - diffuse light comes from the bake: a light map on the room, a probe grid on
     everything that stands in it
   - fibres catch light at grazing angles, which gives silhouettes a soft rim
---------------------------------------------------------------------------- */

interface Look {
  spec?: SurfaceSpec
  /** Colour a neutral texture is dyed with. Textures that carry their own colour leave this out. */
  tint?: string
  /** Mean reflectance, for textures that carry their own colour. */
  mean?: string
  rough?: number
  metal?: number
  relief?: number
  /** Light scattered back at grazing angles. High for cloth, low for lacquer. */
  rim?: number
  /** Share of light passing straight through. */
  translucent?: number
  opacity?: number
}

const wood = (shader: 'veneer' | 'planks', o: Partial<SurfaceSpec>): SurfaceSpec => ({
  shader,
  tile: shader === 'planks' ? 3.2 : [0.62, 1.24],
  size: shader === 'planks' ? 2048 : 1024,
  ...o,
})
const OAK = { light: '#cda679', dark: '#96693f', pore: '#5f4027', rough: 0.52 }
const WALNUT = { light: '#7b5337', dark: '#402818', pore: '#1f120a', rough: 0.44 }
/** Curtains, bedding and lampshades are cut from one cloth, so they share its texture. */
const LINEN: SurfaceSpec = { shader: 'weave', tile: 0.18, size: 512 }

const LOOKS: Record<SurfaceKind, Look> = {
  oak: { spec: wood('veneer', { ...OAK, rings: 230, bend: 0.02 }), mean: '#b38b61', relief: 1, rim: 0.12 },
  walnut: { spec: wood('veneer', { ...WALNUT, rings: 200, bend: 0.022 }), mean: '#62422a', relief: 1, rim: 0.12 },
  whiteMatte: { spec: { shader: 'lacquer', tile: 0.8, size: 512, rough: 0.52, bend: 0.1 }, tint: '#e9e7e1', rim: 0.1 },
  whiteGloss: { spec: { shader: 'lacquer', tile: 0.8, size: 512, rough: 0.14, bend: 0.16 }, tint: '#efeeea', rim: 0.1 },
  blackMatte: { spec: { shader: 'lacquer', tile: 0.8, size: 512, rough: 0.48, bend: 0.07 }, tint: '#1d1d1e', rim: 0.2 },
  fabricGrey: { spec: { shader: 'weave', tile: 0.42, size: 512 }, tint: '#8e9096', relief: 0.9, rim: 0.75 },
  fabricBeige: { spec: { shader: 'boucle', tile: 0.6, size: 512 }, tint: '#d3c1a3', relief: 0.8, rim: 0.7 },
  leatherBrown: { spec: { shader: 'leather', tile: 0.5, size: 512, rough: 0.46 }, tint: '#7a4f33', relief: 0.9, rim: 0.15 },
  metal: { spec: { shader: 'brushed', tile: 0.4, size: 512, rough: 0.3 }, tint: '#b4b8bc', metal: 1, rim: 0 },
  marble: {
    spec: { shader: 'marble', tile: 1.3, size: 1024, light: '#eeebe5', dark: '#77736d', pore: '#8f8b84', rough: 0.16 },
    mean: '#dcd8d1',
    rim: 0.05,
  },
  glass: { tint: '#dcebe6', rough: 0.04, opacity: 0.16 },

  linen: { spec: LINEN, tint: '#ece7dd', relief: 0.45, rim: 0.5 },
  sheer: { spec: LINEN, tint: '#f0ece4', relief: 0.4, rim: 0.4, translucent: 0.55 },
  shade: { spec: LINEN, tint: '#efe3cd', relief: 0.5, rim: 0.3, translucent: 0.5 },
  leaf: {
    spec: { shader: 'leaf', tile: 1, size: 512, light: '#ffffff', dark: '#8f9c8a', pore: '#eef0c8', rough: 0.36 },
    tint: '#3f7d4f',
    relief: 0.6,
    rim: 0.2,
    translucent: 0.65,
  },
  paint: { spec: { shader: 'plaster', tile: 1.4, size: 1024 }, tint: '#ffffff', relief: 0.8, rim: 0.1 },
  mirror: { tint: '#f2f4f3', rough: 0.03, metal: 1 },
  glow: { tint: '#ffd3a0' },
}

/** Floors use the same finishes laid at floor scale. */
const FLOORS: Partial<Record<MaterialKind, Look>> = {
  oak: { spec: wood('planks', { ...OAK, rough: 0.42, rings: 150, bend: 0.016 }), mean: '#b58b5f', relief: 1 },
  walnut: { spec: wood('planks', { ...WALNUT, rough: 0.36, rings: 150, bend: 0.016 }), mean: '#644129', relief: 1 },
  marble: {
    spec: { shader: 'marble', tile: 3.2, size: 2048, light: '#eae7e1', dark: '#77736d', pore: '#8f8b84', rough: 0.15, slabs: 4 },
    mean: '#d8d4cd',
    relief: 1,
  },
  whiteMatte: {
    spec: { shader: 'concrete', tile: 3.2, size: 2048, light: '#dedbd4', dark: '#bdb9b1', rough: 0.46 },
    mean: '#cecac3',
    relief: 0.7,
  },
  blackMatte: {
    spec: { shader: 'concrete', tile: 3.2, size: 2048, light: '#6c6b69', dark: '#3d3c3b', rough: 0.5 },
    mean: '#555452',
    relief: 0.8,
  },
}

/** Uniforms that follow the room rather than any one material. */
export const roomUniforms = {
  uBoxMin: { value: new Vector3(0, 0, 0) },
  uBoxMax: { value: new Vector3(1, 1, 1) },
  uBoxEye: { value: new Vector3() },
  /** 1 / mean irradiance, so rough reflections can fade where little light arrives. */
  uInvMean: { value: 1 },
  /** Height at which each wall is cut away: north, south, east, west. */
  uCut: { value: [99, 99, 99, 99] },
  uTime: { value: 0 },
  uWind: { value: 0 },
  /** 1 / exposure, for things whose colour is chosen on screen rather than lit. */
  uUnexpose: { value: 1 },
  /** Light arriving at points through the room, and the box and grid size those points span. */
  uProbes: { value: new Data3DTexture(new Uint8Array(4 * 3).fill(128), 1, 1, 3) },
  uProbeMin: { value: new Vector3() },
  uProbeSpan: { value: new Vector3(1, 1, 1) },
  uProbeRes: { value: new Vector3(1, 1, 1) },
}
roomUniforms.uProbes.value.needsUpdate = true

const cache = new Map<string, Material>()
const lit = () => [...cache.values()].filter((m) => m instanceof MeshStandardMaterial)

let environment: Texture | null = null
export function setEnvironment(tex: Texture) {
  environment = tex
  for (const m of lit()) m.envMap = tex
}

let bake: { map: Texture; intensity: number } | null = null
export function setLightMap(map: Texture, intensity: number) {
  bake = { map, intensity }
  for (const m of lit())
    if (m.userData.shell) {
      m.lightMap = map
      m.lightMapIntensity = intensity
    }
}

const once = (src: string, from: string, to: string) => {
  // Shader chunks change between three releases, so fail loudly instead of rendering wrong.
  if (!src.includes(from)) throw new Error(`Shader patch no longer applies: ${from.slice(0, 60)}`)
  return src.replace(from, to)
}

const PARS = /* glsl */ `
uniform vec3 uBoxMin, uBoxMax, uBoxEye;
uniform float uInvMean, uRim;
vec3 roomPos() { return ((vec4(-vViewPosition, 1.0) - viewMatrix[3]) * viewMatrix).xyz; }
vec3 bendToRoom(vec3 dir) {
  vec3 p = clamp(roomPos(), uBoxMin + 0.01, uBoxMax - 0.01);
  vec3 t = max((uBoxMax - p) / dir, (uBoxMin - p) / dir);
  return p + dir * min(min(t.x, t.y), t.z) - uBoxEye;
}
#ifndef USE_LIGHTMAP
uniform highp sampler3D uProbes;
uniform vec3 uProbeMin, uProbeSpan, uProbeRes;
// One channel: mean light in x, its direction in yzw. Hazel's fit keeps the
// contrast of a directional source without ever going negative.
float facing(vec4 s, vec3 n) {
  float l = length(s.yzw);
  float k = min(l / max(s.x, 1e-5), 0.99);
  float p = 1.0 + 2.0 * k;
  float a = (1.0 - k) / (1.0 + k);
  return s.x * (a + (1.0 - a) * (p + 1.0) * pow(0.5 + 0.5 * dot(s.yzw, n) / max(l, 1e-5), p));
}
vec3 probeLight(vec3 p, vec3 n) {
  vec3 g = clamp((p + n * 0.3 - uProbeMin) / uProbeSpan, 0.0, 1.0);
  g = (g * (uProbeRes - 1.0) + 0.5) / uProbeRes;
  // Red, green and blue are stacked in depth, each padded by a slice at both ends.
  float z = (g.z * uProbeRes.z + 1.0) / (uProbeRes.z + 2.0);
  return PI * vec3(
    facing(texture(uProbes, vec3(g.xy, z / 3.0)), n),
    facing(texture(uProbes, vec3(g.xy, (z + 1.0) / 3.0)), n),
    facing(texture(uProbes, vec3(g.xy, (z + 2.0) / 3.0)), n));
}
#endif
`

const ENV_PARS = once(
  ShaderChunk.envmap_physical_pars_fragment,
  'reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );',
  'reflectVec = bendToRoom( transformDirectionByInverseViewMatrix( reflectVec, viewMatrix ) );',
)

const MAP = /* glsl */ `
#ifdef USE_MAP
  vec4 skin = texture2D(map, vMapUv);
  diffuseColor.rgb *= skin.rgb;
#endif
`
const ROUGHNESS = /* glsl */ `
float roughnessFactor = roughness;
#ifdef USE_MAP
  roughnessFactor *= skin.a;
#endif
`
const RELIEF = /* glsl */ `
#ifdef USE_NORMALMAP_TANGENTSPACE
  vec3 relief = texture2D(normalMap, vNormalMapUv).xyz;
  vec3 mapN = vec3(relief.xy * 2.0 - 1.0, 0.0);
  mapN.z = sqrt(saturate(1.0 - dot(mapN.xy, mapN.xy)));
  mapN.xy *= normalScale;
  normal = normalize(tbn * mapN);
#endif
`
const OCCLUSION = /* glsl */ `
#ifdef USE_NORMALMAP_TANGENTSPACE
  reflectedLight.indirectDiffuse *= relief.z;
  reflectedLight.indirectSpecular *= computeSpecularOcclusion(saturate(dot(geometryNormal, geometryViewDir)), relief.z, material.roughness);
#endif
`

// Diffuse light arrives from the bake. Handing it over as "IBL" keeps diffuse and specular energy balanced.
const LIGHT_MAPS = once(ShaderChunk.lights_fragment_maps, 'iblIrradiance += getIBLIrradiance( geometryNormal );', '') + /* glsl */ `
#ifndef USE_LIGHTMAP
  vec3 spot = roomPos();
  vec3 outward = transformNormalByInverseViewMatrix(geometryNormal, viewMatrix);
  irradiance += probeLight(spot, outward);
  #ifdef TRANSLUCENT
    irradiance = mix(irradiance, probeLight(spot, -outward), uThrough * 0.5);
  #endif
#endif
  irradiance += ${theme.light.fill.toFixed(3)} / uInvMean;
  float arriving = dot(irradiance, vec3(0.3, 0.59, 0.11)) * uInvMean;
#ifdef USE_ENVMAP
  // The reflection map is seen from mid-room. Scale it by the light that reaches this spot, or dark corners glow.
  radiance *= mix(1.0, min(1.2, arriving), smoothstep(0.04, 0.36, material.roughness));
#endif
  float graze = pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 3.0);
  irradiance *= 1.0 + uRim * graze;
  iblIrradiance = irradiance;
  irradiance = vec3(0.0);
`

// Thin sheets pass light from behind: the lit side glows through to the shaded one.
const TRANSLUCENT = /* glsl */ `
uniform float uThrough;
void RE_Direct_Thin(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
  RE_Direct_Physical(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  float back = saturate(dot(-geometryNormal, directLight.direction) * 0.85 + 0.15);
  vec3 through = pow(material.diffuseContribution, vec3(0.75));
  reflectedLight.directDiffuse += back * uThrough * directLight.color * through * RECIPROCAL_PI;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Thin
`

const CUT_VERTEX = /* glsl */ `
attribute float side;
varying float vSide;
varying float vRise;
`
const CUT_FRAGMENT = /* glsl */ `
uniform float uCut[4];
varying float vSide;
varying float vRise;
`

export interface Variant {
  /** Stronger rim, for the selected item. */
  hero?: boolean
  /** Belongs to a wall that can be cut away. Needs a \`side\` attribute. */
  cut?: boolean
  /** Lit by the light map only: walls, floor and ceiling. */
  shell?: boolean
  floor?: boolean
  vertexColors?: boolean
  sway?: boolean
}

const lookOf = (f: Finish, floor?: boolean): Look => (floor && FLOORS[f.kind as MaterialKind]) || LOOKS[f.kind]

/** Paint and dye colours, held below the reflectance real materials reach. */
function dye(hex: string) {
  return new Color(hex).multiplyScalar(theme.light.maxAlbedo)
}

/** Mean linear reflectance of a finish, for bounce light. */
export function albedo(f: Finish, floor = false): RGB {
  const look = lookOf(f, floor)
  const c = look.tint ? dye(f.color ?? look.tint) : new Color(look.mean ?? '#808080')
  return [c.r, c.g, c.b]
}

/** Floors are the largest textures by far, so only the one in use is kept. */
function dropFloor() {
  for (const [key, m] of cache)
    if (m.userData.floor) {
      dropSurface(m.userData.floor)
      m.dispose()
      cache.delete(key)
    }
}

let owner: WebGLRenderer | null = null
/** Materials belong to one renderer. A new one starts from scratch. */
export function claimMaterials(gl: WebGLRenderer) {
  if (owner && owner !== gl) {
    for (const m of cache.values()) m.dispose()
    cache.clear()
    resetSurfaces()
  }
  owner = gl
}

export function getMaterial(gl: WebGLRenderer, f: Finish, v: Variant = {}): Material {
  const key = [f.kind, f.color ?? '', v.hero, v.cut, v.shell, v.floor, v.vertexColors, v.sway].join('|')
  const hit = cache.get(key)
  if (hit) return hit

  const look = lookOf(f, v.floor)
  if (v.floor) dropFloor()

  if (f.kind === 'glow') {
    const m = new MeshBasicMaterial({ color: new Color(f.color ?? look.tint!).multiplyScalar(5) })
    cache.set(key, m)
    return m
  }

  const maps = look.spec ? bakeSurface(gl, look.spec) : null
  const m = new MeshStandardMaterial({
    color: look.tint ? dye(f.color ?? look.tint) : '#ffffff',
    map: maps?.map ?? null,
    normalMap: maps?.normalMap ?? null,
    roughness: look.spec ? 1 : (look.rough ?? 0.5),
    metalness: look.metal ?? 0,
    envMap: environment,
    vertexColors: !!v.vertexColors,
    side: look.translucent ? DoubleSide : FrontSide,
  })
  if (maps) m.normalScale.setScalar(look.relief ?? 1)
  if (v.floor) m.userData.floor = look.spec
  if (v.shell) {
    m.userData.shell = true
    m.lightMap = bake?.map ?? null
    m.lightMapIntensity = bake?.intensity ?? 1
  }
  if (look.opacity) {
    m.transparent = true
    m.opacity = look.opacity
    m.depthWrite = false
    m.envMapIntensity = 3
  }
  if (f.kind === 'shade') {
    const [r, g, b] = kelvin(theme.light.lamp.kelvin)
    m.emissive.setRGB(r, g, b)
    m.emissiveMap = maps!.map
    m.emissiveIntensity = 1.9
  }

  const uniforms = {
    ...roomUniforms,
    uRim: { value: (look.rim ?? 0) * 1.4 + (v.hero ? 0.9 : 0) },
    uThrough: { value: look.translucent ?? 0 },
  }
  const thin = !!look.translucent

  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    let vs = shader.vertexShader
    let fs = shader.fragmentShader

    fs = once(fs, '#include <map_fragment>', MAP)
    fs = once(fs, '#include <roughnessmap_fragment>', ROUGHNESS)
    fs = once(fs, '#include <normal_fragment_maps>', RELIEF)
    fs = once(fs, '#include <aomap_fragment>', OCCLUSION)
    fs = once(fs, '#include <envmap_physical_pars_fragment>', PARS + ENV_PARS)
    fs = once(fs, '#include <lights_fragment_maps>', LIGHT_MAPS)
    if (thin)
      fs = once(fs, '#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${TRANSLUCENT}`)
    if (v.shell) {
      fs = once(fs, '#include <lights_physical_pars_fragment>', '#include <lights_physical_pars_fragment>\n#undef RE_Direct')
    }
    if (v.cut) {
      vs = once(vs, '#include <common>', `#include <common>\n${CUT_VERTEX}`)
      vs = once(vs, '#include <begin_vertex>', '#include <begin_vertex>\nvSide = side; vRise = (modelMatrix * vec4(position, 1.0)).y;')
      fs = once(fs, '#include <common>', `#include <common>\n${CUT_FRAGMENT}`)
      fs = once(fs, '#include <clipping_planes_fragment>', 'if (vRise > uCut[int(vSide + 0.5)]) discard;')
    }
    if (v.sway) {
      vs = once(vs, '#include <common>', `#include <common>\n${SWAY}`)
      vs = once(vs, '#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvec3 swung = sway(position, objectNormal);')
      vs = once(vs, '#include <begin_vertex>', '#include <begin_vertex>\ntransformed = swung;')
    }
    if (thin) fs = `#define TRANSLUCENT\n${fs}`
    shader.vertexShader = vs
    shader.fragmentShader = fs
  }
  m.customProgramCacheKey = () => `room|${thin}|${!!v.shell}|${!!v.cut}|${!!v.sway}`
  cache.set(key, m)
  return m
}

/**
 * Hanging cloth: pinned at the rail, free at the hem. The hem lags the top by a
 * travelling wave and the cloth shortens as it swings, so it reads as a pendulum
 * with weight instead of a flag.
 */
const SWAY = /* glsl */ `
attribute vec2 hang; // x: distance below the rail 0..1, y: position along the rail in metres
attribute vec3 inward;
uniform float uTime, uWind;
vec3 sway(vec3 p, inout vec3 n) {
  float free = hang.x * hang.x;
  float phase = uTime * 2.1 - hang.x * 1.9 + hang.y * 0.9;
  float swing = uWind * free * (0.55 + 0.45 * sin(phase) + 0.16 * sin(phase * 2.3 + hang.y * 4.0));
  float ripple = uWind * hang.x * 0.018 * sin(hang.y * 26.0 - uTime * 4.2 + hang.x * 5.0);
  n = normalize(n - inward * dot(n, inward) * 0.0 + vec3(0.0, uWind * hang.x * 0.9 * dot(n, inward), 0.0));
  return p + inward * (swing * 0.2 + ripple) + vec3(0.0, swing * swing * 0.05, 0.0);
}
`

/** Finishes a user can lay on the floor. */
export const FLOOR_KINDS = Object.keys(FLOORS) as MaterialKind[]
