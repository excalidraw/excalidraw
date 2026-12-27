import React from "react";

import { KEYS } from "@excalidraw/common";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { fireEvent, render, waitFor } from "./test-utils";

import type { LibraryItems } from "../types";

const { h } = window;

const libraryItems: LibraryItems = [
  {
    id: "item1",
    status: "unpublished",
    name: "My rectangle",
    created: 1,
    elements: [API.createElement({ type: "rectangle" })],
  },
];

const renderLibrary = async () => {
  const { container } = await render(
    <Excalidraw initialData={{ libraryItems }} />,
  );

  fireEvent.click(container.querySelector(".sidebar-trigger")!);

  return waitFor(() => {
    const item = container.querySelector<HTMLElement>(
      '.library-unit__dragger[aria-label="My rectangle"]',
    );
    expect(item).not.toBe(null);
    return item!;
  });
};

describe("library items keyboard access", () => {
  it("exposes each item as a focusable button", async () => {
    const item = await renderLibrary();

    expect(item.getAttribute("role")).toBe("button");
    expect(item.tabIndex).toBe(0);
  });

  it.each([KEYS.ENTER, KEYS.SPACE])(
    "inserts the focused item on key %j",
    async (key) => {
      const item = await renderLibrary();
      item.focus();

      fireEvent.keyDown(item, { key });

      await waitFor(() => {
        expect(h.elements).toEqual([
          expect.objectContaining({ type: "rectangle" }),
        ]);
      });
      // focus returns to the editor, so the next key press
      // doesn't insert the item again
      expect(document.activeElement).not.toBe(item);
    },
  );

  it("ignores auto-repeat and modified key presses", async () => {
    const item = await renderLibrary();
    item.focus();

    fireEvent.keyDown(item, { key: KEYS.ENTER, repeat: true });
    fireEvent.keyDown(item, { key: KEYS.ENTER, ctrlKey: true });
    fireEvent.keyDown(item, { key: KEYS.ENTER, metaKey: true });

    expect(h.elements).toEqual([]);
  });
});
