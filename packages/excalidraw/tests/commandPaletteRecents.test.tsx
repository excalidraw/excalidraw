import React from "react";

import { KEYS } from "@excalidraw/common";

import { Excalidraw, CommandPalette } from "../index";

import { API } from "./helpers/api";
import { Keyboard } from "./helpers/ui";
import { act, fireEvent, render, waitFor } from "./test-utils";

const { h } = window;

const openCommandPalette = async () => {
  act(() => {
    API.setAppState({ openDialog: { name: "commandPalette" } });
  });

  return waitFor(() => {
    const input = document.querySelector<HTMLInputElement>(
      ".command-palette-dialog input",
    );
    expect(input).not.toBeNull();
    return input!;
  });
};

const getInsertedTypes = () =>
  h.elements.filter((element) => !element.isDeleted).map((el) => el.type);

describe("command palette recents", () => {
  afterEach(async () => {
    await act(() => h.app.library.resetLibrary());
  });

  it("should reuse the same library item when items share a name", async () => {
    await render(
      <Excalidraw>
        <CommandPalette />
      </Excalidraw>,
    );

    await act(() =>
      h.app.library.updateLibrary({
        libraryItems: [
          ["twin-rectangle", "Twin Widget", "rectangle"],
          ["twin-ellipse", "Twin Widget", "ellipse"],
        ].map(([id, name, type]) => ({
          id,
          name,
          status: "unpublished",
          created: 1,
          elements: [
            API.createElement({
              type: type as "rectangle" | "ellipse",
              id,
            }),
          ],
        })),
      }),
    );

    const input = await openCommandPalette();
    fireEvent.change(input, { target: { value: "Twin Widget" } });

    await waitFor(() => {
      expect(document.querySelectorAll(".command-item")).toHaveLength(2);
    });

    // insert the second "Twin Widget" (the ellipse)
    Keyboard.keyPress(KEYS.ARROW_DOWN);
    Keyboard.keyPress(KEYS.ENTER);

    await waitFor(() => {
      expect(getInsertedTypes()).toEqual(["ellipse"]);
    });

    // reopen and run the item from Recents (selected when there's no query)
    await openCommandPalette();
    Keyboard.keyPress(KEYS.ENTER);

    await waitFor(() => {
      expect(getInsertedTypes()).toEqual(["ellipse", "ellipse"]);
    });
  });
});
