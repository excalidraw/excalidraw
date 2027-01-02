import React from "react";
import { fireEvent, screen } from "@testing-library/react";

import { Excalidraw, MainMenu } from "../index";

import { Pointer } from "./helpers/ui";
import { render } from "./test-utils";

const { h } = window;
const pen = new Pointer("pen");
const tapCanvas = () => pen.clickAt(100, 100);
const tapToolbar = () => {
  const button = screen.getByTestId("toolbar-freedraw");
  fireEvent.pointerDown(button, { pointerType: "pen", pointerId: 1 });
  fireEvent.pointerUp(button, { pointerType: "pen", pointerId: 1 });
  fireEvent.click(button);
};

describe.each([
  ["canvas", tapCanvas],
  ["toolbar", tapToolbar],
] as const)("pen detection on the %s", (_, tap) => {
  it("enables pen mode by default", async () => {
    await render(<Excalidraw />);

    tap();

    expect(h.state.penDetected).toBe(true);
    expect(h.state.penMode).toBe(true);
  });

  it("honors the preference and still lets the user enable pen mode", async () => {
    await render(
      <Excalidraw>
        <MainMenu>
          <MainMenu.DefaultItems.Preferences.ToggleAutoEnablePenMode />
        </MainMenu>
      </Excalidraw>,
    );

    fireEvent.click(screen.getByTestId("main-menu-trigger"));
    const preference = screen.getByRole("menuitem", {
      name: "Automatically enable pen mode",
    });
    fireEvent.click(preference);
    expect(h.state.autoEnablePenMode).toBe(false);
    fireEvent.click(screen.getByTestId("main-menu-trigger"));

    tap();
    tap();

    expect(h.state.penDetected).toBe(true);
    expect(h.state.penMode).toBe(false);
    expect(h.state.currentItemStrokeVariability).toBe("variable");

    fireEvent.click(
      screen.getByRole("button", { name: "Pen mode - prevent touch" }),
    );
    expect(h.state.penMode).toBe(true);
  });
});
