import 'package:drift/native.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/db/main/database.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/domain/services/asset.service.dart';
import 'package:immich_mobile/domain/services/export_time.service.dart';
import 'package:immich_mobile/infrastructure/repositories/export_shot.repository.dart';
import 'package:immich_mobile/infrastructure/repositories/personal_settings.repository.dart';
import 'package:immich_mobile/utils/option.dart';
import 'package:mocktail/mocktail.dart';

class _MockAssetService extends Mock implements AssetService {}

class _MockExportShotRepository extends Mock implements ExportShotRepository {}

void main() {
  late _MockAssetService assetService;
  late _MockExportShotRepository shotRepository;
  late ExportTimeService sut;

  setUpAll(() => registerFallbackValue(const Option<String>.none()));

  setUp(() {
    assetService = _MockAssetService();
    shotRepository = _MockExportShotRepository();
    sut = ExportTimeService(shotRepository: shotRepository, assetService: assetService);
    when(() => shotRepository.placeOnShotDay()).thenAnswer((_) async {});
    when(() => shotRepository.misplacedOnServer()).thenAnswer(
      (_) async => [
        (
          remoteId: 'export',
          takenAt: DateTime.utc(2026, 12, 14, 23, 12, 38, 998),
          shotOffset: const Duration(hours: 8),
        ),
      ],
    );
  });

  test("sends the export's own instant on its shot's clock", () async {
    when(() => assetService.update(['export'], dateTime: any(named: 'dateTime'))).thenAnswer((_) async {});

    await sut.correctOnServer();

    verify(
      () => assetService.update(['export'], dateTime: const Option.some('2026-12-15T07:12:38.998+08:00')),
    ).called(1);
  });

  test('leaves a correction the server did not take for the next run', () async {
    when(() => assetService.update(any(), dateTime: any(named: 'dateTime'))).thenThrow(Exception('offline'));

    await expectLater(sut.correctOnServer(), completes);
  });

  test('changes nothing with the setting off', () async {
    final db = Drift(NativeDatabase.memory());
    addTearDown(() async {
      PersonalSettingsRepository.reset();
      await db.close();
    });
    final settings = await PersonalSettingsRepository.ensureInitialized(db);
    await settings.write(PersonalSetting.exportsAtShotTime, false);

    await sut.placeOnPhone();
    await sut.correctOnServer();

    verifyZeroInteractions(shotRepository);
    verifyZeroInteractions(assetService);
  });
}
