import {
  applyDarkModeFilter,
  DEFAULT_GRID_DARKNESS,
  GRID_DARKNESS_STEP,
  MAX_GRID_DARKNESS,
  MIN_GRID_DARKNESS,
  THEME,
} from "@excalidraw/common";

import { getNormalizedGridDarkness, stepGridDarkness } from "../scene";

import { getGridLineColors } from "./grid";

const level = (color: string) => parseInt(color.slice(1, 3), 16);

/** WCAG contrast ratio of a grey against white */
const contrastOnWhite = (grey: string) => {
  const channel = level(grey) / 255;
  const luminance =
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  return 1.05 / (luminance + 0.05);
};

describe("grid darkness", () => {
  it("draws the original grid colors by default", () => {
    expect(getGridLineColors(DEFAULT_GRID_DARKNESS, THEME.LIGHT)).toEqual({
      regular: "#e5e5e5",
      bold: "#dddddd",
    });
    expect(getGridLineColors(DEFAULT_GRID_DARKNESS, THEME.DARK)).toEqual({
      regular: applyDarkModeFilter("#e5e5e5"),
      bold: applyDarkModeFilter("#dddddd"),
    });
  });

  it("darkens greys only, bold lines darker than regular ones", () => {
    let previous = getGridLineColors(MIN_GRID_DARKNESS, THEME.LIGHT);
    for (
      let darkness = MIN_GRID_DARKNESS;
      darkness <= MAX_GRID_DARKNESS;
      darkness++
    ) {
      const colors = getGridLineColors(darkness, THEME.LIGHT);
      for (const color of [colors.regular, colors.bold]) {
        expect(color).toMatch(/^#([0-9a-f]{2})\1\1$/);
      }
      expect(level(colors.bold)).toBeLessThan(level(colors.regular));
      expect(level(colors.regular)).toBeLessThanOrEqual(
        level(previous.regular),
      );
      expect(level(colors.bold)).toBeLessThanOrEqual(level(previous.bold));
      previous = colors;
    }
  });

  it("is faintly visible at its lightest and dark grey, not black, at its darkest", () => {
    const lightest = getGridLineColors(MIN_GRID_DARKNESS, THEME.LIGHT);
    expect(contrastOnWhite(lightest.regular)).toBeGreaterThan(1.1);
    const darkest = getGridLineColors(MAX_GRID_DARKNESS, THEME.LIGHT);
    expect(contrastOnWhite(darkest.bold)).toBeGreaterThan(4.5);
    expect(level(darkest.bold)).toBeGreaterThanOrEqual(0x50);
  });

  it("clamps out of range darknesses", () => {
    expect(getGridLineColors(-50, THEME.LIGHT)).toEqual(
      getGridLineColors(MIN_GRID_DARKNESS, THEME.LIGHT),
    );
    expect(getGridLineColors(500, THEME.LIGHT)).toEqual(
      getGridLineColors(MAX_GRID_DARKNESS, THEME.LIGHT),
    );
  });

  it("normalizes and steps darkness within bounds", () => {
    expect(getNormalizedGridDarkness(33.6)).toBe(34);
    expect(getNormalizedGridDarkness(-3)).toBe(MIN_GRID_DARKNESS);
    expect(getNormalizedGridDarkness(1000)).toBe(MAX_GRID_DARKNESS);
    expect(stepGridDarkness(DEFAULT_GRID_DARKNESS, 1)).toBe(
      DEFAULT_GRID_DARKNESS + GRID_DARKNESS_STEP,
    );
    expect(stepGridDarkness(DEFAULT_GRID_DARKNESS, -1)).toBe(
      DEFAULT_GRID_DARKNESS - GRID_DARKNESS_STEP,
    );
    expect(stepGridDarkness(MAX_GRID_DARKNESS - 1, 1)).toBe(MAX_GRID_DARKNESS);
    expect(stepGridDarkness(MIN_GRID_DARKNESS + 1, -1)).toBe(MIN_GRID_DARKNESS);
    expect(stepGridDarkness(MAX_GRID_DARKNESS, 1)).toBe(MAX_GRID_DARKNESS);
    expect(stepGridDarkness(MIN_GRID_DARKNESS, -1)).toBe(MIN_GRID_DARKNESS);
    // an off-level darkness moves to the next level that way
    expect(stepGridDarkness(25, 1)).toBe(30);
    expect(stepGridDarkness(25, -1)).toBe(20);
  });
});
