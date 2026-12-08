// Immich fork: masking mode's state for one session. The masks themselves are the edit's (the edit
// model owns their shape); this owns the tool in hand, each brush's settings, what is selected, the
// modifiers held and the overlay, and turns gestures into steps of the darkroom's history.
//
// A gesture (a stroke, a gradient dragged out, a slider held) works on a draft of the masks and
// writes the edit once, when it ends: the preview renders the edit, and must not render per point.
import type { Darkroom, StepLabel } from '#lib/darkroom/darkroom.svelte.ts';
import { randomId } from '#lib/utils/random-id.ts';
import {
  BRUSH_FIELDS,
  LOCAL_ADJUSTMENTS,
  MASK_AMOUNT,
  MASK_LIMITS,
  RADIAL_FEATHER,
  defaultBrush,
  duplicateMask,
  invertMask,
  isDeveloped,
  limitOnComp,
  limitOnCopy,
  limitOnMask,
  limitPassed,
  newMask,
  nextOp,
  roundPt,
  settleOps,
  strokeRoom,
  type BrushSettings,
  type Mask,
  type MaskComp,
  type MaskLimit,
  type MaskLimits,
  type MaskOp,
  type Pt,
} from '@immich/edit-model';

export const MASK_TOOLS = ['brush', 'eraser', 'linear', 'radial'] as const;
export type MaskTool = (typeof MASK_TOOLS)[number];
type BrushName = 'brush' | 'eraser';

/** The overlay's colours, cycled by ⇧O, and its strength. */
export const OVERLAY_COLOURS = ['#e0533d', '#4fbf6a', '#4f86e0', '#f2f2f2'] as const;
export const OVERLAY_OPACITY = 0.5;

/** One notch of `[` or `]`, and of a wheel's line: the brush grows or shrinks by this share. */
export const SIZE_STEP = 1.1;
/** How fast a scroll resizes the brush: e to this power per pixel scrolled. */
export const SCROLL_RATE = 0.002;
/** Feather, in points per pixel scrolled with Shift. */
export const FEATHER_RATE = 0.05;

/** A gradient dropped with a click, not a drag: this much of the photograph, so it is never invisible. */
export const CLICK_GRADIENT = 0.2;
/** A drag shorter than this share of the photograph is a click. */
export const CLICK_SLOP = 0.01;

type NewComp =
  | Omit<Extract<MaskComp, { kind: 'brush' }>, 'id' | 'op' | 'invert'>
  | Omit<Extract<MaskComp, { kind: 'linear' }>, 'id' | 'op' | 'invert'>
  | Omit<Extract<MaskComp, { kind: 'radial' }>, 'id' | 'op' | 'invert'>;

const clamp = (value: number, { min, max }: { min: number; max: number }) => Math.min(max, Math.max(min, value));

export type MaskSessionOptions = {
  newId?: () => string;
  /** The name a new mask takes, from how many there will be. */
  maskName?: (count: number) => string;
  copyName?: (name: string) => string;
  /** How much the engine takes of masks; the session stops a mask growing there. */
  limits?: MaskLimits;
};

export class MaskSession {
  /** The tool the next drag on the photo uses; null with the tool put down. */
  tool = $state<MaskTool | null>(null);
  /** The brush and the eraser each keep their own settings. */
  brushes = $state<Record<BrushName, BrushSettings>>({ brush: defaultBrush(), eraser: defaultBrush() });
  selectedMask = $state<string | null>(null);
  selectedComp = $state<string | null>(null);
  /** Modifiers held: Alt subtracts (and flips brush and eraser), Shift with it intersects. */
  alt = $state(false);
  shift = $state(false);
  /**
  Whether the selected mask's overlay is up: up when a tool is picked on a mask not yet developed,
  down when the tool is put down or a slider moves. O flips this same state.
  */
  overlayOn = $state(false);
  overlayColour = $state(0);
  /** A pin or thumbnail under the pointer shows that mask's overlay, whatever `overlayOn` says. */
  hoverMask = $state<string | null>(null);
  /**
  What the last gesture ran out of room for (the engine refuses a request past its mask limits,
  so nothing is added there); null again once something is added or removed.
  */
  limitHit = $state<MaskLimit | null>(null);

  #draft = $state<Mask[] | null>(null);
  /** Points the stroke in hand may still take. */
  #pointsLeft = 0;
  readonly #limits: MaskLimits;
  readonly #darkroom: Darkroom;
  readonly #newId: () => string;
  readonly #maskName: (count: number) => string;
  readonly #copyName: (name: string) => string;

  constructor(darkroom: Darkroom, options: MaskSessionOptions = {}) {
    this.#darkroom = darkroom;
    this.#newId = options.newId ?? randomId;
    this.#maskName = options.maskName ?? ((count) => `Mask ${count}`);
    this.#copyName = options.copyName ?? ((name) => `${name} copy`);
    this.#limits = options.limits ?? MASK_LIMITS;
  }

  /** The limit the edit's masks are already past, as an import or a sync can leave them; null when they fit. */
  get overLimit(): MaskLimit | null {
    return limitPassed(this.masks, this.#limits);
  }

  /** Whether there is room for it: records the limit in the way, or clears the last one. */
  #room(limit: MaskLimit | null) {
    this.limitHit = limit;
    return limit === null;
  }

  /** The masks as they are now: the gesture in hand, else the edit's. An older edit has no masks part. */
  get masks(): Mask[] {
    return this.#draft ?? this.#darkroom.edit.parts.masks ?? [];
  }
  get mask(): Mask | null {
    return this.masks.find((mask) => mask.id === this.selectedMask) ?? null;
  }
  get comp(): MaskComp | null {
    return this.mask?.comps.find((comp) => comp.id === this.selectedComp) ?? null;
  }
  get gesturing() {
    return this.#draft !== null;
  }

  get brushing() {
    return this.tool === 'brush' || this.tool === 'eraser';
  }
  /** Alt flips the brush to the eraser and back for as long as it is held. */
  get erasing() {
    return this.brushing && (this.tool === 'eraser') !== this.alt;
  }
  /** The tool the row shows as in hand: Alt on the brush shows the eraser. */
  get shownTool(): MaskTool | null {
    return this.brushing ? (this.erasing ? 'eraser' : 'brush') : this.tool;
  }
  get settings(): BrushSettings {
    return this.brushes[this.erasing ? 'eraser' : 'brush'];
  }
  /** What a new component does, from the modifiers held. */
  get op(): MaskOp {
    return this.alt ? (this.shift ? 'intersect' : 'subtract') : 'add';
  }
  /** The mask whose overlay shows, if any. */
  get overlayMask(): string | null {
    if (this.hoverMask !== null) {
      return this.hoverMask;
    }
    return this.overlayOn ? this.selectedMask : null;
  }

  /** Picks a tool; picking the one in hand puts it down. */
  pick(tool: MaskTool) {
    if (this.tool === tool) {
      this.putDown();
      return;
    }
    this.tool = tool;
    this.overlayOn = !this.mask || !isDeveloped(this.mask);
  }

  putDown() {
    this.tool = null;
    this.overlayOn = false;
  }

  toggleOverlay() {
    this.overlayOn = !this.overlayOn;
  }

  cycleOverlayColour() {
    this.overlayColour = (this.overlayColour + 1) % OVERLAY_COLOURS.length;
  }

  select(maskId: string, compId?: string) {
    this.selectedMask = maskId;
    this.selectedComp = compId ?? this.mask?.comps.at(-1)?.id ?? null;
    this.overlayOn = this.tool !== null && !!this.mask && !isDeveloped(this.mask);
  }

  // Gestures.

  #begin() {
    this.#draft ??= $state.snapshot(this.masks) as Mask[];
    return this.#draft;
  }

  #end(label: StepLabel) {
    const next = $state.snapshot(this.#draft) as Mask[] | null;
    this.#draft = null;
    if (!next) {
      return;
    }
    this.#darkroom.update((edit) => (edit.parts.masks = next));
    this.#darkroom.commit(label, 'mask');
  }

  /** One change made at once, recorded as one step. */
  #apply(label: StepLabel, change: (masks: Mask[]) => void) {
    change(this.#begin());
    this.#end(label);
  }

  #draftMask() {
    return this.#begin().find((mask) => mask.id === this.selectedMask);
  }

  #draftComp() {
    return this.#draftMask()?.comps.find((comp) => comp.id === this.selectedComp);
  }

  #addMask(masks: Mask[]) {
    const mask = newMask({ id: this.#newId(), name: this.#maskName(masks.length + 1) });
    masks.push(mask);
    this.selectedMask = mask.id;
    this.selectedComp = null;
    return mask;
  }

  /** A new, empty mask; the next drag with a tool fills it. Nothing when the edit has all the masks it can. */
  newMask() {
    if (!this.#room(limitOnMask(this.masks, this.#limits))) {
      return;
    }
    this.#apply({ key: 'darkroom_step_mask_new' }, (masks) => this.#addMask(masks));
    this.overlayOn = true;
  }

  /**
  Adds a component to the selected mask, or to a new one. The first component always adds. False,
  with nothing added, when the mask has all the components it can (or the edit all its masks).
  */
  #place(comp: NewComp, op: MaskOp) {
    if (!this.#room(limitOnComp(this.masks, this.mask ?? undefined, this.#limits))) {
      return false;
    }
    const masks = this.#begin();
    const mask = this.#draftMask() ?? this.#addMask(masks);
    const placed = { ...comp, id: this.#newId(), op: mask.comps.length > 0 ? op : 'add', invert: false } as MaskComp;
    mask.comps.push(placed);
    this.selectedComp = placed.id;
    return true;
  }

  /**
  Starts a stroke at a point of the turned photograph. The brush paints into the selected brush
  component, or adds one; the eraser erases from the selected brush component, or subtracts a new
  brush from a mask that has none selected. With nothing to erase from, or no room for another
  stroke, it does nothing.
  */
  startStroke(point: Pt) {
    const erasing = this.erasing;
    const settings = { ...this.settings };
    const first = roundPt(point);
    const into = this.comp?.kind === 'brush' ? this.comp : undefined;
    if (!into && erasing && !this.mask?.comps.length) {
      return false;
    }
    const room = strokeRoom(this.masks, into, this.#limits);
    if (!this.#room(room.limit)) {
      return false;
    }
    if (into) {
      const comp = this.#draftComp() as Extract<MaskComp, { kind: 'brush' }>;
      comp.strokes.push({ ...settings, erase: erasing, pts: [first] });
    } else if (
      !this.#place(
        { kind: 'brush', strokes: [{ ...settings, erase: false, pts: [first] }] },
        erasing ? 'subtract' : 'add',
      )
    ) {
      return false;
    }
    this.#pointsLeft = room.points - 1;
    return true;
  }

  /** Adds a point to the stroke in hand; a stroke that has all the points it can stops where it is. */
  extendStroke(point: Pt) {
    const comp = this.#draft && this.#draftComp();
    if (!comp || comp.kind !== 'brush') {
      return;
    }
    const pts = comp.strokes.at(-1)!.pts;
    const next = roundPt(point);
    const last = pts.at(-1)!;
    if (next.x === last.x && next.y === last.y) {
      return;
    }
    if (this.#pointsLeft <= 0) {
      this.limitHit = 'points';
      return;
    }
    pts.push(next);
    this.#pointsLeft -= 1;
  }

  endStroke() {
    const comp = this.comp;
    const erased = comp?.kind === 'brush' && (comp.op === 'subtract' || comp.strokes.at(-1)?.erase);
    this.#end({ key: erased ? 'darkroom_step_mask_erase' : 'darkroom_step_mask_brush' });
  }

  /**
  Starts a gradient with the tool in hand, doing what the modifiers held say. False when nothing
  was started: there is then no gesture to carry on.
  */
  startGradient(point: Pt) {
    const at = roundPt(point);
    if (this.tool === 'linear') {
      return this.#place({ kind: 'linear', a: at, b: at }, this.op);
    }
    if (this.tool === 'radial') {
      return this.#place({ kind: 'radial', c: at, rx: 0, ry: 0, angle: 0, feather: RADIAL_FEATHER.default }, this.op);
    }
    return false;
  }

  /** Reshapes the selected component while it is dragged: a new gradient, or one by its handles. */
  shape(change: (comp: MaskComp) => void) {
    const comp = this.#draftComp();
    if (comp) {
      change(comp);
    }
  }

  /**
  Ends a new gradient: a click without a drag gets a size, and the tool is put down. Its overlay
  stays up, as a brush's does, until a slider moves: putting the tool down was not asked for.
  */
  endGradient(clickSize: (comp: MaskComp) => void) {
    const comp = this.#draft && this.#draftComp();
    if (comp) {
      clickSize(comp);
    }
    this.#end({ key: comp?.kind === 'radial' ? 'darkroom_step_mask_radial' : 'darkroom_step_mask_linear' });
    this.putDown();
    this.overlayOn = !!this.mask && !isDeveloped(this.mask);
  }

  endShape() {
    this.#end({ key: 'darkroom_step_mask_move' });
  }

  // The list.

  /** A component's mark cycles its operation; the first always adds. */
  cycleOp(compId: string) {
    const mask = this.mask;
    if (!mask || mask.comps[0]?.id === compId) {
      return;
    }
    this.#apply({ key: 'darkroom_step_mask_operation' }, () => {
      const comp = this.#draftMask()?.comps.find((item) => item.id === compId);
      if (comp) {
        comp.op = nextOp(comp.op);
      }
    });
  }

  invertComp(compId: string) {
    this.#apply({ key: 'darkroom_step_mask_invert' }, () => {
      const comp = this.#draftMask()?.comps.find((item) => item.id === compId);
      if (comp) {
        comp.invert = !comp.invert;
      }
    });
  }

  deleteComp(compId: string) {
    const mask = this.mask;
    if (!mask) {
      return;
    }
    this.limitHit = null;
    this.#apply({ key: 'darkroom_step_mask_delete_component' }, () => {
      const draft = this.#draftMask()!;
      draft.comps = settleOps(draft.comps.filter((comp) => comp.id !== compId));
      if (this.selectedComp === compId) {
        this.selectedComp = draft.comps.at(-1)?.id ?? null;
      }
    });
  }

  deleteMask(maskId: string) {
    this.limitHit = null;
    this.#apply({ key: 'darkroom_step_mask_delete' }, (masks) => {
      masks.splice(
        masks.findIndex((mask) => mask.id === maskId),
        1,
      );
      if (this.selectedMask === maskId) {
        const next = masks.at(-1);
        this.selectedMask = next?.id ?? null;
        this.selectedComp = next?.comps.at(-1)?.id ?? null;
      }
    });
    if (this.hoverMask === maskId) {
      this.hoverMask = null;
    }
  }

  duplicate(maskId: string) {
    const original = this.masks.find((mask) => mask.id === maskId);
    if (!original || !this.#room(limitOnCopy(this.masks, original, this.#limits))) {
      return;
    }
    this.#apply({ key: 'darkroom_step_mask_duplicate' }, (masks) => {
      const source = masks.find((mask) => mask.id === maskId);
      if (!source) {
        return;
      }
      const copy = duplicateMask(source, { name: this.#copyName(source.name), ids: this.#newId });
      masks.push(copy);
      this.selectedMask = copy.id;
      this.selectedComp = copy.comps.at(-1)?.id ?? null;
    });
  }

  invert(maskId: string) {
    this.#apply({ key: 'darkroom_step_mask_invert' }, (masks) => {
      const index = masks.findIndex((mask) => mask.id === maskId);
      if (index !== -1) {
        masks[index] = invertMask(masks[index]);
      }
    });
  }

  rename(maskId: string, name: string) {
    const trimmed = name.trim();
    if (!trimmed) {
      return;
    }
    this.#apply({ key: 'darkroom_step_mask_rename', values: { name: trimmed } }, (masks) => {
      const mask = masks.find((item) => item.id === maskId);
      if (mask) {
        mask.name = trimmed;
      }
    });
  }

  toggleVisible(maskId: string) {
    this.#apply({ key: 'darkroom_step_mask_visible' }, (masks) => {
      const mask = masks.find((item) => item.id === maskId);
      if (mask) {
        mask.visible = !mask.visible;
      }
    });
  }

  // The selected mask's sliders: moving one puts the overlay down.

  setAmount(value: number) {
    const mask = this.#draftMask();
    if (mask) {
      mask.amount = clamp(value, MASK_AMOUNT);
      this.overlayOn = false;
    }
  }

  setAdjustment(key: string, value: number) {
    const mask = this.#draftMask();
    const range = LOCAL_ADJUSTMENTS[key];
    if (!mask || !range) {
      return;
    }
    const next = clamp(value, range);
    if (next === range.default) {
      delete mask.adj[key];
    } else {
      mask.adj[key] = next;
    }
    this.overlayOn = false;
  }

  setRadialFeather(value: number) {
    const comp = this.#draftComp();
    if (comp?.kind === 'radial') {
      comp.feather = clamp(value, RADIAL_FEATHER);
    }
  }

  commitSlider(label: StepLabel) {
    this.#end(label);
  }

  // The brush in hand.

  setBrush(key: keyof BrushSettings, value: number) {
    this.settings[key] = clamp(value, BRUSH_FIELDS[key]);
  }

  /** Scales the brush in hand: scrolling and the bracket keys resize in proportion. */
  resize(factor: number) {
    this.setBrush('size', Math.round(this.settings.size * factor * 10) / 10);
  }

  feather(delta: number) {
    this.setBrush('feather', Math.round(this.settings.feather + delta));
  }

  /** A wheel over the photo with a brush in hand: resize in proportion, or feather with Shift. */
  scroll(deltaY: number, { shift, lines }: { shift: boolean; lines: boolean }) {
    if (!this.brushing) {
      return false;
    }
    const pixels = lines ? deltaY * 40 : deltaY;
    if (shift) {
      this.feather(-pixels * FEATHER_RATE);
    } else {
      this.resize(Math.exp(-pixels * SCROLL_RATE));
    }
    return true;
  }

  /**
  What a key does in masking mode, or on the way into it: K and M pick the brush and the linear
  gradient from Develop too. Undefined when the key is not a mask key here.
  */
  keyAction(
    event: Pick<KeyboardEvent, 'key' | 'shiftKey'>,
    { masking, enter }: { masking: boolean; enter: () => void },
  ): (() => void) | undefined {
    const key = event.key.toLowerCase();
    const tools: Record<string, MaskTool> = { k: 'brush', e: 'eraser', m: event.shiftKey ? 'radial' : 'linear' };
    const tool = tools[key] as MaskTool | undefined;
    if (!masking) {
      // Entering picks the tool even when it was left in hand: K never puts the brush down from Develop.
      return tool && key !== 'e'
        ? () => {
            enter();
            if (this.tool !== tool) {
              this.pick(tool);
            }
          }
        : undefined;
    }
    if (tool) {
      return () => this.pick(tool);
    }
    switch (key) {
      case 'n': {
        return () => this.newMask();
      }
      case 'o': {
        return event.shiftKey ? () => this.cycleOverlayColour() : () => this.toggleOverlay();
      }
      case '[': {
        return this.brushing ? () => this.resize(1 / SIZE_STEP) : undefined;
      }
      case ']': {
        return this.brushing ? () => this.resize(SIZE_STEP) : undefined;
      }
      case 'escape': {
        return this.tool === null ? undefined : () => this.putDown();
      }
    }
  }
}
