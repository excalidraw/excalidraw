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

describe("toggle group/ungroup with Ctrl+G", () => {
  it("Ctrl+G groups ungrouped elements", () => {
    const rect1 = UI.createElement("rectangle", { x: 10 });
    const rect2 = UI.createElement("rectangle", { x: 50 });

    // Select both and group
    mouse.select([rect1, rect2]);
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.G);
    });

    // Verify they are grouped
    for (const element of h.elements) {
      expect(element.groupIds.length).toBe(1);
    }

    const groupId = h.elements[0].groupIds[0];
    expect(h.elements[1].groupIds[0]).toBe(groupId);
  });

  it("Ctrl+G ungroups when all selected elements are in the same group (toggle)", () => {
    const rect1 = UI.createElement("rectangle", { x: 10 });
    const rect2 = UI.createElement("rectangle", { x: 50 });

    // Group them first
    UI.group([rect1, rect2]);

    const groupId = h.elements[0].groupIds[0];
    expect(groupId).toBeDefined();

    // Now select the group and press Ctrl+G again — should ungroup (toggle)
    mouse.clickOn(h.elements[0]);
    expect(h.state.selectedGroupIds[groupId]).toBe(true);

    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.G);
    });

    // Verify elements are ungrouped
    for (const element of h.elements) {
      expect(element.groupIds.length).toBe(0);
    }
  });

  it("Ctrl+Shift+G still explicitly ungroups", () => {
    const rect1 = UI.createElement("rectangle", { x: 10 });
    const rect2 = UI.createElement("rectangle", { x: 50 });

    // Group them
    UI.group([rect1, rect2]);

    const groupId = h.elements[0].groupIds[0];
    expect(groupId).toBeDefined();

    // Click on group to select it
    mouse.clickOn(h.elements[0]);
    expect(h.state.selectedGroupIds[groupId]).toBe(true);

    // Ctrl+Shift+G should ungroup
    Keyboard.withModifierKeys({ ctrl: true, shift: true }, () => {
      Keyboard.keyPress(KEYS.G);
    });

    // Verify elements are ungrouped
    for (const element of h.elements) {
      expect(element.groupIds.length).toBe(0);
    }
  });

  it("Ctrl+G groups elements that are in different groups", () => {
    const rect1 = UI.createElement("rectangle", { x: 10 });
    const rect2 = UI.createElement("rectangle", { x: 50 });
    const rect3 = UI.createElement("rectangle", { x: 10, y: 50 });
    const rect4 = UI.createElement("rectangle", { x: 50, y: 50 });

    // Create two separate groups
    UI.group([rect1, rect2]);
    UI.group([rect3, rect4]);

    // Select all and group them into a super-group
    Keyboard.withModifierKeys({ ctrl: true }, () => {
      Keyboard.keyPress(KEYS.A);
      Keyboard.keyPress(KEYS.G);
    });

    // All elements should have 2 group levels (sub-group + super-group)
    for (const element of h.elements) {
      expect(element.groupIds.length).toBe(2);
    }
  });
});
