import { describe, expect, it } from 'vitest';
import { chromaticityOf, relativeWhiteBalance, temperatureTintOf } from './white-balance.js';

describe('Lightroom temperature and tint', () => {
  it("puts D65's white near 6500 K", () => {
    // CIE D65 is 6504 K on the daylight locus, a little off the Planckian one Lightroom measures from.
    const { temperature } = temperatureTintOf({ x: 0.312_71, y: 0.329_02 });
    expect(temperature).toBeGreaterThan(6400);
    expect(temperature).toBeLessThan(6600);
  });

  it.each([
    [2850, 0],
    [5000, 10],
    [7500, -20],
  ])('turns %i K, tint %i into a white point and back', (temperature, tint) => {
    const back = temperatureTintOf(chromaticityOf({ temperature, tint }));
    expect(back.temperature).toBeCloseTo(temperature, -1);
    expect(back.tint).toBeCloseTo(tint, 1);
  });

  it('moves the edit by the same mireds Lightroom moves from the as-shot white', () => {
    const asShot = chromaticityOf({ temperature: 5000, tint: 0 });
    // 5000 K → 4000 K is +50 mired; from 6504 K that is about 4917 K.
    const { temperature, tint } = relativeWhiteBalance(asShot, { temperature: 4000, tint: 0 });
    expect(temperature).toBeCloseTo(1e6 / (1e6 / 6504 + 50), -1);
    expect(tint).toBeCloseTo(0, 1);
  });

  it("scales Lightroom's tint (−3000 × Δuv) to the edit's (10⁴ × Δuv)", () => {
    const asShot = chromaticityOf({ temperature: 5000, tint: 0 });
    expect(relativeWhiteBalance(asShot, { temperature: 5000, tint: 30 }).tint).toBeCloseTo(100, 0);
  });
});
