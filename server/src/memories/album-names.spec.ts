import { readAlbumName } from 'src/memories/album-names.js';

const read = (name: string, places: string[] = []) => readAlbumName(name, [2022], places);

describe(readAlbumName.name, () => {
  it.each([
    ['Lantern Fair 2022', 'Lantern Fair'],
    ['2022 Lantern Fair', 'Lantern Fair'],
    ['Lantern Fair (2022)', 'Lantern Fair'],
    ['Lantern Fair - 17 September 2022', 'Lantern Fair'],
    ['Lantern Fair, Sept 17th, 2022', 'Lantern Fair'],
    ['2022-09-17 Lantern Fair', 'Lantern Fair'],
    ['Lantern Fair 17/09/22', 'Lantern Fair'],
    ['Lantern Fair ’22', 'Lantern Fair'],
    ['Lantern Fair 22', 'Lantern Fair'],
    ['Lantern Fair 2022/23', 'Lantern Fair'],
    ['  Lantern   Fair ', 'Lantern Fair'],
    ['24 Hours of Rye 2022', '24 Hours of Rye'],
    ['Class of 2005 reunion', 'Class of 2005 reunion'],
  ])('should title %s without its year', (name, title) => {
    expect(read(name)).toEqual(expect.objectContaining({ title }));
  });

  it.each([
    ['Lantern Fair 2022', 'lantern fair'],
    ['The 91st Lantern-Fair', 'Lantern Fair'],
    ['Lantern Fair #12', 'Lantern Fair'],
    ['Lantern Fair vol. 3', 'Lantern Fair'],
    ['Lantern Fair XIV', 'Lantern Fair'],
    ['Fête & Fair', 'Fete and fair'],
  ])('should see %s and %s as the same event', (a, b) => {
    expect(read(a)!.key).toBe(read(b)!.key);
  });

  it.each([
    ['Lantern Fair', 'Lantern Market'],
    ['24 Hours of Rye', '12 Hours of Rye'],
    ['Formula 1', 'Formula 2'],
  ])('should keep %s and %s apart', (a, b) => {
    expect(read(a)!.key).not.toBe(read(b)!.key);
  });

  it.each([
    '',
    ' '.repeat(3),
    '2022',
    '17/09/2022',
    '17th September',
    'Untitled Album',
    'untitled',
    'Unnamed Album',
    'Namnlös',
    'Camera Roll',
  ])('should not read a name in "%s"', (name) => {
    expect(read(name)).toBeUndefined();
  });

  it.each(['Porto', 'Porto 2022', 'Weekend in Porto', 'Portugal road trip', 'Summer holiday', 'Three days in Porto'])(
    'should take %s for a trip',
    (name) => {
      expect(read(name, ['Porto', 'Portugal'])).toBeUndefined();
    },
  );

  it('should keep an event named after its town', () => {
    expect(read('Porto Lantern Fair', ['Porto'])).toEqual(expect.objectContaining({ title: 'Porto Lantern Fair' }));
  });
});
