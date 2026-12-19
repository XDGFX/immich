import 'dart:async';

import 'package:auto_route/auto_route.dart';
import 'package:flutter/material.dart';
import 'package:immich_mobile/extensions/build_context_extensions.dart';
import 'package:immich_mobile/generated/translations.g.dart';
import 'package:immich_mobile/presentation/widgets/album/album_selector.widget.dart';
import 'package:immich_mobile/routing/router.dart';
import 'package:sliver_tools/sliver_tools.dart';

const double _kHeadingPaddingLeft = 24;
const double _kHeadingPaddingRight = 8;

/// The remote albums as a section of the Library page: a heading with the create button, then the album list.
class LibraryAlbums extends StatelessWidget {
  const LibraryAlbums({super.key});

  @override
  Widget build(BuildContext context) {
    return MultiSliver(
      children: [
        SliverPadding(
          padding: const EdgeInsets.only(left: _kHeadingPaddingLeft, right: _kHeadingPaddingRight),
          sliver: SliverToBoxAdapter(
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    context.t.albums,
                    style: context.textTheme.titleSmall?.copyWith(
                      color: context.colorScheme.onSurface,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ),
                IconButton(
                  onPressed: () => context.pushRoute(const CreateAlbumRoute()),
                  tooltip: context.t.create_album,
                  icon: const Icon(Icons.add_rounded),
                ),
              ],
            ),
          ),
        ),
        AlbumSelector(
          onAlbumSelected: (album) {
            unawaited(context.router.push(RemoteAlbumRoute(album: album)));
          },
        ),
      ],
    );
  }
}
