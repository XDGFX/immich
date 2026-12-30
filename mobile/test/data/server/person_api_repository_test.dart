import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/server/person.dart';
import 'package:mocktail/mocktail.dart';
import 'package:openapi/api.dart';

class _MockPeopleApi extends Mock implements PeopleApi {}

void main() {
  late _MockPeopleApi api;
  late PersonApiRepository sut;

  setUpAll(() {
    registerFallbackValue(MergePersonDto(ids: const []));
    registerFallbackValue(PersonUpdateDto());
    registerFallbackValue(PeopleUpdateDto(people: const []));
  });

  setUp(() {
    api = _MockPeopleApi();
    sut = PersonApiRepository(api);
  });

  test('update sends only the hidden state when nothing else changes', () async {
    when(() => api.updatePerson(any(), any())).thenAnswer(
      (_) async => PersonResponseDto(birthDate: null, id: 'person', isHidden: true, name: '', thumbnailPath: ''),
    );

    await sut.update('person', isHidden: true);

    final sent = verify(() => api.updatePerson('person', captureAny())).captured.single as PersonUpdateDto;
    expect(sent.toJson(), {'isHidden': true});
  });

  test('updateHidden returns only the people the server changed', () async {
    when(() => api.updatePeople(any())).thenAnswer(
      (_) async => [BulkIdResponseDto(id: 'hide', success: true), BulkIdResponseDto(id: 'refused', success: false)],
    );

    expect(await sut.updateHidden({'hide': true, 'refused': false}), ['hide']);

    final sent = verify(() => api.updatePeople(captureAny())).captured.single as PeopleUpdateDto;
    expect(sent.people.map((person) => person.toJson()), [
      {'id': 'hide', 'isHidden': true},
      {'id': 'refused', 'isHidden': false},
    ]);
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
