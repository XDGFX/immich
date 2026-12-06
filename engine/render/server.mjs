// Immich fork: immich-render, the HTTP server around the Linux engine library (addon.cpp). Its API
// is engine/request/README.md; how to build and run it is README.md beside this file.
//
// One render runs at a time: requests queue in order of arrival, at most LIMITS.queue of them. At
// start-up the films in use (the ones rendered before, remembered in the state directory, and
// IMMICH_RENDER_FILMS) and Film off are compiled by rendering a synthetic frame through each, ahead
// of any request.
import { EventEmitter } from 'node:events'
import { createServer } from 'node:http'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import {
  CAMERA_PROFILES,
  EngineRequestError,
  LensUnavailableError,
  PROCESS_VERSIONS,
  fotufilmRequest,
  parseEngineRequest,
} from '../request/engine-request.mjs'
import { createProfileStore } from './camera-profiles.mjs'
import { createLensProfileStore, readLensProfileBlob } from './lens-profiles.mjs'
import { createLensfunStore } from './lensfun-store.mjs'
import { readLensData } from '../request/lens-builtin.mjs'
import { imageSize, isSize } from './image-size.mjs'
import { encodePNG16 } from './png16.mjs'

/**
 * What the server refuses (engine/request/README.md). The pixel limit keeps a render inside the
 * container's 2 GB (engine/render/README.md): measured, a 24.2-megapixel raw with five films
 * compiled peaks at 1.75 GB, 33 bytes a pixel over a 0.95 GB base, which leaves room for 31
 * megapixels; 30 keeps a margin. More films compiled lower it (up to 0.18 GB each).
 */
export const LIMITS = {
  // The largest request the contract allows: masks at MASK_LIMITS, every point at full precision.
  bodyBytes: 16 * 1024 * 1024,
  queue: 8,
  megapixels: megapixelLimit(process.env.IMMICH_RENDER_MAX_MEGAPIXELS),
  // How long a render's response may take to send. A caller that stops reading holds the only
  // slot; after this it is cut off. A 30-megapixel PNG is about 240 MB, seconds on Docker's network.
  sendSeconds: 120,
}

/** IMMICH_RENDER_MAX_MEGAPIXELS, 30 when unset; anything but a positive number stops start-up. */
export function megapixelLimit(value) {
  if (value === undefined || value === '') return 30
  const limit = Number(value)
  if (!Number.isFinite(limit) || limit <= 0)
    throw new Error(`IMMICH_RENDER_MAX_MEGAPIXELS must be a positive number of megapixels, not ${JSON.stringify(value)}.`)
  return limit
}

const env = (name, fallback) => process.env[name] || fallback
export const defaultConfig = () => ({
  port: Number(env('IMMICH_RENDER_PORT', 3010)),
  originals: env('IMMICH_RENDER_ORIGINALS', '/photos').split(':').filter(Boolean),
  profiles: env('IMMICH_RENDER_PROFILES', '/profiles'),
  lensfun: env('IMMICH_RENDER_LENSFUN', '/opt/immich-render/lensfun'),
  state: env('IMMICH_RENDER_STATE', '/var/lib/immich-render'),
  films: env('IMMICH_RENDER_FILMS', '').split(',').map((film) => film.trim()).filter(Boolean),
  addon: env('IMMICH_RENDER_ADDON', new URL('immich_render.node', import.meta.url).pathname),
  warmUpSize: [4000, 3000],
  sendTimeoutMs: LIMITS.sendSeconds * 1000,
})

/**
 * Writes a render as a PNG and resolves once the response has finished or the client has gone: the
 * render's pixels stay alive until then, so the server holds its queue slot until then too. A
 * response whose client has gone never drains, hence the race with `close`; one not sent within
 * `timeoutMs` (a caller that stopped reading) is cut off.
 */
export async function sendRender(response, rendered, processVersion, { timeoutMs = LIMITS.sendSeconds * 1000 } = {}) {
  const gone = new Promise((resolve) => response.once('close', resolve))
  const timer = setTimeout(() => response.destroy(), timeoutMs)
  try {
    response.writeHead(200, {
      'content-type': 'image/png',
      'x-immich-render-width': rendered.width,
      'x-immich-render-height': rendered.height,
      'x-immich-render-process-version': processVersion,
      'x-immich-render-milliseconds': rendered.milliseconds,
    })
    for await (const part of encodePNG16(rendered)) {
      if (response.destroyed) return
      if (!response.write(part)) await Promise.race([new Promise((resolve) => response.once('drain', resolve)), gone])
    }
    if (!response.destroyed) response.end()
    await gone
  } finally {
    clearTimeout(timer)
  }
}

class HttpError extends Error {
  constructor(statusCode, code, message) {
    super(message)
    this.statusCode = statusCode
    this.code = code
  }
}

/**
 * The server, not yet listening. `loadAddon()` returns (or resolves to) the native addon; the
 * engine loads once the server is created, and `ready` resolves when the start-up compile is done.
 */
export function createRenderServer({ loadAddon, config: overrides = {} }) {
  const config = { ...defaultConfig(), ...overrides }
  const originals = config.originals.map((root) => resolve(root))
  const status = { status: 'starting', compiled: [], failed: [], pending: [] }
  let engine = null
  let stocks = new Set()
  // The only reader of the profiles folder; with no folder it offers no profiles.
  const profiles = createProfileStore(config.profiles)
  const lensProfiles = createLensProfileStore(config.profiles)
  const lensfun = createLensfunStore(config.lensfun ?? '/opt/immich-render/lensfun')
  let queue = Promise.resolve()
  let queued = 0
  // `queued` (the number accepted, the running one included) as each request joins the queue.
  const events = new EventEmitter()

  /** Runs `job` after every render queued before it; refuses when LIMITS.queue are waiting. */
  function enqueue(job, { counted = true } = {}) {
    if (counted && queued >= LIMITS.queue)
      throw new HttpError(503, 'busy', `${queued} renders are already waiting; try again later.`)
    if (counted) queued++
    const run = queue.then(job).finally(() => counted && queued--)
    queue = run.catch(() => {})
    if (counted) events.emit('queued', queued)
    return run
  }

  const filmsFile = () => join(config.state, 'films-in-use.json')
  function rememberedFilms() {
    try {
      return JSON.parse(readFileSync(filmsFile(), 'utf8')).filter((film) => typeof film === 'string')
    } catch {
      return []
    }
  }
  function remember(film) {
    const films = new Set(rememberedFilms())
    if (films.has(film)) return
    films.add(film)
    try {
      mkdirSync(config.state, { recursive: true })
      writeFileSync(filmsFile(), JSON.stringify([...films].sort()) + '\n')
    } catch (error) {
      console.warn(`immich-render: could not remember ${film}: ${error.message}`)
    }
  }

  /** The original's real path, if it is a readable file under an originals root. */
  async function originalPath(original) {
    if (typeof original !== 'string' || !original.startsWith('/'))
      throw new HttpError(400, 'invalid-body', '`original` must be an absolute path.')
    const inside = (path) => originals.some((root) => path === root || path.startsWith(root + sep))
    const asked = resolve(original)
    if (!inside(asked)) throw new HttpError(403, 'outside-originals', `${original} is not under ${originals.join(', ')}.`)
    let real
    try {
      real = await realpath(asked)
    } catch {
      throw new HttpError(404, 'original-not-found', `No readable file at ${original}.`)
    }
    const roots = await Promise.all(originals.map((root) => realpath(root).catch(() => root)))
    if (!roots.some((root) => real === root || real.startsWith(root + sep)))
      throw new HttpError(403, 'outside-originals', `${original} leads outside the originals.`)
    try {
      if (!(await stat(real)).isFile()) throw new Error('not a file')
    } catch {
      throw new HttpError(404, 'original-not-found', `No readable file at ${original}.`)
    }
    return real
  }

  /** GET /original's `lens`: the original's own lens fields and data, and the lens profiles for it. */
  async function lensOf(path, cameraModel) {
    const data = readLensData(new Uint8Array(await readFile(path)))
    const builtIn = data.builtIn
    return {
      make: data.lensMake,
      model: data.lensModel,
      focalLength: data.focalLength,
      aperture: data.aperture,
      distance: Number.isFinite(data.distance) ? data.distance : null,
      builtIn: {
        kind: builtIn?.kind ?? null,
        chromaticAberration: builtIn?.kind === 'dng-warp' && (builtIn.warp?.planes.length ?? 0) > 1,
        vignetting: builtIn?.kind === 'dng-warp' && !!builtIn.vignette,
      },
      adobe: (await lensProfiles.matching({ cameraMake: data.make, cameraModel: data.model, lensModel: data.lensModel, raw: !!cameraModel }))
        .map(({ name, file, digest, maker, model, matches }) => ({ name, file, digest, maker, model, matches })),
      lensfun: await lensfun.matching({ cameraMake: data.make, cameraModel: data.model, lensMake: data.lensMake, lensModel: data.lensModel }),
    }
  }

  /**
   * Refuses an original whose decoded frame would not fit the memory cap, before decoding it: a
   * raw sized by LibRaw, anything else by its header (image-size.mjs). A size neither can read is
   * refused too, as the limit cannot be checked. Resolves to the camera as a camera profile names
   * it, or null for an original that is not a camera raw.
   */
  async function checkSize(path) {
    const probed = await engine.addon.probe(engine.handle, path)
    const size = isSize(probed) ? probed : await imageSize(path)
    if (!isSize(size))
      throw new HttpError(422, 'undecodable-original', `${path} is not an image whose size immich-render can read.`)
    if (size.width * size.height > LIMITS.megapixels * 1e6)
      throw new HttpError(
        422,
        'original-too-large',
        `${size.width}x${size.height} is over the ${LIMITS.megapixels}-megapixel limit this container's memory allows.`,
      )
    return isSize(probed) && typeof probed.cameraModel === 'string' && probed.cameraModel ? probed.cameraModel : null
  }

  /** The camera profile blob for an original's camera, or a `profile-unavailable` refusal. */
  async function profileBlob(cameraModel, name, statusCode) {
    const blob = CAMERA_PROFILES.includes(name) && cameraModel ? await profiles.blob(cameraModel, name) : null
    if (!blob)
      throw new HttpError(
        statusCode,
        'profile-unavailable',
        CAMERA_PROFILES.includes(name)
          ? `No ${name} profile for ${cameraModel ?? 'this original (not a camera raw)'} in the profiles folder.`
          : `${JSON.stringify(name)} is not one of ${CAMERA_PROFILES.join(', ')}.`,
      )
    return blob
  }

  /** Validates an engine request for this engine: the schema, then the films it carries. */
  function engineRequest(request) {
    let parsed
    try {
      parsed = parseEngineRequest(request)
    } catch (error) {
      if (!(error instanceof EngineRequestError)) throw error
      const code = error.field === 'processVersion' ? 'unsupported-process-version' : 'invalid-request'
      throw new HttpError(400, code, error.message)
    }
    if (parsed.film.enabled && parsed.film.stock && !stocks.has(parsed.film.stock))
      throw new HttpError(400, 'invalid-request', `film.stock: ${parsed.film.stock} is not a film this engine carries`)
    return parsed
  }

  /** Whether a parsed request's crop or lens asks the geometry stage for anything. */
  const needsGeometry = ({ crop, lens }) =>
    (crop.enabled && (crop.quarterTurns || crop.mirror || crop.angle || crop.left || crop.top || crop.right !== 1 || crop.bottom !== 1)) ||
    lens.builtIn || (lens.enabled && lens.profile) || lens.vignetteAmount || lens.manualDistortion

  /**
   * What a geometry render needs besides the photograph's size, checked before it queues: the
   * original's own lens data, and the Adobe lens profile's numbers it names (else lens-unavailable).
   */
  async function lensContext(path, parsed) {
    if (!needsGeometry(parsed)) return null
    const lensData = readLensData(new Uint8Array(await readFile(path)))
    const profile = parsed.lens.enabled ? parsed.lens.profile : null
    let adobe = null
    if (profile?.source === 'adobe') {
      const blob = await lensProfiles.blob({ file: profile.file ?? null, digest: profile.digest ?? null })
      if (!blob) throw new HttpError(422, 'lens-unavailable', `No Adobe lens profile ${profile.file ?? profile.digest} in the profiles folder.`)
      adobe = readLensProfileBlob(blob)
    }
    let lensfunModel = null
    if (profile?.source === 'lensfun') {
      lensfunModel = await lensfun.modelFor({ cameraMake: lensData.make, cameraModel: lensData.model }, profile.maker, profile.model)
      if (!lensfunModel) throw new HttpError(422, 'lens-unavailable', `No Lensfun lens ${profile.maker} ${profile.model}.`)
    }
    if (parsed.lens.builtIn && !profile && !lensData.builtIn)
      throw new HttpError(422, 'lens-unavailable', 'This original carries no built-in lens correction.')
    return { lensData, adobe, lensfun: lensfunModel }
  }

  async function render(path, parsed, profile, lens) {
    const started = performance.now()
    let result
    try {
      if (lens) {
        // Opened once: its size gives the geometry its frame, then it renders.
        const opened = await (profile
          ? engine.addon.open(engine.handle, path, profile)
          : engine.addon.open(engine.handle, path))
        try {
          const translated = fotufilmRequest(parsed, 'linux', { photograph: { width: opened.width, height: opened.height }, ...lens })
          const geometry = translated.edit.immich.geometry
          result = await engine.addon.render(engine.handle, opened.image, JSON.stringify(translated),
            geometry?.width ?? opened.width, geometry?.height ?? opened.height)
        } finally {
          engine.addon.close(opened.image)
        }
      } else {
        const request = JSON.stringify(fotufilmRequest(parsed, 'linux'))
        result = await (profile
          ? engine.addon.render(engine.handle, path, request, profile)
          : engine.addon.render(engine.handle, path, request))
      }
    } catch (error) {
      if (error instanceof LensUnavailableError) throw new HttpError(422, 'lens-unavailable', error.message)
      if (error.code === 'open') throw new HttpError(422, 'undecodable-original', error.message)
      if (error.code === 'profile') throw new HttpError(422, 'profile-unavailable', error.message)
      throw new HttpError(500, 'render-failed', error.message)
    }
    const film = parsed.film.enabled && parsed.film.stock
    if (film) {
      remember(film)
      if (!status.compiled.includes(film)) status.compiled.push(film)
      status.failed = status.failed.filter((failed) => failed !== film)
    }
    return { ...result, milliseconds: Math.round(performance.now() - started) }
  }

  /** A frame for compiling the films: a 16-bit gradient the size of a large camera's photograph. */
  async function warmUpFrame() {
    const [width, height] = config.warmUpSize
    const pixels = Buffer.alloc(width * height * 8)
    const samples = new Uint16Array(pixels.buffer, pixels.byteOffset, width * height * 4)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++)
        samples.set([(x * 65535) / width, (y * 65535) / height, ((x + y) * 65535) / (width + height), 65535], (y * width + x) * 4)
    const parts = []
    for await (const part of encodePNG16({ width, height, pixels })) parts.push(part)
    const path = join(tmpdir(), `immich-render-warm-up-${process.pid}.png`)
    writeFileSync(path, Buffer.concat(parts))
    return path
  }

  async function warmUp() {
    const films = [...new Set([...rememberedFilms(), ...config.films])].filter((film) => stocks.has(film))
    status.pending = [...films, 'film-off']
    status.status = 'warming'
    const frame = await warmUpFrame()
    for (const film of [...films, null]) {
      const name = film ?? 'film-off'
      const request = film ? { film: { stock: film } } : { film: { enabled: false } }
      await enqueue(
        async () => {
          const started = performance.now()
          try {
            const warmed = await engine.addon.render(engine.handle, frame, JSON.stringify(fotufilmRequest(request, 'linux')))
            engine.addon.release?.(warmed.pixels)
            if (film) status.compiled.push(film)
            console.log(`immich-render: compiled ${name} in ${Math.round(performance.now() - started)} ms`)
          } catch (error) {
            if (film) status.failed.push(film)
            console.warn(`immich-render: could not compile ${name}: ${error.message}`)
          }
        },
        { counted: false },
      )
      status.pending = status.pending.filter((pending) => pending !== name)
    }
    status.status = 'ready'
  }

  function json(response, statusCode, body) {
    response.writeHead(statusCode, { 'content-type': 'application/json' })
    response.end(JSON.stringify(body))
  }

  async function readBody(request) {
    const chunks = []
    let size = 0
    for await (const chunk of request) {
      size += chunk.length
      if (size > LIMITS.bodyBytes) throw new HttpError(413, 'body-too-large', `The body is over ${LIMITS.bodyBytes} bytes.`)
      chunks.push(chunk)
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'))
    } catch {
      throw new HttpError(400, 'invalid-body', 'The body is not JSON.')
    }
  }

  async function handle(request, response) {
    const url = new URL(request.url, 'http://immich-render')
    if (request.method === 'GET' && url.pathname === '/health') {
      return json(response, status.status === 'ready' ? 200 : 503, {
        status: status.status,
        processVersions: PROCESS_VERSIONS,
        films: { compiled: status.compiled, pending: status.pending, failed: status.failed },
      })
    }
    if (request.method === 'GET' && url.pathname === '/original') {
      if (!engine) throw new HttpError(503, 'starting', 'The engine is still loading.')
      const path = await originalPath(url.searchParams.get('path'))
      const cameraModel = await checkSize(path)
      let described
      try {
        described = await enqueue(() => engine.addon.original(engine.handle, path))
      } catch (error) {
        if (error instanceof HttpError) throw error
        throw new HttpError(422, 'undecodable-original', error.message)
      }
      const cameraProfiles = cameraModel ? await profiles.available(cameraModel) : []
      const lens = await lensOf(path, cameraModel)
      return json(response, 200, { ...described, cameraModel, cameraProfiles, lens })
    }
    if (request.method === 'GET' && url.pathname === '/profile') {
      if (!engine) throw new HttpError(503, 'starting', 'The engine is still loading.')
      const name = url.searchParams.get('name')
      if (name === null) throw new HttpError(400, 'invalid-body', '`name` is required.')
      const path = await originalPath(url.searchParams.get('path'))
      const cameraModel = await checkSize(path)
      const blob = await profileBlob(cameraModel, name, 404)
      // Adobe's data: never kept by a cache between here and the browser.
      response.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': blob.length,
        'cache-control': 'no-store',
      })
      return response.end(blob)
    }
    if (request.method === 'GET' && url.pathname === '/lens-profile') {
      if (!engine) throw new HttpError(503, 'starting', 'The engine is still loading.')
      const file = url.searchParams.get('file'), digest = url.searchParams.get('digest')
      if (!file && !digest) throw new HttpError(400, 'invalid-body', '`file` or `digest` is required.')
      await originalPath(url.searchParams.get('path'))
      const blob = await lensProfiles.blob({ file, digest })
      if (!blob) throw new HttpError(404, 'lens-unavailable', `No Adobe lens profile ${file ?? digest} in the profiles folder.`)
      // Numbers from Adobe's files: never kept by a cache between here and the browser.
      response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': blob.length, 'cache-control': 'no-store' })
      return response.end(blob)
    }
    if (request.method !== 'POST' || url.pathname !== '/render')
      return json(response, 404, {
        error: 'not-found',
        message: 'POST /render, GET /original, GET /profile, GET /lens-profile or GET /health.',
      })
    const body = await readBody(request)
    if (!engine) throw new HttpError(503, 'starting', 'The engine is still loading.')
    if (!body || typeof body !== 'object' || !('original' in body) || !('request' in body))
      throw new HttpError(400, 'invalid-body', 'The body needs `original` and `request`.')
    const path = await originalPath(body.original)
    const parsed = engineRequest(body.request)
    const cameraModel = await checkSize(path)
    // A profile the container cannot serve is refused, never rendered as Camera default.
    const profile = parsed.cameraProfile ? await profileBlob(cameraModel, parsed.cameraProfile, 422) : null
    const lens = await lensContext(path, parsed)
    // A caller that leaves while its request waits is not rendered for.
    let gone = false
    response.once('close', () => (gone = true))
    await enqueue(async () => {
      if (gone) return
      const rendered = await render(path, parsed, profile, lens)
      try {
        await sendRender(response, rendered, parsed.processVersion, { timeoutMs: config.sendTimeoutMs })
      } finally {
        // The pixels are let go now, not when V8 collects them, so the next render has the memory.
        engine.addon.release?.(rendered.pixels)
      }
    })
  }

  const server = createServer((request, response) => {
    handle(request, response).catch((error) => {
      if (response.headersSent) return response.destroy(error)
      if (error instanceof HttpError) {
        if (error.code === 'busy') response.setHeader('retry-after', '30')
        return json(response, error.statusCode, { error: error.code, message: error.message })
      }
      console.error(error)
      json(response, 500, { error: 'render-failed', message: error.message })
    })
  })

  const ready = (async () => {
    await new Promise((r) => setImmediate(r))
    const addon = await loadAddon(config)
    engine = { addon, handle: addon.create() }
    stocks = new Set(JSON.parse(addon.describe(engine.handle)).stocks.map((stock) => stock.id))
    try {
      if (statSync(config.profiles).isDirectory()) console.log(`immich-render: profiles at ${config.profiles}`)
    } catch {
      console.log(`immich-render: no profiles folder at ${config.profiles}; no camera profiles are offered`)
    }
    await warmUp()
  })()
  return { server, ready, config, events }
}

export function start() {
  const { server, ready, config } = createRenderServer({
    loadAddon: (config) => createRequire(import.meta.url)(config.addon),
  })
  ready.catch((error) => {
    console.error(`immich-render: the engine did not load: ${error.message}`)
    process.exit(1)
  })
  server.listen(config.port, () => console.log(`immich-render: listening on ${config.port}`))
  return server
}

if (process.argv[1] === new URL(import.meta.url).pathname) start()
