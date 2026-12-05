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
        RedHue: '+10',
        Texture: '+20',
        GreenHue: '-5',
        Highlights2012: '-40',
        Exposure2012: '0',
      }),
    );

    expect(rows.map(({ kind, code, settings }) => [kind, code, settings])).toEqual([
      ['approximated', 'slider', ['Highlights2012']],
      ['dropped', 'not-yet', ['RedHue', 'GreenHue']],
      ['dropped', 'not-yet', ['Texture']],
    ]);
    expect(rows[1]).toMatchObject({ key: 'darkroom_import_missing_calibration', values: { count: 2 } });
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
      { raw: true, asShotWhite: { x: 0.447_57, y: 0.407_45 } },
    ).flags;
    const row = flagRows(flags).find((item) => item.code === 'white-balance-limited');
    expect(row).toMatchObject({ note: { key: 'darkroom_import_tint_cut', values: { cut: 15 } } });
    expect(row?.also).toBeUndefined();
  });
});
