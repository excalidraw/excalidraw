// #7798 follow-up: keyboard focus after a confirmation dialog closes while
// another one is still open. With handleKeyboardGlobally on two editors, one
// shortcut pressed outside both editors (on the host page) opens a dialog in
// each; a shortcut pressed inside an editor reaches that editor only (#12908).
// Once the top one is resolved, keyboard focus must land in the dialog that
// remains open, not on a canvas hidden behind it, in both the regular layout
// and the phone layout (fullscreen dialog with an extra close button). With no
// other dialog open, focus returns to the editor as before.
import React from "react";

import { KEYS } from "@excalidraw/common";

import { Excalidraw } from "../index";

import { act, fireEvent, render, waitFor } from "./test-utils";
import {
  renderTwoEditors,
  resetLeftoverConfirmDialogs,
} from "./helpers/twoEditors.test.helpers";

import type { FormFactor } from "./helpers/twoEditors.test.helpers";

const pressClearShortcut = (target: Element | Document) =>
  act(() => {
    fireEvent.keyDown(target, { key: KEYS.DELETE, [KEYS.CTRL_OR_CMD]: true });
  });

const active = () => document.activeElement as HTMLElement;

/** jsdom has no native Enter activation: click the focused button, which is
 * what a real Enter on it does */
const pressEnterOnFocused = () =>
  act(() => {
    fireEvent.click(active());
  });

const pressKeyOnFocused = (key: string, shiftKey = false) =>
  act(() => {
    fireEvent.keyDown(active(), { key, shiftKey });
  });

/** the button Dialog autofocuses: Cancel when a close button comes first */
const AUTOFOCUSED: Record<FormFactor, RegExp> = {
  desktop: /^confirm$/i,
  phone: /^cancel$/i,
};

/** jsdom has no layout: re-measure so UIOptions.getFormFactor applies */
const applyFormFactor = async (formFactor: FormFactor) => {
  act(() => {
    fireEvent.resize(window);
  });
  await waitFor(() => {
    const editors = document.querySelectorAll(".excalidraw-container");
    expect(editors.length).toBeGreaterThan(0);
    editors.forEach((editor) =>
      expect(editor.classList.contains("excalidraw--mobile")).toBe(
        formFactor === "phone",
      ),
    );
  });
};

const waitForFocusIn = async (element: Element) => {
  await waitFor(() => {
    expect(element.contains(document.activeElement)).toBe(true);
  });
};

beforeEach(async () => {
  await resetLeftoverConfirmDialogs();
});

describe.each<FormFactor>(["desktop", "phone"])(
  "focus after a confirmation dialog closes (%s layout)",
  (formFactor) => {
    const setup = async () => {
      const t = await renderTwoEditors({
        handleKeyboardGlobally: true,
        formFactor,
      });
      await applyFormFactor(formFactor);
      t.pageHeading().focus();
      pressClearShortcut(t.pageHeading());
      expect(t.modals()).toHaveLength(2);
      // [0] is A's, [1] (on top) is B's, which takes focus
      await waitForFocusIn(t.modals()[1]);
      expect(active().textContent).toMatch(AUTOFOCUSED[formFactor]);
      expect(t.modals()[1].querySelector(".Dialog__close") !== null).toBe(
        formFactor === "phone",
      );
      return t;
    };

    it("F1: confirming the top dialog moves focus into the remaining one", async () => {
      const t = await setup();

      t.clickIn(t.modals()[1], /^confirm$/i);
      expect(t.scene("B")).toBe("");
      expect(t.modals()).toHaveLength(1);

      // the same button the remaining dialog would autofocus
      expect(t.modals()[0].contains(active())).toBe(true);
      expect(active().textContent).toMatch(AUTOFOCUSED[formFactor]);
      expect(t.scene("A")).toBe("rectA");
    });

    it("F2: cancelling the top dialog moves focus into the remaining one; Enter there acts on its owner only", async () => {
      const t = await setup();

      t.clickIn(t.modals()[1], /^cancel$/i);
      expect(t.scene("B")).toBe("rectB");
      expect(t.modals()).toHaveLength(1);
      expect(t.modals()[0].contains(active())).toBe(true);

      // Enter on the focused (autofocused) button of A's dialog: Confirm in
      // the regular layout, Cancel in the phone layout. (jsdom has no native
      // Tab navigation; real Tab is covered by the Chrome run.)
      expect(active().textContent).toMatch(AUTOFOCUSED[formFactor]);
      pressEnterOnFocused();
      expect(t.modals()).toHaveLength(0);
      expect(t.scene("A")).toBe(formFactor === "desktop" ? "" : "rectA");
      expect(t.scene("B")).toBe("rectB");
      // no other dialog: back to the editor that owned the dialog
      expect(active()).toBe(t.container("A"));
    });

    it("F3: Escape on the top dialog moves focus into the remaining one; Escape there closes it", async () => {
      const t = await setup();

      pressKeyOnFocused(KEYS.ESCAPE);
      expect(t.modals()).toHaveLength(1);
      expect(t.modals()[0].contains(active())).toBe(true);

      pressKeyOnFocused(KEYS.ESCAPE);
      expect(t.modals()).toHaveLength(0);
      expect(t.scene("A")).toBe("rectA");
      expect(t.scene("B")).toBe("rectB");
      // Dialog restores the element focused when it opened: here the host
      // page heading the shortcut was pressed on (F6 covers A's canvas)
      expect(active()).toBe(t.pageHeading());
    });

    it("F4: Tab and Shift+Tab wrap inside the remaining dialog (focus trap)", async () => {
      const t = await setup();

      t.clickIn(t.modals()[1], /^confirm$/i);
      const remaining = t.modals()[0];
      expect(remaining.contains(active())).toBe(true);
      const buttons = Array.from(remaining.querySelectorAll("button"));
      const first = buttons[0];
      const last = buttons[buttons.length - 1];

      // Dialog's trap handles the edges (jsdom has no native Tab in between)
      act(() => last.focus());
      pressKeyOnFocused(KEYS.TAB);
      expect(active()).toBe(first);
      pressKeyOnFocused(KEYS.TAB, true);
      expect(active()).toBe(last);
    });

    it("F8: a click on the top dialog's backdrop also hands focus to the remaining dialog", async () => {
      const t = await setup();

      act(() => {
        fireEvent.click(t.modals()[1].querySelector(".Modal__background")!);
      });
      expect(t.modals()).toHaveLength(1);
      expect(t.modals()[0].contains(active())).toBe(true);
      expect(t.scene("A")).toBe("rectA");
      expect(t.scene("B")).toBe("rectB");
    });

    if (formFactor === "phone") {
      it("F9: the fullscreen dialog's close button also hands focus to the remaining dialog", async () => {
        const t = await setup();

        act(() => {
          fireEvent.click(t.modals()[1].querySelector(".Dialog__close")!);
        });
        expect(t.modals()).toHaveLength(1);
        expect(t.modals()[0].contains(active())).toBe(true);
        expect(active().textContent).toMatch(AUTOFOCUSED.phone);
      });
    }

    it("F5 (safeguard): with no other dialog open, Confirm returns focus to its editor", async () => {
      const t = await renderTwoEditors({ formFactor });
      await applyFormFactor(formFactor);

      t.container("B").focus();
      pressClearShortcut(t.container("B"));
      expect(t.modals()).toHaveLength(1);
      await waitForFocusIn(t.modals()[0]);

      t.clickIn(t.modals()[0], /^confirm$/i);
      expect(t.modals()).toHaveLength(0);
      expect(t.scene("B")).toBe("");
      expect(t.scene("A")).toBe("rectA");
      expect(active()).toBe(t.container("B"));
    });

    it("F6 (safeguard): with no other dialog open, Escape returns focus to the element focused before", async () => {
      const t = await renderTwoEditors({ formFactor });
      await applyFormFactor(formFactor);

      t.container("A").focus();
      pressClearShortcut(t.container("A"));
      await waitForFocusIn(t.modals()[0]);

      pressKeyOnFocused(KEYS.ESCAPE);
      expect(t.modals()).toHaveLength(0);
      expect(t.scene("A")).toBe("rectA");
      expect(active()).toBe(t.container("A"));
    });

    it("F7 (safeguard): a single editor is unchanged (Confirm and Cancel return focus to it)", async () => {
      const { container } = await render(
        <Excalidraw UIOptions={{ getFormFactor: () => formFactor }} />,
      );
      await applyFormFactor(formFactor);
      const editor = container.querySelector<HTMLElement>(
        ".excalidraw-container",
      )!;

      for (const label of [/^cancel$/i, /^confirm$/i]) {
        editor.focus();
        pressClearShortcut(editor);
        const modals = document.querySelectorAll(".Modal");
        expect(modals).toHaveLength(1);
        await waitForFocusIn(modals[0]);
        expect(active().textContent).toMatch(AUTOFOCUSED[formFactor]);

        act(() => {
          fireEvent.click(
            Array.from(modals[0].querySelectorAll("button")).find((b) =>
              label.test(b.textContent || ""),
            )!,
          );
        });
        expect(document.querySelectorAll(".Modal")).toHaveLength(0);
        expect(active()).toBe(editor);
      }
    });
  },
);
