/// A folder inside another, and how many folders it holds itself.
typedef Subfolder = ({String path, String name, int folders});

List<String> _segmentsOf(String path) => path.split('/').where((segment) => segment.isNotEmpty).toList();

/// The deepest folder that holds every one of [paths], so that browsing starts where there is something to choose.
String deepestSharedFolder(Iterable<String> paths) {
  List<String>? shared;
  for (final path in paths) {
    final segments = _segmentsOf(path);
    if (shared == null) {
      shared = segments;
      continue;
    }
    var length = 0;
    while (length < shared.length && length < segments.length && shared[length] == segments[length]) {
      length++;
    }
    shared = shared.sublist(0, length);
  }
  return '/${(shared ?? const []).join('/')}';
}

/// The folders directly inside [folder] that hold any of [paths], by name.
List<Subfolder> subfoldersOf(String folder, Iterable<String> paths) {
  final parent = _segmentsOf(folder);
  final inside = <String, Set<String>>{};
  for (final path in paths) {
    final segments = _segmentsOf(path);
    if (segments.length <= parent.length || !Iterable.generate(parent.length).every((i) => segments[i] == parent[i])) {
      continue;
    }
    final own = inside.putIfAbsent(segments[parent.length], () => {});
    if (segments.length > parent.length + 1) {
      own.add(segments[parent.length + 1]);
    }
  }
  final names = inside.keys.toList()..sort((a, b) => a.toLowerCase().compareTo(b.toLowerCase()));
  return [
    for (final name in names)
      (path: '/${[...parent, name].join('/')}', name: name, folders: inside[name]!.length),
  ];
}

/// Every folder on the way to any of [paths] with [text] in its own name, by path.
List<Subfolder> foldersNamed(String text, Iterable<String> paths) {
  final wanted = text.toLowerCase();
  final parents = {
    for (final path in paths)
      for (final (index, _) in _segmentsOf(path).indexed) '/${_segmentsOf(path).take(index).join('/')}',
  };
  return [
    for (final parent in parents.toList()..sort())
      for (final folder in subfoldersOf(parent, paths))
        if (folder.name.toLowerCase().contains(wanted)) folder,
  ];
}
