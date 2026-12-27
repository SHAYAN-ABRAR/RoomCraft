import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Bloom, EffectComposer, Noise, ToneMapping, Vignette } from '@react-three/postprocessing'
import { BlendFunction, ToneMappingMode } from 'postprocessing'
import { PCFShadowMap, WebGLRenderer, type PerspectiveCamera } from 'three'
import type { EffectComposer as Composer } from 'postprocessing'
import type { Room } from '@/lib/types'
import { sceneItems, useDesignStore } from '@/store/useDesignStore'
import { theme } from '@/theme'
import { CameraRig } from './CameraRig'
import { Engine } from './engine'
import { releaseUnused } from './furniture'
import type { View } from './interact'
import { Items } from './Items'
import { RoomShell } from './RoomShell'
import { buildShell } from './shell'
import { useStage } from './stage'

function Stage({ room }: { room: Room }) {
  const { gl, scene, camera, controls, invalidate } = useThree()
  const items = useDesignStore(sceneItems)
  const cursor = useDesignStore(({ hoveredId, furniture }) => {
    const piece = furniture.find((f) => f.id === hoveredId)
    return piece ? (piece.locked ? 'default' : 'grab') : hoveredId ? 'pointer' : ''
  })
  useEffect(() => void (gl.domElement.style.cursor = cursor), [gl, cursor])
  const [engine] = useState(() => new Engine(gl, scene, camera as PerspectiveCamera, invalidate))
  const loaded = useStage((s) => s.loaded === 1)

  // Only what shapes the walls. Paint and floor changes swap a material, not geometry.
  const { width, length, height, wallThickness, openings, wallColor, floorMaterial } = room
  const shell = useMemo(
    () => buildShell({ width, length, height, wallThickness, openings } as Room, { kind: 'paint', color: wallColor }),
    [width, length, height, wallThickness, openings, wallColor],
  )
  useEffect(() => {
    engine.setLayout(room, items, shell)
    releaseUnused(items)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, items, shell, floorMaterial])

  // React may unmount and remount at once while developing; only a real goodbye frees the engine.
  const bin = useRef(0)
  useEffect(() => {
    clearTimeout(bin.current)
    engine.onProgress = (share) => useStage.setState({ loaded: share })
    engine.onTelemetry = (telemetry) => useStage.setState({ telemetry })
    // With shaders already cached, loading can finish before this effect runs.
    engine.onProgress(engine.loaded ? 1 : 0)
    return () => {
      useStage.setState({ view: null, loaded: 0, telemetry: null })
      bin.current = window.setTimeout(() => engine.dispose())
    }
  }, [engine])
  useEffect(() => {
    useStage.setState({ view: { engine, camera: camera as PerspectiveCamera, canvas: gl.domElement, controls: controls as View['controls'] } })
  }, [engine, camera, gl, controls])

  // Stable, or every render would detach the composer for a moment.
  const attach = useCallback((c: Composer | null) => engine.attach(c), [engine])

  useFrame((_, dt) => engine.begin(dt), 0)
  useFrame(() => engine.end(), 2)

  return (
    <>
      <primitive object={engine.sun} />
      <primitive object={engine.sun.target} />
      <CameraRig room={room} engine={engine} />
      <RoomShell room={room} shell={shell} engine={engine} />
      <Items engine={engine} />
      {/* No multisampling: on integrated graphics it doubles the cost of a frame. The resolve pass smooths edges over time instead. */}
      <EffectComposer ref={attach} enabled={loaded} multisampling={0}>
        <primitive object={engine.resolve} />
        <Bloom mipmapBlur luminanceThreshold={theme.post.bloom.threshold} luminanceSmoothing={theme.post.bloom.smoothing} intensity={theme.post.bloom.intensity} />
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
        <Vignette darkness={theme.post.vignette} offset={0.3} />
        <Noise premultiply blendFunction={BlendFunction.ADD} opacity={theme.post.grain} />
      </EffectComposer>
    </>
  )
}

/** Sharp on dense screens, without asking a 4K panel's worth of pixels from a small graphics chip. */
const density = () => Math.min(devicePixelRatio, 1.5, Math.sqrt(4.2e6 / (innerWidth * innerHeight * 0.7)))

/** `hidden` stops all drawing, for when the floor plan is in front. Loading carries on. */
export function RoomCanvas({ room, hidden, onLost }: { room: Room; hidden: boolean; onLost: () => void }) {
  const loaded = useStage((s) => s.loaded === 1)
  return (
    <Canvas
      // A canvas that React has taken off the page is let go of the same way, and means nothing.
      onCreated={({ gl: { domElement: c } }) => c.addEventListener('webglcontextlost', () => c.isConnected && onLost())}
      frameloop={hidden && loaded ? 'never' : 'demand'}
      shadows={{ enabled: true, type: PCFShadowMap }}
      dpr={density()}
      gl={(defaults) => {
        try {
          return new WebGLRenderer({ ...defaults, antialias: false, stencil: false, powerPreference: 'high-performance' })
        } catch (e) {
          // Nobody else catches this one: it happens outside React.
          onLost()
          throw e
        }
      }}
      camera={{ fov: theme.camera.fov, near: 0.1, far: 90 }}
      onPointerMissed={(e) => {
        if (e.button === 0 && e.type === 'click') useDesignStore.getState().select(null)
      }}
    >
      <color attach="background" args={[theme.stage.background]} />
      <Stage room={room} />
    </Canvas>
  )
}
