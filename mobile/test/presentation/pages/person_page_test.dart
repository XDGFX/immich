import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/data/store.dart';
import 'package:immich_mobile/data/store/person.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/domain/models/timeline.model.dart';
import 'package:immich_mobile/domain/services/contact_birthday.service.dart';
import 'package:immich_mobile/domain/services/timeline.service.dart';
import 'package:immich_mobile/presentation/pages/person.page.dart';
import 'package:immich_mobile/providers/infrastructure/contact_birthday.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/providers/infrastructure/toast.provider.dart';
import 'package:immich_mobile/services/toast.service.dart';
import 'package:mocktail/mocktail.dart';

import '../../unit/presentation/presentation_context.dart';

class _MockPeople extends Mock implements PersonMutations {}

class _MockContactBirthdays extends Mock implements ContactBirthdayService {}

class _MockTimelineFactory extends Mock implements TimelineFactory {}

class _RecordingToasts extends ToastService {
  FutureOr<void> Function()? undo;

  @override
  FutureOr<void> success(String message, {ToastOption? toast}) => undo = toast?.onUndo;
}

// The timeline listens for the back button, which takes a router
class _OverHome extends RouterDelegate<Object> with ChangeNotifier {
  _OverHome(this.page);

  final Widget page;

  @override
  Widget build(BuildContext context) => Navigator(
    onGenerateInitialRoutes: (_, _) => [
      MaterialPageRoute<void>(builder: (_) => const SizedBox()),
      MaterialPageRoute<void>(builder: (_) => page),
    ],
  );

  @override
  Future<bool> popRoute() async => false;

  @override
  Future<void> setNewRoutePath(Object configuration) async {}
}

void main() {
  const person = Person(id: 'unnamed-id', name: '');
  late PresentationContext context;
  late _MockPeople people;
  late _RecordingToasts toasts;

  setUp(() async {
    context = await PresentationContext.create();
    people = _MockPeople();
    toasts = _RecordingToasts();
  });

  tearDown(() async => context.dispose());

  Future<void> openPerson(WidgetTester tester) async {
    final factory = _MockTimelineFactory();
    when(() => factory.person(any(), any())).thenAnswer(
      (_) => TimelineService((
        assetSource: (_, _) async => const <BaseAsset>[],
        bucketSource: () => Stream.value(const <Bucket>[]),
        origin: TimelineOrigin.person,
      )),
    );
    final contacts = _MockContactBirthdays();
    when(() => contacts.sync(any())).thenAnswer((_) async => null);
    final router = _OverHome(const PersonPage(person: person));
    addTearDown(router.dispose);

    await tester.pumpTestWidget(
      context,
      Router<Object>(routerDelegate: router, backButtonDispatcher: RootBackButtonDispatcher()),
      overrides: [
        timelineFactoryProvider.overrideWithValue(factory),
        Store.people.overrideWithValue(people),
        contactBirthdayServiceProvider.overrideWithValue(contacts),
        toastServiceProvider.overrideWithValue(toasts),
        contactLinkProvider(person.id).overrideWith((_) => Stream.value(null)),
        Store.people.byId(person.id).overrideWith((_) => Stream.value(person)),
      ],
    );
  }

  Future<void> tapHide(WidgetTester tester) async {
    await tester.tap(find.byIcon(Icons.more_vert));
    await tester.pumpAndSettle();
    await tester.tap(find.byIcon(Icons.visibility_off_outlined));
    await tester.pumpAndSettle();
  }

  testWidgets('hides an unnamed person from their menu, leaves their page, and can undo it', (tester) async {
    await openPerson(tester);
    when(() => people.updateHidden(person.id, isHidden: any(named: 'isHidden'))).thenAnswer((_) async => 1);

    await tapHide(tester);

    verify(() => people.updateHidden(person.id, isHidden: true)).called(1);
    expect(find.byType(PersonPage), findsNothing);

    await toasts.undo!();
    verify(() => people.updateHidden(person.id, isHidden: false)).called(1);
  });

  testWidgets('stays on the page when the server refuses to hide', (tester) async {
    await openPerson(tester);
    when(() => people.updateHidden(person.id, isHidden: true)).thenThrow(Exception('rejected'));

    await tapHide(tester);

    expect(find.byType(PersonPage), findsOneWidget);
    expect(toasts.undo, isNull);
  });
}
