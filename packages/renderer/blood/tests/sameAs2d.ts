import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { addFiles, RATIO, settled, start } from "./browser";
import { CELL, COLUMNS, elementsOf, MIX, SHEETS } from "./sheets";

import type { Page } from "playwright";

import type { Editor } from "./browser";
import type { Part, Sheet } from "./sheets";

/** Pictures of what differs. */
const DIFFERENCES = path.join(import.meta.dirname, "differences");

type Scene = { elements: Part[]; appState: Record<string, unknown> };

let editors: Awaited<ReturnType<typeof start>>;
let version = 0;

const show = async ({ page }: Editor, { elements, appState }: Scene) => {
  version++;
  const changed = elements.map((element) => ({
    ...element,
    version,
    versionNonce: version,
  }));
  await page.evaluate(
    async ([elements, { zoom, ...appState }]) => {
      window.editor!.updateScene({
        elements: window.restoreElements(elements as any, null),
        appState: {
          scrollX: 0,
          scrollY: 0,
          ...appState,
          zoom: { value: zoom ?? 1 } as any,
        },
      });
      await new Promise(requestAnimationFrame);
    },
    [changed, appState] as const,
  );
};

const resize = (sheet: Sheet, zoom: number) => {
  const rows = Math.ceil(sheet.cases.length / COLUMNS);
  const size = {
    width: Math.ceil(COLUMNS * CELL.width * zoom),
    height: Math.ceil(rows * CELL.height * zoom),
  };
  return Promise.all(
    [editors.in2d, editors.inBlood].map(({ page }) =>
      page.setViewportSize(size),
    ),
  );
};

/** Does the same in both editors and compares what they show then, case by case. */
const expectTheSame = async (
  name: string,
  sheet: Sheet,
  act: (editor: Editor) => Promise<void>,
  { zoom = 1, isTurned = false } = {},
) => {
  const { in2d, inBlood } = editors;
  await resize(sheet, zoom);
  const pictures = await Promise.all(
    [in2d, inBlood].map(async (editor) => {
      await act(editor);
      return (await settled(editor.page)).toString("base64");
    }),
  );
  const scale = zoom * RATIO;
  const cell = {
    width: Math.floor(CELL.width * scale),
    height: Math.floor(CELL.height * scale),
  };
  const size = in2d.page.viewportSize()!;
  const { bad, picture } = await in2d.page.evaluate(
    (args) => window.compare(...args),
    [
      pictures as [string, string],
      sheet.cases.map(({ name, make }, k) => ({
        name,
        x: Math.floor((k % COLUMNS) * CELL.width * scale),
        y: Math.floor(Math.floor(k / COLUMNS) * CELL.height * scale),
        // Photos start at a whole pixel. In 2D they don't at most zooms, and are as blurry and as far off as if they were turned.
        isTurned:
          isTurned ||
          make({ x: 0, y: 0, id: "" }).some(
            ({ type, angle }) => angle || (type === "image" && zoom !== 1),
          ),
      })),
      cell,
      { width: size.width * RATIO, height: size.height * RATIO },
    ] as Parameters<typeof window.compare>,
  );
  if (picture) {
    const file = path.join(DIFFERENCES, `${name.replace(/\W+/g, "-")}.png`);
    await mkdir(DIFFERENCES, { recursive: true });
    await writeFile(file, Buffer.from(picture, "base64"));
    bad.push(`see ${file}`);
  }
  // after an error the 2D canvas takes over, and everything would be the same
  expect(inBlood.errors).toEqual([]);
  expect(bad).toEqual([]);
};

beforeAll(async () => {
  editors = await start();
  await Promise.all(
    [editors.in2d, editors.inBlood].map(async (editor) => {
      // loads the fonts
      await show(editor, { elements: elementsOf(SHEETS.text), appState: {} });
      await settled(editor.page);
      // Loads the images. Without the elements being there first, that starts up to half a second later, and looks settled.
      const pictures = elementsOf(SHEETS["images, links and notes"]);
      await show(editor, { elements: pictures, appState: {} });
      await addFiles(editor.page);
      await settled(editor.page);
    }),
  );
});

afterAll(() => editors?.stop());

const SCALES = [
  ...Object.entries(SHEETS).flatMap(([name, sheet]) =>
    // Records are made for the next power of two above it: one that is just that, and one that is just above the one before.
    [1, 0.53].map((zoom) => ({ name, sheet, zoom })),
  ),
  { name: "one of each", sheet: MIX, zoom: 2.3 },
];

it.each(SCALES)("$name, zoomed to $zoom", async ({ name, sheet, zoom }) => {
  const scene = { elements: elementsOf(sheet), appState: { zoom } };
  const act = (editor: Editor) => show(editor, scene);
  await expectTheSame(`${name} at ${zoom}`, sheet, act, { zoom });
});

// Most records stay as they are until a zoom ends. The 2D canvas stretches its pictures, so this is compared with what it
// shows afterwards, when elements are on whole pixels: with cases where that makes no difference.
it.each([
  ["fills without an outline", /^(wedges|teeth)/, 0.5],
  ["fills without an outline", /^(wedges|teeth)/, 0.25],
  // what is as large at every zoom
  ["frames", /^empty/, 2],
  ["images, links and notes", /^linked rectangle/, 2],
] as const)("%s %s, zooming from 1 to %s", async (from, names, zoom) => {
  const sheet = {
    cases: SHEETS[from].cases.filter(({ name }) => names.test(name)),
  };
  const act = async (editor: Editor) => {
    await show(editor, { elements: elementsOf(sheet), appState: { zoom: 1 } });
    await editor.page.waitForTimeout(400);
    // without the elements, which would get new records
    await editor.page.evaluate(
      (appState) => window.editor!.updateScene({ appState }),
      {
        zoom: { value: zoom as any },
        shouldCacheIgnoreZoom: editor === editors.inBlood,
      },
    );
  };
  await expectTheSame(`${from} zooming to ${zoom}`, sheet, act, { zoom });
});

type Change = {
  /** New properties of an element, when this share of the change is done. */
  element?: (element: Part, by: number) => object;
  appState?: (by: number) => object;
  /** The angle everything has at first. */
  from?: number;
  /** Whether it is turned in the end. */
  isTurned?: boolean;
};

const FRAMES = { enabled: true, name: true, outline: true, clip: true };

const CHANGES: Record<string, Change> = {
  turning: { element: (_, by) => ({ angle: by * 0.7 }), isTurned: true },
  "turning back": { element: (_, by) => ({ angle: 0.7 - by * 0.7 }), from: 0.7 }, // prettier-ignore
  moving: { element: ({ x, y }, by) => ({ x: x + by * 13.4, y: y + by * 7.7 }) }, // prettier-ignore
  resizing: { element: ({ type, width }, by) => (["rectangle", "image", "ellipse"].includes(type) ? { width: width - by * 20 } : {}) }, // prettier-ignore
  "changing colors": { element: () => ({ strokeColor: "#e03131", backgroundColor: "#ffec99" }) }, // prettier-ignore
  "changing text": { element: ({ text }) => (text ? { text: "no", originalText: "no" } : {}) }, // prettier-ignore
  deleting: { element: ({ id }) => ({ isDeleted: id.endsWith("1") }) },
  panning: { appState: (by) => ({ scrollX: by * 41.3, scrollY: by * 17.6 }) },
  "zooming in and back": { appState: (by) => ({ zoom: by < 1 ? 1 + by : 1 }) },
  "turning on the grid": { appState: () => ({ gridModeEnabled: true }) },
  "turning on the dark theme": { appState: () => ({ theme: "dark" }) },
  "turning off the cutting of frames": { appState: () => ({ frameRendering: { ...FRAMES, clip: false } }) }, // prettier-ignore
  "hiding frames": { appState: () => ({ frameRendering: { ...FRAMES, enabled: false } }) }, // prettier-ignore
  "taking it out of its frame": { element: () => ({ frameId: null }) },
  "changing the background": { appState: () => ({ viewBackgroundColor: "#fff9db" }) }, // prettier-ignore
};

const LIGHT = {
  frameRendering: FRAMES,
  gridModeEnabled: false,
  shouldCacheIgnoreZoom: false,
  theme: "light",
  viewBackgroundColor: "#ffffff",
};

describe("after", () => {
  /** One of each kind. Frames can't be turned. */
  const first = (angle = 0) =>
    elementsOf(MIX).map((element) =>
      element.type === "frame" ? element : { ...element, angle },
    );

  it.each(Object.entries(CHANGES))("%s", async (name, change) => {
    const { from, isTurned } = change;
    const act = async (editor: Editor) => {
      await show(editor, { elements: first(from), appState: LIGHT });
      await editor.page.waitForTimeout(400);
      for (const by of [0.5, 1]) {
        await show(editor, {
          elements: first(from).map((element) =>
            element.type === "frame"
              ? element
              : { ...element, ...change.element?.(element, by) },
          ),
          appState: { ...LIGHT, ...change.appState?.(by) },
        });
      }
    };
    await expectTheSame(`after ${name}`, MIX, act, { isTurned });
  });

  // takes a shorter way than an update of the scene, see Scene.getGroupMove
  it("dragging everything", async () => {
    await expectTheSame("after dragging", MIX, async (editor) => {
      const { page } = editor;
      const elements = first();
      await show(editor, {
        elements,
        appState: {
          ...LIGHT,
          selectedElementIds: Object.fromEntries(
            elements.map(({ id }) => [id, true]),
          ),
        },
      });
      await page.waitForTimeout(400);
      await page.mouse.move(300, 60);
      await page.mouse.down();
      await page.mouse.move(310, 65);
      await page.mouse.move(313, 68, { steps: 5 });
      await page.mouse.up();
      const x = await page.evaluate(
        () => window.editor!.getSceneElements()[0].x,
      );
      expect(x).toBeCloseTo(elements[0].x + 13);
    });
  });
});

describe("when Blood can't draw", () => {
  const scene = (version = 0) => ({
    elements: elementsOf(SHEETS.shapes).slice(0, COLUMNS),
    appState: { ...LIGHT, scrollX: version },
  });
  const isOn = ({ page }: Editor) =>
    page.evaluate(() => !!document.querySelector("canvas.blood"));

  const fails = (name: string) => (page: Page) =>
    page.evaluate((name) => {
      const { core } = window.blood as any;
      const fail = () => {
        throw new WebAssembly.RuntimeError("unreachable");
      };
      core.x = { ...core.x, [name]: fail };
    }, name);

  it.each<{
    when: string;
    init?: () => void;
    act?: (page: Page) => Promise<void>;
  }>([
    {
      when: "the browser has no WebGPU",
      init: () =>
        Object.defineProperty(Navigator.prototype, "gpu", { value: undefined }),
    },
    {
      when: "the graphics card is only software, in an older browser",
      init: () => {
        Object.defineProperty(window, "EXCALIDRAW_BLOOD_DEBUG", {
          get: () => false,
          set: () => {},
        });
        const proto = (window as any).GPUAdapter.prototype;
        Object.defineProperty(proto, "info", { value: {} });
        Object.defineProperty(proto, "isFallbackAdapter", { value: true });
      },
    },
    {
      when: "the graphics card is gone",
      act: (page) =>
        page.evaluate(() => (window.blood as any).gpu.device.destroy()),
    },
    { when: "the module fails in a frame", act: fails("rd_plan") },
    { when: "the module fails after a while", act: fails("rd_settle") },
  ])("2D takes over: $when", async ({ init, act }) => {
    const editor = await editors.another(init);
    const { page } = editor;
    await page.setViewportSize(editors.in2d.page.viewportSize()!);
    await show(editor, scene());
    if (act) {
      await page.waitForFunction(() => window.blood);
      await act(page);
      // the module is also called once this is over
      await page.evaluate(() =>
        window.editor!.updateScene({
          elements: window.editor!.getSceneElements().map((element) => ({
            ...element,
            angle: 0.3 as any,
            version: element.version + 1,
          })),
        }),
      );
    }
    await page.waitForTimeout(500);
    expect(await isOn(editor)).toBe(false);
    if (!act) {
      const files = await page.evaluate(() =>
        performance.getEntriesByType("resource").map(({ name }) => name),
      );
      expect(files.filter((name) => name.endsWith(".wasm"))).toEqual([]);
    }
    await Promise.all([editor, editors.in2d].map((e) => show(e, scene(9))));
    const [a, b] = await Promise.all(
      [editor, editors.in2d].map(({ page }) => settled(page)),
    );
    expect(a.equals(b)).toBe(true);
    await page.close();
  });

  it("turning GPU rendering off and on again gives Blood another try", async () => {
    const editor = await editors.another();
    const { page } = editor;
    await page.setViewportSize(editors.in2d.page.viewportSize()!);
    await show(editor, scene());
    await page.waitForFunction(() => window.blood);
    await page.evaluate(() => (window.blood as any).gpu.device.destroy());
    await page.waitForFunction(() => !document.querySelector("canvas.blood"));
    for (const gpuRenderingEnabled of [false, true]) {
      const { elements, appState } = scene(9);
      await show(editor, {
        elements,
        appState: { ...appState, gpuRenderingEnabled },
      });
    }
    await page.waitForFunction(() => document.querySelector("canvas.blood"));
    await page.close();
  });

  it("Blood goes on after the editor was hidden", async () => {
    const editor = await editors.another();
    await show(editor, scene());
    await editor.page.waitForFunction(() => window.blood);
    for (const display of ["none", ""]) {
      await editor.page.evaluate((display) => {
        document.getElementById("root")!.style.display = display;
      }, display);
      await editor.page.waitForTimeout(300);
      await show(editor, scene(9));
    }
    await editor.page.waitForTimeout(300);
    expect(await isOn(editor)).toBe(true);
    expect(editor.errors).toEqual([]);
    await editor.page.close();
  });
});
