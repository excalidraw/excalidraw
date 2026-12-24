import { vi } from "vitest";

import {
  getLockedLinearCursorAlignSize,
  getPerfectElementSize,
} from "../src/sizeHelpers";

const EPSILON_DIGITS = 3;
// Needed so that we can mock the value of constants which is done in
// below tests. In Jest this wasn't needed as global override was possible
// but vite doesn't allow that hence we need to mock
vi.mock(
  "@excalidraw/common",
  //@ts-ignore
  async (importOriginal) => {
    const module: any = await importOriginal();
    return { ...module };
  },
);
describe("getPerfectElementSize", () => {
  it("should return height:0 if `elementType` is line and locked angle is 0", () => {
    const { height, width } = getPerfectElementSize("line", 149, 10);
    expect(width).toBeCloseTo(149, EPSILON_DIGITS);
    expect(height).toBeCloseTo(0, EPSILON_DIGITS);
  });

  it("should return width:0 if `elementType` is line and locked angle is 90 deg (Math.PI/2)", () => {
    const { height, width } = getPerfectElementSize("line", 10, 140);
    expect(width).toBeCloseTo(0, EPSILON_DIGITS);
    expect(height).toBeCloseTo(140, EPSILON_DIGITS);
  });

  it("should return height:0 if `elementType` is arrow and locked angle is 0", () => {
    const { height, width } = getPerfectElementSize("arrow", 200, 20);
    expect(width).toBeCloseTo(200, EPSILON_DIGITS);
    expect(height).toBeCloseTo(0, EPSILON_DIGITS);
  });
  it("should return width:0 if `elementType` is arrow and locked angle is 90 deg (Math.PI/2)", () => {
    const { height, width } = getPerfectElementSize("arrow", 10, 100);
    expect(width).toBeCloseTo(0, EPSILON_DIGITS);
    expect(height).toBeCloseTo(100, EPSILON_DIGITS);
  });

  it("should return adjust height to be width * tan(locked angle)", () => {
    const { height, width } = getPerfectElementSize("arrow", 120, 185);
    expect(width).toBeCloseTo(120, EPSILON_DIGITS);
    expect(height).toBeCloseTo(207.846, EPSILON_DIGITS);
  });

  it("should return height equals to width if locked angle is 45 deg", () => {
    const { height, width } = getPerfectElementSize("arrow", 135, 145);
    expect(width).toBeCloseTo(135, EPSILON_DIGITS);
    expect(height).toBeCloseTo(135, EPSILON_DIGITS);
  });

  it("should return height:0 and width:0 when width and height are 0", () => {
    const { height, width } = getPerfectElementSize("arrow", 0, 0);
    expect(width).toBeCloseTo(0, EPSILON_DIGITS);
    expect(height).toBeCloseTo(0, EPSILON_DIGITS);
  });
});

describe("getLockedLinearCursorAlignSize", () => {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

  /** angle (in degrees) the line gets locked to when the pointer is at
   * `pointerAngle` degrees from the origin */
  const getLockedAngle = (pointerAngle: number, customAngle?: number) => {
    const { width, height } = getLockedLinearCursorAlignSize(
      0,
      0,
      100 * Math.cos(toRadians(pointerAngle)),
      100 * Math.sin(toRadians(pointerAngle)),
      customAngle === undefined ? undefined : toRadians(customAngle),
    );
    return (Math.atan2(height, width) * 180) / Math.PI;
  };

  it("snaps to the nearest locking angle without a custom angle", () => {
    expect(getLockedAngle(9)).toBeCloseTo(15, EPSILON_DIGITS);
    expect(getLockedAngle(2)).toBeCloseTo(0, EPSILON_DIGITS);
  });

  it("keeps the custom angle when the pointer is close to it", () => {
    expect(getLockedAngle(9, 8)).toBeCloseTo(8, EPSILON_DIGITS);
    expect(getLockedAngle(2, 8)).toBeCloseTo(0, EPSILON_DIGITS);
    expect(getLockedAngle(14, 8)).toBeCloseTo(15, EPSILON_DIGITS);
  });

  // #10575: a line that's almost straight couldn't be snapped straight
  it.each([
    [-1.5, 0, 0],
    [-1.5, -0.5, 0],
    [3, 1, 0],
    [88, 89.5, 90],
    [92, 90.5, 90],
    [-88, -89.5, -90],
    [177, 179, 180],
    [-177, -179, 180],
  ])(
    "snaps a line at %s deg straight when the pointer is at %s deg",
    (customAngle, pointerAngle, expected) => {
      const lockedAngle = getLockedAngle(pointerAngle, customAngle);
      // 180 and -180 deg are the same angle
      expect(Math.abs(lockedAngle) > 179 ? 180 : lockedAngle).toBeCloseTo(
        expected,
        EPSILON_DIGITS,
      );
    },
  );

  it("keeps a custom angle next to a locking angle when the pointer is closer to it", () => {
    expect(getLockedAngle(-1.3, -1.5)).toBeCloseTo(-1.5, EPSILON_DIGITS);
  });
});
