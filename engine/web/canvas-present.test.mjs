import assert from 'node:assert/strict'
import { test } from 'node:test'

// A recording stand-in for WebGPU, enough for the presenter: no GPU is needed to see what it sizes
// and what it tells its shaders.
globalThis.GPUBuffer = class {}
globalThis.GPUBufferUsage = { STORAGE: 1, COPY_SRC: 2, MAP_READ: 4, COPY_DST: 8, UNIFORM: 16 }
globalThis.GPUMapMode = { READ: 1 }
globalThis.navigator ??= {}
Object.defineProperty(globalThis.navigator, 'gpu', { value: { getPreferredCanvasFormat: () => 'bgra8unorm' }, configurable: true })
const { createPresenter } = await import('../fotufilm/web/src/canvas-present.js')

const fakeDevice = () => {
  const written = []
  const pass = { setPipeline() {}, setBindGroup() {}, draw() {}, dispatchWorkgroups() {}, end() {} }
  const buffer = () => Object.assign(new GPUBuffer(), { mapAsync: () => Promise.resolve(), getMappedRange: () => new ArrayBuffer(4 * 512 * 512), unmap() {} })
  const pipeline = { getBindGroupLayout: () => ({}) }
  return {
    written,
    createShaderModule: () => ({}),
    createRenderPipeline: () => pipeline,
    createComputePipeline: () => pipeline,
    createBuffer: buffer,
    createBindGroup: () => ({}),
    createCommandEncoder: () => ({ beginRenderPass: () => pass, beginComputePass: () => pass, copyBufferToBuffer() {}, finish: () => ({}) }),
    queue: { writeBuffer: (_, __, data) => written.push([...data]), submit() {} },
  }
}
const fakeCanvas = () => {
  const canvas = { width: 300, height: 150, resized: 0 }
  let width = 300, height = 150
  Object.defineProperty(canvas, 'width', { get: () => width, set: (value) => { width = value; canvas.resized++ } })
  Object.defineProperty(canvas, 'height', { get: () => height, set: (value) => { height = value } })
  canvas.getContext = () => ({ configure() {}, getCurrentTexture: () => ({ createView: () => ({}) }) })
  return canvas
}

test("a drag's frames are drawn scaled into the settled frame's canvas, which keeps its size until a settled frame changes it", () => {
  const presenter = createPresenter()
  const canvas = fakeCanvas()
  presenter.setCanvas(canvas)
  const device = fakeDevice()
  const frame = new GPUBuffer()
  assert.equal(presenter.present(device, frame, 0, 2270, 1703, 'srgb'), 0)
  assert.deepEqual([canvas.width, canvas.height], [2270, 1703])
  const settled = canvas.resized

  // Drag frames of the same shape: the canvas is not resized (which would clear it); the shader is
  // told the canvas's size, to scale the frame into it.
  presenter.present(device, frame, 0, 800, 600, 'srgb', { drag: true, sample: false })
  presenter.present(device, frame, 0, 1600, 1200, 'srgb', { drag: true, sample: false })
  assert.equal(canvas.resized, settled)
  assert.deepEqual([canvas.width, canvas.height], [2270, 1703])
  assert.deepEqual(device.written.at(-1).slice(0, 2), [1600, 1200])
  assert.deepEqual(device.written.at(-1).slice(4, 6), [2270, 1703])

  // A settled frame of another size sizes the canvas to it.
  presenter.present(device, frame, 0, 1800, 1350, 'srgb')
  assert.deepEqual([canvas.width, canvas.height], [1800, 1350])
})

test("a drag frame of another shape than the canvas (the crop changed) sizes it, as it would be wrong scaled", () => {
  const presenter = createPresenter()
  const canvas = fakeCanvas()
  presenter.setCanvas(canvas)
  const device = fakeDevice()
  presenter.present(device, new GPUBuffer(), 0, 2270, 1703, 'srgb')
  presenter.present(device, new GPUBuffer(), 0, 1000, 1000, 'srgb', { drag: true, sample: false })
  assert.deepEqual([canvas.width, canvas.height], [1000, 1000])
})

test('in bitmap mode a frame is handed over whole, only after its drawing is submitted, and each frame configures the context afresh', () => {
  const presenter = createPresenter()
  const device = fakeDevice()
  let submits = 0
  const submit = device.queue.submit
  device.queue.submit = (...args) => {
    submits++
    return submit(...args)
  }
  let configures = 0
  const canvas = fakeCanvas()
  const transfers = []
  canvas.getContext = () => ({
    configure() {
      configures++
    },
    getCurrentTexture: () => ({ createView: () => ({}) }),
  })
  canvas.transferToImageBitmap = () => {
    const bitmap = { submitsBefore: submits }
    transfers.push(bitmap)
    return bitmap
  }
  presenter.setCanvas(canvas, { bitmap: true })
  assert.equal(presenter.takeBitmap(), null)

  presenter.present(device, new GPUBuffer(), 0, 1600, 1200, 'srgb', { sample: false })
  const first = presenter.takeBitmap()
  assert.equal(first, transfers[0])
  assert.ok(first.submitsBefore >= 1, 'handed over before its drawing was submitted')
  assert.equal(presenter.takeBitmap(), null)

  presenter.present(device, new GPUBuffer(), 0, 1600, 1200, 'srgb')
  assert.equal(presenter.takeBitmap(), transfers[1])
  assert.equal(transfers[1].submitsBefore, 2)
  // Firefox leaves a context unconfigured after a transfer: each frame configures it again.
  assert.equal(configures, 2)
})
