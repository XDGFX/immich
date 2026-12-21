import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/server/person.dart';
import 'package:mocktail/mocktail.dart';
import 'package:openapi/api.dart';

class _MockPeopleApi extends Mock implements PeopleApi {}

void main() {
  late _MockPeopleApi api;
  late PersonApiRepository sut;

  setUpAll(() => registerFallbackValue(MergePersonDto(ids: const [])));

  setUp(() {
    api = _MockPeopleApi();
    sut = PersonApiRepository(api);
  });

  test('merge returns only the people the server merged into the first', () async {
    when(() => api.mergePeople(any())).thenAnswer(
      (_) async => [
        BulkIdResponseDto(id: 'kept', success: true),
        BulkIdResponseDto(id: 'merged', success: true),
        BulkIdResponseDto(id: 'refused', success: false),
      ],
    );

    final merged = await sut.merge(['kept', 'merged', 'refused']);

    expect(merged, ['merged']);
    final sent = verify(() => api.mergePeople(captureAny())).captured.single as MergePersonDto;
    expect(sent.ids, ['kept', 'merged', 'refused']);
  });
}
