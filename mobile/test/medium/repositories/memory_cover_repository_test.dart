import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart';
import 'package:http/testing.dart';
import 'package:immich_mobile/domain/models/store.model.dart';
import 'package:immich_mobile/domain/services/store.service.dart';
import 'package:immich_mobile/infrastructure/repositories/memory_cover.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/store.repository.dart';

import '../repository_context.dart';

void main() {
  late MediumRepositoryContext ctx;
  late Directory parent;
  late List<Uri> requests;
  late Future<Response> Function() answer;
  late MemoryCoverRepository sut;

  setUp(() async {
    ctx = MediumRepositoryContext();
    await StoreService.init(storeRepository: StoreRepository(ctx.db), listenUpdates: false);
    await StoreService.I.put(StoreKey.serverEndpoint, 'http://localhost/api');
    parent = await Directory.systemTemp.createTemp('memory_cover_test');
    requests = [];
    answer = () async => Response.bytes([1, 2, 3], 200);
    final client = MockClient((request) {
      requests.add(request.url);
      return answer();
    });
    sut = MemoryCoverRepository(() => client, () async => parent);
  });

  tearDown(() async {
    await parent.delete(recursive: true);
    await ctx.dispose();
  });

  test('downloads a cover once', () async {
    final path = await sut.fetch('asset-1');

    expect(await sut.fetch('asset-1'), path);
    expect(File(path!).readAsBytesSync(), [1, 2, 3]);
    expect(requests.single.path, '/api/assets/asset-1/thumbnail');
  });

  test('has no cover, and tries again next time, when the server is away', () async {
    answer = () => throw const SocketException('offline');
    expect(await sut.fetch('asset-1'), isNull);

    answer = () async => Response('', 404);
    expect(await sut.fetch('asset-1'), isNull);

    answer = () async => Response.bytes([1], 200);
    expect(await sut.fetch('asset-1'), isNotNull);
  });

  test('deletes the covers no longer needed', () async {
    final kept = await sut.fetch('kept');
    final dropped = await sut.fetch('dropped');

    await sut.keepOnly({'kept'});

    expect(File(kept!).existsSync(), isTrue);
    expect(File(dropped!).existsSync(), isFalse);
  });
}
