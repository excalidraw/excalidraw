import React from "react";

import { IFRAME_DEFAULT_STYLE } from "@excalidraw/common";
import { newIframeElement, ShapeCache } from "@excalidraw/element";

import type { ExcalidrawIframeElement } from "@excalidraw/element/types";

import type { Drawable } from "@excalidraw/sloppy";

import { restoreElements } from "../data/restore";
import { Excalidraw } from "../index";

import { render } from "./test-utils";

const { h } = window;

const createIframe = (
  colors: Pick<ExcalidrawIframeElement, "strokeColor" | "backgroundColor">,
) =>
  newIframeElement({
    type: "iframe",
    x: 0,
    y: 0,
    width: 200,
    height: 100,
    ...colors,
  });

const getDrawnColors = (element: ExcalidrawIframeElement) => {
  const { options } = ShapeCache.generateElementShape(
    element,
    null,
  ) as Drawable;
  return { stroke: options.stroke, fill: options.fill };
};

// #10842: iframes stored both colors as transparent to mean "default style",
// so a transparent stroke picked by the user was drawn black anyway
describe("iframe default style", () => {
  it("creates iframes with the default colors", async () => {
    await render(<Excalidraw />);

    const iframe = h.app.insertIframeElement({
      sceneX: 0,
      sceneY: 0,
      width: 200,
      height: 100,
    });

    expect(iframe).toMatchObject(IFRAME_DEFAULT_STYLE);
  });

  it("draws no border for a transparent stroke", () => {
    const iframe = createIframe({
      strokeColor: "transparent",
      backgroundColor: IFRAME_DEFAULT_STYLE.backgroundColor,
    });

    expect(getDrawnColors(iframe).stroke).toBe("transparent");
  });

  it("draws iframes stored with both colors transparent in the default style", () => {
    const iframe = createIframe({
      strokeColor: "transparent",
      backgroundColor: "transparent",
    });

    expect(getDrawnColors(iframe)).toEqual({
      stroke: IFRAME_DEFAULT_STYLE.strokeColor,
      fill: IFRAME_DEFAULT_STYLE.backgroundColor,
    });
  });

  it("stores the default colors when restoring iframes with both colors transparent", () => {
    const [restored] = restoreElements(
      [
        createIframe({
          strokeColor: "transparent",
          backgroundColor: "transparent",
        }),
      ],
      null,
    );

    expect(restored).toMatchObject(IFRAME_DEFAULT_STYLE);
  });

  it("keeps colors picked by the user when restoring iframes", () => {
    const [noBorder, red] = restoreElements(
      [
        createIframe({
          strokeColor: "transparent",
          backgroundColor: "#d0bfff",
        }),
        createIframe({
          strokeColor: "#e03131",
          backgroundColor: "transparent",
        }),
      ],
      null,
    );

    expect(noBorder).toMatchObject({
      strokeColor: "transparent",
      backgroundColor: "#d0bfff",
    });
    expect(red).toMatchObject({
      strokeColor: "#e03131",
      backgroundColor: "transparent",
    });
  });
});
