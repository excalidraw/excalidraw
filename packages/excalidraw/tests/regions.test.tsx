import React, { useLayoutEffect } from "react";

import { Excalidraw, Footer, Region } from "../index";

import { fireEvent, render, waitFor } from "./test-utils";

const { h } = window;

/** whether `a` comes before `b` in the document */
const isBefore = (a: Element, b: Element) =>
  !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe("<Region>", () => {
  it("lays out host items among the editor's own, by order", async () => {
    const { container } = await render(
      <Excalidraw renderTopRightUI={() => <div data-testid="host-slot" />}>
        <Region area="top-right">
          <Region.Item order={200}>
            <div data-testid="last" />
          </Region.Item>
          <Region.Item order={50}>
            <div data-testid="between" />
          </Region.Item>
          {/* same order as the `renderTopRightUI` slot */}
          <Region.Item>
            <div data-testid="tie" />
          </Region.Item>
          <Region.Item order={-5}>
            <div data-testid="first" />
          </Region.Item>
        </Region>
      </Excalidraw>,
    );

    const cluster = container.querySelector(".exc-region-top-right-content")!;
    const get = (selector: string) => cluster.querySelector(selector)!;
    const sequence = [
      get("[data-testid='first']"),
      get("[data-testid='host-slot']"),
      get("[data-testid='tie']"),
      get("[data-testid='between']"),
      get(".default-sidebar-trigger"),
      get("[data-testid='last']"),
    ];
    sequence.forEach((element) => expect(element).not.toBe(null));
    for (let i = 1; i < sequence.length; i++) {
      expect(isBefore(sequence[i - 1], sequence[i])).toBe(true);
    }
    // each in a region item of its own
    for (const element of sequence) {
      expect(element.closest("[data-region-item]")?.parentElement).toBe(
        cluster,
      );
    }
  });

  it("places host items next to the toolbar", async () => {
    const { container } = await render(
      <Excalidraw>
        <Region area="top-center">
          <Region.Item order={-1}>
            <div data-testid="before-toolbar" />
          </Region.Item>
          <Region.Item>
            <div data-testid="after-toolbar" />
          </Region.Item>
        </Region>
      </Excalidraw>,
    );

    const row = container.querySelector(".exc-region-top-center-content")!;
    const sequence = [
      row.querySelector("[data-testid='before-toolbar']")!,
      row.querySelector(".App-toolbar-container")!,
      row.querySelector("[data-testid='after-toolbar']")!,
    ];
    sequence.forEach((element) => expect(element).not.toBe(null));
    expect(isBefore(sequence[0], sequence[1])).toBe(true);
    expect(isBefore(sequence[1], sequence[2])).toBe(true);
  });

  it("places host items beside <Footer> in bottom-center", async () => {
    const { container } = await render(
      <Excalidraw>
        <Footer>
          <div data-testid="footer" />
        </Footer>
        <Region area="bottom-center">
          <Region.Item order={20}>
            <div data-testid="after-footer" />
          </Region.Item>
        </Region>
      </Excalidraw>,
    );

    const row = container.querySelector(".exc-region-bottom-center-content")!;
    const footer = row.querySelector("[data-testid='footer']")!;
    const after = row.querySelector("[data-testid='after-footer']")!;
    expect(footer).not.toBe(null);
    expect(after).not.toBe(null);
    expect(isBefore(footer, after)).toBe(true);
    // <Footer> takes the leftover width
    expect(footer.closest("[data-region-item]")).toHaveClass(
      "exc-region-item--shrink",
    );
  });

  it("places host items with ui={false}", async () => {
    const { container } = await render(
      <Excalidraw ui={false}>
        <Region area="bottom-left">
          <Region.Item>
            <div data-testid="host-bottom-left" />
          </Region.Item>
        </Region>
        <Region area="center-right">
          <Region.Item minHeight={100}>
            <div data-testid="host-center-right" />
          </Region.Item>
        </Region>
        <Region area="top-center">
          <Region.Item>
            <div data-testid="host-top-center" />
          </Region.Item>
        </Region>
      </Excalidraw>,
    );

    expect(
      container.querySelector(
        ".exc-region-bottom-left [data-testid='host-bottom-left']",
      ),
    ).not.toBe(null);
    expect(
      container.querySelector(
        ".exc-region-center-right [data-testid='host-center-right']",
      ),
    ).not.toBe(null);
    expect(
      container.querySelector(
        ".exc-region-top-center [data-testid='host-top-center']",
      ),
    ).not.toBe(null);
    // the default UI's own items aren't placed
    expect(container.querySelector(".App-toolbar-container")).toBe(null);
    expect(container.querySelector(".exc-region .help-icon")).toBe(null);
    expect(container.querySelector(".exc-region .undo-redo-buttons")).toBe(
      null,
    );
  });

  it("renders an item's children along with the item, in the same commit", async () => {
    // reads the item's children in the DOM in a layout effect of the same
    // commit as the item's latest render
    const seen: string[] = [];
    const Probe = ({ value }: { value: string }) => {
      useLayoutEffect(() => {
        seen.push(
          document.querySelector("[data-testid='probe']")?.textContent ?? "",
        );
      }, [value]);
      return null;
    };
    const App = ({ value }: { value: string }) => (
      <Excalidraw>
        <Region area="bottom-right">
          <Region.Item>
            <div data-testid="probe">{value}</div>
          </Region.Item>
        </Region>
        <Probe value={value} />
      </Excalidraw>
    );

    const { container, rerender } = await render(<App value="a" />);
    expect(container.querySelector("[data-testid='probe']")).toHaveTextContent(
      "a",
    );

    seen.length = 0;
    rerender(<App value="b" />);
    expect(seen).toEqual(["b"]);
  });

  it("removes an item when it unmounts", async () => {
    const App = ({ show }: { show: boolean }) => (
      <Excalidraw>
        <Region area="bottom-right">
          {show && (
            <Region.Item>
              <div data-testid="host-item" />
            </Region.Item>
          )}
        </Region>
      </Excalidraw>
    );
    const { container, rerender } = await render(<App show />);
    expect(container.querySelector("[data-testid='host-item']")).not.toBe(null);

    rerender(<App show={false} />);
    expect(container.querySelector("[data-testid='host-item']")).toBe(null);
    // the editor's own item stays
    expect(
      container.querySelector(".exc-region-bottom-right .help-icon"),
    ).not.toBe(null);
  });

  it("shows only mobile='same' items in the phone top bar", async () => {
    const { container } = await render(
      <Excalidraw UIOptions={{ getFormFactor: () => "phone" }}>
        <Region area="top-right">
          <Region.Item>
            <div data-testid="phone-item" />
          </Region.Item>
          <Region.Item mobile="hide">
            <div data-testid="desktop-item" />
          </Region.Item>
        </Region>
      </Excalidraw>,
    );
    fireEvent.resize(window);
    await waitFor(() => expect(h.app.editorInterface.formFactor).toBe("phone"));

    expect(container.querySelector("[data-testid='phone-item']")).not.toBe(
      null,
    );
    expect(container.querySelector("[data-testid='desktop-item']")).toBe(null);
    // the phone layout renders its own editor UI, not the desktop items
    expect(container.querySelectorAll("[data-region-item]")).toHaveLength(1);
  });
});
