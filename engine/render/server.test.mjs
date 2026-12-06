// immich-render at its seam, the HTTP API (engine/request/README.md), with the native addon faked:
// these tests are about the server, not the engine. A real render is the parity test's.
// Run: node --test engine/render/*.test.mjs
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import { parseDCP, parseLookXMP, profileBlob } from './camera-profiles.mjs'
import { decodePNG16 } from './png16.mjs'
import { LIMITS, createRenderServer, megapixelLimit } from './server.mjs'
import { syntheticDCP, syntheticLookXMP, uniformTable } from './synthetic-profiles.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'immich-render-test-'))
const photos = join(scratch, 'photos')
mkdirSync(photos)
for (const name of ['small.rw2', 'other.rw2', 'huge.rw2', 'zero.rw2', 'broken.rw2', 'big.rw2', 'camera.rw2', 'refused-camera.rw2'])
  writeFileSync(join(photos, name), 'raw')
// A profiles folder of synthetic profiles (synthetic-profiles.mjs) for the camera camera.rw2 says it
// is, and a truncated one for another camera.
const profilesFolder = join(scratch, 'profiles')
mkdirSync(profilesFolder)
const testDCP = syntheticDCP({
  colorMatrix1: [0.9, -0.3, -0.05, -0.4, 1.2, 0.2, -0.05, 0.12, 0.6],
  forwardMatrix1: [0.6, 0.25, 0.1, 0.27, 0.7, 0.03, 0.05, 0.0, 0.78],
  hueSatMap: uniformTable(6, 3, 1, [10, 1, 1]),
})
const testLook = syntheticLookXMP({ table: uniformTable(4, 3, 2, [2, 1, 1]) })
writeFileSync(join(profilesFolder, 'Test Camera Adobe Standard.dcp'), testDCP)
writeFileSync(join(profilesFolder, 'Truncated Camera Adobe Standard.dcp'), syntheticDCP({ cameraModel: 'Truncated Camera', colorMatrix1: [1, 0, 0, 0, 1, 0, 0, 0, 1] }).subarray(0, 120))
writeFileSync(join(profilesFolder, 'Adobe Color.xmp'), testLook)
const testBlob = (name) => profileBlob(parseDCP(testDCP), name === 'Adobe Color' ? parseLookXMP(testLook) : null)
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

/**
 * A fake addon: raws sized by name, renders that wait for `releaseAll`, a film whose compile fails.
 * `freed` lists the pixels the server let go (addon.release), and `freedAtStart` how many had been
 * let go when each render started.
 */
function fakeAddon({ failingFilm = 'brokenfilm' } = {}) {
  const fake = { active: 0, mostActive: 0, renders: [], gates: [], probed: [], freed: [], freedAtStart: [], profiles: [], onProbe: () => {} }
  fake.addon = {
    create: () => ({}),
    describe: () => JSON.stringify({ stocks: [{ id: 'portra400' }, { id: 'trix400' }, { id: failingFilm }] }),
    probe: async (_engine, path) => {
      fake.probed.push(path)
      fake.onProbe(path)
      if (!path.endsWith('.rw2')) return null
      if (path.endsWith('zero.rw2')) return { width: 0, height: 0 }
      if (path.endsWith('refused-camera.rw2')) return { width: 4, height: 2, cameraModel: 'Truncated Camera' }
      if (path.endsWith('camera.rw2')) return { width: 4, height: 2, cameraModel: 'Test Camera' }
      return path.endsWith('huge.rw2') ? { width: 10000, height: 8000 } : { width: 4, height: 2, cameraModel: null }
    },
    release: (pixels) => fake.freed.push(pixels),
    original: async () => ({ width: 4, height: 2, asShotWhite: { x: 0.3127, y: 0.329 }, orientation: 6 }),
    // An opened original renders at the size its request's geometry gives (the 4th and 5th arguments).
    open: async (_engine, path, profile) => {
      if (path.endsWith('broken.rw2')) throw Object.assign(new Error('cannot decode'), { code: 'open' })
      fake.opened = (fake.opened ?? 0) + 1
      return { image: { path, profile }, width: 4, height: 2 }
    },
    close: () => (fake.closed = (fake.closed ?? 0) + 1),
    render: async (_engine, target, json, profileOrWidth, height) => {
      const opened = typeof target === 'object'
      const path = opened ? target.path : target
      const profile = opened ? target.profile : profileOrWidth
      if (opened) fake.sizes = [...(fake.sizes ?? []), [profileOrWidth, height]]
      const request = JSON.parse(json)
      fake.profiles.push(profile ?? null)
      if (path.endsWith('broken.rw2')) throw Object.assign(new Error('cannot decode'), { code: 'open' })
      if (profile && fake.refuseProfiles) throw Object.assign(new Error('camera profile: refused'), { code: 'profile' })
      if (request.edit.stock === failingFilm) throw Object.assign(new Error('compile failed'), { code: 'render' })
      fake.active++
      fake.mostActive = Math.max(fake.mostActive, fake.active)
      fake.renders.push(path)
      fake.freedAtStart.push(fake.freed.length)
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
    config: {
      originals: [photos], profiles: options.profiles ?? join(scratch, 'none'), state, films: options.films ?? [], warmUpSize: [4, 2],
      ...(options.sendTimeoutMs ? { sendTimeoutMs: options.sendTimeoutMs } : {}),
    },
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

const post = (base, body, signal) =>
  fetch(`${base}/render`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body), signal })
const errorOf = async (response) => [response.status, (await response.json()).error]
const nextTurn = () => new Promise((resolve) => setImmediate(resolve))
/** Resolves when the server's queue holds `count` accepted requests (its `queued` event). */
const queuedTo = (instance, count) =>
  new Promise((resolve) => instance.events.on('queued', function seen(queued) {
    if (queued !== count) return
    instance.events.off('queued', seen)
    resolve()
  }))
/** The server's own response to the next request, as Node made it. */
const nextResponse = (instance) => new Promise((resolve) => instance.server.once('request', (_request, response) => resolve(response)))
// A test that would hang on a regression fails instead.
const BOUNDED = { timeout: 10_000 }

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
      // Rejects if the server cut the response off before its end.
      for await (const chunk of r) chunks.push(chunk)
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
    // A lens a container lacks is refused before it is queued, never rendered without the correction.
    assert.deepEqual(await errorOf(await post(base, { original: join(photos, 'small.rw2'), request: { lens: { builtIn: true } } })), [422, 'lens-unavailable'])
    assert.deepEqual(
      await errorOf(await post(base, { original: join(photos, 'small.rw2'), request: { lens: { profile: { source: 'adobe', file: 'none.lcp' } } } })),
      [422, 'lens-unavailable'],
    )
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

test('a crop opens the original once, renders it at the frame’s size, and closes it', async () => {
  const fake = fakeAddon()
  const { base, close, instance } = await serve({ fake })
  await instance.ready
  try {
    assert.equal((await post(base, { original: join(photos, 'small.rw2'), request: { crop: { left: 0.5 } } })).status, 200)
    // The fake's original is 4 × 2: half its width is a 2 × 2 frame.
    assert.deepEqual(fake.sizes, [[2, 2]])
    assert.deepEqual([fake.opened, fake.closed], [1, 1])
  } finally {
    close()
  }
})

test('/original describes an original: its size, as-shot white, camera and camera profiles', async () => {
  const described = (base, name) => fetch(`${base}/original?path=${encodeURIComponent(join(photos, name))}`).then((r) => r.json())
  const lens = {
    make: null, model: null, focalLength: null, aperture: null, distance: null,
    builtIn: { kind: null, chromaticAberration: false, vignetting: false }, adobe: [], lensfun: [],
  }
  const white = { width: 4, height: 2, asShotWhite: { x: 0.3127, y: 0.329 }, orientation: 6, lens }
  const without = await serve()
  const withFolder = await serve({ profiles: profilesFolder })
  await Promise.all([without.instance.ready, withFolder.instance.ready])
  try {
    assert.deepEqual(await described(without.base, 'camera.rw2'), { ...white, cameraModel: 'Test Camera', cameraProfiles: [] })
    assert.deepEqual(await described(withFolder.base, 'camera.rw2'), {
      ...white,
      cameraModel: 'Test Camera',
      cameraProfiles: ['Adobe Standard', 'Adobe Color'],
    })
    // A raw LibRaw names no camera for, a camera whose only DCP is truncated, and not a raw.
    assert.deepEqual(await described(withFolder.base, 'small.rw2'), { ...white, cameraModel: null, cameraProfiles: [] })
    assert.deepEqual((await described(withFolder.base, 'refused-camera.rw2')).cameraProfiles, [])
    assert.deepEqual(await described(withFolder.base, 'at-limit.png'), { ...white, cameraModel: null, cameraProfiles: [] })
  } finally {
    without.close()
    withFolder.close()
  }
})

test('/profile serves the blob for an original and a profile name, or refuses it typed', async () => {
  const profile = (base, name, profileName) =>
    fetch(`${base}/profile?path=${encodeURIComponent(name)}${profileName === undefined ? '' : `&name=${encodeURIComponent(profileName)}`}`)
  const without = await serve()
  const withFolder = await serve({ profiles: profilesFolder })
  await Promise.all([without.instance.ready, withFolder.instance.ready])
  try {
    for (const name of ['Adobe Standard', 'Adobe Color']) {
      const response = await profile(withFolder.base, join(photos, 'camera.rw2'), name)
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('content-type'), 'application/octet-stream')
      assert.equal(response.headers.get('cache-control'), 'no-store')
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), testBlob(name))
    }
    const refusals = [
      [without.base, join(photos, 'camera.rw2'), 'Adobe Standard', [404, 'profile-unavailable']],
      [withFolder.base, join(photos, 'camera.rw2'), 'Adobe Vivid', [404, 'profile-unavailable']],
      [withFolder.base, join(photos, 'camera.rw2'), '../Adobe Standard', [404, 'profile-unavailable']],
      [withFolder.base, join(photos, 'refused-camera.rw2'), 'Adobe Standard', [404, 'profile-unavailable']],
      [withFolder.base, atLimit, 'Adobe Standard', [404, 'profile-unavailable']],
      [withFolder.base, join(photos, 'camera.rw2'), undefined, [400, 'invalid-body']],
      [withFolder.base, `${photos}/../secret.txt`, 'Adobe Standard', [403, 'outside-originals']],
      [withFolder.base, join(photos, 'escape.rw2'), 'Adobe Standard', [403, 'outside-originals']],
      [withFolder.base, join(photos, 'missing.rw2'), 'Adobe Standard', [404, 'original-not-found']],
    ]
    for (const [base, path, name, expected] of refusals)
      assert.deepEqual(await errorOf(await profile(base, path, name)), expected, `${path} ${name}`)
  } finally {
    without.close()
    withFolder.close()
  }
})

test('a render naming a camera profile reads the original through its blob, and is refused when there is none', async () => {
  const camera = join(photos, 'camera.rw2')
  const without = await serve()
  const withFolder = await serve({ profiles: profilesFolder })
  await Promise.all([without.instance.ready, withFolder.instance.ready])
  try {
    assert.equal((await post(withFolder.base, { original: camera, request: { cameraProfile: 'Adobe Color' } })).status, 200)
    assert.equal((await post(withFolder.base, { original: camera, request: {} })).status, 200)
    // After the start-up compile's render: the profiled one, then Camera default.
    assert.deepEqual(withFolder.fake.profiles.slice(-2), [testBlob('Adobe Color'), null])
    // Never Camera default instead: refused before anything renders.
    const rendersBefore = without.fake.renders.length
    assert.deepEqual(await errorOf(await post(without.base, { original: camera, request: { cameraProfile: 'Adobe Standard' } })), [422, 'profile-unavailable'])
    assert.deepEqual(await errorOf(await post(withFolder.base, { original: atLimit, request: { cameraProfile: 'Adobe Standard' } })), [422, 'profile-unavailable'])
    assert.equal(without.fake.renders.length, rendersBefore)
    assert.deepEqual(
      await errorOf(await post(withFolder.base, { original: camera, request: { requestVersion: 1, cameraProfile: 'Adobe Standard' } })),
      [400, 'invalid-request'],
    )
    // The engine refusing the blob is the same refusal.
    withFolder.fake.refuseProfiles = true
    assert.deepEqual(await errorOf(await post(withFolder.base, { original: camera, request: { cameraProfile: 'Adobe Standard' } })), [422, 'profile-unavailable'])
  } finally {
    without.close()
    withFolder.close()
  }
})

test('an original is refused before decoding when over the pixel limit, or when its size cannot be read', async () => {
  const { base, instance, close } = await serve()
  await instance.ready
  try {
    assert.equal((await post(base, { original: atLimit, request: {} })).status, 200)
    assert.deepEqual(await errorOf(await post(base, { original: overLimit, request: {} })), [422, 'original-too-large'])
    assert.deepEqual(await errorOf(await post(base, { original: join(photos, 'notes.txt'), request: {} })), [422, 'undecodable-original'])
    // A size that is not positive, from LibRaw or a header, is no size.
    assert.deepEqual(await errorOf(await post(base, { original: join(photos, 'zero.rw2'), request: {} })), [422, 'undecodable-original'])
    assert.deepEqual(await errorOf(await post(base, { original: pngHeader('empty.png', 0, 0), request: {} })), [422, 'undecodable-original'])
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
    const full = queuedTo(instance, LIMITS.queue)
    const queued = Array.from({ length: LIMITS.queue }, () => post(base, body))
    await full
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

test('a render holds its place until its response has been read, and lets its pixels go before the next', BOUNDED, async () => {
  const { base, port, fake, instance, close } = await serve()
  await instance.ready
  fake.renders = []
  fake.freed = []
  fake.freedAtStart = []
  try {
    const first = slowPost(port, { original: join(photos, 'big.rw2'), request: {} })
    await first.headers
    // The second is in the queue; a turn later it must still be waiting, as the first is unread.
    const queuedSecond = queuedTo(instance, 2)
    const second = post(base, { original: join(photos, 'small.rw2'), request: {} })
    await queuedSecond
    await nextTurn()
    assert.equal(fake.renders.length, 1)
    assert.equal(fake.freed.length, 0)
    const read = await first.read()
    assert.equal(read.status, 200)
    assert.equal(decodePNG16(read.body).width, BIG.width)
    assert.equal((await second).status, 200)
    assert.deepEqual(fake.renders.map((path) => basename(path)), ['big.rw2', 'small.rw2'])
    // The first render's pixels were let go before the second started.
    // By identity: a failing deepEqual would spend minutes printing 8 MB.
    assert.ok(fake.freed[0] === BIG.pixels, 'the big render pixels were let go')
    assert.deepEqual(fake.freedAtStart, [0, 1])
  } finally {
    close()
  }
})

test('a client that goes away mid-response frees its place, even while the response waits to drain', BOUNDED, async () => {
  const { base, port, fake, instance, close } = await serve()
  await instance.ready
  fake.freed = []
  try {
    // The server's own response: wait until a write reports a full socket, so it waits on drain.
    const response = nextResponse(instance)
    const first = slowPost(port, { original: join(photos, 'big.rw2'), request: {} })
    const server = await response
    const blocked = new Promise((resolve) => {
      const write = server.write.bind(server)
      server.write = (...args) => {
        const flushed = write(...args)
        if (!flushed) resolve()
        return flushed
      }
    })
    await blocked
    first.abort()
    assert.equal((await post(base, { original: join(photos, 'small.rw2'), request: {} })).status, 200)
    assert.ok(fake.freed[0] === BIG.pixels, 'the big render pixels were let go')
  } finally {
    close()
  }
})

test('a response not read within the send limit is cut off, and its place freed', BOUNDED, async () => {
  const { base, port, instance, close } = await serve({ sendTimeoutMs: 300 })
  await instance.ready
  try {
    const first = slowPost(port, { original: join(photos, 'big.rw2'), request: {} })
    await first.headers
    assert.equal((await post(base, { original: join(photos, 'small.rw2'), request: {} })).status, 200)
    await assert.rejects(first.read())
  } finally {
    close()
  }
})

test('a request whose client left while it waited is not rendered', BOUNDED, async () => {
  const { base, fake, instance, close } = await serve({ autoRelease: false })
  const warm = setInterval(fake.releaseAll, 1)
  await instance.ready
  clearInterval(warm)
  fake.renders = []
  try {
    const first = post(base, { original: join(photos, 'small.rw2'), request: {} })
    await queuedTo(instance, 1)
    // The second waits behind the first; its client leaves, and the server sees it go.
    const leaving = new AbortController()
    const secondResponse = nextResponse(instance)
    const second = post(base, { original: join(photos, 'other.rw2'), request: {} }, leaving.signal).catch((error) => error)
    const serverSide = await secondResponse
    await queuedTo(instance, 2)
    const closed = new Promise((resolve) => serverSide.once('close', resolve))
    leaving.abort()
    await closed
    assert.equal((await second).name, 'AbortError')
    const release = setInterval(fake.releaseAll, 1)
    assert.equal((await first).status, 200)
    assert.equal((await post(base, { original: join(photos, 'big.rw2'), request: {} })).status, 200)
    clearInterval(release)
    assert.deepEqual(fake.renders.map((path) => basename(path)), ['small.rw2', 'big.rw2'])
  } finally {
    close()
  }
})

test('IMMICH_RENDER_MAX_MEGAPIXELS: 30 when unset, refused at start-up unless a positive number', () => {
  assert.equal(megapixelLimit(undefined), 30)
  assert.equal(megapixelLimit('45.5'), 45.5)
  for (const value of ['thirty', '0', '-3', 'NaN', 'Infinity'])
    assert.throws(() => megapixelLimit(value), /must be a positive number/, value)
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

test('the body limit holds the largest request the contract allows: masks at their limits, points at full precision', async () => {
  const { MASK_LIMITS, parseEngineRequest } = await import('../request/engine-request.mjs')
  const point = { x: -0.12345678901234567, y: 10.987654321098765 }
  const stroke = { size: 399.99999999999994, feather: 59.999999999999986, flow: 99.99999999999999, density: 99.99999999999999, erase: false, pts: Array(10000).fill(point) }
  const brush = (strokes) => ({ kind: 'brush', op: 'intersect', invert: false, strokes })
  const strokes = Array(MASK_LIMITS.points / 10000 - 1).fill(stroke)
  // The rest of the strokes allowed, one point each, spread over the masks.
  const short = { ...stroke, pts: [point] }
  const masks = Array.from({ length: 32 }, (_, m) => ({
    adjustments: { exposure: -3.9999999999999996, colourHue: 359.99999999999994 },
    comps: m === 0 ? [brush(strokes)] : [brush(Array(Math.floor((MASK_LIMITS.strokes - strokes.length) / 31)).fill(short))],
  }))
  const body = JSON.stringify({ original: '/photos/' + 'a'.repeat(200), request: { requestVersion: 5, masks } })
  assert.doesNotThrow(() => parseEngineRequest(JSON.parse(body).request))
  assert.ok(Buffer.byteLength(body) <= LIMITS.bodyBytes, `${Buffer.byteLength(body)} bytes`)
})
