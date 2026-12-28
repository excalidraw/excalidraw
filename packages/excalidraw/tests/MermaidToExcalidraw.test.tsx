import { expect, onTestFinished, vi } from "vitest";

import { KEYS, resolvablePromise } from "@excalidraw/common";
import * as MermaidToExcalidrawLib from "@excalidraw/mermaid-to-excalidraw";
import { pointFrom } from "@excalidraw/math";

import type { LocalPoint } from "@excalidraw/math";

import { Excalidraw } from "../index";

import { mockMermaidToExcalidraw } from "./helpers/mocks";
import { getTextEditor, updateTextEditor } from "./queries/dom";
import { act, fireEvent, render, screen, waitFor } from "./test-utils";

// Mock CodeMirror deps so the dynamic import of CodeMirrorEditor fails,
// causing TTDDialogInput to fall back to <textarea> in tests.
vi.mock("@codemirror/view", () => ({}));
vi.mock("@codemirror/state", () => ({}));
vi.mock("@codemirror/language", () => ({}));
vi.mock("@lezer/highlight", () => ({}));

mockMermaidToExcalidraw({
  mockRef: true,
  parseMermaidToExcalidraw: async (definition) => {
    const firstLine = definition.split("\n")[0];
    return new Promise((resolve, reject) => {
      if (firstLine === "flowchart TD") {
        resolve({
          elements: [
            {
              id: "Start",
              type: "rectangle",
              groupIds: [],
              x: 0,
              y: 0,
              width: 69.703125,
              height: 44,
              strokeWidth: 2,
              label: {
                groupIds: [],
                text: "Start",
                fontSize: 20,
              },
              link: null,
            },
            {
              id: "Stop",
              type: "rectangle",
              groupIds: [],
              x: 2.7109375,
              y: 94,
              width: 64.28125,
              height: 44,
              strokeWidth: 2,
              label: {
                groupIds: [],
                text: "Stop",
                fontSize: 20,
              },
              link: null,
            },
            {
              id: "Start_Stop",
              type: "arrow",
              groupIds: [],
              x: 34.852,
              y: 44,
              strokeWidth: 2,
              points: [
                pointFrom<LocalPoint>(0, 0),
                pointFrom<LocalPoint>(0, 50),
              ],
              roundness: {
                type: 2,
              },
              start: {
                id: "Start",
              },
              end: {
                id: "Stop",
              },
            },
          ],
        });
      } else if (firstLine === "sequenceDiagram") {
        reject(
          new TypeError(
            "Failed to fetch dynamically imported module: http://localhost/assets/sequenceDiagram.js",
          ),
        );
      } else {
        reject(new Error("ERROR"));
      }
    });
  },
});

const normalizeDialogSnapshot = (dialog: Element) => {
  const dialogClone = dialog.cloneNode(true) as HTMLElement;

  dialogClone
    .querySelectorAll<HTMLElement>(".ttd-dialog-content")
    .forEach((element) => {
      // Radix Tabs injects this during initial mount animation prevention.
      // Its presence depends on render timing and is unrelated to this test.
      if (element.style.animationDuration === "0s") {
        element.style.removeProperty("animation-duration");
      }

      if (!element.getAttribute("style")) {
        element.removeAttribute("style");
      }
    });

  return dialogClone.outerHTML;
};

describe("Test <MermaidToExcalidraw/>", () => {
  beforeEach(async () => {
    // the dialog restores the last definition from storage
    localStorage.clear();
    await render(
      <Excalidraw
        initialData={{
          appState: {
            openDialog: { name: "ttd", tab: "mermaid" },
          },
        }}
      />,
    );
  });

  it("should open mermaid popup when active tool is mermaid", async () => {
    const dialog = document.querySelector(".ttd-dialog")!;
    await waitFor(() => expect(dialog.querySelector("canvas")).not.toBeNull());
    expect(normalizeDialogSnapshot(dialog)).toMatchSnapshot();
    // flowchart edges as elbow arrows
    expect(
      MermaidToExcalidrawLib.parseMermaidToExcalidraw,
    ).toHaveBeenCalledWith(expect.any(String), {
      elbow: { flowchart: true },
    });
  });

  it("should show error in preview when mermaid library throws error", async () => {
    const dialog = document.querySelector(".ttd-dialog")!;

    expect(dialog).not.toBeNull();

    const selector = ".ttd-dialog-input";
    let editor = await getTextEditor({ selector, waitForEditor: true });

    expect(dialog.querySelector('[data-testid="mermaid-error"]')).toBeNull();

    // the sample definition is populated asynchronously after the editor
    // mounts - asserting straight away races it (and under `--update` a lost
    // race silently rewrites the snapshot to the empty interim state)
    await waitFor(() => expect(editor.textContent).not.toBe(""));
    expect(editor.textContent).toMatchSnapshot();

    updateTextEditor(editor, "flowchart TD1");
    editor = await getTextEditor({ selector, waitForEditor: false });

    expect(editor.textContent).toBe("flowchart TD1");
    expect(
      dialog.querySelector('[data-testid="mermaid-error"]'),
    ).toMatchInlineSnapshot("null");
  });

  it.each(["", "invalid"])(
    "does not insert the previous diagram after changing the input to %j",
    async (input) => {
      const dialog = document.querySelector(".ttd-dialog")!;
      const editor = await getTextEditor({ selector: ".ttd-dialog-input" });
      const insert = screen.getByRole("button", { name: "Insert" });
      await waitFor(() =>
        expect(dialog.querySelector("canvas")).not.toBeNull(),
      );

      updateTextEditor(editor, input);
      if (input) {
        await screen.findByTestId("ttd-dialog-output-error");
      } else {
        await waitFor(() => expect(dialog.querySelector("canvas")).toBeNull());
      }

      fireEvent.keyDown(editor, { key: KEYS.ENTER, [KEYS.CTRL_OR_CMD]: true });
      expect(window.h.elements).toHaveLength(0);
      expect(insert).toBeDisabled();

      updateTextEditor(editor, "flowchart TD\n Start --> Stop");
      await waitFor(() => expect(insert).toBeEnabled());
      fireEvent.click(insert);
      await waitFor(() => expect(window.h.elements.length).toBeGreaterThan(0));
    },
  );

  it("ignores a pending conversion when the input is cleared", async () => {
    const dialog = document.querySelector(".ttd-dialog")!;
    const editor = await getTextEditor({ selector: ".ttd-dialog-input" });
    const insert = screen.getByRole("button", { name: "Insert" });
    await waitFor(() => expect(dialog.querySelector("canvas")).not.toBeNull());

    const parse = vi.mocked(MermaidToExcalidrawLib.parseMermaidToExcalidraw);
    const pending = resolvablePromise<Awaited<ReturnType<typeof parse>>>();
    parse.mockReturnValueOnce(pending);
    const definition = "flowchart TD\n Slow --> Preview";
    updateTextEditor(editor, definition);
    await waitFor(() =>
      expect(parse).toHaveBeenCalledWith(definition, expect.anything()),
    );
    expect(insert).toBeDisabled();

    updateTextEditor(editor, "");
    await waitFor(() => expect(dialog.querySelector("canvas")).toBeNull());
    await act(async () => {
      pending.resolve({ elements: [{ type: "rectangle", x: 0, y: 0 }] });
    });
    expect(dialog.querySelector("canvas")).toBeNull();
    expect(insert).toBeDisabled();
  });

  it("should show a load error when a diagram chunk fails to load", async () => {
    const dialog = document.querySelector(".ttd-dialog")!;
    const selector = ".ttd-dialog-input";
    const editor = await getTextEditor({ selector, waitForEditor: true });

    updateTextEditor(editor, "sequenceDiagram");

    // shown once the retries failed too
    await waitFor(
      () =>
        expect(
          dialog.querySelector('[data-testid="ttd-dialog-output-load-error"]'),
        ).not.toBeNull(),
      { timeout: 3000 },
    );
    expect(
      dialog.querySelector('[data-testid="ttd-dialog-output-error"]'),
    ).toBeNull();
  });

  it("should retry a diagram chunk that failed to load", async () => {
    const dialog = document.querySelector(".ttd-dialog")!;
    const selector = ".ttd-dialog-input";
    const editor = await getTextEditor({ selector, waitForEditor: true });
    await waitFor(() => expect(dialog.querySelector("canvas")).not.toBeNull());

    const definition = "flowchart TD\n A --> B";
    const parse = vi.mocked(MermaidToExcalidrawLib.parseMermaidToExcalidraw);
    const parseImpl = parse.getMockImplementation()!;
    let failed = false;
    // the diagram's chunk fails to load once (e.g. a network blip)
    parse.mockImplementation(async (text, config) => {
      if (text === definition && !failed) {
        failed = true;
        throw new TypeError(
          "Failed to fetch dynamically imported module: http://localhost/assets/flowchart.js",
        );
      }
      return parseImpl(text, config);
    });
    onTestFinished(() => {
      parse.mockImplementation(parseImpl);
    });

    updateTextEditor(editor, definition);

    await waitFor(
      () =>
        expect(
          parse.mock.calls.filter(([text]) => text === definition),
        ).toHaveLength(2),
      { timeout: 2000 },
    );
    expect(
      dialog.querySelector('[data-testid="ttd-dialog-output-load-error"]'),
    ).toBeNull();
    expect(dialog.querySelector("canvas")).not.toBeNull();
  });
});
