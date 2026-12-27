import { useRef, useState } from 'react'
import { buildViewLink } from '@/lib/share'
import { useDesignStore } from '@/store/useDesignStore'
import { Button, Dialog } from '@/components/ui/controls'

export function ShareDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog title="Share this room" open={open} onClose={onClose}>
      <Link />
    </Dialog>
  )
}

function Link() {
  const { room, furniture } = useDesignStore.getState()
  const [link] = useState(() => buildViewLink(room!, furniture))
  const [note, setNote] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setNote('Copied')
    } catch {
      // Some browsers only allow this on secure pages.
      field.current!.select()
      setNote('Press Ctrl+C to copy the selected link')
    }
  }
  return (
    <div className="p-4">
      <p className="mb-3 text-ink-2">Anyone with this link can look around the room and edit a copy of their own. The design is inside the link itself: nothing is uploaded, and later changes need a new link.</p>
      <div className="flex gap-2">
        <input ref={field} readOnly aria-label="Link" value={link} onFocus={(e) => e.currentTarget.select()} className="h-row min-w-0 flex-1 rounded-sm bg-well px-2 font-mono text-sm text-ink-2" />
        <Button look="main" onClick={copy}>
          Copy link
        </Button>
      </div>
      <p role="status" className="mt-2 h-5 text-sm text-ink-2">
        {note}
      </p>
    </div>
  )
}
