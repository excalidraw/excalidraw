import React from "react";

import { reseed } from "@excalidraw/common";

import { CommandPalette, Excalidraw } from "../../index";
import { act, fireEvent, render, waitFor } from "../test-utils";

import { API } from "./api";

import type { ExcalidrawImperativeAPI } from "../../types";

export type EditorName = "A" | "B";

/** the layout an editor renders; "phone" shows dialogs fullscreen */
export type FormFactor = "desktop" | "phone";

/**
 * Two editors on one page, A mounted before B, each holding one rectangle.
 * Ownership of a (body-portaled) confirmation modal is asserted through
 * behaviour -- which canvas a Confirm clears -- and through modal counts.
 */
export const renderTwoEditors = async ({
  handleKeyboardGlobally = false,
  showA = true,
  strictMode = false,
  formFactor,
}: {
  handleKeyboardGlobally?: boolean;
  showA?: boolean;
  strictMode?: boolean;
  /** force a layout (jsdom has no real size); default: whatever it detects */
  formFactor?: FormFactor;
} = {}) => {
  reseed(7);
  const apis: Partial<Record<EditorName, ExcalidrawImperativeAPI>> = {};
  const rectA = API.createElement({
    type: "rectangle",
    id: "rectA",
    x: 300,
    y: 100,
  });
  const UIOptions = formFactor
    ? { getFormFactor: () => formFactor }
    : undefined;
  const rectB = API.createElement({
    type: "rectangle",
    id: "rectB",
    x: 300,
    y: 100,
  });

  const ui = (props: { showA?: boolean; keyA?: string } = {}) => {
    const tree = (
      <div>
        {/* host page content outside both editors (#12908) */}
        <h1 id="pageHeading" tabIndex={-1}>
          Two editors
        </h1>
        {(props.showA ?? showA) && (
          <div id="editorA" style={{ height: 500 }}>
            <Excalidraw
              key={props.keyA ?? "A"}
              handleKeyboardGlobally={handleKeyboardGlobally}
              UIOptions={UIOptions}
              initialData={{ elements: [rectA] }}
              onExcalidrawAPI={(api) => {
                if (api) {
                  apis.A = api;
                }
              }}
            >
              <CommandPalette />
            </Excalidraw>
          </div>
        )}
        <div id="editorB" style={{ height: 500 }}>
          <Excalidraw
            handleKeyboardGlobally={handleKeyboardGlobally}
            UIOptions={UIOptions}
            initialData={{ elements: [rectB] }}
            onExcalidrawAPI={(api) => {
              if (api) {
                apis.B = api;
              }
            }}
          >
            <CommandPalette />
          </Excalidraw>
        </div>
      </div>
    );
    return strictMode ? <React.StrictMode>{tree}</React.StrictMode> : tree;
  };

  const result = await render(ui());
  await waitFor(() => {
    if (showA) {
      expect(apis.A?.getSceneElements().length).toBe(1);
    }
    expect(apis.B?.getSceneElements().length).toBe(1);
  });

  /** ids of the non-deleted elements of an editor, e.g. "rectA" or "" */
  const scene = (name: EditorName) =>
    apis[name]!.getSceneElements()
      .map((element) => element.id)
      .join(",");

  const container = (name: EditorName) =>
    document.querySelector<HTMLElement>(
      `#editor${name} .excalidraw-container`,
    )!;

  /** a focusable element of the host page, outside both editors */
  const pageHeading = () =>
    document.querySelector<HTMLElement>("#pageHeading")!;

  /** open modals, in portal (= request) order; the last one is on top */
  const modals = () => Array.from(document.querySelectorAll(".Modal"));

  const button = (modal: Element, label: RegExp) =>
    Array.from(modal.querySelectorAll("button")).find((button) =>
      label.test(button.textContent || ""),
    )! as HTMLButtonElement;

  const clickIn = (modal: Element, label: RegExp) => {
    act(() => {
      fireEvent.click(button(modal, label));
    });
  };

  const openFromMenu = (name: EditorName) => {
    const editor = document.querySelector(`#editor${name}`)!;
    fireEvent.click(editor.querySelector(".dropdown-menu-button")!);
    const clear = editor.querySelector<HTMLElement>(
      '[data-testid="clear-canvas-button"]',
    );
    expect(clear).not.toBeNull();
    fireEvent.click(clear!);
  };

  const openFromCommandPalette = async (name: EditorName) => {
    act(() => {
      apis[name]!.updateScene({
        appState: { openDialog: { name: "commandPalette" } },
      });
    });
    let item: HTMLElement | undefined;
    await waitFor(() => {
      item = Array.from(
        document.querySelectorAll<HTMLElement>(".command-item"),
      ).find(
        (item) => item.querySelector(".name")?.textContent === "Clear canvas",
      );
      expect(item).toBeDefined();
    });
    fireEvent.click(item!);
  };

  return {
    apis,
    result,
    ui,
    scene,
    container,
    pageHeading,
    modals,
    button,
    clickIn,
    openFromMenu,
    openFromCommandPalette,
  };
};

/**
 * The editor-wide jotai store outlives a test. Cancels whatever confirmation
 * an earlier (possibly failed) test left behind, so tests stay independent on
 * both the fixed code and unmodified master, then unmounts.
 */
export const resetLeftoverConfirmDialogs = async () => {
  const { modals, clickIn, result } = await renderTwoEditors();
  for (let i = 0; i < 4 && modals().length; i++) {
    clickIn(modals()[modals().length - 1], /cancel/i);
  }
  result.unmount();
};
