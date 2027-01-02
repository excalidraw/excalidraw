import { MIME_TYPES } from "@excalidraw/common";

import { shouldInvertImageInDarkMode } from "../src/image";

describe("shouldInvertImageInDarkMode", () => {
  it.each([
    { mimeType: MIME_TYPES.svg, expected: true },
    { mimeType: MIME_TYPES.png, expected: false },
    { mimeType: MIME_TYPES.jpg, expected: false },
    { mimeType: undefined, expected: false },
  ])(
    "preserves the default behavior for $mimeType",
    ({ mimeType, expected }) => {
      expect(shouldInvertImageInDarkMode(undefined, mimeType)).toBe(expected);
    },
  );

  it.each([
    { mimeType: MIME_TYPES.svg, expected: true },
    { mimeType: MIME_TYPES.png, expected: false },
    { mimeType: MIME_TYPES.jpg, expected: false },
  ])("restores automatic inversion for $mimeType", ({ mimeType, expected }) => {
    expect(shouldInvertImageInDarkMode(null, mimeType)).toBe(expected);
  });

  it.each([MIME_TYPES.svg, MIME_TYPES.png, MIME_TYPES.jpg])(
    "inverts %s when explicitly enabled",
    (mimeType) => {
      expect(shouldInvertImageInDarkMode(true, mimeType)).toBe(true);
    },
  );

  it.each([MIME_TYPES.svg, MIME_TYPES.png, MIME_TYPES.jpg])(
    "preserves original colors for %s when explicitly disabled",
    (mimeType) => {
      expect(shouldInvertImageInDarkMode(false, mimeType)).toBe(false);
    },
  );
});
