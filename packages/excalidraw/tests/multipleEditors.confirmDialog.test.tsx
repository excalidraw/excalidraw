// #7798: with several editors on one page, a clear-canvas confirmation must
// open only in (and act only on) the editor that requested it.
import React from "react";
import { vi } from "vitest";

import { KEYS, reseed } from "@excalidraw/common";

import { CommandPalette, Excalidraw } from "../index";

import { API } from "./helpers/api";
import {
  renderTwoEditors,
  resetLeftoverConfirmDialogs,
} from "./helpers/twoEditors.test.helpers";
import { act, fireEvent, render, waitFor } from "./test-utils";

import type { ExcalidrawImperativeAPI } from "../types";

// records the callbacks of every rendered confirmation dialog, so a test can
// keep one past the dialog's lifetime (a stale, late-firing callback)
const { renderedConfirmDialogs } = vi.hoisted(() => ({
  renderedConfirmDialogs: [] as { onConfirm(): void; onCancel(): void }[],
}));
vi.mock("../components/ConfirmDialog", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("../components/ConfirmDialog")
  >();
  const RealConfirmDialog = actual.default;
  return {
    ...actual,
    default: (props: React.ComponentProps<typeof RealConfirmDialog>) => {
      renderedConfirmDialogs.push(props);
      return <RealConfirmDialog {...props} />;
    },
  };
});

beforeEach(async () => {
  await resetLeftoverConfirmDialogs();
});

describe("clear canvas confirmation with multiple editors (#7798)", () => {
  describe("ownership in both directions (main menu)", () => {
    it("R1: A's request opens one dialog that clears A only", async () => {
      const t = await renderTwoEditors();

      t.openFromMenu("A");
      expect(t.modals()).toHaveLength(1);

      t.clickIn(t.modals()[0], /confirm/i);
      expect(t.modals()).toHaveLength(0);
      expect(t.scene("A")).toBe("");
      expect(t.scene("B")).toBe("rectB");
    });

    it("R2: B's request opens one dialog that clears B only", async () => {
      const t = await renderTwoEditors();

      t.openFromMenu("B");
      expect(t.modals()).toHaveLength(1);

      t.clickIn(t.modals()[0], /confirm/i);
      expect(t.modals()).toHaveLength(0);
      expect(t.scene("A")).toBe("rectA");
      expect(t.scene("B")).toBe("");
    });

    it("R1/R2: cancelling A's dialog leaves both editors intact", async () => {
      const t = await renderTwoEditors();

      t.openFromMenu("A");
      expect(t.modals()).toHaveLength(1);
      t.clickIn(t.modals()[0], /cancel/i);
      expect(t.modals()).toHaveLength(0);
      expect(t.scene("A")).toBe("rectA");
      expect(t.scene("B")).toBe("rectB");
    });
  });

  describe("simultaneous requests: one dialog per editor", () => {
    it("R3: cancelling A's dialog keeps B's pending dialog open", async () => {
      const t = await renderTwoEditors();

      t.openFromMenu("A");
      t.openFromMenu("B");
      expect(t.modals()).toHaveLength(2);

      // modals are portaled in request order: [0] is A's, [1] is B's
      t.clickIn(t.modals()[0], /cancel/i);
      expect(t.modals()).toHaveLength(1);
      expect(t.scene("A")).toBe("rectA");
      expect(t.scene("B")).toBe("rectB");

      // the remaining dialog is B's
      t.clickIn(t.modals()[0], /confirm/i);
      expect(t.modals()).toHaveLength(0);
      expect(t.scene("A")).toBe("rectA");
      expect(t.scene("B")).toBe("");
    });

    it("R3: Escape in B's dialog keeps A's pending dialog open", async () => {
      const t = await renderTwoEditors();

      t.openFromMenu("A");
      t.openFromMenu("B");
      expect(t.modals()).toHaveLength(2);

      act(() => {
        fireEvent.keyDown(t.modals()[1], { key: KEYS.ESCAPE });
      });
      expect(t.modals()).toHaveLength(1);
      expect(t.scene("A")).toBe("rectA");
      expect(t.scene("B")).toBe("rectB");

      t.clickIn(t.modals()[0], /confirm/i);
      expect(t.scene("A")).toBe("");
      expect(t.scene("B")).toBe("rectB");
    });

    it("R4: confirming A's dialog clears A only and keeps B's open", async () => {
      const t = await renderTwoEditors();

      t.openFromMenu("A");
      t.openFromMenu("B");
      expect(t.modals()).toHaveLength(2);

      t.clickIn(t.modals()[0], /confirm/i);
      expect(t.scene("A")).toBe("");
      expect(t.scene("B")).toBe("rectB");
      expect(t.modals()).toHaveLength(1);

      t.clickIn(t.modals()[0], /confirm/i);
      expect(t.modals()).toHaveLength(0);
      expect(t.scene("B")).toBe("");
    });

    it("R4: reverse order (B, then A), confirming the top (A's) dialog", async () => {
      const t = await renderTwoEditors();

      t.openFromMenu("B");
      t.openFromMenu("A");
      expect(t.modals()).toHaveLength(2);

      t.clickIn(t.modals()[1], /confirm/i);
      expect(t.scene("A")).toBe("");
      expect(t.scene("B")).toBe("rectB");
      expect(t.modals()).toHaveLength(1);

      t.clickIn(t.modals()[0], /cancel/i);
      expect(t.modals()).toHaveLength(0);
      expect(t.scene("B")).toBe("rectB");
    });

    it("a repeated request from the same editor still shows one dialog", async () => {
      const t = await renderTwoEditors();

      t.openFromMenu("A");
      t.openFromMenu("A");
      expect(t.modals()).toHaveLength(1);
      t.clickIn(t.modals()[0], /confirm/i);
      expect(t.modals()).toHaveLength(0);
      expect(t.scene("A")).toBe("");
      expect(t.scene("B")).toBe("rectB");
    });
  });

  describe("stale and duplicate callbacks", () => {
    /** the callbacks of the most recently rendered dialog */
    const latestDialog = () =>
      renderedConfirmDialogs[renderedConfirmDialogs.length - 1];

    it("R5b: a stale Confirm can't clear a newer drawing or another editor", async () => {
      const t = await renderTwoEditors();

      t.openFromMenu("A");
      expect(t.modals()).toHaveLength(1);
      const staleConfirm = latestDialog().onConfirm;

      t.clickIn(t.modals()[0], /confirm/i);
      expect(t.scene("A")).toBe("");
      expect(t.scene("B")).toBe("rectB");

      // A draws again and asks again
      act(() => {
        t.apis.A!.updateScene({
          elements: [
            API.createElement({ type: "ellipse", id: "newA", x: 10, y: 10 }),
          ],
        });
      });
      t.openFromMenu("A");
      expect(t.modals()).toHaveLength(1);

      // the first dialog's handler fires again (e.g. a double click)
      act(() => {
        staleConfirm();
      });
      expect(t.scene("A")).toBe("newA");
      expect(t.scene("B")).toBe("rectB");
      // ...and did not dismiss the newer request
      expect(t.modals()).toHaveLength(1);

      t.clickIn(t.modals()[0], /cancel/i);
      expect(t.scene("A")).toBe("newA");
    });

    it("R5b: a stale Cancel can't dismiss a newer request", async () => {
      const t = await renderTwoEditors();

      t.openFromMenu("A");
      const staleCancel = latestDialog().onCancel;
      t.clickIn(t.modals()[0], /cancel/i);
      expect(t.modals()).toHaveLength(0);

      t.openFromMenu("A");
      expect(t.modals()).toHaveLength(1);
      act(() => {
        staleCancel();
      });
      expect(t.modals()).toHaveLength(1);
      expect(t.scene("A")).toBe("rectA");
      expect(t.scene("B")).toBe("rectB");
    });

    it("R5b: A's stale Confirm can't touch B's pending request", async () => {
      const t = await renderTwoEditors();

      t.openFromMenu("A");
      const staleConfirm = latestDialog().onConfirm;
      t.clickIn(t.modals()[0], /cancel/i);

      t.openFromMenu("B");
      expect(t.modals()).toHaveLength(1);
      act(() => {
        staleConfirm();
      });
      expect(t.scene("A")).toBe("rectA");
      expect(t.scene("B")).toBe("rectB");
      expect(t.modals()).toHaveLength(1);
    });

    it("safeguard (passes on master too): a double click on Confirm clears A, never B", async () => {
      const t = await renderTwoEditors();

      t.openFromMenu("A");
      const confirm = t.button(t.modals()[0], /confirm/i);
      act(() => {
        fireEvent.click(confirm);
        fireEvent.click(confirm);
      });
      expect(t.modals()).toHaveLength(0);
      expect(t.scene("A")).toBe("");
      expect(t.scene("B")).toBe("rectB");
    });
  });

  describe("unmount and remount", () => {
    it("R6: unmounting A with a pending request leaves B's request alone and a remounted A shows no dialog", async () => {
      const t = await renderTwoEditors();

      t.openFromMenu("A");
      t.openFromMenu("B");
      expect(t.modals()).toHaveLength(2);

      t.result.rerender(t.ui({ showA: false }));
      expect(t.modals()).toHaveLength(1);
      expect(t.scene("B")).toBe("rectB");

      t.result.rerender(t.ui({ showA: true, keyA: "A2" }));
      await waitFor(() => expect(t.apis.A?.isDestroyed).toBeFalsy());
      // still only B's dialog
      expect(t.modals()).toHaveLength(1);

      t.clickIn(t.modals()[0], /confirm/i);
      expect(t.modals()).toHaveLength(0);
      expect(t.scene("B")).toBe("");
      expect(t.scene("A")).toBe("rectA");
    });

    it("S6: StrictMode double mount -- A's request opens one dialog that clears A only", async () => {
      const t = await renderTwoEditors({ strictMode: true });

      t.openFromMenu("A");
      expect(t.modals()).toHaveLength(1);
      t.clickIn(t.modals()[0], /confirm/i);
      expect(t.modals()).toHaveLength(0);
      expect(t.scene("A")).toBe("");
      expect(t.scene("B")).toBe("rectB");

      t.openFromMenu("B");
      expect(t.modals()).toHaveLength(1);
      t.clickIn(t.modals()[0], /cancel/i);
      expect(t.modals()).toHaveLength(0);
      expect(t.scene("B")).toBe("rectB");
    });
  });

  describe("command palette", () => {
    it("R9: the palette opened in A asks and clears in A only", async () => {
      const t = await renderTwoEditors();

      await t.openFromCommandPalette("A");
      await waitFor(() => expect(t.modals()).toHaveLength(1));
      t.clickIn(t.modals()[0], /confirm/i);
      expect(t.scene("A")).toBe("");
      expect(t.scene("B")).toBe("rectB");
    });

    it("R9: the palette opened in B asks and clears in B only", async () => {
      const t = await renderTwoEditors();

      await t.openFromCommandPalette("B");
      await waitFor(() => expect(t.modals()).toHaveLength(1));
      t.clickIn(t.modals()[0], /confirm/i);
      expect(t.scene("A")).toBe("rectA");
      expect(t.scene("B")).toBe("");
    });
  });
});

describe("clear canvas confirmation in a single editor (S1)", () => {
  const renderSingle = async () => {
    reseed(7);
    let api: ExcalidrawImperativeAPI | null = null;
    await render(
      <Excalidraw
        initialData={{
          elements: [
            API.createElement({ type: "rectangle", id: "rect", x: 300 }),
          ],
        }}
        onExcalidrawAPI={(value) => {
          api = value;
        }}
      >
        <CommandPalette />
      </Excalidraw>,
    );
    await waitFor(() => expect(api!.getSceneElements()).toHaveLength(1));
    const modals = () => Array.from(document.querySelectorAll(".Modal"));
    const clickIn = (label: RegExp) =>
      act(() => {
        fireEvent.click(
          Array.from(modals()[0].querySelectorAll("button")).find((b) =>
            label.test(b.textContent || ""),
          )!,
        );
      });
    const openFromMenu = () => {
      fireEvent.click(document.querySelector(".dropdown-menu-button")!);
      fireEvent.click(
        document.querySelector('[data-testid="clear-canvas-button"]')!,
      );
    };
    return {
      api: () => api!,
      modals,
      clickIn,
      openFromMenu,
      ids: () =>
        api!
          .getSceneElements()
          .map((e) => e.id)
          .join(","),
    };
  };

  it("menu: Cancel keeps, Escape keeps, Confirm clears", async () => {
    const s = await renderSingle();

    s.openFromMenu();
    expect(s.modals()).toHaveLength(1);
    expect(document.querySelector(".Modal")!.textContent).toContain(
      "Clear canvas",
    );
    s.clickIn(/cancel/i);
    expect(s.modals()).toHaveLength(0);
    expect(s.ids()).toBe("rect");

    s.openFromMenu();
    act(() => {
      fireEvent.keyDown(s.modals()[0], { key: KEYS.ESCAPE });
    });
    expect(s.modals()).toHaveLength(0);
    expect(s.ids()).toBe("rect");

    s.openFromMenu();
    s.clickIn(/confirm/i);
    expect(s.modals()).toHaveLength(0);
    expect(s.ids()).toBe("");
  });

  it("keyboard shortcut and command palette open the dialog", async () => {
    const s = await renderSingle();

    fireEvent.keyDown(document.querySelector(".excalidraw-container")!, {
      key: KEYS.DELETE,
      [KEYS.CTRL_OR_CMD]: true,
    });
    expect(s.modals()).toHaveLength(1);
    s.clickIn(/cancel/i);
    expect(s.ids()).toBe("rect");

    act(() => {
      s.api().updateScene({
        appState: { openDialog: { name: "commandPalette" } },
      });
    });
    let item: HTMLElement | undefined;
    await waitFor(() => {
      item = Array.from(
        document.querySelectorAll<HTMLElement>(".command-item"),
      ).find((i) => i.querySelector(".name")?.textContent === "Clear canvas");
      expect(item).toBeDefined();
    });
    fireEvent.click(item!);
    await waitFor(() => expect(s.modals()).toHaveLength(1));
    s.clickIn(/confirm/i);
    expect(s.ids()).toBe("");
  });
});
