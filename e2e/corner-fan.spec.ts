import { expect, test } from "@playwright/test";

import type { Page } from "@playwright/test";

type Point = { x: number; y: number };
type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

/** the playground's handle on the editor */
type Playground = Window & {
  excalidrawAPI?: {
    getAppState: () => { activeTool: { type: string } };
    radialPalette: {
      trace: {
        start: (options: { corner: Corner; origin: Point }) => void;
        move: (point: Point) => unknown;
        lift: () => boolean;
      };
    };
  };
};

// cornerFan.ts: the dock's radius, then the groups' band, then the items'
const DOCK = 84;
const GROUP_MID = DOCK + 76 / 2;
const ITEM_MID = DOCK + 76 + 124 / 2;

const cornerOf = async (page: Page, corner: Corner): Promise<Point> => {
  const size = page.viewportSize()!;
  return {
    x: corner.endsWith("left") ? 0 : size.width,
    y: corner.startsWith("top") ? 0 : size.height,
  };
};

/** `r` out from the corner and `angle` degrees off its top or bottom edge */
const polar = (corner: Corner, origin: Point, r: number, angle: number) => {
  const radians = (angle * Math.PI) / 180;
  return {
    x: origin.x + (corner.endsWith("left") ? 1 : -1) * r * Math.cos(radians),
    y: origin.y + (corner.startsWith("top") ? 1 : -1) * r * Math.sin(radians),
  };
};

const start = (page: Page, corner: Corner, origin: Point) =>
  page.evaluate(
    ([corner, origin]) =>
      (window as Playground).excalidrawAPI!.radialPalette.trace.start({
        corner,
        origin,
      }),
    [corner, origin] as const,
  );

const traceTo = (page: Page, point: Point) =>
  page.evaluate(
    (point) =>
      (window as Playground).excalidrawAPI!.radialPalette.trace.move(point),
    point,
  );

const fan = (page: Page) => page.getByTestId("radial-fan");

test.beforeEach(async ({ page }) => {
  await page.goto("/?theme=architect-parchment");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("radial-palette-puck")).toBeVisible();
});

test("a held dock's trace zooms into the tools and lifts on the rectangle", async ({
  page,
}, testInfo) => {
  const origin = await cornerOf(page, "bottom-left");
  await start(page, "bottom-left", origin);
  await expect(fan(page)).toBeVisible();
  await expect(fan(page)).toHaveAttribute("data-target", "dock");

  // up over the tools, the first group along the bottom edge
  await traceTo(page, polar("bottom-left", origin, GROUP_MID, 5));
  await expect(fan(page)).toHaveAttribute("data-target", "group:tools");
  await page.screenshot({ path: testInfo.outputPath("1-on-tools.png") });

  // out among the tools' eleven items, to the third: the rectangle
  await traceTo(page, polar("bottom-left", origin, ITEM_MID, (2.5 / 11) * 90));
  await expect(fan(page)).toHaveAttribute(
    "data-target",
    "item:tools/rectangle",
  );
  await page.screenshot({ path: testInfo.outputPath("2-on-rectangle.png") });

  expect(
    await page.evaluate(() =>
      (window as Playground).excalidrawAPI!.radialPalette.trace.lift(),
    ),
  ).toBe(true);
  await expect(fan(page)).toBeHidden();
  expect(
    await page.evaluate(
      () => (window as Playground).excalidrawAPI!.getAppState().activeTool.type,
    ),
  ).toBe("rectangle");
});

for (const corner of [
  "bottom-left",
  "bottom-right",
  "top-left",
  "top-right",
] as const) {
  test(`docked ${corner}, every group and item it opens is on screen`, async ({
    page,
  }, testInfo) => {
    const origin = await cornerOf(page, corner);
    const size = page.viewportSize()!;
    await start(page, corner, origin);
    await traceTo(page, polar(corner, origin, ITEM_MID, 45));
    await expect(fan(page).locator("[data-items]")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`${corner}.png`) });
    const cells = fan(page).locator(".RadialFan__cell path");
    const count = await cells.count();
    expect(count).toBeGreaterThan(3);
    // cells along the screen's edges start on it, so half their outline
    // may hang a pixel or two past it (Chromium counts it); no more
    const SLACK = 3;
    for (let i = 0; i < count; i++) {
      const box = (await cells.nth(i).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(-SLACK);
      expect(box.y).toBeGreaterThanOrEqual(-SLACK);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width + SLACK);
      expect(box.y + box.height).toBeLessThanOrEqual(size.height + SLACK);
    }
  });
}
