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

  test("keeps Delete, Backspace and arrows from the drawing", async ({
    page,
  }) => {
    const button = page.getByRole("button", { name: "Duplicate" });
    await button.focus();
    const before = await getElements(page);

    for (const key of ["Delete", "Backspace", "ArrowUp"]) {
      await page.keyboard.press(key);
    }

    expect(await getElements(page)).toEqual(before);
    // the arrow moves along the row, but focus stays in it
    expect(
      await page
        .getByRole("toolbar", { name: "Actions" })
        .evaluate((row) => row.contains(document.activeElement)),
    ).toBe(true);
  });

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

  test("move through the theme without changing it", async ({ page }) => {
    await page.getByRole("button", { name: "Menu" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("dropdown-menu")).toBeVisible();
    const { theme } = await getAppState(page);

    // the theme row comes after the menu items
    const themeRadios = page.locator('input[name="theme"]');
    for (let i = 0; i < 30; i++) {
      if (
        await themeRadios.evaluateAll((r) =>
          r.includes(document.activeElement as HTMLElement),
        )
      ) {
        break;
      }
      await page.keyboard.press("ArrowDown");
    }
    const first = await getFocused(page);
    expect(first).toMatch(/^input/);

    await page.keyboard.press("ArrowRight");
    expect(await getFocused(page)).not.toBe(first);
    expect((await getAppState(page)).theme).toBe(theme);

    await page.keyboard.press("Enter");
    await expect
      .poll(async () => (await getAppState(page)).theme)
      .not.toBe(theme);
  });

  test("reach the radio rows of a submenu", async ({ page }) => {
    await page.getByRole("button", { name: "Menu" }).focus();
    await page.keyboard.press("Enter");
    const preferences = page.getByRole("menuitem", { name: "Preferences" });
    for (let i = 0; i < 30; i++) {
      if (
        await preferences.evaluate((item) => item === document.activeElement)
      ) {
        break;
      }
      await page.keyboard.press("ArrowDown");
    }
    const boxSelection = page.getByRole("toolbar", {
      name: "Select on",
      exact: true,
    });
    const inputDevice = page.getByRole("toolbar", {
      name: "Input",
      exact: true,
    });
    const { boxSelectionMode } = await page.evaluate(() => window.h.state);

    // starts at the first row, though it comes before the first item
    await page.keyboard.press("ArrowRight");
    await expect(boxSelection.locator("input:checked")).toBeFocused();

    await page.keyboard.press("ArrowDown");
    await expect(inputDevice.locator("input:checked")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(
      page.getByRole("menuitem", { name: /Tool lock/ }),
    ).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await expect(boxSelection.locator("input:checked")).toBeFocused();

    // along the row without applying, then Enter applies
    await page.keyboard.press("ArrowRight");
    await expect(boxSelection.locator("input:not(:checked)")).toBeFocused();
    expect(await page.evaluate(() => window.h.state.boxSelectionMode)).toBe(
      boxSelectionMode,
    );
    await page.keyboard.press("Enter");
    await expect
      .poll(() => page.evaluate(() => window.h.state.boxSelectionMode))
      .not.toBe(boxSelectionMode);
  });
});

test("Escape in a submenu closes only the submenu", async ({ page }) => {
  await drawRectangle(page);
  const trigger = page.getByRole("button", { name: "Menu" });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const preferences = page.getByRole("menuitem", { name: "Preferences" });
  for (let i = 0; i < 30; i++) {
    if (await preferences.evaluate((item) => item === document.activeElement)) {
      break;
    }
    await page.keyboard.press("ArrowDown");
  }
  await page.keyboard.press("ArrowRight");
  const submenu = page.locator(".dropdown-submenu");
  await expect(submenu).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(submenu).toBeHidden();
  await expect(page.getByTestId("dropdown-menu")).toBeVisible();
  await expect(preferences).toBeFocused();
  // the editor didn't get it either
  expect(
    await page.evaluate(
      () => Object.keys(window.h.state.selectedElementIds).length,
    ),
  ).toBe(1);

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("dropdown-menu")).toBeHidden();
  await expect(trigger).toBeFocused();
});

test.describe("style rows", () => {
  test.beforeEach(async ({ page }) => {
    await drawRectangle(page);
  });

  test("are one Tab stop, moved through without applying", async ({ page }) => {
    const row = page.getByRole("toolbar", { name: "Stroke width" });
    const radios = row.locator('input[type="radio"]');
    const checked = row.locator("input:checked");
    const [{ strokeWidth }] = await getElements(page);
    await checked.focus();
    const index = await radios.evaluateAll((all) =>
      all.indexOf(document.activeElement as HTMLElement),
    );

    await page.keyboard.press("ArrowRight");
    await expect(radios.nth(index + 1)).toBeFocused();
    expect((await getElements(page))[0].strokeWidth).toBe(strokeWidth);

    await page.keyboard.press("Enter");
    await expect
      .poll(async () => (await getElements(page))[0].strokeWidth)
      .not.toBe(strokeWidth);

    // Tab leaves the row, Shift+Tab comes back to the same radio
    await page.keyboard.press("Tab");
    expect(
      await row.evaluate((el) => el.contains(document.activeElement)),
    ).toBe(false);
    await page.keyboard.press("Shift+Tab");
    await expect(radios.nth(index + 1)).toBeFocused();
  });

  test("move through radios clicked with the mouse without checking them", async ({
    page,
  }) => {
    const row = page.getByRole("toolbar", { name: "Stroke width" });
    const radios = row.locator('input[type="radio"]');
    const [{ strokeWidth, x }] = await getElements(page);
    const index = await radios.evaluateAll((all) =>
      all.findIndex((radio) => (radio as HTMLInputElement).checked),
    );

    await radios.nth(index).click({ force: true });
    await page.keyboard.press("ArrowRight");

    await expect(radios.nth(index + 1)).toBeFocused();
    expect((await getElements(page))[0]).toMatchObject({ strokeWidth, x });
  });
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
