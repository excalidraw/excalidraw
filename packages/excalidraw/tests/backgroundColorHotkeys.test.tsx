import { COLOR_PALETTE, KEYS } from "@excalidraw/common";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard, UI } from "./helpers/ui";
import { render } from "./test-utils";

const { h } = window;

describe("background color hotkeys", () => {
  beforeEach(async () => {
    await render(<Excalidraw handleKeyboardGlobally={true} />);
  });

  it("fills the just-drawn shape, and clears it on a second press", () => {
    UI.createElement("rectangle", { width: 100, height: 100 });

    for (const [key, color] of [
      [KEYS.R, COLOR_PALETTE.red[1]],
      [KEYS.G, COLOR_PALETTE.green[1]],
      [KEYS.B, COLOR_PALETTE.blue[1]],
      [KEYS.Y, COLOR_PALETTE.yellow[1]],
    ]) {
      Keyboard.keyPress(key);
      expect(h.elements[0].backgroundColor).toBe(color);
      expect(h.state.activeTool.type).toBe("selection");
      expect(h.state.openPopup).toBe(null);
    }

    Keyboard.keyPress(KEYS.Y);
    expect(h.elements[0].backgroundColor).toBe(COLOR_PALETTE.transparent);
  });

  it("shows the letters on the swatches only while they apply", () => {
    const letters = () =>
      Array.from(
        document.querySelectorAll(
          ".color-picker__top-picks .color-picker__button__hotkey-label",
        ),
      ).map((label) => label.textContent);

    const rect = API.createElement({ type: "rectangle" });
    API.setElements([rect]);

    UI.clickTool("rectangle");
    expect(letters()).toEqual([]);

    UI.clickTool("selection");
    API.setSelectedElements([rect]);
    expect(letters()).toEqual(["R", "G", "B", "Y"]);
  });

  it("never makes a sticky note transparent", () => {
    const note = API.createElement({ type: "stickynote" });
    API.setElements([note]);
    API.setSelectedElements([note]);

    Keyboard.keyPress(KEYS.B);
    Keyboard.keyPress(KEYS.B);
    expect(h.elements[0].backgroundColor).toBe(COLOR_PALETTE.blue[1]);
  });

  it("keeps tool shortcuts when no shape is selected", () => {
    const rect = API.createElement({ type: "rectangle" });
    const text = API.createElement({ type: "text", text: "hi" });
    API.setElements([rect, text]);

    Keyboard.keyPress(KEYS.R);
    expect(h.state.activeTool.type).toBe("rectangle");

    Keyboard.keyPress(KEYS.V);
    API.setSelectedElements([text]);
    Keyboard.keyPress(KEYS.R);
    expect(h.state.activeTool.type).toBe("rectangle");
    expect(h.elements[0].backgroundColor).toBe(COLOR_PALETTE.transparent);
  });
});
