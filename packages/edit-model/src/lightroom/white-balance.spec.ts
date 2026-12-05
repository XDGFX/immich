import { describe, expect, it } from 'vitest';
import { relativeWhiteBalance, temperatureTintOf } from './white-balance.js';

// Expected values are published ones, not this code's: CIE illuminants' chromaticities and
// correlated colour temperatures (CIE 15:2004), their distance from the Planckian locus (Duv), and
// Lightroom's tint as −3000 × Δuv along the isotemperature line (positive for a light greener than
// the locus, which Lightroom balances towards magenta).
const A = { x: 0.447_57, y: 0.407_45 }; // 2856 K, on the locus
const D50 = { x: 0.345_67, y: 0.3585 }; // 5003 K, Duv +0.0033
const D65 = { x: 0.312_71, y: 0.329_02 }; // 6504 K, Duv +0.0032

describe('Lightroom temperature and tint of a white point', () => {
  it.each([
    ['A', A, 2856, 0],
    ['D50', D50, 5003, 3000 * 0.0033],
    ['D65', D65, 6504, 3000 * 0.0032],
  ])('puts illuminant %s at its published temperature and tint', (_, white, kelvin, tint) => {
    const result = temperatureTintOf(white);
    expect(Math.abs(result.temperature - kelvin)).toBeLessThan(3);
    expect(Math.abs(result.tint - tint)).toBeLessThan(0.5);
  });
});

describe('relativeWhiteBalance', () => {
  it('moves from 6504 K by the mireds Lightroom moves from the as-shot white', () => {
    // As shot under illuminant A (2856 K, tint 0); Lightroom set to 3500 K, tint +15:
    // 10⁶/3500 − 10⁶/2856 = −64.43 mired, so 10⁶ / (10⁶/6504 − 64.43) = 11195 K, and the tint
    // +15 × 10⁴/3000 = +50.
    const { temperature, tint } = relativeWhiteBalance(A, { temperature: 3500, tint: 15 });
    expect(Math.abs(temperature - 11_195)).toBeLessThan(10);
    expect(Math.abs(tint - 50)).toBeLessThan(0.5);
  });

  it('leaves the edit as shot when Lightroom names the as-shot white itself', () => {
    const shot = temperatureTintOf(D50);
    const { temperature, tint } = relativeWhiteBalance(D50, shot);
    expect(temperature).toBeCloseTo(6504, 6);
    expect(tint).toBeCloseTo(0, 6);
  });
});
