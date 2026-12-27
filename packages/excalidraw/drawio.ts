import { FONT_FAMILY } from "@excalidraw/common";
import { isTextElement } from "@excalidraw/element";

import type { ExcalidrawElement } from "@excalidraw/element/types";

import type { AppState } from "./types";

/**
 * heuristically checks whether the text may be a draw.io diagram: what
 * draw.io's copy puts on the clipboard (its XML, often URL-encoded) or a
 * `.drawio` file's content
 */
export const isMaybeDrawio = (text: string) =>
  /^\s*(?:<\?xml[^>]*>\s*)?(?:<|%3C)(?:mxGraphModel|mxfile)/i.test(text);

/**
 * The tool defaults for a scene that is nothing but a draw.io software
 * diagram (UML, ER), which `@excalidraw/drawio` draws like code: straight
 * strokes in the code font, at the diagram's most used size. null for any
 * other scene.
 */
export const drawioCodeDefaults = (
  elements: readonly ExcalidrawElement[],
): Pick<
  AppState,
  "currentItemRoughness" | "currentItemFontFamily" | "currentItemFontSize"
> | null => {
  const shapes = elements.filter(
    (element) =>
      !element.isDeleted && !(isTextElement(element) && element.containerId),
  );
  if (
    !shapes.length ||
    !shapes.every((element) => element.customData?.drawio === "code")
  ) {
    return null;
  }
  const sizes = new Map<number, number>();
  for (const element of shapes) {
    if (isTextElement(element)) {
      sizes.set(element.fontSize, (sizes.get(element.fontSize) ?? 0) + 1);
    }
  }
  const [fontSize = 16] = [...sizes].sort((a, b) => b[1] - a[1])[0] ?? [];
  return {
    currentItemRoughness: 0,
    currentItemFontFamily: FONT_FAMILY["Comic Shanns"],
    currentItemFontSize: fontSize,
  };
};

/**
 * Every page of a draw.io document (its `<mxfile>` or `<mxGraphModel>` XML)
 * as Excalidraw elements and files. Loads the converter on first use.
 */
export const convertDrawio = async (
  ...args: Parameters<typeof import("./data/drawio").convertDrawio>
) => (await import("./data/drawio")).convertDrawio(...args);
