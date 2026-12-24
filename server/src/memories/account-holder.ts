import { uniqBy } from 'lodash-es';

type Person = { personGroupId: string; name: string; isHidden: boolean };

/** shorter than this, the start of a first name fits too many people */
const MIN_SHORT_NAME = 3;

const readName = (name: string) => {
  const words = name
    .normalize('NFKD')
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}\s-]/gu, '')
    .split(/\s+/)
    .filter(Boolean);
  return { first: words[0] ?? '', last: words.length > 1 ? words.at(-1)! : '' };
};

const startsAlike = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

const isSameName = (a: string, b: string) => {
  const [one, other] = [readName(a), readName(b)];
  const isFirst =
    one.first === other.first ||
    (Math.min(one.first.length, other.first.length) >= MIN_SHORT_NAME && startsAlike(one.first, other.first));
  return !!one.first && !!other.first && isFirst && startsAlike(one.last, other.last);
};

/** The visible person with the account's name or a short form of it; undefined when none or several fit. */
export const findAccountHolder = (accountName: string, people: Person[]) => {
  const matches = uniqBy(
    people.filter(({ name, isHidden }) => !isHidden && isSameName(accountName, name)),
    ({ personGroupId }) => personGroupId,
  );
  return matches.length === 1 ? matches[0].personGroupId : undefined;
};
