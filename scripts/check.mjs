// Self-checks for the maths the picture and the report depend on. Run: npm run check
import assert from 'node:assert/strict'
import { createServer } from 'vite'

// The store saves to the browser as it loads.
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} }
globalThis.addEventListener ??= () => {}
globalThis.document ??= { addEventListener() {} }
globalThis.window ??= globalThis

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
const load = (p) => vite.ssrLoadModule(p)
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`)

const checks = {
  async 'footprints turn the same way three.js does'() {
    const { Euler, Vector3 } = await load('three')
    const { footprintCorners, pointInItem } = await load('/src/lib/geometry.ts')
    const { createFurniture } = await load('/src/data/catalog.ts')
    const item = createFurniture('sofa', { position: { x: 2, z: 3 }, rotation: 0.6 })
    const corner = new Vector3(item.size.w / 2, 0, item.size.d / 2).applyEuler(new Euler(0, 0.6, 0))
    const match = footprintCorners(item).some((p) => Math.hypot(p.x - 2 - corner.x, p.z - 3 - corner.z) < 1e-9)
    assert.ok(match, 'no footprint corner matches the rendered corner')
    assert.ok(pointInItem({ x: 2 + corner.x * 0.98, z: 3 + corner.z * 0.98 }, item))
    assert.ok(!pointInItem({ x: 2 + corner.x * 1.02, z: 3 + corner.z * 1.02 }, item))
  },

  async 'openings stay on their wall'() {
    const { fitOpening } = await load('/src/lib/geometry.ts')
    const room = { width: 3, length: 4, height: 2.4 }
    const o = fitOpening({ id: 'a', type: 'window', wall: 'north', offset: 9, width: 5, height: 3, sill: 2 }, room)
    assert.ok(o.offset + o.width / 2 <= 3 && o.offset - o.width / 2 >= 0 && o.sill + o.height <= 2.4)
  },

  async 'every piece fits inside its own size'() {
    const { CATALOG, createFurniture } = await load('/src/data/catalog.ts')
    const { buildFurniture } = await load('/src/scene/furniture.ts')
    const out = []
    for (const entry of CATALOG)
      for (const k of [1, 0.7, 1.4]) {
        const size = { w: entry.size.w * k, h: entry.size.h * (k === 1 ? 1 : (k + 1) / 2), d: entry.size.d * k }
        const { meshes, caster } = buildFurniture(createFurniture(entry.kind, { size }))
        assert.ok(meshes.length && caster.getAttribute('position').count, `${entry.kind} is empty`)
        for (const { geometry: g, finish } of meshes) {
          const b = g.boundingBox
          const all = [...b.min.toArray(), ...b.max.toArray()]
          assert.ok(all.every(Number.isFinite), `${entry.kind} ${finish.kind} has a broken vertex`)
          assert.ok(!g.getAttribute('normal').array.some(Number.isNaN), `${entry.kind} ${finish.kind} has a broken normal`)
          const over = Math.max(-size.w / 2 - b.min.x, b.max.x - size.w / 2, -size.d / 2 - b.min.z, b.max.z - size.d / 2, -b.min.y, b.max.y - size.h)
          if (over >= 0.022) out.push(`${entry.kind} x${k} ${finish.kind} ${(over * 1000).toFixed(0)} mm`)
        }
      }
    assert.equal(out.length, 0, `sticking out: ${out.join(', ')}`)
  },

  async 'bounce light conserves energy'() {
    const { solveBounce } = await load('/src/scene/radiosity.ts')
    const { lightRig } = await load('/src/scene/light.ts')
    const { defaultRoom } = await load('/src/store/useDesignStore.ts')
    const room = defaultRoom()
    const rig = lightRig(room, [])
    const run = (r) => solveBounce(room, rig, [], { floor: [r, r, r], wall: [r, r, r], ceiling: [r, r, r] })
    const dark = run(0)
    const mid = run(0.5)
    const pale = run(0.8)
    assert.ok(dark.emitters.every((e) => e.m[0] === 0))
    assert.ok(dark.mean > 0 && mid.mean > dark.mean && pale.mean > mid.mean, 'brighter walls must mean a brighter room')
    // In a closed box, multiple bounces cannot lift the mean by more than about 1 / (1 - reflectance).
    assert.ok(pale.mean < dark.mean * 6, `runaway bounce: ${dark.mean} -> ${pale.mean}`)
    assert.ok(mid.mean < dark.mean * 2.6, `runaway bounce: ${dark.mean} -> ${mid.mean}`)
    assert.ok(pale.probes.some((v) => v > 0))
  },

  async 'the room shell is closed and its light map stays in bounds'() {
    const { buildShell, ATLAS, TILES } = await load('/src/scene/shell.ts')
    const { defaultRoom } = await load('/src/store/useDesignStore.ts')
    const room = defaultRoom()
    const shell = buildShell(room, { kind: 'paint', color: room.wallColor })
    const uv = shell.walls.getAttribute('uv1').array
    assert.ok([...uv].every((v) => v > 0 && v < 1))
    assert.ok(TILES.every(([x, y, w, h]) => x + w <= ATLAS && y + h <= ATLAS))
    // Wall area must equal the walls less their openings.
    const p = shell.walls.getAttribute('position').array
    const ix = shell.walls.getIndex().array
    let area = 0
    for (let i = 0; i < ix.length; i += 3) {
      const [a, b, c] = [ix[i], ix[i + 1], ix[i + 2]].map((n) => [p[n * 3], p[n * 3 + 1], p[n * 3 + 2]])
      const e = b.map((v, k) => v - a[k]), f = c.map((v, k) => v - a[k])
      area += Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) / 2
    }
    const holes = room.openings.reduce((s, o) => s + o.width * o.height, 0)
    near(area, 2 * (room.width + room.length) * room.height - holes, 1e-3, 'wall area')
  },

  async 'the sun only comes in through the windows'() {
    const { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } = await load('three')
    const { buildShell } = await load('/src/scene/shell.ts')
    const { lightRig, wallPlane, windowsOf } = await load('/src/scene/light.ts')
    const { defaultRoom } = await load('/src/store/useDesignStore.ts')
    const room = defaultRoom()
    const sun = new Vector3(...lightRig(room, []).toSun).normalize()
    const blocker = new Mesh(buildShell(room, { kind: 'paint', color: room.wallColor }).sunCaster, new MeshBasicMaterial({ side: DoubleSide }))
    const [o] = windowsOf(room)
    const { o: corner, u, n } = wallPlane(room, o.wall)
    const [c, along, out] = [corner, u, n].map((v) => new Vector3(...v))
    // From just behind the plaster of the sunny wall, up to where it meets the roof.
    for (let a = 0.01; a < room.width; a += room.width / 7)
      for (let y = 0.002; y < room.height; y += 0.004) {
        const from = c.clone().addScaledVector(along, a).addScaledVector(out, -0.001).setY(y)
        const face = from.clone().addScaledVector(sun, (room.wallThickness - 0.001) / -sun.dot(out))
        const glass = Math.abs(face.clone().sub(c).dot(along) - o.offset) < o.width / 2 && Math.abs(face.y - o.sill - o.height / 2) < o.height / 2
        assert.ok(glass || new Raycaster(from, sun).intersectObject(blocker).length, `sun leaks in ${a.toFixed(2)} m along, ${y.toFixed(3)} m up`)
      }
  },

  async 'the whole room and its measurements fit the view at any window size'() {
    const { PerspectiveCamera, Vector3 } = await load('three')
    const { heroPose, topPose } = await load('/src/scene/framing.ts')
    const { defaultRoom } = await load('/src/store/useDesignStore.ts')
    for (const [width, length] of [[4.6, 5.2], [2, 9], [11, 3]])
      for (const [w, h] of [[390, 307], [548, 212], [804, 585], [600, 1000], [1363, 777]])
        for (const pose of [heroPose, topPose]) {
          const room = { ...defaultRoom(), width, length }
          const { eye, target, fov } = pose(room, { width: w, height: h })
          const cam = new PerspectiveCamera(fov, w / h, 0.1, 200)
          cam.position.set(...eye)
          cam.lookAt(...target)
          cam.updateMatrixWorld()
          // Pixels the lines and numbers of Hud.tsx take up to the left of the room and below it.
          const [beside, below, y] = pose === topPose ? [63, 27, room.height] : [12, 31, 0]
          const t = room.wallThickness
          for (const x of [-t, width + t]) for (const z of [-t, length + t]) {
            const p = new Vector3(x, y, z).project(cam)
            const [px, py] = [((p.x + 1) / 2) * w, ((1 - p.y) / 2) * h]
            assert.ok(px >= beside && px <= w && py >= 0 && py <= h - below, `${pose.name} ${width}x${length} in ${w}x${h}: corner at ${px.toFixed()}, ${py.toFixed()}`)
          }
        }
  },

  async 'reflections are never captured from inside a piece'() {
    const { probeSpot } = await load('/src/scene/framing.ts')
    const { createFurniture } = await load('/src/data/catalog.ts')
    const { pointInItem } = await load('/src/lib/geometry.ts')
    const { defaultRoom } = await load('/src/store/useDesignStore.ts')
    const room = defaultRoom()
    const middle = { x: room.width / 2, z: room.length / 2 }
    assert.deepEqual(probeSpot(room, []), [middle.x, room.height / 2, middle.z])
    for (const kind of ['lamp', 'wardrobe', 'bookshelf']) {
      const item = createFurniture(kind, { position: middle, rotation: 0.4 })
      const [x, , z] = probeSpot(room, [item])
      assert.ok(!pointInItem({ x, z }, item) && x > 0 && z > 0 && x < room.width && z < room.length, kind)
    }
  },

  async 'sample furniture and new pieces never overlap or block a door'() {
    const { defaultRoom } = await load('/src/store/useDesignStore.ts')
    const { sampleLayout, place, isFree } = await load('/src/lib/layout.ts')
    const { analyzeSpace, fitOpening } = await load('/src/lib/geometry.ts')
    const { createFurniture } = await load('/src/data/catalog.ts')
    for (const [width, length] of [[4.6, 5.2], [3, 3.4], [2.2, 2.2], [7, 4], [4, 8], [12, 12]]) {
      const base = { ...defaultRoom(), width, length }
      const room = { ...base, openings: base.openings.map((o) => fitOpening(o, base)) }
      const items = sampleLayout(room)
      assert.deepEqual(analyzeSpace(room, items).collisions, [], `overlap in a ${width}x${length} room`)
      items.forEach((i) => assert.ok(isFree(i, room, items.filter((o) => o !== i)), `${i.kind} is in the way in a ${width}x${length} room`))
      const chair = place(room, items, createFurniture('chair'))
      if (width * length > 12) assert.ok(isFree(chair, room, items), `no free spot for a chair in a ${width}x${length} room`)
    }
  },

  async 'pulling a wall in too far and out again puts everything back'() {
    const { useDesignStore, defaultRoom } = await load('/src/store/useDesignStore.ts')
    const { createFurniture } = await load('/src/data/catalog.ts')
    const s = useDesignStore.getState
    const now = () => JSON.stringify([s().furniture, s().room], (_, v) => (typeof v === 'number' ? +v.toFixed(9) : v))
    s().createRoom(defaultRoom(), [createFurniture('wardrobe', { position: { x: 3.4, z: 4.6 }, rotation: 0.3 })])
    const before = now()
    s().beginInteraction()
    const from = s().past.at(-1)
    s().patchRoom({ width: 1.6 }, from)
    assert.notEqual(now(), before)
    for (const width of [2.5, 4, defaultRoom().width]) s().patchRoom({ width }, from)
    assert.equal(now(), before)
    s().undo()
    assert.deepEqual([now(), s().past.length], [before, 0])
  },

  async 'walls pull in what is close and leave the rest alone'() {
    const { pullToWalls } = await load('/src/lib/geometry.ts')
    const { createFurniture } = await load('/src/data/catalog.ts')
    const room = { width: 4, length: 5 }
    const at = (x, z) => pullToWalls(createFurniture('nightstand', { size: { w: 0.5, h: 0.5, d: 0.4 }, position: { x, z } }), room)
    assert.deepEqual(at(0.33, 2.5), { x: 0.25, z: 2.5 })
    near(at(2, 4.75).z, 4.8, 1e-9, 'flush with the far wall')
    assert.deepEqual(at(0.6, 2.5), { x: 0.6, z: 2.5 })
  },

  async 'designs from links and files are repaired or refused'() {
    const { readDesign, encodeDesign, decodeDesign } = await load('/src/lib/share.ts')
    const { defaultRoom } = await load('/src/store/useDesignStore.ts')
    const { createFurniture } = await load('/src/data/catalog.ts')
    for (const bad of [null, 7, 'x', [], {}, { room: 1, furniture: [] }, { room: {}, furniture: 'x' }]) assert.equal(readDesign(bad), null)
    const d = readDesign({
      room: { name: 9, width: 'wide', length: 1e9, height: NaN, wallColor: 'url(evil)', floorMaterial: 'constructor', openings: [null, { type: 'door', wall: 'up' }, { type: 'window', wall: 'north', offset: -5 }] },
      furniture: [null, { kind: '__proto__' }, { kind: 'sofa', size: { w: -4 }, position: {}, material: 'toString', rotation: Infinity, params: { seats: 2, odd: { a: 1 } } }],
    })
    assert.equal(d.room.openings.length, 1)
    assert.equal(d.furniture.length, 1)
    assert.ok([d.room.width, d.room.length, d.room.height, d.furniture[0].size.w, d.furniture[0].rotation, d.furniture[0].position.x].every((v) => Number.isFinite(v) && v >= 0 && v <= 12))
    assert.match(d.room.wallColor, /^#[0-9a-f]{6}$/)
    assert.deepEqual([d.furniture[0].params.seats, d.furniture[0].params.odd], [2, undefined])
    const sofa = createFurniture('sofa', { position: { x: 2, z: 2 } })
    const back = decodeDesign('https://example.com/#v=' + encodeDesign(defaultRoom(), [sofa]))
    assert.deepEqual([back.furniture[0].size, back.room.width], [sofa.size, 4.6])
    assert.equal(decodeDesign('https://example.com/#v=not-a-design'), null)
  },

  async 'the assistant only does what the planner knows'() {
    const { localParse, readReply } = await load('/src/ai/ollama.ts')
    const add = localParse('add a walnut desk 1.6 m wide', 'm').actions
    assert.deepEqual(add, [{ type: 'add', item: 'desk', count: 1, material: 'walnut', width: 1.6 }])
    assert.deepEqual(localParse('Make the room Scandinavian', 'm').actions, [{ type: 'style', style: 'scandinavian' }])
    assert.deepEqual(localParse('Change everything to oak', 'm').actions, [{ type: 'material', target: 'all', material: 'oak' }])
    const reply = readReply(JSON.stringify({ reply: 'Done', actions: [null, { type: 'add', item: 'jacuzzi' }, { type: 'style', style: 'constructor' }, { type: 'resize', target: 'sofa', width: '2' }, { type: 'move', target: 'sofa', to: 'left' }] }))
    assert.deepEqual(reply.actions, [{ type: 'move', target: 'sofa', to: 'left' }])
  },

  async 'lengths read and write the way people type them'() {
    const { parseDimension, formatLength, tapeMarks } = await load('/src/lib/units.ts')
    for (const [text, unit, m] of [["7' 10\"", 'm', 2.3876], ['2,4', 'm', 2.4], ['240cm', 'ft', 2.4], ['6', 'ft', 1.8288], ['12"', 'm', 0.3048]]) near(parseDimension(text, unit), m, 1e-9, text)
    assert.equal(parseDimension('wide', 'm'), null)
    assert.equal(formatLength(1.8288, 'ft'), "6'")
    for (const unit of ['ft', 'in', 'm', 'cm', 'mm']) {
      const marks = tapeMarks(4, unit)
      const major = marks.filter((x) => x.major)
      assert.ok(major.length >= 3 && major.length <= 8 && marks.every((x) => x.at < 4), `${unit}: ${major.length} numerals`)
      near(parseDimension(major[0].major, unit), major[0].at, 1e-3, `first numeral in ${unit}`)
    }
  },

  async 'a traced plan takes its scale from one known side'() {
    const { scaleTrace } = await load('/src/lib/geometry.ts')
    assert.deepEqual(scaleTrace({ w: 200, h: 300 }, 'width', 4), { width: 4, length: 6 })
    assert.deepEqual(scaleTrace({ w: 200, h: 300 }, 'length', 3), { width: 2, length: 3 })
  },
}

let failed = 0
for (const [name, fn] of Object.entries(checks)) {
  const t = performance.now()
  try {
    await fn()
    console.log(`ok    ${name} (${Math.round(performance.now() - t)} ms)`)
  } catch (e) {
    failed++
    console.error(`FAIL  ${name}\n      ${e.message}`)
  }
}
await vite.close()
process.exit(failed ? 1 : 0)
