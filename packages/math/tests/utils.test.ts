import { round } from "../src/utils";

describe("round", () => {
  it("preserves zero when rounding up", () => {
    expect(round(0, 0, "ceil")).toBe(0);
  });

  it("preserves integers when rounding up", () => {
    expect(round(1, 0, "ceil")).toBe(1);
  });

  it("preserves values at the requested precision", () => {
    expect(round(1, 2, "ceil")).toBe(1);
  });

  it("handles floating-point multiplication errors", () => {
    expect(round(0.07, 2, "ceil")).toBe(0.07);
  });

  it("rounds positive fractional values up", () => {
    expect(round(1.001, 2, "ceil")).toBe(1.01);
  });

  it("rounds negative fractional values up", () => {
    expect(round(-1.009, 2, "ceil")).toBe(-1);
  });

  it("preserves standard rounding", () => {
    expect(round(1.005, 2)).toBe(1.01);
  });

  it("preserves floor rounding", () => {
    expect(round(1.13, 2, "floor")).toBe(1.13);
  });
});
