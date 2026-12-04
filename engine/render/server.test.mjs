// immich-render at its seam, the HTTP API (engine/request/README.md), with the native addon faked:
// these tests are about the server, not the engine. A real render is the parity test's.
// Run: node --test engine/render/*.test.mjs
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { LIMITS, createRenderServer } from './server.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'immich-render-test-'))
const photos = join(scratch, 'photos')
mkdirSync(photos)
writeFileSync(join(photos, 'small.rw2'), 'raw')
writeFileSync(join(photos, 'huge.rw2'), 'raw')
writeFileSync(join(photos, 'broken.rw2'), 'raw')
writeFileSync(join(scratch, 'secret.txt'), 'outside')
symlinkSync(join(scratch, 'secret.txt'), join(photos, 'escape.rw2'))

/** A fake addon: sizes by name, renders that wait for `release`, a film whose compile fails. */
function fakeAddon({ failingFilm = 'brokenfilm' } = {}) {
  const fake = { active: 0, mostActive: 0, renders: [], gates: [] }
  fake.addon = {
    create: () => ({}),
    describe: () => JSON.stringify({ stocks: [{ id: 'portra400' }, { id: failingFilm }] }),
    probe: (_engine, path) => (path.endsWith('huge.rw2') ? { width: 10000, height: 8000 } : { width: 4, height: 2 }),
    original: async () => ({ width: 4, height: 2, asShotWhite: null }),
    render: async (_engine, path, json) => {
      const request = JSON.parse(json)
      if (path.endsWith('broken.rw2')) throw Object.assign(new Error('cannot decode'), { code: 'open' })
      if (request.edit.stock === failingFilm) throw Object.assign(new Error('compile failed'), { code: 'render' })
      fake.active++
      fake.mostActive = Math.max(fake.mostActive, fake.active)
      fake.renders.push(path)
      await new Promise((resolve) => fake.gates.push(resolve))
      fake.active--
      return { width: 4, height: 2, pixels: Buffer.alloc(4 * 2 * 8) }
    },
  }
  // Renders finish when the test says; warm-up renders are released at once.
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
  const base = `http://127.0.0.1:${instance.server.address().port}`
  const timer = options.autoRelease === false ? null : setInterval(fake.releaseAll, 5)
  const close = () => {
    if (timer) clearInterval(timer)
    fake.releaseAll()
    instance.server.closeAllConnections()
    instance.server.close()
  }
  return { base, fake, instance, close }
}

const post = (base, body) =>
  fetch(`${base}/render`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) })
const errorOf = async (response) => [response.status, (await response.json()).error]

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

test('renders run one at a time, and a full queue answers busy', async () => {
  const { base, fake, instance, close } = await serve({ autoRelease: false })
  // The warm-up renders Film off: let it through first.
  const warm = setInterval(fake.releaseAll, 5)
  await instance.ready
  clearInterval(warm)
  fake.mostActive = 0
  fake.renders = []
  try {
    const body = { original: join(photos, 'small.rw2'), request: { film: { stock: 'portra400' } } }
    const queued = Array.from({ length: LIMITS.queue }, () => post(base, body))
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.deepEqual(await errorOf(await post(base, body)), [503, 'busy'])
    const release = setInterval(fake.releaseAll, 5)
    const responses = await Promise.all(queued)
    clearInterval(release)
    assert.deepEqual(responses.map((r) => r.status), queued.map(() => 200))
    assert.equal(fake.renders.length, LIMITS.queue)
    assert.equal(fake.mostActive, 1)
  } finally {
    close()
  }
})

test('health is 503 until the films in use have compiled, and a film that fails is not listed as compiled', async () => {
  const fake = fakeAddon()
  const { base, instance, close } = await serve({ fake, films: ['portra400', 'brokenfilm'], autoRelease: false })
  try {
    const warming = await fetch(`${base}/health`)
    assert.equal(warming.status, 503)
    assert.equal((await warming.json()).status, 'warming')
    const timer = setInterval(fake.releaseAll, 5)
    await instance.ready
    clearInterval(timer)
    const ready = await fetch(`${base}/health`)
    assert.equal(ready.status, 200)
    const body = await ready.json()
    assert.equal(body.status, 'ready')
    assert.deepEqual(body.films.compiled, ['portra400'])
    assert.deepEqual(body.films.failed, ['brokenfilm'])
  } finally {
    close()
  }
})

test('a JPEG and a PNG are sized from their headers', async () => {
  const { headerSize } = await import('./server.mjs')
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc2, 0, 11, 8, 0x0b, 0xb8, 0x0f, 0xa0, 3, 0, 0, 0])
  writeFileSync(join(scratch, 'sized.jpg'), jpeg)
  assert.deepEqual(headerSize(join(scratch, 'sized.jpg')), { width: 4000, height: 3000 })
  const png = Buffer.alloc(33)
  png.writeUInt32BE(0x89504e47, 0)
  png.write('IHDR', 12, 'latin1')
  png.writeUInt32BE(9000, 16)
  png.writeUInt32BE(7000, 20)
  writeFileSync(join(scratch, 'sized.png'), png)
  assert.deepEqual(headerSize(join(scratch, 'sized.png')), { width: 9000, height: 7000 })
})
