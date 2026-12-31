import { API } from "@excalidraw/excalidraw/tests/helpers/api";

import { getSlides } from "../components/Presentation";

describe("getSlides", () => {
  it("orders frames by rows, tolerating uneven alignment", () => {
    const frame = (id: string, x: number, y: number) =>
      API.createElement({ type: "frame", id, x, y, width: 100, height: 100 });

    expect(
      getSlides([
        frame("4", 200, 300),
        frame("2", 200, -10),
        API.createElement({ type: "rectangle", x: -500, y: -500 }),
        frame("1", 0, 20),
        frame("3", 0, 310),
      ]).map(({ id }) => id),
    ).toEqual(["1", "2", "3", "4"]);
  });
});
