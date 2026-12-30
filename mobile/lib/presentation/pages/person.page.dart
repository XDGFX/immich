import 'dart:async';

import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/data/store.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/extensions/platform_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/widgets/people/person_contact_link.dart';
import 'package:immich_mobile/presentation/widgets/people/person_merge_picker.widget.dart';
import 'package:immich_mobile/presentation/widgets/people/person_option_sheet.widget.dart';
import 'package:immich_mobile/presentation/widgets/timeline/timeline.widget.dart';
import 'package:immich_mobile/providers/infrastructure/contact_birthday.provider.dart';
import 'package:immich_mobile/providers/infrastructure/current_person.provider.dart';
import 'package:immich_mobile/providers/infrastructure/personal_settings.provider.dart';
import 'package:immich_mobile/providers/infrastructure/timeline.provider.dart';
import 'package:immich_mobile/providers/infrastructure/toast.provider.dart';
import 'package:immich_mobile/providers/user.provider.dart';
import 'package:immich_mobile/routing/router.dart';
import 'package:immich_mobile/services/toast.service.dart';
import 'package:immich_mobile/utils/debug_print.dart';
import 'package:immich_mobile/utils/error_handler.dart';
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
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) {
        unawaited(followLinkedContact(context, ref, _person));
      }
    });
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

  Future<void> handleHide(BuildContext context) async {
    final people = ref.read(Store.people);
    final toasts = ref.read(toastServiceProvider);
    final personId = _person.id;

    Future<bool> update({required bool isHidden}) async {
      try {
        await people.updateHidden(personId, isHidden: isHidden);
        return true;
      } catch (error, stack) {
        handleError(error, stack: stack, description: 'Failed to update whether a person is hidden');
        return false;
      }
    }

    if (!await update(isHidden: true)) {
      return;
    }
    toasts.success('Person hidden', toast: ToastOption(onUndo: () => update(isHidden: false)));
    if (context.mounted) {
      ContextHelper(context).pop();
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
    final canLink = CurrentPlatform.isAndroid && ref.read(personalSettingProvider(.birthdaysFromContacts));
    final link = canLink ? ref.read(contactLinkProvider(_person.id)).valueOrNull : null;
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
          onHide: () async {
            ContextHelper(context).pop();
            await handleHide(this.context);
          },
          onLinkContact: canLink
              ? () async {
                  ContextHelper(context).pop();
                  await linkContact(this.context, ref, _person);
                }
              : null,
          onUnlinkContact: () async {
            ContextHelper(context).pop();
            await ref.read(contactBirthdayServiceProvider).unlink(_person.id);
          },
          birthdayExists: _person.birthDate != null,
          linkedContact: link?.contact.name,
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final person = _person = ref.watch(Store.people.byId(_person.id)).valueOrNull ?? _person;
    ref.watch(contactLinkProvider(_person.id));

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
