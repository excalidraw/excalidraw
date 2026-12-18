import React from "react";

import { KEYS } from "@excalidraw/common";

import { Excalidraw } from "../index";

import { Keyboard, Pointer, UI } from "./helpers/ui";
import { getTextEditor } from "./queries/dom";
import { act, render } from "./test-utils";

const { h } = window;
const mouse = new Pointer("mouse");
const live = () =>
  h.elements
    .filter((e) => !e.isDeleted)
    .map((e) => e.type)
    .sort();

describe("sticky note undo/redo", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  afterEach(async () => {
    await act(async () => {});
  });

  it("redo after undoing sticky note creation does not resurrect its auto-removed empty label", async () => {
    UI.clickTool("stickynote");
    mouse.downAt(300, 300);
    mouse.up();
    Keyboard.keyPress(KEYS.ESCAPE, await getTextEditor());

    const before = live();
    expect(before).toEqual(["stickynote"]);

    Keyboard.undo();
    const afterUndo = live();

    Keyboard.redo();
    expect({ afterUndo, afterRedo: live() }).toEqual({
      afterUndo: [],
      afterRedo: before,
    });
  });
});
