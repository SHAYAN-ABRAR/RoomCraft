// Photographs every catalogue piece and material with the app's own renderer.
// Run after changing a model, a material or the light: npm run pictures
// Needs Chrome; set CHROME to its path if it is somewhere unusual.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'

const chrome = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p) => p && existsSync(p))
if (!chrome) throw new Error('Chrome was not found. Set CHROME to its full path.')

/** Runs inside the page. */
async function shoot(kind, material) {
  const [{ useDesignStore }, { useStage }, { createFurniture }, { fitBox }, { getMaterial }, three] = await Promise.all(
    ['/src/store/useDesignStore.ts', '/src/scene/stage.ts', '/src/data/catalog.ts', '/src/scene/framing.ts', '/src/scene/materials.ts', '/@id/three'].map((m) => import(m)),
  )
  const until = async (ok) => {
    while (!ok()) await new Promise((r) => setTimeout(r, 30))
  }
  // A plain grey room with one large window to the left, so light crosses every piece the same way.
  const S = 5.2
  const room = {
    name: 'Studio', width: S, length: S, height: 3, wallThickness: 0.12, shape: 'rectangle', floorMaterial: 'blackMatte', wallColor: '#8d8d8d',
    openings: [{ id: 'w', type: 'window', wall: 'west', offset: S / 2, width: 3, height: 2.2, sill: 0.4, curtains: false }],
  }
  const item = kind && createFurniture(kind, { id: 'shot', position: { x: S / 2, z: S / 2 } })
  const store = useDesignStore.getState()
  if (store.showDimensions) store.toggleDimensions()
  store.loadDesign(room, item ? [item] : [], { viewOnly: true })
  await until(() => useStage.getState().view && useStage.getState().loaded === 1)
  const { engine, camera, controls, canvas } = useStage.getState().view

  // Samples hang above the sunbeam, in the soft light of the sky, seen from the lit side.
  const R = 0.3
  const at = material ? [2, 1.55, S / 2] : [S / 2, 0, S / 2]
  window.ball?.removeFromParent()
  if (material) {
    const g = new three.SphereGeometry(R, 96, 64)
    const uv = g.getAttribute('uv')
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 6.283 * R, uv.getY(i) * 3.142 * R)
    window.ball = new three.Mesh(g, getMaterial(engine.gl, { kind: material }))
    window.ball.position.set(...at)
    window.ball.castShadow = window.ball.receiveShadow = true
    // On a layer of its own, which the camera that captures the reflections does not see: the sample must not mirror itself.
    window.ball.layers.set(1)
    camera.layers.enable(1)
    // The lens cannot see that layer either, so it gets a stand-in to focus on.
    const mark = new three.Mesh(g)
    mark.visible = false
    window.ball.add(mark)
    engine.scene.add(window.ball)
  }
  // The camera first finishes its own move to the new room. A still picture means it has arrived.
  await new Promise((r) => setTimeout(r, 150))
  await until(() => engine.resolve.still > 2)
  const { w, h, d } = material ? { w: R * 1.36, h: R * 1.36, d: 0.001 } : item.size
  const y0 = material ? at[1] - h / 2 : 0
  const [az, el] = material ? [-0.95, 0.1] : [0.62, kind === 'rug' ? 0.62 : 0.38]
  const toEye = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)]
  const right = [Math.cos(az), 0, -Math.sin(az)]
  const up = [-Math.sin(az) * Math.sin(el), Math.cos(el), -Math.cos(az) * Math.sin(el)]
  const corners = [-1, 1].flatMap((x) => [0, 1].flatMap((y) => [-1, 1].map((z) => (material ? [at[0] + (right[0] * x * w) / 2, y0 + y * h, at[2] + (right[2] * x * w) / 2] : [at[0] + (x * w) / 2, y0 + y * h, at[2] + (z * d) / 2]))))
  const aspect = material ? 1 : 4 / 3
  const pose = fitBox(corners, toEye, right, up, camera.fov, aspect, Array(4).fill(material ? 1 : 0.8))
  camera.position.set(...pose.eye)
  controls.target.set(...pose.target)
  controls.minDistance = 0.1
  controls.update()
  engine.touch(true)
  await until(() => engine.baker.done && engine.resolve.still > 8)
  const shot = await createImageBitmap(await engine.capture())
  const sh = canvas.height, sw = sh * aspect
  const out = new OffscreenCanvas(material ? 96 : 264, material ? 96 : 198)
  const c = out.getContext('2d')
  c.imageSmoothingQuality = 'high'
  c.drawImage(shot, (canvas.width - sw) / 2, 0, sw, sh, 0, 0, out.width, out.height)
  const bytes = new Uint8Array(await (await out.convertToBlob({ type: 'image/webp', quality: 0.86 })).arrayBuffer())
  return btoa(String.fromCharCode(...bytes))
}

const vite = await createServer({ server: { port: 0, host: '127.0.0.1' }, logLevel: 'error' })
await vite.listen()
const profile = mkdtempSync(join(tmpdir(), 'roomcraft-'))
const browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', '--remote-allow-origins=*', `--user-data-dir=${profile}`, '--window-size=900,720', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })

try {
  const port = await new Promise((done, fail) => {
    let said = ''
    browser.stderr.on('data', (b) => (said += b).match(/ws:\/\/127\.0\.0\.1:(\d+)/) && done(RegExp.$1))
    browser.on('exit', () => fail(new Error('Chrome closed early:\n' + said)))
  })
  const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  let id = 0
  const waiting = new Map()
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data)
    waiting.get(m.id)?.(m)
    waiting.delete(m.id)
  }
  const send = (method, params) => new Promise((r) => (waiting.set(++id, r), ws.send(JSON.stringify({ id, method, params }))))
  const run = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    return result.result.value
  }
  await send('Page.navigate', { url: `http://127.0.0.1:${vite.httpServer.address().port}/` })
  await new Promise((r) => setTimeout(r, 1500))

  const { CATALOG } = await vite.ssrLoadModule('/src/data/catalog.ts')
  const { ALL_MATERIALS } = await vite.ssrLoadModule('/src/data/materials.ts')
  const only = process.argv.slice(2)
  for (const [dir, names] of [['pieces', CATALOG.map((c) => c.kind)], ['materials', ALL_MATERIALS]])
    for (const name of names.filter((n) => !only.length || only.includes(n))) {
      const args = dir === 'pieces' ? [name, null] : [null, name]
      const data = Buffer.from(await run(`(${shoot})(...${JSON.stringify(args)})`), 'base64')
      writeFileSync(new URL(`../src/assets/${dir}/${name}.webp`, import.meta.url), data)
      console.log(`${dir}/${name}.webp  ${(data.length / 1024).toFixed(1)} kB`)
    }
  ws.close()
} finally {
  browser.removeAllListeners('exit')
  if (browser.exitCode === null) {
    const gone = new Promise((r) => browser.once('exit', r))
    browser.kill()
    await gone
  }
  await vite.close()
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
