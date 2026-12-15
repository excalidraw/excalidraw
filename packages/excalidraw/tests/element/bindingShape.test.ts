import { arrayToMap } from "@excalidraw/common";
import { lineSegment, pointDistance, pointFrom } from "@excalidraw/math";
import {
  clampFocusPointToBindingShape,
  getBindingGroupId,
  getBindingShape,
  getBindingShapeOutline,
  intersectBindingShapeWithLineSegment,
  isCenteredBindingShape,
  mutateElement,
} from "@excalidraw/element";

import type { GlobalPoint, Radians } from "@excalidraw/math";
import type {
  ExcalidrawBindableElement,
  ExcalidrawElement,
} from "@excalidraw/element/types";

import { API } from "../helpers/api";

const rect = (
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  groupIds: string[] = ["group"],
) =>
  API.createElement({
    id,
    type: "rectangle",
    x,
    y,
    width,
    height,
    roundness: null,
    groupIds,
  }) as ExcalidrawBindableElement;

const shapeOf = (elements: ExcalidrawElement[]) => {
  const elementsMap = arrayToMap(elements);
  return {
    elementsMap,
    shape: getBindingShape(
      elements[0] as ExcalidrawBindableElement,
      elementsMap,
      { groupIds: [] },
    ),
  };
};

// an L: a bar x:300..500, y:300..350 and a post x:300..350, y:300..500, all
// of whose outline is in view from the corner they share
const lShape = () =>
  shapeOf([rect("bar", 300, 300, 200, 50), rect("post", 300, 300, 50, 200)]);

describe("binding shapes", () => {
  it("are the outermost group the arrow isn't in", () => {
    const element = rect("a", 0, 0, 10, 10, ["inner", "outer"]);

    expect(getBindingGroupId(element, { groupIds: [] })).toBe("outer");
    expect(getBindingGroupId(element, { groupIds: ["outer"] })).toBe("inner");
    expect(getBindingGroupId(element, { groupIds: ["inner", "outer"] })).toBe(
      null,
    );
  });

  it("are the group's bindable elements together", () => {
    const line = API.createElement({ type: "line", groupIds: ["group"] });
    const { shape } = shapeOf([
      rect("a", 0, 0, 10, 10),
      rect("b", 20, 0, 10, 10),
      line,
      rect("c", 40, 0, 10, 10, ["other"]),
    ]);

    expect(shape.groupId).toBe("group");
    expect(shape.members.map((member) => member.id)).toEqual(["a", "b"]);
  });

  it("leave out the element they're got by when it's deleted", () => {
    const deleted = {
      ...rect("a", 0, 0, 10, 10),
      isDeleted: true,
    } as ExcalidrawBindableElement;
    const { shape } = shapeOf([deleted, rect("b", 20, 0, 10, 10)]);

    expect(shape.members.map((member) => member.id)).toEqual(["b"]);
  });

  it("are the deleted element they're got by when nothing else of the group is left", () => {
    const deleted = {
      ...rect("a", 0, 0, 10, 10),
      isDeleted: true,
    } as ExcalidrawBindableElement;
    const { shape } = shapeOf([deleted]);

    expect(shape.members.map((member) => member.id)).toEqual(["a"]);
  });

  it("have the outline of their elements together", () => {
    const { shape, elementsMap } = lShape();
    const outline = getBindingShapeOutline(shape, elementsMap);
    const length = outline.reduce(
      (sum, [a, b]) => sum + pointDistance(a, b),
      0,
    );

    // the L's: 200 + 50 + 150 + 150 + 50 + 200, the left side shared by both
    // elements counted once
    expect(length).toBeCloseTo(800, 0);
  });

  it("are crossed only on the outline of their elements together", () => {
    const { shape, elementsMap } = lShape();
    const crossings = intersectBindingShapeWithLineSegment(
      shape,
      elementsMap,
      lineSegment(pointFrom<GlobalPoint>(0, 325), pointFrom(600, 325)),
    ).sort((a, b) => a[0] - b[0]);

    expect(crossings.map(([x]) => Math.round(x))).toEqual([300, 500]);
  });

  it("keep the focus points of groups where they are", () => {
    // though from the bar's end, not all of the L's outline is in view
    const { shape, elementsMap } = lShape();

    expect(
      clampFocusPointToBindingShape(shape, elementsMap, pointFrom(480, 325)),
    ).toEqual(pointFrom(480, 325));
  });

  it("keep the outline when moved", () => {
    const { shape, elementsMap } = lShape();
    getBindingShapeOutline(shape, elementsMap);

    for (const member of shape.members) {
      mutateElement(member, elementsMap, {
        x: member.x + 100,
        y: member.y + 50,
      });
    }
    const crossings = intersectBindingShapeWithLineSegment(
      shape,
      elementsMap,
      lineSegment(pointFrom<GlobalPoint>(0, 375), pointFrom(700, 375)),
    ).sort((a, b) => a[0] - b[0]);

    expect(crossings.map(([x]) => Math.round(x))).toEqual([400, 600]);
  });

  it("are crossed on their outline when no point sees all of it", () => {
    // apart from each other
    const { shape, elementsMap } = shapeOf([
      rect("a", 300, 300, 100, 100),
      rect("b", 450, 300, 100, 100),
    ]);

    // not where the space between them is
    expect(
      intersectBindingShapeWithLineSegment(
        shape,
        elementsMap,
        lineSegment(pointFrom<GlobalPoint>(425, 0), pointFrom(425, 350)),
      ),
    ).toEqual([]);
    // but on each of them
    expect(
      intersectBindingShapeWithLineSegment(
        shape,
        elementsMap,
        lineSegment(pointFrom<GlobalPoint>(250, 350), pointFrom(600, 350)),
      )
        .map(([x]) => Math.round(x))
        .sort((a, b) => a - b),
    ).toEqual([300, 400, 450, 550]);
    // focus points stay where they are
    expect(
      clampFocusPointToBindingShape(shape, elementsMap, pointFrom(320, 330)),
    ).toEqual(pointFrom(320, 330));
  });

  it("are centered only for one convex element turned about its box's middle", () => {
    const centered = (element: ExcalidrawElement) => {
      const { shape, elementsMap } = shapeOf([element]);
      return isCenteredBindingShape(shape, elementsMap);
    };

    expect(centered(rect("a", 0, 0, 100, 50, []))).toBe(true);
    expect(
      centered(
        API.createElement({
          type: "diamond",
          width: 100,
          height: 50,
          angle: 0.5 as Radians,
        }),
      ),
    ).toBe(true);
    expect(
      centered(API.createElement({ type: "ellipse", width: 100, height: 50 })),
    ).toBe(true);
    // a wedge of an ellipse
    expect(
      centered(
        API.createElement({
          type: "ellipse",
          width: 200,
          height: 100,
          arc: { start: 0 as Radians, sweep: (Math.PI / 2) as Radians },
        }),
      ),
    ).toBe(false);
    // a group
    const { shape, elementsMap } = shapeOf([
      rect("a", 0, 0, 100, 50),
      rect("b", 200, 0, 100, 50),
    ]);
    expect(isCenteredBindingShape(shape, elementsMap)).toBe(false);
  });

  it("keep focus points in a wedge of more than half an ellipse where all of it is in view", () => {
    // three quarters of a 200 x 200 circle centred at [100, 100], from its
    // bottom round to its right: all but its bottom right quarter
    const { shape, elementsMap } = shapeOf([
      API.createElement({
        type: "ellipse",
        width: 200,
        height: 200,
        arc: {
          start: (Math.PI / 2) as Radians,
          sweep: ((Math.PI * 3) / 2) as Radians,
        },
      }),
    ]);

    // in the bottom left quarter, where the right side's straight edge is
    // out of view, behind the missing quarter
    const clamped = clampFocusPointToBindingShape(
      shape,
      elementsMap,
      pointFrom(60, 170),
    );
    // (the quarter opposite the missing one sees all of it)
    expect(clamped[0]).toBeCloseTo(60);
    expect(clamped[1]).toBeCloseTo(100);

    // and when moved
    const [wedge] = shape.members;
    mutateElement(wedge, elementsMap, { x: wedge.x + 100, y: wedge.y + 50 });
    const moved = clampFocusPointToBindingShape(
      shape,
      elementsMap,
      pointFrom(160, 220),
    );
    expect(moved[0]).toBeCloseTo(160);
    expect(moved[1]).toBeCloseTo(150);
  });
});
