/// Where someone was in the locked folder when the app left the foreground, for unlocking again to return to.
class LockedFolderPlace {
  final double scrollOffset;

  /// The photo open in the viewer: its index in the locked folder's timeline and its hero tag. Null when none was.
  final ({int index, String heroTag})? viewer;

  const LockedFolderPlace({required this.scrollOffset, this.viewer});

  /// The index to open the viewer at again, if the photo there is still the one that was open, given [heroTagAt]
  /// of the saved index.
  int? viewerIndexToReopen(String? heroTagAt) {
    final viewer = this.viewer;
    return viewer != null && viewer.heroTag == heroTagAt ? viewer.index : null;
  }

  @override
  bool operator ==(Object other) =>
      other is LockedFolderPlace && other.scrollOffset == scrollOffset && other.viewer == viewer;

  @override
  int get hashCode => Object.hash(scrollOffset, viewer);
}

/// Whether the route named [viewer] is open above the one named [lockedFolder] in [routeNames], bottom first.
bool isOpenAbove(List<String> routeNames, {required String lockedFolder, required String viewer}) {
  final folderAt = routeNames.indexOf(lockedFolder);
  return folderAt >= 0 && routeNames.indexOf(viewer, folderAt + 1) > folderAt;
}
