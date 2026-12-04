import React from "react";
import { vi } from "vitest";

import { resolvablePromise } from "@excalidraw/common";

import { CaptureUpdateAction } from "@excalidraw/history";

import { CommandPalette, Excalidraw } from "../index";

import { API } from "./helpers/api";
import {
  act,
  fireEvent,
  queryByText,
  render,
  unmountComponent,
  waitFor,
} from "./test-utils";

import type { ExcalidrawImperativeAPI, ExcalidrawProps } from "../types";

unmountComponent();

const { h } = window;

const renderWithAPI = async (
  props: ExcalidrawProps = {},
  children?: React.ReactNode,
) => {
  const apiPromise = resolvablePromise<ExcalidrawImperativeAPI>();
  await render(
    <Excalidraw
      {...props}
      onExcalidrawAPI={(api) => apiPromise.resolve(api as any)}
    >
      {children}
    </Excalidraw>,
  );
  return apiPromise;
};

const addTwoRectangles = () => {
  const rect1 = API.createElement({ type: "rectangle", x: 0, y: 0 });
  const rect2 = API.createElement({ type: "rectangle", x: 100, y: 0 });
  API.setElements([rect1, rect2]);
  return [rect1, rect2];
};

describe("excalidrawAPI.executeAction()", () => {
  it("executes a built-in action", async () => {
    const excalidrawAPI = await renderWithAPI();
    API.setSelectedElements(addTwoRectangles());

    let result;
    act(() => {
      result = excalidrawAPI.executeAction("group");
    });

    expect(result).toBe(true);
    expect(h.elements.every((element) => element.groupIds.length === 1)).toBe(
      true,
    );
  });

  it("executes a host-registered action, passing the data", async () => {
    const perform = vi.fn(() => ({
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    }));
    const excalidrawAPI = await renderWithAPI();
    excalidrawAPI.registerAction({
      name: "hostAction",
      label: "Host action",
      trackEvent: false,
      perform,
    });

    act(() => {
      expect(excalidrawAPI.executeAction("hostAction", { foo: 1 })).toBe(true);
    });

    expect(perform).toHaveBeenCalledTimes(1);
    expect((perform.mock.calls[0] as unknown[])[2]).toEqual({ foo: 1 });
  });

  it("returns false for an unregistered action", async () => {
    const excalidrawAPI = await renderWithAPI();

    expect(excalidrawAPI.executeAction("doesNotExist")).toBe(false);
    // not mistaken for `Object.prototype` members
    expect(excalidrawAPI.executeAction("toString")).toBe(false);
    expect(excalidrawAPI.executeAction("constructor")).toBe(false);
  });

  it("returns false for an action it didn't perform", async () => {
    const excalidrawAPI = await renderWithAPI();

    // a pending locked transition owns the viewport: navigation is refused
    act(() => {
      excalidrawAPI.setViewport({
        target: [2000, 2000, 3000, 3000],
        animation: { duration: 1000 },
        lock: { scroll: true, zoom: true },
      });
    });
    expect(h.app.viewport.isLockedTransitionPending).toBe(true);
    const zoom = h.state.zoom.value;

    let result;
    act(() => {
      result = excalidrawAPI.executeAction("zoomIn");
    });

    expect(result).toBe(false);
    expect(h.state.zoom.value).toBe(zoom);

    act(() => {
      excalidrawAPI.setViewport(null);
    });
  });

  it("runs while the editor is non-interactive", async () => {
    const excalidrawAPI = await renderWithAPI({ interaction: false });
    API.setSelectedElements(addTwoRectangles());

    act(() => {
      excalidrawAPI.executeAction("group");
    });

    expect(h.elements.every((element) => element.groupIds.length === 1)).toBe(
      true,
    );
  });

  it("replaces `actionManager` in command palette items", async () => {
    // assigned once mounted; `perform` only runs after that
    let excalidrawAPI: ExcalidrawImperativeAPI | null = null;
    excalidrawAPI = await renderWithAPI(
      {},
      <CommandPalette
        customCommandPaletteItems={[
          {
            label: "Host group",
            category: "Host",
            perform: () => {
              excalidrawAPI?.executeAction("group");
            },
          },
        ]}
      />,
    );
    API.setSelectedElements(addTwoRectangles());
    act(() => {
      API.setAppState({ openDialog: { name: "commandPalette" } });
    });

    const palette = document.querySelector(
      ".command-palette-dialog",
    ) as HTMLElement;
    fireEvent.click(queryByText(palette, "Host group")!);

    await waitFor(() => {
      expect(h.elements.every((element) => element.groupIds.length === 1)).toBe(
        true,
      );
    });
  });
});
