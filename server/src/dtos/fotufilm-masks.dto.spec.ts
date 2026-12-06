import { newEdit, newMask, type Mask } from '@immich/edit-model';
import { FotufilmEditSaveDto } from 'src/dtos/fotufilm.dto.js';

const masks = (): Mask[] => [
  {
    ...newMask({ id: 'm1', name: 'Sky' }),
    amount: 80,
    adj: { exposure: -0.5 },
    comps: [
      { id: 'c1', kind: 'linear', op: 'add', invert: false, a: { x: 0.5, y: 0.2 }, b: { x: 0.5, y: 0.6 } },
      {
        id: 'c2',
        kind: 'brush',
        op: 'subtract',
        invert: true,
        strokes: [{ size: 12.5, feather: 60, flow: 50, density: 80, erase: false, pts: [{ x: 0.2, y: 0.3 }] }],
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
  },
];

const save = (parts: object) => {
  const edit = newEdit({ id: 'e1', name: 'Edit' });
  return FotufilmEditSaveDto.schema.safeParse({ edit: { ...edit, parts: { ...edit.parts, ...parts } } });
};

describe('the masks of a saved edit', () => {
  it('come through the API as they were sent', () => {
    const result = save({ masks: masks() });

    expect(result.success).toBe(true);
    expect((result.data as { edit: { parts: { masks: Mask[] } } }).edit.parts.masks).toEqual(masks());
  });

  it('are none for an edit sent without the part', () => {
    const edit = newEdit({ id: 'e1', name: 'Edit' });
    const { masks: _masks, ...parts } = edit.parts;
    const result = FotufilmEditSaveDto.schema.safeParse({ edit: { ...edit, parts } });

    expect((result.data as { edit: { parts: { masks: Mask[] } } }).edit.parts.masks).toEqual([]);
  });

  it.each([
    ['a gradient without its end', (comp: Record<string, unknown>) => delete comp.b],
    ['an operation it does not know', (comp: Record<string, unknown>) => (comp.op = 'xor')],
  ])('refuses %s', (_what, spoil) => {
    const spoiled = masks();
    spoil(spoiled[0].comps[0] as unknown as Record<string, unknown>);

    expect(save({ masks: spoiled }).success).toBe(false);
  });

  it('refuses a local adjustment it does not know', () => {
    expect(save({ masks: [{ ...masks()[0], adj: { glow: 10 } }] }).success).toBe(false);
  });
});
