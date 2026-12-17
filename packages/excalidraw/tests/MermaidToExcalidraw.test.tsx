import { expect, onTestFinished, vi } from "vitest";

import * as MermaidToExcalidrawLib from "@excalidraw/mermaid-to-excalidraw";
import { pointFrom } from "@excalidraw/math";

import type { LocalPoint } from "@excalidraw/math";

import { Excalidraw } from "../index";

import { mockMermaidToExcalidraw } from "./helpers/mocks";
import { getTextEditor, updateTextEditor } from "./queries/dom";
import { render, waitFor } from "./test-utils";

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
    .querySelectorAll<HTMLElement>(".exc-ttd-dialog-content")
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
    const dialog = document.querySelector(".exc-ttd-dialog")!;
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
    const dialog = document.querySelector(".exc-ttd-dialog")!;

    expect(dialog).not.toBeNull();

    const selector = ".exc-ttd-dialog-input";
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

  it("should show a load error when a diagram chunk fails to load", async () => {
    const dialog = document.querySelector(".exc-ttd-dialog")!;
    const selector = ".exc-ttd-dialog-input";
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
    const dialog = document.querySelector(".exc-ttd-dialog")!;
    const selector = ".exc-ttd-dialog-input";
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
