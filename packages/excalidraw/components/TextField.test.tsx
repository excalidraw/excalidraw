import React from "react";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { vi } from "vitest";

import { copyTextToSystemClipboard } from "../clipboard";

import { TextField } from "./TextField";

vi.mock("../clipboard", () => ({
  copyTextToSystemClipboard: vi.fn(() => Promise.resolve()),
}));

describe("TextField", () => {
  it("readonly field should select all on focus, and copy on the first click after", async () => {
    const value = "https://excalidraw.com/#json=abc,def";
    const onCopy = vi.fn();
    const { container } = render(
      <TextField readonly value={value} onCopy={onCopy} />,
    );
    const input = container.querySelector("input")!;
    const selection = () => [input.selectionStart, input.selectionEnd];

    // as a dialog focuses it on open
    act(() => input.focus());
    expect(selection()).toEqual([0, value.length]);
    expect(copyTextToSystemClipboard).not.toHaveBeenCalled();

    // the first click selects all instead of placing the caret, and copies
    input.setSelectionRange(3, 3);
    expect(fireEvent.mouseDown(input)).toBe(false);
    expect(selection()).toEqual([0, value.length]);
    await waitFor(() => expect(onCopy).toHaveBeenCalledTimes(1));
    expect(copyTextToSystemClipboard).toHaveBeenCalledWith(value);

    // later clicks behave as usual
    expect(fireEvent.mouseDown(input)).toBe(true);
    expect(copyTextToSystemClipboard).toHaveBeenCalledTimes(1);

    act(() => input.blur());
    expect(fireEvent.mouseDown(input)).toBe(false);
    await waitFor(() => expect(onCopy).toHaveBeenCalledTimes(2));
  });
});
