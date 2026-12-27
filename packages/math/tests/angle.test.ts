import { radiansBetweenAngles } from "../src/angle";

import type { Radians } from "../src/types";

describe("radiansBetweenAngles", () => {
  const between = (angle: number, min: number, max: number) =>
    radiansBetweenAngles(angle as Radians, min as Radians, max as Radians);

  const quarterTurn = Math.PI / 2;
  const fullTurn = 2 * Math.PI;

  describe("equal bounds (issue #12656)", () => {
    it("includes the matching direction", () => {
      expect(between(quarterTurn, quarterTurn, quarterTurn)).toBe(true);
    });

    it("excludes a direction below the bound", () => {
      expect(between(0, quarterTurn, quarterTurn)).toBe(false);
    });

    it("excludes a direction above the bound", () => {
      expect(between(Math.PI, quarterTurn, quarterTurn)).toBe(false);
    });

    it("includes zero when both bounds are zero", () => {
      expect(between(0, 0, 0)).toBe(true);
    });

    it("excludes other directions when both bounds are zero", () => {
      expect(between(Math.PI, 0, 0)).toBe(false);
    });
  });

  describe("existing interval behavior", () => {
    it("checks membership in a non-wrapping interval", () => {
      expect(between(quarterTurn, 1, 2)).toBe(true);
      expect(between(0, 1, 2)).toBe(false);
    });

    it("checks membership on both sides of zero in a wrapped interval", () => {
      expect(between(0, 5, 1)).toBe(true);
      expect(between(6, 5, 1)).toBe(true);
      expect(between(Math.PI, 5, 1)).toBe(false);
    });

    it("includes both endpoints of ordinary and wrapped intervals", () => {
      expect(between(1, 1, 2)).toBe(true);
      expect(between(2, 1, 2)).toBe(true);
      expect(between(5, 5, 1)).toBe(true);
      expect(between(1, 5, 1)).toBe(true);
    });

    it("normalizes negative angles and bounds", () => {
      expect(between(-quarterTurn, -2, -1)).toBe(true);
      expect(between(quarterTurn, -2, -1)).toBe(false);
    });

    it("normalizes angles greater than a full turn", () => {
      expect(between(fullTurn + quarterTurn, 1, 2)).toBe(true);
      expect(between(fullTurn + Math.PI, 1, 2)).toBe(false);
    });

    it("includes every sampled direction in an explicit zero-to-full-turn interval", () => {
      expect(between(0, 0, fullTurn)).toBe(true);
      expect(between(quarterTurn, 0, fullTurn)).toBe(true);
      expect(between(Math.PI, 0, fullTurn)).toBe(true);
      expect(between(-quarterTurn, 0, fullTurn)).toBe(true);
    });
  });

  describe("numerical edge cases", () => {
    it("matches a whole-turn offset of the zero direction", () => {
      expect(between(fullTurn, 0, 0)).toBe(true);
      expect(between(-fullTurn, 0, 0)).toBe(true);
    });

    it("matches zero after cancellation roundoff from either side", () => {
      // The mathematical result is zero, but binary addition leaves a residue.
      const residue = 0.1 + 0.2 - 0.3;
      expect(between(residue, 0, 0)).toBe(true);
      expect(between(-residue, 0, 0)).toBe(true);
    });

    it("rejects angles outside the roundoff tolerance across zero", () => {
      expect(between(fullTurn - 4 * Number.EPSILON, 0, 0)).toBe(true);
      expect(between(fullTurn - 16 * Number.EPSILON, 0, 0)).toBe(false);
    });

    it("keeps a narrow interval with distinct representable bounds", () => {
      // Number.EPSILON is the spacing between 1 and the next representable number.
      const step = Number.EPSILON;
      expect(between(1 + step, 1, 1 + 2 * step)).toBe(true);
      expect(between(1 + 3 * step, 1, 1 + 2 * step)).toBe(false);
    });
  });
});
