import { queryByTestId } from "@testing-library/react";

import { Excalidraw } from "../../index";
import { API } from "../../tests/helpers/api";
import { act, render } from "../../tests/test-utils";

import {
  FAN_DOCK_RADIUS,
  FAN_GROUP_BAND,
  FAN_ITEM_BAND,
  fanCell,
  fanPoint,
} from "./cornerFan";
import { RADIAL_TOOLS } from "./radialPaletteController";

import type { ExcalidrawImperativeAPI } from "../../types";
import type { Fan } from "./cornerFan";

const { h } = window;

const fanEl = () => queryByTestId(document.body, "radial-fan");

// the dock in the bottom-left corner of a 1000 by 800 editor
const origin = { x: 0, y: 800 };
const shape: Fan = {
  corner: "bottom-left",
  origin,
  inner: FAN_DOCK_RADIUS,
  groups: [],
};
const GROUP_MID = FAN_DOCK_RADIUS + FAN_GROUP_BAND / 2;
const ITEM_MID = FAN_DOCK_RADIUS + FAN_GROUP_BAND + FAN_ITEM_BAND / 2;

/** the middle of cell `index` of `count`, `r` out from the corner */
const cellAt = (r: number, index: number, count: number) => {
  const cell = fanCell(index, count);
  return fanPoint(shape, { r, angle: (cell.from + cell.to) / 2 });
};

describe("the corner fan a dock holds open", () => {
  let api: ExcalidrawImperativeAPI["radialPalette"];
  const lantern = vi.fn();
  const extras = [
    {
      id: "host",
      label: "Night watch",
      items: [
        { id: "lantern", label: "Lantern", pick: lantern },
        { id: "bell", label: "Bell", pick: vi.fn() },
      ],
    },
  ];

  beforeEach(async () => {
    lantern.mockClear();
    await render(<Excalidraw radialPalette />);
    API.setAppState({ width: 1000, height: 800 });
    api = h.app.radialPalette.api;
  });

  afterEach(async () => {
    await act(async () => {});
  });

  const start = () =>
    act(() => api.trace.start({ corner: "bottom-left", origin, extras }));

  const traceTo = (...points: { x: number; y: number }[]) =>
    act(() => {
      for (const point of points) {
        api.trace.move(point);
      }
    });

  const groupCount = () =>
    fanEl()!.querySelectorAll(".RadialFan__group").length;

  it("is shut until a press holds it open", () => {
    expect(fanEl()).toBeNull();
    expect(api.trace.target()).toBeNull();
    expect(api.trace.move({ x: 100, y: 700 })).toBeNull();
    expect(api.trace.lift()).toBe(false);
  });

  describe("when a press holds it open", () => {
    beforeEach(start);

    it("fans the tools, pens and colors round the dock, then the host's group", () => {
      const groups = [...fanEl()!.querySelectorAll("[data-group]")].map(
        (group) => group.getAttribute("data-group"),
      );
      expect(groups).toEqual(["tools", "pens", "colors", "host"]);
      expect(fanEl()!.getAttribute("data-target")).toBe("dock");
      expect(fanEl()!.getAttribute("data-corner")).toBe("bottom-left");
    });

    it("shows no items while the trace is on the dock", () => {
      expect(fanEl()!.querySelector("[data-items]")).toBeNull();
    });

    it("closes the ring if it was open, one menu at a time", async () => {
      await act(() => api.open());
      expect(api.state().open).toBe(true);
      await start();
      expect(api.state().open).toBe(false);
      expect(fanEl()).not.toBeNull();
    });

    describe("and the trace rests on a group", () => {
      beforeEach(() => traceTo(cellAt(GROUP_MID, 1, groupCount())));

      it("lights it and shows its items, ready to zoom into", () => {
        expect(fanEl()!.getAttribute("data-target")).toBe("group:pens");
        expect(
          fanEl()!.querySelector("[data-items]")?.getAttribute("data-items"),
        ).toBe("pens");
      });

      it("picks nothing on a lift there", async () => {
        const before = h.state.activeTool.type;
        let picked = true;
        await act(() => {
          picked = api.trace.lift();
        });
        expect(picked).toBe(false);
        expect(h.state.activeTool.type).toBe(before);
        expect(fanEl()).toBeNull();
      });
    });

    describe("and the trace pushes out of the tools to the rectangle", () => {
      beforeEach(() =>
        traceTo(
          cellAt(GROUP_MID, 0, groupCount()),
          cellAt(ITEM_MID, RADIAL_TOOLS.indexOf("rectangle"), 11),
        ),
      );

      it("is over the rectangle among the tools' items", () => {
        expect(fanEl()!.getAttribute("data-target")).toBe(
          "item:tools/rectangle",
        );
        expect(
          fanEl()!
            .querySelector(".RadialFan__item.RadialFan__cell--over")
            ?.getAttribute("data-item"),
        ).toBe("rectangle");
      });

      it("draws the trace from the corner to the thumb", () => {
        expect(fanEl()!.querySelector(".RadialFan__trace")).not.toBeNull();
      });

      it("equips the rectangle on a lift, and the fan is gone", async () => {
        let picked = false;
        await act(() => {
          picked = api.trace.lift();
        });
        expect(picked).toBe(true);
        expect(h.state.activeTool.type).toBe("rectangle");
        expect(fanEl()).toBeNull();
      });

      describe("then sweeps far round, toward the host's group", () => {
        beforeEach(() => traceTo(cellAt(ITEM_MID, 10, 11)));

        it("stays among the tools, on the last one", () => {
          expect(fanEl()!.getAttribute("data-target")).toBe("item:tools/frame");
        });
      });

      describe("then comes back to the dock", () => {
        beforeEach(() => traceTo({ x: 20, y: 780 }));

        it("picks nothing on a lift: back to the dock is a cancel", async () => {
          const before = h.state.activeTool.type;
          await act(() => {
            api.trace.lift();
          });
          expect(h.state.activeTool.type).toBe(before);
        });
      });
    });

    it("inks with a color traced to", async () => {
      const colors = h.app.radialPalette.traceSession!;
      const group = colors.groups.findIndex(({ id }) => id === "colors");
      const items = colors.groups[group].items;
      await traceTo(
        cellAt(GROUP_MID, group, groupCount()),
        cellAt(ITEM_MID, 1, items.length),
      );
      await act(() => {
        api.trace.lift();
      });
      expect(h.state.currentItemStrokeColor).toBe(items[1].id);
    });

    it("leaves the fill chip and empty recent slots out of the colors", () => {
      const colors = h.app.radialPalette.traceSession!.groups.find(
        ({ id }) => id === "colors",
      )!;
      expect(colors.items.every(({ id }) => id && id !== "fill")).toBe(true);
    });

    it("picks a pen as a freehand preset", async () => {
      const pens = h.app.radialPalette.traceSession!.groups[1];
      await traceTo(
        cellAt(GROUP_MID, 1, groupCount()),
        cellAt(ITEM_MID, 0, pens.items.length),
      );
      await act(() => {
        api.trace.lift();
      });
      expect(h.state.activeTool.type).toBe("freedraw");
    });

    it("does what a host's item does", async () => {
      await traceTo(cellAt(GROUP_MID, 3, groupCount()), cellAt(ITEM_MID, 0, 2));
      expect(fanEl()!.getAttribute("data-target")).toBe("item:host/lantern");
      await act(() => {
        api.trace.lift();
      });
      expect(lantern).toHaveBeenCalledTimes(1);
    });

    it("cancels, picking nothing", async () => {
      await traceTo(cellAt(ITEM_MID, 2, 11));
      await act(() => api.trace.cancel());
      expect(fanEl()).toBeNull();
      expect(h.state.activeTool.type).not.toBe("rectangle");
    });
  });

  describe("in view mode", () => {
    beforeEach(() => {
      API.setAppState({ viewModeEnabled: true });
    });

    it("never opens", async () => {
      await start();
      expect(fanEl()).toBeNull();
      expect(api.trace.target()).toBeNull();
    });
  });
});
