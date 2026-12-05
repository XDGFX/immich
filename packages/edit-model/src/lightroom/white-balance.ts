// Lightroom's white balance is absolute: a Temperature in kelvin and a Tint, of the light to balance
// away. The edit's is relative to the original's as-shot white (6504 leaves it as shot), so an import
// needs the as-shot white, which both engine hosts report as CIE 1931 xy.
//
// xy to Temperature and Tint follows Adobe's DNG SDK (`dng_temperature.cpp`), which uses Robertson's
// isotemperature lines (Wyszecki and Stiles, table 1(3.11), with the 325 row's u corrected to 0.24792
// as Bruce Lindbloom and colour-science have it) and a tint of −3000 × Δuv.

export type Chromaticity = { x: number; y: number };

/** Robertson's table: reciprocal megakelvin, u, v, and the slope of the isotemperature line. */
const ROBERTSON: readonly [number, number, number, number][] = [
  [0, 0.180_06, 0.263_52, -0.243_41],
  [10, 0.180_66, 0.265_89, -0.254_79],
  [20, 0.181_33, 0.268_46, -0.268_76],
  [30, 0.182_08, 0.271_19, -0.285_39],
  [40, 0.182_93, 0.274_07, -0.304_7],
  [50, 0.183_88, 0.277_09, -0.326_75],
  [60, 0.184_94, 0.280_21, -0.351_56],
  [70, 0.186_11, 0.283_42, -0.379_15],
  [80, 0.187_4, 0.286_68, -0.409_55],
  [90, 0.188_8, 0.289_97, -0.442_78],
  [100, 0.190_32, 0.293_26, -0.478_88],
  [125, 0.194_62, 0.301_41, -0.582_04],
  [150, 0.199_62, 0.309_21, -0.704_71],
  [175, 0.205_25, 0.316_47, -0.849_01],
  [200, 0.211_42, 0.323_12, -1.0182],
  [225, 0.218_07, 0.329_09, -1.2168],
  [250, 0.225_11, 0.334_39, -1.4512],
  [275, 0.232_47, 0.339_04, -1.7298],
  [300, 0.240_1, 0.343_08, -2.0637],
  [325, 0.247_92, 0.346_55, -2.4681],
  [350, 0.255_91, 0.349_51, -2.9641],
  [375, 0.264, 0.352, -3.5814],
  [400, 0.272_18, 0.354_07, -4.3633],
  [425, 0.280_39, 0.355_77, -5.3762],
  [450, 0.288_63, 0.357_14, -6.7262],
  [475, 0.296_85, 0.358_23, -8.5955],
  [500, 0.305_05, 0.359_07, -11.324],
  [525, 0.313_2, 0.359_68, -15.628],
  [550, 0.321_29, 0.360_11, -23.325],
  [575, 0.329_31, 0.360_38, -40.77],
  [600, 0.337_24, 0.360_51, -116.45],
];

const TINT_SCALE = -3000;

/** Lightroom's Temperature (kelvin) and Tint for a white point, as the DNG SDK computes them. */
export const temperatureTintOf = ({ x, y }: Chromaticity): { temperature: number; tint: number } => {
  const u = (2 * x) / (1.5 - x + 6 * y);
  const v = (3 * y) / (1.5 - x + 6 * y);
  let lastDt = 0;
  let lastDu = 0;
  let lastDv = 0;
  for (let index = 1; index <= 30; index++) {
    const [r, tu, tv, slope] = ROBERTSON[index];
    const length = Math.hypot(1, slope);
    let du = 1 / length;
    let dv = slope / length;
    let uu = u - tu;
    let vv = v - tv;
    let dt = -uu * dv + vv * du;
    if (dt <= 0 || index === 30) {
      dt = dt > 0 ? 0 : -dt;
      const f = index === 1 ? 0 : dt / (lastDt + dt);
      const [r0, u0, v0] = ROBERTSON[index - 1];
      const temperature = 1e6 / (r0 * f + r * (1 - f));
      uu = u - (u0 * f + tu * (1 - f));
      vv = v - (v0 * f + tv * (1 - f));
      du = du * (1 - f) + lastDu * f;
      dv = dv * (1 - f) + lastDv * f;
      const norm = Math.hypot(du, dv);
      return { temperature, tint: ((uu * du + vv * dv) / norm) * TINT_SCALE };
    }
    lastDt = dt;
    lastDu = du;
    lastDv = dv;
  }
  throw new Error('unreachable');
};

/** The white point of a Lightroom Temperature and Tint, as the DNG SDK computes it. */
export const chromaticityOf = ({ temperature, tint }: { temperature: number; tint: number }): Chromaticity => {
  const r = 1e6 / temperature;
  const offset = tint / TINT_SCALE;
  for (let index = 0; index <= 29; index++) {
    if (r < ROBERTSON[index + 1][0] || index === 29) {
      const [r0, u0, v0, slope0] = ROBERTSON[index];
      const [r1, u1, v1, slope1] = ROBERTSON[index + 1];
      const f = (r1 - r) / (r1 - r0);
      let u = u0 * f + u1 * (1 - f);
      let v = v0 * f + v1 * (1 - f);
      const length0 = Math.hypot(1, slope0);
      const length1 = Math.hypot(1, slope1);
      let du = (1 / length0) * f + (1 / length1) * (1 - f);
      let dv = (slope0 / length0) * f + (slope1 / length1) * (1 - f);
      const norm = Math.hypot(du, dv);
      du /= norm;
      dv /= norm;
      u += du * offset;
      v += dv * offset;
      return { x: (1.5 * u) / (u - 4 * v + 2), y: v / (u - 4 * v + 2) };
    }
  }
  throw new Error('unreachable');
};

/** The edit's white balance for "as shot": the engine leaves the original's own white alone. */
export const AS_SHOT = { temperature: 6504, tint: 0 } as const;

/**
 * One step of the edit's tint is Δuv 0.0001, one of Lightroom's Δuv 1/3000, with the same sign
 * (positive names a greener light): the edit's ±100 is Lightroom's ±30 (engine/request/README.md).
 */
export const TINT_TO_EDIT = 10_000 / -TINT_SCALE;

/**
 * Lightroom's absolute Temperature and Tint as the edit's relative ones: the move from the as-shot
 * white to Lightroom's, in mireds and in Δuv, made from 6504 K instead. Unclamped; the caller
 * clamps to the edit's range and says so.
 */
export const relativeWhiteBalance = (
  asShot: Chromaticity,
  lightroom: { temperature: number; tint: number },
): { temperature: number; tint: number } => {
  const shot = temperatureTintOf(asShot);
  const mired = 1e6 / lightroom.temperature - 1e6 / shot.temperature;
  return {
    temperature: 1e6 / (1e6 / AS_SHOT.temperature + mired),
    tint: (lightroom.tint - shot.tint) * TINT_TO_EDIT,
  };
};
