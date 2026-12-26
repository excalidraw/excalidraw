import React from "react";

import { Excalidraw } from "../index";
import { API } from "../tests/helpers/api";
import { act, render, waitFor } from "../tests/test-utils";

import { Dialog } from "./Dialog";

const getDialog = () => document.querySelector<HTMLElement>('[role="dialog"]');

describe("Dialog", () => {
  it("resolves the accessible name for a titled dialog", async () => {
    await render(<Excalidraw />);
    act(() => API.setAppState({ openDialog: { name: "help" } }));

    await waitFor(() => expect(getDialog()).not.toBeNull());
    const dialog = getDialog();

    const labelledBy = dialog!.getAttribute("aria-labelledby");
    expect(labelledBy).toBeTruthy();
    const label = document.getElementById(labelledBy!);
    expect(label).not.toBeNull();
    expect(dialog!.contains(label)).toBe(true);
    expect(dialog!.getAttribute("aria-label")).toBeNull();
  });

  it("announces the purpose of a dialog without a title heading", async () => {
    await render(<Excalidraw />);
    act(() => API.setAppState({ openDialog: { name: "ttd", tab: "mermaid" } }));

    await waitFor(() => expect(getDialog()).not.toBeNull());

    const dialog = getDialog()!;
    expect(dialog).toHaveAccessibleName("Mermaid to Excalidraw");
    expect(dialog.getAttribute("aria-labelledby")).toBeNull();
  });

  it("keeps a fallback name for an untitled dialog without a label", async () => {
    await render(
      <Excalidraw>
        <Dialog title={false} onCloseRequest={vi.fn()}>
          Custom content
        </Dialog>
      </Excalidraw>,
    );

    await waitFor(() => expect(getDialog()).toHaveAccessibleName("Dialog"));
    expect(getDialog()).not.toHaveAttribute("aria-labelledby");
  });
});
