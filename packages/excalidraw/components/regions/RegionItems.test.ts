import { getBandSideBudget } from "./RegionItems";

describe("getBandSideBudget", () => {
  it("gives each side half the band without a bottom toolbar", () => {
    expect(getBandSideBudget(1408, null)).toBe(704);
  });

  it("gives each side half of what the unfolded toolbar and gaps leave", () => {
    // 1408px band, 542px toolbar, 16px between it and each side
    expect(getBandSideBudget(1408, { size: 542, gap: 16 })).toBe(417);
  });

  it("never goes below zero", () => {
    expect(getBandSideBudget(500, { size: 542, gap: 16 })).toBe(0);
  });
});
