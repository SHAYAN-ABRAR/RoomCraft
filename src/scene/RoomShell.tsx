import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { Color, DoubleSide, Mesh, MeshBasicMaterial, ShaderMaterial, Vector2, type BufferGeometry, type Group, type Intersection, type Material, type Raycaster } from 'three'
import type { Opening, Room } from '@/lib/types'
import { useDesignStore } from '@/store/useDesignStore'
import { theme } from '@/theme'
import type { Engine } from './engine'
import { creases, flat, LINES } from './flat'
import { fixed } from './interact'
import { SKY_GLSL, SIDES, add, wallPlane } from './light'
import { getMaterial, roomUniforms } from './materials'
import { CURB, type Shell } from './shell'

const noRay = () => null

/* ----------------------------------------------------------------------------
   Draws the room. Walls between the camera and the room sink to a low curb and
   are capped in solid section, the way an architect's model is cut.
---------------------------------------------------------------------------- */

const SKY_VERTEX = /* glsl */ `
attribute float side;
varying float vSide;
varying vec3 vPos;
void main() {
  vSide = side; vPos = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`

const CAP_VERTEX = /* glsl */ `
attribute float side;
attribute vec2 gap;
uniform float uCut[4];
uniform float uTop;
void main() {
  float y = min(uCut[int(side + 0.5)], uTop);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position.x, y, position.z, 1.0);
  if (y > gap.x + 0.001 && y < gap.y - 0.001) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`

/** Where the mouse finds a door or window, for as long as its wall stands. */
function Handle({ o, room }: { o: Opening; room: Room }) {
  const { o: corner, u, n } = wallPlane(room, o.wall)
  const [x, , z] = add(add(corner, u, o.offset), n, -room.wallThickness / 2)
  const over = (on: boolean) => (e: ThreeEvent<PointerEvent>) => {
    if (fixed()) return
    e.stopPropagation()
    useDesignStore.getState().hover(on ? o.id : null)
  }
  return (
    <mesh
      visible={false}
      material={LINES.fill}
      position={[x, o.sill + o.height / 2, z]}
      rotation-y={u[2] ? Math.PI / 2 : 0}
      raycast={function (this: Mesh, ray: Raycaster, hits: Intersection[]) {
        if (roomUniforms.uCut.value[SIDES.indexOf(o.wall)] > room.height) Mesh.prototype.raycast.call(this, ray, hits)
      }}
      onPointerOver={over(true)}
      onPointerOut={over(false)}
      // On release, so that turning the view can start on a window too, and only with nothing standing in front.
      onClick={(e) => !fixed() && e.delta <= 2 && e.intersections[0].eventObject === e.eventObject && useDesignStore.getState().select(o.id)}
    >
      <boxGeometry args={[o.width, o.height, room.wallThickness]} />
    </mesh>
  )
}

export function RoomShell({ room, shell, engine }: { room: Room; shell: Shell; engine: Engine }) {
  const gl = useThree((s) => s.gl)
  const camera = useThree((s) => s.camera)
  const group = useRef<Group>(null)
  const lines = useDesignStore((s) => s.renderStyle === 'wireframe')

  const ink = useMemo(() => (lines ? [shell.walls, shell.solid, ...shell.trim.map((m) => m.geometry)].map(creases) : []), [lines, shell])
  useEffect(() => () => ink.forEach((g) => g?.dispose()), [ink])

  const own = useMemo(() => {
    const shared = { uUnexpose: roomUniforms.uUnexpose, uCut: roomUniforms.uCut }
    const solid = flat(theme.stage.section, { shaded: true, cut: true })
    const cap = new ShaderMaterial({
      uniforms: { ...shared, uColor: { value: new Color(theme.stage.cap) }, uTop: { value: 1 } },
      vertexShader: CAP_VERTEX,
      fragmentShader: 'uniform vec3 uColor; uniform float uUnexpose; void main() { gl_FragColor = vec4(uColor * uUnexpose, 1.0); }',
      side: DoubleSide,
    })
    const sky = new ShaderMaterial({
      uniforms: shared,
      vertexShader: SKY_VERTEX,
      fragmentShader: /* glsl */ `
        uniform float uCut[4]; varying float vSide; varying vec3 vPos;
        ${SKY_GLSL}
        void main() {
          if (vPos.y > uCut[int(vSide + 0.5)]) discard;
          vec3 d = normalize(vPos - cameraPosition);
          gl_FragColor = vec4(sky(d), 1.0);
        }`,
    })
    const ground = new ShaderMaterial({
      uniforms: {
        ...shared,
        uGround: { value: new Color(theme.stage.ground) },
        uBack: { value: new Color(theme.stage.background) },
        uHalf: { value: new Vector2() },
      },
      vertexShader: 'varying vec3 vPos; varying vec2 vLocal; void main() { vLocal = position.xy; vec4 w = modelMatrix * vec4(position, 1.0); vPos = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      // Contact darkening under the slab, then exponential fog out to the backdrop.
      fragmentShader: /* glsl */ `
        uniform vec3 uGround, uBack; uniform vec2 uHalf; uniform float uUnexpose;
        varying vec3 vPos; varying vec2 vLocal;
        void main() {
          vec2 q = abs(vLocal) - uHalf;
          float away = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
          float contact = 1.0 - 0.8 * exp(-max(away, 0.0) * 2.4);
          float d = length(vPos - cameraPosition) * ${theme.stage.fog.toFixed(3)};
          vec3 c = mix(uBack, uGround * contact, exp(-d * d));
          gl_FragColor = vec4(c * uUnexpose, 1.0);
        }`,
    })
    const blocker = new MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: DoubleSide })
    return { solid, cap, sky, ground, blocker }
  }, [])
  useEffect(() => () => Object.values(own).forEach((m: Material) => m.dispose()), [own])

  own.cap.uniforms.uTop.value = room.height
  own.ground.uniforms.uHalf.value.set(room.width / 2 + room.wallThickness, room.length / 2 + room.wallThickness)

  const wall = getMaterial(gl, { kind: 'paint', color: room.wallColor }, { shell: true, cut: true })
  const ceiling = getMaterial(gl, { kind: 'paint', color: '#ffffff' }, { shell: true })
  const floor = getMaterial(gl, { kind: room.floorMaterial }, { shell: true, floor: true })
  const cloth = getMaterial(gl, { kind: 'sheer' }, { cut: true, sway: true })

  useLayoutEffect(() => {
    engine.resolve.plain = lines
    engine.admit(group.current!)
    engine.touch()
  })

  // Sink the walls the camera is looking over; raise them again as it comes round.
  useFrame((_, dt) => {
    const { view, renderStyle } = useDesignStore.getState()
    const cut = roomUniforms.uCut.value
    const full = room.height + 0.02
    let moving = false
    SIDES.forEach((side, i) => {
      const { o, n } = wallPlane(room, side)
      const outside = (camera.position.x - o[0]) * n[0] + (camera.position.z - o[2]) * n[2] < 0
      const want = view === 'firstPerson' ? full : renderStyle === 'section' || outside ? CURB : full
      if (Math.abs(cut[i] - want) < 0.002 || cut[i] > 50) cut[i] = want
      else {
        cut[i] += (want - cut[i]) * (1 - Math.exp(-dt * 11))
        moving = true
      }
    })
    // No air above the walls: light shafts hanging over a cut-away room look like ghosts.
    engine.resolve.uniforms.uMax.value.y = Math.min(room.height, Math.max(...cut))
    if (moving) engine.touch()
  }, -2)

  const part = (geometry: BufferGeometry, material: Material, shadow = false) => (
    <mesh geometry={geometry} material={material} raycast={noRay} receiveShadow={shadow} frustumCulled={false} />
  )

  return (
    <group ref={group}>
      {part(shell.floor, lines ? LINES.wall : floor)}
      {!lines && part(shell.ceiling, ceiling)}
      {part(shell.walls, lines ? LINES.wall : wall)}
      {part(shell.solid, own.solid)}
      {part(shell.caps, own.cap)}
      {shell.sky && !lines && part(shell.sky, own.sky)}
      {shell.curtains && !lines && part(shell.curtains, cloth, true)}
      {shell.trim.map((m) => (
        <mesh
          key={`${m.finish.kind}${m.finish.color ?? ''}`}
          geometry={m.geometry}
          material={lines ? LINES.wall : getMaterial(gl, m.finish, { cut: true })}
          raycast={noRay}
          receiveShadow
        />
      ))}
      {ink.map((g, i) => g && <lineSegments key={i} geometry={g} material={LINES.wallInk} raycast={noRay} frustumCulled={false} />)}
      {room.openings.map((o) => (
        <Handle key={o.id} o={o} room={room} />
      ))}
      <mesh geometry={shell.sunCaster} material={own.blocker} castShadow raycast={noRay} frustumCulled={false} />
      <mesh material={own.ground} rotation-x={-Math.PI / 2} position={[room.width / 2, -0.161, room.length / 2]} raycast={noRay}>
        <planeGeometry args={[90, 90]} />
      </mesh>
    </group>
  )
}
