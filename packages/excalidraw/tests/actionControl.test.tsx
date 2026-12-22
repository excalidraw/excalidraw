import React from "react";

import { CaptureUpdateAction } from "@excalidraw/history";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { act, fireEvent, queryByTestId, render } from "./test-utils";

import type { Action, PanelComponentProps } from "../actions/types";

const { h } = window;

describe("<ActionControl>", () => {
  it("renders the default control of a built-in action", async () => {
    const { container } = await render(<Excalidraw />);

    expect(queryByTestId(container, "button-undo")).not.toBe(null);
  });

  it("renders a host action's PanelComponent over the default control", async () => {
    const { container } = await render(<Excalidraw />);

    const perform = vi.fn<Action["perform"]>(() => ({
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    }));
    const PanelComponent = vi.fn(({ updateData }: PanelComponentProps) => (
      <button data-testid="host-undo" onClick={() => updateData("host")} />
    ));

    act(() => {
      h.app.api.registerAction({
        name: "undo",
        label: "buttons.undo",
        trackEvent: false,
        perform,
        PanelComponent,
      });
    });
    // the UI picks up the action on its next render
    API.setAppState({ name: "re-render" });

    expect(queryByTestId(container, "button-undo")).toBe(null);
    const hostButton = queryByTestId(container, "host-undo");
    expect(hostButton).not.toBe(null);

    const props = PanelComponent.mock.lastCall![0];
    expect(props.app).toBe(h.app);
    expect(props.appState).toBe(h.state);
    expect(props.elements).toBe(h.app.scene.getElementsIncludingDeleted());

    fireEvent.click(hostButton!);

    expect(perform).toHaveBeenCalledTimes(1);
    expect(perform.mock.lastCall![2]).toBe("host");
  });
});
