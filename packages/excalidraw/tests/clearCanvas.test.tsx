import { setDateTimeForTests } from "@excalidraw/common";

import { actionClearCanvas } from "../actions";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { act, render } from "./test-utils";

const { h } = window;

describe("clear canvas", () => {
  // #7757
  it("should give the cleared scene a fresh name", async () => {
    setDateTimeForTests("2020-01-01-1000");
    await render(<Excalidraw />);
    expect(h.app.getName()).toBe("Untitled-2020-01-01-1000");

    setDateTimeForTests("2020-01-01-1030");
    act(() => {
      API.executeAction(actionClearCanvas);
    });

    expect(h.app.getName()).toBe("Untitled-2020-01-01-1030");
  });

  it("should keep the name the host gives the scene", async () => {
    await render(<Excalidraw name="My drawing" />);

    act(() => {
      API.executeAction(actionClearCanvas);
    });

    expect(h.app.getName()).toBe("My drawing");
  });
});
