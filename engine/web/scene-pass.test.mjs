// The browser's scene pass at its seam with the worker (scene-pass.js), against a fake worker whose
// "pass" is a box mean over the reach: the frame's rows reach the grids once, in order, and every
// tile's interior is the whole frame's.
// Run: node --test engine/web/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DETAIL_FIELDS } from '../request/immich-controls.mjs'
import { ScenePassSuperseded, createScenePass } from './scene-pass.js'

function frame(width, height) {
  const data = new Float32Array(width * height * 4)
  for (let i = 0; i < width * height; i++) data.set([(i * 7919) % 101, (i * 104729) % 97, i % 13, 1], 4 * i)
  const source = {
    width,
    height,
    reads: 0,
    read(x, y, w, h) {
      this.reads++
      const out = new Float32Array(w * h * 4)
      for (let row = 0; row < h; row++) out.set(data.subarray(((y + row) * width + x) * 4, ((y + row) * width + x + w) * 4), row * w * 4)
      return Promise.resolve(out)
    },
  }
  return { data, source }
}

/** Each sample by the mean of the samples within `by` of it in its rectangle. */
function boxMean(pixels, width, height, by) {
  const out = new Float32Array(pixels.length)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 4; c++) {
        let sum = 0, n = 0
        for (let dy = -by; dy <= by; dy++)
          for (let dx = -by; dx <= by; dx++) {
            const px = x + dx, py = y + dy
            if (px < 0 || py < 0 || px >= width || py >= height) continue
            sum += pixels[(py * width + px) * 4 + c]
            n++
          }
        out[(y * width + x) * 4 + c] = sum / n
      }
  return out
}

/**
 * A worker whose pass replaces each sample by the mean of the samples within `reach` in its
 * rectangle; `gridsFromMasks` says its plan needs the grids whatever the values. With `noise`,
 * while noise reduction is on, its pass is two: a mean within `noise` (its denoised scene), then
 * one within the rest of the reach of that.
 */
function fakeWorker(reach, gridsFromMasks = false, noise = 0) {
  const log = { rows: [], finished: 0, frame: null, messages: [], kept: new Set() }
  const send = async (message) => {
    log.messages.push(message.kind)
    if (message.kind === 'plan') {
      log.frame = [message.width, message.height]
      log.masks = message.masks
      // As the module says: grids for clarity, dehaze or halation (or, given, for a mask's).
      const grids = gridsFromMasks || ['clarity', 'dehaze', 'halationAmount'].some((field) => message.values[DETAIL_FIELDS.indexOf(field)] !== 0)
      log.noise = noise > 0 && message.values[DETAIL_FIELDS.indexOf('noiseLuminance')] > 0 ? noise : 0
      return { reach, grids, noise: log.noise }
    }
    if (message.kind === 'rows') {
      log.rows.push([message.top, message.rows])
      return {}
    }
    if (message.kind === 'keep') {
      log.kept.add(message.slot)
      return {}
    }
    if (message.kind === 'use') return { used: log.kept.has(message.slot) }
    if (message.kind === 'drop') {
      log.kept.delete(message.slot)
      return {}
    }
    if (message.kind === 'finish') {
      log.finished++
      return {}
    }
    const { pixels, width, height } = message
    if (message.kind === 'denoise') return { pixels: boxMean(pixels, width, height, log.noise) }
    if (message.kind === 'run-from') return { pixels: boxMean(message.denoised, width, height, reach - log.noise) }
    if (log.noise > 0) return { pixels: boxMean(boxMean(pixels, width, height, log.noise), width, height, reach - log.noise) }
    return { pixels: boxMean(pixels, width, height, reach) }
  }
  return { log, send }
}

const decode = (pixels) => pixels.slice()
/** The pass's values, in DETAIL_FIELDS order, with `set` (by field name) and every other at 0. */
const values = (set) => DETAIL_FIELDS.map((field) => set[field] ?? 0)

test('every tile’s interior is the whole frame’s, and the grids get every row once in order', async () => {
  const { source } = frame(700, 530)
  const whole = await createScenePass(fakeWorker(3).send, decode)(source, values({ clarity: 0.5 }), { scale: 1 })
  const reference = fakeWorker(3)
  // The reference: one "tile" covering everything (reach makes no difference there).
  const all = (await reference.send({ kind: 'run', pixels: await source.read(0, 0, 700, 530), width: 700, height: 530 })).pixels
  assert.deepEqual(whole.read(0, 0, 700, 530), all)
  const { log, send } = fakeWorker(3)
  await createScenePass(send, decode)(source, values({ clarity: 0.5 }), { scale: 1 })
  assert.deepEqual(log.frame, [700, 530])
  assert.equal(log.finished, 1)
  let next = 0
  for (const [top, rows] of log.rows) {
    assert.equal(top, next)
    next += rows
  }
  assert.equal(next, 530)
})

test('a rectangle is passed alone, reads inside it only, and matches the whole frame there', async () => {
  const { source } = frame(300, 200)
  const run = createScenePass(fakeWorker(2).send, decode)
  const whole = await run(source, values({ dehaze: 1 }), { scale: 1 })
  const rect = { x: 120, y: 40, width: 61, height: 35 }
  const part = await createScenePass(fakeWorker(2).send, decode)(source, values({ dehaze: 1 }), { scale: 1, rect })
  assert.deepEqual(part.read(130, 50, 20, 10), whole.read(130, 50, 20, 10))
  assert.throws(() => part.read(100, 50, 30, 10), /not run over this part/)
})

test('a grid stage over a frame made for a region only says it needs the whole frame, and reads no row', async () => {
  const { source } = frame(300, 200)
  // As the geometry stage makes a region's frame: its area, and nothing readable outside it.
  const area = { x: 60, y: 20, width: 140, height: 120 }
  const read = source.read.bind(source)
  source.area = area
  source.read = (x, y, w, h) => {
    if (x < area.x || y < area.y || x + w > area.x + area.width || y + h > area.y + area.height)
      throw new Error('The geometry stage was not run over this part of the frame.')
    return read(x, y, w, h)
  }
  const { log, send } = fakeWorker(2)
  const rect = { x: 100, y: 60, width: 40, height: 30 }
  await assert.rejects(
    createScenePass(send, decode)(source, values({ clarity: 0.5 }), { scale: 1, rect }),
    (error) => error.wholeFrame === true,
  )
  assert.deepEqual(log.rows, [])
  // Without a grid stage the same region passes.
  const part = await createScenePass(fakeWorker(2).send, decode)(source, values({ sharpenAmount: 1 }), { scale: 1, rect })
  assert.equal(part.width, 300)
})

test('plan says the reach and whether the grids are needed, and a region after it plans for itself', async () => {
  const { source } = frame(300, 200)
  const { log, send } = fakeWorker(4)
  const run = createScenePass(send, decode)
  const rect = { x: 100, y: 60, width: 40, height: 30 }
  await run(source, values({ sharpenAmount: 1 }), { scale: 1, rect })
  assert.deepEqual(await run.plan(300, 200, values({ clarity: 1 }), { scale: 1 }), { reach: 4, grids: true, kept: false })
  assert.deepEqual(await run.plan(300, 200, values({ sharpenAmount: 1 }), { scale: 1 }), { reach: 4, grids: false, kept: false })
  const plans = log.messages.filter((kind) => kind === 'plan').length
  await run(source, values({ sharpenAmount: 1 }), { scale: 1, rect: { ...rect, x: 150 } })
  assert.equal(log.messages.filter((kind) => kind === 'plan').length, plans + 1)
})

test("a scene's grids are kept: a change of sharpening or noise reduction reads no row again", async () => {
  const { source } = frame(300, 200)
  const { log, send } = fakeWorker(2)
  const run = createScenePass(send, decode)
  await run(source, values({ clarity: 0.5, sharpenAmount: 1 }), { scale: 1, scene: 'a' })
  const read = log.rows.length
  assert.equal(read, Math.ceil(200 / 64))

  const again = await run(source, values({ clarity: 0.5, sharpenAmount: 2, noiseLuminance: 0.3 }), { scale: 1, scene: 'a' })
  assert.equal(log.rows.length, read)
  assert.deepEqual(again.read(10, 10, 4, 4), (await createScenePass(fakeWorker(2).send, decode)(source, values({ clarity: 0.5 }), { scale: 1 })).read(10, 10, 4, 4))
  // Another clarity amount reads the same grids; another scene, or none, reads the rows again.
  await run(source, values({ clarity: 0.9 }), { scale: 1, scene: 'a' })
  assert.equal(log.rows.length, read)
  await run(source, values({ clarity: 0.5 }), { scale: 1, scene: 'b' })
  assert.equal(log.rows.length, 2 * read)
  await run(source, values({ clarity: 0.7 }), { scale: 1 })
  assert.equal(log.rows.length, 3 * read)
})

test("a region of a frame made only around it passes once its scene's grids are built from the whole frame", async () => {
  const whole = frame(300, 200)
  const part = frame(300, 200)
  // As the geometry stage makes a region's frame: its area, and nothing readable outside it.
  const area = { x: 60, y: 20, width: 140, height: 120 }
  const read = part.source.read.bind(part.source)
  part.source.area = area
  part.source.read = (x, y, w, h) => {
    if (x < area.x || y < area.y || x + w > area.x + area.width || y + h > area.y + area.height)
      throw new Error('The geometry stage was not run over this part of the frame.')
    return read(x, y, w, h)
  }
  const { log, send } = fakeWorker(2)
  const run = createScenePass(send, decode)
  const clear = values({ clarity: 0.5, sharpenAmount: 1 })
  const rect = { x: 100, y: 60, width: 40, height: 30 }
  assert.equal((await run.plan(300, 200, clear, { scale: 1, scene: 's' })).kept, false)
  await assert.rejects(run(part.source, clear, { scale: 1, rect, scene: 's' }), (error) => error.wholeFrame === true)

  await run.buildGrids(whole.source, clear, { scale: 1, scene: 's' })
  assert.equal(log.rows.length, Math.ceil(200 / 64))
  assert.equal((await run.plan(300, 200, clear, { scale: 1, scene: 's' })).kept, true)

  const passed = await run(part.source, clear, { scale: 1, rect, scene: 's' })
  assert.equal(log.rows.length, Math.ceil(200 / 64))
  const reference = await createScenePass(fakeWorker(2).send, decode)(whole.source, clear, { scale: 1 })
  assert.deepEqual(passed.read(110, 70, 20, 10), reference.read(110, 70, 20, 10))
})

test("a change after noise reduction starts from the denoised scene it kept, and matches the whole pass", async () => {
  const { source } = frame(700, 530)
  const { log, send } = fakeWorker(5, false, 2)
  const run = createScenePass(send, decode)
  const denoises = () => log.messages.filter((kind) => kind === 'denoise').length
  await run(source, values({ noiseLuminance: 0.4, sharpenAmount: 1 }), { scale: 1, scene: 'a' })
  const first = denoises()
  assert.ok(first > 0)

  const sharper = await run(source, values({ noiseLuminance: 0.4, sharpenAmount: 2 }), { scale: 1, scene: 'a' })
  assert.equal(denoises(), first)
  // The fused pass of the same values, from a pass that keeps nothing.
  const whole = await createScenePass(fakeWorker(5, false, 2).send, decode)(source, values({ noiseLuminance: 0.4, sharpenAmount: 2 }), { scale: 1 })
  assert.deepEqual(sharper.read(0, 0, 700, 530), whole.read(0, 0, 700, 530))

  // Noise reduction moved: denoised again.
  await run(source, values({ noiseLuminance: 0.5, sharpenAmount: 2 }), { scale: 1, scene: 'a' })
  assert.ok(denoises() > first)
})

test('a region inside the area a denoised scene was kept for starts from it too', async () => {
  const { source } = frame(300, 200)
  const { log, send } = fakeWorker(4, false, 1)
  const run = createScenePass(send, decode)
  await run(source, values({ noiseLuminance: 0.4, sharpenAmount: 1 }), { scale: 1, scene: 'a' })
  const denoises = log.messages.filter((kind) => kind === 'denoise').length
  const rect = { x: 100, y: 60, width: 40, height: 30 }

  const part = await run(source, values({ noiseLuminance: 0.4, sharpenAmount: 3 }), { scale: 1, rect, scene: 'a' })

  assert.equal(log.messages.filter((kind) => kind === 'denoise').length, denoises)
  const whole = await createScenePass(fakeWorker(4, false, 1).send, decode)(source, values({ noiseLuminance: 0.4, sharpenAmount: 3 }), { scale: 1 })
  assert.deepEqual(part.read(100, 60, 40, 30), whole.read(100, 60, 40, 30))
})

test('nothing to do gives the source back; the same values reuse the last pass', async () => {
  const { source } = frame(40, 30)
  assert.equal(await createScenePass(fakeWorker(-1).send, decode)(source, values({}), { scale: 1 }), source)
  const run = createScenePass(fakeWorker(1).send, decode)
  const first = await run(source, values({ texture: 0.2 }), { scale: 0.5 })
  const reads = source.reads
  assert.equal(await run(source, values({ texture: 0.2 }), { scale: 0.5 }), first)
  assert.equal(source.reads, reads)
  assert.notEqual(await run(source, values({ texture: 0.3 }), { scale: 0.5 }), first)
})

test('a worker’s error rejects the pass and is not kept', async () => {
  const { source } = frame(20, 10)
  let fail = true
  const run = createScenePass(async (message) => (message.kind === 'plan' && fail ? { error: 'no module' } : { reach: -1 }), decode)
  await assert.rejects(run(source, values({ clarity: 1 }), { scale: 1 }), /no module/)
  fail = false
  assert.equal(await run(source, values({ clarity: 1 }), { scale: 1 }), source)
})

test('with no grid stage on, no row is sent and only the region and its reach are read', async () => {
  const { source } = frame(300, 200)
  const reads = []
  const read = source.read.bind(source)
  source.read = (x, y, w, h) => (reads.push([x, y, w, h]), read(x, y, w, h))
  const { log, send } = fakeWorker(2)
  const rect = { x: 100, y: 60, width: 40, height: 30 }
  const sharpened = values({ sharpenAmount: 1, sharpenRadius: 1, noiseLuminance: 0.5 })
  const part = await createScenePass(send, decode)(source, sharpened, { scale: 1, rect })
  assert.deepEqual(log.rows, [])
  assert.deepEqual(reads, [[98, 58, 44, 34]])
  const whole = await createScenePass(fakeWorker(2).send, decode)(source, sharpened, { scale: 1 })
  assert.deepEqual(part.read(100, 60, 40, 30), whole.read(100, 60, 40, 30))
})

test('regions of one frame and values reuse the worker’s plan and grids; anything else plans again', async () => {
  const { source } = frame(300, 200)
  const { log, send } = fakeWorker(1)
  const run = createScenePass(send, decode)
  const clarity = values({ clarity: 0.4 })
  await run(source, clarity, { scale: 1, rect: { x: 0, y: 0, width: 50, height: 50 } })
  const planned = () => log.messages.filter((kind) => kind !== 'run').length
  const once = planned()
  await run(source, clarity, { scale: 1, rect: { x: 200, y: 120, width: 60, height: 50 } })
  assert.equal(planned(), once)
  await run(frame(300, 200).source, clarity, { scale: 1, rect: { x: 0, y: 0, width: 50, height: 50 } })
  await run(source, clarity, { scale: 1, rect: { x: 10, y: 10, width: 50, height: 50 } })
  assert.equal(planned(), 3 * once)
})

test('a newer pass of a frame stops an older one, queued or running, which rejects as superseded', async () => {
  const { source } = frame(1500, 600)
  const { log, send } = fakeWorker(0)
  let release, entered = false
  const gate = new Promise((resolve) => (release = resolve))
  const slow = async (message) => {
    if (message.kind === 'run' && !entered) {
      entered = true
      await gate
    }
    return send(message)
  }
  const run = createScenePass(slow, decode)
  const running = run(source, values({ texture: 0.1 }), { scale: 1 })
  // Wait until the first pass is inside its first tile.
  while (!entered) await new Promise((resolve) => setImmediate(resolve))
  const queued = run(source, values({ texture: 0.2 }), { scale: 1 })
  const newest = run(source, values({ texture: 0.3 }), { scale: 1 })
  release()
  await assert.rejects(running, (error) => error instanceof ScenePassSuperseded && error.superseded)
  await assert.rejects(queued, ScenePassSuperseded)
  await newest
  // Six tiles a pass: the first stopped after its first, the second never reached the worker.
  assert.equal(log.messages.filter((kind) => kind === 'run').length, 1 + 6)
  // Another frame's pass is not stopped by this one.
  const other = frame(40, 30).source
  const both = [run(other, values({ texture: 0.1 }), { scale: 1 }), run(source, values({ texture: 0.4 }), { scale: 1 })]
  await Promise.all(both)
})

test('masks reach the worker with the plan; the grids are fed when the plan says so; new masks plan again', async () => {
  const { source } = frame(120, 90)
  const { log, send } = fakeWorker(1, true)
  const run = createScenePass(send, decode)
  const masks = [1, 1, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 19]
  const first = await run(source, values({}), { scale: 1, masks })
  assert.deepEqual([...log.masks], masks)
  assert.ok(log.rows.length > 0, 'the grids get the rows though no global grid stage is on')
  assert.equal(await run(source, values({}), { scale: 1, masks }), first)
  const plans = log.messages.filter((kind) => kind === 'plan').length
  await run(source, values({}), { scale: 1, masks: [...masks.slice(0, 12), 20] })
  assert.equal(log.messages.filter((kind) => kind === 'plan').length, plans + 1)
})
