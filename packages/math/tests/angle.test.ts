import { normalizeRadians, radiansBetweenAngles } from "../src/angle";

import type { Radians } from "../src/types";

describe("normalizeRadians", () => {
  it("normalizes negative full turns to zero", () => {
    expect(normalizeRadians((-2 * Math.PI) as Radians)).toBe(0);
    expect(normalizeRadians((-4 * Math.PI) as Radians)).toBe(0);
  });

  it("normalizes positive full turns to zero", () => {
    expect(normalizeRadians((2 * Math.PI) as Radians)).toBe(0);
  });

  it("preserves small positive angles", () => {
    expect(normalizeRadians(1e-16 as Radians)).toBe(1e-16);
  });

  it("normalizes negative angles", () => {
    expect(normalizeRadians((-Math.PI / 2) as Radians)).toBeCloseTo(
      (3 * Math.PI) / 2,
    );
  });
});

describe("radiansBetweenAngles", () => {
  it("treats a negative full turn as zero", () => {
    expect(
      radiansBetweenAngles(
        (-2 * Math.PI) as Radians,
        0 as Radians,
        Math.PI as Radians,
      ),
    ).toBe(true);
  });
});
