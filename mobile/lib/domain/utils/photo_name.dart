/// What a file name says about a photo, for names written by the Pixel camera and by Lightroom.
typedef PhotoName = ({bool isRaw, bool isLightroomExport, CameraMode? cameraMode});

enum CameraMode { panorama, longExposure, night, portrait }

/// The server's RAW extensions (server/src/utils/mime-types.ts) without psd. All are three letters,
/// which the stack test in merged_asset.drift relies on.
final rawExtensions = {
  ...'3fr ari arw cap cin cr2 cr3 crw dcr dng erf fff iiq k25 kdc'.split(' '),
  ...'mrw nef nrw orf ori pef raf raw rw2 rwl sr2 srf srw x3f'.split(' '),
};

// A JPEG named after the camera's RAW: PXL_<date>_<time>.RAW-02.ORIGINAL.jpg, or "… (1).jpg" for a repeat export.
final _lightroomExport = RegExp(r'^PXL_\d{8}_\d{9}(?:\.[A-Z_]+)*\.RAW-02\.ORIGINAL(?: \(\d+\))?$');

// The mode comes straight after the time, alone or as the cover of a pair, and a RAW pair may follow it.
// The -02.ORIGINAL half of a mode's pair is the frame before the mode was applied, so it does not match.
final _cameraMode = RegExp(
  r'^PXL_\d{8}_\d{9}\.(PANO|LONG_EXPOSURE|NIGHT|PORTRAIT)(?:-\d{2}\.COVER)?'
  r'(?:\.RAW-\d{2}(?:\.COVER|\.ORIGINAL(?: \(\d+\))?)?)?$',
);

const _cameraModes = {
  'PANO': CameraMode.panorama,
  'LONG_EXPOSURE': CameraMode.longExposure,
  'NIGHT': CameraMode.night,
  'PORTRAIT': CameraMode.portrait,
};

PhotoName classifyPhotoName(String name) {
  final dot = name.lastIndexOf('.');
  if (dot <= 0) {
    return (isRaw: false, isLightroomExport: false, cameraMode: null);
  }
  final stem = name.substring(0, dot);
  final extension = name.substring(dot + 1).toLowerCase();
  return (
    isRaw: rawExtensions.contains(extension),
    isLightroomExport: (extension == 'jpg' || extension == 'jpeg') && _lightroomExport.hasMatch(stem),
    cameraMode: _cameraModes[_cameraMode.firstMatch(stem)?.group(1)],
  );
}
