import { randomId } from '#lib/utils/random-id.ts';

const uuidV4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

describe('randomId', () => {
  afterEach(() => {
    // Removes the own property, so the prototype's randomUUID shows through again.
    Reflect.deleteProperty(crypto, 'randomUUID');
  });

  it('makes a version 4 UUID where crypto.randomUUID is missing, as over plain http', () => {
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });

    const ids = [randomId(), randomId()];

    expect(ids[0]).toMatch(uuidV4);
    expect(ids[1]).toMatch(uuidV4);
    expect(ids[0]).not.toBe(ids[1]);
  });
});
