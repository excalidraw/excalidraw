import { degreesToRadians, pointFrom } from "@excalidraw/math";
import { vi } from "vitest";

import type { NormalizedZoomValue } from "@excalidraw/common";
import type { Degrees, LocalPoint } from "@excalidraw/math";

import { syncInvalidIndices } from "../src/fractionalIndex";
import {
  LinearElementEditor,
  type LinearElementEditorHost,
} from "../src/linearElementEditor";
import { newLinearElement } from "../src/newElement";
import { Scene } from "../src/Scene";
import { getPerfectElementSize } from "../src/sizeHelpers";

const EPSILON_DIGITS = 3;
// Needed so that we can mock the value of constants which is done in
// below tests. In Jest this wasn't needed as global override was possible
// but vite doesn't allow that hence we need to mock
vi.mock(
  "@excalidraw/common",
  //@ts-ignore
  async (importOriginal) => {
    const module: any = await importOriginal();
    return { ...module };
  },
);
describe("getPerfectElementSize", () => {
  it("should return height:0 if `elementType` is line and locked angle is 0", () => {
    const { height, width } = getPerfectElementSize("line", 149, 10);
    expect(width).toBeCloseTo(149, EPSILON_DIGITS);
    expect(height).toBeCloseTo(0, EPSILON_DIGITS);
  });

  it("should return width:0 if `elementType` is line and locked angle is 90 deg (Math.PI/2)", () => {
    const { height, width } = getPerfectElementSize("line", 10, 140);
    expect(width).toBeCloseTo(0, EPSILON_DIGITS);
    expect(height).toBeCloseTo(140, EPSILON_DIGITS);
  });

  it("should return height:0 if `elementType` is arrow and locked angle is 0", () => {
    const { height, width } = getPerfectElementSize("arrow", 200, 20);
    expect(width).toBeCloseTo(200, EPSILON_DIGITS);
    expect(height).toBeCloseTo(0, EPSILON_DIGITS);
  });
  it("should return width:0 if `elementType` is arrow and locked angle is 90 deg (Math.PI/2)", () => {
    const { height, width } = getPerfectElementSize("arrow", 10, 100);
    expect(width).toBeCloseTo(0, EPSILON_DIGITS);
    expect(height).toBeCloseTo(100, EPSILON_DIGITS);
  });

  it("should return adjust height to be width * tan(locked angle)", () => {
    const { height, width } = getPerfectElementSize("arrow", 120, 185);
    expect(width).toBeCloseTo(120, EPSILON_DIGITS);
    expect(height).toBeCloseTo(207.846, EPSILON_DIGITS);
  });

  it("should return height equals to width if locked angle is 45 deg", () => {
    const { height, width } = getPerfectElementSize("arrow", 135, 145);
    expect(width).toBeCloseTo(135, EPSILON_DIGITS);
    expect(height).toBeCloseTo(135, EPSILON_DIGITS);
  });

  it("should return height:0 and width:0 when width and height are 0", () => {
    const { height, width } = getPerfectElementSize("arrow", 0, 0);
    expect(width).toBeCloseTo(0, EPSILON_DIGITS);
    expect(height).toBeCloseTo(0, EPSILON_DIGITS);
  });
});

describe("LinearElementEditor shift-locked endpoint dragging", () => {
  const shiftDragEndpoint = (
    elementAngleDeg: number,
    localCustomAngleDeg: number,
    dragOffsetDeg = 0,
  ) => {
    const elementAngle = degreesToRadians(elementAngleDeg as Degrees);
    const localAngle = degreesToRadians(localCustomAngleDeg as Degrees);
    const dragOffset = degreesToRadians(dragOffsetDeg as Degrees);
    const initialLength = 100;
    const endX = initialLength * Math.cos(localAngle);
    const endY = initialLength * Math.sin(localAngle);

    const line = newLinearElement({
      type: "line",
      x: 50,
      y: 80,
      width: Math.abs(endX),
      height: Math.abs(endY),
      angle: elementAngle,
      points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(endX, endY)],
    });

    const scene = new Scene(syncInvalidIndices([line]));
    const elementsMap = scene.getNonDeletedElementsMap();
    const baseEditor = new LinearElementEditor(line, elementsMap, true);
    const editor: LinearElementEditor = {
      ...baseEditor,
      selectedPointsIndices: [1],
      initialState: {
        ...baseEditor.initialState,
        lastClickedPoint: 1,
      },
    };

    const app: LinearElementEditorHost = {
      state: {
        bindMode: "orbit",
        gridModeEnabled: false,
        gridSize: 20,
        isBindingEnabled: false,
        isMidpointSnappingEnabled: false,
        newElement: null,
        selectedLinearElement: editor,
        suggestedBinding: null,
        zoom: { value: 1 as NormalizedZoomValue },
      },
      scene,
      renderEnvironment: {
        createCanvas: () => ({} as HTMLCanvasElement),
        createImage: () => ({} as HTMLImageElement),
      },
      getEffectiveGridSize: () => null,
      arrowText: {
        isBoundTextGrabbable: () => false,
      },
    };

    const pivotGlobal = LinearElementEditor.getPointGlobalCoordinates(
      line,
      line.points[0],
      elementsMap,
    );
    const dragGlobalAngle = elementAngle + localAngle + dragOffset;
    const dragDistance = 200;
    const targetGlobalX =
      pivotGlobal[0] + dragDistance * Math.cos(dragGlobalAngle);
    const targetGlobalY =
      pivotGlobal[1] + dragDistance * Math.sin(dragGlobalAngle);

    LinearElementEditor.handlePointDragging(
      { shiftKey: true } as PointerEvent,
      app,
      targetGlobalX,
      targetGlobalY,
      editor,
    );

    const updated = scene.getNonDeletedElementsMap().get(line.id);
    if (!updated || !("points" in updated)) {
      throw new Error("Expected updated linear element in scene");
    }

    return updated.points;
  };

  const localSegmentAngle = (points: readonly LocalPoint[]) =>
    Math.atan2(points[1][1] - points[0][1], points[1][0] - points[0][0]);

  it("preserves the segment's custom local angle when shift-dragging a rotated element", () => {
    expect(localSegmentAngle(shiftDragEndpoint(20, 5))).toBeCloseTo(
      degreesToRadians(5 as Degrees),
      5,
    );
    expect(localSegmentAngle(shiftDragEndpoint(20, 0))).toBeCloseTo(0, 5);
    expect(localSegmentAngle(shiftDragEndpoint(20, -27))).toBeCloseTo(
      degreesToRadians(-27 as Degrees),
      5,
    );
    expect(localSegmentAngle(shiftDragEndpoint(350, 20))).toBeCloseTo(
      degreesToRadians(20 as Degrees),
      5,
    );
  });

  it("snaps to global discrete angle steps once dragged past the custom-angle threshold", () => {
    // Global custom angle is 25° (20° + 5°); dragging +8° away (33° global) snaps to 30° global = 10° local
    expect(localSegmentAngle(shiftDragEndpoint(20, 5, 8))).toBeCloseTo(
      degreesToRadians(10 as Degrees),
      5,
    );
  });

  it("keeps unrotated negative-angle snapping unchanged when element.angle is 0", () => {
    // Dragging at -1° (-5° + 4°) escapes -5° to exact horizontal (0°) with height === 0
    const points = shiftDragEndpoint(0, -5, 4);
    expect(points[1][1]).toBe(0);
  });
});
