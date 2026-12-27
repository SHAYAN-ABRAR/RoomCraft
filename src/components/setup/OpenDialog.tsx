import { useState } from 'react'
import { decodeDesign, readDesign } from '@/lib/share'
import { resumePersistence, useDesignStore } from '@/store/useDesignStore'
import { Button, Dialog } from '@/components/ui/controls'

/** Open a design from a share link or a saved file. */
export function OpenDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const load = (d: ReturnType<typeof readDesign>, problem: string) => {
    if (!d) return setError(problem)
    resumePersistence()
    useDesignStore.getState().loadDesign(d.room, d.furniture)
    onClose()
  }
  const fromFile = async (file: File | undefined) => {
    if (!file) return
    let data: unknown = null
    try {
      data = JSON.parse(await file.text())
    } catch {
      // Falls through to the message below.
    }
    load(readDesign(data), `${file.name} is not a RoomCraft design file.`)
  }
  return (
    <Dialog title="Open a design" open={open} onClose={onClose}>
      <form
        className="p-4"
        onSubmit={(e) => {
          e.preventDefault()
          load(decodeDesign(text), 'That is not a complete share link. Copy the whole link, including everything after the # sign.')
        }}
      >
        <label className="mb-1.5 block text-ink-2" htmlFor="open-link">
          Share link
        </label>
        <div className="flex gap-2">
          <input id="open-link" value={text} onChange={(e) => { setText(e.target.value); setError('') }} className="h-row min-w-0 flex-1 rounded-sm bg-well px-2 font-mono text-sm" />
          <Button type="submit" look="main" disabled={!text.trim()}>
            Open
          </Button>
        </div>
        <label className="mt-4 mb-1.5 block text-ink-2" htmlFor="open-file">
          Design file
        </label>
        <input id="open-file" type="file" accept=".json,application/json" onChange={(e) => fromFile(e.target.files?.[0])} className="block w-full text-sm text-ink-2 file:mr-3 file:h-row file:rounded-sm file:border file:border-line file:bg-raised file:px-2.5 file:text-ink" />
        <p role="alert" className="mt-3 min-h-5 text-sm text-bad">
          {error}
        </p>
      </form>
    </Dialog>
  )
}
