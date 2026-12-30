import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/data/store.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/widgets/images/remote_image_provider.dart';
import 'package:immich_mobile/providers/infrastructure/toast.provider.dart';
import 'package:immich_mobile/utils/error_handler.dart';
import 'package:immich_mobile/utils/image_url_builder.dart';

/// Chooses which people are hidden; nothing is saved until Done
class PeopleVisibilityPicker extends ConsumerStatefulWidget {
  const PeopleVisibilityPicker({super.key});

  @override
  ConsumerState<PeopleVisibilityPicker> createState() => _PeopleVisibilityPickerState();
}

class _PeopleVisibilityPickerState extends ConsumerState<PeopleVisibilityPicker> {
  /// Whether each person touched so far is to be hidden
  final _chosen = <String, bool>{};
  bool _isSaving = false;

  bool _isHidden(Person person) => _chosen[person.id] ?? person.isHidden;

  void _choose(Iterable<Person> people, {required bool isHidden}) =>
      setState(() => _chosen.addAll({for (final person in people) person.id: isHidden}));

  Future<void> _save(List<Person> people) async {
    final changes = {
      for (final person in people)
        if (_isHidden(person) != person.isHidden) person.id: _isHidden(person),
    };
    if (changes.isEmpty) {
      Navigator.of(context).pop();
      return;
    }

    final t = context.t;
    final toasts = ref.read(toastServiceProvider);
    setState(() => _isSaving = true);
    try {
      final changed = await ref.read(Store.people).updateHiddenAll(changes);
      if (changed < changes.length) {
        toasts.error(t.errors.unable_to_change_visibility(count: changes.length - changed));
        return;
      }
      toasts.success(t.visibility_changed(count: changed));
      if (mounted) {
        Navigator.of(context).pop();
      }
    } catch (error, stack) {
      handleError(error, stack: stack, description: 'Failed to change which people are hidden');
    } finally {
      if (mounted) {
        setState(() => _isSaving = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final people = ref.watch(Store.people.allWithHidden());
    final loaded = people.valueOrNull;

    return Scaffold(
      appBar: AppBar(
        leading: IconButton(icon: const Icon(Icons.close), onPressed: () => Navigator.of(context).pop()),
        title: Text(context.t.show_and_hide_people),
        actions: [
          TextButton(
            onPressed: loaded == null || _isSaving ? null : () => _save(loaded),
            child: _isSaving
                ? const SizedBox.square(dimension: 20, child: CircularProgressIndicator(strokeWidth: 2))
                : Text(context.t.done),
          ),
        ],
      ),
      body: SafeArea(
        child: people.when(
          data: (people) => AbsorbPointer(
            absorbing: _isSaving,
            child: Column(
              children: [
                SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                  child: Row(
                    spacing: 8,
                    children: [
                      ActionChip(
                        label: Text(context.t.hide_unnamed_people),
                        onPressed: () => _choose(people.where((person) => person.name.isEmpty), isHidden: true),
                      ),
                      ActionChip(
                        label: Text(context.t.hide_all_people),
                        onPressed: () => _choose(people, isHidden: true),
                      ),
                      ActionChip(
                        label: Text(context.t.show_all_people),
                        onPressed: () => _choose(people, isHidden: false),
                      ),
                    ],
                  ),
                ),
                Expanded(
                  child: GridView.builder(
                    gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
                      maxCrossAxisExtent: 140,
                      mainAxisExtent: 136,
                    ),
                    padding: const EdgeInsets.symmetric(vertical: 16, horizontal: 8),
                    itemCount: people.length,
                    itemBuilder: (context, index) {
                      final person = people[index];
                      final isHidden = _isHidden(person);
                      return _PersonVisibility(
                        key: ValueKey(person.id),
                        person: person,
                        isHidden: isHidden,
                        onTap: () => _choose([person], isHidden: !isHidden),
                      );
                    },
                  ),
                ),
              ],
            ),
          ),
          error: (_, _) => Center(child: Text(context.t.scaffold_body_error_occurred)),
          loading: () => const Center(child: CircularProgressIndicator()),
        ),
      ),
    );
  }
}

class _PersonVisibility extends StatelessWidget {
  final Person person;
  final bool isHidden;
  final VoidCallback onTap;

  const _PersonVisibility({super.key, required this.person, required this.isHidden, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      toggled: isHidden,
      label: person.name.isEmpty ? context.t.hide_person : context.t.hide_named_person(name: person.name),
      excludeSemantics: true,
      onTap: onTap,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: Column(
          children: [
            Stack(
              alignment: Alignment.center,
              children: [
                Opacity(
                  opacity: isHidden ? 0.3 : 1,
                  child: CircleAvatar(
                    radius: 45,
                    backgroundImage: RemoteImageProvider(
                      url: getFaceThumbnailUrl(person.id, updatedAt: person.updatedAt),
                    ),
                  ),
                ),
                if (isHidden) Icon(Icons.visibility_off, size: 32, color: context.colorScheme.onSurface),
              ],
            ),
            const SizedBox(height: 8),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 8),
              child: Text(
                person.name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: context.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w500),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
