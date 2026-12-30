import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/data/server/api_repository.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/providers/api.provider.dart';
import 'package:openapi/api.dart';

final personApiRepositoryProvider = Provider((ref) => PersonApiRepository(ref.watch(apiServiceProvider).peopleApi));

class PersonApiRepository extends ApiRepository {
  final PeopleApi _api;

  const PersonApiRepository(this._api);

  Future<Person> get(String id) async => _toPerson(await checkNull(_api.getPerson(id)));

  Future<Person> update(
    String id, {
    String? name,
    DateTime? birthday,
    String? featureFaceAssetId,
    bool? isHidden,
  }) async {
    final birthdayUtc = birthday == null ? null : DateTime.utc(birthday.year, birthday.month, birthday.day);
    final dto = PersonUpdateDto(
      name: name == null ? const Optional.absent() : Optional.present(name),
      birthDate: birthdayUtc == null ? const Optional.absent() : Optional.present(birthdayUtc),
      featureFaceAssetId: featureFaceAssetId == null ? const Optional.absent() : Optional.present(featureFaceAssetId),
      isHidden: isHidden == null ? const Optional.absent() : Optional.present(isHidden),
    );
    final response = await checkNull(_api.updatePerson(id, dto));
    return _toPerson(response);
  }

  /// Hides or shows each person in [hidden], returning the ids of those the server changed
  Future<List<String>> updateHidden(Map<String, bool> hidden) async {
    final dto = PeopleUpdateDto(
      people: [
        for (final MapEntry(key: id, value: isHidden) in hidden.entries)
          PeopleUpdateItem(id: id, isHidden: Optional.present(isHidden)),
      ],
    );
    final response = await checkNull(_api.updatePeople(dto));
    return [
      for (final result in response)
        if (result.success) result.id,
    ];
  }

  /// Merges [ids] into the first of them, returning the ids that were merged into it
  Future<List<String>> merge(List<String> ids) async {
    final response = await checkNull(_api.mergePeople(MergePersonDto(ids: ids)));
    return [
      for (final result in response)
        if (result.success && result.id != ids.first) result.id,
    ];
  }

  static Person _toPerson(PersonResponseDto dto) => .new(
    birthDate: dto.birthDate,
    id: dto.id,
    name: dto.name ?? '',
    updatedAt: dto.updatedAt.orElse(null),
    isHidden: dto.isHidden,
  );
}
