import React from "react";

import { KEYS } from "@excalidraw/common";

import { Excalidraw } from "../index";
import { API } from "../tests/helpers/api";
import { Keyboard } from "../tests/helpers/ui";
import { render } from "../tests/test-utils";

const { h } = window;

const selectAll = () =>
  Keyboard.withModifierKeys({ ctrl: true }, () => {
    Keyboard.keyPress(KEYS.A);
  });

describe("actionSelectAll", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  it("should activate the only remaining arrow after deleting the shape before it", () => {
    const rectangle = API.createElement({ type: "rectangle" });
    const arrow = API.createElement({ type: "arrow", x: 200 });
    API.setElements([rectangle, arrow]);
    API.setSelectedElements([rectangle]);

    Keyboard.keyPress(KEYS.DELETE);
    expect(h.elements[0].isDeleted).toBe(true);

    selectAll();

    expect(h.state.selectedElementIds).toEqual({ [arrow.id]: true });
    expect(h.state.selectedLinearElement?.elementId).toBe(arrow.id);
  });

  it("should activate the only unlocked arrow when a locked shape precedes it", () => {
    const rectangle = API.createElement({ type: "rectangle", locked: true });
    const arrow = API.createElement({ type: "arrow", x: 200 });
    API.setElements([rectangle, arrow]);

    selectAll();

    expect(h.state.selectedElementIds).toEqual({ [arrow.id]: true });
    expect(h.state.selectedLinearElement?.elementId).toBe(arrow.id);
  });
});
