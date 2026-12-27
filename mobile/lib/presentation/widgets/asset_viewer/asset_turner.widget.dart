import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/providers/asset_viewer/asset_turn.provider.dart';
import 'package:immich_mobile/providers/infrastructure/asset.provider.dart';

/// How long a turned picture may take to arrive before the asset is shown as it is known.
const _arrivalLimit = Duration(minutes: 1);

/// Turns what is on screen as soon as [asset] is asked to turn, and keeps it there, with a spinner, until the picture of
/// the turned file is ready to take its place.
class AssetTurner extends ConsumerStatefulWidget {
  final BaseAsset asset;
  final Size viewport;
  final ImageProvider Function(BaseAsset asset) pictureOf;
  final Widget Function(BaseAsset asset) builder;

  const AssetTurner({
    super.key,
    required this.asset,
    required this.viewport,
    required this.pictureOf,
    required this.builder,
  });

  @override
  ConsumerState<AssetTurner> createState() => _AssetTurnerState();
}

class _AssetTurnerState extends ConsumerState<AssetTurner> with SingleTickerProviderStateMixin {
  late final _controller = AnimationController(vsync: this, duration: Durations.medium2, value: 1);

  /// Quarter turns, clockwise, that the picture on screen is ahead of its file.
  double _from = 0;
  double _to = 0;

  bool _isTurning = false;
  int _unsaved = 0;

  /// What is shown in place of [AssetTurner.asset], which a timeline can bring up to date later than the database.
  BaseAsset? _shown;
  BaseAsset? _latest;
  StreamSubscription<BaseAsset?>? _updates;
  ImageProvider? _arriving;
  Timer? _limit;

  double get _turns => _from + (_to - _from) * Curves.easeInOutCubic.transform(_controller.value);

  @override
  void didUpdateWidget(AssetTurner oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!widget.asset.refersToSameAsset(oldWidget.asset)) {
      _finish(null);
      return;
    }
    if (_shown == null || widget.pictureOf(widget.asset) == widget.pictureOf(oldWidget.asset)) {
      return;
    }
    if (_isTurning) {
      _latest = widget.asset;
      unawaited(_showLatest());
    } else {
      _shown = null;
    }
  }

  @override
  void dispose() {
    _limit?.cancel();
    unawaited(_updates?.cancel());
    _controller.dispose();
    super.dispose();
  }

  Future<void> _start(AssetTurn turn) async {
    final asset = widget.asset;
    final quarter = turn.clockwise ? 1.0 : -1.0;
    _limit?.cancel();
    _arriving = null;
    _unsaved++;
    setState(() {
      _shown ??= asset;
      _isTurning = true;
    });
    _animateTo(_to + quarter);

    final isSaved = await turn.isSaved;
    if (!mounted || !_isTurning || !widget.asset.refersToSameAsset(asset)) {
      return;
    }
    _unsaved--;
    if (!isSaved) {
      _animateTo(_to - quarter);
    }
    if (_unsaved > 0) {
      return;
    }
    // Back where it started, so no other picture is coming.
    if (_to % 4 == 0) {
      await _controller.forward();
      if (mounted && _isTurning && _unsaved == 0) {
        _finish(_shown);
      }
      return;
    }

    _limit = Timer(_arrivalLimit, () => _finish(null));
    _updates ??= ref.read(assetServiceProvider).watchAsset(asset).listen((updated) {
      if (updated != null) {
        _latest = updated;
        unawaited(_showLatest());
      }
    });
    await _showLatest();
  }

  void _animateTo(double turns) {
    _from = _turns;
    _to = turns;
    unawaited(_controller.forward(from: 0));
  }

  /// Swaps in the turned picture once it is loaded and the turn is over, so that nothing on screen moves.
  Future<void> _showLatest() async {
    final latest = _latest;
    if (!_isTurning || _unsaved > 0 || latest == null) {
      return;
    }
    final picture = widget.pictureOf(latest);
    if (picture == widget.pictureOf(_shown!) || picture == _arriving) {
      return;
    }

    _arriving = picture;
    await _controller.forward();
    if (!mounted || _arriving != picture) {
      return;
    }
    await precacheImage(picture, context, onError: (_, _) {});
    if (mounted && _arriving == picture) {
      _arriving = null;
      if (_unsaved == 0) {
        _finish(latest);
      }
    }
  }

  void _finish(BaseAsset? shown) {
    _limit?.cancel();
    unawaited(_updates?.cancel());
    _updates = null;
    _latest = null;
    _arriving = null;
    _unsaved = 0;
    _from = _to = 0;
    _controller.value = 1;
    setState(() {
      _isTurning = false;
      _shown = shown;
    });
  }

  /// How much larger or smaller the picture fits the screen on its side.
  double _sidewaysScale(BaseAsset asset) {
    final (width, height) = (asset.width, asset.height);
    if (width == null || height == null || width == 0 || height == 0) {
      return 1;
    }
    final Size(width: screenWidth, height: screenHeight) = widget.viewport;
    final upright = math.min(screenWidth / width, screenHeight / height);
    return math.min(screenWidth / height, screenHeight / width) / upright;
  }

  @override
  Widget build(BuildContext context) {
    final remoteId = widget.asset.remoteId;
    ref.listen(assetTurnsProvider.select((turns) => turns[remoteId]), (_, turn) {
      if (turn != null) {
        unawaited(_start(turn));
      }
    });

    final asset = _shown ?? widget.asset;
    final sidewaysScale = _sidewaysScale(asset);
    return Stack(
      fit: StackFit.expand,
      children: [
        AnimatedBuilder(
          animation: _controller,
          builder: (context, child) {
            final angle = _turns * math.pi / 2;
            return Transform.rotate(
              angle: angle,
              child: Transform.scale(scale: 1 + (sidewaysScale - 1) * math.sin(angle).abs(), child: child),
            );
          },
          child: widget.builder(asset),
        ),
        if (_isTurning)
          const Center(
            child: DecoratedBox(
              decoration: BoxDecoration(color: Colors.black54, shape: BoxShape.circle),
              child: Padding(
                padding: EdgeInsets.all(12),
                child: CircularProgressIndicator(color: Colors.white),
              ),
            ),
          ),
      ],
    );
  }
}
