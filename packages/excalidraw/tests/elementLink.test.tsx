import React from "react";

import { render } from "@testing-library/react";

import { actionLinkToElement } from "../actions/actionElementLink";
import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { act, fireEvent, screen, waitFor } from "./test-utils";

const { h } = window;

describe("element link dialog", () => {
  it("keeps an edited link when the canvas viewport changes", async () => {
    render(<Excalidraw />);
    await waitFor(() => expect(h.state.isLoading).toBe(false), {
      timeout: 5000,
    });
    const source = API.createElement({ type: "rectangle" });
    API.setElements([source]);
    API.updateElement(source, { link: "https://example.com/old" });
    API.setSelectedElements([source]);

    act(() => h.app.actionManager.executeAction(actionLinkToElement));

    const input = screen.getByRole("textbox");
    const nextLink = "https://example.com/new";
    fireEvent.change(input, { target: { value: nextLink } });
    expect(input).toHaveValue(nextLink);

    API.setAppState({ width: h.state.width + 50 });
    expect(input).toHaveValue(nextLink);

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(h.elements[0].link).toBe(nextLink);
  });

  it("does not restore a link pending removal when the viewport changes", async () => {
    render(<Excalidraw />);
    await waitFor(() => expect(h.state.isLoading).toBe(false), {
      timeout: 5000,
    });
    const source = API.createElement({ type: "rectangle" });
    API.setElements([source]);
    API.updateElement(source, { link: "https://example.com/old" });
    API.setSelectedElements([source]);

    act(() => h.app.actionManager.executeAction(actionLinkToElement));

    const input = screen.getByRole("textbox");
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(input).toHaveValue("");

    API.setAppState({ width: h.state.width + 50 });
    expect(input).toHaveValue("");

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(h.elements[0].link).toBeNull();
  });

  it("still replaces an edit when a different target object is selected", async () => {
    const generateLink = (id: string) => `https://example.com/objects/${id}`;
    render(<Excalidraw generateLinkForSelection={generateLink} />);
    await waitFor(() => expect(h.state.isLoading).toBe(false), {
      timeout: 5000,
    });
    const source = API.createElement({ type: "rectangle" });
    const target = API.createElement({ type: "rectangle", x: 200, y: 0 });
    API.setElements([source, target]);
    API.setSelectedElements([source]);

    act(() => h.app.actionManager.executeAction(actionLinkToElement));

    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "https://example.com/draft" } });

    API.setSelectedElements([target]);
    expect(input).toHaveValue(generateLink(target.id));

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(h.elements[0].link).toBe(generateLink(target.id));
  });
});
