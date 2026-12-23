/// What a file name says about a photo: whether it is a RAW, and the Pixel camera's mode for it.
typedef PhotoName = ({bool isRaw, CameraMode? cameraMode});

enum CameraMode { panorama, longExposure, night, portrait }

/// The server's RAW extensions (server/src/utils/mime-types.ts) without psd, in lower case.
final rawExtensions = {
  ...'3fr ari arw cap cin cr2 cr3 crw dcr dng erf fff iiq k25 kdc'.split(' '),
  ...'mrw nef nrw orf ori pef raf raw rw2 rwl sr2 srf srw x3f'.split(' '),
};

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
    return (isRaw: false, cameraMode: null);
  }
  final stem = name.substring(0, dot);
  final extension = name.substring(dot + 1).toLowerCase();
  return (isRaw: rawExtensions.contains(extension), cameraMode: _cameraModes[_cameraMode.firstMatch(stem)?.group(1)]);
}
