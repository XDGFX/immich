import 'dart:math' as math;

import 'package:immich_mobile/domain/models/search_term.model.dart';
import 'package:immich_mobile/domain/utils/place_names.dart';
import 'package:immich_mobile/domain/utils/search_names.dart';
import 'package:immich_mobile/domain/utils/typed_dates.dart';
import 'package:immich_mobile/domain/utils/typed_words.dart';

/// Typed text with what was understood taken out of it.
class ParsedSearch {
  final String text;
  final List<SearchTerm> terms;

  /// The words left to compare with what the photos show.
  final String leftover;

  /// [text] without the terms of a kind the caller has already settled.
  final String Function(bool Function(SearchTerm term) isSettled) without;

  const ParsedSearch({required this.text, required this.terms, required this.leftover, required this.without});

  ParsedSearch.plain(this.text) : terms = const [], leftover = text, without = ((_) => text);
}

/// A run of words, by index: from [start] up to, not including, [end].
typedef _Found = ({int start, int end, SearchTerm term});

/// Finds places, people, dates, favourites and media types in typed text.
class SearchParser {
  static const _placeClues = {'in', 'at', 'near', 'from', 'to', 'around', 'across', 'through', 'visiting'};
  static const _personClues = {'with', 'and', 'of'};

  /// Words that join a term to what comes after it, or to what came before it.
  static const _joinsAfter = {'of', 'with', 'and', 'from', 'in', 'at', 'during', 'or', 'taken', 'showing'};
  static const _joinsBefore = {
    ..._placeClues, ..._personClues, 'on', 'during', 'by', 'the', 'my', 'or', 'taken', 'for', 'all', //
  };

  /// Words that say nothing of what a photo shows once a place or date is known.
  static const _filler = {
    ..._joinsBefore, 'a', 'our', 'trip', 'trips', 'holiday', 'holidays', 'vacation', 'visit', 'travel', 'travels', //
    'when', 'we', 'i', 'was', 'were', 'went', 'that', 'time', //
  };

  static const _favourites = {'favourite', 'favourites', 'favorite', 'favorites', 'faves', 'favs'};
  static const _photos = {'photos', 'pictures', 'pics', 'images'};
  static const _photo = {'photo', 'picture', 'pic', 'image'};
  static const _videos = {'videos', 'clips'};
  static const _video = {'video'};

  final SearchNames _names;

  const SearchParser(this._names);

  /// [dismissed] holds the words of terms that were removed by hand, which stay as words.
  ParsedSearch parse(String text, {required DateTime now, Set<String> dismissed = const {}}) {
    final words = wordsOf(text);
    final kept = _dismissedIn(words, dismissed);
    final dates = DateReader([for (final word in words) word.plain], now);
    final found = <_Found>[];
    for (var i = 0; i < words.length;) {
      final next = _termAt(text, words, i, dates);
      if (next == null || [for (var j = i; j < next.end; j++) j].any(kept.contains)) {
        i++;
        continue;
      }
      found.add(next);
      i = next.end;
    }

    // Asking for photos and videos is asking for everything.
    if (found.map((f) => f.term).whereType<MediaTerm>().map((term) => term.isVideo).toSet().length > 1) {
      final all = found.where((f) => f.term is MediaTerm).toList();
      found.removeWhere((f) => f.term is MediaTerm);
      return _result(text, words, found, dropped: all);
    }
    return _result(text, words, found);
  }

  ParsedSearch _result(String text, List<TypedWord> words, List<_Found> found, {List<_Found> dropped = const []}) {
    if (found.isEmpty && dropped.isEmpty) {
      return ParsedSearch.plain(text);
    }
    final leftover = _without(text, words, [...found, ...dropped]);
    return ParsedSearch(
      text: text,
      terms: [for (final f in found) f.term],
      leftover: wordsOf(leftover).every((word) => _filler.contains(word.plain)) ? '' : leftover,
      without: (isSettled) => _without(text, words, [...dropped, ...found.where((f) => isSettled(f.term))]),
    );
  }

  Set<int> _dismissedIn(List<TypedWord> words, Set<String> dismissed) {
    final kept = <int>{};
    for (final term in dismissed) {
      final length = wordsOf(term).length;
      for (var i = 0; i + length <= words.length; i++) {
        if (_join(words, i, i + length) == nameKey(term)) {
          kept.addAll([for (var j = i; j < i + length; j++) j]);
        }
      }
    }
    return kept;
  }

  static String _join(List<TypedWord> words, int start, int end) =>
      words.sublist(start, end).map((word) => word.plain).join(' ');

  _Found? _termAt(String text, List<TypedWord> words, int start, DateReader dates) {
    _Found found(int end, SearchTerm Function(String words) termOf) =>
        (start: start, end: end, term: termOf(text.substring(words[start].start, words[end - 1].end)));

    final date = dates.read(start);
    final dateEnd = date == null ? 0 : start + date.length;
    for (var end = math.min(words.length, start + _names.longest); end > start && end >= dateEnd; end--) {
      final name = _nameAt(text, words, start, end);
      if (name != null && (end > dateEnd || (name is PersonTerm && _follows(words, start, _personClues)))) {
        return (start: start, end: end, term: name);
      }
    }
    if (date != null) {
      return found(dateEnd, (typed) => DateTerm(words: typed, label: typed, rule: date.rule));
    }

    final word = words[start].plain;
    if (_favourites.contains(word)) {
      return found(start + 1, (typed) => FavouriteTerm(words: typed, label: typed));
    }
    final endsOrJoins = start == words.length - 1 || _joinsAfter.contains(words[start + 1].plain);
    final isVideo = _videos.contains(word) || (_video.contains(word) && endsOrJoins);
    final isPhoto = _photos.contains(word) || (_photo.contains(word) && endsOrJoins);
    return isVideo || isPhoto
        ? found(start + 1, (typed) => MediaTerm(words: typed, label: typed, isVideo: isVideo))
        : null;
  }

  static bool _follows(List<TypedWord> words, int index, Set<String> clues) =>
      index > 0 && clues.contains(words[index - 1].plain);

  SearchTerm? _nameAt(String text, List<TypedWord> words, int start, int end) {
    final key = _join(words, start, end);
    final meanings = _names[key];
    if (meanings == null || (capitalsOnly.contains(key) && !words[start].isCapitals)) {
      return null;
    }

    final typed = text.substring(words[start].start, words[end - 1].end);
    final (place, person) = (meanings.placeTerm(typed), meanings.personTerm(typed));
    final placeClue = _follows(words, start, _placeClues);
    final personClue = _follows(words, start, _personClues);
    if (plainWords.contains(key) || isMonthOrSeason(key)) {
      final isAlone = words.length == end - start;
      return place != null && (isAlone || placeClue || _placeStartsAt(words, end))
          ? place
          : person != null && (isAlone || personClue)
          ? person
          : null;
    }

    final personFirst = personClue || (meanings.countries.isEmpty && !placeClue);
    return personFirst ? person ?? place : place ?? person;
  }

  /// Whether a place follows, as in "Nice, France".
  bool _placeStartsAt(List<TypedWord> words, int start) {
    for (var end = math.min(words.length, start + _names.longest); end > start; end--) {
      final key = _join(words, start, end);
      if (!plainWords.contains(key) && _names[key]?.placeTerm(key) != null) {
        return true;
      }
    }
    return false;
  }

  /// The words of [text] outside [removed], less those that only joined them to it.
  static String _without(String text, List<TypedWord> words, List<_Found> removed) {
    final ordered = removed.toList()..sort((a, b) => a.start - b.start);
    final parts = <String>[];
    var start = 0;
    for (final (:start, :end)
        in [for (final f in ordered) (start: f.start, end: f.end), (start: words.length, end: words.length)].map((gap) {
          final part = (start: start, end: gap.start);
          start = gap.end;
          return part;
        }).toList()) {
      var (from, to) = (start, end);
      if (to < words.length) {
        while (to > from && _joinsBefore.contains(words[to - 1].plain)) {
          to--;
        }
      }
      if (from > 0) {
        while (from < to && _joinsAfter.contains(words[from].plain)) {
          from++;
        }
      }
      if (from < to) {
        parts.add(
          text.substring(from == 0 ? 0 : words[from].start, to == words.length ? text.length : words[to - 1].end),
        );
      }
    }
    return parts.join(' ').trim();
  }
}
