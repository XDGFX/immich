import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/person.model.dart';

final currentPersonProvider = Provider<Person?>((ref) => null, dependencies: const []);
