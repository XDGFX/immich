// immich-render at its seam, the HTTP API (engine/request/README.md), with the native addon faked:
// these tests are about the server, not the engine. A real render is the parity test's.
// Run: node --test engine/render/*.test.mjs
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { decodePNG16 } from './png16.mjs'
import { LIMITS, createRenderServer, sendRender } from './server.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'immich-render-test-'))
const photos = join(scratch, 'photos')
mkdirSync(photos)
for (const name of ['small.rw2', 'huge.rw2', 'broken.rw2', 'big.rw2']) writeFileSync(join(photos, name), 'raw')
writeFileSync(join(photos, 'notes.txt'), 'not an image')
writeFileSync(join(scratch, 'secret.txt'), 'outside')
symlinkSync(join(scratch, 'secret.txt'), join(photos, 'escape.rw2'))

/** A PNG header of the given size: the server sizes a non-raw from its header (image-size.mjs). */
function pngHeader(name, width, height) {
  const png = Buffer.alloc(33)
  png.writeUInt32BE(0x89504e47, 0)
  png.write('IHDR', 12, 'latin1')
  png.writeUInt32BE(width, 16)
  png.writeUInt32BE(height, 20)
  writeFileSync(join(photos, name), png)
  return join(photos, name)
}
const atLimit = pngHeader('at-limit.png', 6000, (LIMITS.megapixels * 1e6) / 6000)
const overLimit = pngHeader('over-limit.png', 6000, (LIMITS.megapixels * 1e6) / 6000 + 1)

// What the fake renders: small, or (big.rw2) incompressible and larger than a socket's buffers, so
// a client that stops reading holds the response open.
const SMALL = { width: 4, height: 2, pixels: Buffer.from(Array.from({ length: 64 }, (_, i) => i * 3)) }
const BIG = { width: 1024, height: 1024, pixels: randomBytes(1024 * 1024 * 8) }

/** A fake addon: raws sized by name, renders that wait for `release`, a film whose compile fails. */
function fakeAddon({ failingFilm = 'brokenfilm' } = {}) {
  const fake = { active: 0, mostActive: 0, renders: [], gates: [], probed: [], onProbe: () => {} }
  fake.addon = {
    create: () => ({}),
    describe: () => JSON.stringify({ stocks: [{ id: 'portra400' }, { id: 'trix400' }, { id: failingFilm }] }),
    probe: async (_engine, path) => {
      fake.probed.push(path)
      fake.onProbe(path)
      if (!path.endsWith('.rw2')) return null
      return path.endsWith('huge.rw2') ? { width: 10000, height: 8000 } : { width: 4, height: 2 }
    },
    original: async () => ({ width: 4, height: 2, asShotWhite: { x: 0.3127, y: 0.329 } }),
    render: async (_engine, path, json) => {
      const request = JSON.parse(json)
      if (path.endsWith('broken.rw2')) throw Object.assign(new Error('cannot decode'), { code: 'open' })
      if (request.edit.stock === failingFilm) throw Object.assign(new Error('compile failed'), { code: 'render' })
      fake.active++
      fake.mostActive = Math.max(fake.mostActive, fake.active)
      fake.renders.push(path)
      await new Promise((resolve) => fake.gates.push(resolve))
      fake.active--
      return path.endsWith('big.rw2') ? BIG : SMALL
    },
  }
  fake.releaseAll = () => fake.gates.splice(0).forEach((resolve) => resolve())
  return fake
}

async function serve(options = {}) {
  const fake = options.fake ?? fakeAddon()
  const state = mkdtempSync(join(scratch, 'state-'))
  const instance = createRenderServer({
    loadAddon: options.loadAddon ?? (() => fake.addon),
    config: { originals: [photos], profiles: join(scratch, 'none'), state, films: options.films ?? [], warmUpSize: [4, 2] },
  })
  await new Promise((resolve) => instance.server.listen(0, '127.0.0.1', resolve))
  const port = instance.server.address().port
  const base = `http://127.0.0.1:${port}`
  // Renders finish as soon as they start, unless a test holds them.
  const timer = options.autoRelease === false ? null : setInterval(fake.releaseAll, 1)
  const close = () => {
    if (timer) clearInterval(timer)
    fake.releaseAll()
    instance.server.closeAllConnections()
    instance.server.close()
  }
  return { base, port, fake, instance, close }
}

const post = (base, body) =>
  fetch(`${base}/render`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) })
const errorOf = async (response) => [response.status, (await response.json()).error]
const nextTurn = () => new Promise((resolve) => setImmediate(resolve))

/** A POST /render whose response is not read until `read()`: a slow client. */
function slowPost(port, body) {
  const data = JSON.stringify(body)
  let response
  const headers = new Promise((resolve, reject) => {
    const request = httpRequest({ port, host: '127.0.0.1', method: 'POST', path: '/render', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } }, (r) => {
      response = r
      r.pause()
      resolve(r)
    })
    request.on('error', reject)
    request.end(data)
  })
  return {
    headers,
    read: async () => {
      const r = await headers
      const chunks = []
      r.on('data', (chunk) => chunks.push(chunk))
      r.resume()
      await new Promise((resolve) => r.on('end', resolve))
      return { status: r.statusCode, body: Buffer.concat(chunks) }
    },
    abort: () => response.destroy(),
  }
}

test('every error code in the contract, for the request that earns it', async () => {
  const { base, instance, close } = await serve()
  await instance.ready
  try {
    assert.deepEqual(await errorOf(await post(base, 'not json')), [400, 'invalid-body'])
    assert.deepEqual(await errorOf(await post(base, { original: '/x' })), [400, 'invalid-body'])
    assert.deepEqual(await errorOf(await post(base, { original: join(photos, 'small.rw2'), request: { light: { contrats: 1 } } })), [400, 'invalid-request'])
    assert.deepEqual(await errorOf(await post(base, { original: join(photos, 'small.rw2'), request: { film: { stock: 'nosuchfilm' } } })), [400, 'invalid-request'])
    assert.deepEqual(await errorOf(await post(base, { original: join(photos, 'small.rw2'), request: { processVersion: 2 } })), [400, 'unsupported-process-version'])
    assert.deepEqual(await errorOf(await post(base, { original: '/etc/passwd', request: {} })), [403, 'outside-originals'])
    assert.deepEqual(await errorOf(await post(base, { original: join(photos, 'missing.rw2'), request: {} })), [404, 'original-not-found'])
    assert.deepEqual(await errorOf(await post(base, { original: join(photos, 'huge.rw2'), request: {} })), [422, 'original-too-large'])
    assert.deepEqual(await errorOf(await post(base, { original: join(photos, 'broken.rw2'), request: {} })), [422, 'undecodable-original'])
    assert.deepEqual(await errorOf(await post(base, { original: join(photos, 'small.rw2'), request: { film: { stock: 'brokenfilm' } } })), [500, 'render-failed'])
    const big = JSON.stringify({ original: join(photos, 'small.rw2'), request: {}, padding: 'x'.repeat(LIMITS.bodyBytes) })
    assert.deepEqual(await errorOf(await post(base, big)), [413, 'body-too-large'])
  } finally {
    close()
  }
})

test('a render answers a 16-bit PNG of the engine\'s pixels with its size, process version and time', async () => {
  const { base, instance, close } = await serve()
  await instance.ready
  try {
    const response = await post(base, { original: join(photos, 'small.rw2'), request: { film: { stock: 'portra400' } } })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'image/png')
    assert.deepEqual(
      ['x-immich-render-width', 'x-immich-render-height', 'x-immich-render-process-version'].map((name) => response.headers.get(name)),
      ['4', '2', '1'],
    )
    assert.match(response.headers.get('x-immich-render-milliseconds'), /^\d+$/)
    const png = decodePNG16(Buffer.from(await response.arrayBuffer()))
    const source = new Uint16Array(SMALL.pixels.buffer, SMALL.pixels.byteOffset, 4 * 2 * 4)
    assert.deepEqual([png.width, png.height], [4, 2])
    assert.deepEqual([...png.rgb], [...source].filter((_, i) => i % 4 !== 3))
  } finally {
    close()
  }
})

test('/original describes an original: its size and as-shot white', async () => {
  const { base, instance, close } = await serve()
  await instance.ready
  try {
    const response = await fetch(`${base}/original?path=${encodeURIComponent(join(photos, 'small.rw2'))}`)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { width: 4, height: 2, asShotWhite: { x: 0.3127, y: 0.329 } })
  } finally {
    close()
  }
})

test('an original is refused before decoding when over the pixel limit, or when its size cannot be read', async () => {
  const { base, instance, close } = await serve()
  await instance.ready
  try {
    assert.equal((await post(base, { original: atLimit, request: {} })).status, 200)
    assert.deepEqual(await errorOf(await post(base, { original: overLimit, request: {} })), [422, 'original-too-large'])
    assert.deepEqual(await errorOf(await post(base, { original: join(photos, 'notes.txt'), request: {} })), [422, 'undecodable-original'])
    const described = await fetch(`${base}/original?path=${encodeURIComponent(join(photos, 'notes.txt'))}`)
    assert.deepEqual(await errorOf(described), [422, 'undecodable-original'])
  } finally {
    close()
  }
})

test('a request before the engine has loaded is refused as starting', async () => {
  let load
  const loading = new Promise((resolve) => (load = resolve))
  const fake = fakeAddon()
  const { base, instance, close } = await serve({ fake, loadAddon: () => loading.then(() => fake.addon) })
  try {
    assert.deepEqual(await errorOf(await post(base, { original: join(photos, 'small.rw2'), request: {} })), [503, 'starting'])
    const health = await fetch(`${base}/health`)
    assert.deepEqual([health.status, (await health.json()).status], [503, 'starting'])
  } finally {
    load()
    await instance.ready
    close()
  }
})

test('a path that leaves the originals, by .. or by a symlink, is refused', async () => {
  const { base, instance, close } = await serve()
  await instance.ready
  try {
    assert.deepEqual(await errorOf(await post(base, { original: `${photos}/../secret.txt`, request: {} })), [403, 'outside-originals'])
    assert.deepEqual(await errorOf(await post(base, { original: join(photos, 'escape.rw2'), request: {} })), [403, 'outside-originals'])
    const described = await fetch(`${base}/original?path=${encodeURIComponent(join(photos, 'escape.rw2'))}`)
    assert.deepEqual(await errorOf(described), [403, 'outside-originals'])
  } finally {
    close()
  }
})

test('renders run one at a time, and a full queue answers busy with Retry-After', async () => {
  const { base, fake, instance, close } = await serve({ autoRelease: false })
  const warm = setInterval(fake.releaseAll, 1)
  await instance.ready
  clearInterval(warm)
  fake.mostActive = 0
  fake.renders = []
  try {
    const body = { original: join(photos, 'small.rw2'), request: { film: { stock: 'portra400' } } }
    // Each request is sized just before it joins the queue; the turn after the last is sized, all
    // of them are in it.
    let sized = 0
    const full = new Promise((resolve) => (fake.onProbe = () => ++sized === LIMITS.queue && setImmediate(resolve)))
    const queued = Array.from({ length: LIMITS.queue }, () => post(base, body))
    await full
    fake.onProbe = () => {}
    const busy = await post(base, body)
    assert.equal(busy.headers.get('retry-after'), '30')
    assert.deepEqual(await errorOf(busy), [503, 'busy'])
    const release = setInterval(fake.releaseAll, 1)
    const responses = await Promise.all(queued)
    clearInterval(release)
    assert.deepEqual(responses.map((r) => r.status), queued.map(() => 200))
    assert.equal(fake.renders.length, LIMITS.queue)
    assert.equal(fake.mostActive, 1)
  } finally {
    close()
  }
})

test('a render holds its place until its response has been read, so a slow client delays the next', async () => {
  const { base, port, fake, instance, close } = await serve()
  await instance.ready
  fake.renders = []
  try {
    const first = slowPost(port, { original: join(photos, 'big.rw2'), request: {} })
    await first.headers
    // The second joins the queue in the turn after it is sized: then it must still be waiting,
    // as the first's response is not yet read.
    let startedWhileFirstUnread
    const queuedSecond = new Promise((resolve) => (fake.onProbe = () => setImmediate(() => resolve((startedWhileFirstUnread = fake.renders.length)))))
    const second = post(base, { original: join(photos, 'small.rw2'), request: {} })
    await queuedSecond
    assert.equal(startedWhileFirstUnread, 1)
    const read = await first.read()
    assert.equal(read.status, 200)
    assert.equal(decodePNG16(read.body).width, BIG.width)
    assert.equal((await second).status, 200)
    assert.equal(fake.renders.length, 2)
  } finally {
    close()
  }
})

test('a client that goes away frees its place', async () => {
  const { base, port, fake, instance, close } = await serve()
  await instance.ready
  try {
    const first = slowPost(port, { original: join(photos, 'big.rw2'), request: {} })
    await first.headers
    first.abort()
    assert.equal((await post(base, { original: join(photos, 'small.rw2'), request: {} })).status, 200)
  } finally {
    close()
  }
})

test('a response whose client has gone while it waited to drain still lets its place go', async () => {
  // As Node does when the client goes mid-response: writes stop draining, then `close`.
  const response = new EventEmitter()
  Object.assign(response, { destroyed: false, writeHead() {}, end() {}, write: () => false })
  const sent = sendRender(response, BIG, 1)
  await new Promise((resolve) => response.write = () => (setImmediate(resolve), false))
  response.emit('close')
  await sent
})

test('health is 503 until the films in use have compiled; a film that fails is not compiled; a film first rendered later is', async () => {
  const fake = fakeAddon()
  const { base, instance, close } = await serve({ fake, films: ['portra400', 'brokenfilm'], autoRelease: false })
  try {
    const warming = await fetch(`${base}/health`)
    assert.equal(warming.status, 503)
    assert.equal((await warming.json()).status, 'warming')
    const timer = setInterval(fake.releaseAll, 1)
    await instance.ready
    const ready = await fetch(`${base}/health`)
    assert.equal(ready.status, 200)
    const body = await ready.json()
    assert.equal(body.status, 'ready')
    assert.deepEqual(body.films.compiled, ['portra400'])
    assert.deepEqual(body.films.failed, ['brokenfilm'])
    assert.equal((await post(base, { original: join(photos, 'small.rw2'), request: { film: { stock: 'trix400' } } })).status, 200)
    clearInterval(timer)
    assert.deepEqual((await (await fetch(`${base}/health`)).json()).films.compiled, ['portra400', 'trix400'])
  } finally {
    close()
  }
})
