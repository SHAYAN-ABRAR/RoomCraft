import { BufferAttribute, Color, DoubleSide, EdgesGeometry, ShaderMaterial, type BufferGeometry } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { theme } from '@/theme'
import type { Built } from './furniture'
import { roomUniforms } from './materials'
import { withSide } from './shell'

/* ----------------------------------------------------------------------------
   Unlit materials. Their colours are chosen on screen, so they cancel the
   exposure. Used for cut walls, the backdrop and the line drawing.
---------------------------------------------------------------------------- */

const VERTEX = /* glsl */ `
attribute float side;
varying float vSide;
varying vec3 vPos;
varying vec3 vN;
void main() {
  vSide = side; vPos = (modelMatrix * vec4(position, 1.0)).xyz; vN = normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`

/** One flat colour. Parts of a wall that is cut away vanish with it; furniture has no wall, so nothing is cut. */
export function flat(hex: string, o: { shaded?: boolean; cut?: boolean; behind?: boolean } = {}) {
  return new ShaderMaterial({
    uniforms: { uCut: roomUniforms.uCut, uUnexpose: roomUniforms.uUnexpose, uColor: { value: new Color(hex) } },
    vertexShader: VERTEX,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uUnexpose; uniform float uCut[4];
      varying float vSide; varying vec3 vPos; varying vec3 vN;
      void main() {
        ${o.cut ? 'int s = int(vSide + 0.5); if (s < 4 && vPos.y > uCut[s]) discard;' : ''}
        gl_FragColor = vec4(uColor * ${o.shaded ? '(0.75 + 0.25 * abs(vN.x))' : '1.0'} * uUnexpose, 1.0);
      }`,
    // Fills sit a hair behind their own outline.
    polygonOffset: !!o.behind,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  })
}

const { line } = theme.stage
export const LINES = {
  fill: flat(line.fill, { behind: true }),
  ink: flat(line.ink),
  hero: flat(line.hero),
  wall: Object.assign(flat(line.wall, { cut: true, behind: true }), { side: DoubleSide }),
  wallInk: flat(line.wallInk, { cut: true }),
}

/** Crease lines of a piece of furniture, with the strokes its builder added. */
export function drawing({ caster, strokes }: Built): BufferGeometry {
  const g = new EdgesGeometry(caster, 12)
  const edges = g.getAttribute('position').array
  const all = new Float32Array(edges.length + strokes.length)
  all.set(edges)
  all.set(strokes, edges.length)
  return g.setAttribute('position', new BufferAttribute(all, 3))
}

/** Crease lines of a mesh whose vertices know which wall they belong to. */
export function creases(g: BufferGeometry): BufferGeometry | null {
  const side = g.getAttribute('side')
  const index = g.getIndex()!
  const parts = [0, 1, 2, 3, 4].flatMap((s) => {
    const own: number[] = []
    for (let i = 0; i < index.count; i += 3) if (side.getX(index.getX(i)) === s) own.push(index.getX(i), index.getX(i + 1), index.getX(i + 2))
    if (!own.length) return []
    const part = g.clone().setIndex(own)
    return [withSide(new EdgesGeometry(part, 20), s)]
  })
  return parts.length ? mergeGeometries(parts) : null
}
