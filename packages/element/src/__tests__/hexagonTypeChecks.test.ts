import {
  canChangeRoundness,
  hasBackground,
  hasFillStyle,
  hasRoughness,
  hasStrokeColor,
  hasStrokeStyle,
  hasStrokeWidth,
} from "../comparisons";
import { newElement } from "../newElement";
import {
  isBindableElement,
  isEligibleFrameChildType,
  isExcalidrawElement,
} from "../typeChecks";

describe("hexagon type predicates", () => {
  const hexagon = newElement({
    type: "hexagon",
    x: 0,
    y: 0,
    width: 100,
    height: 50,
  });

  it("is a valid excalidraw element and frame child", () => {
    expect(isExcalidrawElement(hexagon)).toBe(true);
    expect(isEligibleFrameChildType("hexagon")).toBe(true);
  });

  it("supports style properties", () => {
    expect(hasBackground("hexagon")).toBe(true);
    expect(hasFillStyle("hexagon")).toBe(true);
    expect(hasStrokeColor("hexagon")).toBe(true);
    expect(hasStrokeWidth("hexagon")).toBe(true);
    expect(hasStrokeStyle("hexagon")).toBe(true);
    expect(hasRoughness("hexagon")).toBe(true);
  });

  it("has no roundness and is not bindable", () => {
    expect(canChangeRoundness("hexagon")).toBe(false);
    expect(isBindableElement(hexagon)).toBe(false);
  });
});
