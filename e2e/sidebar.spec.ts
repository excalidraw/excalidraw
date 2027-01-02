import { expect, test } from "@playwright/test";

import { getFocused, isFocusInEditor, openEditor } from "./helpers";

import type { Page } from "@playwright/test";

const isFocusInSidebar = (page: Page) =>
  page.evaluate(() => !!document.activeElement?.closest(".sidebar"));

/** Tabs until focus is in the sidebar, or leaves the editor */
const tabToSidebar = async (page: Page, key = "Tab") => {
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press(key);
    if (await isFocusInSidebar(page)) {
      return i + 1;
    }
    if (!(await isFocusInEditor(page))) {
      return null;
    }
  }
  return null;
};

test.beforeEach(async ({ page }) => {
  await openEditor(page);
});

test("opening the library from its trigger moves focus into it", async ({
  page,
}) => {
  const trigger = page.getByRole("button", { name: "Library" });
  await trigger.focus();

  await page.keyboard.press("Enter");

  await expect(page.locator(".sidebar")).toBeVisible();
  await expect.poll(() => isFocusInSidebar(page)).toBe(true);

  // and back to the trigger as it closes
  await page.keyboard.press("Escape");
  await expect(page.locator(".sidebar")).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("closing the library with its button gives focus back", async ({
  page,
}) => {
  const trigger = page.getByRole("button", { name: "Library" });
  await trigger.click();
  await expect.poll(() => isFocusInSidebar(page)).toBe(true);

  await page.locator(".sidebar").getByRole("button", { name: "Close" }).click();

  await expect(page.locator(".sidebar")).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("an open library comes after its trigger in Tab order", async ({
  page,
}) => {
  const trigger = page.getByRole("button", { name: "Library" });
  await trigger.click();
  await expect(page.locator(".sidebar")).toBeVisible();

  await trigger.focus();

  // after the controls next to the trigger, but before leaving the editor
  expect(await tabToSidebar(page), await getFocused(page)).not.toBeNull();
});

test("a docked library can be reached by Tab", async ({ page }) => {
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByTestId("sidebar-dock").click();
  await expect(page.locator(".sidebar--docked")).toBeVisible();
  // docked, the trigger is gone: start from the editor itself
  await page.locator(".excalidraw-container").focus();

  expect(await tabToSidebar(page), await getFocused(page)).not.toBeNull();
});

test("a library opened by the host doesn't take focus", async ({ page }) => {
  const menu = page.getByRole("button", { name: "Menu" });
  await menu.focus();

  await page.evaluate(() =>
    window.h.app.toggleSidebar({ name: "default", tab: "library" }),
  );

  await expect(page.locator(".sidebar")).toBeVisible();
  await expect(menu).toBeFocused();
});
