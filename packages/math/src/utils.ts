export const PRECISION = 10e-5;

export const clamp = (value: number, min: number, max: number) => {
  return Math.min(Math.max(value, min), max);
};

export const round = (
  value: number,
  precision: number,
  func: "round" | "floor" | "ceil" = "round",
) => {
  const multiplier = Math.pow(10, precision);

  // The epsilon corrects values that land just below a rounding boundary
  // after the multiplication (e.g. 1.005 at precision 2), but it must only
  // be applied in round mode: in ceil mode it pushes a value that sits
  // exactly on the grid over the next boundary (ceil(1.25 + EPSILON) is
  // 1.26), and the same holds for floor on the way down. Floor and ceil
  // misround only on values the multiplication itself perturbs, which the
  // epsilon cannot fix anyway.
  const corrected = func === "round" ? value + Number.EPSILON : value;

  return Math[func](corrected * multiplier) / multiplier;
};

export const roundToStep = (
  value: number,
  step: number,
  func: "round" | "floor" | "ceil" = "round",
): number => {
  const factor = 1 / step;
  return Math[func](value * factor) / factor;
};

export const average = (a: number, b: number) => (a + b) / 2;

export const isFiniteNumber = (value: any): value is number => {
  return typeof value === "number" && Number.isFinite(value);
};

export const isCloseTo = (a: number, b: number, precision = PRECISION) =>
  Math.abs(a - b) < precision;
