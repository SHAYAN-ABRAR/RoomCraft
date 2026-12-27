/* ----------------------------------------------------------------------------
   Scene tokens. Everything that decides how a room is lit, framed and graded
   lives here, so the look cannot drift between components.
   UI colour, type and spacing tokens live in globals.css.
---------------------------------------------------------------------------- */

export type RGB = [number, number, number]

export const theme = {
  /** One locked light rig: late sun through the main window, cool sky fill, warm lamps. */
  light: {
    sun: { kelvin: 4300, irradiance: 9, elevation: 36, lateral: 27, angularRadius: 1.1 },
    /** Linear radiance seen through a window, by direction. */
    sky: {
      zenith: [1.55, 2.25, 3.6] as RGB,
      horizon: [3.1, 3.3, 3.5] as RGB,
      ground: [1.25, 1.22, 1.05] as RGB,
    },
    /** Rooms without a window get an overhead softbox instead of going black. */
    softbox: { kelvin: 5600, radiance: 1.5 },
    lamp: { kelvin: 2850, flux: 7 },
    /** Share of light that single glazing lets through. */
    glazing: 0.86,
    /** Even light added everywhere, as a share of the mean, so pieces in deep shade can still be read. */
    fill: 0.14,
    /** Reflectance ceiling. Real white paint is about 0.8; higher makes bounce light run away. */
    maxAlbedo: 0.8,
  },

  camera: {
    /** Vertical field of view in degrees, close to a 65 mm lens. Never changes in the 3D view. */
    fov: 32,
    elevation: 34,
    /** Offset from the room diagonal, in degrees. */
    azimuth: 39,
    /** Share of the viewport the room may fill. */
    fill: 0.9,
    walkFov: 62,
    eyeHeight: 1.6,
  },

  post: {
    /** Mean surface irradiance after exposure. */
    key: 1.9,
    bloom: { threshold: 1.35, smoothing: 0.4, intensity: 0.32 },
    /** Lens aperture radius in metres. Small on purpose: depth of field should be felt, not seen. */
    aperture: 0.016,
    grain: 0.05,
    vignette: 0.32,
    /** Scattering density of the air inside the room, per metre. */
    haze: 0.03,
    /** How much of it shows outside the sun shafts. Clean indoor air adds next to nothing. */
    air: 0.5,
    /** Contact shading: reach in metres, and strength. */
    ao: { radius: 0.4, intensity: 1.1 },
  },

  stage: {
    background: '#1b1b1b',
    ground: '#262626',
    /** Cut faces of walls and slab, drawn solid like a section drawing. */
    section: '#0d0d0d',
    /** Tops of cut walls, a step lighter so the outline of the room reads. */
    cap: '#3a3a3a',
    fog: 0.045,
    /** The line drawing. */
    line: { fill: '#191919', wall: '#202020', wallInk: '#6e6e6e', ink: '#b9b9b9', hero: '#f3c12f' },
  },

  /** The floor plan drawing: on screen, and as exported. */
  plan: {
    screen: { '--paper': '#1b1b1b', '--floor': '#232323', '--wall': '#c9c9c9', '--ink': '#c9c9c9', '--faint': '#8c8c8c', '--mark': '#f3c12f', '--bad': '#ee6352' },
    sheet: { '--paper': '#ffffff', '--floor': '#ffffff', '--wall': '#1a1a1a', '--ink': '#1a1a1a', '--faint': '#6a6a6a', '--mark': '#1a1a1a', '--bad': '#c22f1f' },
  },

  /** Seconds, unless noted. */
  motion: {
    view: 0.9,
    /** Metres an item falls when it is placed. */
    drop: 0.28,
    /** Metres an item lifts while dragged. */
    lift: 0.035,
    /** Seconds for a draught in the curtains to die down. */
    draught: 1.5,
  },
} as const

/** Black-body colour as linear sRGB, normalised so the brightest channel is 1. */
export function kelvin(k: number): RGB {
  // CIE daylight / Planckian locus fit (Kim et al.), then xyY to linear sRGB.
  const t = 1000 / k
  const x =
    k <= 4000
      ? -0.2661239 * t ** 3 - 0.2343589 * t ** 2 + 0.8776956 * t + 0.17991
      : -3.0258469 * t ** 3 + 2.1070379 * t ** 2 + 0.2226347 * t + 0.24039
  const y =
    k <= 2222
      ? -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683
      : k <= 4000
        ? -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867
        : 3.081758 * x ** 3 - 5.8733867 * x ** 2 + 3.75112997 * x - 0.37001483
  const X = x / y
  const Z = (1 - x - y) / y
  const rgb: RGB = [
    3.2404542 * X - 1.5371385 - 0.4985314 * Z,
    -0.969266 * X + 1.8760108 + 0.041556 * Z,
    0.0556434 * X - 0.2040259 + 1.0572252 * Z,
  ]
  const peak = Math.max(...rgb)
  return rgb.map((c) => Math.max(0, c / peak)) as RGB
}
