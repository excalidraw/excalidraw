import React from "react";
import { render, screen } from "@testing-library/react";
import { vi } from "vitest";

import { COLOR_PALETTE, THEME } from "@excalidraw/common";

import { EditorJotaiProvider } from "../../editor-jotai";

import { ShadeList } from "./ShadeList";

describe("ShadeList", () => {
  it("provides a distinct accessible name for each color shade", () => {
    render(
      <EditorJotaiProvider>
        <ShadeList
          theme={THEME.LIGHT}
          color={COLOR_PALETTE.blue[0]}
          palette={COLOR_PALETTE}
          onChange={vi.fn()}
        />
      </EditorJotaiProvider>,
    );

    const buttons = screen.getAllByRole("button");

    expect(buttons).toHaveLength(COLOR_PALETTE.blue.length);

    buttons.forEach((button, index) => {
      expect(button).toHaveAccessibleName(`Blue - ${index + 1}`);
    });
  });
});
