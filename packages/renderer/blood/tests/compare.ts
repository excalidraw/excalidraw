type Cell = { name: string; x: number; y: number; isTurned: boolean };
type Size = { width: number; height: number };

const load = async (png: string, { width, height }: Size) => {
  const image = new Image();
  image.src = `data:image/png;base64,${png}`;
  await image.decode();
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, width, height);
};

/**
 * Counts the pixels of each cell in which two pictures clearly differ. Runs in the browser, which can read a PNG.
 *
 * Every renderer smooths an edge a bit differently, so a pixel counts when the mean of it and the eight around it differs. That
 * finds gaps, steps, lines that are too thick, and what is half a pixel off.
 *
 * When an element is turned, the 2D canvas turns a picture of it, which is then blurry and up to half a pixel off. There a pixel
 * counts when it is darker or lighter than all nine in the other picture. That still finds gaps, other colors and what is missing.
 */
export const compare = async (
  pictures: [png2d: string, pngBlood: string],
  cells: Cell[],
  cell: Size,
  size: Size,
) => {
  const [a, b] = await Promise.all(pictures.map((png) => load(png, size)));
  const { width, height } = size;
  const counts = cells.map(() => 0);
  const marks = new ImageData(width, height);

  const differs = (x: number, y: number, isTurned: boolean) => {
    for (let channel = 0; channel < 3; channel++) {
      let sum = 0;
      let [lowA, highA, lowB, highB] = [255, 0, 255, 0];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const at = ((y + dy) * width + x + dx) * 4 + channel;
          const [va, vb] = [a.data[at], b.data[at]];
          sum += va - vb;
          lowA = Math.min(lowA, va);
          highA = Math.max(highA, va);
          lowB = Math.min(lowB, vb);
          highB = Math.max(highB, vb);
        }
      }
      const at = (y * width + x) * 4 + channel;
      const [va, vb] = [a.data[at], b.data[at]];
      const off = isTurned
        ? Math.max(va - highB, lowB - va, vb - highA, lowA - vb) > 64
        : Math.abs(sum) / 9 > 40;
      if (off) {
        return true;
      }
    }
    return false;
  };

  cells.forEach(({ x, y, isTurned }, k) => {
    const right = Math.min(x + cell.width, width - 1);
    const bottom = Math.min(y + cell.height, height - 1);
    for (let py = Math.max(y, 1); py < bottom; py++) {
      for (let px = Math.max(x, 1); px < right; px++) {
        if (differs(px, py, isTurned)) {
          counts[k]++;
          marks.data.set([255, 0, 0, 255], (py * width + px) * 4);
        }
      }
    }
  });

  /** 2D, Blood and the pixels that count next to each other, a row for each of these cells. */
  const show = async (which: number[]) => {
    const canvas = new OffscreenCanvas(
      cell.width * 3 + 20,
      (cell.height + 10) * which.length,
    );
    const context = canvas.getContext("2d")!;
    which.forEach((k, row) => {
      [a, b, marks].forEach((picture, column) => {
        const part = new OffscreenCanvas(cell.width, cell.height);
        part.getContext("2d")!.putImageData(picture, -cells[k].x, -cells[k].y);
        const [x, y] = [column * (cell.width + 10), row * (cell.height + 10)];
        context.drawImage(part, x, y);
      });
    });
    const bytes = new Uint8Array(
      await (await canvas.convertToBlob()).arrayBuffer(),
    );
    return btoa(bytes.reduce((s, byte) => s + String.fromCharCode(byte), ""));
  };

  // Good ones have up to 89 pixels where Blood is darker, as thin lines overlap, and 61 where a thin gap that is turned is blurry
  // in 2D. Link icons that weren't turned with their element had 101.
  const bad = cells.flatMap(({ isTurned }, k) =>
    counts[k] > (isTurned ? 70 : 100) ? [k] : [],
  );
  return {
    bad: bad.map((k) => `${cells[k].name}: ${counts[k]} pixels`),
    picture: bad.length ? await show(bad) : null,
  };
};
