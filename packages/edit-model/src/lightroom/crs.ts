// Reads Camera Raw (`crs:`) settings out of an XMP packet: Lightroom sidecars, and the XMP embedded
// in DNG, JPEG and TIFF files. Copied once from immich-raw's `packages/xmp/src/parse.ts` and adapted
// to this package's XML reader (see NOTICE.md beside this file); not followed as an upstream.
import { childElements, parseXml, textOf, type XmlElement } from '../xml.js';

export const CRS_NS = 'http://ns.adobe.com/camera-raw-settings/1.0/';
const RDF_NS = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const TIFF_NS = 'http://ns.adobe.com/tiff/1.0/';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';

/** A nested XMP value: text, a list (rdf:Seq / rdf:Bag) or a struct whose fields are keyed by local name. */
export type XmpValue = string | XmpValue[] | XmpStruct;
export interface XmpStruct {
  [field: string]: XmpValue;
}

export interface CrsSettings {
  /**
   * Simple crs: values by local name ("Exposure2012" -> "+0.50"). Fields of structs are
   * flattened with dots ("Look.Name"); language alternatives give the x-default text.
   */
  values: Record<string, string>;
  /** rdf:Seq / rdf:Bag values ("ToneCurvePV2012" -> ["0, 0", "255, 255"]). */
  lists: Record<string, string[]>;
  /**
   * The same lists kept whole when their items are structs, e.g. the local corrections
   * ("PaintBasedCorrections" -> one struct per correction, with its nested mask lists).
   */
  structs: Record<string, XmpValue[]>;
  /**
   * The packet's `tiff:Orientation` (1–8): how Lightroom shows the photograph, the camera's
   * orientation plus any turns made in Lightroom. Absent when the packet has none. Not part of the
   * digest.
   */
  orientation?: number;
}

const isRdf = (element: XmlElement, local: string) => element.uri === RDF_NS && element.local === local;

const lang = (element: XmlElement) =>
  element.attributes.find((attribute) => attribute.uri === XML_NS && attribute.local === 'lang')?.value;

/** Top-level rdf:Description elements (XMP may split properties across several). */
const topDescriptions = (root: XmlElement): XmlElement[] => {
  const out: XmlElement[] = [];
  const walk = (element: XmlElement, inDescription: boolean) => {
    for (const child of childElements(element)) {
      if (isRdf(child, 'Description')) {
        if (!inDescription) {
          out.push(child);
        }
        walk(child, true);
      } else {
        walk(child, inDescription);
      }
    }
  };
  walk(root, false);
  return out;
};

/** Field namespaces of a struct: anything but RDF and XML's own (xml:lang). */
const isFieldNs = (uri: string) => uri !== '' && uri !== RDF_NS && uri !== XML_NS;

/**
 * Reads a property or list item as a nested value. Adobe writes struct fields both as
 * attributes and as child elements, and a struct either inline (rdf:parseType="Resource",
 * or fields on the element itself) or wrapped in an rdf:Description; all forms read alike.
 */
export const readNode = (element: XmlElement): XmpValue => {
  const kids = childElements(element);
  const container = kids.find((kid) => isRdf(kid, 'Seq') || isRdf(kid, 'Bag') || isRdf(kid, 'Alt'));
  if (container) {
    const items = childElements(container).filter((kid) => isRdf(kid, 'li'));
    if (!isRdf(container, 'Alt')) {
      return items.map((item) => readNode(item));
    }
    const fallback = items.find((li) => lang(li) === 'x-default') ?? items[0];
    return fallback ? textOf(fallback).trim() : '';
  }
  const description = kids.find((kid) => isRdf(kid, 'Description'));
  const fields: XmpStruct = {};
  let isStruct = description !== undefined;
  for (const source of description ? [element, description] : [element]) {
    for (const attribute of source.attributes) {
      if (attribute.uri === RDF_NS && attribute.local === 'parseType' && attribute.value === 'Resource') {
        isStruct = true;
      } else if (isFieldNs(attribute.uri)) {
        fields[attribute.local] = attribute.value;
        isStruct = true;
      }
    }
    for (const child of childElements(source)) {
      if (!isFieldNs(child.uri)) {
        continue;
      }
      fields[child.local] = readNode(child);
      isStruct = true;
    }
  }
  return isStruct ? fields : textOf(element).trim();
};

/** The crs: settings in an XMP packet; null when it has none. Throws XmlSyntaxError on malformed XML. */
export const parseCrs = (text: string): CrsSettings | null => {
  const root = parseXml(text);
  const settings: CrsSettings = { values: {}, lists: {}, structs: {} };

  const readStruct = (element: XmlElement, prefix: string) => {
    for (const attribute of element.attributes) {
      if (attribute.uri === CRS_NS) {
        settings.values[`${prefix}.${attribute.local}`] = attribute.value;
      }
    }
    for (const child of childElements(element)) {
      if (child.uri === CRS_NS) {
        readProperty(child, `${prefix}.${child.local}`);
      }
    }
  };

  const readProperty = (element: XmlElement, key: string) => {
    const kids = childElements(element);
    const container = kids.find(
      (kid) => isRdf(kid, 'Seq') || isRdf(kid, 'Bag') || isRdf(kid, 'Alt') || isRdf(kid, 'Description'),
    );
    if (container && (isRdf(container, 'Seq') || isRdf(container, 'Bag'))) {
      const items = childElements(container).filter((kid) => isRdf(kid, 'li'));
      settings.lists[key] = items.map((li) => textOf(li).trim());
      const values = items.map((item) => readNode(item));
      if (values.some((value) => typeof value !== 'string')) {
        settings.structs[key] = values;
      }
      return;
    }
    if (container && isRdf(container, 'Alt')) {
      const items = childElements(container).filter((kid) => isRdf(kid, 'li'));
      const fallback = items.find((li) => lang(li) === 'x-default') ?? items[0];
      settings.values[key] = fallback ? textOf(fallback).trim() : '';
      return;
    }
    const isStruct =
      (container && isRdf(container, 'Description')) ||
      element.attributes.some(
        (attribute) =>
          (attribute.uri === RDF_NS && attribute.local === 'parseType' && attribute.value === 'Resource') ||
          attribute.uri === CRS_NS,
      );
    if (isStruct) {
      readStruct(container && isRdf(container, 'Description') ? container : element, key);
      return;
    }
    settings.values[key] = textOf(element).trim();
  };

  let orientation: string | undefined;
  for (const description of topDescriptions(root)) {
    for (const attribute of description.attributes) {
      if (attribute.uri === CRS_NS) {
        settings.values[attribute.local] = attribute.value;
      } else if (attribute.uri === TIFF_NS && attribute.local === 'Orientation') {
        orientation = attribute.value;
      }
    }
    for (const child of childElements(description)) {
      if (child.uri === CRS_NS) {
        readProperty(child, child.local);
      } else if (child.uri === TIFF_NS && child.local === 'Orientation') {
        orientation = textOf(child);
      }
    }
  }

  const hasCrs = Object.keys(settings.values).length > 0 || Object.keys(settings.lists).length > 0;
  const turned = Number(orientation?.trim());
  if (Number.isInteger(turned) && turned >= 1 && turned <= 8) {
    settings.orientation = turned;
  }
  return hasCrs ? settings : null;
};
