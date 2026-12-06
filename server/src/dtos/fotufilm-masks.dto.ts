// Immich fork: the masks part of an edit as the API takes it. A flat component schema with the
// fields of every kind optional keeps the OpenAPI spec plain; the refinement asks for the ones a
// component's kind needs.
import { LOCAL_KEYS, MASK_AMOUNT, MASK_KINDS, MASK_OPS, type Mask } from '@immich/edit-model';
import z from 'zod';

const double = () => z.number().meta({ format: 'double' });
const percent = () => double().min(0).max(100);

const PointSchema = z
  .object({
    x: double().describe("Fraction of the turned photograph's width"),
    y: double().describe("Fraction of the turned photograph's height"),
  })
  .meta({ id: 'FotufilmMaskPoint' });

const StrokeSchema = z
  .object({
    size: double().positive().describe("Brush size: 100 is a radius of a quarter of the photograph's longer edge"),
    feather: percent(),
    flow: percent(),
    density: percent(),
    erase: z.boolean().describe('An erasing stroke'),
    pts: z.array(PointSchema),
  })
  .meta({ id: 'FotufilmMaskStroke' });

const REQUIRED: Record<(typeof MASK_KINDS)[number], string[]> = {
  brush: ['strokes'],
  linear: ['a', 'b'],
  radial: ['c', 'rx', 'ry', 'angle', 'feather'],
};

const CompSchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(MASK_KINDS).meta({ id: 'FotufilmMaskKind' }),
    op: z.enum(MASK_OPS).meta({ id: 'FotufilmMaskOp' }),
    invert: z.boolean(),
    strokes: z.array(StrokeSchema).optional().describe('A brush: its strokes in order'),
    a: PointSchema.optional().describe('A linear gradient: where it is full'),
    b: PointSchema.optional().describe('A linear gradient: where it ends'),
    c: PointSchema.optional().describe('A radial gradient: its centre'),
    rx: double().min(0).optional().describe("A radial gradient's radius, a fraction of the photograph's width"),
    ry: double().min(0).optional().describe("A radial gradient's radius, a fraction of the photograph's height"),
    angle: double().optional().describe("A radial gradient's turn, degrees clockwise"),
    feather: percent().optional().describe("A radial gradient's feather"),
  })
  .refine((comp) => REQUIRED[comp.kind].every((field) => (comp as Record<string, unknown>)[field] !== undefined), {
    error: 'A mask component lacks a field its kind needs',
  })
  .meta({ id: 'FotufilmMaskComponent' });

const MaskSchema = z
  .object({
    id: z.string().min(1),
    name: z.string(),
    visible: z.boolean(),
    amount: double().min(MASK_AMOUNT.min).max(MASK_AMOUNT.max).describe('How much of the local adjustments applies, %'),
    comps: z.array(CompSchema).describe('Components in order; the first always adds'),
    adj: z
      .record(z.string(), double())
      .refine((adj) => Object.keys(adj).every((key) => LOCAL_KEYS.includes(key)), {
        error: 'A mask has a local adjustment this server does not know',
      })
      .describe('Local adjustments that have moved, by key'),
  })
  .meta({ id: 'FotufilmMask' });

/** An edit saved before masks existed has none. */
export const MasksSchema = z.array(MaskSchema).default([]).describe('Masks, in order') as unknown as z.ZodType<Mask[]>;
