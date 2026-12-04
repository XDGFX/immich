// Immich fork: immich-render, the HTTP server around the Linux engine library (addon.cpp). Its API
// is engine/request/README.md; how to build and run it is README.md beside this file.
//
// One render runs at a time: requests queue in order of arrival. At start-up the films in use (the
// ones rendered before, remembered in the state directory, and IMMICH_RENDER_FILMS) and Film off
// are compiled by rendering a synthetic frame through each, ahead of any request.
import { createServer } from 'node:http'
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { EngineRequestError, PROCESS_VERSIONS, fotufilmRequest, parseEngineRequest } from '../request/engine-request.mjs'
import { encodePNG16 } from './png16.mjs'

const env = (name, fallback) => process.env[name] || fallback
export const config = {
  port: Number(env('IMMICH_RENDER_PORT', 3010)),
  originals: env('IMMICH_RENDER_ORIGINALS', '/photos').split(':').filter(Boolean).map((root) => resolve(root)),
  profiles: env('IMMICH_RENDER_PROFILES', '/profiles'),
  state: env('IMMICH_RENDER_STATE', '/var/lib/immich-render'),
  films: env('IMMICH_RENDER_FILMS', '').split(',').map((film) => film.trim()).filter(Boolean),
  addon: env('IMMICH_RENDER_ADDON', new URL('immich_render.node', import.meta.url).pathname),
}

const status = { status: 'starting', compiled: [], pending: [] }
let engine = null
let stocks = new Set()
let queue = Promise.resolve()

/** Runs `job` after every render queued before it. */
function enqueue(job) {
  const run = queue.then(job)
  queue = run.catch(() => {})
  return run
}

class HttpError extends Error {
  constructor(statusCode, code, message) {
    super(message)
    this.statusCode = statusCode
    this.code = code
  }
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
function originalPath(original) {
  if (typeof original !== 'string' || !original.startsWith('/'))
    throw new HttpError(400, 'invalid-body', '`original` must be an absolute path.')
  const inside = (path) => config.originals.some((root) => path === root || path.startsWith(root + sep))
  const asked = resolve(original)
  if (!inside(asked)) throw new HttpError(403, 'outside-originals', `${original} is not under ${config.originals.join(', ')}.`)
  let real
  try {
    real = realpathSync(asked)
    if (!statSync(real).isFile()) throw new Error('not a file')
  } catch {
    throw new HttpError(404, 'original-not-found', `No readable file at ${original}.`)
  }
  if (!inside(real)) throw new HttpError(403, 'outside-originals', `${original} leads outside the originals.`)
  return real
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

async function render(path, parsed) {
  const started = performance.now()
  const result = await engine.addon.render(engine.handle, path, JSON.stringify(fotufilmRequest(parsed, 'linux')))
  if (parsed.film.enabled && parsed.film.stock) remember(parsed.film.stock)
  return { ...result, milliseconds: Math.round(performance.now() - started) }
}

/** A frame for compiling the films: a 16-bit gradient the size of a large camera's photograph. */
async function warmUpFrame() {
  const width = 4000, height = 3000
  const pixels = Buffer.alloc(width * height * 8)
  const samples = new Uint16Array(pixels.buffer, pixels.byteOffset, width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      samples.set([(x * 65535) / width, (y * 65535) / height, ((x + y) * 65535) / (width + height), 65535], (y * width + x) * 4)
  const parts = []
  for await (const part of encodePNG16({ width, height, pixels })) parts.push(part)
  const path = join(tmpdir(), 'immich-render-warm-up.png')
  writeFileSync(path, Buffer.concat(parts))
  return path
}

async function warmUp() {
  const films = [...new Set([...rememberedFilms(), ...config.films])].filter((film) => stocks.has(film))
  status.pending = [...films, 'film-off']
  status.status = 'warming'
  const frame = await warmUpFrame()
  for (const film of [...films, null]) {
    const request = film ? { film: { stock: film } } : { film: { enabled: false } }
    await enqueue(async () => {
      const started = performance.now()
      try {
        await engine.addon.render(engine.handle, frame, JSON.stringify(fotufilmRequest(request, 'linux')))
        console.log(`immich-render: compiled ${film ?? 'Film off'} in ${Math.round(performance.now() - started)} ms`)
      } catch (error) {
        console.warn(`immich-render: could not compile ${film ?? 'Film off'}: ${error.message}`)
      }
    })
    status.pending = status.pending.filter((pending) => pending !== (film ?? 'film-off'))
    if (film) status.compiled.push(film)
  }
  status.status = 'ready'
}

function json(response, statusCode, body) {
  response.writeHead(statusCode, { 'content-type': 'application/json' })
  response.end(JSON.stringify(body))
}

async function readBody(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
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
      films: { compiled: status.compiled, pending: status.pending },
    })
  }
  if (request.method === 'GET' && url.pathname === '/original') {
    if (!engine) throw new HttpError(503, 'starting', 'The engine is still loading.')
    const path = originalPath(url.searchParams.get('path'))
    let described
    try {
      described = await enqueue(() => engine.addon.original(engine.handle, path))
    } catch (error) {
      throw new HttpError(422, 'undecodable-original', error.message)
    }
    return json(response, 200, described)
  }
  if (request.method !== 'POST' || url.pathname !== '/render')
    return json(response, 404, { error: 'not-found', message: 'POST /render, GET /original or GET /health.' })
  if (!engine) throw new HttpError(503, 'starting', 'The engine is still loading.')
  const body = await readBody(request)
  if (!body || typeof body !== 'object' || !('original' in body) || !('request' in body))
    throw new HttpError(400, 'invalid-body', 'The body needs `original` and `request`.')
  const path = originalPath(body.original)
  const parsed = engineRequest(body.request)
  let rendered
  try {
    rendered = await enqueue(() => render(path, parsed))
  } catch (error) {
    if (error.code === 'open') throw new HttpError(422, 'undecodable-original', error.message)
    throw new HttpError(500, 'render-failed', error.message)
  }
  response.writeHead(200, {
    'content-type': 'image/png',
    'x-immich-render-width': rendered.width,
    'x-immich-render-height': rendered.height,
    'x-immich-render-process-version': parsed.processVersion,
    'x-immich-render-milliseconds': rendered.milliseconds,
  })
  for await (const part of encodePNG16(rendered)) if (!response.write(part)) await new Promise((r) => response.once('drain', r))
  response.end()
}

export function start() {
  const server = createServer((request, response) => {
    handle(request, response).catch((error) => {
      if (response.headersSent) return response.destroy(error)
      if (error instanceof HttpError) return json(response, error.statusCode, { error: error.code, message: error.message })
      console.error(error)
      json(response, 500, { error: 'render-failed', message: error.message })
    })
  })
  server.listen(config.port, () => console.log(`immich-render: listening on ${config.port}`))
  setImmediate(() => {
    try {
      const addon = createRequire(import.meta.url)(config.addon)
      engine = { addon, handle: addon.create() }
      stocks = new Set(JSON.parse(addon.describe(engine.handle)).stocks.map((stock) => stock.id))
    } catch (error) {
      console.error(`immich-render: the engine did not load: ${error.message}`)
      process.exit(1)
    }
    try {
      if (statSync(config.profiles).isDirectory()) console.log(`immich-render: profiles at ${config.profiles}`)
    } catch {
      console.log(`immich-render: no profiles folder at ${config.profiles}; none is needed yet`)
    }
    warmUp().catch((error) => console.error(`immich-render: warm-up failed: ${error.message}`))
  })
  return server
}

if (process.argv[1] === new URL(import.meta.url).pathname) start()
