import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { personalTags, scrubFile, zeroValue } from './fixtures.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'fixtures-test-'))
const hasExiftool = (() => {
  try {
    execFileSync('exiftool', ['-ver'])
    return true
  } catch {
    return false
  }
})()
// An 8 x 8 grey JPEG with no metadata, for exiftool to write into.
const GREY = Buffer.from(
  '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAIAAgDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AAA//2Q==',
  'base64',
)
/** A copy of GREY carrying the given exiftool assignments. */
function tagged(name, assignments) {
  const plain = join(scratch, `${name}.plain.jpg`), path = join(scratch, `${name}.jpg`)
  writeFileSync(plain, GREY)
  execFileSync('exiftool', ['-q', ...assignments, '-o', path, plain])
  return path
}

test('zeroValue overwrites the one occurrence with ASCII zeros and leaves the rest', () => {
  const bytes = Buffer.from('head:QQXXQQ:tail')
  assert.equal(zeroValue(bytes, Buffer.from('QQXXQQ')).toString(), 'head:000000:tail')
})

test('zeroValue refuses a value that is absent, repeated or empty', () => {
  assert.throws(() => zeroValue(Buffer.from('abc'), Buffer.from('xyz'), 'SensorID'), /SensorID occurs 0 times/)
  assert.throws(() => zeroValue(Buffer.from('xy-xy'), Buffer.from('xy'), 'SensorID'), /SensorID occurs 2 times/)
  assert.throws(() => zeroValue(Buffer.from('abc'), Buffer.alloc(0), 'SensorID'), /SensorID is empty/)
})

test('a scrub that fails leaves no part-scrubbed copy: exiftool refusing the file, or a zero step', { skip: !hasExiftool && 'no exiftool' }, () => {
  const notAnImage = join(scratch, 'notes.txt')
  writeFileSync(notAnImage, 'not an image')
  const first = join(scratch, 'first.out.jpg')
  assert.throws(() => scrubFile({ exiftool: ['-gps:all='] }, notAnImage, first))
  assert.equal(existsSync(first), false)
  // exiftool succeeds, then the zero step finds no such value to zero.
  const second = join(scratch, 'second.out.jpg')
  assert.throws(() => scrubFile({ exiftool: ['-gps:all='], zero: ['IFD0:Artist'] }, tagged('plain', []), second), /Artist is empty/)
  assert.equal(existsSync(second), false)
})

test('personalTags names every tag left with location or personal values, not their values', { skip: !hasExiftool && 'no exiftool' }, () => {
  const marked = tagged('marked', [
    '-Artist=An Invented Name', '-Copyright=Invented', '-XPComment=note', '-Keywords=invented', '-SerialNumber=QX991',
    '-GPSLatitude=12.5', '-GPSLatitudeRef=S', '-GPSLongitude=0', '-XMP-dc:Subject=invented',
  ])
  const found = personalTags(marked)
  for (const tag of ['IFD0:Artist', 'IFD0:Copyright', 'IFD0:XPComment', 'IPTC:Keywords', 'ExifIFD:SerialNumber', 'GPS:GPSLatitude', 'XMP-dc:Subject'])
    assert.ok(found.includes(tag), `${tag} in ${found.join(', ')}`)
  assert.ok(!found.includes('GPS:GPSLongitude'), 'a zero coordinate is no location')
  assert.ok(!found.join(' ').includes('Invented'), 'values are never named')
  // Zeroed serials, zero coordinates and blank fields are clean.
  assert.deepEqual(personalTags(tagged('clean', ['-SerialNumber=0000000', '-GPSLatitude=0', '-GPSLongitude=0', '-Artist='])), [])
})
