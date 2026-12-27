import { create } from 'zustand'
import { persist, type PersistStorage } from 'zustand/middleware'
import type {
  DesignStyle,
  FurnitureItem,
  FurnitureKind,
  Opening,
  OpeningType,
  RenderStyle,
  Room,
  SpaceAnalysis,
  Unit,
  Vec2,
  ViewMode,
  WallSide,
} from '@/lib/types'
import { analyzeSpace, clampToRoom, fitOpening, pullToWalls } from '@/lib/geometry'
import { place, sampleLayout, wallLength } from '@/lib/layout'
import { createFurniture } from '@/data/catalog'
import { STYLE_BY_ID, styleMaterialFor } from '@/data/styles'
import { uid } from '@/lib/utils'

type Phase = 'onboarding' | 'editor'

interface Snapshot {
  room: Room | null
  furniture: FurnitureItem[]
  selectedId: string | null
}

interface DesignState {
  phase: Phase
  room: Room | null
  furniture: FurnitureItem[]
  /** A piece of furniture, a door or a window. */
  selectedId: string | null
  hoveredId: string | null

  /** The room on the setup screen. Kept apart, so looking at it never touches the current design. */
  draft: Room
  furnished: boolean

  view: ViewMode
  renderStyle: RenderStyle
  unit: Unit
  designStyle: DesignStyle | null
  gridSnap: boolean
  snapToWalls: boolean
  showDimensions: boolean
  /** Read-only viewer (opened via a share link). */
  viewOnly: boolean
  /** The browser refused to store the design. */
  saveFailed: boolean

  analysis: SpaceAnalysis

  past: Snapshot[]
  future: Snapshot[]

  // ── lifecycle
  setDraft: (patch: Partial<Room>) => void
  setFurnished: (on: boolean) => void
  createRoom: (room: Room, furniture?: FurnitureItem[]) => void
  /** `from`: where everything stood when a resize began, so a wall pulled in too far and out again puts it all back. */
  patchRoom: (patch: Partial<Room>, from?: Snapshot) => void
  loadDesign: (room: Room, furniture: FurnitureItem[], opts?: { viewOnly?: boolean }) => void
  setPhase: (phase: Phase) => void
  clearFurniture: () => void

  // ── openings (doors & windows)
  addOpening: (type: OpeningType) => void
  patchOpening: (id: string, patch: Partial<Opening>) => void
  removeOpening: (id: string) => void

  // ── furniture
  addFurniture: (kind: FurnitureKind, overrides?: Partial<FurnitureItem>) => string
  patchFurniture: (id: string, patch: Partial<FurnitureItem>) => void
  moveFurniture: (id: string, position: Vec2) => void
  rotateFurniture: (id: string, deltaRad: number) => void
  nudgeFurniture: (id: string, dx: number, dz: number) => void
  removeFurniture: (id: string) => void
  duplicateFurniture: (id: string) => string | null
  toggleLock: (id: string) => void

  // ── selection / view
  select: (id: string | null) => void
  hover: (id: string | null) => void
  setView: (view: ViewMode) => void
  setRenderStyle: (style: RenderStyle) => void
  setUnit: (unit: Unit) => void
  toggleGridSnap: () => void
  toggleWallSnap: () => void
  toggleDimensions: () => void

  // ── styling
  applyStyle: (style: DesignStyle) => void

  // ── history
  /** Mark the design as it is now as an undo step. Call before a run of patches. */
  beginInteraction: () => void
  undo: () => void
  redo: () => void
}

const EMPTY_ANALYSIS: SpaceAnalysis = {
  floorArea: 0,
  occupiedArea: 0,
  freeArea: 0,
  coveragePct: 0,
  freePct: 100,
  walkway: 0,
  itemCount: 0,
  storageVolume: 0,
  collisions: [],
}

const GRID = 0.05 // 5cm snapping grid
const snap = (v: number) => Math.round(v / GRID) * GRID

/** Room (m) the setup screen opens with. */
export const defaultRoom = (): Room => ({
  name: 'My room',
  width: 4.6,
  length: 5.2,
  height: 2.7,
  wallThickness: 0.12,
  shape: 'rectangle',
  openings: [
    { id: uid('o'), type: 'door', wall: 'east', offset: 4.3, width: 0.9, height: 2.1, sill: 0 },
    { id: uid('o'), type: 'window', wall: 'north', offset: 2.95, width: 1.8, height: 1.4, sill: 0.8 },
  ],
  floorMaterial: 'oak',
  wallColor: '#e9e7e2',
})

/** First stretch of wall with nothing on it yet, so a second window never hides behind the first. */
function freeSlot(room: Room, o: Opening): Opening {
  const walls: WallSide[] = o.type === 'door' ? ['south', 'east', 'west', 'north'] : ['north', 'east', 'west', 'south']
  for (const wall of walls) {
    const taken = room.openings.filter((q) => q.wall === wall)
    for (const t of [0.5, 0.25, 0.75, 0.12, 0.88]) {
      const c = fitOpening({ ...o, wall, offset: wallLength(room, wall) * t }, room)
      if (taken.every((q) => Math.abs(q.offset - c.offset) > (q.width + c.width) / 2 + 0.1)) return c
    }
  }
  return fitOpening(o, room)
}

const fit = (room: Room): Room => ({ ...room, openings: room.openings.map((o) => fitOpening(o, room)) })

type Saved = Pick<DesignState, 'phase' | 'room' | 'furniture' | 'unit' | 'designStyle' | 'gridSnap' | 'snapToWalls' | 'showDimensions'>

/* A drag changes the design on every frame: the first change is written at once, those right after it
   together. Leaving the page writes whatever is left. */
let waiting: { name: string; value: unknown } | null = null
let timer = 0
function flush() {
  if (!waiting) return
  const { name, value } = waiting
  waiting = null
  let failed = false
  try {
    localStorage.setItem(name, JSON.stringify(value))
  } catch {
    failed = true
  }
  if (useDesignStore.getState().saveFailed !== failed) useDesignStore.setState({ saveFailed: failed })
}
function tick() {
  timer = waiting ? window.setTimeout(tick, 300) : 0
  flush()
}
addEventListener('pagehide', flush)
document.addEventListener('visibilitychange', () => document.hidden && flush())

const storage: PersistStorage<Saved> = {
  getItem: (name) => {
    try {
      return JSON.parse(localStorage.getItem(name) ?? 'null')
    } catch {
      return null // Unreadable or blocked: start fresh rather than fail to open.
    }
  },
  setItem: (name, value) => {
    waiting = { name, value }
    if (!timer) tick()
  },
  removeItem: (name) => localStorage.removeItem(name),
}

/** True while several changes are being recorded as one undo step. */
let grouped = false

export const useDesignStore = create<DesignState>()(
  persist(
    (set, get) => {
      const snapshot = (): Snapshot => {
        const { room, furniture, selectedId } = get()
        return { room, furniture, selectedId }
      }

      const pushHistory = () => {
        if (!grouped) set((s) => ({ past: [...s.past.slice(-49), snapshot()], future: [] }))
      }

      const recompute = () =>
        set((s) => ({
          analysis: s.room ? analyzeSpace(s.room, s.furniture) : EMPTY_ANALYSIS,
        }))

      /** Change one item, keeping it inside the room. */
      const change = (id: string, f: (item: FurnitureItem, room: Room) => FurnitureItem) => {
        const { room } = get()
        if (!room) return
        set((s) => ({
          furniture: s.furniture.map((i) => {
            if (i.id !== id) return i
            const next = f(i, room)
            return { ...next, position: clampToRoom(next, room) }
          }),
        }))
        recompute()
      }

      const goTo = (from: 'past' | 'future') => {
        const s = get()
        const step = from === 'past' ? s.past.at(-1) : s.future[0]
        if (!step) return
        set(
          from === 'past'
            ? { past: s.past.slice(0, -1), future: [snapshot(), ...s.future].slice(0, 50), ...step }
            : { future: s.future.slice(1), past: [...s.past, snapshot()].slice(-50), ...step },
        )
        recompute()
      }

      return {
        phase: 'onboarding',
        room: null,
        furniture: [],
        selectedId: null,
        hoveredId: null,
        draft: defaultRoom(),
        furnished: true,
        view: 'orbit',
        renderStyle: 'realistic',
        unit: 'ft',
        designStyle: null,
        gridSnap: true,
        snapToWalls: true,
        showDimensions: true,
        viewOnly: false,
        saveFailed: false,
        analysis: EMPTY_ANALYSIS,
        past: [],
        future: [],

        setDraft: (patch) =>
          set((s) => {
            const draft = { ...s.draft, ...patch }
            // The door and window keep their share of the wall, so the view and the light hold still as the room grows.
            const standard = defaultRoom()
            const openings = s.draft.openings.map((o, i) => {
              const q = standard.openings[i]
              return { ...q, id: o.id, offset: (q.offset / wallLength(standard, q.wall)) * wallLength(draft, q.wall) }
            })
            return { draft: fit({ ...draft, openings }) }
          }),
        setFurnished: (furnished) => set({ furnished }),

        createRoom: (room, furniture = []) => {
          set({
            room: fit(room),
            furniture,
            selectedId: null,
            hoveredId: null,
            designStyle: null,
            view: 'orbit',
            renderStyle: 'realistic',
            phase: 'editor',
            draft: defaultRoom(),
            past: [],
            future: [],
          })
          recompute()
        },

        patchRoom: (patch, from) => {
          if (!get().room) return
          set((s) => {
            const room = fit({ ...s.room!, openings: (from ?? s).room!.openings, ...patch })
            return { room, furniture: (from ?? s).furniture.map((f) => ({ ...f, position: clampToRoom(f, room) })) }
          })
          recompute()
        },

        addOpening: (type) => {
          const room = get().room
          if (!room) return
          pushHistory()
          const opening = freeSlot(
            room,
            type === 'door'
              ? { id: uid('o'), type, wall: 'south', offset: 0, width: 0.9, height: 2.1, sill: 0 }
              : { id: uid('o'), type, wall: 'north', offset: 0, width: 1.4, height: 1.2, sill: 0.9 },
          )
          set({ room: { ...room, openings: [...room.openings, opening] }, selectedId: opening.id })
        },

        patchOpening: (id, patch) =>
          set((s) => ({
            room: s.room && { ...s.room, openings: s.room.openings.map((o) => (o.id === id ? fitOpening({ ...o, ...patch }, s.room!) : o)) },
          })),

        removeOpening: (id) => {
          pushHistory()
          set((s) => ({
            room: s.room && { ...s.room, openings: s.room.openings.filter((o) => o.id !== id) },
            selectedId: s.selectedId === id ? null : s.selectedId,
            hoveredId: s.hoveredId === id ? null : s.hoveredId,
          }))
        },

        loadDesign: (room, furniture, opts) => {
          set({
            room: fit(room),
            furniture,
            selectedId: null,
            hoveredId: null,
            designStyle: null,
            phase: 'editor',
            view: 'orbit',
            viewOnly: !!opts?.viewOnly,
            past: [],
            future: [],
          })
          recompute()
        },

        setPhase: (phase) => set({ phase, selectedId: null, hoveredId: null, view: 'orbit', renderStyle: 'realistic' }),

        clearFurniture: () => {
          pushHistory()
          set({ furniture: [], selectedId: null })
          recompute()
        },

        addFurniture: (kind, overrides = {}) => {
          const { room, furniture, designStyle } = get()
          if (!room) return ''
          pushHistory()
          // Match the active style if one is applied.
          const styled = designStyle ? styleMaterialFor(kind, STYLE_BY_ID[designStyle]) : null
          const item = place(room, furniture, createFurniture(kind, { ...(styled ? { material: styled } : {}), ...overrides }))
          set({ furniture: [...furniture, item], selectedId: item.id })
          recompute()
          return item.id
        },

        patchFurniture: (id, patch) => change(id, (i) => ({ ...i, ...patch, size: { ...i.size, ...patch.size } })),

        moveFurniture: (id, position) =>
          change(id, (i, room) => {
            if (i.locked) return i
            const { gridSnap, snapToWalls } = get()
            const next = { ...i, position: gridSnap ? { x: snap(position.x), z: snap(position.z) } : position }
            return snapToWalls ? { ...next, position: pullToWalls(next, room) } : next
          }),

        rotateFurniture: (id, deltaRad) => {
          pushHistory()
          change(id, (i) => (i.locked ? i : { ...i, rotation: i.rotation + deltaRad }))
        },

        nudgeFurniture: (id, dx, dz) =>
          change(id, (i) => (i.locked ? i : { ...i, position: { x: i.position.x + dx, z: i.position.z + dz } })),

        removeFurniture: (id) => {
          pushHistory()
          set((s) => ({
            furniture: s.furniture.filter((f) => f.id !== id),
            selectedId: s.selectedId === id ? null : s.selectedId,
            hoveredId: s.hoveredId === id ? null : s.hoveredId,
          }))
          recompute()
        },

        duplicateFurniture: (id) => {
          const src = get().furniture.find((f) => f.id === id)
          if (!src) return null
          const { kind, name, size, material, accent, params } = src
          return get().addFurniture(kind, { name, size, material, accent, params, rotation: src.rotation })
        },

        toggleLock: (id) =>
          set((s) => ({ furniture: s.furniture.map((f) => (f.id === id ? { ...f, locked: !f.locked } : f)) })),

        select: (id) => get().selectedId !== id && set({ selectedId: id }),
        hover: (id) => get().hoveredId !== id && set({ hoveredId: id }),
        setView: (view) => set({ view }),
        setRenderStyle: (renderStyle) => set({ renderStyle }),
        setUnit: (unit) => set({ unit }),
        toggleGridSnap: () => set((s) => ({ gridSnap: !s.gridSnap })),
        toggleWallSnap: () => set((s) => ({ snapToWalls: !s.snapToWalls })),
        toggleDimensions: () => set((s) => ({ showDimensions: !s.showDimensions })),

        applyStyle: (style) => {
          if (!get().room) return
          pushHistory()
          const preset = STYLE_BY_ID[style]
          set((s) => ({
            designStyle: style,
            room: { ...s.room!, wallColor: preset.wallColor, floorMaterial: preset.floorMaterial },
            furniture: s.furniture.map((f) => {
              const mat = styleMaterialFor(f.kind, preset)
              return mat ? { ...f, material: mat } : f
            }),
          }))
        },

        beginInteraction: pushHistory,
        undo: () => goTo('past'),
        redo: () => goTo('future'),
      }
    },
    {
      name: 'ai-interior-planner',
      storage,
      partialize: ({ phase, room, furniture, unit, designStyle, gridSnap, snapToWalls, showDimensions }): Saved => ({
        phase, room, furniture, unit, designStyle, gridSnap, snapToWalls, showDimensions,
      }),
      onRehydrateStorage: () => (state) => {
        // Analysis is derived, so it is not saved.
        if (state?.room) state.analysis = analyzeSpace(state.room, state.furniture)
      },
    },
  ),
)

/** Record everything `run` does as a single undo step. */
export function asOneStep<T>(run: () => T): T {
  useDesignStore.getState().beginInteraction()
  grouped = true
  try {
    return run()
  } finally {
    grouped = false
  }
}

/**
 * Looking at someone else's design must not overwrite the viewer's own.
 * Storage is switched off meanwhile and back on once they start editing.
 */
export const pausePersistence = () => {
  flush()
  useDesignStore.persist.setOptions({ storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } })
}
export const resumePersistence = () => useDesignStore.persist.setOptions({ storage })

/** What the scene shows: the design, or the draft while a room is being set up. */
let furnishedFor: { draft: Room; items: FurnitureItem[] } | null = null
const NOTHING: FurnitureItem[] = []
export function sceneItems(s: DesignState): FurnitureItem[] {
  if (s.phase === 'editor') return s.furniture
  if (!s.furnished) return NOTHING
  if (furnishedFor?.draft !== s.draft) furnishedFor = { draft: s.draft, items: sampleLayout(s.draft) }
  return furnishedFor.items
}
export const sceneRoom = (s: DesignState): Room | null => (s.phase === 'editor' ? s.room : s.draft)

export const useSelectedItem = (): FurnitureItem | null => useDesignStore((s) => s.furniture.find((f) => f.id === s.selectedId) ?? null)
export const useSelectedOpening = (): Opening | null => useDesignStore((s) => s.room?.openings.find((o) => o.id === s.selectedId) ?? null)
