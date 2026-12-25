import 'package:immich_mobile/domain/utils/place_names.dart';

/// One word of typed text.
class TypedWord {
  final String raw;

  /// The word as names are compared, without a possessive "'s".
  final String plain;
  final int start;
  final int end;

  const TypedWord({required this.raw, required this.plain, required this.start, required this.end});

  bool get isPossessive => _possessive.hasMatch(raw);

  bool get isCapitals => raw.toUpperCase() == raw;
}

final _word = RegExp(
  r"\d{4}-\d{2}(?:-\d{2})?(?![\d-])|(?<=\b\d{4})\s?[-–]\s?(?=\d{4}\b)|[\p{L}\p{M}\p{N}'’‘ʻ`.]+",
  unicode: true,
);
final _isoDate = RegExp(r'^\d{4}-');
final _hyphen = RegExp(r'^\s?[-–]\s?$');
final _possessive = RegExp(r"['’]s$", caseSensitive: false);

List<TypedWord> wordsOf(String text) => [
  // The hyphen of "2019-2021" is a word, as "to" would be.
  for (final match in _word.allMatches(text))
    if (_plainWord(match[0]!) case final plain when plain.isNotEmpty)
      TypedWord(raw: match[0]!, plain: plain, start: match.start, end: match.end),
];

String _plainWord(String raw) => _isoDate.hasMatch(raw) || _hyphen.hasMatch(raw)
    ? raw.trim().replaceAll('–', '-')
    : plainName(raw.replaceFirst(_possessive, ''));

/// [typed] without a possessive "'s".
String withoutPossessive(String typed) => typed.replaceFirst(_possessive, '');

/// The words of [name], as text is looked up in it.
String nameKey(String name) => wordsOf(name).map((word) => word.plain).join(' ');
