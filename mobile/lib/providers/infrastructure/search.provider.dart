import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/data/db/main/dao/search_library.dart';
import 'package:immich_mobile/domain/services/exact_filter.service.dart';
import 'package:immich_mobile/domain/services/search.service.dart';
import 'package:immich_mobile/domain/services/typed_search.service.dart';
import 'package:immich_mobile/domain/utils/regions.dart';
import 'package:immich_mobile/infrastructure/repositories/search_api.repository.dart';
import 'package:immich_mobile/providers/api.provider.dart';
import 'package:immich_mobile/providers/infrastructure/db.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';

final searchApiRepositoryProvider = Provider((ref) {
  final api = ref.watch(apiServiceProvider);
  return SearchApiRepository(api.searchApi, api.systemConfigApi);
});

final searchServiceProvider = Provider((ref) => SearchService(ref.watch(searchApiRepositoryProvider)));

final searchLibraryProvider = Provider((ref) {
  final users = ref.watch(timelineUsersProvider).valueOrNull ?? const [];
  final repository = SearchLibraryDao(ref.watch(driftProvider), users);
  ref.onDispose(() => unawaited(repository.dispose()));
  return repository;
});

final searchRegionsProvider = FutureProvider<List<Region>>((ref) async {
  final data = await rootBundle.load('assets/search_regions.bin');
  return compute(decodeRegions, data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes));
});

final exactFilterServiceProvider = Provider(
  (ref) => ExactFilterService(ref.watch(searchLibraryProvider), () => ref.read(searchRegionsProvider.future)),
);

final typedSearchServiceProvider = Provider(
  (ref) => TypedSearchService(
    ref.watch(searchServiceProvider),
    ref.watch(searchLibraryProvider),
    () => ref.read(searchRegionsProvider.future),
    ref.watch(exactFilterServiceProvider),
  ),
);
