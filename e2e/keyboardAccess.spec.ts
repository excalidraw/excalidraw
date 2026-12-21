import { expect, test } from "@playwright/test";

import {
  drawRectangle,
  getAppState,
  getElements,
  getFocused,
  isFocusInEditor,
  openEditor,
} from "./helpers";

test.beforeEach(async ({ page }) => {
  await openEditor(page);
});

test.describe("Tab", () => {
  test("moves from the editor to its controls, and out of it", async ({
    page,
  }) => {
    await page.locator(".excalidraw-container").focus();

    await page.keyboard.press("Tab");
    expect(await getFocused(page)).not.toBe("div Excalidraw editor");

    let hasLeft = false;
    for (let i = 0; i < 80 && !hasLeft; i++) {
      await page.keyboard.press("Tab");
      hasLeft = !(await isFocusInEditor(page));
    }
    expect(hasLeft).toBe(true);
  });

  test("changes the type of a selected shape from the editor", async ({
    page,
  }) => {
    await drawRectangle(page);
    await page.locator(".excalidraw-container").focus();

    await page.keyboard.press("Tab");

    expect(await getFocused(page)).toBe("div Excalidraw editor");
  });
});

test.describe("a focused button, with a shape selected", () => {
  test.beforeEach(async ({ page }) => {
    await drawRectangle(page);
  });

  for (const key of ["Enter", "Space"]) {
    test(`is pressed by ${key}`, async ({ page }) => {
      await page.getByRole("button", { name: "Duplicate" }).focus();

      await page.keyboard.press(key);

      await expect.poll(() => getElements(page)).toHaveLength(2);
      expect(await getAppState(page)).toMatchObject({ isEditingText: false });
    });
  }

  test("leaves Space to pan after being clicked with the mouse", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "Duplicate" }).click();
    await expect.poll(() => getElements(page)).toHaveLength(2);
    const { scrollX } = await getAppState(page);

    await page.mouse.move(300, 600);
    await page.keyboard.down("Space");
    await page.mouse.down();
    await page.mouse.move(400, 600, { steps: 5 });
    await page.mouse.up();
    await page.keyboard.up("Space");

    expect((await getAppState(page)).scrollX).not.toBe(scrollX);
    expect(await getElements(page)).toHaveLength(2);
  });
});

test("shortcuts work from a button reached by Tab", async ({ page }) => {
  await page.locator(".excalidraw-container").focus();
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press("Tab");
    if ((await getFocused(page)) === "button Library") {
      break;
    }
  }
  expect(await getFocused(page)).toBe("button Library");

  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Help" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect.poll(() => getFocused(page)).toBe("button Library");

  // choosing a tool moves on to the canvas
  await page.keyboard.press("r");
  expect(await getAppState(page)).toMatchObject({ tool: "rectangle" });
  expect(await getFocused(page)).toBe("div Excalidraw editor");
});

test("choosing a tool from the welcome screen doesn't lose focus", async ({
  page,
}) => {
  // the button disappears with the welcome screen
  const button = page.locator(".welcome-screen-menu-item").first();
  await button.focus();

  await page.keyboard.press("r");

  await expect(button).toBeHidden();
  expect(await getFocused(page)).toBe("div Excalidraw editor");
});

test.describe("menus", () => {
  test("keep letters, to find an item", async ({ page }) => {
    await page.getByRole("button", { name: "Menu" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("dropdown-menu")).toBeVisible();

    await page.keyboard.press("r");

    await expect(
      page.getByRole("menuitem", { name: "Reset the canvas" }),
    ).toBeFocused();
    expect(await getAppState(page)).toMatchObject({ tool: "selection" });
  });

  for (const key of ["Enter", "Space", "ArrowDown"]) {
    test(`open with ${key} and give focus back on Escape`, async ({ page }) => {
      const trigger = page.getByRole("button", { name: "Menu" });
      await trigger.focus();

      await page.keyboard.press(key);
      await expect(page.getByTestId("dropdown-menu")).toBeVisible();
      await expect.poll(() => getFocused(page)).not.toBe("button Menu");

      await page.keyboard.press("Escape");
      await expect(page.getByTestId("dropdown-menu")).toBeHidden();
      await expect(trigger).toBeFocused();
    });
  }
});

test("export toggles change once per Space", async ({ page }) => {
  await drawRectangle(page);
  await page.keyboard.press("Control+Shift+E");
  const toggle = page.locator('input[name="exportBackgroundSwitch"]');
  await expect(toggle).toBeVisible();
  const checked = await toggle.isChecked();
  await toggle.focus();

  await page.keyboard.press("Space");
  await expect(toggle).toBeChecked({ checked: !checked });

  await page.keyboard.press("Space");
  await expect(toggle).toBeChecked({ checked });
});
