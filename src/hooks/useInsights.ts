import { useMemo } from 'react'
import { buildInsights, type Insight } from '@/lib/insights'
import { useDesignStore } from '@/store/useDesignStore'

export function useInsights(): Insight[] {
  const room = useDesignStore((s) => s.room)
  const furniture = useDesignStore((s) => s.furniture)
  const analysis = useDesignStore((s) => s.analysis)
  const unit = useDesignStore((s) => s.unit)
  return useMemo(() => (room ? buildInsights(room, furniture, analysis, unit) : []), [room, furniture, analysis, unit])
}
