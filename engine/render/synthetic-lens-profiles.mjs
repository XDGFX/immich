// Immich fork: lens profile (.lcp) text written from numbers chosen by a test, never Adobe's. It
// writes either of the two ways Adobe's files spell a calibration (XMP attributes, or elements
// under rdf:parseType="Resource"), so the parser's tests cover both.

const escape = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')

/** A model's fields: { focalLengthX?, focalLengthY?, centre?, radial?, tangential?, params?, scale? }. */
function modelFields(model) {
  const fields = []
  if (model.scale !== undefined) fields.push(['ScaleFactor', model.scale])
  if (model.focalLengthX !== undefined) fields.push(['FocalLengthX', model.focalLengthX], ['FocalLengthY', model.focalLengthY ?? model.focalLengthX])
  if (model.centre) fields.push(['ImageXCenter', model.centre[0]], ['ImageYCenter', model.centre[1]])
  ;(model.radial ?? []).forEach((k, i) => fields.push([`RadialDistortParam${i + 1}`, k]))
  ;(model.tangential ?? []).forEach((k, i) => fields.push([`TangentialDistortParam${i + 1}`, k]))
  ;(model.params ?? []).forEach((a, i) => fields.push([`VignetteModelParam${i + 1}`, a]))
  fields.push(['ResidualMeanError', 0.0001])
  return fields
}

/** Writes a struct: name, its simple fields, and the structs inside it. */
function struct(name, fields, inner, style, indent) {
  const pad = ' '.repeat(indent)
  if (style === 'elements') {
    const body = [
      ...fields.map(([key, v]) => `${pad} <stCamera:${key}>${escape(v)}</stCamera:${key}>`),
      ...inner.map((s) => s(indent + 1)),
    ].join('\n')
    return `${pad}<${name} rdf:parseType="Resource">\n${body}\n${pad}</${name}>`
  }
  const attributes = fields.map(([key, v]) => `\n${pad}  stCamera:${key}="${escape(v)}"`).join('')
  if (!inner.length) return `${pad}<${name}${attributes}/>`
  return `${pad}<${name}>\n${pad} <rdf:Description${attributes}>\n${inner.map((s) => s(indent + 2)).join('\n')}\n${pad} </rdf:Description>\n${pad}</${name}>`
}

/**
 * A lens profile's text. `entries` are calibrations: { focalLength, aperture (an f-number, written
 * as APEX) or apertureValue (APEX as written), distance, sensorFormatFactor, perspective,
 * chromaticGreen, chromaticRedGreen, chromaticBlueGreen, vignette, fisheye }, each model as
 * modelFields takes it; an absent value is left out of the file.
 */
export function syntheticLCP({
  lens = 'Test Lens 18-55mm',
  profileName = `Test (${lens})`,
  cameraMake = 'Test Maker',
  cameraModel = 'Test Camera',
  cameraRawProfile = true,
  alternateLensNames = [],
  entries,
  style = 'attributes',
}) {
  const items = entries.map((e) => {
    const fields = [
      ['Author', 'Immich tests'],
      ['Make', cameraMake],
      ['Model', cameraModel],
      ['CameraRawProfile', cameraRawProfile ? 'True' : 'False'],
      ['Lens', lens],
      ['LensPrettyName', lens],
      ['ProfileName', profileName],
    ]
    if (e.sensorFormatFactor !== undefined) fields.push(['SensorFormatFactor', e.sensorFormatFactor])
    if (e.focalLength !== undefined) fields.push(['FocalLength', e.focalLength])
    if (e.distance !== undefined) fields.push(['FocusDistance', e.distance])
    const av = e.apertureValue ?? (e.aperture === undefined ? undefined : 2 * Math.log2(e.aperture))
    if (av !== undefined) fields.push(['ApertureValue', av])
    const inner = []
    for (const [key, name] of [
      ['chromaticGreen', 'ChromaticGreenModel'],
      ['chromaticRedGreen', 'ChromaticRedGreenModel'],
      ['chromaticBlueGreen', 'ChromaticBlueGreenModel'],
      ['vignette', 'VignetteModel'],
    ])
      if (e[key]) inner.push((indent) => struct(`stCamera:${name}`, modelFields(e[key]), [], style, indent))
    const geometry = e.fisheye
      ? (indent) => struct('stCamera:FisheyeModel', modelFields(e.fisheye), [], style, indent)
      : (indent) => struct('stCamera:PerspectiveModel', [['Version', 2], ...modelFields(e.perspective)], inner, style, indent)
    const alternates = alternateLensNames.length
      ? `\n       <stCamera:AlternateLensNames>\n        <rdf:Seq>\n${alternateLensNames.map((n) => `         <rdf:li>${escape(n)}</rdf:li>`).join('\n')}\n        </rdf:Seq>\n       </stCamera:AlternateLensNames>`
      : ''
    if (style === 'elements')
      return `     <rdf:li rdf:parseType="Resource">\n${fields.map(([k, v]) => `      <stCamera:${k}>${escape(v)}</stCamera:${k}>`).join('\n')}${alternates}\n${geometry(6)}\n     </rdf:li>`
    const attributes = fields.map(([k, v]) => `\n       stCamera:${k}="${escape(v)}"`).join('')
    return `     <rdf:li>\n      <rdf:Description${attributes}>${alternates}\n${geometry(7)}\n      </rdf:Description>\n     </rdf:li>`
  })
  return `<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/"
    xmlns:stCamera="http://ns.adobe.com/photoshop/1.0/camera-profile">
   <photoshop:CameraProfiles>
    <rdf:Seq>
${items.join('\n')}
    </rdf:Seq>
   </photoshop:CameraProfiles>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
`
}
