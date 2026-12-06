import { describe, expect, it } from 'vitest';
import { makerSlug } from './maker.js';

describe('makerSlug', () => {
  it('lower-cases and joins words with single hyphens', () => {
    expect(makerSlug('Acme Film Works')).toBe('acme-film-works');
  });

  it('turns runs of other characters into one hyphen and trims them from the ends', () => {
    expect(makerSlug('  Fōto & Co. (Ltd) ')).toBe('f-to-co-ltd');
  });

  it('keeps digits', () => {
    expect(makerSlug('AR-5')).toBe('ar-5');
  });
});
