// The kinds of field a part can hold, each with its default and limits. A part's schema is built
// from these; the sidecar codec, the server's DTO and the editor's controls all read them.

export type NumberField = { kind: 'number'; default: number; min: number; max: number; step: number };
export type BooleanField = { kind: 'boolean'; default: boolean };
export type StringField = { kind: 'optional-string'; default: null };
/** One of a fixed set of names, such as the vignette's style. */
export type ChoiceField<O extends string = string> = { kind: 'choice'; default: O; options: readonly O[] };
/** A point curve: Lightroom's `x, y` pairs, x strictly increasing. */
export type PointsField = {
  kind: 'points';
  default: readonly Point[];
  min: number;
  max: number;
  minPoints: number;
  maxPoints: number;
};
export type Field = NumberField | BooleanField | StringField | ChoiceField | PointsField;

export type Point = [x: number, y: number];

export type ValueOf<F> = F extends NumberField
  ? number
  : F extends BooleanField
    ? boolean
    : F extends ChoiceField<infer O>
      ? O
      : F extends PointsField
        ? Point[]
        : string | null;

export const number = (value: number, min: number, max: number, step = 1): NumberField => ({
  kind: 'number',
  default: value,
  min,
  max,
  step,
});
export const enabled = (value = true): BooleanField => ({ kind: 'boolean', default: value });
export const optionalString = (): StringField => ({ kind: 'optional-string', default: null });
export const choice = <const O extends string>(options: readonly O[], value: O): ChoiceField<O> => ({
  kind: 'choice',
  default: value,
  options,
});

/** Lightroom's point curve limits (engine/request/README.md): 2–32 points, each 0–255. */
export const CURVE_MAX = 255;
export const CURVE_MIN_POINTS = 2;
export const CURVE_MAX_POINTS = 32;
export const points = (): PointsField => ({
  kind: 'points',
  default: [
    [0, 0],
    [CURVE_MAX, CURVE_MAX],
  ],
  min: 0,
  max: CURVE_MAX,
  minPoints: CURVE_MIN_POINTS,
  maxPoints: CURVE_MAX_POINTS,
});

/** A field's default as a value of its own, so no two edits share a curve's points. */
export const defaultValue = (field: Field): unknown =>
  field.kind === 'points' ? field.default.map(([x, y]) => [x, y]) : field.default;

/** Whether two values of one field are the same: a curve by its points, anything else as it is. */
export const sameValue = (field: Field, a: unknown, b: unknown) => {
  if (field.kind !== 'points') {
    return a === b;
  }
  const [first, second] = [a as Point[], b as Point[]];
  return (
    Array.isArray(first) &&
    Array.isArray(second) &&
    first.length === second.length &&
    first.every(([x, y], index) => x === second[index][0] && y === second[index][1])
  );
};

/** Whether a value is a curve the engine takes: enough points, in range, x strictly increasing. */
export const isCurve = (field: PointsField, value: unknown): value is Point[] =>
  Array.isArray(value) &&
  value.length >= field.minPoints &&
  value.length <= field.maxPoints &&
  value.every(
    (point, index) =>
      Array.isArray(point) &&
      point.length === 2 &&
      point.every((part) => typeof part === 'number' && part >= field.min && part <= field.max) &&
      (index === 0 || point[0] > (value[index - 1] as Point)[0]),
  );
