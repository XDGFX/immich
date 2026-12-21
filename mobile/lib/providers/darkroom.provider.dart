import 'dart:async';

import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:immich_mobile/domain/models/asset/base_asset.model.dart';
import 'package:immich_mobile/domain/models/darkroom.model.dart';
import 'package:immich_mobile/domain/models/user.model.dart';
import 'package:immich_mobile/domain/services/darkroom.service.dart';
import 'package:immich_mobile/domain/utils/darkroom.dart' as darkroom;
import 'package:immich_mobile/domain/utils/darkroom.dart' show SendOffer, groupMark, isShotIn, shootName;
import 'package:immich_mobile/domain/utils/darkroom_window.dart';
import 'package:immich_mobile/providers/infrastructure/darkroom.provider.dart';
import 'package:immich_mobile/providers/user.provider.dart';
import 'package:logging/logging.dart';

class DarkroomState {
  final bool isOpen;
  final DarkroomWindow window;
  final String? anchorShotId;
  final DarkroomShoot? shoot;
  final Set<String> members;
  final Set<String> sent;
  final String? customName;
  final int columns;
  final bool isLoadingOlder;
  final bool isLoadingNewer;

  const DarkroomState({
    this.isOpen = false,
    required this.window,
    this.anchorShotId,
    this.shoot,
    this.members = const {},
    this.sent = const {},
    this.customName,
    this.columns = 2,
    this.isLoadingOlder = false,
    this.isLoadingNewer = false,
  });

  List<DarkroomGroup> get includedGroups =>
      window.groups.where((group) => groupMark(group, members) != GroupMark.none).toList();

  List<DarkroomShot> get chosen => window.shots.where((shot) => isShotIn(shot, members)).toList();

  String get autoName => shootName(includedGroups, now: DateTime.now());

  String get name => customName ?? autoName;

  SendOffer get sendOffer => darkroom.sendOffer(chosen, sent);

  DarkroomState copyWith({
    bool? isOpen,
    DarkroomWindow? window,
    String? anchorShotId,
    DarkroomShoot? shoot,
    Set<String>? members,
    Set<String>? sent,
    String? Function()? customName,
    int? columns,
    bool? isLoadingOlder,
    bool? isLoadingNewer,
  }) => DarkroomState(
    isOpen: isOpen ?? this.isOpen,
    window: window ?? this.window,
    anchorShotId: anchorShotId ?? this.anchorShotId,
    shoot: shoot ?? this.shoot,
    members: members ?? this.members,
    sent: sent ?? this.sent,
    customName: customName == null ? this.customName : customName(),
    columns: columns ?? this.columns,
    isLoadingOlder: isLoadingOlder ?? this.isLoadingOlder,
    isLoadingNewer: isLoadingNewer ?? this.isLoadingNewer,
  );
}

class DarkroomController extends StateNotifier<DarkroomState> {
  static final _log = Logger('DarkroomController');

  final DarkroomService _service;
  final UserDto? _owner;

  // The latest state, which saves still read once the page has gone.
  DarkroomState _latest;
  Future<void> _saving = Future.value();
  bool _isSaveQueued = false;

  DarkroomController(this._service, this._owner, BaseAsset opened)
    : _latest = DarkroomState(window: DarkroomWindow.empty),
      super(DarkroomState(window: DarkroomWindow.empty)) {
    unawaited(_open(opened));
  }

  void _set(DarkroomState next) {
    _latest = next;
    if (mounted) {
      state = next;
    }
  }

  Future<void> _open(BaseAsset opened) async {
    final owner = _owner;
    if (owner == null) {
      _set(_latest.copyWith(isOpen: true));
      return;
    }
    try {
      final opening = await _service.open(owner.id, opened);
      _set(
        _latest.copyWith(
          isOpen: true,
          window: opening.window,
          anchorShotId: opening.anchorShotId,
          shoot: opening.shoot,
          members: opening.members,
          sent: opening.sent,
          customName: () => opening.shoot?.customName,
        ),
      );
    } catch (error, stack) {
      _log.severe('Failed to open the darkroom', error, stack);
      _set(_latest.copyWith(isOpen: true));
    }
  }

  Future<void> loadOlder() async {
    final owner = _owner;
    if (owner == null || !_latest.isOpen || _latest.isLoadingOlder || _latest.window.reachedStart) {
      return;
    }
    _set(_latest.copyWith(isLoadingOlder: true));
    try {
      final window = await _service.older(owner.id, _latest.window);
      _set(_latest.copyWith(window: window, isLoadingOlder: false));
    } catch (error, stack) {
      _log.warning('Failed to load older photos', error, stack);
      _set(_latest.copyWith(isLoadingOlder: false));
    }
  }

  Future<void> loadNewer() async {
    final owner = _owner;
    if (owner == null || !_latest.isOpen || _latest.isLoadingNewer || _latest.window.reachedEnd) {
      return;
    }
    _set(_latest.copyWith(isLoadingNewer: true));
    try {
      final window = await _service.newer(owner.id, _latest.window);
      _set(_latest.copyWith(window: window, isLoadingNewer: false));
    } catch (error, stack) {
      _log.warning('Failed to load newer photos', error, stack);
      _set(_latest.copyWith(isLoadingNewer: false));
    }
  }

  void toggleShot(DarkroomShot shot) => _change(_latest.copyWith(members: darkroom.toggleShot(_latest.members, shot)));

  void toggleGroup(DarkroomGroup group) =>
      _change(_latest.copyWith(members: darkroom.toggleGroup(_latest.members, group)));

  /// Names the shoot [text], or goes back to the automatic name when it is empty or the automatic name itself.
  void rename(String text) {
    final trimmed = text.trim();
    final custom = trimmed.isEmpty || trimmed == _latest.autoName ? null : trimmed;
    if (custom == _latest.customName) {
      return;
    }
    _change(_latest.copyWith(customName: () => custom));
  }

  void setColumns(int columns) => _set(_latest.copyWith(columns: columns));

  /// Records [shots] as sent to Lightroom now.
  Future<void> markSent(List<DarkroomShot> shots) async {
    final sent = {..._latest.sent, for (final shot in shots) ...shot.keys};
    _set(_latest.copyWith(sent: sent));
    _scheduleSave();
    await _saving;
    final shoot = _latest.shoot;
    if (shoot != null) {
      await _service.recordSent(shoot, shots, at: DateTime.now());
    }
  }

  void _change(DarkroomState next) {
    _set(next);
    _scheduleSave();
  }

  void _scheduleSave() {
    if (_isSaveQueued) {
      return;
    }
    _isSaveQueued = true;
    _saving = _saving.then((_) async {
      _isSaveQueued = false;
      await _save();
    });
  }

  Future<void> _save() async {
    final owner = _owner;
    if (owner == null) {
      return;
    }
    final at = _latest;
    try {
      var shoot = await _service.saveMembers(at.shoot, at.members);
      if (shoot.customName != at.customName) {
        shoot = await _service.setCustomName(shoot, at.customName);
      }
      _set(_latest.copyWith(shoot: shoot));

      final shots = at.window.shots;
      shoot = await _service.syncAlbum(
        shoot,
        name: at.name,
        owner: owner,
        included: shots.where((shot) => isShotIn(shot, at.members)),
        excluded: shots.where((shot) => !isShotIn(shot, at.members)),
      );
      _set(_latest.copyWith(shoot: shoot));
    } catch (error, stack) {
      _log.warning('Failed to save the shoot', error, stack);
    }
  }
}

final darkroomProvider = StateNotifierProvider.autoDispose.family<DarkroomController, DarkroomState, BaseAsset>(
  (ref, opened) => DarkroomController(ref.watch(darkroomServiceProvider), ref.read(currentUserProvider), opened),
);
