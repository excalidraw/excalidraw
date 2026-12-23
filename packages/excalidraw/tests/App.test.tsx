import React from "react";
import { vi } from "vitest";

import { reseed } from "@excalidraw/common";

import { Excalidraw } from "../index";
import * as StaticScene from "../renderer/staticScene";
import {
  fireEvent,
  render,
  queryByTestId,
  unmountComponent,
} from "../tests/test-utils";

const renderStaticScene = vi.spyOn(StaticScene, "renderStaticScene");

describe("Test <App/>", () => {
  beforeEach(async () => {
    unmountComponent();
    localStorage.clear();
    renderStaticScene.mockClear();
    reseed(7);
  });

  it.each(["linear editor", "double tap"])(
    "cancels the %s timer on unmount",
    async (kind) => {
      const { unmount } = await render(<Excalidraw />);
      const app = window.h.app;
      const schedule = vi.spyOn(app.ownerWindow, "setTimeout");
      const cancel = vi.spyOn(app.ownerWindow, "clearTimeout");
      try {
        if (kind === "linear editor") {
          app.dismissLinearEditor();
        } else {
          fireEvent.touchStart(app.interactiveCanvas!, {
            touches: [{ clientX: 10, clientY: 10 }],
          });
        }
        const timer = schedule.mock.results[0].value;
        unmount();
        expect(cancel).toHaveBeenCalledWith(timer);
      } finally {
        schedule.mockRestore();
        cancel.mockRestore();
      }
    },
  );

  it("should show error modal when using brave and measureText API is not working", async () => {
    (global.navigator as any).brave = {
      isBrave: {
        name: "isBrave",
      },
    };

    const originalContext = global.HTMLCanvasElement.prototype.getContext("2d");
    //@ts-ignore
    global.HTMLCanvasElement.prototype.getContext = (contextId) => {
      return {
        ...originalContext,
        measureText: () => ({
          width: 0,
        }),
      };
    };

    await render(<Excalidraw />);
    expect(
      queryByTestId(
        document.querySelector(".excalidraw-modal-container")!,
        "brave-measure-text-error",
      ),
    ).toMatchSnapshot();
  });
});
