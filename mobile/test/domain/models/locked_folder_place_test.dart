import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/locked_folder_place.model.dart';

void main() {
  group('isOpenAbove', () {
    bool viewerOverFolder(List<String> routeNames) =>
        isOpenAbove(routeNames, lockedFolder: 'LockedFolderRoute', viewer: 'AssetViewerRoute');

    test('is true for a photo opened from the locked folder', () {
      expect(viewerOverFolder(['TabShellRoute', 'LockedFolderRoute', 'AssetViewerRoute']), isTrue);
    });

    test('is false for the locked folder alone', () {
      expect(viewerOverFolder(['TabShellRoute', 'LockedFolderRoute']), isFalse);
    });

    test('is false for a viewer under the locked folder, or with no locked folder', () {
      expect(viewerOverFolder(['TabShellRoute', 'AssetViewerRoute', 'LockedFolderRoute']), isFalse);
      expect(viewerOverFolder(['TabShellRoute', 'AssetViewerRoute']), isFalse);
    });
  });

  group('viewerIndexToReopen', () {
    const place = LockedFolderPlace(scrollOffset: 640, viewer: (index: 12, heroTag: 'photo-a'));

    test('is the saved index while the same photo is there', () {
      expect(place.viewerIndexToReopen('photo-a'), 12);
    });

    test('is null once another photo, or none, is at the saved index', () {
      expect(place.viewerIndexToReopen('photo-b'), isNull);
      expect(place.viewerIndexToReopen(null), isNull);
    });

    test('is null when no photo was open', () {
      expect(const LockedFolderPlace(scrollOffset: 640).viewerIndexToReopen('photo-a'), isNull);
    });
  });
}
