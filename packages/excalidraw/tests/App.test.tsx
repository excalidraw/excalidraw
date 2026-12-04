import React from "react";
import { vi } from "vitest";

import { KEYS, reseed } from "@excalidraw/common";

import { Excalidraw } from "../index";
import * as StaticScene from "../renderer/staticScene";
import {
  act,
  fireEvent,
  render,
  queryByTestId,
  screen,
  unmountComponent,
} from "../tests/test-utils";

const { h } = window;

const renderStaticScene = vi.spyOn(StaticScene, "renderStaticScene");

const getBraveError = () =>
  document.querySelector("[data-testid='brave-measure-text-error']");

const dismissErrorDialog = (content: Element) => {
  fireEvent.keyDown(content.closest(".Modal")!, { key: KEYS.ESCAPE });
};

describe("Test <App/>", () => {
  beforeEach(async () => {
    unmountComponent();
    localStorage.clear();
    renderStaticScene.mockClear();
    reseed(7);
  });

  // Brave with fingerprinting protection, where measureText returns 0
  const originalGetContext = global.HTMLCanvasElement.prototype.getContext;

  beforeEach(() => {
    (global.navigator as any).brave = {
      isBrave: {
        name: "isBrave",
      },
    };

    const originalContext = originalGetContext.call(
      document.createElement("canvas"),
      "2d",
    );
    //@ts-ignore
    global.HTMLCanvasElement.prototype.getContext = (contextId) => {
      return {
        ...originalContext,
        measureText: () => ({
          width: 0,
        }),
      };
    };
  });

  afterEach(() => {
    delete (global.navigator as any).brave;
    global.HTMLCanvasElement.prototype.getContext = originalGetContext;
  });

  it("should show error modal when using brave and measureText API is not working", async () => {
    await render(<Excalidraw />);
    expect(
      queryByTestId(
        document.querySelector(".excalidraw-modal-container")!,
        "brave-measure-text-error",
      ),
    ).toMatchSnapshot();
  });

  it("stays dismissed when the default UI is remounted", async () => {
    const { rerender } = await render(<Excalidraw />);
    const app = h.app;
    dismissErrorDialog(getBraveError()!);
    expect(getBraveError()).toBe(null);

    rerender(<Excalidraw ui={false} />);
    rerender(<Excalidraw />);
    expect(h.app).toBe(app);
    expect(getBraveError()).toBe(null);
  });

  it("waits while another error is shown", async () => {
    await render(<Excalidraw />);
    expect(getBraveError()).not.toBe(null);

    act(() => {
      h.setState({ errorMessage: "another error" });
    });
    expect(getBraveError()).toBe(null);
    const otherError = screen.getByText("another error");
    expect(document.querySelectorAll(".Modal")).toHaveLength(1);

    dismissErrorDialog(otherError);
    expect(h.state.errorMessage).toBe(null);
    expect(getBraveError()).not.toBe(null);
  });
});
