/// A phone contact with a full birthday.
typedef BirthdayContact = ({String reference, String name, DateTime birthday});

/// A person's lasting link to a phone contact.
///
/// [birthday] is the contact's birthday as last dealt with, whether the person took it or kept a typed one instead.
typedef ContactLink = ({String personId, BirthdayContact contact});

/// A contact's birthday that would replace a birth date the link did not set, so it needs asking about.
typedef BirthdayConflict = ({String personId, DateTime typed, BirthdayContact contact});

extension BirthdayDate on DateTime {
  bool isSameDate(DateTime? other) => other != null && year == other.year && month == other.month && day == other.day;
}
