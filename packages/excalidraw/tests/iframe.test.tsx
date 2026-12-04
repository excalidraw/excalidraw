import React from "react";

import { COLOR_PALETTE } from "@excalidraw/common";

import { actionChangeStrokeColor } from "../actions";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { act, render } from "./test-utils";

const { h } = window;

describe("iframe elements", () => {
  beforeEach(async () => {
    await render(<Excalidraw />);
  });

  // #10842: the stroke color option was dropped for iframes (and embeddables)
  // when the properties panel switched to an explicit list of types
  it("can have their stroke color changed", () => {
    const iframe = API.createElement({
      type: "iframe",
      x: 0,
      y: 0,
      width: 200,
      height: 100,
    });
    API.setElements([iframe]);
    API.setSelectedElements([iframe]);

    const panel = document.querySelector(".selected-shape-actions");
    expect(panel?.querySelector('[aria-label="Stroke"]')).not.toBeNull();

    act(() => {
      h.app.actionManager.executeAction(actionChangeStrokeColor, "ui", {
        color: COLOR_PALETTE.red[4],
      });
    });

    expect(API.getElement(iframe).strokeColor).toBe(COLOR_PALETTE.red[4]);
  });
});
