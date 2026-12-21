import 'dart:async';

import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/data/store.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/widgets/people/person_merge_picker.widget.dart';
import 'package:immich_mobile/presentation/widgets/people/person_option_sheet.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.widget.dart';
import 'package:immich_mobile/providers/infrastructure/current_person.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/providers/user.provider.dart';
import 'package:immich_mobile/routing/router.dart';
import 'package:immich_mobile/utils/debug_print.dart';
import 'package:immich_mobile/utils/people.utils.dart';
import 'package:immich_mobile/widgets/common/immich_toast.dart';
import 'package:immich_mobile/widgets/common/person_sliver_app_bar.dart';

@RoutePage()
class PersonPage extends ConsumerStatefulWidget {
  final Person person;

  const PersonPage({super.key, required this.person});

  @override
  ConsumerState<PersonPage> createState() => _PersonPageState();
}

class _PersonPageState extends ConsumerState<PersonPage> {
  late Person _person;

  @override
  void initState() {
    super.initState();
    _person = widget.person;
  }

  Future<void> handleEditName(BuildContext context) async {
    final change = await showNameEditModal(context, _person);
    if (change == null || !context.mounted) {
      return;
    }

    final mergedInto = change.mergedInto;
    if (mergedInto != null) {
      await context.replaceRoute(PersonRoute(person: mergedInto));
    } else if (change.name.isNotEmpty) {
      setState(() {
        _person = _person.copyWith(name: change.name);
      });
    }
  }

  Future<void> handleMerge(BuildContext context) async {
    final picked = await Navigator.of(
      context,
    ).push<List<String>>(MaterialPageRoute(fullscreenDialog: true, builder: (_) => PersonMergePicker(into: _person)));
    if (picked == null || picked.isEmpty || !context.mounted || !await confirmPeopleMerge(context) || !mounted) {
      return;
    }

    try {
      final count = await ref.read(Store.people).merge(_person.id, picked);
      if (context.mounted) {
        ImmichToast.show(
          context: context,
          msg: context.t.merged_people_count(count: count),
        );
      }
    } catch (error, stack) {
      dPrint(() => 'Error merging people: $error\n$stack');
      if (context.mounted) {
        ImmichToast.show(context: context, msg: context.t.cannot_merge_people, toastType: ToastType.error);
      }
    }
  }

  Future<void> handleEditBirthday(BuildContext context) async {
    final birthday = await showBirthdayEditModal(context, _person);

    if (birthday != null) {
      setState(() {
        _person = _person.copyWith(birthDate: birthday);
      });
    }
  }

  Future<void> showOptionSheet(BuildContext context) {
    return showModalBottomSheet(
      context: context,
      backgroundColor: context.colorScheme.surface,
      isScrollControlled: false,
      builder: (context) {
        return PersonOptionSheet(
          onEditName: () async {
            ContextHelper(context).pop();
            await handleEditName(this.context);
          },
          onEditBirthday: () async {
            await handleEditBirthday(context);
            ContextHelper(context).pop();
          },
          onMerge: () async {
            ContextHelper(context).pop();
            await handleMerge(this.context);
          },
          birthdayExists: _person.birthDate != null,
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final person = ref.watch(Store.people.byId(_person.id)).valueOrNull ?? _person;

    return ProviderScope(
      overrides: [
        timelineServiceProvider.overrideWith((ref) {
          final user = ref.watch(currentUserProvider);
          if (user == null) {
            throw Exception('User must be logged in to view person timeline');
          }

          final timelineService = ref.watch(timelineFactoryProvider).person(user.id, _person.id);
          ref.onDispose(timelineService.dispose);
          return timelineService;
        }),
        currentPersonProvider.overrideWithValue(person),
      ],
      child: Timeline(
        appBar: PersonSliverAppBar(
          person: person,
          onNameTap: () => handleEditName(context),
          onBirthdayTap: () => handleEditBirthday(context),
          onShowOptions: () => showOptionSheet(context),
        ),
      ),
    );
  }
}
