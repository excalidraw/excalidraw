import React from "react";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { act, fireEvent, render, screen, waitFor } from "./test-utils";

const copyBlobToClipboardAsPng = vi.fn();

vi.mock("../clipboard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../clipboard")>();
  return {
    ...actual,
    // jsdom has no ClipboardItem, so the dialog would hide the copy button
    probablySupportsClipboardBlob: true,
    copyBlobToClipboardAsPng: (...args: any[]) =>
      copyBlobToClipboardAsPng(...args),
  };
});

const { h } = window;

const openImageExportDialog = async () => {
  await render(<Excalidraw />);
  API.setElements([
    API.createElement({ type: "rectangle", x: 0, y: 0, width: 100 }),
  ]);
  API.setAppState({ openDialog: { name: "imageExport" } });
  return await waitFor(() => screen.getByLabelText("Copy PNG to clipboard"));
};

describe("image export dialog: copy PNG to clipboard", () => {
  beforeEach(() => {
    copyBlobToClipboardAsPng.mockReset();
  });

  it("does not show the copied checkmark when the copy fails", async () => {
    copyBlobToClipboardAsPng.mockRejectedValue(
      new DOMException("Write permission denied.", "NotAllowedError"),
    );
    const button = await openImageExportDialog();

    await act(async () => {
      fireEvent.click(button);
    });

    await waitFor(() => expect(h.state.errorMessage).toBeTruthy());
    expect(copyBlobToClipboardAsPng).toHaveBeenCalledTimes(1);
    expect(button.classList.contains("ExcButton--status-success")).toBe(false);
  });

  it("shows the copied checkmark when the copy succeeds", async () => {
    copyBlobToClipboardAsPng.mockResolvedValue(undefined);
    const button = await openImageExportDialog();

    await act(async () => {
      fireEvent.click(button);
    });

    await waitFor(() =>
      expect(button.classList.contains("ExcButton--status-success")).toBe(true),
    );
    expect(copyBlobToClipboardAsPng).toHaveBeenCalledTimes(1);
    expect(h.state.errorMessage).toBeFalsy();
  });
});
