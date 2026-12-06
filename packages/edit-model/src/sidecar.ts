// Our edits in a sidecar: the `ff:` namespace, matched by URI and never by layout. A sidecar holds
// `ff:Edits`, a list of edits of which exactly one is marked current. Reading never throws: a
// malformed `ff:` comes back as an `unreadable` result. Writing replaces only our namespace and
// leaves everything else in the file (Lightroom's `crs:` above all) as it was.

import {
  defaultPart,
  FORMAT_VERSION,
  PART_NAMES,
  PART_SCHEMAS,
  type Edit,
  type Field,
  type PartName,
  type Parts,
} from './edit.js';
import { defaultValue, isCurve, type Point, type PointsField } from './field.js';
import { decodeMasks, encodeMasks, MasksUnreadable } from './masks-codec.js';
import { migrate, MIGRATIONS, type Migration } from './migrations.js';
import { RDF_NS, readStruct, writeFields, writeValue, type RdfStruct, type RdfValue } from './rdf.js';
import { childElements, escapeXml, findAll, parseXml, type Span, type XmlElement } from './xml.js';

export const FF_NS = 'https://github.com/XDGFX/immich/ns/fotufilm/1/';
const XMP_NS = 'http://ns.adobe.com/xap/1.0/';
const DC_NS = 'http://purl.org/dc/elements/1.1/';
const LR_NS = 'http://ns.adobe.com/lightroom/1.0/';

export type SidecarEdits = { edits: Edit[]; currentId: string };

export type SidecarRead =
  { kind: 'none' } | ({ kind: 'edits' } & SidecarEdits) | { kind: 'unreadable'; reason: string };

class Unreadable extends Error {}

/** A sidecar we cannot write into without losing what is already in it. */
export class SidecarWriteError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SidecarWriteError';
  }
}

const pascal = (key: string) => key[0].toUpperCase() + key.slice(1);
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

const scalar = (value: RdfValue | undefined, what: string): string | undefined => {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new Unreadable(`${what} is not a single value`);
  }
  return value;
};

const toNumber = (text: string, what: string) => {
  if (!NUMBER.test(text)) {
    throw new Unreadable(`${what} is not a number: ${JSON.stringify(text)}`);
  }
  return Number(text);
};

const toBoolean = (text: string, what: string) => {
  if (/^true$/i.test(text)) {
    return true;
  }
  if (/^false$/i.test(text)) {
    return false;
  }
  throw new Unreadable(`${what} is not True or False: ${JSON.stringify(text)}`);
};

/** A point curve, written as Lightroom writes its own: a sequence of `x, y`. */
const decodePoints = (field: PointsField, value: RdfValue, what: string) => {
  if (!Array.isArray(value)) {
    throw new Unreadable(`${what} is not a list of points`);
  }
  const curve = value.map((item) => {
    const parts = typeof item === 'string' ? item.split(',').map((part) => part.trim()) : [];
    if (parts.length !== 2) {
      throw new Unreadable(`${what} has a point that is not "x, y": ${JSON.stringify(item)}`);
    }
    return parts.map((part) => toNumber(part, what)) as Point;
  });
  if (!isCurve(field, curve)) {
    throw new Unreadable(
      `${what} is not a curve of ${field.minPoints}–${field.maxPoints} points from ${field.min} to ${field.max} with x increasing`,
    );
  }
  return curve;
};

const encodePoints = (curve: Point[]) => curve.map(([x, y]) => `${x}, ${y}`);

const decodeField = (field: Field, value: RdfValue | undefined, what: string) => {
  if (field.kind === 'points') {
    return value === undefined ? defaultValue(field) : decodePoints(field, value, what);
  }
  const text = scalar(value, what);
  if (text === undefined) {
    return field.default;
  }
  switch (field.kind) {
    case 'choice': {
      if (!field.options.includes(text)) {
        throw new Unreadable(`${what} is not one of ${field.options.join(', ')}: ${JSON.stringify(text)}`);
      }
      return text;
    }
    case 'number': {
      return toNumber(text, what);
    }
    case 'boolean': {
      return toBoolean(text, what);
    }
    case 'optional-string': {
      return text;
    }
  }
};

const decodePart = (name: PartName, value: RdfValue | undefined) => {
  if (value === undefined) {
    return defaultPart(name);
  }
  if (typeof value === 'string' || Array.isArray(value)) {
    throw new Unreadable(`ff:${pascal(name)} is not a struct`);
  }
  const schema = PART_SCHEMAS[name] as Record<string, Field>;
  return Object.fromEntries(
    Object.entries(schema).map(([key, field]) => [
      key,
      decodeField(field, value[pascal(key)], `ff:${pascal(name)}/ff:${pascal(key)}`),
    ]),
  );
};

const readMasks = (value: RdfValue | undefined) => {
  try {
    return decodeMasks(value);
  } catch (error) {
    throw error instanceof MasksUnreadable ? new Unreadable(error.message) : error;
  }
};

const decodeEntry = (entry: RdfValue, migrations: Record<number, Migration>) => {
  if (typeof entry === 'string' || Array.isArray(entry)) {
    throw new Unreadable('An ff:Edits entry is not a struct');
  }
  const versionText = scalar(entry.FormatVersion, 'ff:FormatVersion');
  if (versionText === undefined) {
    throw new Unreadable('An ff:Edits entry has no ff:FormatVersion');
  }
  let raw: RdfStruct;
  try {
    raw = migrate(entry, toNumber(versionText, 'ff:FormatVersion'), FORMAT_VERSION, migrations);
  } catch (error) {
    throw new Unreadable((error as Error).message);
  }
  const id = scalar(raw.Id, 'ff:Id');
  if (!id) {
    throw new Unreadable('An ff:Edits entry has no ff:Id');
  }
  const processText = scalar(raw.ProcessVersion, 'ff:ProcessVersion');
  if (processText === undefined) {
    throw new Unreadable(`Edit ${id} has no ff:ProcessVersion`);
  }
  const currentText = scalar(raw.Current, 'ff:Current');
  const edit: Edit = {
    id,
    name: scalar(raw.Name, 'ff:Name') ?? '',
    formatVersion: FORMAT_VERSION,
    processVersion: toNumber(processText, 'ff:ProcessVersion'),
    importedFrom: scalar(raw.ImportedFrom, 'ff:ImportedFrom') ?? null,
    parts: {
      ...Object.fromEntries(PART_NAMES.map((name) => [name, decodePart(name, raw[pascal(name)])])),
      masks: readMasks(raw.Masks),
    } as Parts,
  };
  return { edit, current: currentText === undefined ? false : toBoolean(currentText, 'ff:Current') };
};

const descriptions = (root: XmlElement) =>
  findAll(root, RDF_NS, 'RDF').flatMap((rdf) =>
    childElements(rdf).filter((child) => child.uri === RDF_NS && child.local === 'Description'),
  );

/** The fields of one namespace across every top-level `rdf:Description`. */
const readNamespace = (root: XmlElement, uri: string): RdfStruct =>
  Object.assign({}, ...descriptions(root).map((description) => readStruct(description, uri)));

/** Reads our edits from a sidecar's text. Never throws. */
export const readSidecar = (xml: string, migrations: Record<number, Migration> = MIGRATIONS): SidecarRead => {
  if (xml.trim() === '') {
    return { kind: 'none' };
  }
  let root: XmlElement;
  try {
    root = parseXml(xml);
  } catch (error) {
    return { kind: 'unreadable', reason: `The sidecar is not well-formed XML: ${(error as Error).message}` };
  }
  const ff = readNamespace(root, FF_NS);
  if (Object.keys(ff).length === 0) {
    return { kind: 'none' };
  }
  try {
    const list = ff.Edits;
    if (!Array.isArray(list) || list.length === 0) {
      throw new Unreadable('ff: fields are present but ff:Edits is missing or empty');
    }
    const entries = list.map((entry) => decodeEntry(entry, migrations));
    const ids = new Set(entries.map(({ edit }) => edit.id));
    if (ids.size !== entries.length) {
      throw new Unreadable('Two ff:Edits entries share an ff:Id');
    }
    const current = entries.filter((entry) => entry.current);
    if (current.length !== 1) {
      throw new Unreadable(`${current.length} ff:Edits entries are marked current, not 1`);
    }
    return { kind: 'edits', edits: entries.map(({ edit }) => edit), currentId: current[0].edit.id };
  } catch (error) {
    if (error instanceof Unreadable) {
      return { kind: 'unreadable', reason: error.message };
    }
    throw error;
  }
};

const encodeEntry = (edit: Edit, current: boolean): RdfStruct => {
  const entry: RdfStruct = {
    id: edit.id,
    name: edit.name,
    formatVersion: String(FORMAT_VERSION),
    processVersion: String(edit.processVersion),
    current: current ? 'True' : 'False',
  };
  if (edit.importedFrom !== null) {
    entry.importedFrom = edit.importedFrom;
  }
  for (const name of PART_NAMES) {
    const part: RdfStruct = {};
    for (const [key, value] of Object.entries(edit.parts[name] as Record<string, unknown>)) {
      if (value === null) {
        continue;
      }
      if (Array.isArray(value)) {
        part[key] = encodePoints(value as Point[]);
      } else {
        part[key] = typeof value === 'boolean' ? (value ? 'True' : 'False') : String(value);
      }
    }
    entry[name] = part;
  }
  if (edit.parts.masks?.length) {
    entry.masks = encodeMasks(edit.parts.masks);
  }
  return entry;
};

const ourDescription = ({ edits, currentId }: SidecarEdits) => {
  if (!edits.some((edit) => edit.id === currentId)) {
    throw new SidecarWriteError(`The current edit ${currentId} is not among the edits`);
  }
  const entries = edits.map(
    (edit) =>
      `     <rdf:li rdf:parseType="Resource">\n${writeFields('ff', encodeEntry(edit, edit.id === currentId), '      ')}     </rdf:li>\n`,
  );
  return (
    `  <rdf:Description rdf:about=""\n    xmlns:rdf="${RDF_NS}"\n    xmlns:ff="${FF_NS}">\n` +
    `   <ff:Edits>\n    <rdf:Seq>\n${entries.join('')}    </rdf:Seq>\n   </ff:Edits>\n  </rdf:Description>\n`
  );
};

/** Rating and keywords from another sidecar, for a new sidecar that would otherwise hide them. */
const seedDescription = (seed: string | undefined) => {
  if (!seed) {
    return '';
  }
  let root: XmlElement;
  try {
    root = parseXml(seed);
  } catch {
    return '';
  }
  const rating = readNamespace(root, XMP_NS).Rating;
  const subject = readNamespace(root, DC_NS).subject;
  const hierarchical = readNamespace(root, LR_NS).hierarchicalSubject;
  let body = '';
  if (Array.isArray(subject)) {
    body += writeValue('dc', 'subject', subject, '   ', 'Bag');
  }
  if (Array.isArray(hierarchical)) {
    body += writeValue('lr', 'hierarchicalSubject', hierarchical, '   ', 'Bag');
  }
  const ratingAttribute = typeof rating === 'string' ? `\n    xmp:Rating="${escapeXml(rating)}"` : '';
  if (!ratingAttribute && !body) {
    return '';
  }
  return (
    `  <rdf:Description rdf:about=""\n    xmlns:xmp="${XMP_NS}"\n    xmlns:dc="${DC_NS}"\n    xmlns:lr="${LR_NS}"${ratingAttribute}` +
    (body ? `>\n${body}  </rdf:Description>\n` : '/>\n')
  );
};

/** Extends a span back over the indentation and line break before it. */
const withLeadingSpace = (text: string, span: Span): Span => {
  let start = span.start;
  while (start > 0 && (text[start - 1] === ' ' || text[start - 1] === '\t')) {
    start--;
  }
  if (start > 0 && text[start - 1] === '\n') {
    start--;
  }
  return { start, end: span.end };
};

/**
 * Writes our edits into a sidecar. `host` is the sidecar's current text, if it exists; every
 * `ff:` property in it is replaced and everything else is kept as it was. A new sidecar takes its
 * rating and keywords from `seed`, the sidecar it would otherwise shadow.
 */
export const writeSidecar = (
  host: string | undefined,
  contents: SidecarEdits,
  { seed }: { seed?: string } = {},
): string => {
  const ours = ourDescription(contents);
  if (host === undefined || host.trim() === '') {
    return (
      `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>\n<x:xmpmeta xmlns:x="adobe:ns:meta/">\n` +
      ` <rdf:RDF xmlns:rdf="${RDF_NS}">\n${seedDescription(seed)}${ours} </rdf:RDF>\n</x:xmpmeta>\n<?xpacket end="w"?>\n`
    );
  }
  return replaceOurs(host, ours);
};

/** The sidecar with every `ff:` property taken out and everything else kept as it was: no edit of ours. */
export const removeOurEdits = (host: string): string => replaceOurs(host, '');

const replaceOurs = (host: string, ours: string) => {
  let root: XmlElement;
  try {
    root = parseXml(host);
  } catch (error) {
    throw new SidecarWriteError('The sidecar is not well-formed XML', { cause: error });
  }
  const rdf = findAll(root, RDF_NS, 'RDF')[0];
  if (!rdf) {
    throw new SidecarWriteError('The sidecar has no rdf:RDF');
  }

  const cuts: Span[] = [];
  for (const description of descriptions(root)) {
    const ffAttributes = description.attributes.filter((attribute) => attribute.uri === FF_NS);
    const ffElements = childElements(description).filter((child) => child.uri === FF_NS);
    if (ffAttributes.length === 0 && ffElements.length === 0) {
      continue;
    }
    const keepsAttributes = description.attributes.some(
      (attribute) => attribute.uri !== FF_NS && !(attribute.uri === RDF_NS && attribute.local === 'about'),
    );
    const keepsElements = childElements(description).some((child) => child.uri !== FF_NS);
    if (keepsAttributes || keepsElements) {
      cuts.push(...ffAttributes, ...ffElements.map((element) => withLeadingSpace(host, element.span)));
    } else {
      cuts.push(withLeadingSpace(host, description.span));
    }
  }

  let text =
    host.slice(0, rdf.closeStart).replace(/[ \t]*$/, '') + ours + host.slice(rdf.closeStart).replace(/^[ \t]*/, ' ');
  for (const cut of [...cuts].sort((a, b) => b.start - a.start)) {
    text = text.slice(0, cut.start) + text.slice(cut.end);
  }
  return text;
};
