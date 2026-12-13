import {
  distanceToLineSegment,
  lineSegment,
  pointFrom,
  polygonFromPoints,
  polygonIncludesPoint,
  pointsOnBezierCurves,
} from "@excalidraw/math";
import { ROUNDNESS, arrayToMap, reseed } from "@excalidraw/common";
import { RoughGenerator } from "@excalidraw/sloppy";

import {
  canSplitPoints,
  generateSplitCurves,
  getCurveBreaks,
  hasCurvedSegments,
  getSharpPoints,
  getSplitPointGroups,
  getSplitPoints,
  isSplitPoint,
  shiftSplitPointsOnDelete,
  shiftSplitPointsOnDuplicate,
  shiftSplitPointsOnInsert,
  toggleSplitPoint,
} from "@excalidraw/element/splitPoints";
import {
  generateLinearCollisionShape,
  getElementShape,
} from "@excalidraw/element/shape";
import { LinearElementEditor } from "@excalidraw/element/linearElementEditor";
import {
  mutateElement,
  newElementWith,
} from "@excalidraw/element/mutateElement";
import {
  getElementBounds,
  getElementPointsCoords,
  getResizedElementAbsoluteCoords,
} from "@excalidraw/element/bounds";
import { transformElements } from "@excalidraw/element/resizeElements";
import { convertToExcalidrawElements } from "@excalidraw/element/transform";

import { CaptureUpdateAction } from "@excalidraw/history";

import type { GlobalPoint, LocalPoint, Radians } from "@excalidraw/math";

import type {
  ExcalidrawArrowElement,
  ExcalidrawLineElement,
  ExcalidrawLinearElement,
  NonDeleted,
} from "@excalidraw/element/types";

import { Excalidraw, exportScene } from "../../index";
import { actionDeleteSelected, actionDuplicateSelection } from "../../actions";
import {
  actionChangeArrowType,
  actionChangeRoundness,
} from "../../actions/actionProperties";
import { restoreElements } from "../../data/restore";
import { API } from "../helpers/api";
import { Keyboard, Pointer } from "../helpers/ui";
import { act, render, unmountComponent } from "../test-utils";

const { h } = window;
const mouse = new Pointer("mouse");

const distanceToOutline = (point: LocalPoint, outline: readonly LocalPoint[]) =>
  Math.min(
    ...outline.map((vertex, idx) =>
      distanceToLineSegment(
        point,
        lineSegment(vertex, outline[(idx + 1) % outline.length]),
      ),
    ),
  );

const basePoints = () => [
  pointFrom<LocalPoint>(0, 0),
  pointFrom<LocalPoint>(100, 100),
  pointFrom<LocalPoint>(200, 0),
];

type SplitOverrides<T> = Omit<Partial<T>, "splitPoints"> & {
  splitPoints?: readonly number[] | null;
};

const createArrow = (
  overrides: SplitOverrides<ExcalidrawArrowElement> = {},
): NonDeleted<ExcalidrawArrowElement> =>
  API.createElement({
    type: "arrow",
    x: 0,
    y: 0,
    width: 200,
    height: 100,
    roughness: 0,
    roundness: { type: ROUNDNESS.PROPORTIONAL_RADIUS },
    points: basePoints(),
    ...overrides,
  }) as NonDeleted<ExcalidrawArrowElement>;

const createLine = (
  overrides: SplitOverrides<
    Pick<
      ExcalidrawLineElement,
      | "x"
      | "y"
      | "width"
      | "height"
      | "angle"
      | "points"
      | "roundness"
      | "splitPoints"
      | "polygon"
    >
  > = {},
): NonDeleted<ExcalidrawLineElement> =>
  API.createElement({
    type: "line",
    x: 0,
    y: 0,
    width: 200,
    height: 100,
    roughness: 0,
    roundness: { type: ROUNDNESS.PROPORTIONAL_RADIUS },
    points: basePoints(),
    ...overrides,
  }) as NonDeleted<ExcalidrawLineElement>;

describe("arrow and line split points", () => {
  describe("helpers", () => {
    it("only non-elbow arrows and lines can be split", () => {
      expect(canSplitPoints(createArrow())).toBe(true);
      expect(canSplitPoints(createLine())).toBe(true);
      expect(canSplitPoints(createArrow({ roundness: null }))).toBe(true);
      expect(canSplitPoints(createLine({ roundness: null }))).toBe(true);
      expect(
        canSplitPoints(
          API.createElement({
            type: "arrow",
            elbowed: true,
            roundness: null,
          }),
        ),
      ).toBe(false);
      expect(
        canSplitPoints(
          API.createElement({
            type: "rectangle",
            roundness: { type: ROUNDNESS.PROPORTIONAL_RADIUS },
          }),
        ),
      ).toBe(false);
    });

    it("toggles a split on a curved or sharp line", () => {
      expect(toggleSplitPoint(createLine(), 1)).toEqual([1]);
      expect(toggleSplitPoint(createLine({ splitPoints: [1] }), 1)).toBe(null);
      expect(toggleSplitPoint(createLine({ roundness: null }), 1)).toEqual([1]);
    });

    it("breaks a round element's curve at its splits and a sharp one's everywhere else", () => {
      const points = [
        pointFrom<LocalPoint>(0, 0),
        pointFrom<LocalPoint>(50, 50),
        pointFrom<LocalPoint>(100, 0),
        pointFrom<LocalPoint>(150, 50),
        pointFrom<LocalPoint>(200, 0),
      ];

      const round = createArrow({ points, splitPoints: [2] });
      expect(getCurveBreaks(round)).toEqual([2]);
      expect(hasCurvedSegments(round)).toBe(true);

      const sharp = createArrow({ points, roundness: null, splitPoints: [2] });
      expect(getCurveBreaks(sharp)).toEqual([1, 3]);
      expect(hasCurvedSegments(sharp)).toBe(true);

      const plainSharp = createArrow({ points, roundness: null });
      expect(getCurveBreaks(plainSharp)).toEqual([1, 2, 3]);
      expect(hasCurvedSegments(plainSharp)).toBe(false);
    });

    it("counts an end as sharp when the segment leaving it is straight", () => {
      const points = [
        pointFrom<LocalPoint>(0, 0),
        pointFrom<LocalPoint>(50, 50),
        pointFrom<LocalPoint>(100, 0),
        pointFrom<LocalPoint>(150, 50),
        pointFrom<LocalPoint>(200, 0),
      ];
      const sharp = { roundness: null };

      expect(getSharpPoints(createLine({ points, ...sharp }))).toEqual([
        0, 1, 2, 3, 4,
      ]);
      // the line curves through its second point, start included
      expect(
        getSharpPoints(createLine({ points, ...sharp, splitPoints: [1] })),
      ).toEqual([2, 3, 4]);

      expect(getSharpPoints(createLine({ points }))).toEqual([]);
      // a corner on the second point leaves a straight first segment
      expect(getSharpPoints(createLine({ points, splitPoints: [1] }))).toEqual([
        0, 1,
      ]);

      // two points make a straight segment either way, but only a sharp
      // element means it
      const ends = points.slice(0, 2);
      expect(getSharpPoints(createArrow({ points: ends, ...sharp }))).toEqual([
        0, 1,
      ]);
      expect(getSharpPoints(createArrow({ points: ends }))).toEqual([]);
    });

    it("draws a sharp element whose every point is split as the round curve", () => {
      const points = [
        pointFrom<LocalPoint>(0, 0),
        pointFrom<LocalPoint>(50, 50),
        pointFrom<LocalPoint>(100, 0),
        pointFrom<LocalPoint>(150, 50),
      ];
      const round = createArrow({ points, seed: 7 });
      const sharp = createArrow({
        points,
        seed: 7,
        roundness: null,
        splitPoints: [1, 2],
      });

      expect(getCurveBreaks(sharp)).toEqual([]);
      expect(getElementPointsCoords(sharp, sharp.points)).toEqual(
        getElementPointsCoords(round, round.points),
      );
    });

    it("toggles a split on and off", () => {
      const arrow = createArrow();

      expect(toggleSplitPoint(arrow, 1)).toEqual([1]);
      expect(toggleSplitPoint(createArrow({ splitPoints: [1] }), 1)).toBe(null);
    });

    it("refuses to split endpoints or out-of-range indices", () => {
      const arrow = createArrow();

      expect(toggleSplitPoint(arrow, 0)).toBeUndefined();
      expect(toggleSplitPoint(arrow, 2)).toBeUndefined();
      expect(toggleSplitPoint(arrow, -1)).toBeUndefined();
      expect(toggleSplitPoint(arrow, 7)).toBeUndefined();
    });

    it("keeps split indices sorted and deduplicated", () => {
      const arrow = createArrow({
        points: [
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(50, 50),
          pointFrom<LocalPoint>(100, 0),
          pointFrom<LocalPoint>(150, 50),
          pointFrom<LocalPoint>(200, 0),
        ],
        splitPoints: [3, 3],
      });

      expect(toggleSplitPoint(arrow, 1)).toEqual([1, 3]);
    });

    it("ignores stale indices when reading splits", () => {
      const arrow = createArrow({ splitPoints: [1, 5] });

      expect(getSplitPoints(arrow)).toEqual([1]);
      expect(isSplitPoint(arrow, 1)).toBe(true);
      expect(isSplitPoint(arrow, 5)).toBe(false);
    });

    it("shifts split indices when a point is inserted", () => {
      const arrow = createArrow({
        points: [
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(50, 50),
          pointFrom<LocalPoint>(100, 0),
          pointFrom<LocalPoint>(150, 50),
          pointFrom<LocalPoint>(200, 0),
        ],
        splitPoints: [1, 3],
      });

      expect(shiftSplitPointsOnInsert(arrow, 2)).toEqual([1, 4]);
      expect(shiftSplitPointsOnInsert(arrow, 1)).toEqual([2, 4]);
      expect(shiftSplitPointsOnInsert(arrow, 4)).toEqual([1, 3]);
    });

    it("shifts split indices when points are deleted", () => {
      const arrow = createArrow({
        points: [
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(50, 50),
          pointFrom<LocalPoint>(100, 0),
          pointFrom<LocalPoint>(150, 50),
          pointFrom<LocalPoint>(200, 0),
        ],
        splitPoints: [1, 3],
      });

      // deleting an unrelated earlier point shifts the later splits
      expect(shiftSplitPointsOnDelete(arrow, [2])).toEqual([1, 2]);
      // deleting a split point drops that split
      expect(shiftSplitPointsOnDelete(arrow, [1])).toEqual([2]);
      // splits that would land on an endpoint are dropped
      expect(shiftSplitPointsOnDelete(arrow, [0])).toEqual([2]);
    });

    it("shifts split indices when points are duplicated", () => {
      const arrow = createArrow({
        points: [
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(50, 50),
          pointFrom<LocalPoint>(100, 0),
          pointFrom<LocalPoint>(150, 50),
          pointFrom<LocalPoint>(200, 0),
        ],
        splitPoints: [3],
      });

      // a copy lands after point 1, pushing the split one along
      expect(shiftSplitPointsOnDuplicate(arrow, [1])).toEqual([4]);
      // copies after two earlier points push it two along
      expect(shiftSplitPointsOnDuplicate(arrow, [0, 2])).toEqual([5]);
      // duplicating the split point itself keeps the split on the original
      expect(shiftSplitPointsOnDuplicate(arrow, [3])).toEqual([3]);
      // later points don't affect it
      expect(shiftSplitPointsOnDuplicate(arrow, [4])).toEqual([3]);
      expect(shiftSplitPointsOnDuplicate(arrow, [])).toBeUndefined();
    });

    it("remaps split indices while the element is sharp", () => {
      // on a sharp element the splits mark its curved points — point edits
      // have to move them just like a round element's corners
      const sharp = createArrow({
        roundness: null,
        points: [
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(50, 50),
          pointFrom<LocalPoint>(100, 0),
          pointFrom<LocalPoint>(150, 50),
          pointFrom<LocalPoint>(200, 0),
        ],
        splitPoints: [3],
      });

      expect(getSplitPoints(sharp)).toEqual([3]);
      expect(shiftSplitPointsOnInsert(sharp, 2)).toEqual([4]);
      expect(shiftSplitPointsOnDuplicate(sharp, [1])).toEqual([4]);
      expect(shiftSplitPointsOnDelete(sharp, [1])).toEqual([2]);
    });

    it("keeps the indices when the points move", () => {
      const arrow = createArrow({
        points: [
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(50, 50),
          pointFrom<LocalPoint>(100, 0),
          pointFrom<LocalPoint>(150, 50),
          pointFrom<LocalPoint>(200, 0),
        ],
        splitPoints: [3],
      });

      mutateElement(arrow, arrayToMap([arrow]), {
        points: arrow.points.map((p) =>
          pointFrom<LocalPoint>(p[0] * 2, p[1] * 2),
        ),
      });

      expect(arrow.splitPoints).toEqual([3]);
      expect(getSplitPoints(arrow)).toEqual([3]);
    });

    it("reports a points update which would move a split onto another point", () => {
      const arrow = createArrow({
        points: [
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(50, 50),
          pointFrom<LocalPoint>(100, 0),
          pointFrom<LocalPoint>(150, 50),
          pointFrom<LocalPoint>(200, 0),
        ],
        splitPoints: [3],
      });

      // a point inserted in front of the split, without shifting it
      expect(() =>
        mutateElement(arrow, arrayToMap([arrow]), {
          points: [
            arrow.points[0],
            pointFrom<LocalPoint>(25, 25),
            ...arrow.points.slice(1),
          ],
        }),
      ).toThrow(/without updating its split points/);

      // ...but not when the splits are passed along
      expect(() =>
        mutateElement(arrow, arrayToMap([arrow]), {
          points: [
            arrow.points[0],
            pointFrom<LocalPoint>(25, 25),
            ...arrow.points.slice(1),
          ],
          splitPoints: [4],
        }),
      ).not.toThrow();
    });

    it("doesn't report points appended after the splits", () => {
      const arrow = createArrow({ splitPoints: [1] });

      expect(() =>
        mutateElement(arrow, arrayToMap([arrow]), {
          points: [...arrow.points, pointFrom<LocalPoint>(300, 100)],
        }),
      ).not.toThrow();
      expect(getSplitPoints(arrow)).toEqual([1]);
    });

    it("groups points into overlapping runs", () => {
      const points = [0, 1, 2, 3, 4];

      expect(getSplitPointGroups(points, [])).toEqual([points]);
      expect(getSplitPointGroups(points, [2])).toEqual([
        [0, 1, 2],
        [2, 3, 4],
      ]);
      expect(getSplitPointGroups(points, [1, 3])).toEqual([
        [0, 1],
        [1, 2, 3],
        [3, 4],
      ]);
    });
  });

  describe("shape generation", () => {
    it("renders a split arrow as separate curves", () => {
      const elementsMap = arrayToMap([]);
      const unsplit = generateLinearCollisionShape(createArrow(), elementsMap);
      const split = generateLinearCollisionShape(
        createArrow({ splitPoints: [1] }),
        elementsMap,
      );

      // one `move` per curve — the split arrow is two disconnected curves
      expect(unsplit.filter((op) => op.op === "move")).toHaveLength(1);
      expect(split.filter((op) => op.op === "move")).toHaveLength(2);

      // the number of segments is unchanged, only their continuity
      expect(unsplit.filter((op) => op.op === "bcurveTo")).toHaveLength(2);
      expect(split.filter((op) => op.op === "bcurveTo")).toHaveLength(2);
    });

    it("renders a split line as separate curves", () => {
      const elementsMap = arrayToMap([]);
      const unsplit = generateLinearCollisionShape(createLine(), elementsMap);
      const split = generateLinearCollisionShape(
        createLine({ splitPoints: [1] }),
        elementsMap,
      );

      expect(unsplit.filter((op) => op.op === "move")).toHaveLength(1);
      expect(split.filter((op) => op.op === "move")).toHaveLength(2);
      expect(split.filter((op) => op.op === "bcurveTo")).toHaveLength(2);
    });

    it("fills a split polygon along its split outline", () => {
      const points = [
        pointFrom<LocalPoint>(0, 0),
        pointFrom<LocalPoint>(100, 100),
        pointFrom<LocalPoint>(200, 0),
        pointFrom<LocalPoint>(100, -50),
        pointFrom<LocalPoint>(0, 0),
      ];
      const drawable = generateSplitCurves(new RoughGenerator(), points, [2], {
        seed: 1,
        roughness: 0,
        fill: "#000",
        fillStyle: "solid",
      });
      const strokeOps = drawable.sets
        .filter((set) => set.type === "path")
        .flatMap((set) => set.ops);
      const fillOps = drawable.sets
        .filter((set) => set.type === "fillPath")
        .flatMap((set) => set.ops);

      // one continuous stroke per pass (two passes)
      expect(strokeOps.filter((op) => op.op === "move")).toHaveLength(2);

      // the fill is a single region following the split contour, not the
      // smooth one the element no longer draws. At roughness 0 the fill shape
      // is the outline.
      expect(fillOps.map((op) => op.data)).toEqual(
        strokeOps.slice(0, strokeOps.length / 2).map((op) => op.data),
      );
    });

    it("keeps a patterned fill inside the split outline", () => {
      const points = [...basePoints(), pointFrom<LocalPoint>(0, 0)];
      const options = {
        seed: 1,
        roughness: 0,
        fill: "#000",
        fillStyle: "hachure",
      };
      const drawable = generateSplitCurves(
        new RoughGenerator(),
        points,
        [1],
        options,
      );

      // the outline the element actually draws, as a polygon
      const outline = polygonFromPoints<LocalPoint>(
        drawable.sets
          .filter((set) => set.type === "path")
          .flatMap((set) => {
            const controlPoints: LocalPoint[] = [];

            for (const op of set.ops) {
              if (op.op === "move") {
                if (controlPoints.length) {
                  break;
                }
                controlPoints.push(pointFrom(op.data[0], op.data[1]));
              } else {
                controlPoints.push(
                  pointFrom(op.data[0], op.data[1]),
                  pointFrom(op.data[2], op.data[3]),
                  pointFrom(op.data[4], op.data[5]),
                );
              }
            }

            return pointsOnBezierCurves(controlPoints) as LocalPoint[];
          }),
      );

      const sketch = drawable.sets.find((set) => set.type === "fillSketch");

      expect(sketch).toBeDefined();

      // every hachure line the filler produced is clipped to the contour it
      // was given, so none of it may fall outside the outline
      const strayPoints = sketch!.ops
        .flatMap((op) => [
          pointFrom<LocalPoint>(op.data[0], op.data[1]),
          pointFrom<LocalPoint>(
            op.data[op.data.length - 2],
            op.data[op.data.length - 1],
          ),
        ])
        .filter(
          (point) =>
            !polygonIncludesPoint(point, outline) &&
            // the clip lands the endpoints on the outline, where an even-odd
            // test is a coin flip, and the filler follows a curve a little
            // more coarsely than the stroke does
            distanceToOutline(point, outline) > 2,
        );

      expect(strayPoints).toEqual([]);
    });

    it("breaks tangent continuity only at the split point", () => {
      const elementsMap = arrayToMap([]);
      // outgoing control point of the curve arriving at points[1], and the
      // incoming control point of the curve leaving it
      const tangentsAt1 = (arrow: ExcalidrawArrowElement) => {
        const ops = generateLinearCollisionShape(arrow, elementsMap);
        const arriving = ops.filter((op) => op.op === "bcurveTo")[0];
        const leaving = ops.filter((op) => op.op === "bcurveTo")[1];

        return [
          // direction into points[1]
          [
            arriving.data[4] - arriving.data[2],
            arriving.data[5] - arriving.data[3],
          ],
          // direction out of points[1]
          [
            leaving.data[0] - arriving.data[4],
            leaving.data[1] - arriving.data[5],
          ],
        ];
      };

      const cross = ([a, b]: number[][]) => a[0] * b[1] - a[1] * b[0];

      // a smooth arrow keeps a single tangent direction through points[1]
      expect(cross(tangentsAt1(createArrow()))).toBeCloseTo(0, 5);
      // a split arrow turns a corner there
      expect(
        Math.abs(cross(tangentsAt1(createArrow({ splitPoints: [1] })))),
      ).toBeGreaterThan(1);
    });

    it("makes the split arrow pass exactly through the split point", () => {
      const elementsMap = arrayToMap([]);
      const arrow = createArrow({ splitPoints: [1] });
      const ops = generateLinearCollisionShape(arrow, elementsMap);

      // the first curve ends and the second one starts at points[1]
      const firstCurveEnd = ops[1].data.slice(-2);
      const secondCurveStart = ops[2].data;

      expect(firstCurveEnd[0]).toBeCloseTo(100, 5);
      expect(firstCurveEnd[1]).toBeCloseTo(100, 5);
      expect(secondCurveStart[0]).toBeCloseTo(100, 5);
      expect(secondCurveStart[1]).toBeCloseTo(100, 5);
    });

    it("draws through the split point at any roughness", () => {
      // a curve's points are randomly offset proportionally to roughness, so
      // without pinning, every stroke pass would miss the corner on its own
      const points = [
        pointFrom<LocalPoint>(0, 0),
        pointFrom<LocalPoint>(50, 80),
        pointFrom<LocalPoint>(100, 100),
        pointFrom<LocalPoint>(150, 80),
        pointFrom<LocalPoint>(200, 0),
      ];
      const ops = generateSplitCurves(new RoughGenerator(), points, [2], {
        seed: 1,
        roughness: 1,
      }).sets.flatMap((set) => set.ops);

      // two stroke passes, each one continuous stroke of four segments
      expect(ops.map((op) => op.op)).toEqual([
        "move",
        ...Array(4).fill("bcurveTo"),
        "move",
        ...Array(4).fill("bcurveTo"),
      ]);

      // the second segment of either pass ends on the split point
      expect(ops[2].data.slice(-2)).toEqual([100, 100]);
      expect(ops[7].data.slice(-2)).toEqual([100, 100]);
      // ...unlike on any other point
      expect(ops[1].data.slice(-2)).not.toEqual([50, 80]);
    });

    // the closed shape is traced from the drawable's stroke
    it.each([
      ["solid", [1]],
      ["solid", [1, 2]],
      ["dashed", [1]],
      ["dashed", [1, 2]],
    ] as const)(
      "traces the whole outline of a %s filled split polygon (splits %j)",
      (strokeStyle, splitPoints) => {
        const closedPoints = [...basePoints(), pointFrom<LocalPoint>(0, 0)];
        const polygon = (splits?: readonly number[]) =>
          API.createElement({
            type: "line",
            x: 0,
            y: 0,
            width: 200,
            height: 100,
            roughness: 0,
            roundness: { type: ROUNDNESS.PROPORTIONAL_RADIUS },
            points: closedPoints,
            polygon: true,
            backgroundColor: "#000000",
            fillStyle: "solid",
            strokeStyle,
            splitPoints: splits,
          }) as NonDeleted<ExcalidrawLineElement>;

        const outlineBounds = (element: NonDeleted<ExcalidrawLineElement>) => {
          const shape = getElementShape<LocalPoint>(
            element,
            arrayToMap([element]),
          );

          expect(shape.type).toBe("polygon");

          const vertices = shape.data as LocalPoint[];

          return [
            Math.min(...vertices.map((p) => p[0])),
            Math.min(...vertices.map((p) => p[1])),
            Math.max(...vertices.map((p) => p[0])),
            Math.max(...vertices.map((p) => p[1])),
          ];
        };

        const [minX, minY, maxX, maxY] = outlineBounds(polygon(splitPoints));

        // the outline goes around every vertex of the polygon — keeping only
        // some of the curves would cut it short well inside these bounds. It
        // may overshoot a little, but only as much as the unsplit one does.
        expect(minX).toBeLessThanOrEqual(0);
        expect(minY).toBeLessThanOrEqual(0);
        expect(maxX).toBeGreaterThanOrEqual(200);
        expect(maxY).toBeGreaterThanOrEqual(100);

        // ...and it stays snug around them, rather than tracing any curve
        // more than once
        expect(minX).toBeGreaterThan(-10);
        expect(minY).toBeGreaterThan(-10);
        expect(maxX).toBeLessThan(210);
        expect(maxY).toBeLessThan(110);
      },
    );
  });

  describe("resizing", () => {
    beforeEach(async () => {
      unmountComponent();
      localStorage.clear();
      reseed(7);
      await render(<Excalidraw handleKeyboardGlobally={true} />);
      h.state.width = 1000;
      h.state.height = 1000;
    });

    // splitting both interior points turns the smooth curve — which overshoots
    // the points on every side — into three straight segments, so the drawn
    // bounds are exactly [0, 0, 100, 100]
    const squareLine = () =>
      createLine({
        width: 100,
        height: 100,
        points: [
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(0, 100),
          pointFrom<LocalPoint>(100, 100),
          pointFrom<LocalPoint>(100, 0),
        ],
        splitPoints: [1, 2],
      });

    it("measures a split line by its split curves, not by one smooth curve", () => {
      const line = squareLine();

      expect(
        getResizedElementAbsoluteCoords(line, line.width, line.height, true),
      ).toEqual(getElementPointsCoords(line, line.points));
    });

    const dragEastHandleTo = (
      line: NonDeleted<ExcalidrawLineElement>,
      pointerX: number,
    ) => {
      API.setElements([line]);
      API.setSelectedElements([line]);

      const [, y1, , y2] = getElementBounds(line, arrayToMap(h.elements));

      act(() => {
        transformElements(
          new Map([[line.id, line]]),
          "e",
          [h.elements[0] as NonDeleted<ExcalidrawLineElement>],
          h.app.scene,
          false,
          false,
          false,
          pointerX,
          (y1 + y2) / 2,
          0,
          0,
        );
      });

      return getElementBounds(h.elements[0], arrayToMap(h.elements));
    };

    it("does not jump when the pointer grabs a split line's handle", () => {
      // the handle sits on the drawn right edge, so scaling from there with
      // the pointer held still has to be a no-op
      const bounds = dragEastHandleTo(squareLine(), 100);

      bounds.forEach((coord, idx) =>
        expect(coord).toBeCloseTo([0, 0, 100, 100][idx]),
      );
    });

    it("scales a split line against the outline the handles sit on", () => {
      const bounds = dragEastHandleTo(squareLine(), 150);

      bounds.forEach((coord, idx) =>
        expect(coord).toBeCloseTo([0, 0, 150, 100][idx]),
      );
    });
  });

  describe("duplicating points", () => {
    beforeEach(async () => {
      unmountComponent();
      localStorage.clear();
      reseed(7);
      await render(<Excalidraw handleKeyboardGlobally={true} />);
      h.state.width = 1000;
      h.state.height = 1000;
    });

    const fivePointArrow = (
      overrides: SplitOverrides<ExcalidrawArrowElement> = {},
    ) =>
      createArrow({
        x: 0,
        y: 0,
        points: [
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(50, 50),
          pointFrom<LocalPoint>(100, 0),
          pointFrom<LocalPoint>(150, 50),
          pointFrom<LocalPoint>(200, 0),
        ],
        splitPoints: [3],
        ...overrides,
      });

    const editWithSelectedPoint = (
      arrow: NonDeleted<ExcalidrawArrowElement>,
      pointIndex: number,
    ) => {
      API.setElements([arrow]);
      API.setSelectedElements([arrow]);
      act(() => {
        h.setState({
          selectedLinearElement: {
            ...new LinearElementEditor(arrow, arrayToMap(h.elements), true),
            selectedPointsIndices: [pointIndex],
          },
        });
      });
    };

    it("keeps the split on the same point when an earlier point is duplicated", () => {
      const arrow = fivePointArrow();
      const splitPointBefore = arrow.points[3];
      editWithSelectedPoint(arrow, 1);

      act(() => {
        h.app.actionManager.executeAction(actionDuplicateSelection);
      });

      const updated = h.elements[0] as ExcalidrawArrowElement;

      expect(updated.points).toHaveLength(6);
      expect(updated.splitPoints).toEqual([4]);
      // the corner is still on the very same point, not its neighbour
      expect(updated.points[4]).toEqual(splitPointBefore);
    });

    it("keeps a split on the same point while the arrow is sharp", () => {
      const arrow = fivePointArrow({ roundness: null });
      const splitPointBefore = arrow.points[3];
      editWithSelectedPoint(arrow, 1);

      act(() => {
        h.app.actionManager.executeAction(actionDuplicateSelection);
      });

      const updated = h.elements[0] as ExcalidrawArrowElement;

      expect(updated.points).toHaveLength(6);
      // the curved point stays on the point it marked
      expect(updated.splitPoints).toEqual([4]);
      expect(updated.points[4]).toEqual(splitPointBefore);
    });

    it("keeps the split on the original when the split point itself is duplicated", () => {
      const arrow = fivePointArrow();
      editWithSelectedPoint(arrow, 3);

      act(() => {
        h.app.actionManager.executeAction(actionDuplicateSelection);
      });

      const updated = h.elements[0] as ExcalidrawArrowElement;

      expect(updated.points).toHaveLength(6);
      expect(updated.splitPoints).toEqual([3]);
    });
  });

  describe("appending points", () => {
    beforeEach(async () => {
      unmountComponent();
      localStorage.clear();
      reseed(7);
      await render(<Excalidraw handleKeyboardGlobally={true} />);
    });

    it("keeps the splits when a point is appended (as alt+click does)", () => {
      // appending a point before the first one renormalizes every point
      const line = createLine({ splitPoints: [1] });
      API.setElements([line]);

      act(() => {
        LinearElementEditor.addPoints(
          h.elements[0] as NonDeleted<ExcalidrawLinearElement>,
          h.app.scene,
          [pointFrom<LocalPoint>(-50, 50)],
        );
      });

      const updated = h.elements[0] as NonDeleted<ExcalidrawLinearElement>;

      expect(updated.points).toHaveLength(4);
      expect(updated.splitPoints).toEqual([1]);
    });

    it("drops stale indices instead of turning them valid", () => {
      // a hand-built element, bypassing the sanitizing constructors
      API.setElements([{ ...createArrow(), splitPoints: [1, 4] }]);

      for (const point of [
        pointFrom<LocalPoint>(300, 100),
        pointFrom<LocalPoint>(400, 0),
        pointFrom<LocalPoint>(500, 100),
      ]) {
        act(() => {
          LinearElementEditor.addPoints(
            h.elements[0] as NonDeleted<ExcalidrawLinearElement>,
            h.app.scene,
            [point],
          );
        });
      }

      const updated = h.elements[0] as NonDeleted<ExcalidrawLinearElement>;

      expect(updated.points).toHaveLength(6);
      expect(updated.splitPoints).toEqual([1]);
      expect(getSplitPoints(updated)).toEqual([1]);
    });
  });

  describe("deleting points", () => {
    beforeEach(async () => {
      unmountComponent();
      localStorage.clear();
      reseed(7);
      await render(<Excalidraw handleKeyboardGlobally={true} />);
      h.state.width = 1000;
      h.state.height = 1000;
    });

    const deletePoints = (
      element: NonDeleted<ExcalidrawLinearElement>,
      pointIndices: readonly number[],
    ) => {
      API.setElements([element]);
      API.setSelectedElements([element]);
      act(() => {
        LinearElementEditor.deletePoints(
          h.elements[0] as NonDeleted<ExcalidrawLinearElement>,
          h.app,
          pointIndices,
        );
      });

      return h.elements[0] as NonDeleted<ExcalidrawLinearElement>;
    };

    const expectSplitsOn = (
      element: NonDeleted<ExcalidrawLinearElement>,
      indices: readonly number[],
    ) => {
      expect(element.splitPoints).toEqual(indices);
      expect(getSplitPoints(element)).toEqual(indices);
    };

    it("keeps the split on its point when the first point is deleted", () => {
      // after the deletion the points are renormalised, which moves the
      // split point (20, 0) to where another corner used to be
      const arrow = createArrow({
        points: [
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(10, 10),
          pointFrom<LocalPoint>(20, 0),
          pointFrom<LocalPoint>(30, 10),
          pointFrom<LocalPoint>(40, 0),
        ],
        splitPoints: [2],
      });

      const updated = deletePoints(arrow, [0]);

      expect(updated.points).toEqual([
        pointFrom<LocalPoint>(0, 0),
        pointFrom<LocalPoint>(10, -10),
        pointFrom<LocalPoint>(20, 0),
        pointFrom<LocalPoint>(30, -10),
      ]);
      expectSplitsOn(updated, [1]);
    });

    it("keeps the split on its point when a polygon's end point is deleted", () => {
      // deleting the end point closes the polygon on the new last point and
      // renormalises the points around it
      const line = createLine({
        polygon: true,
        points: [
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(30, 10),
          pointFrom<LocalPoint>(20, 0),
          pointFrom<LocalPoint>(10, 10),
          pointFrom<LocalPoint>(0, 0),
        ],
        splitPoints: [2],
      });

      const updated = deletePoints(line, [4]);

      expect(updated.points).toEqual([
        pointFrom<LocalPoint>(0, 0),
        pointFrom<LocalPoint>(20, 0),
        pointFrom<LocalPoint>(10, -10),
        pointFrom<LocalPoint>(0, 0),
      ]);
      expectSplitsOn(updated, [2]);
    });

    it("clears the hovered point when the point below a split is deleted", () => {
      // the split shifts down into the hovered (deleted) point's index, so a
      // stale hover would highlight the split point with a round knob
      const arrow = createArrow({
        points: [
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(10, 10),
          pointFrom<LocalPoint>(20, 0),
          pointFrom<LocalPoint>(30, 10),
          pointFrom<LocalPoint>(40, 0),
        ],
        splitPoints: [2],
      });
      API.setElements([arrow]);
      API.setSelectedElements([arrow]);
      act(() => {
        h.setState({
          selectedLinearElement: {
            ...new LinearElementEditor(arrow, arrayToMap(h.elements), true),
            selectedPointsIndices: [1],
            hoverPointIndex: 1,
          },
        });
      });

      act(() => {
        h.app.actionManager.executeAction(actionDeleteSelected);
      });

      const updated = h.elements[0] as NonDeleted<ExcalidrawLinearElement>;
      expectSplitsOn(updated, [1]);
      expect(h.state.selectedLinearElement?.hoverPointIndex).toBe(-1);
    });

    describe("polygon seam", () => {
      // P0 (0, 0), P1 (40, 0), P2 (40, 30), P3 (20, 50), P4 (0, 30), P0
      const createPolygon = () =>
        createLine({
          polygon: true,
          points: [
            pointFrom<LocalPoint>(0, 0),
            pointFrom<LocalPoint>(40, 0),
            pointFrom<LocalPoint>(40, 30),
            pointFrom<LocalPoint>(20, 50),
            pointFrom<LocalPoint>(0, 30),
            pointFrom<LocalPoint>(0, 0),
          ],
          splitPoints: [1, 2, 4],
        });

      const deleteSelectedPoints = (selectedPointsIndices: number[]) => {
        act(() => {
          h.setState({
            selectedLinearElement: {
              ...new LinearElementEditor(
                h.elements[0] as NonDeleted<ExcalidrawLinearElement>,
                arrayToMap(h.elements),
                true,
              ),
              selectedPointsIndices,
            },
          });
        });
        act(() => {
          h.app.actionManager.executeAction(actionDeleteSelected);
        });

        return h.elements[0] as NonDeleted<ExcalidrawLineElement>;
      };

      it("closes the loop on the next point when the box-selected seam is deleted", () => {
        const line = createPolygon();
        API.setElements([line]);
        API.setSelectedElements([line]);

        const updated = deleteSelectedPoints([0, 5]);

        // P1, P2, P3, P4, P1 renormalised around P1
        expect(updated.polygon).toBe(true);
        expect([updated.x, updated.y]).toEqual([40, 0]);
        expect(updated.points).toEqual([
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(0, 30),
          pointFrom<LocalPoint>(-20, 50),
          pointFrom<LocalPoint>(-40, 30),
          pointFrom<LocalPoint>(0, 0),
        ]);
        // the split on P1 is dropped as P1 is the new seam, which can't be
        // split, the splits on P2 and P4 stay on them
        expectSplitsOn(updated, [1, 3]);
        expect(h.state.selectedLinearElement?.selectedPointsIndices).toEqual([
          0,
        ]);
      });

      it("deletes the start point alone (the seam selected after a deletion)", () => {
        const line = createPolygon();
        API.setElements([line]);
        API.setSelectedElements([line]);

        deleteSelectedPoints([0, 5]);
        const updated = deleteSelectedPoints([0]);

        // P2, P3, P4, P2 renormalised around P2
        expect(updated.polygon).toBe(true);
        expect([updated.x, updated.y]).toEqual([40, 30]);
        expect(updated.points).toEqual([
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(-20, 20),
          pointFrom<LocalPoint>(-40, 0),
          pointFrom<LocalPoint>(0, 0),
        ]);
        expectSplitsOn(updated, [2]);
      });

      it("keeps the splits on their points when the start point and an interior point are deleted", () => {
        const updated = deletePoints(
          createPolygon(),
          [0, 3],
        ) as NonDeleted<ExcalidrawLineElement>;

        // P1, P2, P4, P1 renormalised around P1
        expect(updated.polygon).toBe(true);
        expect(updated.points).toEqual([
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(0, 30),
          pointFrom<LocalPoint>(-40, 30),
          pointFrom<LocalPoint>(0, 0),
        ]);
        expectSplitsOn(updated, [1, 2]);
      });
    });
  });

  describe("rotated elements", () => {
    beforeEach(async () => {
      unmountComponent();
      localStorage.clear();
      reseed(7);
      await render(<Excalidraw handleKeyboardGlobally={true} />);
      h.state.width = 1000;
      h.state.height = 1000;
    });

    const worldPoints = (element: NonDeleted<ExcalidrawLinearElement>) =>
      element.points.map((_, index) =>
        LinearElementEditor.getPointAtIndexGlobalCoordinates(
          element,
          index,
          arrayToMap(h.elements),
        ),
      );

    const rotatedLine = (
      overrides: Parameters<typeof createLine>[0] = {},
    ): NonDeleted<ExcalidrawLineElement> =>
      createLine({
        x: 100,
        y: 100,
        width: 300,
        height: 200,
        angle: (Math.PI / 2) as Radians,
        points: [
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(0, 200),
          pointFrom<LocalPoint>(200, 200),
          pointFrom<LocalPoint>(200, 0),
          pointFrom<LocalPoint>(300, 0),
        ],
        ...overrides,
      });

    it("keeps a rotated line's points in place when a corner is toggled", () => {
      // the points are rotated around the center of the curve's bounds, which
      // the split moves — the element origin has to absorb that
      const rotated = rotatedLine();
      API.setElements([rotated]);

      const before = worldPoints(rotated);

      act(() => {
        const element = h.elements[0] as NonDeleted<ExcalidrawLineElement>;
        LinearElementEditor.updateSplitPoints(
          element,
          h.app.scene,
          toggleSplitPoint(element, 2)!,
        );
      });

      const updated = h.elements[0] as ExcalidrawLineElement;

      expect(updated.splitPoints).toEqual([2]);
      worldPoints(updated as NonDeleted<ExcalidrawLineElement>).forEach(
        (point, index) => {
          expect(point[0]).toBeCloseTo(before[index][0]);
          expect(point[1]).toBeCloseTo(before[index][1]);
        },
      );
    });

    it("keeps a rotated line's remaining points in place when a point is deleted", () => {
      const rotated = rotatedLine({ splitPoints: [2] });
      API.setElements([rotated]);
      API.setSelectedElements([rotated]);

      const survivors = worldPoints(rotated).filter((_, index) => index !== 1);

      act(() => {
        LinearElementEditor.deletePoints(
          h.elements[0] as NonDeleted<ExcalidrawLineElement>,
          h.app,
          [1],
        );
      });

      const updated = h.elements[0] as NonDeleted<ExcalidrawLineElement>;

      expect(updated.points).toHaveLength(4);
      expect(updated.splitPoints).toEqual([1]);
      // the deleted point's neighbours must not drift: the compensation has to
      // compare the old points against the new ones under their own splits
      worldPoints(updated).forEach((point, index) => {
        expect(point[0]).toBeCloseTo(survivors[index][0]);
        expect(point[1]).toBeCloseTo(survivors[index][1]);
      });
    });

    it("leaves an unrotated line's origin alone", () => {
      const line = createLine({ splitPoints: null });
      API.setElements([line]);

      act(() => {
        LinearElementEditor.updateSplitPoints(line, h.app.scene, [1]);
      });

      const updated = h.elements[0] as ExcalidrawLineElement;

      expect(updated.splitPoints).toEqual([1]);
      expect(updated.x).toBe(line.x);
      expect(updated.y).toBe(line.y);
    });

    it("keeps a rotated line's points in place when a point is duplicated", () => {
      const rotated = rotatedLine();
      API.setElements([rotated]);
      API.setSelectedElements([rotated]);
      act(() => {
        h.setState({
          selectedLinearElement: {
            ...new LinearElementEditor(rotated, arrayToMap(h.elements), true),
            selectedPointsIndices: [1],
          },
        });
      });

      const before = worldPoints(rotated);

      act(() => {
        h.app.actionManager.executeAction(actionDuplicateSelection);
      });

      const updated = h.elements[0] as NonDeleted<ExcalidrawLineElement>;
      const after = worldPoints(updated);

      expect(updated.points).toHaveLength(6);
      // the copy lands at index 2, so the originals map 0,1,3,4 -> 0,1,3,4
      [0, 1, 3, 4].forEach((index, original) => {
        expect(after[index][0]).toBeCloseTo(before[original][0]);
        expect(after[index][1]).toBeCloseTo(before[original][1]);
      });
    });

    it("keeps a rotated line's points in place when a midpoint is added", () => {
      const rotated = rotatedLine();
      API.setElements([rotated]);
      API.setSelectedElements([rotated]);

      const editor = new LinearElementEditor(rotated, arrayToMap(h.elements));
      const before = worldPoints(rotated);

      act(() => {
        LinearElementEditor.addMidpoint(
          {
            ...editor,
            initialState: {
              ...editor.initialState,
              segmentMidpoint: {
                index: 2,
                value: pointFrom<GlobalPoint>(0, 0),
                added: false,
              },
            },
          } as LinearElementEditor,
          { x: 100, y: 300 },
          h.app,
          false,
          h.app.scene,
        );
      });

      const updated = h.elements[0] as NonDeleted<ExcalidrawLineElement>;
      const after = worldPoints(updated);

      expect(updated.points).toHaveLength(6);
      // the midpoint lands at index 2, so the originals map 0..4 -> 0,1,3,4,5
      [0, 1, 3, 4, 5].forEach((index, original) => {
        expect(after[index][0]).toBeCloseTo(before[original][0]);
        expect(after[index][1]).toBeCloseTo(before[original][1]);
      });
    });
  });

  describe("export", () => {
    beforeEach(async () => {
      unmountComponent();
      localStorage.clear();
      reseed(7);
      await render(<Excalidraw />);
    });

    const exportArrow = async (arrow: NonDeleted<ExcalidrawArrowElement>) =>
      exportScene({
        type: "svg",
        data: { elements: [arrow], appState: h.state, files: null },
        config: { canvasBackgroundColor: false, padding: 0 },
      });

    it("exports a split arrow as one continuous stroke with a corner", async () => {
      const paths = async (arrow: NonDeleted<ExcalidrawArrowElement>) =>
        Array.from((await exportArrow(arrow)).querySelectorAll("path")).map(
          (path) => path.getAttribute("d")!,
        );
      const unsplit = await paths(createArrow());
      const split = await paths(createArrow({ splitPoints: [1] }));

      expect(split).toHaveLength(1);
      // one subpath per stroke pass
      expect(split[0].match(/M/g)).toHaveLength(2);
      expect(split).not.toEqual(unsplit);
    });
  });

  describe("double click", () => {
    beforeEach(async () => {
      unmountComponent();
      localStorage.clear();
      reseed(7);
      await render(<Excalidraw handleKeyboardGlobally={true} />);
      h.state.width = 1000;
      h.state.height = 1000;
    });

    const edit = (
      element: NonDeleted<ExcalidrawLinearElement>,
      isEditing = true,
    ) => {
      API.setElements([element]);
      API.setSelectedElements([element]);
      act(() => {
        h.setState({
          selectedLinearElement: new LinearElementEditor(
            element,
            arrayToMap(h.elements),
            isEditing,
          ),
        });
      });
    };

    it("toggles a split on the arrow point under the cursor", () => {
      const arrow = createArrow({ x: 100, y: 100 });
      edit(arrow);

      // point 1 is at (200, 200) in scene coords
      mouse.doubleClickAt(200, 200);
      expect((h.elements[0] as ExcalidrawArrowElement).splitPoints).toEqual([
        1,
      ]);

      mouse.doubleClickAt(200, 200);
      expect((h.elements[0] as ExcalidrawArrowElement).splitPoints).toEqual(
        null,
      );
    });

    it("toggles a split on the line point under the cursor", () => {
      const line = createLine({ x: 100, y: 100 });
      edit(line);

      mouse.doubleClickAt(200, 200);
      expect((h.elements[0] as ExcalidrawLineElement).splitPoints).toEqual([1]);

      mouse.doubleClickAt(200, 200);
      expect((h.elements[0] as ExcalidrawLineElement).splitPoints).toEqual(
        null,
      );
    });

    it("makes a sharp arrow's point curved", () => {
      const arrow = createArrow({ x: 100, y: 100, roundness: null });
      edit(arrow);

      mouse.doubleClickAt(200, 200);
      const splitArrow = h.elements[0] as ExcalidrawArrowElement;
      expect(splitArrow.splitPoints).toEqual([1]);
      expect(hasCurvedSegments(splitArrow)).toBe(true);

      mouse.doubleClickAt(200, 200);
      const unsplitArrow = h.elements[0] as ExcalidrawArrowElement;
      expect(unsplitArrow.splitPoints).toEqual(null);
      expect(hasCurvedSegments(unsplitArrow)).toBe(false);
    });

    it("removes the splits when an edge style is picked", () => {
      const points = [
        pointFrom<LocalPoint>(0, 0),
        pointFrom<LocalPoint>(50, 50),
        pointFrom<LocalPoint>(100, 0),
        pointFrom<LocalPoint>(150, 50),
        pointFrom<LocalPoint>(200, 0),
      ];

      edit(createArrow({ x: 100, y: 100, points, splitPoints: [2] }), false);
      act(() => {
        h.app.actionManager.executeAction(actionChangeArrowType, "ui", "sharp");
      });
      expect(h.elements[0]).toEqual(
        expect.objectContaining({ roundness: null, splitPoints: null }),
      );

      edit(createLine({ x: 100, y: 100, points, splitPoints: [2] }), false);
      act(() => {
        h.app.actionManager.executeAction(actionChangeRoundness, "ui", "sharp");
      });
      expect(h.elements[0]).toEqual(
        expect.objectContaining({ roundness: null, splitPoints: null }),
      );
    });

    it("does not split endpoints", () => {
      const arrow = createArrow({ x: 100, y: 100 });
      edit(arrow);

      mouse.doubleClickAt(100, 100);
      expect((h.elements[0] as ExcalidrawArrowElement).splitPoints).toEqual(
        null,
      );
    });

    it("does not split outside the editor", () => {
      // a double-click keeps its usual meaning until the element is edited
      for (const element of [
        createArrow({ x: 100, y: 100 }),
        createLine({ x: 100, y: 100 }),
      ]) {
        edit(element, false);

        mouse.doubleClickAt(200, 200);
        expect(
          (h.elements[0] as NonDeleted<ExcalidrawLinearElement>).splitPoints,
        ).toEqual(null);
      }
    });
  });
  describe("history", () => {
    beforeEach(async () => {
      unmountComponent();
      localStorage.clear();
      reseed(7);
    });

    it("restores the splits recorded with the points when a points change is undone", async () => {
      // the insertion only changes the points, but the splits are indices
      // into them: undoing it has to restore the splits of that revision too,
      // rather than pair the old points with splits made against the new ones
      const arrow = createArrow({
        points: [
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(50, 50),
          pointFrom<LocalPoint>(100, 0),
          pointFrom<LocalPoint>(150, 50),
          pointFrom<LocalPoint>(200, 0),
        ],
      });

      await render(
        <Excalidraw
          handleKeyboardGlobally={true}
          initialData={{ elements: [arrow] }}
        />,
      );

      // insert a point after the second one, and commit it to history
      API.updateScene({
        elements: [
          newElementWith(h.elements[0] as ExcalidrawArrowElement, {
            points: [
              ...arrow.points.slice(0, 2),
              pointFrom<LocalPoint>(75, 25),
              ...arrow.points.slice(2),
            ],
          }),
        ],
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });

      // ...then split the fourth point without capturing it (as a remote
      // update would)
      const inserted = h.elements[0] as NonDeleted<ExcalidrawArrowElement>;
      const marked = inserted.points[3];

      API.updateScene({
        elements: [newElementWith(inserted, { splitPoints: [3] })],
        captureUpdate: CaptureUpdateAction.NEVER,
      });

      Keyboard.undo();

      const undone = h.elements[0] as NonDeleted<ExcalidrawArrowElement>;

      expect(undone.points).toEqual(arrow.points);
      // index 3 would now mark the point after the split one
      expect(undone.splitPoints).toBe(null);

      Keyboard.redo();

      const redone = h.elements[0] as NonDeleted<ExcalidrawArrowElement>;

      expect(redone.points).toEqual(inserted.points);
      expect(redone.splitPoints).toEqual([3]);
      expect(redone.points[3]).toEqual(marked);
    });
  });

  describe("restoring", () => {
    it.each([
      ["line", () => createLine({ x: 100, y: 100 })],
      ["arrow", () => createArrow({ x: 100, y: 100 })],
    ] as const)(
      "keeps the splits on their points when normalizing a %s",
      (_, create) => {
        const [restored] = restoreElements(
          [
            {
              ...create(),
              points: [
                pointFrom<LocalPoint>(10, 10),
                pointFrom<LocalPoint>(20, 0),
                pointFrom<LocalPoint>(25, 5),
                pointFrom<LocalPoint>(30, 10),
                pointFrom<LocalPoint>(40, 0),
              ],
              splitPoints: [1],
            },
          ],
          null,
        ) as NonDeleted<ExcalidrawLinearElement>[];

        expect(restored.x).toBe(110);
        expect(restored.y).toBe(110);
        expect(restored.points[1]).toEqual(pointFrom<LocalPoint>(10, -10));
        expect(restored.splitPoints).toEqual([1]);
      },
    );

    describe.each([
      ["line", createLine],
      ["arrow", createArrow],
    ] as const)("with invalid %s points", (_, create) => {
      const restoreWithPoints = (
        points: readonly unknown[],
        splitPoints: readonly number[],
      ) =>
        restoreElements(
          [
            {
              ...create(),
              points,
              splitPoints,
            } as unknown as ExcalidrawLinearElement,
          ],
          null,
        )[0] as NonDeleted<ExcalidrawLinearElement>;

      it("keeps a split on its point when an earlier point is dropped", () => {
        const restored = restoreWithPoints(
          [
            [0, 0],
            [NaN, 5],
            [10, 10],
            [20, 0],
            [30, 10],
          ],
          [2],
        );

        expect(restored.points).toEqual([
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(10, 10),
          pointFrom<LocalPoint>(20, 0),
          pointFrom<LocalPoint>(30, 10),
        ]);
        expect(restored.splitPoints).toEqual([1]);
      });

      it("drops a split on a dropped point", () => {
        const restored = restoreWithPoints(
          [
            [0, 0],
            [10, 10],
            [NaN, 5],
            [20, 0],
            [30, 10],
          ],
          [2],
        );

        expect(restored.points).toEqual([
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(10, 10),
          pointFrom<LocalPoint>(20, 0),
          pointFrom<LocalPoint>(30, 10),
        ]);
        expect(restored.splitPoints).toBe(null);
      });

      it("drops a split whose point becomes an endpoint", () => {
        const restored = restoreWithPoints(
          [
            [null, 0],
            [10, 10],
            [20, 0],
            [30, 10],
          ],
          [1],
        );

        expect(restored.points).toEqual([
          pointFrom<LocalPoint>(0, 0),
          pointFrom<LocalPoint>(10, -10),
          pointFrom<LocalPoint>(20, 0),
        ]);
        expect(restored.splitPoints).toBe(null);
      });
    });

    it("keeps valid interior indices only, sorted and deduplicated", () => {
      const [restored] = restoreElements(
        [
          {
            ...createArrow({
              points: [
                pointFrom<LocalPoint>(0, 0),
                pointFrom<LocalPoint>(50, 50),
                pointFrom<LocalPoint>(100, 0),
                pointFrom<LocalPoint>(150, 50),
                pointFrom<LocalPoint>(200, 0),
              ],
            }),
            splitPoints: [3, 0, 4, 7, 2.5, "2", null, 1, 3],
          } as unknown as ExcalidrawArrowElement,
        ],
        null,
      ) as NonDeleted<ExcalidrawLinearElement>[];

      expect(restored.splitPoints).toEqual([1, 3]);
    });

    it("reads splits stored as `{ index, point }` objects by their index", () => {
      const [restored] = restoreElements(
        [
          {
            ...createArrow({
              points: [
                pointFrom<LocalPoint>(0, 0),
                pointFrom<LocalPoint>(50, 50),
                pointFrom<LocalPoint>(100, 0),
                pointFrom<LocalPoint>(150, 50),
                pointFrom<LocalPoint>(200, 0),
              ],
            }),
            splitPoints: [
              { index: 1, point: [50, 50] },
              { index: 3, point: [999, 999] },
            ],
          } as unknown as ExcalidrawArrowElement,
        ],
        null,
      ) as NonDeleted<ExcalidrawLinearElement>[];

      expect(restored.splitPoints).toEqual([1, 3]);
    });
  });

  describe("creating from the programmatic API", () => {
    const convertArrow = (splitPoints: unknown) =>
      convertToExcalidrawElements([
        {
          type: "arrow",
          x: 0,
          y: 0,
          points: basePoints(),
          splitPoints: splitPoints as ExcalidrawArrowElement["splitPoints"],
        },
      ])[0] as NonDeleted<ExcalidrawArrowElement>;

    it("keeps valid interior indices only", () => {
      const [line] = convertToExcalidrawElements([
        { type: "line", x: 0, y: 0, points: basePoints(), splitPoints: [4, 1] },
      ]) as NonDeleted<ExcalidrawLinearElement>[];

      expect(line.splitPoints).toEqual([1]);
      expect(convertArrow([1, 4, 0]).splitPoints).toEqual([1]);
    });

    it("drops splits which aren't an array", () => {
      const arrow = convertArrow("14");

      expect(arrow.splitPoints).toBe(null);
      expect(getSplitPoints(arrow)).toEqual([]);
      expect(() => API.setElements([arrow])).not.toThrow();
    });

    it("doesn't turn dropped indices valid when points are appended", async () => {
      await render(<Excalidraw handleKeyboardGlobally={true} />);
      API.updateScene({ elements: [convertArrow([1, 4])] });

      for (const point of [
        pointFrom<LocalPoint>(300, 100),
        pointFrom<LocalPoint>(400, 0),
        pointFrom<LocalPoint>(500, 100),
      ]) {
        act(() => {
          LinearElementEditor.addPoints(
            h.elements[0] as NonDeleted<ExcalidrawLinearElement>,
            h.app.scene,
            [point],
          );
        });
      }

      expect(getSplitPoints(h.elements[0])).toEqual([1]);
    });
  });
});
