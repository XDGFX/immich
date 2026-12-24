import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:immich_mobile/constants/constants.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/pages/common/tab_shell.page.dart';
import 'package:immich_mobile/presentation/widgets/backup/backup_badge.widget.dart';
import 'package:immich_mobile/providers/tab.provider.dart';
import 'package:immich_mobile/routing/router.dart';

import '../../widget_tester_extensions.dart';

void main() {
  testWidgets('each tab index constant names the page, the tab and the label shown at that index, and only Library '
      'shows backup', (tester) async {
    late List<NavigationDestination> destinations;
    await tester.pumpConsumerWidget(
      Builder(
        builder: (context) {
          destinations = tabDestinations(context, isReadonlyModeEnabled: false);
          return const SizedBox();
        },
      ),
    );

    final t = StaticTranslations.instance;
    final tabs = {
      kPhotoTabIndex: (MainTimelineRoute.name, TabEnum.home, t.photos),
      kLibraryTabIndex: (LibraryRoute.name, TabEnum.library, t.library$),
      kSearchTabIndex: (SearchRoute.name, TabEnum.search, t.search),
    };

    expect(tabs.length, kTabRoutes.length);
    expect(TabEnum.values.length, kTabRoutes.length);
    expect(destinations.length, kTabRoutes.length);
    for (final MapEntry(key: index, value: (routeName, tab, label)) in tabs.entries) {
      expect(kTabRoutes[index].routeName, routeName);
      expect(TabEnum.values[index], tab);
      expect(destinations[index].label, label);
      expect(destinations[index].icon is BackupBadge, index == kLibraryTabIndex);
    }
  });
}
