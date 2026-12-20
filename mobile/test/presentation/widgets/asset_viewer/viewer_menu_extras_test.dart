import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/domain/models/personal_setting.model.dart';
import 'package:immich_mobile/presentation/actions/delete_whole_shot.action.dart';
import 'package:immich_mobile/presentation/actions/edit_asset.action.dart';
import 'package:immich_mobile/presentation/actions/edit_in_lightroom.action.dart';
import 'package:immich_mobile/presentation/actions/lock_from_phone.action.dart';
import 'package:immich_mobile/presentation/actions/make_top_photo.action.dart';
import 'package:immich_mobile/presentation/widgets/asset_viewer/viewer_menu_extras.dart';

void main() {
  List<Type> menu(PersonalSettings settings) => [
    for (final action in viewerMenuExtraActions(settings)) action.runtimeType,
  ];

  test("Lightroom takes the Edit slot and Immich's editor goes to the menu", () {
    expect(viewerEditSlotAction(const PersonalSettings()), isA<EditInLightroomAction>());
    expect(menu(const PersonalSettings()), [
      EditAssetAction,
      MakeTopPhotoAction,
      DeleteWholeShotAction,
      LockFromPhoneAction,
    ]);
  });

  test("with Lightroom switched off, Immich's editor is back in the Edit slot and out of the menu", () {
    final settings = PersonalSettings.off([.editInLightroom]);

    expect(viewerEditSlotAction(settings), isA<EditAssetAction>());
    expect(menu(settings), isNot(contains(EditAssetAction)));
  });

  test('with stack actions switched off, the menu offers neither of them', () {
    expect(menu(.off([.stackActions])), [EditAssetAction, LockFromPhoneAction]);
  });
}
