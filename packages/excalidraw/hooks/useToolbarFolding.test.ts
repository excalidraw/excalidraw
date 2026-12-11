import { getFoldedTools, getToolbarFoldCount } from "./useToolbarFolding";

describe("getFoldedTools", () => {
  it("folds lower priorities first, breaking ties from the end of the toolbar", () => {
    expect(getFoldedTools(0)).toEqual([]);
    expect(getFoldedTools(1)).toEqual(["stickynote"]);
    expect(getFoldedTools(2)).toEqual(["diamond", "stickynote"]);
    expect(getFoldedTools(3)).toEqual(["diamond", "line", "stickynote"]);
  });

  it("keeps the menu in toolbar order as more tools fold", () => {
    expect(getFoldedTools(9)).toEqual([
      "rectangle",
      "diamond",
      "ellipse",
      "arrow",
      "line",
      "freedraw",
      "text",
      "stickynote",
      "eraser",
    ]);
  });
});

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
    expect(count(514 - 9 * 38)).toBe(9);
    expect(count(10)).toBe(9);
  });
});
