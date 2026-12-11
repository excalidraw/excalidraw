import { getToolbarFoldCount, TOOLBAR_FOLD_ORDER } from "./useToolbarFolding";

describe("getToolbarFoldCount", () => {
  // unfolded toolbar: 514px, each folded tool frees 38px
  const count = (availableWidth: number) =>
    getToolbarFoldCount(514, 38, availableWidth);

  it("folds nothing while the toolbar fits", () => {
    expect(count(800)).toBe(0);
    expect(count(514)).toBe(0);
    // sub-pixel rounding doesn't fold a tool
    expect(count(513.6)).toBe(0);
  });

  it("folds as many tools as needed to fit", () => {
    expect(count(513)).toBe(1);
    expect(count(476)).toBe(1);
    expect(count(475)).toBe(2);
    expect(count(400)).toBe(3);
  });

  it("folds at most every foldable tool", () => {
    expect(count(514 - 9 * 38)).toBe(TOOLBAR_FOLD_ORDER.length);
    expect(count(10)).toBe(TOOLBAR_FOLD_ORDER.length);
  });
});
