// Reads and writes the properties of one namespace as plain values, whatever RDF form they were
// written in: element or attribute, `rdf:parseType="Resource"` or a nested `rdf:Description`.
// Lightroom rewrites struct fields as attributes, so nothing here may depend on layout or order.

import { childElements, escapeXml, textOf, type XmlElement } from './xml.js';

export const RDF_NS = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';

export type RdfStruct = { [field: string]: RdfValue };
export type RdfValue = string | RdfValue[] | RdfStruct;

const isRdf = (element: XmlElement, local: string) => element.uri === RDF_NS && element.local === local;

/** The fields of `uri` set on an element, as attributes and as child property elements. */
export const readStruct = (element: XmlElement, uri: string): RdfStruct => {
  const struct: RdfStruct = {};
  for (const attribute of element.attributes) {
    if (attribute.uri === uri) {
      struct[attribute.local] = attribute.value;
    }
  }
  for (const child of childElements(element)) {
    if (child.uri === uri) {
      struct[child.local] = readValue(child, uri);
    } else if (isRdf(child, 'Description')) {
      Object.assign(struct, readStruct(child, uri));
    }
  }
  return struct;
};

/** The value of one property element (or `rdf:li`). */
export const readValue = (element: XmlElement, uri: string): RdfValue => {
  const parseType = element.attributes.find((a) => a.uri === RDF_NS && a.local === 'parseType')?.value;
  if (parseType === 'Resource') {
    return readStruct(element, uri);
  }
  const children = childElements(element);
  const container = children.find((child) => isRdf(child, 'Seq') || isRdf(child, 'Bag') || isRdf(child, 'Alt'));
  if (container) {
    return childElements(container)
      .filter((child) => isRdf(child, 'li'))
      .map((li) => readValue(li, uri));
  }
  const description = children.find((child) => isRdf(child, 'Description'));
  if (description) {
    return readStruct(description, uri);
  }
  if (element.attributes.some((a) => a.uri === uri) || children.some((child) => child.uri === uri)) {
    return readStruct(element, uri);
  }
  return textOf(element).trim();
};

const pascal = (key: string) => key[0].toUpperCase() + key.slice(1);

/** Writes a property in element form, indented for people to read. `local` is used as given. */
export const writeValue = (
  prefix: string,
  local: string,
  value: RdfValue,
  indent: string,
  container: 'Seq' | 'Bag' = 'Seq',
): string => {
  const tag = `${prefix}:${local}`;
  if (typeof value === 'string') {
    return `${indent}<${tag}>${escapeXml(value)}</${tag}>\n`;
  }
  if (Array.isArray(value)) {
    const items = value
      .map((item) => {
        if (typeof item === 'string') {
          return `${indent}  <rdf:li>${escapeXml(item)}</rdf:li>\n`;
        }
        if (Array.isArray(item)) {
          throw new TypeError('Nested arrays have no XMP form');
        }
        return `${indent}  <rdf:li rdf:parseType="Resource">\n${writeFields(prefix, item, `${indent}   `)}${indent}  </rdf:li>\n`;
      })
      .join('');
    return `${indent}<${tag}>\n${indent} <rdf:${container}>\n${items}${indent} </rdf:${container}>\n${indent}</${tag}>\n`;
  }
  return `${indent}<${tag} rdf:parseType="Resource">\n${writeFields(prefix, value, `${indent} `)}${indent}</${tag}>\n`;
};

/** Writes a struct's fields, turning camelCase keys into XMP's PascalCase names. */
export const writeFields = (prefix: string, struct: RdfStruct, indent: string) =>
  Object.entries(struct)
    .map(([key, value]) => writeValue(prefix, pascal(key), value, indent))
    .join('');
