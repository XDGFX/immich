import { candidateSidecars, isChangedInLightroom, sidecarBelongsTo } from 'src/services/fotufilm-lightroom.js';

// Immich fork: which sidecars hold an original's Lightroom edit, by name and crs:RawFileName.
const belongs = (original: string, sidecar: string, rawFileName: string | undefined, folder: string[]) =>
  candidateSidecars(original, folder).includes(sidecar) && sidecarBelongsTo(original, sidecar, rawFileName, folder);

describe('finding Lightroom sidecars', () => {
  it("takes a virtual copy's X-2.xmp beside X.NEF, whose X-2.NEF is gone", () => {
    expect(belongs('X.NEF', 'X-2.xmp', 'X-2.NEF', ['X.NEF', 'X-2.xmp'])).toBe(true);
  });

  it('takes X.xmp beside X-2.CR2, whose X.CR2 is gone', () => {
    expect(belongs('X-2.CR2', 'X.xmp', 'X.CR2', ['X-2.CR2', 'X.xmp'])).toBe(true);
  });

  it('leaves X-2.xmp to X-2.NEF when that original is here', () => {
    const folder = ['X.NEF', 'X-2.NEF', 'X-2.xmp'];
    expect(belongs('X.NEF', 'X-2.xmp', 'X-2.NEF', folder)).toBe(false);
    expect(belongs('X-2.NEF', 'X-2.xmp', 'X-2.NEF', folder)).toBe(true);
  });

  it("never offers an orphan IMG-0013.xmp to IMG-0014.CR2: a number is not Lightroom's copy suffix", () => {
    const folder = ['IMG-0013.xmp', 'IMG-0014.CR2', 'IMG-0015.CR2'];
    expect(belongs('IMG-0014.CR2', 'IMG-0013.xmp', 'IMG-0013.CR2', folder)).toBe(false);
    expect(belongs('IMG-0014.CR2', 'IMG-0013.xmp', undefined, folder)).toBe(false);
  });

  it('never offers X.xmp, written for a deleted X.NEF, to X.JPG', () => {
    expect(belongs('X.JPG', 'X.xmp', 'X.NEF', ['X.JPG', 'X.xmp'])).toBe(false);
  });

  it('takes the stem sidecar when it names no file at all', () => {
    expect(belongs('X.NEF', 'X.xmp', undefined, ['X.NEF', 'X.xmp'])).toBe(true);
  });

  it('leaves a copy-suffixed sidecar that names no file to the original of its own name', () => {
    expect(belongs('X.NEF', 'X-2.xmp', undefined, ['X.NEF', 'X-2.NEF', 'X-2.xmp'])).toBe(false);
    expect(belongs('X.NEF', 'X-2.xmp', undefined, ['X.NEF', 'X-2.xmp'])).toBe(true);
  });
});

describe('isChangedInLightroom', () => {
  it('is new when the digest differs from the one last seen', () => {
    expect(isChangedInLightroom({ source: 'X.xmp', digest: 'b' }, { 'X.xmp': 'a' }, [])).toBe(true);
    expect(isChangedInLightroom({ source: 'X.xmp', digest: 'a' }, { 'X.xmp': 'a' }, ['old'])).toBe(false);
  });

  it('without a record, is new only when an import was saved and no saved edit holds this digest', () => {
    expect(isChangedInLightroom({ source: 'X.xmp', digest: 'b' }, {}, [])).toBe(false);
    expect(isChangedInLightroom({ source: 'X.xmp', digest: 'b' }, {}, ['a'])).toBe(true);
    expect(isChangedInLightroom({ source: 'X.xmp', digest: 'a' }, {}, ['a'])).toBe(false);
  });
});
