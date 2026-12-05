// Immich fork: camera profile files written from numbers chosen by a test, never Adobe's: a DCP
// (the DNG profile tags in an IIRC file) and a look profile XMP whose LookTable is a dng_big_table.
// The tests of camera-profiles.mjs, immich-render and the profile pipeline use them, so most of
// them run without Camera Raw's folder.
import { deflateSync } from 'node:zlib'

const TYPES = { ascii: 2, short: 3, long: 4, srational: 10, float: 11 }

/** A DCP's bytes. Matrices are nine numbers by rows; tables { hue, sat, val, data: [triplets] }. */
export function syntheticDCP({
  cameraModel = 'Test Camera',
  profileName = 'Adobe Standard',
  colorMatrix1,
  colorMatrix2,
  illuminant1 = 17,
  illuminant2 = 21,
  forwardMatrix1,
  forwardMatrix2,
  hueSatMap,
  lookTable,
  lookTableEncoding,
  baselineExposureOffset,
  bigEndian = false,
} = {}) {
  const entries = []
  const add = (tag, type, values) => values !== undefined && values !== null && entries.push({ tag, type, values })
  add(0xc614, 'ascii', cameraModel)
  add(0xc621, 'srational', colorMatrix1)
  add(0xc622, 'srational', colorMatrix2)
  add(0xc65a, 'short', colorMatrix1 ? [illuminant1] : null)
  add(0xc65b, 'short', colorMatrix2 ? [illuminant2] : null)
  add(0xc6f8, 'ascii', profileName)
  if (hueSatMap) {
    add(0xc6f9, 'long', [hueSatMap.hue, hueSatMap.sat, hueSatMap.val])
    add(0xc6fa, 'float', hueSatMap.data1 ?? hueSatMap.data)
    add(0xc6fb, 'float', hueSatMap.data2)
  }
  add(0xc714, 'srational', forwardMatrix1)
  add(0xc715, 'srational', forwardMatrix2)
  if (lookTable) {
    add(0xc725, 'long', [lookTable.hue, lookTable.sat, lookTable.val])
    add(0xc726, 'float', lookTable.data)
  }
  add(0xc7a4, 'long', lookTableEncoding === undefined ? null : [lookTableEncoding])
  add(0xc7a5, 'srational', baselineExposureOffset === undefined ? null : [baselineExposureOffset])
  entries.sort((a, b) => a.tag - b.tag)

  const size = { ascii: 1, short: 2, long: 4, srational: 8, float: 4 }
  const payload = (entry) => {
    const count = entry.type === 'ascii' ? Buffer.byteLength(entry.values, 'latin1') + 1 : entry.values.length
    const bytes = Buffer.alloc(count * size[entry.type])
    const w = (method, value, at) => bytes[`write${method}${bigEndian ? 'BE' : 'LE'}`](value, at)
    if (entry.type === 'ascii') bytes.write(entry.values, 0, 'latin1')
    else
      entry.values.forEach((v, i) => {
        if (entry.type === 'short') w('UInt16', v, i * 2)
        else if (entry.type === 'long') w('UInt32', v, i * 4)
        else if (entry.type === 'float') w('Float', v, i * 4)
        else {
          w('Int32', Math.round(v * 1e6), i * 8)
          w('Int32', 1e6, i * 8 + 4)
        }
      })
    return { count, bytes }
  }
  const ifdAt = 8
  const ifdLength = 2 + entries.length * 12 + 4
  let dataAt = ifdAt + ifdLength
  const head = Buffer.alloc(dataAt)
  const w = (method, value, at) => head[`write${method}${bigEndian ? 'BE' : 'LE'}`](value, at)
  head.write(bigEndian ? 'MMCR' : 'IIRC', 0, 'latin1')
  w('UInt32', ifdAt, 4)
  w('UInt16', entries.length, ifdAt)
  const blocks = []
  entries.forEach((entry, i) => {
    const at = ifdAt + 2 + i * 12
    const { count, bytes } = payload(entry)
    w('UInt16', entry.tag, at)
    w('UInt16', TYPES[entry.type], at + 2)
    w('UInt32', count, at + 4)
    if (bytes.length <= 4) bytes.copy(head, at + 8)
    else {
      w('UInt32', dataAt, at + 8)
      blocks.push(bytes)
      dataAt += bytes.length
    }
  })
  return Buffer.concat([head, ...blocks])
}

const BASE85 = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?`\'|()[]{}@%$#'

/** Bytes as a dng_big_table's text: a uint32 length, zlib, Adobe's base 85. */
export function encodeBigTable(raw) {
  const length = Buffer.alloc(4)
  length.writeUInt32LE(raw.length)
  const bytes = Buffer.concat([length, deflateSync(raw)])
  let text = ''
  for (let i = 0; i < bytes.length; i += 4) {
    const group = bytes.subarray(i, i + 4)
    let value = 0
    for (let k = group.length - 1; k >= 0; k--) value = value * 256 + group[k]
    for (let k = 0; k <= group.length; k++) {
      text += BASE85[value % 85]
      value = Math.floor(value / 85)
    }
  }
  return text
}

/** A dng_look_table stream (type 0, version 1). */
export function lookTableStream({ hue, sat, val, data, encoding = 0 }) {
  const raw = Buffer.alloc(20 + data.length * 4 + 4)
  ;[0, 1, hue, sat, val].forEach((v, i) => raw.writeUInt32LE(v, i * 4))
  data.forEach((v, i) => raw.writeFloatLE(v, 20 + i * 4))
  raw.writeUInt32LE(encoding, 20 + data.length * 4)
  return raw
}

/** A look profile XMP as Camera Raw writes one, with its LookTable. */
export function syntheticLookXMP({
  name = 'Adobe Color',
  cameraProfile = 'Adobe Standard',
  cameraModelRestriction = '',
  table,
  encodedTable,
  fingerprint = '0123456789ABCDEF0123456789ABCDEF',
}) {
  const encoded = encodedTable ?? encodeBigTable(lookTableStream(table))
  return `<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
   crs:PresetType="Look"
   crs:CameraModelRestriction="${cameraModelRestriction}"
   crs:CameraProfile="${cameraProfile}"
   crs:LookTable="${fingerprint}"
   crs:Table_${fingerprint}="${encoded}">
   <crs:Name>
    <rdf:Alt>
     <rdf:li xml:lang="x-default">${name}</rdf:li>
    </rdf:Alt>
   </crs:Name>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
`
}

/** A table of one entry repeated: hue shift (degrees), saturation scale, value scale. */
export const uniformTable = (hue, sat, val, [shift, satScale, valScale]) => ({
  hue,
  sat,
  val,
  data: Array.from({ length: hue * sat * val }, () => [shift, satScale, valScale]).flat(),
})
