import { round } from "../src/utils";

describe("round", () => {
  test("adds epsilon only in round mode", () => {
    expect(round(1.2, 1, "ceil")).toBe(1.2);
    expect(round(1.2, 1, "floor")).toBe(1.2);
    expect(round(1.2, 1, "round")).toBe(1.2);
  });

  test("preserves normal ceil and floor behavior", () => {
    expect(round(1.21, 1, "ceil")).toBe(1.3);
    expect(round(1.29, 1, "floor")).toBe(1.2);
  });
});
