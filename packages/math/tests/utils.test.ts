import { round } from "../src/utils";

describe("round", () => {
  it("keeps values that sit exactly on the grid unchanged in ceil mode", () => {
    expect(round(0.5, 1, "ceil")).toBe(0.5);
    expect(round(1.25, 2, "ceil")).toBe(1.25);
    expect(round(5.125, 3, "ceil")).toBe(5.125);
    expect(round(3, 1, "ceil")).toBe(3);
    expect(round(-1.25, 2, "ceil")).toBe(-1.25);
  });

  it("keeps values that sit exactly on the grid unchanged in floor mode", () => {
    expect(round(1.25, 2, "floor")).toBe(1.25);
    expect(round(-1.25, 2, "floor")).toBe(-1.25);
  });

  it("rounds up to the next step in ceil mode when off the grid", () => {
    expect(round(0.51, 1, "ceil")).toBe(0.6);
    expect(round(1.251, 2, "ceil")).toBe(1.26);
  });

  it("keeps the floating-point correction in round mode", () => {
    // 1.005 * 100 lands just below the boundary without the epsilon
    expect(round(1.005, 2)).toBe(1.01);
    expect(round(2.5, 0)).toBe(3);
    expect(round(1.25, 2)).toBe(1.25);
  });
});
