import { Check, CircleAlert, TriangleAlert } from 'lucide-react'
import { formatArea, formatLength, formatVolume } from '@/lib/units'
import { useInsights } from '@/hooks/useInsights'
import { useDesignStore } from '@/store/useDesignStore'
import { Section } from '@/components/ui/controls'

const MARK = { good: <Check className="text-ok" />, warn: <TriangleAlert className="text-warn" />, bad: <CircleAlert className="text-bad" /> }

/** What the room measures up to, shown while nothing is selected. */
export function Report() {
  const a = useDesignStore((s) => s.analysis)
  const unit = useDesignStore((s) => s.unit)
  const select = useDesignStore((s) => s.select)
  const insights = useInsights()
  const facts = [
    ['Floor area', formatArea(a.floorArea, unit)],
    ['Under furniture', formatArea(a.occupiedArea, unit)],
    ['Largest clear square', `${formatLength(a.walkway, unit)} wide`],
    ['Storage volume', formatVolume(a.storageVolume, unit)],
  ]
  return (
    <>
      <Section title="Floor space">
        <p className="mb-2 flex items-baseline justify-between">
          <span className="font-mono text-lg">{formatArea(a.freeArea, unit)}</span>
          <span className="text-sm text-ink-2">clear, {Math.round(a.freePct)}% of the floor</span>
        </p>
        <div className="mb-3 flex h-1.5 bg-well" aria-hidden>
          <span className="bg-ink-2" style={{ width: `${a.freePct}%` }} />
        </div>
        <dl className="space-y-1 text-sm">
          {facts.map(([k, v]) => (
            <div key={k} className="flex justify-between">
              <dt className="text-ink-2">{k}</dt>
              <dd className="font-mono">{v}</dd>
            </div>
          ))}
        </dl>
      </Section>
      <Section title="Checks" className="border-b-0">
        {insights.length ? (
          <ul className="space-y-2">
            {insights.map((i) => {
              const row = (
                <>
                  <span className="mt-0.5 [&_svg]:size-3.5">{MARK[i.tone]}</span>
                  {i.text}
                </>
              )
              return (
                <li key={i.text} className="text-sm text-ink-2">
                  {i.itemId ? (
                    <button type="button" title="Select this piece" className="flex gap-2 text-left hover:text-ink" onClick={() => select(i.itemId!)}>
                      {row}
                    </button>
                  ) : (
                    <span className="flex gap-2">{row}</span>
                  )}
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="text-sm text-ink-2">Add furniture to check for overlaps, blocked doors and walking space.</p>
        )}
      </Section>
    </>
  )
}
