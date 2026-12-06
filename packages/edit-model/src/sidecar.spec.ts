import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FORMAT_VERSION, newEdit, type Edit } from './edit.js';
import { MigrationError, migrate } from './migrations.js';
import { readSidecar, removeOurEdits, SidecarWriteError, writeSidecar, type SidecarRead } from './sidecar.js';

const fixture = (name: string) => readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');

/** The two edits in lightroom-classic-rewrite-of-ours.xmp. */
const plain = (): Edit => {
  const edit = newEdit({ id: '0a9e3c55-71b4-4f0e-8d0c-6b2f8a1e4c22', name: '4 Dec 2026' });
  edit.parts.colour.vibrance = 20;
  return edit;
};
const gold = (): Edit => {
  const edit = newEdit({ id: '5f1c2a7e-0d7b-4a51-9c39-2e4f0b9d6a11', name: 'Kodak Gold 200 · 4 Dec 2026' });
  edit.parts.film.stock = 'kodak-gold-200';
  edit.parts.film.strength = 80;
  edit.parts.light.exposure = 0.35;
  edit.parts.light.temperature = 5600;
  edit.parts.grade.shadowsWarmth = -12;
  edit.parts.grain.enabled = false;
  return edit;
};

/** An edit that uses every kind of field the later develop controls added. */
const developed = (): Edit => {
  const edit = newEdit({ id: '7c2d9b10-3e44-4a8f-b1d6-9f0a5c3e7d21', name: 'Curves' });
  Object.assign(edit.parts.light, {
    texture: 15,
    curveShadows: -12,
    curveShadowSplit: 14,
    curveRgb: [
      [0, 20],
      [128, 140],
      [255, 236],
    ],
    curveBlue: [
      [0, 0],
      [200, 180],
      [255, 170],
    ],
  });
  Object.assign(edit.parts.colour, { hueRed: 6, luminanceBlue: -40, blackAndWhite: true, mixAqua: 30 });
  Object.assign(edit.parts.colour, { splitShadowHue: 220, splitShadowSaturation: 18, calibrationGreenHue: 35 });
  Object.assign(edit.parts.detail, { sharpenAmount: 60, sharpenRadius: 1.3, noiseColour: 25 });
  Object.assign(edit.parts.effects, {
    vignetteAmount: -25,
    vignetteStyle: 'colour-priority',
    ownHalation: true,
    halationAmount: 4.2,
    halationRadius: 180,
    halationColour: 0.25,
  });
  return edit;
};

const crsAttributes = (xml: string) => xml.match(/crs:\w+="[^"]*"/g) ?? [];
const crsElements = (xml: string) => xml.slice(xml.indexOf('<crs:ToneCurvePV2012>'), xml.indexOf('</crs:Look>'));

const reason = (read: SidecarRead) => (read.kind === 'unreadable' ? read.reason : `read as ${read.kind}`);

describe('ff: sidecars', () => {
  it('reads back what it wrote into a new sidecar', () => {
    const xml = writeSidecar(undefined, { edits: [plain(), gold()], currentId: gold().id });

    expect(readSidecar(xml)).toEqual({ kind: 'edits', edits: [plain(), gold()], currentId: gold().id });
  });

  it('reads back a crop, straightened, turned and mirrored', () => {
    const cropped = plain();
    cropped.parts.crop = {
      top: 0.05,
      left: 0.1,
      bottom: 0.85,
      right: 0.9,
      angle: -2.84,
      quarterTurns: 3,
      mirror: true,
    };

    const xml = writeSidecar(undefined, { edits: [cropped], currentId: cropped.id });

    expect(readSidecar(xml)).toEqual({ kind: 'edits', edits: [cropped], currentId: cropped.id });
  });

  it('reads our edits in the attribute form Lightroom Classic rewrites structs into', () => {
    expect(readSidecar(fixture('lightroom-classic-rewrite-of-ours.xmp'))).toEqual({
      kind: 'edits',
      edits: [plain(), gold()],
      currentId: gold().id,
    });
  });

  it('matches ff: by its namespace URI, whatever prefix another app bound it to', () => {
    const xml = fixture('lightroom-classic-rewrite-of-ours.xmp')
      .replace(
        'xmlns:ff="https://github.com/XDGFX/immich/ns/fotufilm/1/"',
        'xmlns:fotu="https://github.com/XDGFX/immich/ns/fotufilm/1/"',
      )
      .replaceAll(/(<\/?|\s)ff:/g, '$1fotu:');

    expect(xml).not.toMatch(/\bff:/);
    expect(readSidecar(xml)).toEqual({ kind: 'edits', edits: [plain(), gold()], currentId: gold().id });
  });

  it('ignores ff: names bound to another namespace', () => {
    const xml = fixture('lightroom-classic-rewrite-of-ours.xmp').replace(
      'xmlns:ff="https://github.com/XDGFX/immich/ns/fotufilm/1/"',
      'xmlns:ff="https://example.com/not-ours/"',
    );

    expect(readSidecar(xml)).toEqual({ kind: 'none' });
  });

  it("round-trips through Lightroom's rewritten sidecar and keeps all of its crs: settings", () => {
    const host = fixture('lightroom-classic-rewrite-of-ours.xmp');
    const changed = gold();
    changed.parts.light.exposure = -1;

    const xml = writeSidecar(host, { edits: [plain(), changed], currentId: plain().id });

    expect(readSidecar(xml)).toEqual({ kind: 'edits', edits: [plain(), changed], currentId: plain().id });
    expect(crsAttributes(xml)).toEqual(crsAttributes(host));
    expect(crsAttributes(xml)).toHaveLength(220);
    expect(xml).toContain(crsElements(host));
  });

  it("takes our edits out of Lightroom's sidecar and keeps all of its crs: settings", () => {
    const host = fixture('lightroom-classic-rewrite-of-ours.xmp');

    const xml = removeOurEdits(host);

    expect(readSidecar(xml)).toEqual({ kind: 'none' });
    expect(xml).not.toMatch(/<ff:|\sff:\w+=/);
    expect(crsAttributes(xml)).toEqual(crsAttributes(host));
    expect(xml.match(/<crs:\w+/g)).toEqual(host.match(/<crs:\w+/g));
  });

  it('replaces the edits on every write rather than adding to them', () => {
    const once = writeSidecar(undefined, { edits: [plain()], currentId: plain().id });
    const twice = writeSidecar(once, { edits: [gold()], currentId: gold().id });

    expect(readSidecar(twice)).toEqual({ kind: 'edits', edits: [gold()], currentId: gold().id });
    expect(twice.match(/<ff:Edits>/g)).toHaveLength(1);
  });

  it('reads a sidecar with no ff: as having no edits', () => {
    const host = fixture('lightroom-classic-rewrite.xmp').replaceAll(/\n\s+ff:\w+="[^"]*"/g, '');
    const withoutFf = host.replaceAll(/\s*<ff:Stages>[\s\S]*?<\/ff:Stages>|\s*<ff:Crop[^>]*\/>/g, '');

    expect(readSidecar(withoutFf)).toEqual({ kind: 'none' });
    expect(readSidecar('')).toEqual({ kind: 'none' });
  });

  it('copies rating and keywords into a new sidecar from the one it would hide', () => {
    const seed = writeSidecar(undefined, { edits: [plain()], currentId: plain().id }).replace(
      '<rdf:Description rdf:about=""',
      `<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmp:Rating="4"><dc:subject><rdf:Bag><rdf:li>beach</rdf:li><rdf:li>dusk</rdf:li></rdf:Bag></dc:subject></rdf:Description>\n  <rdf:Description rdf:about=""`,
    );

    const xml = writeSidecar(undefined, { edits: [gold()], currentId: gold().id }, { seed });

    expect(xml).toMatch(/xmp:Rating="4"/);
    expect(xml).toMatch(/<dc:subject>\s*<rdf:Bag>\s*<rdf:li>beach<\/rdf:li>\s*<rdf:li>dusk<\/rdf:li>/);
    expect(readSidecar(xml)).toEqual({ kind: 'edits', edits: [gold()], currentId: gold().id });
  });

  describe('the later develop controls', () => {
    it('reads back curves, HSL, the treatment, calibration, detail, the vignette and halation as written', () => {
      const xml = writeSidecar(undefined, { edits: [developed()], currentId: developed().id });

      expect(readSidecar(xml)).toEqual({ kind: 'edits', edits: [developed()], currentId: developed().id });
    });

    it("writes a point curve as Lightroom writes its own: a sequence of 'x, y'", () => {
      const xml = writeSidecar(undefined, { edits: [developed()], currentId: developed().id });

      expect(xml).toMatch(
        /<ff:CurveRgb>\s*<rdf:Seq>\s*<rdf:li>0, 20<\/rdf:li>\s*<rdf:li>128, 140<\/rdf:li>\s*<rdf:li>255, 236<\/rdf:li>/,
      );
    });

    it('reads an edit saved before these controls existed with each of them at its default', () => {
      const read = readSidecar(fixture('lightroom-classic-rewrite-of-ours.xmp'));

      expect(read.kind === 'edits' && read.edits[1].parts.detail).toEqual(newEdit({ id: 'x', name: '' }).parts.detail);
      expect(read.kind === 'edits' && read.edits[1].parts.light.curveRgb).toEqual([
        [0, 0],
        [255, 255],
      ]);
    });
  });

  describe('unreadable', () => {
    const ours = () => writeSidecar(undefined, { edits: [plain(), gold()], currentId: gold().id });
    const withDevelop = () => writeSidecar(undefined, { edits: [developed()], currentId: developed().id });

    it.each([
      ['a curve point that is not "x, y"', withDevelop().replace('<rdf:li>128, 140<', '<rdf:li>128<')],
      ['a curve whose points do not move rightwards', withDevelop().replace('<rdf:li>128, 140<', '<rdf:li>0, 140<')],
      ['a curve beyond 0–255', withDevelop().replace('<rdf:li>255, 236<', '<rdf:li>255, 300<')],
      [
        'a vignette style that is not one of the three',
        withDevelop().replace('<ff:VignetteStyle>colour-priority<', '<ff:VignetteStyle>oval<'),
      ],
    ])('reads %s as unreadable, without throwing', (_, xml) => {
      expect(readSidecar(xml).kind, reason(readSidecar(xml))).toBe('unreadable');
    });

    it.each([
      ['ff: that is not our layout (the #14 test block)', fixture('lightroom-classic-rewrite.xmp')],
      ['malformed XML', ours().replace('</ff:Edits>', '')],
      ['a number that is not a number', ours().replace('<ff:Exposure>0.35<', '<ff:Exposure>bright<')],
      ['a boolean that is not True or False', ours().replace('<ff:Enabled>False<', '<ff:Enabled>off<')],
      ['two edits marked current', ours().replace('<ff:Current>False<', '<ff:Current>True<')],
      ['no edit marked current', ours().replace('<ff:Current>True<', '<ff:Current>False<')],
      ['an edit with no id', ours().replace(/<ff:Id>0a9e[^<]*<\/ff:Id>/, '')],
      [
        'a format version newer than this build',
        ours().replace('<ff:FormatVersion>1<', `<ff:FormatVersion>${FORMAT_VERSION + 1}<`),
      ],
    ])('reads %s as unreadable, without throwing', (_, xml) => {
      expect(readSidecar(xml).kind, reason(readSidecar(xml))).toBe('unreadable');
    });

    it('refuses to write into a sidecar that is not XML', () => {
      expect(() => writeSidecar('<x:xmpmeta><rdf:RDF>', { edits: [gold()], currentId: gold().id })).toThrow(
        SidecarWriteError,
      );
    });
  });
});

describe('format-version migrations', () => {
  const steps = {
    1: (entry: Record<string, unknown>) => ({ ...entry, Stage: 'two' }),
    2: (entry: Record<string, unknown>) => ({ ...entry, Stage: `${entry.Stage as string} then three` }),
  };

  it('runs every step from the stored version up to the current one, in order', () => {
    expect(migrate({}, 1, 3, steps as never)).toEqual({ Stage: 'two then three' });
    expect(migrate({ Stage: 'two' }, 2, 3, steps as never)).toEqual({ Stage: 'two then three' });
    expect(migrate({ Stage: 'as is' }, 3, 3, steps as never)).toEqual({ Stage: 'as is' });
  });

  it('fails for a version with no step and for a version from the future', () => {
    expect(() => migrate({}, 1, 4, steps as never)).toThrow(MigrationError);
    expect(() => migrate({}, 4, 3, steps as never)).toThrow(MigrationError);
  });

  it('migrates a sidecar entry before reading its parts', () => {
    const old = writeSidecar(undefined, { edits: [gold()], currentId: gold().id })
      .replace('<ff:FormatVersion>1<', '<ff:FormatVersion>0<')
      .replace('<ff:Exposure>0.35</ff:Exposure>', '<ff:Ev>0.35</ff:Ev>');
    const rename = {
      0: (entry: Record<string, Record<string, string>>) => ({
        ...entry,
        Light: { ...entry.Light, Exposure: entry.Light.Ev },
      }),
    };

    expect(readSidecar(old).kind).toBe('unreadable');
    expect(readSidecar(old, rename as never)).toEqual({ kind: 'edits', edits: [gold()], currentId: gold().id });
  });
});
