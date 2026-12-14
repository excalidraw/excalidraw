import { FONT_FAMILY, getFontString } from "@excalidraw/common";
import {
  applyDrawioBindings,
  convertDrawioPage,
  drawioXmlFromClipboard,
  readDrawioPages,
} from "@excalidraw/drawio";
import { convertToExcalidrawElements, getLineWidth } from "@excalidraw/element";

import type { DrawioReport, MeasureText } from "@excalidraw/drawio";
import type {
  ExcalidrawElementSkeleton,
  RenderEnvironment,
} from "@excalidraw/element";
import type {
  ExcalidrawElement,
  ExcalidrawTextElement,
} from "@excalidraw/element/types";

import { Fonts } from "../fonts/Fonts";

import type { BinaryFiles } from "../types";

export type DrawioPageElements = {
  name: string;
  elements: ExcalidrawElement[];
  files: BinaryFiles;
  report: DrawioReport;
};

type ConvertDrawioOptions = {
  /** the `Fonts` to load the labels' faces with (a fresh one if not given) */
  fonts?: Fonts;
  renderEnvironment?: RenderEnvironment;
  /** the window whose XML parser to use (the editor's `app.ownerWindow`) */
  ownerWindow?: Window & typeof globalThis;
};

/**
 * Every page of a draw.io document (its `<mxfile>` or `<mxGraphModel>`
 * XML) as Excalidraw elements and files.
 */
export const convertDrawio = async (
  xml: string,
  { fonts, renderEnvironment, ownerWindow = window }: ConvertDrawioOptions = {},
): Promise<DrawioPageElements[]> => {
  const pages = readDrawioPages(xml, (text) =>
    new ownerWindow.DOMParser().parseFromString(text, "text/xml"),
  );
  // labels are wrapped and fitted by measuring them, so load the faces
  // covering their characters first
  const text = pages
    .map((page) =>
      new ownerWindow.XMLSerializer().serializeToString(page.model),
    )
    .join("\n");
  await Fonts.loadElementsFonts(
    [FONT_FAMILY.Excalifont, FONT_FAMILY["Comic Shanns"]].map(
      (fontFamily) =>
        ({ type: "text", fontFamily, originalText: text } as const),
    ) as unknown as ExcalidrawTextElement[],
    fonts,
  ).catch(() => undefined);
  const measure: MeasureText = (line, fontSize, family = "Excalifont") =>
    getLineWidth(
      line,
      getFontString({
        fontSize,
        fontFamily:
          FONT_FAMILY[family as keyof typeof FONT_FAMILY] ??
          FONT_FAMILY.Excalifont,
      }),
      renderEnvironment,
    );
  return pages.map((page) => {
    const conversion = convertDrawioPage(page.model, measure);
    return {
      name: page.name,
      elements: applyDrawioBindings(
        convertToExcalidrawElements(
          conversion.skeleton as unknown as ExcalidrawElementSkeleton[],
          { regenerateIds: false, renderEnvironment },
        ),
        conversion.bindings,
      ),
      files: conversion.files as unknown as BinaryFiles,
      report: conversion.report,
    };
  });
};

/** What draw.io's copy put on the clipboard as elements, or null if the text isn't draw.io's. */
export const convertDrawioClipboard = (
  text: string,
  options?: ConvertDrawioOptions,
) => {
  const xml = drawioXmlFromClipboard(text, undefined);
  return xml ? convertDrawio(xml, options) : null;
};
