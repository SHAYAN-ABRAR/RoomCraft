import type { FurnitureItem, Room, SpaceAnalysis, Unit } from './types'
import { footprintAabb } from './geometry'
import { clearZone, rectsOverlap } from './layout'
import { formatLength } from './units'

export interface Insight {
  tone: 'good' | 'warn' | 'bad'
  text: string
  /** The piece this is about, if it is about one. */
  itemId?: string
}

export function buildInsights(
  room: Room,
  furniture: FurnitureItem[],
  analysis: SpaceAnalysis,
  unit: Unit,
): Insight[] {
  const out: Insight[] = []

  if (furniture.length === 0) return out

  if (analysis.collisions.length > 0) {
    const names = analysis.collisions.map((id) => furniture.find((f) => f.id === id)?.name.toLowerCase())
    out.push({ tone: 'bad', text: `These pieces overlap: ${names.join(', ')}.`, itemId: analysis.collisions[0] })
  }

  // Door / window blocking
  const placeable = furniture.filter((f) => f.kind !== 'rug')
  for (const o of room.openings) {
    const depth = o.type === 'door' ? 0.9 : 0.6
    const zone = clearZone(o, room, depth)
    // Low pieces under a window do no harm.
    const blocker = placeable.find((f) => (o.type === 'door' || f.elevation + f.size.h > o.sill + 0.1) && f.kind !== 'plant' && f.kind !== 'lamp' && rectsOverlap(footprintAabb(f), zone))
    if (blocker) {
      out.push(
        o.type === 'door'
          ? { tone: 'bad', text: `The ${blocker.name.toLowerCase()} is in the way of a door. Keep ${formatLength(depth, unit)} clear in front of it.`, itemId: blocker.id }
          : { tone: 'warn', text: `The ${blocker.name.toLowerCase()} blocks light from a window.`, itemId: blocker.id },
      )
    }
  }

  // Walking clearance
  if (analysis.walkway < 0.6) {
    out.push({ tone: 'bad', text: `The largest clear square is only ${formatLength(analysis.walkway, unit)} across. Aim for at least ${formatLength(0.9, unit)}.` })
  } else if (analysis.walkway < 0.9) {
    out.push({ tone: 'warn', text: `The largest clear square is ${formatLength(analysis.walkway, unit)} across, which is snug.` })
  } else {
    out.push({ tone: 'good', text: `Room to move: a clear square ${formatLength(analysis.walkway, unit)} across.` })
  }

  // Crowding
  if (analysis.coveragePct > 62) {
    out.push({ tone: 'warn', text: `Furniture covers ${Math.round(analysis.coveragePct)}% of the floor. Taking one piece out would open it up.` })
  }

  return out
}
