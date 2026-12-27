import { pointInItem } from '@/lib/geometry'
import type { FurnitureItem, Room, WallSide } from '@/lib/types'
import { theme } from '@/theme'
import type { V3 } from './kit'
import { add, dot, mainWindow, wallPlane } from './light'

/* ----------------------------------------------------------------------------
   Locked framing. The camera angle and lens never change on their own; only the
   distance is solved, so the whole room fits the free viewport at any size.
---------------------------------------------------------------------------- */

const rad = Math.PI / 180

export interface Pose {
  eye: V3
  target: V3
  fov: number
}

/** Size of the view in pixels. */
export interface Frame {
  width: number
  height: number
}

/** Shares of the view, from its middle to its left, right, top and bottom edge. */
type Fill = [number, number, number, number]

/** Closest pose along `toEye` that keeps every corner of the box inside `fill`. */
export function fitBox(corners: V3[], toEye: V3, right: V3, up: V3, fov: number, aspect: number, fill: Fill): Pose {
  const k = Math.tan((fov / 2) * rad)
  const limits = [
    [fill[0] * k * aspect, fill[1] * k * aspect],
    [fill[3] * k, fill[2] * k],
  ]
  const pts = corners.map((c) => [dot(c, right), dot(c, up), dot(c, toEye)])
  // For a given distance each corner limits how far the centre can shift; the
  // tightest pair of corners on either axis sets the distance.
  let dist = 0
  limits.forEach(([lo, hi], axis) => {
    for (const a of pts) for (const b of pts) dist = Math.max(dist, (a[axis] - b[axis] + hi * a[2] + lo * b[2]) / (lo + hi))
  })
  const [x, y] = limits.map(([lo, hi], axis) => {
    const from = Math.max(...pts.map((p) => p[axis] - hi * (dist - p[2])))
    const to = Math.min(...pts.map((p) => p[axis] + lo * (dist - p[2])))
    return (from + to) / 2
  })
  const eye = add(add(add([0, 0, 0], right, x), up, y), toEye, dist)
  return { eye, target: add(eye, toEye, -dist + dot(pts.length ? middle(corners) : [0, 0, 0], toEye)), fov }
}

const middle = (c: V3[]): V3 => {
  const s = c.reduce<V3>((a, p) => add(a, p), [0, 0, 0])
  return [s[0] / c.length, s[1] / c.length, s[2] / c.length]
}

const roomCorners = (room: Room, y0: number, y1: number): V3[] => {
  const t = room.wallThickness
  return [-t, room.width + t].flatMap((x) => [y0, y1].flatMap((y) => [-t, room.length + t].map((z): V3 => [x, y, z])))
}

/** What the room may fill: the usual share, or less where Hud.tsx needs this many pixels beside or below it for the measurements. */
const beside = ({ width, height }: Frame, left: number, bottom: number): Fill => {
  const { fill } = theme.camera
  const keep = (px: number, of: number) => Math.max(0.5, Math.min(fill, 1 - (2 * px) / of))
  return [keep(left, width), fill, fill, keep(bottom, height)]
}

export interface Facing {
  wall: WallSide
  side: number
}

/** Look towards the main window, from the side it is further from, so light crosses the frame. */
export function facing(room: Room): Facing {
  const main = mainWindow(room)
  const wall = main?.wall ?? 'north'
  return { wall, side: main && main.offset > wallPlane(room, wall).lu / 2 ? -1 : 1 }
}

/** Three-quarter view across the room. */
export function heroPose(room: Room, view: Frame, { wall, side }: Facing = facing(room)): Pose {
  const { elevation, azimuth, fov } = theme.camera
  const { n, u } = wallPlane(room, wall)
  const flat = Math.cos(elevation * rad)
  let toEye: V3 = add([0, Math.sin(elevation * rad), 0], n, Math.cos(azimuth * rad) * flat)
  toEye = add(toEye, u, side * Math.sin(azimuth * rad) * flat)
  const l = Math.hypot(toEye[0], toEye[2])
  const right: V3 = [toEye[2] / l, 0, -toEye[0] / l]
  const up: V3 = [toEye[1] * right[2], toEye[2] * right[0] - toEye[0] * right[2], -toEye[1] * right[0]]
  // Near walls are cut away, so they need no headroom.
  const all = roomCorners(room, 0, room.height)
  const farthest = Math.min(...all.map((c) => dot(c, toEye)))
  const corners = all.filter((c) => c[1] === 0 || dot(c, toEye) < farthest + (room.width + room.length) * 0.62 + room.height * toEye[1])
  return fitBox(corners, toEye, right, up, fov, view.width / view.height, beside(view, 0, 32))
}

/** Straight down, north at the top. */
export const topPose = (room: Room, view: Frame): Pose =>
  // A hair off vertical, so orbit controls keep a stable "up".
  fitBox(roomCorners(room, 0, room.height), [0, 1, 0.0001], [1, 0, 0], [0, 0, -1], theme.camera.fov, view.width / view.height, beside(view, 64, 28))

/** Where the room is photographed for its reflections: the free spot nearest its centre. Inside a lampshade, everything would shine orange. */
export function probeSpot(room: Room, items: FurnitureItem[]): V3 {
  const y = room.height / 2
  const tall = items.filter((i) => i.elevation < y + 0.2 && i.elevation + i.size.h > y - 0.2)
  const free = (x: number, z: number) => !tall.some((i) => pointInItem({ x, z }, { ...i, size: { ...i.size, w: i.size.w + 0.8, d: i.size.d + 0.8 } }))
  const steps = [0, -0.12, 0.12, -0.24, 0.24, -0.36, 0.36]
  const spots = steps.flatMap((a) => steps.map((b): V3 => [room.width * (0.5 + a), y, room.length * (0.5 + b)]))
  const off = ([x, , z]: V3) => Math.hypot(x - room.width / 2, z - room.length / 2)
  return spots.sort((a, b) => off(a) - off(b)).find(([x, , z]) => free(x, z)) ?? spots[0]
}

/** Standing in the corner furthest from the window, looking across to it. */
export function walkPose(room: Room): Pose {
  const { eyeHeight, walkFov } = theme.camera
  const main = mainWindow(room)
  const { o, u, n, lu } = wallPlane(room, main?.wall ?? 'north')
  const depth = main && (main.wall === 'east' || main.wall === 'west') ? room.width : room.length
  const side = main && main.offset > lu / 2 ? 0.2 : 0.8
  const y = Math.min(eyeHeight, room.height - 0.25)
  const eye = add(add(add(o, u, lu * side), n, depth - 0.5), [0, y, 0])
  const target = add(add(add(o, u, lu * (1 - side) * 0.6 + lu * 0.2), n, depth * 0.2), [0, y - 0.35, 0])
  return { eye, target, fov: walkFov }
}
