import { useEffect, useRef, useState, type PointerEvent } from 'react'
import type { Unit } from '@/lib/types'
import { scaleTrace } from '@/lib/geometry'
import { formatLength } from '@/lib/units'
import { clamp } from '@/lib/utils'
import { Button, Dialog, LengthField, Segmented } from '@/components/ui/controls'

interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** Read a room's size off a picture of its plan: draw a box over the room, say how long one side really is. */
export function TracePlan({ file, unit, onClose, onDone }: { file: File | null; unit: Unit; onClose: () => void; onDone: (size: { width: number; length: number }) => void }) {
  return (
    <Dialog title="Trace a floor plan" open={!!file} onClose={onClose} className="w-[min(94vw,860px)]">
      {file && <Tracer file={file} unit={unit} onDone={onDone} />}
    </Dialog>
  )
}

function Tracer({ file, unit, onDone }: { file: File; unit: Unit; onDone: (size: { width: number; length: number }) => void }) {
  const [url, setUrl] = useState('')
  const [broken, setBroken] = useState(false)
  const [box, setBox] = useState<Box | null>(null)
  const [side, setSide] = useState<'width' | 'length'>('width')
  const [real, setReal] = useState(4)
  const pic = useRef<HTMLDivElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    const u = URL.createObjectURL(file)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [file])

  const at = (e: PointerEvent) => {
    const r = pic.current!.getBoundingClientRect()
    return { x: clamp(e.clientX - r.left, 0, r.width), y: clamp(e.clientY - r.top, 0, r.height) }
  }
  const drag = (e: PointerEvent) => {
    if (!start.current) return
    const a = start.current, b = at(e)
    setBox({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) })
  }

  const drawn = box && box.w > 12 && box.h > 12 ? box : null
  const size = drawn && scaleTrace(drawn, side, real)
  const fits = size && Math.min(size.width, size.length) >= 1.5 && Math.max(size.width, size.length) <= 12

  return (
    <>
      <div className="grid max-h-[62dvh] place-items-center overflow-auto bg-well p-4">
        {broken ? (
          <p className="py-16 text-ink-2">This file could not be opened as a picture. Try a PNG or JPG.</p>
        ) : (
          <div
            ref={pic}
            className="relative cursor-crosshair touch-none select-none"
            onPointerDown={(e) => {
              start.current = at(e)
              setBox(null)
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={drag}
            onPointerUp={() => (start.current = null)}
            onPointerCancel={() => (start.current = null)}
          >
            {url && <img src={url} alt="Your floor plan" draggable={false} onError={() => setBroken(true)} className="block max-h-[56dvh] max-w-full" />}
            {box && <span className="absolute border-2 border-tape bg-tape/15 outline outline-[#161616]" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-line p-4">
        {drawn ? (
          <>
            <span className="text-ink-2">How long is one side really?</span>
            <Segmented
              label="Side you know"
              value={side}
              options={[
                { value: 'width', label: 'Across' },
                { value: 'length', label: 'Down' },
              ]}
              onChange={setSide}
            />
            <LengthField label="Real length" value={real} min={1} max={12} unit={unit} onChange={setReal} className="w-24" />
            <span className="font-mono text-sm text-ink">{size && `${formatLength(size.width, unit)} × ${formatLength(size.length, unit)}`}</span>
          </>
        ) : (
          <span className="text-ink-2">Drag a box over the room, from inner wall to inner wall.</span>
        )}
        <Button look="main" className="ml-auto" disabled={!fits} onClick={() => size && onDone(size)}>
          Use this size
        </Button>
        {size && !fits && <p className="w-full text-sm text-warn">Rooms can be {formatLength(1.5, unit)} to {formatLength(12, unit)} on a side. Check the length you typed.</p>}
      </div>
    </>
  )
}
