import 'dart:io';

import 'package:http/http.dart';
import 'package:immich_mobile/utils/image_url_builder.dart';
import 'package:logging/logging.dart';
import 'package:openapi/api.dart';

/// Keeps the covers of coming notifications as files, so that a notification needs no network when it is shown.
class MemoryCoverRepository {
  static const _timeout = Duration(seconds: 15);
  static final _log = Logger('MemoryCoverRepository');

  final Client Function() _client;
  final Future<Directory> Function() _parent;

  const MemoryCoverRepository(this._client, this._parent);

  /// The path of the asset's preview, downloaded unless it is there already, or null if it can't be had now.
  Future<String?> fetch(String assetId) async {
    try {
      final file = File('${(await _directory()).path}/$assetId');
      if (file.existsSync()) {
        return file.path;
      }

      final url = Uri.parse(getThumbnailUrlForRemoteId(assetId, type: AssetMediaSize.preview));
      final response = await _client().get(url).timeout(_timeout);
      if (response.statusCode != HttpStatus.ok) {
        _log.warning('Could not download a memory cover: ${response.statusCode}');
        return null;
      }

      final partial = await File('${file.path}.part').writeAsBytes(response.bodyBytes, flush: true);
      return (await partial.rename(file.path)).path;
    } catch (error, stack) {
      _log.warning('Could not download a memory cover', error, stack);
      return null;
    }
  }

  Future<void> keepOnly(Set<String> assetIds) async {
    for (final file in (await _directory()).listSync()) {
      if (!assetIds.contains(file.uri.pathSegments.last)) {
        await file.delete();
      }
    }
  }

  Future<Directory> _directory() async =>
      await Directory('${(await _parent()).path}/memory_covers').create(recursive: true);
}
