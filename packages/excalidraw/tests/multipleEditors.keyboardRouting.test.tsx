// #12908: with `handleKeyboardGlobally`, an editor listens for keydown on
// `document`, so it must ignore key presses that start inside a *different*
// editor (including that editor's portaled dialogs) while still handling key
// presses that start outside every editor.
import React from "react";
import { createRoot } from "react-dom/client";

import { CODES, KEYS, reseed } from "@excalidraw/common";

import { Excalidraw, Footer } from "../index";

import { API } from "./helpers/api";
import { act, fireEvent, render, waitFor } from "./test-utils";

import type { ExcalidrawImperativeAPI, ExcalidrawProps } from "../types";

type EditorName = "A" | "B";

type EditorConfig = {
  global: boolean;
  interaction?: ExcalidrawProps["interaction"];
};

const MODIFIER = KEYS.CTRL_OR_CMD;

const renderEditors = async (configs: Record<EditorName, EditorConfig>) => {
  reseed(7);
  const apis: Partial<Record<EditorName, ExcalidrawImperativeAPI>> = {};

  const editor = (name: EditorName) => (
    <div id={`editor${name}`} style={{ height: 500 }}>
      <Excalidraw
        handleKeyboardGlobally={configs[name].global}
        interaction={configs[name].interaction}
        initialData={{
          elements: [
            API.createElement({
              type: "rectangle",
              id: `rect${name}`,
              x: 300,
              y: 100,
            }),
          ],
        }}
        onExcalidrawAPI={(api) => {
          if (api) {
            apis[name] = api;
          }
        }}
      />
    </div>
  );

  const result = await render(
    <div>
      <h1 id="heading" tabIndex={-1}>
        Host page
      </h1>
      <input id="hostInput" />
      {editor("A")}
      {editor("B")}
    </div>,
  );
  await waitFor(() => {
    expect(apis.A?.getSceneElements().length).toBe(1);
    expect(apis.B?.getSceneElements().length).toBe(1);
  });

  const api = (name: EditorName) => apis[name]!;
  return {
    result,
    api,
    container: (name: EditorName) =>
      document.querySelector<HTMLElement>(
        `#editor${name} .excalidraw-container`,
      )!,
    tool: (name: EditorName) => api(name).getAppState().activeTool.type,
    zoom: (name: EditorName) => api(name).getAppState().zoom.value,
    scrollY: (name: EditorName) => api(name).getAppState().scrollY,
    scene: (name: EditorName) =>
      api(name)
        .getSceneElements()
        .map((element) => element.id)
        .join(","),
    heading: () => document.getElementById("heading")!,
    hostInput: () => document.getElementById("hostInput") as HTMLInputElement,
  };
};

type Setup = Awaited<ReturnType<typeof renderEditors>>;

/** returns false when a listener called preventDefault() */
const key = (target: Element, init: KeyboardEventInit) => {
  let notPrevented = true;
  act(() => {
    notPrevented = fireEvent.keyDown(target, init);
  });
  return notPrevented;
};
const pressR = (target: Element) => key(target, { key: "r", code: "KeyR" });
const zoomIn = (target: Element) =>
  key(target, { key: "=", code: CODES.EQUAL, [MODIFIER]: true });

const other = (name: EditorName): EditorName => (name === "A" ? "B" : "A");

const BOTH_GLOBAL = { A: { global: true }, B: { global: true } };

describe("#12908 keyboard routing between editors", () => {
  describe("both editors handleKeyboardGlobally", () => {
    it.each<EditorName>(["A", "B"])(
      "R1: a tool shortcut pressed in %s changes only that editor's tool",
      async (name) => {
        const t = await renderEditors(BOTH_GLOBAL);
        pressR(t.container(name));
        expect(t.tool(name)).toBe("rectangle");
        expect(t.tool(other(name))).toBe("selection");
      },
    );

    it.each<EditorName>(["A", "B"])(
      "R2: the zoom-in shortcut pressed in %s zooms only that editor",
      async (name) => {
        const t = await renderEditors(BOTH_GLOBAL);
        zoomIn(t.container(name));
        expect(t.zoom(name)).toBeGreaterThan(1);
        expect(t.zoom(other(name))).toBe(1);
      },
    );

    it.each<EditorName>(["A", "B"])(
      "R3: select-all + Delete pressed in %s deletes only that editor's elements",
      async (name) => {
        const t = await renderEditors(BOTH_GLOBAL);
        key(t.container(name), { key: "a", code: "KeyA", [MODIFIER]: true });
        key(t.container(name), { key: KEYS.DELETE });
        expect(t.scene(name)).toBe("");
        expect(t.scene(other(name))).toBe(`rect${other(name)}`);
      },
    );

    it.each<EditorName>(["A", "B"])(
      "R10: '?' pressed in %s opens only that editor's help dialog",
      async (name) => {
        const t = await renderEditors(BOTH_GLOBAL);
        key(t.container(name), { key: "?", code: "Slash" });
        expect(t.api(name).getAppState().openDialog?.name).toBe("help");
        expect(t.api(other(name)).getAppState().openDialog).toBe(null);
        expect(document.querySelectorAll(".Modal")).toHaveLength(1);
      },
    );

    it("R4: keys typed inside A's (body-portaled) dialog do not reach B", async () => {
      const t = await renderEditors(BOTH_GLOBAL);
      act(() => {
        t.api("A").updateScene({ appState: { openDialog: { name: "help" } } });
      });
      const modal = await waitFor(() => {
        const modal = document.querySelector<HTMLElement>(".Modal");
        expect(modal).not.toBeNull();
        return modal!;
      });
      // the modal is portaled to <body>, outside A's container
      expect(t.container("A").contains(modal)).toBe(false);
      const content = modal.querySelector<HTMLElement>(".Modal__content")!;

      pressR(content);
      zoomIn(content);
      expect(t.tool("B")).toBe("selection");
      expect(t.zoom("B")).toBe(1);
    });

    it("R5: editors rendered in separate React roots are routed too", async () => {
      // A in the test root, B in a root of its own
      reseed(7);
      const apis: Partial<Record<EditorName, ExcalidrawImperativeAPI>> = {};
      const mount = (name: EditorName) => (
        <Excalidraw
          handleKeyboardGlobally={true}
          onExcalidrawAPI={(api) => {
            if (api) {
              apis[name] = api;
            }
          }}
        />
      );
      await render(<div id="editorA">{mount("A")}</div>);
      const hostB = document.createElement("div");
      hostB.id = "editorB";
      document.body.appendChild(hostB);
      const rootB = createRoot(hostB);
      act(() => {
        rootB.render(mount("B"));
      });
      await waitFor(() => {
        expect(apis.A).toBeDefined();
        expect(apis.B).toBeDefined();
      });
      try {
        const containerA = document.querySelector<HTMLElement>(
          "#editorA .excalidraw-container",
        )!;
        const containerB = hostB.querySelector<HTMLElement>(
          ".excalidraw-container",
        )!;
        pressR(containerA);
        expect(apis.A!.getAppState().activeTool.type).toBe("rectangle");
        expect(apis.B!.getAppState().activeTool.type).toBe("selection");

        key(containerB, { key: "o", code: "KeyO" });
        expect(apis.B!.getAppState().activeTool.type).toBe("ellipse");
        expect(apis.A!.getAppState().activeTool.type).toBe("rectangle");
      } finally {
        act(() => rootB.unmount());
        hostB.remove();
      }
    });

    it("R11: an editor nested inside another editor's UI owns its own key presses", async () => {
      // B is rendered inside A's footer, so B's container sits inside A's
      reseed(7);
      const apis: Partial<Record<EditorName, ExcalidrawImperativeAPI>> = {};
      const onApi =
        (name: EditorName) => (api: ExcalidrawImperativeAPI | null) => {
          if (api) {
            apis[name] = api;
          }
        };
      await render(
        <div id="editorA" style={{ height: 500 }}>
          <Excalidraw
            handleKeyboardGlobally={true}
            onExcalidrawAPI={onApi("A")}
          >
            <Footer>
              <div id="editorB" style={{ height: 200 }}>
                <Excalidraw
                  handleKeyboardGlobally={true}
                  onExcalidrawAPI={onApi("B")}
                />
              </div>
            </Footer>
          </Excalidraw>
        </div>,
      );
      await waitFor(() => {
        expect(apis.A).toBeDefined();
        expect(apis.B).toBeDefined();
      });
      const containerB = document.querySelector<HTMLElement>(
        "#editorB .excalidraw-container",
      )!;
      const containerA = document.querySelector<HTMLElement>(
        "#editorA .excalidraw-container",
      )!;
      expect(containerA.contains(containerB)).toBe(true);

      pressR(containerB);
      expect(apis.B!.getAppState().activeTool.type).toBe("rectangle");
      expect(apis.A!.getAppState().activeTool.type).toBe("selection");
    });

    it("S1 (safeguard): a key pressed outside every editor still reaches both", async () => {
      const t = await renderEditors(BOTH_GLOBAL);
      pressR(t.heading());
      expect(t.tool("A")).toBe("rectangle");
      expect(t.tool("B")).toBe("rectangle");

      zoomIn(document.body);
      expect(t.zoom("A")).toBeGreaterThan(1);
      expect(t.zoom("B")).toBeGreaterThan(1);
    });

    it("S2 (safeguard): typing in a host input outside the editors runs no shortcut", async () => {
      const t = await renderEditors(BOTH_GLOBAL);
      pressR(t.hostInput());
      expect(t.tool("A")).toBe("selection");
      expect(t.tool("B")).toBe("selection");
    });
  });

  describe("mixed: one default editor, one global editor", () => {
    it.each<[EditorName, EditorName]>([
      ["A", "B"],
      ["B", "A"],
    ])(
      "S9 (safeguard; these shortcuts already stopPropagation): %s default, %s global: a tool or zoom shortcut pressed in the default editor stays there",
      async (defaultName, globalName) => {
        const t = await renderEditors({
          [defaultName]: { global: false },
          [globalName]: { global: true },
        } as Record<EditorName, EditorConfig>);

        pressR(t.container(defaultName));
        zoomIn(t.container(defaultName));
        expect(t.tool(defaultName)).toBe("rectangle");
        expect(t.zoom(defaultName)).toBeGreaterThan(1);
        expect(t.tool(globalName)).toBe("selection");
        expect(t.zoom(globalName)).toBe(1);
      },
    );

    it.each<[EditorName, EditorName]>([
      ["A", "B"],
      ["B", "A"],
    ])(
      "S3 (safeguard): %s default, %s global: a shortcut pressed in the global editor stays there",
      async (defaultName, globalName) => {
        const t = await renderEditors({
          [defaultName]: { global: false },
          [globalName]: { global: true },
        } as Record<EditorName, EditorConfig>);

        pressR(t.container(globalName));
        expect(t.tool(globalName)).toBe("rectangle");
        expect(t.tool(defaultName)).toBe("selection");
      },
    );

    it.each<[EditorName, EditorName]>([
      ["A", "B"],
      ["B", "A"],
    ])(
      "R9: %s default, %s global: '?' and arrow keys pressed in the default editor (no stopPropagation) stay there",
      async (defaultName, globalName) => {
        const t = await renderEditors({
          [defaultName]: { global: false },
          [globalName]: { global: true },
        } as Record<EditorName, EditorConfig>);
        // select each editor's rectangle through the API
        for (const name of ["A", "B"] as const) {
          act(() => {
            t.api(name).updateScene({
              appState: { selectedElementIds: { [`rect${name}`]: true } },
            });
          });
        }
        const x = (name: EditorName) => t.api(name).getSceneElements()[0].x;
        const xGlobalBefore = x(globalName);
        const xDefaultBefore = x(defaultName);

        key(t.container(defaultName), {
          key: KEYS.ARROW_RIGHT,
          code: "ArrowRight",
        });
        expect(x(defaultName)).toBeGreaterThan(xDefaultBefore);
        expect(x(globalName)).toBe(xGlobalBefore);

        key(t.container(defaultName), { key: "?", code: "Slash" });
        expect(t.api(defaultName).getAppState().openDialog?.name).toBe("help");
        expect(t.api(globalName).getAppState().openDialog).toBe(null);
      },
    );

    it("S4 (safeguard): a key pressed outside every editor reaches only the global editor", async () => {
      const t = await renderEditors({
        A: { global: false },
        B: { global: true },
      });
      pressR(t.heading());
      expect(t.tool("A")).toBe("selection");
      expect(t.tool("B")).toBe("rectangle");
    });
  });

  describe("safeguards: default mode and single editors", () => {
    it.each<EditorName>(["A", "B"])(
      "S5: both default: a shortcut pressed in %s stays there; keys outside reach neither",
      async (name) => {
        const t = await renderEditors({
          A: { global: false },
          B: { global: false },
        });
        pressR(t.container(name));
        expect(t.tool(name)).toBe("rectangle");
        expect(t.tool(other(name))).toBe("selection");

        key(t.heading(), { key: "o", code: "KeyO" });
        expect(t.tool(name)).toBe("rectangle");
        expect(t.tool(other(name))).toBe("selection");
      },
    );

    it.each([true, false])(
      "S6: single editor, handleKeyboardGlobally=%s: own keys work; keys outside only when global",
      async (global) => {
        reseed(7);
        let api: ExcalidrawImperativeAPI | undefined;
        await render(
          <div>
            <h1 id="heading" tabIndex={-1}>
              Host page
            </h1>
            <Excalidraw
              handleKeyboardGlobally={global}
              onExcalidrawAPI={(value) => {
                api = value ?? undefined;
              }}
            />
          </div>,
        );
        await waitFor(() => expect(api).toBeDefined());
        const container = document.querySelector<HTMLElement>(
          ".excalidraw-container",
        )!;

        pressR(container);
        expect(api!.getAppState().activeTool.type).toBe("rectangle");

        key(document.getElementById("heading")!, { key: "o", code: "KeyO" });
        expect(api!.getAppState().activeTool.type).toBe(
          global ? "ellipse" : "rectangle",
        );
      },
    );
  });

  describe("non-interactive editors (navigation & browser-zoom listeners)", () => {
    const NAVIGATION = {
      global: true,
      interaction: { enabled: { navigation: true } },
    } as const;

    it.each<EditorName>(["A", "B"])(
      "R7: navigation-only editors: zoom and PageDown pressed in %s move only that editor",
      async (name) => {
        const t: Setup = await renderEditors({ A: NAVIGATION, B: NAVIGATION });
        const scrollYBefore = t.scrollY(other(name));

        zoomIn(t.container(name));
        key(t.container(name), { key: KEYS.PAGE_DOWN, code: "PageDown" });

        expect(t.zoom(name)).toBeGreaterThan(1);
        expect(t.zoom(other(name))).toBe(1);
        expect(t.scrollY(other(name))).toBe(scrollYBefore);
      },
    );

    it("S7 (safeguard): navigation-only editors: zoom pressed outside every editor still reaches both", async () => {
      const t = await renderEditors({ A: NAVIGATION, B: NAVIGATION });
      zoomIn(t.heading());
      expect(t.zoom("A")).toBeGreaterThan(1);
      expect(t.zoom("B")).toBeGreaterThan(1);
    });

    it("R8: browser zoom allowed in A is not blocked by a global non-interactive B", async () => {
      const t = await renderEditors({
        A: { global: true, interaction: { enabled: { browserZoom: true } } },
        B: { global: true, interaction: false },
      });
      // A lets the browser zoom; B must not preventDefault A's key press
      expect(zoomIn(t.container("A"))).toBe(true);
      // ...but B still blocks browser zoom for its own key presses
      expect(zoomIn(t.container("B"))).toBe(false);
    });

    it("S8 (safeguard): a global non-interactive editor still blocks browser zoom from outside every editor", async () => {
      const t = await renderEditors({
        A: { global: true, interaction: { enabled: { browserZoom: true } } },
        B: { global: true, interaction: false },
      });
      expect(zoomIn(t.heading())).toBe(false);
    });
  });
});
