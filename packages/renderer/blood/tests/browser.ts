import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { chromium } from "playwright";
import { build, preview } from "vite";

import type { Browser, Page } from "playwright";

const HERE = import.meta.dirname;

/** Screen pixels for one of the page. */
export const RATIO = 2;

/** Builds page.html, serves it, and opens it in both renderers. */
export const start = async () => {
  const outDir = await mkdtemp(path.join(tmpdir(), "blood-renderer-tests-"));
  const config = {
    root: HERE,
    configFile: false as const,
    logLevel: "error" as const,
    publicDir: path.resolve(HERE, "../../../../public"),
    resolve: { conditions: ["excalidraw-source"] },
    css: { preprocessorOptions: { scss: { api: "modern" as const } } },
    define: {
      "import.meta.env.PKG_NAME": '"@excalidraw/excalidraw"',
      "import.meta.env.PKG_VERSION": '"0.0.0"',
    },
    build: {
      outDir,
      minify: false,
      target: "esnext",
      rollupOptions: { input: path.join(HERE, "page.html") },
    },
  };
  await build(config);
  const server = await preview({ ...config, preview: { port: 0 } });
  const url = `${server.resolvedUrls!.local[0]}page.html`;
  const args = [
    // WebGPU on a graphics card that is only software, so that every computer makes the same pictures
    "--enable-unsafe-webgpu",
    "--use-webgpu-adapter=swiftshader",
    "--enable-features=Vulkan",
    "--use-vulkan=swiftshader",
    // not "vulkan", which needs a driver that CI doesn't have
    "--use-angle=swiftshader",
    "--disable-accelerated-2d-canvas",
    "--disable-gpu-rasterization",
    // otherwise Linux puts the letters of unturned text on whole pixels, and those of turned text not
    "--font-render-hinting=none",
  ];
  const browsers = await Promise.all(
    [1, 2].map(() => chromium.launch({ args })),
  );
  const [in2d, inBlood] = await Promise.all([
    open(browsers[0], url),
    open(browsers[1], `${url}?blood`),
  ]);
  await inBlood.page.waitForFunction(() => window.blood);
  return {
    in2d,
    inBlood,
    /** Another page with the Blood renderer, where `init` runs before anything else. */
    another: (init?: () => void) => open(browsers[1], `${url}?blood`, init),
    stop: async () => {
      await Promise.all(browsers.map((browser) => browser.close()));
      await server.close();
      await rm(outDir, { recursive: true });
    },
  };
};

export type Editor = Awaited<ReturnType<typeof open>>;

const open = async (browser: Browser, url: string, init?: () => void) => {
  const page = await browser.newPage({ deviceScaleFactor: RATIO });
  if (init) {
    await page.addInitScript(init);
  }
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") {
      errors.push(message.text());
    }
  });
  await page.goto(url);
  await page.waitForFunction(() => window.editor);
  return { page, errors };
};

const IMAGES = path.join(HERE, "images");
const TYPES: Record<string, string> = { svg: "svg+xml", jpg: "jpeg", ico: "x-icon" }; // prettier-ignore

/** Gives the editor the pictures that the images of the sheets show. Their ids are the names of the files. */
export const addFiles = async (page: Page) => {
  const files = await Promise.all(
    (
      await readdir(IMAGES)
    ).map(async (id) => {
      const type = path.extname(id).slice(1);
      const mimeType = `image/${TYPES[type] ?? type}`;
      const data = await readFile(path.join(IMAGES, id), "base64");
      return { id, mimeType, dataURL: `data:${mimeType};base64,${data}` };
    }),
  );
  await page.evaluate((files) => {
    window.editor!.addFiles(
      files.map((file) => ({ ...file, created: 1 } as any)),
    );
  }, files);
};

/** What the page shows, once it stays the same: pictures, fonts and sharper text come later. */
export const settled = async (page: Page) => {
  let last = await page.screenshot();
  for (let tries = 0; tries < 40; tries++) {
    await page.waitForTimeout(250);
    const next = await page.screenshot();
    if (next.equals(last)) {
      return next;
    }
    last = next;
  }
  throw new Error("The picture never stays the same.");
};
