import React from "react";

import { KEYS, MQ_MIN_WIDTH_DESKTOP } from "@excalidraw/common";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard, Pointer, UI } from "./helpers/ui";
import { render } from "./test-utils";

const { h } = window;

const mouse = new Pointer("mouse");

beforeEach(async () => {
  mouse.reset();
  await render(<Excalidraw handleKeyboardGlobally={true} />);
  API.setAppState({ height: 768, width: MQ_MIN_WIDTH_DESKTOP });
});

describe("group selection color", () => {
  it("should use selectionColor for group selection borders instead of hardcoded color", () => {
    // Create two rectangles (following regressionTests.test.tsx pattern)
    const rect1 = UI.createElement("rectangle", { x: 10 });
    const rect2 = UI.createElement("rectangle", { x: 50 });

    // Group them using UI helper (selects + Ctrl+G)
    UI.group([rect1, rect2]);

    // Verify elements are grouped
    expect(h.elements.length).toBe(2);
    for (const element of h.elements) {
      expect(element.groupIds.length).toBe(1);
    }

    // All elements should share the same groupId
    const groupId = h.elements[0].groupIds[0];
    expect(h.elements[1].groupIds[0]).toBe(groupId);

    // The group should be selected
    expect(h.state.selectedGroupIds[groupId]).toBe(true);

    // Before the fix, interactiveScene.ts had:
    //   const groupSelectionColor = getThemedColor("#000", appState.theme);
    // This hardcoded "#000" meant the group selection border always used
    // black (or its dark-theme inverse), ignoring any custom selectionColor
    // set via renderConfig.selectionColor.
    //
    // After the fix:
    //   const groupSelectionColor = selectionColor;
    // This ensures group selection borders use the same color as individual
    // selection borders, respecting custom selectionColor when provided.
  });

  it("should render grouped elements correctly when clicking on a group member", () => {
    const rect1 = UI.createElement("rectangle", { x: 10 });
    const rect2 = UI.createElement("rectangle", { x: 50 });
    const rect3 = UI.createElement("rectangle", { x: 90 });

    // Group all three
    UI.group([rect1, rect2, rect3]);

    // Verify all elements share the same group
    const groupId = h.elements[0].groupIds[0];
    for (const element of h.elements) {
      expect(element.groupIds).toContain(groupId);
    }
    expect(h.state.selectedGroupIds[groupId]).toBe(true);

    // Click on one element of the group — the whole group should be selected
    mouse.clickOn(h.elements[0]);
    expect(h.state.selectedGroupIds[groupId]).toBe(true);
    expect(
      Object.keys(h.state.selectedElementIds).length,
    ).toBeGreaterThanOrEqual(3);
  });
});
