import assert from 'node:assert/strict'
import { test } from 'node:test'
import { zeroValue } from './fixtures.mjs'

test('zeroValue overwrites the one occurrence with ASCII zeros and leaves the rest', () => {
  const bytes = Buffer.from('head:4EWT9Z:tail')
  assert.equal(zeroValue(bytes, Buffer.from('4EWT9Z')).toString(), 'head:000000:tail')
})

test('zeroValue refuses a value that is absent, repeated or empty', () => {
  assert.throws(() => zeroValue(Buffer.from('abc'), Buffer.from('xyz'), 'SensorID'), /SensorID occurs 0 times/)
  assert.throws(() => zeroValue(Buffer.from('xy-xy'), Buffer.from('xy'), 'SensorID'), /SensorID occurs 2 times/)
  assert.throws(() => zeroValue(Buffer.from('abc'), Buffer.alloc(0), 'SensorID'), /SensorID is empty/)
})
