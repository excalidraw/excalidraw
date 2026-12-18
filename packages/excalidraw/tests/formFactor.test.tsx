import React from "react";
import { vi } from "vitest";

import { Excalidraw } from "../index";

import {
  act,
  mockBoundingClientRect,
  render,
  restoreOriginalGetBoundingClientRect,
} from "./test-utils";

const { h } = window;

describe("form factor", () => {
  let observeResize: () => void;

  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          observeResize = callback;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    restoreOriginalGetBoundingClientRect();
  });

  it("re-renders in the phone layout on the first observation", async () => {
    mockBoundingClientRect({ width: 390, height: 780 });
    const { container } = await render(<Excalidraw />);

    // the editor already knows its size, so only the form factor changes
    expect(h.state.width).toBe(390);
    expect(container.querySelector(".excalidraw--mobile")).toBe(null);

    act(() => observeResize());

    expect(container.querySelector(".excalidraw--mobile")).not.toBe(null);
  });
});
