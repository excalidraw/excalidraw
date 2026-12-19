import fs from "fs";
import path from "path";

import type { EditorInterface } from "@excalidraw/common";

import { Excalidraw } from "../index";

import { API } from "./helpers/api";
import { UI } from "./helpers/ui";
import { act, fireEvent, GlobalTestState, render, waitFor } from "./test-utils";

type FormFactor = EditorInterface["formFactor"];

const { h } = window;

// The editor's stable styling hooks are the parts in `data-exc-part`, a
// space-separated list (see UIPart). The docs list them all, and each
// region's part is on the element that draws its box: a host's
// `[data-exc-part~="toolbar"]` keeps matching the toolbar's panel, whatever
// the editor's classes and structure become.

const DOCS_FILE = path.resolve(
  __dirname,
  "../../../dev-docs/docs/@excalidraw/excalidraw/customizing-styles.mdx",
);
const TYPES_FILE = path.resolve(__dirname, "../types.ts");

const documentedParts = () => {
  const docs = fs.readFileSync(DOCS_FILE, "utf8");
  const section = docs.slice(docs.indexOf("## Styling hooks"));
  return new Set(
    [...section.matchAll(/^\| `([a-z-]+)` \|/gm)].map((match) => match[1]),
  );
};

const typedParts = () => {
  const types = fs.readFileSync(TYPES_FILE, "utf8");
  const union = types.match(/export type UIPart =([^;]+);/)![1];
  return new Set([...union.matchAll(/"([a-z-]+)"/g)].map((match) => match[1]));
};

const parts = (element: Element) =>
  (element.getAttribute("data-exc-part") ?? "").split(/\s+/).filter(Boolean);

/** the documented regions' boxes, by the editor's internal classes */
const REGION_BOXES = {
  toolbar: ".exc-app-toolbar",
  "main-menu": ".exc-main-menu > .exc-dropdown-menu-container",
  "context-menu": ".exc-context-menu > .exc-dropdown-menu-container",
  properties: [
    ".exc-app-menu__left",
    ".exc-compact-shape-actions-island",
    ".exc-mobile-shape-actions",
  ].join(", "),
  sidebar: ".exc-sidebar",
  dialog: ".exc-dialog .exc-modal__content > .exc-island",
} as const;

describe("styling hooks", () => {
  it("are typed as documented", () => {
    expect(typedParts()).toEqual(documentedParts());
  });

  const renderedParts = new Set<string>();
  const regionsFound = new Map<FormFactor, Set<string>>();

  const collect = (formFactor: FormFactor) => {
    for (const element of document.querySelectorAll("[data-exc-part]")) {
      for (const part of parts(element)) {
        renderedParts.add(part);
      }
    }
    for (const [part, selector] of Object.entries(REGION_BOXES)) {
      for (const element of document.querySelectorAll(selector)) {
        regionsFound.set(
          formFactor,
          new Set(regionsFound.get(formFactor)).add(part),
        );
        // a named region is a floating panel too
        expect(parts(element)).toEqual(["island", part]);
      }
    }
  };

  const openEverything = async (formFactor: FormFactor) => {
    await render(
      <Excalidraw UIOptions={{ getFormFactor: () => formFactor }} />,
    );
    fireEvent.resize(window);
    await waitFor(() =>
      expect(h.app.editorInterface.formFactor).toBe(formFactor),
    );
    collect(formFactor);

    // on phones, other dropdowns come before it (see toggleMenu)
    const mainMenuTrigger = document.querySelector(
      '[data-testid="main-menu-trigger"]',
    )!;
    fireEvent.click(mainMenuTrigger);
    collect(formFactor);
    fireEvent.click(mainMenuTrigger);

    UI.createElement("rectangle");
    collect(formFactor);

    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, {
      button: 2,
      clientX: 1,
      clientY: 1,
    });
    collect(formFactor);

    act(() =>
      h.app.setState({ openDialog: { name: "help" }, contextMenu: null }),
    );
    await waitFor(() =>
      expect(document.querySelector(".exc-help-dialog")).not.toBeNull(),
    );
    collect(formFactor);

    API.setAppState({ openDialog: null, openSidebar: { name: "default" } });
    collect(formFactor);
  };

  it.each<FormFactor>(["desktop", "phone"])(
    "mark the regions' boxes (%s)",
    openEverything,
  );

  it("mark every documented region", () => {
    expect(renderedParts).toEqual(documentedParts());
    expect(Object.fromEntries(regionsFound)).toEqual({
      desktop: new Set(Object.keys(REGION_BOXES)),
      phone: new Set(Object.keys(REGION_BOXES)),
    });
  });
});
