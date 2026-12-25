import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/utils/folder_paths.dart';

void main() {
  const paths = ['/media/box/Trips/2023', '/media/box/Trips/2024', '/media/box/clips', '/media/box'];

  group('deepestSharedFolder', () {
    test('is the last folder every path goes through', () {
      expect(deepestSharedFolder(paths), '/media/box');
      expect(deepestSharedFolder(['/a/bc', '/a/bd']), '/a');
    });

    test('is the root when nothing is shared, or there is nothing', () {
      expect(deepestSharedFolder(['/a', '/b']), '/');
      expect(deepestSharedFolder([]), '/');
    });
  });

  group('subfoldersOf', () {
    test('lists each folder once, by name whatever its case, with how many it holds', () {
      expect(subfoldersOf('/media/box', paths), [
        (path: '/media/box/clips', name: 'clips', folders: 0),
        (path: '/media/box/Trips', name: 'Trips', folders: 2),
      ]);
    });

    test('leaves out a folder whose name only starts the same', () {
      expect(subfoldersOf('/a', ['/a/x', '/ab/y']), [(path: '/a/x', name: 'x', folders: 0)]);
    });
  });

  test('foldersNamed finds folders at any depth by their own name only', () {
    expect(foldersNamed('trip', paths).map((folder) => folder.path), ['/media/box/Trips']);
    expect(foldersNamed('20', paths).map((folder) => folder.path), [
      '/media/box/Trips/2023',
      '/media/box/Trips/2024',
    ]);
  });
}
