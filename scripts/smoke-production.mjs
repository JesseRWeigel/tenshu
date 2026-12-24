import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const entry = join(root, 'server/dist/index.js')
const fixture = await mkdtemp(join(tmpdir(), 'tenshu-production-smoke-'))
const routes = [
  '/',
  '/command',
  '/sessions',
  '/cron',
  '/results',
  '/system',
  '/activity',
  '/knowledge',
  '/interactions',
]

async function freePort() {
  const reservation = createServer()
  reservation.listen(0, '127.0.0.1')
  await once(reservation, 'listening')
  const { port } = reservation.address()
  await new Promise((resolve, reject) =>
    reservation.close((err) => (err ? reject(err) : resolve())),
  )
  return port
}

async function waitForHealth(base, child) {
  for (let i = 0; i < 100; i += 1) {
    if (child.exitCode !== null) throw new Error('Built server exited early')
    try {
      const response = await fetch(`${base}/api/health`, {
        signal: AbortSignal.timeout(1000),
      })
      assert.equal(response.status, 200)
      return await response.json()
    } catch {
      await delay(100)
    }
  }
  throw new Error('Built server did not become healthy')
}

async function checkWebSocket(base) {
  const ws = new WebSocket(base.replace('http:', 'ws:') + '/ws')
  try {
    const message = await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('WebSocket timeout')),
        5000,
      )
      const settle = (callback, value) => {
        clearTimeout(timer)
        callback(value)
      }
      ws.addEventListener('message', (event) => settle(resolve, event.data), {
        once: true,
      })
      ws.addEventListener(
        'error',
        () => settle(reject, new Error('WebSocket handshake failed')),
        { once: true },
      )
    })
    const connected = JSON.parse(message)
    assert.equal(connected.type, 'connected')
    assert.equal(connected.payload.clientCount, 1)
  } finally {
    ws.close()
  }
}

const syntheticAvatar = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRT8AAAAASUVORK5CYII=',
  'base64',
)
let savedAvatar

async function checkAvatars(base) {
  const list = async () => {
    const response = await fetch(base + '/api/avatars/available')
    assert.equal(response.status, 200)
    return response.json()
  }
  const choices = await list()
  const builtIn = choices.find((image) => !image.includes('/custom/'))
  assert.ok(builtIn, 'Built-in avatar list available in production')
  const builtInResponse = await fetch(base + builtIn)
  assert.equal(builtInResponse.status, 200)
  assert.match(builtInResponse.headers.get('content-type'), /^image\//)
  if (!savedAvatar) {
    const body = new FormData()
    body.append(
      'file',
      new Blob([syntheticAvatar], { type: 'image/png' }),
      'fixture.png',
    )
    const response = await fetch(base + '/api/avatars/synthetic-agent/upload', {
      method: 'POST',
      body,
    })
    assert.equal(response.status, 200)
    savedAvatar = (await response.json()).image
  }
  assert.ok((await list()).includes(savedAvatar))
  const configResponse = await fetch(base + '/api/avatars')
  assert.equal(configResponse.status, 200)
  assert.equal((await configResponse.json())['synthetic-agent'], savedAvatar)
  const image = await fetch(base + savedAvatar)
  assert.equal(image.status, 200)
  assert.equal(image.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), syntheticAvatar)
}

async function smoke(cwd, openclawDir, demo) {
  const port = await freePort()
  const base = `http://127.0.0.1:${port}`
  const child = spawn(process.execPath, [entry], {
    cwd,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      TENSHU_PORT: String(port),
      HOME: fixture,
      USERPROFILE: fixture,
      OPENCLAW_DIR: openclawDir,
      TEAM_DIR: join(fixture, 'team'),
      RESULTS_TSV: join(fixture, 'team/results.tsv'),
      // No real OpenClaw CLI or external system helper can run.
      PATH: fixture,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let logs = ''
  child.stdout.on('data', (chunk) => (logs += chunk))
  child.stderr.on('data', (chunk) => (logs += chunk))
  const exited = once(child, 'exit')
  try {
    const health = await waitForHealth(base, child)
    assert.equal(health.status, 'ok')
    assert.equal(health.name, 'tenshu')
    assert.equal(health.demo, demo)
    let index
    for (const route of routes) {
      const response = await fetch(base + route)
      assert.equal(response.status, 200, route)
      assert.match(response.headers.get('content-type'), /text\/html/)
      const html = await response.text()
      assert.match(html, /id="root"/)
      index ??= html
      assert.equal(html, index, route)
    }
    const script = index.match(/src="([^"]+\.js)"/)?.[1]
    const stylesheet = index.match(/href="([^"]+\.css)"/)?.[1]
    assert.ok(script, 'Built JavaScript referenced by index.html')
    assert.ok(stylesheet, 'Built CSS referenced by index.html')
    for (const [asset, type] of [
      [script, /javascript/],
      [stylesheet, /text\/css/],
    ]) {
      const response = await fetch(base + asset)
      assert.equal(response.status, 200)
      assert.match(response.headers.get('content-type'), type)
      assert.ok((await response.arrayBuffer()).byteLength > 0)
    }
    if (!demo) {
      const response = await fetch(base + '/api/agents')
      assert.equal(response.status, 200)
      const agents = await response.json()
      assert.equal(agents.length, 1)
      assert.equal(agents[0].config.id, 'synthetic-agent')
      assert.equal(agents[0].state.status, 'offline')
      assert.equal(agents[0].color, '#ff6b35')
    }
    await checkAvatars(base)
    await checkWebSocket(base)
    console.log(
      `Built server smoke passed (${demo ? 'demo' : 'synthetic config'}): ${cwd}`,
    )
  } catch (error) {
    console.error(logs)
    throw error
  } finally {
    if (child.exitCode === null) child.kill()
    await exited
  }
}

try {
  const configured = join(fixture, 'configured')
  await mkdir(configured)
  await writeFile(
    join(configured, 'openclaw.json'),
    JSON.stringify({
      agents: { list: [{ id: 'synthetic-agent', name: 'Synthetic' }] },
    }),
  )
  await smoke(root, join(fixture, 'missing'), true)
  await smoke(join(root, 'server'), configured, false)
} finally {
  await rm(fixture, { recursive: true, force: true })
}
