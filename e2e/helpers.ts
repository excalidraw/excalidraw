import { expect } from "@playwright/test";

import type { Page } from "@playwright/test";

/** Opens the editor with an empty scene, ready for input */
export const openEditor = async (page: Page) => {
  await page.goto("/");
  await page.waitForFunction(() => !!window.h?.app?.scene);
};

export const getElements = (page: Page) =>
  page.evaluate(() =>
    window.h.elements
      .filter((element) => !element.isDeleted)
      .map(({ type, x, y, strokeWidth }) => ({ type, x, y, strokeWidth })),
  );

export const getAppState = (page: Page) =>
  page.evaluate(() => {
    const {
      scrollX,
      scrollY,
      theme,
      activeTool,
      editingTextElement,
      openMenu,
    } = window.h.state;
    return {
      tool: activeTool.type,
      scrollX,
      scrollY,
      theme,
      openMenu,
      isEditingText: !!editingTextElement,
    };
  });

/** Draws a rectangle with the mouse, which leaves it selected */
export const drawRectangle = async (page: Page) => {
  await page.getByRole("button", { name: "Rectangle" }).click();
  await page.mouse.move(500, 400);
  await page.mouse.down();
  await page.mouse.move(620, 480, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => getElements(page)).toHaveLength(1);
};

/** Describes the focused element, for readable failures */
export const getFocused = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement;
    if (!element || element === document.body) {
      return "body";
    }
    const name =
      element.getAttribute("aria-label") ??
      element.getAttribute("title") ??
      element.getAttribute("name") ??
      "";
    return `${element.tagName.toLowerCase()} ${name}`.trim();
  });

export const isFocusInEditor = (page: Page) =>
  page.evaluate(
    () => !!document.activeElement?.closest(".excalidraw-container"),
  );
