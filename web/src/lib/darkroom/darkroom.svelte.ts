// Immich fork: the editor's state for one session. The edit being made, the history of steps
// (edits and culling, undone in one order), compare and the shown panels. The edit model owns the
// edit's shape; this owns what the editor does with it.
import { LOUPE_FIRST_MS } from '#lib/darkroom/detail-region.ts';
import { mark } from '#lib/darkroom/timing.ts';
import { FIT, stepped, type Point, type Size, type View } from '#lib/darkroom/zoom.ts';
import { PANEL_PART_NAMES, type Edit, type PanelPartName, type Part, type PartName } from '@immich/edit-model';
import type { Translations } from 'svelte-i18n';

export type CompareMode = 'edit' | 'split' | 'side';

/** What a history entry did, which picks its icon. */
export type StepKind =
  'slider' | 'switch' | 'film' | 'profile' | 'version' | 'reset' | 'cull' | 'mask' | 'crop' | 'preset' | 'sync';

/** Steps that act outside the edit (culling, a sync), undone and redone by their own calls. */
export type ActionKind = 'cull' | 'sync';

/**
Develop shows the panels; crop mode (R) the crop frame and its tools; masking mode (K, M) the mask
tools, list and local sliders. One at a time.
*/
export const DARKROOM_MODES = ['develop', 'crop', 'masks'] as const;
export type DarkroomMode = (typeof DARKROOM_MODES)[number];

/** Which version the darkroom shows (its key in the version menu), and the id a new edit from it takes. */
export type Loaded = { key: string; newId: string };

/** A history entry's text: an i18n key, its values, and the values that are keys themselves. */
export type StepLabel = {
  key: Translations;
  values?: Record<string, string | number | boolean>;
  terms?: Record<string, Translations>;
};

export type Step =
  | ActionStep
  | {
      kind: Exclude<StepKind, ActionKind>;
      label: StepLabel;
      before: Edit;
      after: Edit;
      /** For a version picked: which was loaded before and after. */
      loaded?: { before: Loaded; after: Loaded };
    };

export type ActionStep = {
  kind: ActionKind;
  label: StepLabel;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  /** A sync's entry: the id of the sync that made it, kept through redos. */
  key?: string;
};

const isAction = (step: Step): step is ActionStep => 'undo' in step;

const clone = (edit: Edit): Edit => structuredClone($state.snapshot(edit)) as Edit;
const same = (a: Edit, b: Edit) => JSON.stringify($state.snapshot(a)) === JSON.stringify($state.snapshot(b));
const partsOf = (edit: Edit) => JSON.stringify($state.snapshot(edit.parts));

/** Where this browser remembers whether the latency readout is shown. */
export const LATENCY_SHOWN_KEY = 'immich-darkroom-latency';
const readLatencyShown = () => {
  try {
    return globalThis.localStorage?.getItem(LATENCY_SHOWN_KEY) === 'shown';
  } catch {
    return false;
  }
};

export class Darkroom {
  edit = $state<Edit>() as Edit;
  /** The edit as the session opened: "before" in compare. */
  readonly opened: Edit;
  steps = $state<Step[]>([]);
  undone = $state<Step[]>([]);

  compare = $state<CompareMode>('edit');
  /** `\`: the before shown over the edit, in any compare mode. */
  showingBefore = $state(false);
  /** The photo's zoom and centre (zoom.ts): fit, or zoomed in with a click, a pinch or the zoom keys. */
  view = $state.raw<View>(FIT);
  /** A press held on the photo, or Space held: the photo shows unedited, its crop and turns kept. */
  comparing = $state(false);
  /** Shift+L: the latency readout (LatencyReadout.svelte), remembered in this browser. */
  latencyShown = $state(readLatencyShown());
  /** The stage and full-size frame the zoom is of, in device pixels, as the preview last measured them. */
  zoomSpace: { stage: Size; frame: Size } | null = null;
  /**
  The floating 1:1 loupe: whether it is open, the point of the frame it looks at (0–1 across and
  down, placed with its marker on the photo), and where its panel sits (CSS pixels; null for its corner).
  */
  loupe = $state<{ open: boolean; centre: Point; at: Point | null }>({
    open: false,
    centre: { x: 0.5, y: 0.5 },
    at: null,
  });
  /** The request the loupe last drew (or failed to), and who waits for it. */
  #loupeDrawn: string | null = null;
  #loupeWaiting: { key: string; resolve: () => void }[] = [];
  /** Where the split sits, 0–1 across the photo. */
  split = $state(0.5);
  panelsHidden = $state(false);
  filmstripHidden = $state(false);
  open = $state(Object.fromEntries(PANEL_PART_NAMES.map((name) => [name, true])) as Record<PanelPartName, boolean>);
  /** A slider is being dragged: the preview may drop resolution to keep up. */
  dragging = $state(false);
  /** The preview is drawing a change: the 1:1 view waits for it rather than share the engine. */
  previewing = $state(false);
  /** While "Hold to compare" is held: the process version the preview renders the edit with. */
  processPreview = $state<number | null>(null);
  /** While a stock or preset is hovered: the edit the preview shows instead, never saved. */
  hover = $state<Edit | null>(null);
  mode = $state<DarkroomMode>('develop');

  /** The version shown. Picking another is a step, so unsaved work before it is one undo away. */
  loaded = $state<Loaded>() as Loaded;

  #dragFrom: Edit | undefined;
  /** The edit's parts as last saved, or as opened: what leaving the photo keeps. */
  #kept = $state('');

  constructor(edit: Edit, loaded: Loaded) {
    this.edit = clone(edit);
    this.opened = clone(edit);
    this.loaded = loaded;
    this.#kept = partsOf(edit);
  }

  /** The edit on show differs from the one saved or opened: leaving the photo would lose it. */
  get unsaved() {
    return partsOf(this.edit) !== this.#kept;
  }

  /** The edit on show has been saved. */
  markSaved() {
    this.#kept = partsOf(this.edit);
  }

  /** Loads another version as one step; undo brings back the edit as it was, unsaved changes and all. */
  pick(edit: Edit, loaded: Loaded, label: StepLabel) {
    this.#dragFrom = undefined;
    this.dragging = false;
    const before = clone(this.edit);
    const loadedBefore = this.loaded;
    this.edit = clone(edit);
    this.loaded = loaded;
    this.#push({ kind: 'version', label, before, after: clone(edit), loaded: { before: loadedBefore, after: loaded } });
  }

  /** Sets a field live, while dragging; `commit` records the step when the drag ends. */
  set<P extends PartName>(part: P, key: keyof Part<P> & string, value: Part<P>[typeof key]) {
    if (!this.#dragFrom) {
      this.#dragFrom = clone(this.edit);
      this.dragging = true;
    }
    // Sharpening and noise reduction show at one to one: using one opens the loupe.
    if (part === 'detail') {
      this.loupe.open = true;
    }
    mark('input');
    (this.edit.parts[part] as Record<string, unknown>)[key] = value;
  }

  /** Any change to the edit, made at once or live (a mask drawn, a mask's slider); `commit` records the step. */
  update(change: (edit: Edit) => void) {
    if (!this.#dragFrom) {
      this.#dragFrom = clone(this.edit);
      this.dragging = true;
    }
    change(this.edit);
    mark('input');
  }

  commit(label: StepLabel, kind: Exclude<StepKind, ActionKind> = 'slider') {
    const before = this.#dragFrom;
    this.#dragFrom = undefined;
    this.dragging = false;
    mark('commit');
    if (!before || same(before, this.edit)) {
      return;
    }
    this.#push({ kind, label, before, after: clone(this.edit) });
  }

  /** One change made at once, recorded as one step. */
  change<P extends PartName>(
    part: P,
    key: keyof Part<P> & string,
    value: Part<P>[typeof key],
    label: StepLabel,
    kind: Exclude<StepKind, ActionKind>,
  ) {
    this.set(part, key, value);
    this.commit(label, kind);
  }

  /** A whole new edit made at once (a preset applied, a crop committed), recorded as one step. */
  replace(edit: Edit, label: StepLabel, kind: Exclude<StepKind, ActionKind>) {
    this.#dragFrom = undefined;
    this.dragging = false;
    this.hover = null;
    const before = clone(this.edit);
    if (same(before, edit)) {
      return;
    }
    this.edit = clone(edit);
    this.#push({ kind, label, before, after: clone(edit) });
  }

  /** A panel's on/off switch, which also compares that panel's contribution. */
  toggle(part: PanelPartName, panel: Translations) {
    const enabled = !this.edit.parts[part].enabled;
    this.change(
      part,
      'enabled' as never,
      enabled as never,
      {
        key: 'darkroom_step_switch',
        values: { enabled },
        terms: { panel },
      },
      'switch',
    );
  }

  recordCull(label: StepLabel, undo: () => Promise<void>, redo: () => Promise<void>) {
    this.#push({ kind: 'cull', label, undo, redo });
  }

  /** A finished or cancelled sync: one entry, whose undo reverses the whole sync. */
  recordSync(key: string, label: StepLabel, undo: () => Promise<void>, redo: () => Promise<void>) {
    this.#push({ kind: 'sync', key, label, undo, redo });
  }

  /** Removes a sync's entry once its Undo toast has reversed it outside the history. */
  forgetSync(key: string) {
    const kept = (step: Step) => !(isAction(step) && step.kind === 'sync' && step.key === key);
    this.steps = this.steps.filter((step) => kept(step));
    this.undone = this.undone.filter((step) => kept(step));
  }

  #push(step: Step) {
    this.steps = [...this.steps, step];
    this.undone = [];
  }

  async undo() {
    const step = this.steps.at(-1);
    if (!step) {
      return;
    }
    this.steps = this.steps.slice(0, -1);
    this.undone = [step, ...this.undone];
    if (isAction(step)) {
      await step.undo();
      return;
    }
    this.edit = clone(step.before);
    if (step.loaded) {
      this.loaded = step.loaded.before;
    }
  }

  async redo() {
    const [step, ...rest] = this.undone;
    if (!step) {
      return;
    }
    this.undone = rest;
    this.steps = [...this.steps, step];
    if (isAction(step)) {
      await step.redo();
      return;
    }
    this.edit = clone(step.after);
    if (step.loaded) {
      this.loaded = step.loaded.after;
    }
  }

  /** Steps back (or forward) through the history until `count` steps are done; 0 is as opened. */
  async goTo(count: number) {
    while (this.steps.length > count) {
      await this.undo();
    }
    while (this.steps.length < count && this.undone.length > 0) {
      await this.redo();
    }
  }

  /** The loupe has drawn this request (JSON), or given up on it: whoever waits for it goes on. */
  loupeDrew(key: string) {
    this.#loupeDrawn = key;
    const done = this.#loupeWaiting.filter((waiting) => waiting.key === key);
    this.#loupeWaiting = this.#loupeWaiting.filter((waiting) => waiting.key !== key);
    for (const waiting of done) {
      waiting.resolve();
    }
  }

  /**
  Resolves once the loupe has drawn this request (JSON), at once when it is closed or already has,
  and after LOUPE_FIRST_MS at the latest: a detail change shows in the loupe before the preview.
  */
  loupeFirst(key: string): Promise<void> {
    if (!this.loupe.open || this.#loupeDrawn === key) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const waiting = { key, resolve };
      this.#loupeWaiting.push(waiting);
      setTimeout(() => {
        this.#loupeWaiting = this.#loupeWaiting.filter((other) => other !== waiting);
        resolve();
      }, LOUPE_FIRST_MS);
    });
  }

  /** Shift+L: shows or hides the latency readout, and remembers which in this browser. */
  toggleLatency() {
    this.latencyShown = !this.latencyShown;
    try {
      globalThis.localStorage?.setItem(LATENCY_SHOWN_KEY, this.latencyShown ? 'shown' : 'hidden');
    } catch {
      // Storage refused (a private window): shown for this session only.
    }
  }

  /** `+` and `-`: the next zoom step in or out, about the photo's centre. */
  zoomStep(direction: 1 | -1) {
    if (this.zoomSpace && this.mode === 'develop') {
      this.view = stepped(this.view, direction, this.zoomSpace.stage, this.zoomSpace.frame);
    }
  }

  /** Esc leaves the before view, then compare, then a zoom, before it closes the editor. False means close. */
  leaveMode() {
    if (this.mode !== 'develop') {
      this.mode = 'develop';
      return true;
    }
    if (this.view.zoom !== null) {
      this.view = FIT;
      return true;
    }
    if (this.showingBefore) {
      this.showingBefore = false;
      return true;
    }
    if (this.compare !== 'edit') {
      this.compare = 'edit';
      return true;
    }
    return false;
  }

  get isChanged() {
    return !same(this.edit, this.opened);
  }
}
