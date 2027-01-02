/**
 * What is compared: sheets of cases, each in a cell of its own, so that a test that fails can say which one differs.
 */

export const CELL = { width: 160, height: 130 };
export const COLUMNS = 9;
const MARGIN = { left: 30, top: 35 };

type Point = [x: number, y: number];
/** Enough of an element for `restoreElements` to make the rest. */
export type Part = Record<string, any> & { id: string };
export type Case = {
  name: string;
  make: (o: { x: number; y: number; id: string }) => Part[];
};
export type Sheet = { cases: Case[] };

const { PI } = Math;
/** Whole turns and quarters are special in many places, the others aren't. */
const ANGLES = { "": 0, " turned a bit": 0.06, " turned": 0.5, " on its side": PI / 2, " turned far": 2.3 }; // prettier-ignore

const shape = (type: string, o: object): Part => ({
  id: "",
  type,
  strokeColor: "#1e1e1e",
  backgroundColor: "transparent",
  fillStyle: "solid",
  strokeWidth: 2,
  strokeStyle: "solid",
  roughness: 1,
  opacity: 100,
  seed: 7,
  angle: 0,
  width: 100,
  height: 64,
  ...o,
});

const through = (type: string, points: Point[], o: object) => {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return shape(type, {
    points,
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
    ...o,
  });
};

/** A line, arrow or stroke of the pen. Its points start at 0, 0, as in the editor, but it lies with its box in the cell. */
const path =
  (type: string, points: Point[], o: object = {}): Case["make"] =>
  ({ x, y, id }) => {
    const [[x0, y0]] = points;
    const from = points.map(([px, py]): Point => [px - x0, py - y0]);
    return [
      through(type, from, {
        id,
        x: x - Math.min(...from.map(([px]) => px)),
        y: y - Math.min(...from.map(([, py]) => py)),
        ...o,
      }),
    ];
  };

const one =
  (type: string, o: object = {}): Case["make"] =>
  ({ x, y, id }) =>
    [shape(type, { id, x, y, ...o })];

const text = (value: string, o: object = {}) => ({
  text: value,
  originalText: value,
  fontSize: 20,
  fontFamily: 5,
  textAlign: "left",
  verticalAlign: "top",
  lineHeight: 1.25,
  autoResize: true,
  containerId: null,
  width: 100,
  height: 25 * value.split("\n").length,
  ...o,
});

const turned = (name: string, make: (o: { angle: number }) => Case["make"]) =>
  Object.entries(ANGLES).map(([how, angle]) => ({
    name: name + how,
    make: make({ angle }),
  }));

// ---- paths

const closed = (points: Point[]): Point[] => [...points, points[0]];

const star = (tips: number, outer: number, inner: number) =>
  closed(
    Array.from({ length: 2 * tips }, (_, k): Point => {
      const r = k % 2 ? inner : outer;
      const a = (k / tips) * PI;
      return [r * Math.cos(a), r * Math.sin(a)];
    }),
  );

const OUTLINES: Record<string, Point[]> = {
  star: star(11, 46, 22),
  // its sides cross
  pentagram: closed(
    Array.from({ length: 5 }, (_, k): Point => {
      const a = (k * 4 * PI) / 5 + 0.2;
      return [44 * Math.cos(a), 44 * Math.sin(a)];
    }),
  ),
  // edges that are level but not at the top or the bottom
  "L shape": closed([[0, 0], [36, 0], [36, 50], [100, 50], [100, 80], [0, 80]]), // prettier-ignore
  comb: closed([[0, 0], [20, 0], [20, 44], [40, 44.3], [40, 4], [60, 4], [60, 44.6], [80, 44.1], [80, 0], [100, 0], [100, 80], [0, 80]]), // prettier-ignore
  // edges that are almost level
  wedges: closed([[0, 0], [100, 4], [0, 8], [100, 40], [0, 40.7], [100, 42], [100, 70], [50, 48], [0, 68]]), // prettier-ignore
  // thinner than a pixel, and then than half of one, when zoomed out
  teeth: closed([[0, 0], ...Array.from({ length: 50 }, (_, k): Point[] => [[100, k], [100, k + 0.45], [4, k + 0.45], [4, k + 1]]).flat(), [0, 50]]), // prettier-ignore
};

const wave = (n: number, width: number): Point[] =>
  Array.from({ length: n }, (_, k) => [
    (k / (n - 1)) * width,
    28 * Math.sin(k / 4.5) + k * 0.2,
  ]);
const curl = (n: number): Point[] =>
  Array.from({ length: n }, (_, k) => [
    16 * Math.cos(k / 3) + k * 1.4,
    26 * Math.sin(k / 3),
  ]);

const LOOP = closed(
  Array.from({ length: 40 }, (_, k): Point => {
    const a = (k / 20) * PI;
    const r = 38 + 7 * Math.sin(3 * a);
    return [r * Math.cos(a) * 1.15, r * Math.sin(a)];
  }),
);
const EIGHT = closed(
  Array.from({ length: 48 }, (_, k): Point => {
    const a = (k / 24) * PI;
    return [50 * Math.sin(a), 34 * Math.sin(2 * a)];
  }),
);
/** Has corners of all kinds: wide, narrow, and one where it goes on as before. */
const MANY: Point[] = [[0, 30], [20, 0], [30, 55], [50, 50], [70, 45], [64, 5], [100, 12], [92, 62]]; // prettier-ignore

// ---- sheets

const KINDS = ["rectangle", "diamond", "ellipse"];
const CORNERS = { roundness: { type: 3 } };
const CURVED = { roundness: { type: 2 } };
const GREEN = { backgroundColor: "#2f9e44" };
const NO_OUTLINE = { strokeColor: "transparent", roughness: 0, ...GREEN };
const PEN = { simulatePressure: true, pressures: [] };
const EVEN = {
  ...PEN,
  strokeWidth: 4,
  strokeOptions: { variability: "constant", streamline: 0.5 },
};
/** Of a pen that knows how hard it is pressed. */
const pressed = (points: Point[]) => ({
  simulatePressure: false,
  pressures: points.map((_, k) => 0.9 - 0.7 * Math.abs(Math.sin(k / 7))),
  strokeWidth: 4,
});
const ZIGZAG = Array.from({ length: 10 }, (_, k): Point => [k * 10, (k % 2) * 50]); // prettier-ignore
const DOT: Point[] = [[0, 0], [0.0001, 0.0001]]; // prettier-ignore

const PICTURE = { fileId: "picture.png", status: "saved", scale: [1, 1] };
/** In `images/`, all of the same: one of each format, and a JPEG that says it lies on its side. */
const PICTURES = ["png", "jpg", "jfif", "gif", "webp", "bmp", "ico", "avif", "svg"].map((type) => `picture.${type}`).concat("sideways.jpg"); // prettier-ignore

const CROP = { x: 20, y: 10, width: 60, height: 40, naturalWidth: 120, naturalHeight: 80 }; // prettier-ignore

const WEDGE = { arc: { start: 0.5, sweep: 2 }, ...GREEN };

/** A box with text in it. */
const labelled =
  (angle: number): Case["make"] =>
  ({ x, y, id }) =>
    [
      shape("rectangle", { id, x, y, angle, width: 112, height: 61, backgroundColor: "#ffd8a8", ...CORNERS, boundElements: [{ id: `${id}-label`, type: "text" }] }), // prettier-ignore
      shape("text", { ...text("boxed", { width: 52, textAlign: "center", verticalAlign: "middle" }), id: `${id}-label`, containerId: id, angle, x: x + 30, y: y + 18 }), // prettier-ignore
    ];

/** Puts it over the lower right corner of a frame that it is in. */
const framed =
  (make: Case["make"]): Case["make"] =>
  ({ x, y, id }) =>
    [
      ...make({ id: `${id}-in`, x: x + 25, y: y + 22 }).map((part) => ({
        ...part,
        frameId: id,
      })),
      shape("frame", { id, x, y, width: 90, height: 60, name: "Frame" }),
    ];

const HEADS = ["arrow", "triangle", "triangle_outline", "diamond", "diamond_outline", "circle", "circle_outline", "bar", "cardinality_one", "cardinality_many", "cardinality_one_or_many", "cardinality_exactly_one", "cardinality_zero_or_one", "cardinality_zero_or_many"]; // prettier-ignore

export const SHEETS: Record<string, Sheet> = {
  // Nothing covers the edges of a fill here.
  "fills without an outline": {
    cases: [
      ...KINDS.flatMap((kind) =>
        turned(kind, (o) => one(kind, { ...NO_OUTLINE, ...o })),
      ),
      ...turned("round rectangle", (o) =>
        one("rectangle", { ...NO_OUTLINE, ...CORNERS, ...o }),
      ),
      ...Object.entries(OUTLINES).flatMap(([name, points]) =>
        turned(name, (o) =>
          path("line", points, { ...NO_OUTLINE, polygon: true, ...o }),
        ),
      ),
      ...turned("curved star", (o) =>
        path("line", star(5, 44, 20), { ...NO_OUTLINE, ...CURVED, ...o }),
      ),
    ],
  },
  shapes: {
    cases: [
      ...KINDS.flatMap((kind) => [
        ...turned(`sketchy ${kind}`, (o) =>
          one(kind, { backgroundColor: "#a5d8ff", ...o }),
        ),
        ...["hachure", "cross-hatch", "zigzag"].map((fillStyle) => ({
          name: `${fillStyle} ${kind}`,
          make: one(kind, { fillStyle, angle: 0.3, ...GREEN }),
        })),
        ...["dashed", "dotted"].map((strokeStyle) => ({
          name: `${strokeStyle} ${kind}`,
          make: one(kind, { strokeStyle, roughness: 0, angle: 0.3 }),
        })),
        {
          name: `flat ${kind}`,
          make: one(kind, { height: 8, fillStyle: "hachure", ...GREEN }),
        },
        {
          name: `bold round ${kind}`,
          make: one(kind, { strokeWidth: 4, roughness: 2, ...CORNERS }),
        },
        {
          name: `see-through ${kind}`,
          make: one(kind, { opacity: 40, angle: 0.3, ...GREEN }),
        },
      ]),
      // what round corners were before
      ...[1, 2].map((type) => ({
        name: `rectangle with round corners of type ${type}`,
        make: one("rectangle", { roundness: { type }, ...GREEN }),
      })),
      { name: "wedge", make: one("ellipse", WEDGE) },
      {
        name: "turned wedge, hachure",
        make: one("ellipse", { ...WEDGE, fillStyle: "hachure", angle: 0.5 }),
      },
      ...Object.entries(OUTLINES).map(([name, points]) => ({
        name: `${name} with an outline`,
        make: path("line", points, { ...GREEN, polygon: true, angle: 0.5 }),
      })),
    ],
  },
  "lines and arrows with many points": {
    cases: Object.entries({ sharp: {}, round: CURVED }).flatMap(
      ([how, corners]) => [
        ...turned(`${how} line`, (o) =>
          path("line", MANY, { ...corners, ...o }),
        ),
        ...turned(
          `${how} arrow`,
          (o) =>
          path("arrow", MANY, { startArrowhead: "triangle", endArrowhead: "arrow", ...corners, ...o }), // prettier-ignore
        ),
        ...[1, 4].map((strokeWidth) => ({
          name: `${how} line, ${strokeWidth} wide`,
          make: path("line", MANY, { strokeWidth, roughness: 0, ...corners }),
        })),
        ...["dashed", "dotted"].map((strokeStyle) => ({
          name: `${how} ${strokeStyle} arrow`,
          make: path("arrow", MANY, { strokeStyle, endArrowhead: "arrow", ...corners }), // prettier-ignore
        })),
        // the ends are apart, but what is between is filled as if they were not
        ...["solid", "hachure"].map((fillStyle) => ({
          name: `${how} open line, ${fillStyle}`,
          make: path("line", MANY, { fillStyle, ...GREEN, ...corners }),
        })),
        {
          name: `${how} see-through line`,
          make: path("line", MANY, { strokeWidth: 4, opacity: 40, ...corners }),
        },
        {
          name: `${how} line that turns back on itself`,
          make: path("line", [[0, 0], [90, 20], [10, 24], [95, 60], [95, 60], [20, 30]], { strokeWidth: 4, ...corners }), // prettier-ignore
        },
      ],
    ),
  },
  "lines and arrows": {
    cases: [
      ...HEADS.flatMap((head) => [
        {
          name: `arrow with ${head}`,
          make: path("arrow", [[0, 0], [45, 45], [100, 20]], { endArrowhead: head, angle: 0.3, ...CURVED }), // prettier-ignore
        },
        {
          name: `arrow that is too short for ${head}`,
          make: path("arrow", [[0, 0], [14, 0]], { endArrowhead: head }), // prettier-ignore
        },
        {
          name: `bold see-through arrow with ${head} at both ends`,
          make: path("arrow", [[0, 0], [80, 20]], { startArrowhead: head, endArrowhead: head, strokeWidth: 4, opacity: 50 }), // prettier-ignore
        },
      ]),
      ...turned(
        "arrow",
        (o) =>
        path("arrow", [[0, 0], [100, 50]], { startArrowhead: "circle", endArrowhead: "arrow", ...o }), // prettier-ignore
      ),
      ...turned("bent line", (o) =>
        path(
          "line",
          [
            [0, 0],
            [50, 50],
            [100, 5],
          ],
          { roughness: 0, ...o },
        ),
      ),
      ...turned(
        "curved line",
        (o) =>
        path("line", [[0, 0], [30, 60], [70, 0], [100, 50]], { strokeWidth: 4, ...CURVED, ...o }), // prettier-ignore
      ),
      ...["dashed", "dotted"].map((strokeStyle) => ({
        name: `${strokeStyle} line`,
        make: path("line", [[0, 0], [30, 60], [100, 0]], { strokeStyle, ...CURVED }), // prettier-ignore
      })),
      // with this seed, its stroke starts right of its first point
      ...turned(
        "sketchy line",
        (o) =>
        path("line", [[0, 0], [30, 60], [100, 0]], { strokeStyle: "dashed", roughness: 2, seed: 8, ...CURVED, ...o }), // prettier-ignore
      ),
      {
        name: "thin line",
        make: path(
          "line",
          [
            [0, 0],
            [100, 7],
          ],
          { strokeWidth: 1 },
        ),
      },
      {
        name: "elbow arrow",
        make: path("arrow", [[0, 0], [50, 0], [50, 50], [100, 50]], { elbowed: true, endArrowhead: "arrow", roughness: 0 }), // prettier-ignore
      },
      {
        name: "arrow with a label",
        make: ({ x, y, id }) => [
          // not 60: in the middle between two pixels it is chance to which of them the label goes
          through("arrow", [[0, 0], [110, 61]], { id, x, y, endArrowhead: "arrow", boundElements: [{ id: `${id}-label`, type: "text" }] }), // prettier-ignore
          shape("text", { ...text("yes", { width: 32, textAlign: "center", verticalAlign: "middle" }), id: `${id}-label`, containerId: id, x: x + 39, y: y + 17 }), // prettier-ignore
        ],
      },
    ],
  },
  "strokes of the pen": {
    cases: [
      ...[0.5, 1, 4].flatMap((strokeWidth) =>
        turned(`wave of ${strokeWidth}`, (o) =>
          path("freedraw", wave(40, 100), { ...PEN, strokeWidth, ...o }),
        ),
      ),
      ...turned("curl", (o) =>
        path("freedraw", curl(60), { ...PEN, strokeWidth: 1, ...o }),
      ),
      ...turned(
        "almost level stroke",
        (o) =>
        path("freedraw", Array.from({ length: 20 }, (_, k): Point => [k * 5, k * 0.2]), { ...PEN, strokeWidth: 2, ...o }), // prettier-ignore
      ),
      { name: "dot", make: path("freedraw", DOT, { ...PEN, strokeWidth: 4 }) }, // prettier-ignore
      ...turned("even wave", (o) =>
        path("freedraw", wave(40, 100), { ...EVEN, ...o }),
      ),
      ...[0, 0.8].map((streamline) => ({
        name: `even zigzag, streamline ${streamline}`,
        make: path("freedraw", ZIGZAG, { ...EVEN, strokeOptions: { variability: "constant", streamline } }), // prettier-ignore
      })),
      { name: "even dot", make: path("freedraw", DOT, EVEN) },
      { name: "even stroke there and back", make: path("freedraw", [[0, 0], [60, 0], [0, 0]], EVEN) }, // prettier-ignore
      ...turned("pressed wave", (o) =>
        path("freedraw", wave(40, 100), { ...pressed(wave(40, 100)), ...o }),
      ),
      ...Object.entries({ "zigzag": ZIGZAG, "dot": DOT, "stroke of two points": [[0, 0], [90, 40]] as Point[], "stroke that has only begun": [[0, 0]] as Point[] }).map(([name, points]) => ({ name: `pressed ${name}`, make: path("freedraw", points, pressed(points)) })), // prettier-ignore
      // only a stroke that ends where it starts has a background
      ...turned("background", (o) =>
        path("freedraw", LOOP, { ...PEN, ...GREEN, strokeWidth: 1, ...o }),
      ),
      ...["hachure", "cross-hatch", "zigzag"].map((fillStyle) => ({
        name: `${fillStyle} background`,
        make: path("freedraw", LOOP, { ...PEN, ...GREEN, strokeWidth: 1, fillStyle }), // prettier-ignore
      })),
      {
        name: "see-through background",
        make: path("freedraw", LOOP, { ...PEN, ...GREEN, strokeWidth: 4, opacity: 40, angle: 0.5 }), // prettier-ignore
      },
      {
        name: "background of a loop that crosses itself",
        make: path("freedraw", EIGHT, { ...PEN, ...GREEN, strokeWidth: 2 }),
      },
      {
        name: "background without an outline",
        make: path("freedraw", LOOP, { ...PEN, ...GREEN, strokeColor: "transparent" }), // prettier-ignore
      },
    ],
  },
  text: {
    cases: [
      ...Object.entries({ Excalifont: 5, Nunito: 6, "Comic Shanns": 8 }).flatMap(([name, fontFamily]) => turned(name, (o) => one("text", text("Hello Brave\nnew World", { fontFamily, width: 121, ...o })))), // prettier-ignore
      ...["center", "right"].map((textAlign) => ({
        name: `text, ${textAlign}`,
        make: one("text", text("Hello\nBrave World", { textAlign, width: 116 })), // prettier-ignore
      })),
      { name: "small text", make: one("text", text("The quick brown fox", { fontSize: 11, width: 110, height: 14 })) }, // prettier-ignore
      { name: "pale text", make: one("text", text("half there", { opacity: 50, strokeColor: "#e03131" })) }, // prettier-ignore
      { name: "emoji and accents", make: one("text", text("😀👍🏽 Ắg̣̃", { fontSize: 28, width: 120, height: 35 })) }, // prettier-ignore
      { name: "text from right to left", make: one("text", text("السلام عليكم 12", { width: 160, textAlign: "right" })) }, // prettier-ignore
      ...turned("text in a box", ({ angle }) => labelled(angle)),
    ],
  },
  "images, links and notes": {
    cases: [
      ...turned("picture", (o) => one("image", { ...PICTURE, ...o })), // prettier-ignore
      ...PICTURES.flatMap((fileId) => [
        { name: fileId, make: one("image", { ...PICTURE, fileId }) },
        { name: `${fileId}, mirrored and turned`, make: one("image", { ...PICTURE, fileId, scale: [-1, 1], angle: 0.5 }) }, // prettier-ignore
      ]),
      { name: "cropped picture", make: one("image", { ...PICTURE, crop: CROP }) }, // prettier-ignore
      { name: "cropped picture, upside down", make: one("image", { ...PICTURE, crop: CROP, scale: [1, -1] }) }, // prettier-ignore
      { name: "round picture", make: one("image", { ...PICTURE, ...CORNERS }) }, // prettier-ignore
      { name: "round see-through picture", make: one("image", { ...PICTURE, ...CORNERS, opacity: 50, angle: 0.5 }) }, // prettier-ignore
      { name: "embed without a link", make: one("embeddable", GREEN) },
      { name: "iframe", make: one("iframe") },
      ...turned("linked rectangle", (o) => one("rectangle", { link: "https://example.com", ...o })), // prettier-ignore
      ...turned("linked text", (o) => one("text", text("linked", { width: 60, link: "https://example.com", ...o }))), // prettier-ignore
      ...turned("sticky note", ({ angle }) => one("stickynote", { angle, width: 80, height: 80, backgroundColor: "#ffec99" })), // prettier-ignore
    ],
  },
  // A frame cuts off all that is in it but arrows.
  frames: {
    cases: [
      { name: "empty frame", make: framed(() => []) },
      ...turned("rectangle", (o) => framed(one("rectangle", { ...GREEN, ...o }))), // prettier-ignore
      ...turned("shape without an outline", (o) => framed(one("ellipse", { ...NO_OUTLINE, ...o }))), // prettier-ignore
      ...turned("text", (o) => framed(one("text", text("Hello Brave\nnew World", { width: 121, ...o })))), // prettier-ignore
      ...turned("picture", (o) => framed(one("image", { ...PICTURE, ...o }))),
      ...turned("line", (o) => framed(path("line", MANY, { strokeWidth: 4, ...CURVED, ...o }))), // prettier-ignore
      { name: "arrow", make: framed(path("arrow", MANY, { endArrowhead: "arrow", ...CURVED })) }, // prettier-ignore
      { name: "stroke of the pen", make: framed(path("freedraw", wave(40, 100), { ...PEN, strokeWidth: 4 })) }, // prettier-ignore
      { name: "pen with a background", make: framed(path("freedraw", LOOP, { ...PEN, ...GREEN })) }, // prettier-ignore
      { name: "hachure", make: framed(one("diamond", { ...GREEN, fillStyle: "hachure" })) }, // prettier-ignore
      { name: "see-through shape", make: framed(one("ellipse", { ...GREEN, opacity: 40 })) }, // prettier-ignore
      { name: "sticky note", make: framed(one("stickynote", { width: 80, height: 80, backgroundColor: "#ffec99" })) }, // prettier-ignore
      { name: "link", make: framed(one("rectangle", { link: "https://example.com", width: 50 })) }, // prettier-ignore
      // the sign of a link isn't cut off
      { name: "link that reaches out of it", make: framed(one("rectangle", { link: "https://example.com", width: 72 })) }, // prettier-ignore
      { name: "wedge", make: framed(one("ellipse", WEDGE)) },
      { name: "embed", make: framed(one("embeddable", GREEN)) },
      ...Object.entries({
        "frame of the magic kind": { type: "magicframe" },
        "see-through frame": { opacity: 50 },
      }).map(([name, o]) => ({
        // prettier-ignore
        name,
        make: (at: Parameters<Case["make"]>[0]) =>
          framed(one("rectangle", GREEN))(at).map((part) =>
            part.type === "frame" ? { ...part, ...o } : part,
          ),
      })),
      { name: "box with a label", make: framed(labelled(0)) },
      { name: "turned box with a label", make: framed(labelled(0.5)) },
      { name: "shape that is all inside", make: framed(one("rectangle", { ...GREEN, width: 30, height: 20 })) }, // prettier-ignore
      {
        name: "shape over the frame that is not in it",
        make: ({ x, y, id }) => [
          shape("frame", { id, x, y, width: 90, height: 60, name: "Frame" }),
          shape("rectangle", { id: `${id}-in`, x: x + 40, y: y + 20, width: 80, ...GREEN }), // prettier-ignore
        ],
      },
    ],
  },
};

/** All elements of a sheet. Cases lie on fractions of a pixel, as what people draw does. */
export const elementsOf = ({ cases }: Sheet) =>
  cases.flatMap(({ make }, k) =>
    make({
      id: `case-${k}`,
      x: MARGIN.left + (k % COLUMNS) * CELL.width + (k % 3) * 0.3,
      y: MARGIN.top + Math.floor(k / COLUMNS) * CELL.height + (k % 4) * 0.2,
    }),
  );

/** One of each kind, to change. */
export const MIX: Sheet = {
  cases: Object.entries({
    "fills without an outline": ["star", "pentagram"],
    shapes: ["sketchy rectangle", "hachure ellipse", "see-through diamond"],
    "lines and arrows with many points": ["sharp line", "round arrow"],
    "lines and arrows": ["arrow with triangle", "arrow with a label"],
    "strokes of the pen": ["curl", "background"],
    text: ["Excalifont", "text in a box"],
    "images, links and notes": ["picture", "cropped picture", "linked rectangle", "sticky note"], // prettier-ignore
    frames: ["rectangle", "text", "picture", "arrow", "box with a label"],
  }).flatMap(([sheet, names]) =>
    SHEETS[sheet].cases.filter(({ name }) => names.includes(name)),
  ),
};
