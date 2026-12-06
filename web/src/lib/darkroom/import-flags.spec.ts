import { flagRows } from '#lib/darkroom/import-flags.ts';
import { importLightroom, type CrsSettings } from '@immich/edit-model';

const imported = (values: Record<string, string>) =>
  importLightroom({ values: { HasSettings: 'True', ...values }, lists: {}, structs: {} } satisfies CrsSettings, {
    raw: true,
    asShotWhite: null,
  }).flags;

describe('flagRows', () => {
  it('lists approximated before dropped and never exact, one line per missing feature with its count', () => {
    const rows = flagRows(
      imported({
        CameraProfile: 'Embedded',
        CropLeft: '0.1',
        PerspectiveVertical: '+12',
        CropTop: '0.2',
        Highlights2012: '-40',
        Exposure2012: '0',
      }),
    );

    expect(rows.map(({ kind, code, settings }) => [kind, code, settings])).toEqual([
      ['approximated', 'slider', ['Highlights2012']],
      ['dropped', 'not-yet', ['CropLeft', 'CropTop']],
      ['dropped', 'not-yet', ['PerspectiveVertical']],
    ]);
    expect(rows[1]).toMatchObject({ key: 'darkroom_import_missing_crop', values: { count: 2 } });
  });

  it('lists the later develop controls once each, however many of their settings moved', () => {
    const rows = flagRows(
      imported({
        CameraProfile: 'Embedded',
        RedHue: '+10',
        Texture: '+20',
        GreenHue: '-5',
        HueAdjustmentRed: '0',
        Sharpness: '40',
        SharpenRadius: '+1.4',
        ColorGradeMidtoneSat: '12',
      }),
    );

    expect(rows.map(({ kind, code, key, settings }) => [kind, code, key, settings])).toEqual([
      ['approximated', 'develop', 'darkroom_import_develop_calibration', ['RedHue', 'GreenHue']],
      ['approximated', 'develop', 'darkroom_import_develop_texture', ['Texture']],
      ['approximated', 'develop', 'darkroom_import_develop_sharpening', ['Sharpness', 'SharpenRadius']],
      ['dropped', 'develop', 'darkroom_import_develop_colour_grading', ['ColorGradeMidtoneSat']],
    ]);
    expect(rows[0].values).toEqual({ count: 2 });
  });

  it('says which curve could not be taken, and how many points it had', () => {
    const flags = importLightroom(
      {
        values: { HasSettings: 'True', CameraProfile: 'Embedded' },
        lists: { ToneCurvePV2012Green: ['0, 0', '90, 80', '90, 120', '255, 255'] },
        structs: {},
      },
      { raw: true, asShotWhite: null },
    ).flags;

    expect(flagRows(flags)).toEqual([
      {
        kind: 'dropped',
        settings: ['ToneCurvePV2012Green'],
        code: 'curve-unreadable',
        key: 'darkroom_import_curve_unreadable',
        values: { setting: 'ToneCurvePV2012Green', points: 4 },
      },
    ]);
  });

  it("tells the VSCO fallback from the old ACR profile's", () => {
    expect(flagRows(imported({ CameraProfile: 'Kodak Gold 100 - N' }))[0]).toMatchObject({
      code: 'profile-vsco',
      key: 'darkroom_import_profile_vsco',
      values: { profile: 'Kodak Gold 100 - N' },
    });
    expect(flagRows(imported({ CameraProfile: 'ACR 4.4' }))[0]).toMatchObject({
      code: 'profile-acr',
      key: 'darkroom_import_profile_acr',
    });
  });

  it("words each moved slider by what it is, and says when Lightroom's value was limited", () => {
    const row = flagRows(imported({ CameraProfile: 'Embedded', Exposure2012: '+6.00' })).find(
      (item) => item.code === 'slider',
    );
    expect(row).toMatchObject({
      key: 'darkroom_import_slider_exposure',
      note: { key: 'darkroom_import_limited', values: { value: 5 } },
    });
  });

  it('says a camera profile from Adobe is close, not identical', () => {
    expect(flagRows(imported({ CameraProfile: 'Adobe Standard' }))[0]).toMatchObject({
      kind: 'approximated',
      key: 'darkroom_import_profile_adobe',
    });
  });

  it('says how far a white balance beyond reach was cut', () => {
    const flags = importLightroom(
      {
        values: {
          HasSettings: 'True',
          CameraProfile: 'Embedded',
          WhiteBalance: 'Custom',
          Temperature: '2856',
          Tint: '+45',
        },
        lists: {},
        structs: {},
      },
      { raw: true, asShotWhite: { x: 0.44757, y: 0.40745 } },
    ).flags;
    const row = flagRows(flags).find((item) => item.code === 'white-balance-limited');
    expect(row).toMatchObject({ note: { key: 'darkroom_import_tint_cut', values: { cut: 15 } } });
    expect(row?.also).toBeUndefined();
  });
});
