import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/data/store.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/widgets/images/remote_image_provider.dart';
import 'package:immich_mobile/utils/image_url_builder.dart';

/// Picks the people to merge into [into], returning them, or null when cancelled
class PersonMergePicker extends ConsumerStatefulWidget {
  final Person into;

  const PersonMergePicker({super.key, required this.into});

  @override
  ConsumerState<PersonMergePicker> createState() => _PersonMergePickerState();
}

class _PersonMergePickerState extends ConsumerState<PersonMergePicker> {
  final _picked = <Person>[];

  void _toggle(Person person) =>
      setState(() => _picked.contains(person) ? _picked.remove(person) : _picked.add(person));

  @override
  Widget build(BuildContext context) {
    final people = ref.watch(Store.people.all());

    return Scaffold(
      appBar: AppBar(
        leading: IconButton(icon: const Icon(Icons.close), onPressed: () => Navigator.of(context).pop()),
        title: Text(context.t.choose_matching_people_to_merge),
        actions: [
          TextButton(
            onPressed: _picked.isEmpty ? null : () => Navigator.of(context).pop(List<Person>.of(_picked)),
            child: Text(context.t.merge),
          ),
        ],
      ),
      body: SafeArea(
        child: people.when(
          data: (people) {
            final others = people.where((person) => person.id != widget.into.id).toList();
            return GridView.builder(
              gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount: 3, childAspectRatio: 0.8),
              padding: const EdgeInsets.symmetric(vertical: 24, horizontal: 8),
              itemCount: others.length,
              itemBuilder: (context, index) {
                final person = others[index];
                return _PersonChoice(
                  key: ValueKey(person.id),
                  person: person,
                  picked: _picked.contains(person),
                  onTap: () => _toggle(person),
                );
              },
            );
          },
          error: (_, _) => Center(child: Text(context.t.scaffold_body_error_occurred)),
          loading: () => const Center(child: CircularProgressIndicator()),
        ),
      ),
    );
  }
}

class _PersonChoice extends StatelessWidget {
  final Person person;
  final bool picked;
  final VoidCallback onTap;

  const _PersonChoice({super.key, required this.person, required this.picked, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: Column(
        children: [
          Stack(
            alignment: Alignment.bottomRight,
            children: [
              Container(
                padding: const EdgeInsets.all(3),
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  border: Border.all(color: picked ? context.primaryColor : Colors.transparent, width: 3),
                ),
                child: CircleAvatar(
                  radius: 42,
                  backgroundImage: RemoteImageProvider(
                    url: getFaceThumbnailUrl(person.id, updatedAt: person.updatedAt),
                  ),
                ),
              ),
              if (picked) Icon(Icons.check_circle, color: context.primaryColor),
            ],
          ),
          const SizedBox(height: 8),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 8),
            child: Text(
              person.name.isEmpty ? '—' : person.name,
              overflow: TextOverflow.ellipsis,
              style: context.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w500),
            ),
          ),
        ],
      ),
    );
  }
}

/// Asks whether to go ahead with an irreversible merge
Future<bool> confirmPeopleMerge(BuildContext context) async =>
    await showDialog<bool>(
      context: context,
      useRootNavigator: false,
      builder: (context) => AlertDialog(
        title: Text(context.t.merge_people),
        content: Text(context.t.merge_people_prompt),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: Text(context.t.no)),
          TextButton(onPressed: () => Navigator.of(context).pop(true), child: Text(context.t.yes)),
        ],
      ),
    ) ??
    false;
