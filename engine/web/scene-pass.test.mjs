// The browser's scene pass at its seam with the worker (scene-pass.js), against a fake worker whose
// "pass" is a box mean over the reach: the frame's rows reach the grids once, in order, and every
// tile's interior is the whole frame's.
// Run: node --test engine/web/
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createScenePass } from './scene-pass.js'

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

/** A worker whose pass replaces each sample by the mean of the samples within `reach` in its rectangle. */
function fakeWorker(reach) {
  const log = { rows: [], finished: 0, frame: null }
  const send = async (message) => {
    if (message.kind === 'plan') {
      log.frame = [message.width, message.height]
      return { reach }
    }
    if (message.kind === 'rows') {
      log.rows.push([message.top, message.rows])
      return {}
    }
    if (message.kind === 'finish') {
      log.finished++
      return {}
    }
    const { pixels, width, height } = message
    const out = new Float32Array(pixels.length)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++)
        for (let c = 0; c < 4; c++) {
          let sum = 0, n = 0
          for (let dy = -reach; dy <= reach; dy++)
            for (let dx = -reach; dx <= reach; dx++) {
              const px = x + dx, py = y + dy
              if (px < 0 || py < 0 || px >= width || py >= height) continue
              sum += pixels[(py * width + px) * 4 + c]
              n++
            }
          out[(y * width + x) * 4 + c] = sum / n
        }
    return { pixels: out }
  }
  return { log, send }
}

const decode = (pixels) => pixels.slice()

test('every tile’s interior is the whole frame’s, and the grids get every row once in order', async () => {
  const { source } = frame(700, 530)
  const whole = await createScenePass(fakeWorker(3).send, decode)(source, [0.5], { scale: 1 })
  const reference = fakeWorker(3)
  // The reference: one "tile" covering everything (reach makes no difference there).
  const all = (await reference.send({ kind: 'run', pixels: await source.read(0, 0, 700, 530), width: 700, height: 530 })).pixels
  assert.deepEqual(whole.read(0, 0, 700, 530), all)
  const { log, send } = fakeWorker(3)
  await createScenePass(send, decode)(source, [0.5], { scale: 1 })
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
  const whole = await run(source, [1], { scale: 1 })
  const rect = { x: 120, y: 40, width: 61, height: 35 }
  const part = await createScenePass(fakeWorker(2).send, decode)(source, [1], { scale: 1, rect })
  assert.deepEqual(part.read(130, 50, 20, 10), whole.read(130, 50, 20, 10))
  assert.throws(() => part.read(100, 50, 30, 10), /not run over this part/)
})

test('nothing to do gives the source back; the same values reuse the last pass', async () => {
  const { source } = frame(40, 30)
  assert.equal(await createScenePass(fakeWorker(-1).send, decode)(source, [0], { scale: 1 }), source)
  const run = createScenePass(fakeWorker(1).send, decode)
  const first = await run(source, [0.2], { scale: 0.5 })
  const reads = source.reads
  assert.equal(await run(source, [0.2], { scale: 0.5 }), first)
  assert.equal(source.reads, reads)
  assert.notEqual(await run(source, [0.3], { scale: 0.5 }), first)
})

test('a worker’s error rejects the pass and is not kept', async () => {
  const { source } = frame(20, 10)
  let fail = true
  const run = createScenePass(async (message) => (message.kind === 'plan' && fail ? { error: 'no module' } : { reach: -1 }), decode)
  await assert.rejects(run(source, [1], { scale: 1 }), /no module/)
  fail = false
  assert.equal(await run(source, [1], { scale: 1 }), source)
})
