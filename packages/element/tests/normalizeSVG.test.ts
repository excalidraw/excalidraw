import { MIME_TYPES, SVG_NS } from "@excalidraw/common";

import { normalizeSVG } from "../src/image";

const getSize = (attributes: string) => {
  const svg = new DOMParser().parseFromString(
    normalizeSVG(`<svg xmlns="${SVG_NS}" ${attributes} />`),
    MIME_TYPES.svg,
  ).documentElement;

  return [svg.getAttribute("width"), svg.getAttribute("height")];
};

describe("normalizeSVG", () => {
  it.each([
    "0 -20 320 80",
    "-0.5 0.25 320 80",
    "0,0,320,80",
    "0, 0  320 , 80",
    "0 0 3.2e2 8E+1",
    ".5 -.25 320 8e1",
  ])("uses the dimensions from viewBox %s", (viewBox) => {
    expect(getSize(`viewBox="${viewBox}"`)).toEqual(["320", "80"]);
  });

  it("preserves fractional dimensions when replacing relative sizes", () => {
    expect(
      getSize('width="100%" height="auto" viewBox="0 0 209.761 162.085"'),
    ).toEqual(["209.761", "162.085"]);
  });

  it("keeps explicit dimensions", () => {
    expect(getSize('width="64" height="16" viewBox="0 -20 320 80"')).toEqual([
      "64",
      "16",
    ]);
  });

  it("keeps the known dimension without a viewBox", () => {
    expect(getSize('width="64"')).toEqual(["64", "50"]);
  });

  it.each([
    ['width="64" viewBox="0 0 320 80"', "64", "16"],
    ['width="64" viewBox="0,0,320,80"', "64", "16"],
    ['height="16" viewBox="0 -20 320 80"', "64", "16"],
    ['width="auto" height="16px" viewBox="0 0 320 80"', "64px", "16px"],
    ['width="2cm" height="100%" viewBox="0 0 320 80"', "2cm", "0.5cm"],
    ['width="64" viewBox="0 0 0 80"', "64", "50"],
    ['height="16" viewBox="0 0 320 0"', "50", "16"],
    ['width="64" viewBox="0 0 1 1e308"', "64", "50"],
  ])("preserves the specified dimension for %s", (attrs, width, height) => {
    expect(getSize(attrs)).toEqual([width, height]);
  });

  it.each([
    "0 0 0 0",
    "0,0,0,80",
    "0 -20 320 0",
    "0 0 320 80px",
    "0 0 320 80 1",
    "0 0 -320 80",
    "0 0 320",
    "0 0 320 1e999",
    "0,,320,80",
  ])("falls back for an invalid viewBox %s", (viewBox) => {
    expect(getSize(`viewBox="${viewBox}"`)).toEqual(["50", "50"]);
  });
});
