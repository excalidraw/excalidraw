import { act } from "@testing-library/react";
import React from "react";
import { vi } from "vitest";

import { Excalidraw } from "../index";

import { render } from "./test-utils";

const { h } = window;

// https://github.com/excalidraw/excalidraw/issues/12679
describe("page lifecycle listeners", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("doesn't listen to `unload`, which a host page may disallow", async () => {
    const addEventListener = vi.spyOn(window, "addEventListener");

    await render(<Excalidraw />);

    const registeredEvents = addEventListener.mock.calls.map(([type]) => type);
    expect(registeredEvents).not.toContain("unload");
    expect(registeredEvents).toContain("pagehide");
  });

  it("resets transient editor state when the page is hidden", async () => {
    await render(<Excalidraw />);

    act(() => {
      h.app.setState({ isBindingEnabled: false });
    });
    expect(h.state.isBindingEnabled).toBe(false);

    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });

    expect(h.state.isBindingEnabled).toBe(
      h.state.bindingPreference === "enabled",
    );
  });
});
