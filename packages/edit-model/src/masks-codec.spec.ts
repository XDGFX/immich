import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { newEdit, type Edit } from './edit.js';
import type { Mask } from './masks.js';
import { readSidecar, writeSidecar, type SidecarRead } from './sidecar.js';

const fixture = (name: string) => readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');
const reason = (read: SidecarRead) => (read.kind === 'unreadable' ? read.reason : `read as ${read.kind}`);

/** The masks in ff-masks-rewritten.xmp: one of each component kind and operation, and an empty mask. */
const sky = (): Mask => ({
  id: 'm1',
  name: 'Sky & sea',
  visible: false,
  amount: 80,
  adj: { exposure: -0.5, dehaze: 20 },
  comps: [
    { id: 'c1', kind: 'linear', op: 'add', invert: false, a: { x: 0.5, y: 0.2 }, b: { x: 0.5, y: 0.6 } },
    {
      id: 'c2',
      kind: 'brush',
      op: 'subtract',
      invert: true,
      strokes: [
        {
          size: 12.5,
          feather: 60,
          flow: 50,
          density: 80,
          erase: false,
          pts: [
            { x: 0.2, y: 0.3 },
            { x: 0.25, y: 0.32 },
            { x: 0.3, y: 0.36 },
          ],
        },
      ],
    },
    {
      id: 'c3',
      kind: 'radial',
      op: 'intersect',
      invert: false,
      c: { x: 0.4, y: 0.55 },
      rx: 0.1,
      ry: 0.15,
      angle: -30,
      feather: 35,
    },
  ],
});
const empty = (): Mask => ({ id: 'm2', name: 'Empty', visible: true, amount: 100, adj: {}, comps: [] });

const masked = (masks: Mask[] = [sky(), empty()]): Edit => {
  const edit = newEdit({ id: '7c1d7f0a-52a1-4b0c-9f4e-0c8a6f1b2d33', name: '6 Dec 2026' });
  edit.parts.masks = masks;
  return edit;
};

const written = (edit: Edit) => writeSidecar(undefined, { edits: [edit], currentId: edit.id });

describe('masks in ff:', () => {
  it('reads back the masks it wrote: every component kind, operation, stroke and moved slider', () => {
    const erasing = sky();
    (erasing.comps[1] as Extract<Mask['comps'][number], { kind: 'brush' }>).strokes.push({
      size: 0.1,
      feather: 0,
      flow: 100,
      density: 100,
      erase: true,
      pts: [{ x: -0.01234, y: 1.00001 }],
    });
    const edit = masked([erasing, empty()]);

    expect(readSidecar(written(edit))).toEqual({ kind: 'edits', edits: [edit], currentId: edit.id });
  });

  it('reads masks in the attribute form Lightroom Classic rewrites structs into', () => {
    expect(readSidecar(fixture('ff-masks-rewritten.xmp'))).toEqual({
      kind: 'edits',
      edits: [masked()],
      currentId: masked().id,
    });
  });

  it('writes no ff:Masks for an edit without masks, and reads an edit without one as having none', () => {
    const edit = newEdit({ id: 'e1', name: 'Plain' });
    const xml = written(edit);

    expect(xml).not.toContain('ff:Masks');
    expect(readSidecar(xml)).toMatchObject({ kind: 'edits', edits: [{ parts: { masks: [] } }] });
  });

  it('writes only the sliders that have moved, and a stroke as one value', () => {
    const edit = masked([{ ...sky(), adj: { exposure: -0.5, dehaze: 0 } }]);
    const xml = written(edit);
    // The masks alone: the Light panel has a Dehaze of its own, written with the rest of the edit.
    const masks = xml.slice(xml.indexOf('<ff:Masks'), xml.indexOf('</ff:Masks>'));

    expect(masks).toContain('<ff:Exposure>-0.5</ff:Exposure>');
    expect(masks).not.toContain('ff:Dehaze');
    expect(xml).toContain('<ff:Pts>0.2,0.3 0.25,0.32 0.3,0.36</ff:Pts>');
    expect(readSidecar(xml)).toMatchObject({ edits: [{ parts: { masks: [{ adj: { exposure: -0.5 } }] } }] });
  });

  it.each([
    [
      'an unknown component kind',
      '<ff:Kind>linear</ff:Kind>',
      '<ff:Kind>lasso</ff:Kind>',
      /ff:Kind is not one of brush, linear, radial/,
    ],
    [
      'an unknown operation',
      '<ff:Op>subtract</ff:Op>',
      '<ff:Op>xor</ff:Op>',
      /ff:Op is not one of add, subtract, intersect/,
    ],
    [
      'a point that is not two numbers',
      '<ff:A>0.5,0.2</ff:A>',
      '<ff:A>0.5;0.2</ff:A>',
      /ff:A has a point that is not "x,y"/,
    ],
    ['a radius that is not a number', '<ff:Rx>0.1</ff:Rx>', '<ff:Rx>wide</ff:Rx>', /ff:Rx is not a number/],
    ['a gradient with no end', '<ff:B>0.5,0.6</ff:B>', '', /ff:B is missing/],
    ['two masks with one id', '<ff:Id>m2</ff:Id>', '<ff:Id>m1</ff:Id>', /Two ff:Masks entries share an ff:Id/],
  ])('is unreadable, never guessed at, with %s', (_what, from, to, message) => {
    const xml = written(masked());
    expect(xml).toContain(from);

    const read = readSidecar(xml.replace(from, to));

    expect(read.kind).toBe('unreadable');
    expect(reason(read)).toMatch(message);
  });
});
