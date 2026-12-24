import { findAccountHolder } from 'src/memories/account-holder.js';

const people = (...names: string[]) => names.map((name) => ({ personGroupId: name, name, isHidden: false }));

describe('findAccountHolder', () => {
  it.each([
    ['the full name', 'Alice Berg', 'Alice Berg'],
    ['the first name', 'Alice Berg', 'Alice'],
    ['a short form in the account', 'Ali', 'Alice Berg'],
    ['a short form on the person', 'Alice Berg', 'Ali'],
    ['another case and accents', 'ZOË', 'zoe berg'],
    ['a surname shortened to its initial', 'Alice B.', 'Alice Berg'],
    ['a two-letter name in full', 'Bo Berg', 'Bo'],
  ])('should know the user by %s', (_, account, person) => {
    expect(findAccountHolder(account, people(person, 'Carol'))).toBe(person);
  });

  it.each([
    ['nobody matches', 'Alice', ['Bob', 'Carol']],
    ['only two letters are shared', 'Al', ['Alice']],
    ['the names merely start alike', 'Alice', ['Alistair']],
    ['the surnames differ', 'Alice Berg', ['Alice Dahl']],
    ['the account has no name', ' ', ['Alice']],
    ['two people match', 'Ali', ['Alice', 'Alistair']],
    ['two people match, one of them exactly', 'Alice', ['Alice', 'Alice Dahl']],
  ])('should not guess when %s', (_, account, names) => {
    expect(findAccountHolder(account, people(...names))).toBeUndefined();
  });

  it('should count someone once, however many photos they are in', () => {
    expect(findAccountHolder('Alice', [...people('Alice'), ...people('Alice')])).toBe('Alice');
  });

  it('should leave out hidden people', () => {
    const [alice, alicia] = people('Alice', 'Alice Berg');

    expect(findAccountHolder('Alice', [{ ...alice, isHidden: true }])).toBeUndefined();
    expect(findAccountHolder('Alice', [{ ...alice, isHidden: true }, alicia])).toBe('Alice Berg');
  });
});
