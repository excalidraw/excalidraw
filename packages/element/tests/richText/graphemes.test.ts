import {
  getGraphemeBoundaries,
  snapToGrapheme,
} from "../../src/richText/graphemes";

const FAMILY = "\u{1F468}‍\u{1F469}‍\u{1F467}"; // ZWJ sequence
const E_ACUTE = "é"; // combining mark

describe("graphemes", () => {
  it("returns cluster boundaries including both ends", () => {
    const text = `a${FAMILY}${E_ACUTE}\n中`;
    expect(getGraphemeBoundaries(text)).toEqual([
      0,
      1,
      1 + FAMILY.length,
      1 + FAMILY.length + 2,
      1 + FAMILY.length + 3,
      text.length,
    ]);
    expect(getGraphemeBoundaries("")).toEqual([0]);
  });

  it("memoizes the last string", () => {
    const first = getGraphemeBoundaries("abc");
    expect(getGraphemeBoundaries("abc")).toBe(first);
    getGraphemeBoundaries("abcd");
    expect(getGraphemeBoundaries("abc")).not.toBe(first);
  });

  it("snaps inside a cluster in the given direction", () => {
    const text = `a${FAMILY}b`;
    const familyEnd = 1 + FAMILY.length;
    expect(snapToGrapheme(text, 1, "forward")).toBe(1);
    expect(snapToGrapheme(text, 3, "forward")).toBe(familyEnd);
    expect(snapToGrapheme(text, 3, "backward")).toBe(1);
    expect(snapToGrapheme(text, familyEnd, "backward")).toBe(familyEnd);
    expect(snapToGrapheme(text, -5, "backward")).toBe(0);
    expect(snapToGrapheme(text, 99, "forward")).toBe(text.length);
    expect(snapToGrapheme(E_ACUTE, 1, "forward")).toBe(2);
    expect(snapToGrapheme(E_ACUTE, 1, "backward")).toBe(0);
  });
});
