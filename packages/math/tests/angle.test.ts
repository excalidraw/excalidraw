import { radiansBetweenAngles } from "../src/angle";

import type { Radians } from "../src/types";

const rad = (n: number) => n as Radians;

describe("radiansBetweenAngles", () => {
  describe("non-wrapping range", () => {
    const min = rad(Math.PI / 4); // 45deg
    const max = rad(Math.PI / 2); // 90deg

    it("returns true for angles inside the range", () => {
      expect(radiansBetweenAngles(rad(Math.PI / 3), min, max)).toBe(true);
    });

    it("returns true for the exact bounds", () => {
      expect(radiansBetweenAngles(min, min, max)).toBe(true);
      expect(radiansBetweenAngles(max, min, max)).toBe(true);
    });

    it("returns false for angles outside the range", () => {
      expect(radiansBetweenAngles(rad(0), min, max)).toBe(false);
      expect(radiansBetweenAngles(rad(Math.PI), min, max)).toBe(false);
    });
  });

  describe("range wrapping around 0", () => {
    const min = rad((3 * Math.PI) / 2); // 270deg
    const max = rad(Math.PI / 2); // 90deg

    it("returns true on both sides of 0", () => {
      expect(radiansBetweenAngles(rad(0), min, max)).toBe(true);
      expect(radiansBetweenAngles(rad(Math.PI / 4), min, max)).toBe(true);
      expect(radiansBetweenAngles(rad(-Math.PI / 4), min, max)).toBe(true);
      expect(radiansBetweenAngles(rad((7 * Math.PI) / 4), min, max)).toBe(true);
    });

    it("returns false for angles in the excluded half", () => {
      expect(radiansBetweenAngles(rad(Math.PI), min, max)).toBe(false);
      expect(radiansBetweenAngles(rad((3 * Math.PI) / 4), min, max)).toBe(
        false,
      );
    });
  });

  describe("degenerate range (min === max)", () => {
    // https://github.com/excalidraw/excalidraw/issues/12656
    const angle = rad(Math.PI / 2);

    it("returns true only for the single angle in the range", () => {
      expect(radiansBetweenAngles(angle, angle, angle)).toBe(true);
    });

    it("returns false for every other angle", () => {
      expect(radiansBetweenAngles(rad(0), angle, angle)).toBe(false);
      expect(radiansBetweenAngles(rad(Math.PI), angle, angle)).toBe(false);
      expect(radiansBetweenAngles(rad(0.4), angle, angle)).toBe(false);
    });

    it("treats angles that differ only within floating point error as equal", () => {
      const nearlyEqual = rad((Math.PI / 2 + 1e-9) as number);
      expect(radiansBetweenAngles(nearlyEqual, angle, angle)).toBe(true);
      expect(radiansBetweenAngles(rad(0.1), angle, angle)).toBe(false);
    });

    it("returns false for angles that normalize to the same value", () => {
      const zero = rad((2 * Math.PI) as number);
      expect(radiansBetweenAngles(rad(0.1), zero, zero)).toBe(false);
    });
  });

  describe("unnormalized inputs", () => {
    const min = rad(Math.PI / 4);
    const max = rad(Math.PI / 2);

    it("normalizes the tested angle", () => {
      expect(
        radiansBetweenAngles(rad(Math.PI / 3 + 2 * Math.PI), min, max),
      ).toBe(true);
      expect(
        radiansBetweenAngles(rad(Math.PI / 3 - 2 * Math.PI), min, max),
      ).toBe(true);
    });

    it("normalizes the given bounds", () => {
      expect(
        radiansBetweenAngles(
          rad(Math.PI / 3),
          rad(min - 2 * Math.PI),
          rad(max + 2 * Math.PI),
        ),
      ).toBe(true);
    });
  });
});
