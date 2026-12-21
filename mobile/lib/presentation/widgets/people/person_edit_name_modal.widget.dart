import 'package:flutter/material.dart';
import 'package:fluttertoast/fluttertoast.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/data/store.dart';
import 'package:immich_mobile/domain/models/person.model.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/widgets/people/person_merge_picker.widget.dart';
import 'package:immich_mobile/utils/debug_print.dart';
import 'package:immich_mobile/utils/people.utils.dart';
import 'package:immich_mobile/widgets/common/immich_toast.dart';

/// The person's new name, and the person they were merged into when another already had it
typedef PersonNameChange = ({String name, Person? mergedInto});

class PersonNameEditForm extends ConsumerStatefulWidget {
  final Person person;

  const PersonNameEditForm({super.key, required this.person});

  @override
  ConsumerState<PersonNameEditForm> createState() => _PersonNameEditFormState();
}

class _PersonNameEditFormState extends ConsumerState<PersonNameEditForm> {
  late TextEditingController _formController;

  @override
  void initState() {
    super.initState();
    _formController = TextEditingController(text: widget.person.name);
  }

  Future<void> onEdit(String personId, String newName) async {
    try {
      final namesake = personNamed(
        newName,
        among: ref.read(Store.people.all()).valueOrNull ?? const [],
        except: widget.person,
      );
      if (namesake != null && await confirmPeopleMerge(context)) {
        await ref.read(Store.people).merge(namesake.id, [personId]);
        if (mounted) {
          context.pop<PersonNameChange>((name: namesake.name, mergedInto: namesake));
        }
        return;
      }

      final result = await ref.read(Store.people).updateName(personId, newName);
      if (result != 0 && mounted) {
        context.pop<PersonNameChange>((name: newName, mergedInto: null));
      }
    } catch (error) {
      dPrint(() => 'Error updating name: $error');

      if (!mounted) {
        return;
      }

      ImmichToast.show(
        context: context,
        msg: context.t.scaffold_body_error_occurred,
        gravity: ToastGravity.BOTTOM,
        toastType: ToastType.error,
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    ref.watch(Store.people.all());
    return AlertDialog(
      title: Text(context.t.edit_name, style: const TextStyle(fontWeight: FontWeight.bold)),
      content: SingleChildScrollView(
        child: TextFormField(
          controller: _formController,
          textCapitalization: TextCapitalization.words,
          autofocus: true,
          decoration: InputDecoration(hintText: context.t.name, border: const OutlineInputBorder()),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => context.pop(null),
          child: Text(
            context.t.cancel,
            style: TextStyle(color: Colors.red[300], fontWeight: FontWeight.bold),
          ),
        ),
        TextButton(
          onPressed: () => onEdit(widget.person.id, _formController.text),
          child: Text(
            context.t.save,
            style: TextStyle(color: context.primaryColor, fontWeight: FontWeight.bold),
          ),
        ),
      ],
    );
  }
}
