import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/store.dart';
import 'package:immich_mobile/data/store/person.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/pages/people_collection.page.dart';
import 'package:immich_mobile/presentation/widgets/people/people_visibility_picker.widget.dart';
import 'package:mocktail/mocktail.dart';

import '../../../unit/presentation/presentation_context.dart';

class _MockPeople extends Mock implements PersonMutations {}

void main() {
  const alex = Person(id: 'alex', name: 'Alex');
  const unnamed = Person(id: 'unnamed', name: '');
  const hidden = Person(id: 'hidden', name: 'Robin', isHidden: true);
  late PresentationContext context;
  late _MockPeople people;

  setUp(() async {
    context = await PresentationContext.create();
    people = _MockPeople();
  });

  tearDown(() async => context.dispose());

  Future<void> open(WidgetTester tester) async {
    await tester.pumpTestWidget(
      context,
      const PeopleCollectionPage(),
      overrides: [
        Store.people.overrideWithValue(people),
        Store.people.all().overrideWith((_) => Stream.value(const [alex, unnamed])),
        Store.people.allWithHidden().overrideWith((_) => Stream.value(const [alex, hidden, unnamed])),
      ],
    );
    await tester.tap(find.byIcon(Icons.visibility_outlined));
    await tester.pumpAndSettle();
  }

  Translations t(WidgetTester tester) => tester.element(find.byType(PeopleVisibilityPicker)).t;

  Future<void> tapText(WidgetTester tester, String text) async {
    await tester.ensureVisible(find.text(text));
    await tester.tap(find.text(text));
    await tester.pumpAndSettle();
  }

  void serverChanges(int count) => when(() => people.updateHiddenAll(any())).thenAnswer((_) async => count);

  Map<String, bool> saved() => verify(() => people.updateHiddenAll(captureAny())).captured.single as Map<String, bool>;

  testWidgets('saves only the people whose visibility changed, then closes', (tester) async {
    serverChanges(2);
    await open(tester);

    await tester.tap(find.byKey(const ValueKey('hidden')));
    await tester.tap(find.byKey(const ValueKey('alex')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('alex')));
    await tapText(tester, t(tester).hide_unnamed_people);
    await tapText(tester, t(tester).done);

    expect(saved(), {'hidden': false, 'unnamed': true});
    expect(find.byType(PeopleVisibilityPicker), findsNothing);
  });

  testWidgets('hides all, leaving out those already hidden', (tester) async {
    serverChanges(2);
    await open(tester);

    await tapText(tester, t(tester).hide_all_people);
    await tapText(tester, t(tester).done);

    expect(saved(), {'alex': true, 'unnamed': true});
  });

  testWidgets('stays open when the server refuses some', (tester) async {
    serverChanges(1);
    await open(tester);

    await tapText(tester, t(tester).hide_all_people);
    await tapText(tester, t(tester).done);

    expect(find.byType(PeopleVisibilityPicker), findsOneWidget);
  });

  testWidgets('closing without Done saves nothing', (tester) async {
    await open(tester);

    await tapText(tester, t(tester).hide_all_people);
    await tester.tap(find.byIcon(Icons.close));
    await tester.pumpAndSettle();

    expect(find.byType(PeopleVisibilityPicker), findsNothing);
    verifyNever(() => people.updateHiddenAll(any()));
  });
}
