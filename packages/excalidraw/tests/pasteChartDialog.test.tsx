import React from "react";
import { vi } from "vitest";

import { KEYS } from "@excalidraw/common";

import { createPasteEvent } from "../clipboard";
import { Excalidraw } from "../index";

import { Keyboard } from "./helpers/ui";
import {
  GlobalTestState,
  fireEvent,
  render,
  screen,
  unmountComponent,
  waitFor,
} from "./test-utils";

vi.mock("@excalidraw/common", async (importOriginal) => {
  const module = await importOriginal<typeof import("@excalidraw/common")>();

  return {
    __esmodule: true,
    ...module,
    isDarwin: false,
    KEYS: {
      ...module.KEYS,
      CTRL_OR_CMD: "ctrlKey",
    },
  };
});

const pasteWithCtrlCmdV = (text: string) => {
  Keyboard.withModifierKeys({ ctrl: true }, () => {
    // triggering keydown with an empty clipboard
    Keyboard.keyPress(KEYS.V);
    // triggering paste event with faked clipboard
    document.dispatchEvent(
      createPasteEvent({
        types: {
          "text/plain": text,
        },
      }),
    );
  });
};

describe("Paste charts dialog", () => {
  beforeEach(async () => {
    unmountComponent();
    localStorage.clear();
    await render(<Excalidraw autoFocus={true} handleKeyboardGlobally={true} />);
    Object.assign(document, {
      elementFromPoint: () => GlobalTestState.canvas,
    });
  });

  it("gives the shuffle colors button an accessible name", async () => {
    pasteWithCtrlCmdV("Month,Sales\nJan,10\nFeb,20\nMar,30");

    const shuffleButton = await waitFor(() =>
      screen.getByRole("button", { name: "Shuffle chart colors" }),
    );

    expect(shuffleButton).toBeInTheDocument();
  });

  it("announces to screen readers each time the colors are shuffled", async () => {
    pasteWithCtrlCmdV("Month,Sales\nJan,10\nFeb,20\nMar,30");

    const shuffleButton = await waitFor(() =>
      screen.getByRole("button", { name: "Shuffle chart colors" }),
    );
    const liveRegion = screen.getByRole("status");

    // nothing is announced before the first shuffle
    expect(liveRegion).toHaveTextContent("");

    fireEvent.click(shuffleButton);
    expect(liveRegion).toHaveTextContent("Chart colors shuffled");
    const firstAnnouncement = liveRegion.textContent;

    // pressing again must change the content so it is announced again
    fireEvent.click(shuffleButton);
    expect(liveRegion).toHaveTextContent("Chart colors shuffled");
    expect(liveRegion.textContent).not.toBe(firstAnnouncement);
  });
});
