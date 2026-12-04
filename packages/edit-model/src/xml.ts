// A small XML reader for XMP packets. It runs in Node and the browser (no DOM), resolves namespace
// prefixes, and records where each element and attribute sits in the text so a sidecar can be
// rewritten in place with everything outside our namespace left byte for byte.

export type Span = { start: number; end: number };

export type XmlAttribute = Span & { name: string; uri: string; local: string; value: string };

export type XmlElement = {
  name: string;
  uri: string;
  local: string;
  attributes: XmlAttribute[];
  children: XmlNode[];
  /** prefix → namespace URI in scope ('' is the default namespace). */
  ns: Record<string, string>;
  /** From `<` to the end of the closing tag. */
  span: Span;
  /** Where the closing tag starts (the same as span.end for an empty element). */
  closeStart: number;
};

export type XmlNode = XmlElement | string;

export class XmlSyntaxError extends Error {
  constructor(
    message: string,
    readonly offset: number,
  ) {
    super(`${message} at offset ${offset}`);
    this.name = 'XmlSyntaxError';
  }
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

export const decodeEntities = (text: string) =>
  text.replaceAll(/&(#x[\dA-Fa-f]+|#\d+|[A-Za-z]+);/g, (match, entity: string) => {
    if (entity[0] === '#') {
      const code =
        entity[1] === 'x' || entity[1] === 'X'
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[entity] ?? match;
  });

export const escapeXml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const NAME = /^[^\s/>=]+/;
const ATTRIBUTE = /\s+([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/y;

const resolve = (ns: Record<string, string>, qname: string, isAttribute: boolean) => {
  const colon = qname.indexOf(':');
  if (colon === -1) {
    return { uri: isAttribute ? '' : (ns[''] ?? ''), local: qname };
  }
  return { uri: ns[qname.slice(0, colon)] ?? '', local: qname.slice(colon + 1) };
};

/** Parses a whole document. Throws XmlSyntaxError on mismatched or unclosed tags. */
export const parseXml = (text: string): XmlElement => {
  const root: XmlElement = {
    name: '#document',
    uri: '',
    local: '#document',
    attributes: [],
    children: [],
    ns: { xml: 'http://www.w3.org/XML/1998/namespace' },
    span: { start: 0, end: text.length },
    closeStart: text.length,
  };
  const stack: XmlElement[] = [root];
  let index = 0;

  const skipTo = (marker: string, from: number) => {
    const end = text.indexOf(marker, from);
    if (end === -1) {
      throw new XmlSyntaxError(`Unterminated ${marker}`, from);
    }
    return end + marker.length;
  };

  while (index < text.length) {
    const current = stack.at(-1)!;
    const lt = text.indexOf('<', index);
    if (lt === -1) {
      current.children.push(decodeEntities(text.slice(index)));
      break;
    }
    if (lt > index) {
      current.children.push(decodeEntities(text.slice(index, lt)));
    }
    if (text.startsWith('<!--', lt)) {
      index = skipTo('-->', lt + 4);
    } else if (text.startsWith('<![CDATA[', lt)) {
      const end = skipTo(']]>', lt + 9);
      current.children.push(text.slice(lt + 9, end - 3));
      index = end;
    } else if (text.startsWith('<?', lt)) {
      index = skipTo('?>', lt + 2);
    } else if (text.startsWith('<!', lt)) {
      index = skipTo('>', lt + 2);
    } else if (text[lt + 1] === '/') {
      const end = skipTo('>', lt + 2);
      const name = text.slice(lt + 2, end - 1).trim();
      if (current === root || current.name !== name) {
        throw new XmlSyntaxError(`Unexpected </${name}>`, lt);
      }
      current.closeStart = lt;
      current.span.end = end;
      stack.pop();
      index = end;
    } else {
      let end = lt + 1;
      let quote: string | null = null;
      for (; end < text.length; end++) {
        const c = text[end];
        if (quote) {
          if (c === quote) {
            quote = null;
          }
        } else if (c === '"' || c === "'") {
          quote = c;
        } else if (c === '>') {
          break;
        }
      }
      if (end >= text.length) {
        throw new XmlSyntaxError('Unterminated start tag', lt);
      }
      const selfClosing = text[end - 1] === '/';
      const bodyEnd = selfClosing ? end - 1 : end;
      const nameMatch = NAME.exec(text.slice(lt + 1, bodyEnd));
      if (!nameMatch) {
        throw new XmlSyntaxError('Missing element name', lt);
      }
      const name = nameMatch[0];
      const raw: { name: string; value: string; start: number; end: number }[] = [];
      let ns = current.ns;
      let position = lt + 1 + name.length;
      ATTRIBUTE.lastIndex = position;
      for (let match = ATTRIBUTE.exec(text); match && match.index < bodyEnd; match = ATTRIBUTE.exec(text)) {
        const key = match[1];
        const value = decodeEntities(match[3] ?? match[4] ?? '');
        if (key === 'xmlns' || key.startsWith('xmlns:')) {
          ns = { ...ns, [key === 'xmlns' ? '' : key.slice(6)]: value };
        } else {
          raw.push({ name: key, value, start: match.index, end: ATTRIBUTE.lastIndex });
        }
        position = ATTRIBUTE.lastIndex;
      }
      if (text.slice(position, bodyEnd).trim() !== '') {
        throw new XmlSyntaxError('Malformed attributes', position);
      }
      const element: XmlElement = {
        name,
        ...resolve(ns, name, false),
        attributes: raw.map((attribute) => ({ ...attribute, ...resolve(ns, attribute.name, true) })),
        children: [],
        ns,
        span: { start: lt, end: end + 1 },
        closeStart: end + 1,
      };
      current.children.push(element);
      if (!selfClosing) {
        stack.push(element);
      }
      index = end + 1;
    }
  }

  if (stack.length > 1) {
    throw new XmlSyntaxError(`Unclosed <${stack.at(-1)!.name}>`, stack.at(-1)!.span.start);
  }
  return root;
};

export const childElements = (element: XmlElement) =>
  element.children.filter((child): child is XmlElement => typeof child !== 'string');

export const textOf = (element: XmlElement): string =>
  element.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');

export const findAll = (element: XmlElement, uri: string, local: string): XmlElement[] => {
  const found: XmlElement[] = [];
  const walk = (node: XmlElement) => {
    for (const child of childElements(node)) {
      if (child.uri === uri && child.local === local) {
        found.push(child);
      }
      walk(child);
    }
  };
  walk(element);
  return found;
};
