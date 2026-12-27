import { useEffect, useState, type FormEvent } from 'react'
import { CornerDownLeft, Square } from 'lucide-react'
import { AI_MODEL_LABEL, chatWithAI, probeAI } from '@/ai/ollama'
import { executeActions } from '@/ai/execute'
import { asOneStep, useDesignStore } from '@/store/useDesignStore'
import { Button, IconButton } from '@/components/ui/controls'

/** Each of these works even without the model. */
const EXAMPLES = ['Add a walnut desk 1.6 m wide', 'Make the room Scandinavian', 'Change everything to oak']

function describeRoom(): string {
  const { room, furniture, analysis, selectedId } = useDesignStore.getState()
  if (!room) return ''
  const picked = furniture.find((f) => f.id === selectedId)
  return `Room is ${room.width.toFixed(2)}m wide × ${room.length.toFixed(2)}m long, ceiling ${room.height}m. In the room: ${furniture.map((f) => f.name).join(', ') || 'nothing yet'}. Selected: ${picked?.name ?? 'nothing'}. Free floor: ${analysis.freePct}%.`
}

interface Answer {
  text: string
  /** The undo step this answer made, if it changed the design. */
  step?: object
}

export function CommandLine() {
  const [text, setText] = useState('')
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [busy, setBusy] = useState<AbortController | null>(null)
  const [online, setOnline] = useState<boolean | null>(null)
  const undoable = useDesignStore((s) => !!answer?.step && s.past.at(-1) === answer.step)

  useEffect(() => {
    // Generous, because a sleeping server can take a few seconds to answer.
    probeAI(AbortSignal.timeout(6000)).then(setOnline)
  }, [])

  const send = async (request: string) => {
    if (!request.trim() || busy) return
    const stop = new AbortController()
    setBusy(stop)
    setAnswer(null)
    const { reply, actions, fromModel } = await chatWithAI(request.trim(), describeRoom(), useDesignStore.getState().unit, AbortSignal.any([stop.signal, AbortSignal.timeout(60_000)]))
    setBusy(null)
    if (stop.signal.aborted) return
    setOnline(fromModel)
    // Looking around is not a change, so it leaves no undo step.
    const edits = actions.some((a) => a.type !== 'view')
    const done = edits ? asOneStep(() => executeActions(actions)) : executeActions(actions)
    setAnswer({
      text: actions.length && !done ? 'Nothing changed: there is no such piece in the room.' : reply,
      step: edits && done ? useDesignStore.getState().past.at(-1) : undefined,
    })
    setText('')
  }

  return (
    <form
      className="shrink-0 bg-panel"
      onSubmit={(e: FormEvent) => {
        e.preventDefault()
        send(text)
      }}
    >
      <div className="flex h-8 items-center gap-1 overflow-x-auto px-3 text-sm [@media(max-height:500px)]:h-auto" aria-live="polite">
        {busy ? (
          <span className="text-ink-2">Working on it…</span>
        ) : answer ? (
          <>
            <span className="truncate text-ink-2" title={answer.text}>
              {answer.text}
            </span>
            {undoable && (
              <button type="button" className="ml-2 shrink-0 text-ink underline underline-offset-2" onClick={() => useDesignStore.getState().undo()}>
                Undo
              </button>
            )}
          </>
        ) : (
          <div className="contents [@media(max-height:500px)]:hidden">
            <span className="shrink-0 text-ink-3">Try</span>
            {EXAMPLES.map((e) => (
              <button key={e} type="button" className="shrink-0 px-1.5 text-ink-2 hover:text-ink" onClick={() => send(e)}>
                {e}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="flex items-center gap-2 border-t border-line px-3 py-1.5 focus-within:border-tape">
        <input
          id="command"
          aria-label="Tell the assistant what to change"
          value={text}
          disabled={!!busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.blur()}
          placeholder="Say what to change"
          autoComplete="off"
          className="h-row min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink-3"
        />
        {online !== null && (
          <span className="shrink-0 font-mono text-xs text-ink-3 max-sm:hidden" title={online ? undefined : 'The language model cannot be reached. Short requests that name a piece still work.'}>
            {online ? AI_MODEL_LABEL : 'Model offline, simple requests only'}
          </span>
        )}
        {busy ? (
          <IconButton label="Stop" onClick={() => { busy.abort(); setBusy(null) }}>
            <Square />
          </IconButton>
        ) : (
          <Button type="submit" look="quiet" disabled={!text.trim()} aria-label="Send" title="Send (Enter)" className="w-row px-0">
            <CornerDownLeft className="size-4" />
          </Button>
        )}
      </div>
    </form>
  )
}
