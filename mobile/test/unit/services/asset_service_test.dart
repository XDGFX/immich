import 'package:drift/drift.dart' as drift;
import 'package:drift/native.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/models/stack.model.dart';
import 'package:immich_mobile/domain/models/store.model.dart';
import 'package:immich_mobile/domain/services/asset.service.dart';
import 'package:immich_mobile/domain/services/store.service.dart';
import 'package:immich_mobile/domain/utils/shot_stack.dart';
import 'package:immich_mobile/entities/store.entity.dart';
import 'package:immich_mobile/infrastructure/repositories/store.repository.dart';
import 'package:immich_mobile/platform/media_file_api.g.dart';
import 'package:mocktail/mocktail.dart';

import '../../infrastructure/repository.mock.dart';
import '../../repository.mocks.dart';
import '../factories/local_asset_factory.dart';
import '../factories/remote_asset_factory.dart';
import '../mocks.dart';

void main() {
  late AssetService sut;
  late RepositoryMocks mocks;
  late MockAssetApiRepository apiRepository;
  late MockRemoteAssetRepository remoteRepository;
  late MockRemoteExifRepository exifRepository;
  late Drift db;

  setUpAll(() async {
    TestWidgetsFlutterBinding.ensureInitialized();
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    db = Drift(drift.DatabaseConnection(NativeDatabase.memory(), closeStreamsSynchronously: true));
    await StoreService.init(storeRepository: StoreRepository(db));
  });

  tearDownAll(() async {
    debugDefaultTargetPlatformOverride = null;
    await Store.clear();
    await db.close();
  });

  setUp(() {
    mocks = RepositoryMocks();
    apiRepository = mocks.assetApi.api;
    remoteRepository = mocks.remoteAsset.repo;
    exifRepository = mocks.remoteExif.repo;

    sut = AssetService(
      remoteRepository: remoteRepository,
      exifRepository: exifRepository,
      localRepository: mocks.localAsset.repo,
      apiRepository: apiRepository,
      mediaRepository: mocks.assetMedia.api,
      trashedLocalRepository: mocks.trashedAsset,
      mediaFileApi: mocks.mediaFile,
    );
  });

  tearDown(() async {
    await Store.delete(StoreKey.manageLocalMediaAndroid);
  });

  group('AssetService.rotate', () {
    final asset = RemoteAssetFactory.create().copyWith(name: 'photo.jpg', checksum: 'before');
    final copy = LocalAssetFactory.create(id: '7');
    final patches = [
      PlatformFilePatch(position: 3, length: 1, bytes: Uint8List.fromList([6])),
    ];
    final patched = PatchedMedia(updatedAt: 1, width: 2, height: 3);

    setUp(() {
      when(() => mocks.localAsset.repo.getByChecksum('before')).thenAnswer((_) async => [copy]);
      when(
        () => mocks.localAsset.repo.applyQuarterTurn(
          remoteId: any(named: 'remoteId'),
          checksum: any(named: 'checksum'),
          copies: any(named: 'copies'),
        ),
      ).thenAnswer((_) async {});
      when(() => mocks.mediaFile.requestWrite(any())).thenAnswer((_) async => true);
      when(() => mocks.mediaFile.patch(any(), any(), any())).thenAnswer((_) async => patched);
      when(() => apiRepository.rotate(any(), any())).thenAnswer((_) async => (checksum: 'after', patches: patches));
    });

    test("gives the phone's copy the change the server made, once Android allows it", () async {
      expect(await sut.rotate(asset, clockwise: false), RotateResult.file);

      verifyInOrder([
        () => mocks.mediaFile.requestWrite(['7']),
        () => apiRepository.rotate(asset.id, 270),
        () => mocks.mediaFile.patch('7', patches, 'after'),
        () => mocks.localAsset.repo.applyQuarterTurn(remoteId: asset.id, checksum: 'after', copies: {'7': patched}),
      ]);
    });

    test("turns nothing when Android may not change the phone's copy", () async {
      when(() => mocks.mediaFile.requestWrite(any())).thenAnswer((_) async => false);

      expect(await sut.rotate(asset, clockwise: true), RotateResult.refused);

      verifyNever(() => apiRepository.rotate(any(), any()));
    });

    test("says so when the phone's copy could not be changed, and leaves its checksum", () async {
      when(() => mocks.mediaFile.patch(any(), any(), any())).thenThrow(Exception('read only'));

      expect(await sut.rotate(asset, clockwise: true), RotateResult.phoneCopyUnchanged);

      verifyNever(
        () => mocks.localAsset.repo.applyQuarterTurn(
          remoteId: any(named: 'remoteId'),
          checksum: any(named: 'checksum'),
          copies: any(named: 'copies'),
        ),
      );
    });

    test('leaves the phone alone when the server keeps the turn as an edit', () async {
      when(
        () => apiRepository.rotate(any(), any()),
      ).thenAnswer((_) async => (checksum: 'before', patches: const <PlatformFilePatch>[]));

      expect(await sut.rotate(asset, clockwise: true), RotateResult.edit);

      verifyNever(() => mocks.mediaFile.patch(any(), any(), any()));
    });

    for (final (reason, unasked) in [
      ('a format whose file is never turned', asset.copyWith(name: 'screenshot.PNG')),
      ('an edited photo', asset.copyWith(isEdited: true)),
      ('a photo that is not on the phone', asset.copyWith(checksum: 'elsewhere')),
    ]) {
      test('does not ask Android about $reason', () async {
        when(() => mocks.localAsset.repo.getByChecksum('elsewhere')).thenAnswer((_) async => []);

        await sut.rotate(unasked, clockwise: true);

        verifyNever(() => mocks.mediaFile.requestWrite(any()));
        verify(() => apiRepository.rotate(unasked.id, 90)).called(1);
      });
    }
  });

  group('AssetService.updateDateTime', () {
    const ids = ['asset_id_1'];

    test('sends the picked value to the api with its offset intact', () async {
      const picked = '2026-06-10T19:15:00.000+06:00';
      await sut.update(ids, dateTime: const .some(picked));

      verify(() => apiRepository.update(ids, dateTimeOriginal: const .some(picked))).called(1);
      verify(() => remoteRepository.updateAssets(ids, createdAt: .some(DateTime.parse(picked)))).called(1);
      verify(
        () => exifRepository.updateExif(
          ids,
          dateTimeOriginal: .some(DateTime.parse(picked)),
          timeZone: const .some('UTC+06:00'),
        ),
      ).called(1);
    });

    test('handles negative offsets', () async {
      const picked = '2026-01-05T08:00:00.000-05:30';
      await sut.update(ids, dateTime: const .some(picked));

      verify(() => remoteRepository.updateAssets(ids, createdAt: .some(DateTime.parse(picked)))).called(1);
      verify(
        () => exifRepository.updateExif(
          ids,
          dateTimeOriginal: .some(DateTime.parse(picked)),
          timeZone: const .some('UTC-05:30'),
        ),
      ).called(1);
    });

    test('writes no timezone when the value has no offset', () async {
      const picked = '2026-06-10T13:15:00.000Z';
      await sut.update(ids, dateTime: const .some(picked));

      verify(() => remoteRepository.updateAssets(ids, createdAt: .some(DateTime.parse(picked)))).called(1);
      verify(
        () => exifRepository.updateExif(ids, dateTimeOriginal: .some(DateTime.parse(picked)), timeZone: const .none()),
      ).called(1);
    });

    test('is a no-op when there are no asset ids', () async {
      await sut.update(const [], dateTime: const .some('2026-06-10T19:15:00.000+06:00'));

      verifyZeroInteractions(apiRepository);
      verifyZeroInteractions(remoteRepository);
    });
  });

  group('AssetService.deleteLocal', () {
    const ids = ['l1', 'l2'];

    test('permanently deletes local copies without trashing, even when Android trash handling is on', () async {
      await Store.put(StoreKey.manageLocalMediaAndroid, true);

      final result = await sut.deleteLocal(ids, trash: false);

      expect(result, ids.length);
      verify(() => mocks.assetMedia.api.deleteAll(ids, trash: false)).called(1);
      verify(() => mocks.localAsset.repo.deleteAssets(ids)).called(1);
      verifyNever(() => mocks.trashedAsset.applyTrashedAssets(any()));
    });
  });

  group('AssetService.stackEditedUpload', () {
    const stack = StackResponse(id: 'stack', primaryAssetId: 'remote', assetIds: ['remote', 'previous']);

    setUp(() {
      when(() => mocks.localAsset.repo.updatePreviousChecksum(any(), any())).thenAnswer((_) async {});
    });

    test('stacks over the previous version, then records the uploaded checksum', () async {
      when(() => mocks.localAsset.repo.getPreviousRemoteId('local')).thenAnswer((_) async => 'previous');
      when(() => apiRepository.stack(any())).thenAnswer((_) async => stack);

      await sut.stackEditedUpload('local', 'remote', 'sha');

      verifyInOrder([
        () => apiRepository.stack(['remote', 'previous']),
        () => mocks.localAsset.repo.updatePreviousChecksum('local', 'sha'),
      ]);
      verifyNever(() => apiRepository.getChecksum(any()));
    });

    test('records the uploaded checksum when there is nothing to stack on', () async {
      when(() => mocks.localAsset.repo.getPreviousRemoteId('local')).thenAnswer((_) async => null);

      await sut.stackEditedUpload('local', 'remote', 'sha');

      verifyNever(() => apiRepository.stack(any()));
      verify(() => mocks.localAsset.repo.updatePreviousChecksum('local', 'sha')).called(1);
    });

    test('does not stack an upload onto itself', () async {
      when(() => mocks.localAsset.repo.getPreviousRemoteId('local')).thenAnswer((_) async => 'remote');

      await sut.stackEditedUpload('local', 'remote', 'sha');

      verifyNever(() => apiRepository.stack(any()));
      verify(() => mocks.localAsset.repo.updatePreviousChecksum('local', 'sha')).called(1);
    });

    test('records the uploaded checksum even when the stack call fails', () async {
      when(() => mocks.localAsset.repo.getPreviousRemoteId('local')).thenAnswer((_) async => 'previous');
      when(() => apiRepository.stack(any())).thenThrow(Exception('offline'));

      await expectLater(sut.stackEditedUpload('local', 'remote', 'sha'), throwsException);

      verify(() => mocks.localAsset.repo.updatePreviousChecksum('local', 'sha')).called(1);
    });

    test('asks the server for the checksum when the upload did not know it', () async {
      when(() => mocks.localAsset.repo.getPreviousRemoteId('local')).thenAnswer((_) async => 'previous');
      when(() => apiRepository.getChecksum('remote')).thenAnswer((_) async => 'srv');
      when(() => apiRepository.stack(any())).thenAnswer((_) async => stack);

      await sut.stackEditedUpload('local', 'remote', null);

      verify(() => apiRepository.stack(['remote', 'previous'])).called(1);
      verify(() => mocks.localAsset.repo.updatePreviousChecksum('local', 'srv')).called(1);
    });
  });

  group('AssetService.stackShotUpload', () {
    const jpgName = 'PXL_20261220_101010123.RAW-01.MP.COVER.jpg';
    const rawName = 'PXL_20261220_101010123.RAW-02.ORIGINAL.dng';
    const shot = 'PXL_20261220_101010123';
    const stack = StackResponse(id: 'stack', primaryAssetId: 'jpg', assetIds: ['jpg', 'raw']);

    final jpgTakenAt = DateTime.utc(2026, 12, 20, 10, 10, 10, 123);
    final rawTakenAt = DateTime.utc(2026, 12, 20, 10, 10, 10, 180);

    ShotMember member(
      String id,
      String name, {
      DateTime? takenAt,
      String? stackId,
      String? primaryId,
      bool isTrashed = false,
      bool isFavorite = false,
    }) => (
      id: id,
      name: name,
      ownerId: 'me',
      checksum: 'sum-$id',
      takenAt: takenAt ?? jpgTakenAt,
      isFavorite: isFavorite,
      isTrashed: isTrashed,
      stackId: stackId,
      stackPrimaryId: primaryId,
    );

    void savedByLightroom(Map<String, DateTime> savedTimesById) {
      when(
        () => mocks.localAsset.repo.getLightroomSavedTimes(any()),
      ).thenAnswer((_) async => {for (final entry in savedTimesById.entries) 'sum-${entry.key}': entry.value});
    }

    void onPhone(List<RemoteAsset> assets) {
      when(() => remoteRepository.getOwnedByNamePrefix('$shot.RAW-')).thenAnswer((_) async => assets);
    }

    void takenAtOnPhone(DateTime takenAt, List<RemoteAsset> assets) {
      when(() => remoteRepository.getOwnedTakenAt(takenAt)).thenAnswer((_) async => assets);
    }

    void writtenByLightroom(String name) {
      when(
        () => mocks.localAsset.repo.getByName(name),
      ).thenAnswer((_) async => [LocalAssetFactory.create(name: name, software: 'Adobe Lightroom 9.4.3 (Android)')]);
    }

    void onServer(List<ShotMember> members) {
      for (final m in members) {
        when(() => apiRepository.getShotMember(m.id)).thenAnswer((_) async => m);
      }
    }

    setUp(() {
      when(() => apiRepository.stack(any())).thenAnswer((_) async => stack);
      when(() => mocks.localAsset.repo.getByName(any())).thenAnswer((_) async => []);
      when(() => mocks.localAsset.repo.getLightroomSavedTimes(any())).thenAnswer((_) async => {});
      when(() => remoteRepository.getOwnedTakenAt(any())).thenAnswer((_) async => []);
      when(() => apiRepository.searchTakenAt(any())).thenAnswer((_) async => []);
      when(() => apiRepository.searchByFileName(any())).thenAnswer((_) async => []);
    });

    test('stacks a JPG uploaded after its RAW with the JPG on top', () async {
      onPhone([RemoteAssetFactory.create(id: 'raw', name: rawName)]);
      onServer([member('jpg', jpgName), member('raw', rawName)]);

      await sut.stackShotUpload('jpg', jpgName);

      verify(() => apiRepository.stack(['jpg', 'raw'])).called(1);
    });

    test('stacks a RAW uploaded after its JPG with the JPG on top', () async {
      onPhone([RemoteAssetFactory.create(id: 'jpg', name: jpgName)]);
      onServer([member('jpg', jpgName), member('raw', rawName)]);

      await sut.stackShotUpload('raw', rawName);

      verify(() => apiRepository.stack(['jpg', 'raw'])).called(1);
    });

    test('joins the stack a partner is already in and keeps its top photo', () async {
      onPhone([RemoteAssetFactory.create(id: 'jpg', name: jpgName)]);
      onServer([member('raw', rawName), member('jpg', jpgName, stackId: 'edits', primaryId: 'edited')]);

      await sut.stackShotUpload('raw', rawName);

      final ids = verify(() => apiRepository.stack(captureAny())).captured.single as List<String>;
      expect(ids.first, 'edited');
      expect(ids, containsAll(['jpg', 'raw']));
    });

    test('leaves a shot alone when it is already one stack', () async {
      onPhone([RemoteAssetFactory.create(id: 'jpg', name: jpgName)]);
      onServer([
        member('raw', rawName, stackId: 'shot', primaryId: 'jpg'),
        member('jpg', jpgName, stackId: 'shot', primaryId: 'jpg'),
      ]);

      await sut.stackShotUpload('raw', rawName);

      verifyNever(() => apiRepository.stack(any()));
    });

    test('asks the server for my partner files when none have synced to the phone', () async {
      onPhone([]);
      when(() => apiRepository.searchByFileName('$shot.RAW-')).thenAnswer(
        (_) async => [
          (id: 'raw', name: rawName, ownerId: 'me', isHidden: false),
          (id: 'jpg', name: jpgName, ownerId: 'me', isHidden: false),
          (id: 'theirs', name: rawName, ownerId: 'partner', isHidden: false),
          (id: 'motion-clip', name: '$shot.RAW-01.MP.mp4', ownerId: 'me', isHidden: true),
        ],
      );
      onServer([member('jpg', jpgName), member('raw', rawName)]);

      await sut.stackShotUpload('jpg', jpgName);

      verify(() => apiRepository.stack(['jpg', 'raw'])).called(1);
    });

    test('leaves the shot for the nightly stacking when the setting is off', () async {
      onPhone([RemoteAssetFactory.create(id: 'raw', name: rawName)]);
      onServer([member('jpg', jpgName), member('raw', rawName)]);

      await sut.stackShotUpload('jpg', jpgName, settings: .off([PersonalSetting.stackRawWithJpg]));

      verifyNever(() => apiRepository.stack(any()));
    });

    test('keeps the top photo of the stack the uploaded file is already in', () async {
      onPhone([RemoteAssetFactory.create(id: 'raw', name: rawName)]);
      onServer([member('jpg', jpgName, stackId: 'edits', primaryId: 'jpg'), member('raw', rawName)]);

      await sut.stackShotUpload('jpg', jpgName);

      final ids = verify(() => apiRepository.stack(captureAny())).captured.single as List<String>;
      expect(ids.first, 'jpg');
      expect(ids, containsAll(['jpg', 'raw']));
    });

    test('stacks the files it can still find when a partner is gone or trashed on the server', () async {
      const secondRaw = '$shot.RAW-03.ORIGINAL.dng';
      onPhone([
        RemoteAssetFactory.create(id: 'raw', name: rawName),
        RemoteAssetFactory.create(id: 'gone', name: secondRaw),
        RemoteAssetFactory.create(id: 'trashed', name: secondRaw),
      ]);
      onServer([member('jpg', jpgName), member('raw', rawName), member('trashed', secondRaw, isTrashed: true)]);
      when(() => apiRepository.getShotMember('gone')).thenThrow(Exception('not found'));

      await sut.stackShotUpload('jpg', jpgName);

      verify(() => apiRepository.stack(['jpg', 'raw'])).called(1);
    });

    test("leaves the files Lightroom wrote out of the camera's pair", () async {
      const exportName = '$shot.RAW-02.ORIGINAL.jpg';
      final settings = PersonalSettings.off([PersonalSetting.stackLightroomExports]);
      onPhone([
        RemoteAssetFactory.create(id: 'raw', name: rawName),
        RemoteAssetFactory.create(id: 'export', name: exportName),
      ]);
      onServer([member('jpg', jpgName), member('raw', rawName), member('export', exportName)]);
      savedByLightroom({'export': DateTime(2026, 12, 15, 16, 21)});

      await sut.stackShotUpload('export', exportName, settings: settings);
      verifyNever(() => apiRepository.stack(any()));

      await sut.stackShotUpload('jpg', jpgName, settings: settings);
      verify(() => apiRepository.stack(['jpg', 'raw'])).called(1);
    });

    test('pairs a file named as Lightroom names its exports when Lightroom did not write it', () async {
      const lookalikeName = '$shot.RAW-02.ORIGINAL.jpg';
      onPhone([
        RemoteAssetFactory.create(id: 'raw', name: rawName),
        RemoteAssetFactory.create(id: 'lookalike', name: lookalikeName),
      ]);
      onServer([member('jpg', jpgName), member('raw', rawName), member('lookalike', lookalikeName)]);

      await sut.stackShotUpload('jpg', jpgName);

      verify(() => apiRepository.stack(['jpg', 'raw', 'lookalike'])).called(1);
    });

    group('stackMissedShots', () {
      void unstacked(List<RemoteAsset> uploads) {
        when(() => remoteRepository.getUnstackedUploads(any())).thenAnswer((_) async => uploads);
      }

      setUpAll(() => registerFallbackValue(DateTime(2026)));

      test('stacks a pair the upload missed, once for both files', () async {
        final pair = [
          RemoteAssetFactory.create(id: 'jpg', name: jpgName),
          RemoteAssetFactory.create(id: 'raw', name: rawName),
        ];
        unstacked(pair);
        onPhone(pair);
        onServer([member('jpg', jpgName), member('raw', rawName)]);

        await sut.stackMissedShots();

        verify(() => apiRepository.stack(['jpg', 'raw'])).called(1);
      });

      test('puts an export the upload missed on top of its shot', () async {
        const exportName = 'edit.jpg';
        final export = RemoteAssetFactory.create(id: 'export', name: exportName).copyWith(createdAt: rawTakenAt);
        unstacked([export]);
        writtenByLightroom(exportName);
        takenAtOnPhone(rawTakenAt, [export, RemoteAssetFactory.create(id: 'raw', name: rawName)]);
        onPhone([RemoteAssetFactory.create(id: 'raw', name: rawName)]);
        onServer([member('export', exportName, takenAt: rawTakenAt), member('raw', rawName, takenAt: rawTakenAt)]);
        when(
          () => mocks.localAsset.repo.getLightroomSavedTimes(any()),
        ).thenAnswer((_) async => {'sum-export': DateTime(2026, 12, 21), export.checksum!: DateTime(2026, 12, 21)});

        await sut.stackMissedShots();

        verify(() => apiRepository.stack(['export', 'raw'])).called(1);
      });

      test('goes on to the next shot when the server refuses one', () async {
        const otherShot = 'PXL_20261221_101010123';
        final refused = [
          RemoteAssetFactory.create(id: 'jpg', name: jpgName),
          RemoteAssetFactory.create(id: 'raw', name: rawName),
        ];
        final next = [
          RemoteAssetFactory.create(id: 'jpg2', name: '$otherShot.RAW-01.jpg'),
          RemoteAssetFactory.create(id: 'raw2', name: '$otherShot.RAW-02.ORIGINAL.dng'),
        ];
        unstacked([...refused, ...next]);
        onPhone(refused);
        when(() => remoteRepository.getOwnedByNamePrefix('$otherShot.RAW-')).thenAnswer((_) async => next);
        onServer([
          member('jpg', jpgName),
          member('raw', rawName),
          member('jpg2', '$otherShot.RAW-01.jpg'),
          member('raw2', '$otherShot.RAW-02.ORIGINAL.dng'),
        ]);
        when(() => apiRepository.stack(['jpg', 'raw'])).thenThrow(Exception('refused'));

        await sut.stackMissedShots();

        verify(() => apiRepository.stack(['jpg2', 'raw2'])).called(1);
      });

      test('leaves a shot whose files are in two stacks, and a photo with no partner', () async {
        final loose = RemoteAssetFactory.create(id: 'jpg', name: jpgName);
        final alone = RemoteAssetFactory.create(id: 'alone', name: 'PXL_20261221_101010123.RAW-01.jpg');
        unstacked([loose, alone]);
        onPhone([
          loose,
          RemoteAssetFactory.create(id: 'a', name: rawName).copyWith(stackId: 'one'),
          RemoteAssetFactory.create(id: 'b', name: rawName).copyWith(stackId: 'two'),
        ]);
        when(
          () => remoteRepository.getOwnedByNamePrefix('PXL_20261221_101010123.RAW-'),
        ).thenAnswer((_) async => [alone]);

        await sut.stackMissedShots();

        verifyNever(() => apiRepository.getShotMember(any()));
        verifyNever(() => apiRepository.stack(any()));
      });
    });

    group('with Lightroom exports', () {
      const exportName = '$shot.RAW-02.ORIGINAL.jpg';
      const otherNameExport = 'PXL_20261220_101010223.RAW-01.jpg';
      final older = DateTime(2026, 12, 15, 16, 21);
      final newer = DateTime(2026, 12, 15, 16, 40);

      setUp(() {
        when(() => apiRepository.update(any(), isFavorite: any(named: 'isFavorite'))).thenAnswer((_) async {});
      });

      test('puts an export on top of the shot whose RAW has its capture time', () async {
        writtenByLightroom(exportName);
        takenAtOnPhone(rawTakenAt, [
          RemoteAssetFactory.create(id: 'raw', name: rawName),
          RemoteAssetFactory.create(id: 'export', name: exportName),
        ]);
        onPhone([
          RemoteAssetFactory.create(id: 'jpg', name: jpgName),
          RemoteAssetFactory.create(id: 'raw', name: rawName),
        ]);
        onServer([
          member('export', exportName, takenAt: rawTakenAt),
          member('jpg', jpgName, stackId: 'shot', primaryId: 'jpg'),
          member('raw', rawName, takenAt: rawTakenAt, stackId: 'shot', primaryId: 'jpg'),
        ]);
        savedByLightroom({'export': older});

        await sut.stackShotUpload('export', exportName);

        final ids = verify(() => apiRepository.stack(captureAny())).captured.single as List<String>;
        expect(ids.first, 'export');
        expect(ids, containsAll(['jpg', 'raw']));
        verifyNever(() => apiRepository.update(any(), isFavorite: any(named: 'isFavorite')));
      });

      test('finds the shot of an export Lightroom named after another time', () async {
        writtenByLightroom(otherNameExport);
        takenAtOnPhone(rawTakenAt, [RemoteAssetFactory.create(id: 'raw', name: rawName)]);
        onPhone([
          RemoteAssetFactory.create(id: 'jpg', name: jpgName),
          RemoteAssetFactory.create(id: 'raw', name: rawName),
        ]);
        onServer([
          member('export', otherNameExport, takenAt: rawTakenAt),
          member('jpg', jpgName),
          member('raw', rawName, takenAt: rawTakenAt),
        ]);
        savedByLightroom({'export': older});

        await sut.stackShotUpload('export', otherNameExport);

        verify(() => apiRepository.stack(['export', 'raw', 'jpg'])).called(1);
      });

      test('puts the newest export on top and takes the heart off the one it covers', () async {
        writtenByLightroom(otherNameExport);
        takenAtOnPhone(rawTakenAt, [
          RemoteAssetFactory.create(id: 'old', name: exportName),
          RemoteAssetFactory.create(id: 'raw', name: rawName),
        ]);
        onPhone([RemoteAssetFactory.create(id: 'raw', name: rawName)]);
        onServer([
          member('new', otherNameExport, takenAt: rawTakenAt, isFavorite: true),
          member('old', exportName, takenAt: rawTakenAt, stackId: 'shot', primaryId: 'old', isFavorite: true),
          member('raw', rawName, takenAt: rawTakenAt, stackId: 'shot', primaryId: 'old'),
        ]);
        savedByLightroom({'old': older, 'new': newer});

        await sut.stackShotUpload('new', otherNameExport);

        final ids = verify(() => apiRepository.stack(captureAny())).captured.single as List<String>;
        expect(ids.first, 'new');
        expect(ids, containsAll(['old', 'raw']));
        verify(() => apiRepository.update(['old'], isFavorite: const .some(false))).called(1);
      });

      test('keeps the export on top when the RAW is backed up after it', () async {
        onPhone([RemoteAssetFactory.create(id: 'raw', name: rawName)]);
        takenAtOnPhone(rawTakenAt, [
          RemoteAssetFactory.create(id: 'raw', name: rawName),
          RemoteAssetFactory.create(id: 'export', name: otherNameExport),
        ]);
        onServer([member('raw', rawName, takenAt: rawTakenAt), member('export', otherNameExport, takenAt: rawTakenAt)]);
        savedByLightroom({'export': older});

        await sut.stackShotUpload('raw', rawName);

        verify(() => apiRepository.stack(['export', 'raw'])).called(1);
      });

      test('asks the server for exports when none have synced to the phone', () async {
        onPhone([RemoteAssetFactory.create(id: 'raw', name: rawName)]);
        when(() => apiRepository.searchTakenAt(rawTakenAt)).thenAnswer(
          (_) async => [
            (id: 'raw', name: rawName, ownerId: 'me', isHidden: false),
            (id: 'export', name: otherNameExport, ownerId: 'me', isHidden: false),
            (id: 'theirs', name: otherNameExport, ownerId: 'partner', isHidden: false),
          ],
        );
        onServer([member('raw', rawName, takenAt: rawTakenAt), member('export', otherNameExport, takenAt: rawTakenAt)]);
        savedByLightroom({'export': older});

        await sut.stackShotUpload('raw', rawName);

        verify(() => apiRepository.stack(['export', 'raw'])).called(1);
      });

      test('leaves a shot alone when its exports are already in its stack', () async {
        onPhone([RemoteAssetFactory.create(id: 'raw', name: rawName)]);
        takenAtOnPhone(rawTakenAt, [
          RemoteAssetFactory.create(id: 'raw', name: rawName),
          RemoteAssetFactory.create(id: 'export', name: exportName),
        ]);
        onServer([
          member('raw', rawName, takenAt: rawTakenAt, stackId: 'shot', primaryId: 'raw'),
          member('export', exportName, takenAt: rawTakenAt, stackId: 'shot', primaryId: 'raw'),
        ]);
        savedByLightroom({'export': older});

        await sut.stackShotUpload('raw', rawName);

        verifyNever(() => apiRepository.stack(any()));
      });

      test('puts an export on top of a camera shot without Pixel names', () async {
        const cameraRaw = 'P1000123.RW2';
        const cameraJpg = 'P1000123.JPG';
        const cameraExport = 'P1000123.jpg';
        final takenAt = DateTime.utc(2026, 11, 2, 4, 5, 6);
        writtenByLightroom(cameraExport);
        takenAtOnPhone(takenAt, [
          RemoteAssetFactory.create(id: 'export', name: cameraExport),
          RemoteAssetFactory.create(id: 'gh5jpg', name: cameraJpg),
          RemoteAssetFactory.create(id: 'gh5raw', name: cameraRaw),
        ]);
        onServer([
          member('export', cameraExport, takenAt: takenAt),
          member('gh5jpg', cameraJpg, takenAt: takenAt, stackId: 'shot', primaryId: 'gh5jpg'),
          member('gh5raw', cameraRaw, takenAt: takenAt, stackId: 'shot', primaryId: 'gh5jpg'),
        ]);
        savedByLightroom({'export': older});

        await sut.stackShotUpload('export', cameraExport);

        final ids = verify(() => apiRepository.stack(captureAny())).captured.single as List<String>;
        expect(ids.first, 'export');
        expect(ids, containsAll(['gh5jpg', 'gh5raw']));
      });

      test('leaves exports apart when the setting is off', () async {
        writtenByLightroom(exportName);
        takenAtOnPhone(rawTakenAt, [RemoteAssetFactory.create(id: 'raw', name: rawName)]);
        onPhone([RemoteAssetFactory.create(id: 'raw', name: rawName)]);
        onServer([member('export', exportName, takenAt: rawTakenAt), member('raw', rawName, takenAt: rawTakenAt)]);
        savedByLightroom({'export': older});

        await sut.stackShotUpload('export', exportName, settings: .off([PersonalSetting.stackLightroomExports]));

        verifyNever(() => apiRepository.stack(any()));
      });
    });
  });
}
