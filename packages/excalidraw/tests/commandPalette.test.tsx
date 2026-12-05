import React from "react";

import { KEYS, THEME } from "@excalidraw/common";

import { CommandPalette, Excalidraw } from "../index";

import { API } from "./helpers/api";
import { Keyboard } from "./helpers/ui";
import { act, fireEvent, render, waitFor } from "./test-utils";

import type { LibraryItems } from "../types";

const { h } = window;

const openCommandPalette = async () => {
  act(() => {
    API.setAppState({ openDialog: { name: "commandPalette" } });
  });
  await waitFor(() =>
    expect(document.querySelector(".command-palette-dialog")).not.toBeNull(),
  );
};

const getCommandItem = (label: string) =>
  Array.from(document.querySelectorAll<HTMLElement>(".command-item")).find(
    (item) => item.querySelector(".name")?.textContent === label,
  );

const getRecentItems = () => {
  const recents = Array.from(
    document.querySelectorAll(".commands .command-category"),
  ).find(
    (category) =>
      category.querySelector(".command-category-title")?.textContent ===
      "Recently used",
  );
  return Array.from(recents?.querySelectorAll(".command-item") ?? []).map(
    (item) => item.querySelector(".name")?.textContent,
  );
};

describe("command palette", () => {
  it("keeps a command as last used when its label changes", async () => {
    await render(
      <Excalidraw>
        <CommandPalette />
      </Excalidraw>,
    );
    expect(h.state.theme).toBe(THEME.LIGHT);

    await openCommandPalette();
    await waitFor(() => expect(getCommandItem("Dark mode")).toBeDefined());
    fireEvent.click(getCommandItem("Dark mode")!);
    await waitFor(() => expect(h.state.theme).toBe(THEME.DARK));

    await openCommandPalette();
    await waitFor(() => expect(getRecentItems()).toEqual(["Light mode"]));
  });

  it("keeps library items with the same name reachable by arrow keys", async () => {
    // two library items share a name, a third one only shares a prefix
    const libraryItems: LibraryItems = [
      {
        id: "twin-rectangle",
        status: "unpublished",
        created: 1,
        name: "Twin Widget",
        elements: [API.createElement({ type: "rectangle", id: "rect" })],
      },
      {
        id: "twin-ellipse",
        status: "unpublished",
        created: 2,
        name: "Twin Widget",
        elements: [API.createElement({ type: "ellipse", id: "ellipse" })],
      },
      {
        id: "twin-extra",
        status: "unpublished",
        created: 3,
        name: "Twin Widget Extra",
        elements: [API.createElement({ type: "diamond", id: "diamond" })],
      },
    ];
    await render(
      <Excalidraw initialData={{ libraryItems }}>
        <CommandPalette />
      </Excalidraw>,
    );

    try {
      await openCommandPalette();
      const input = document.querySelector<HTMLInputElement>(
        ".command-palette-dialog input",
      )!;
      fireEvent.change(input, { target: { value: "Twin Widget" } });

      const getItems = () =>
        Array.from(
          document.querySelectorAll<HTMLElement>(
            ".command-palette-dialog .command-item",
          ),
        );
      const getSelectedRows = () =>
        getItems()
          .map((item, index) =>
            item.classList.contains("item-selected") ? index : -1,
          )
          .filter((index) => index !== -1);

      await waitFor(() =>
        expect(getItems().map((item) => item.textContent?.trim())).toEqual([
          "Twin Widget",
          "Twin Widget",
          "Twin Widget Extra",
        ]),
      );

      // only the first row is highlighted, not every row sharing its label
      expect(getSelectedRows()).toEqual([0]);

      Keyboard.keyPress(KEYS.ARROW_DOWN);
      expect(getSelectedRows()).toEqual([1]);

      // must move past the duplicate label to the next item
      Keyboard.keyPress(KEYS.ARROW_DOWN);
      expect(getSelectedRows()).toEqual([2]);

      Keyboard.keyPress(KEYS.ARROW_DOWN);
      expect(getSelectedRows()).toEqual([0]);

      Keyboard.keyPress(KEYS.ARROW_UP);
      expect(getSelectedRows()).toEqual([2]);

      Keyboard.keyPress(KEYS.ARROW_UP);
      expect(getSelectedRows()).toEqual([1]);

      // Enter inserts the selected duplicate, not the first one with its label
      Keyboard.keyPress(KEYS.ENTER);
      await waitFor(() =>
        expect(
          h.elements
            .filter((element) => !element.isDeleted)
            .map((el) => el.type),
        ).toEqual(["ellipse"]),
      );
    } finally {
      await act(() => h.app.library.resetLibrary());
    }
  });
});
