import 'dart:convert';

import 'package:collection/collection.dart';
import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';

part 'memory.model.freezed.dart';

// TODO(agg23): Remove enum suffix
enum MemoryTypeEnum {
  // do not change this order!
  onThisDay,
  birthday,
  collection,
}

@Freezed(fromJson: false, toJson: false)
abstract class MemoryData with _$MemoryData {
  const MemoryData._();

  const factory MemoryData({
    /// Set for on this day and birthday memories
    int? year,
    String? personName,

    /// The rest is written by the server for collection memories
    String? kind,
    String? title,
    String? subtitle,
    double? rank,
    String? coverAssetId,
  }) = _MemoryData;

  Map<String, dynamic> toMap() {
    return <String, dynamic>{
      'year': ?year,
      'personName': ?personName,
      'kind': ?kind,
      'title': ?title,
      'subtitle': ?subtitle,
      'rank': ?rank,
      'coverAssetId': ?coverAssetId,
    };
  }

  factory MemoryData.fromMap(Map<String, dynamic> map) {
    return MemoryData(
      year: map['year'] as int?,
      personName: map['personName'] as String?,
      kind: map['kind'] as String?,
      title: map['title'] as String?,
      subtitle: map['subtitle'] as String?,
      rank: (map['rank'] as num?)?.toDouble(),
      coverAssetId: map['coverAssetId'] as String?,
    );
  }

  @visibleForTesting
  String toJson() => json.encode(toMap());

  factory MemoryData.fromJson(String source) => MemoryData.fromMap(json.decode(source) as Map<String, dynamic>);
}

/// A specialized collection of assets with some novel display mechanism
// TODO(agg23): DriftMemoryRepository currently mutates `assets`
@freezed
abstract class Memory with _$Memory {
  const Memory._();

  const factory Memory({
    required String id,
    required DateTime createdAt,
    required DateTime updatedAt,
    DateTime? deletedAt,
    required String ownerId,
    required MemoryTypeEnum type,
    required MemoryData data,
    required bool isSaved,
    required DateTime memoryAt,
    DateTime? seenAt,
    DateTime? showAt,
    DateTime? hideAt,
    required List<RemoteAsset> assets,
  }) = _Memory;

  /// Whether this is an ordinary "On this day" card, made by this fork's server or by stock Immich.
  bool get isOnThisDay => type == MemoryTypeEnum.onThisDay || data.kind == 'on_this_day';

  /// The asset to show on the memory's card. Requires [assets] to not be empty
  RemoteAsset get cover {
    if (type != MemoryTypeEnum.collection) {
      return assets.first;
    }
    return assets.firstWhereOrNull((asset) => asset.id == data.coverAssetId) ??
        assets.firstWhereOrNull((asset) => asset.isImage) ??
        assets.first;
  }

  /// Position in the memory lane, lowest first. The server ranks collections; its `MemoryLane` has the full order
  double get laneRank =>
      data.rank ??
      switch (type) {
        MemoryTypeEnum.birthday => 1,
        MemoryTypeEnum.onThisDay => 4,
        MemoryTypeEnum.collection => 5,
      };
}
