import { arrayToMap } from "@excalidraw/common";

import {
  getElementsInResizingFrame,
  newElement,
  newFrameElement,
  selectGroupsFromGivenElements,
} from "@excalidraw/element";

import { getDefaultAppState } from "../../appState";

const appState = () => ({
  ...getDefaultAppState(),
  width: 1000,
  height: 1000,
  offsetLeft: 0,
  offsetTop: 0,
});

const rectangle = (id: string, groupIds: string[]) => ({
  ...newElement({
    type: "rectangle",
    x: 10,
    y: 10,
    width: 10,
    height: 10,
    groupIds,
  }),
  id,
});

describe("selectGroupsFromGivenElements", () => {
  it.each([4, 200])("bounds group reads for %i groups on drag", (count) => {
    let groupReads = 0;
    const elements = Array.from({ length: 400 }, (_, index) => {
      const element = rectangle(`element-${index}`, [`group-${index % count}`]);
      const groupIds = element.groupIds;
      Object.defineProperty(element, "groupIds", {
        get: () => {
          groupReads++;
          return groupIds;
        },
      });
      return element;
    });
    const frame = newFrameElement({ x: 0, y: 0, width: 100, height: 100 });
    const scene = [...elements, frame];
    const highlighted = getElementsInResizingFrame(
      scene,
      frame,
      appState(),
      arrayToMap(scene),
    );

    expect(highlighted.map((element) => element.id).sort()).toEqual(
      elements.map((element) => element.id).sort(),
    );
    // Bound the work rather than elapsed time, which varies with machine load.
    expect(groupReads).toBeLessThan(elements.length * 40);
  });

  it("keeps subgroup order and checks members outside the selection", () => {
    const elements = [
      rectangle("a", ["first", "outer"]),
      rectangle("b", ["second", "outer"]),
      rectangle("c", ["second", "outer"]),
      rectangle("d", ["first", "outer"]),
      rectangle("e", ["partial", "outer"]),
      rectangle("f", ["partial", "outer"]),
      { ...rectangle("g", ["partial", "outer"]), locked: true, x: 110 },
    ];
    const frame = newFrameElement({ x: 0, y: 0, width: 100, height: 100 });
    const scene = [...elements, frame];
    const highlighted = getElementsInResizingFrame(
      scene,
      frame,
      { ...appState(), editingGroupId: "outer" },
      arrayToMap(scene),
    );

    expect(highlighted.map((element) => element.id)).toEqual([
      "a",
      "d",
      "b",
      "c",
    ]);
  });

  it("preserves nested group selection while editing a group", () => {
    const elements = [
      rectangle("a", ["inner", "outer"]),
      rectangle("b", ["inner", "outer"]),
      rectangle("c", ["other", "outer"]),
      rectangle("d", ["other", "outer"]),
    ];
    const state = {
      ...appState(),
      selectedElementIds: { a: true } as const,
      selectedGroupIds: { other: true },
    };

    expect(selectGroupsFromGivenElements(elements, state)).toEqual({
      outer: true,
    });
    expect(
      selectGroupsFromGivenElements(elements, {
        ...state,
        editingGroupId: "outer",
      }),
    ).toEqual({ inner: true, other: true });
    expect(state.selectedElementIds).toEqual({ a: true });
    expect(state.selectedGroupIds).toEqual({ other: true });
  });

  it("does not select singleton or ungrouped candidates", () => {
    expect(
      selectGroupsFromGivenElements(
        [
          rectangle("a", ["singleton"]),
          rectangle("b", []),
          rectangle("c", ["duplicate"]),
          rectangle("c", ["duplicate"]),
        ],
        appState(),
      ),
    ).toEqual({});
  });
});
