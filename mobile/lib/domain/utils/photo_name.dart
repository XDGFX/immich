/// What a file name says about a photo, for names written by the Pixel camera and by Lightroom.
typedef PhotoName = ({bool isRaw, bool isLightroomExport});

/// The server's RAW extensions (server/src/utils/mime-types.ts) without psd.
final _rawExtensions = {
  ...'3fr ari arw cap cin cr2 cr3 crw dcr dng erf fff iiq k25 kdc'.split(' '),
  ...'mrw nef nrw orf ori pef raf raw rw2 rwl sr2 srf srw x3f'.split(' '),
};

// A JPEG named after the camera's RAW: PXL_<date>_<time>.RAW-02.ORIGINAL.jpg, or "… (1).jpg" for a repeat export.
final _lightroomExport = RegExp(r'^PXL_\d{8}_\d{9}(?:\.[A-Z_]+)*\.RAW-02\.ORIGINAL(?: \(\d+\))?$');

PhotoName classifyPhotoName(String name) {
  final dot = name.lastIndexOf('.');
  if (dot <= 0) {
    return (isRaw: false, isLightroomExport: false);
  }
  final stem = name.substring(0, dot);
  final extension = name.substring(dot + 1).toLowerCase();
  return (
    isRaw: _rawExtensions.contains(extension),
    isLightroomExport: (extension == 'jpg' || extension == 'jpeg') && _lightroomExport.hasMatch(stem),
  );
}
