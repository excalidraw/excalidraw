import { degreesToRadians, radiansBetweenAngles } from "../src/angle";
import { PRECISION } from "../src/utils";

import type { Degrees, Radians } from "../src/types";

describe("radiansBetweenAngles", () => {
  it("returns true when the angle matches equal endpoints", () => {
    const angle = degreesToRadians(90 as Degrees);

    expect(radiansBetweenAngles(angle, angle, angle)).toBe(true);
  });

  it("returns false when the angle differs from equal endpoints", () => {
    const angle = degreesToRadians(0 as Degrees);
    const endpoint = degreesToRadians(90 as Degrees);

    expect(radiansBetweenAngles(angle, endpoint, endpoint)).toBe(false);
  });

  it("matches angles within PRECISION across the zero boundary", () => {
    const zero = 0 as Radians;
    const angle = (2 * Math.PI - PRECISION / 2) as Radians;

    expect(radiansBetweenAngles(angle, zero, zero)).toBe(true);
  });

  it("rejects angles outside PRECISION across the zero boundary", () => {
    const zero = 0 as Radians;
    const angle = (2 * Math.PI - PRECISION * 2) as Radians;

    expect(radiansBetweenAngles(angle, zero, zero)).toBe(false);
  });
});
