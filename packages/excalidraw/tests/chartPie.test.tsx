import {
  isSpreadsheetValidForChartType,
  renderSpreadsheet,
  tryParseSpreadsheet,
} from "../charts";
import {
  DONUT_HOLE_RATIO,
  PIE_MIN_LABELLED_SHARE,
  getPieSlices,
} from "../charts/charts.pie";

const parse = (rawText: string) => {
  const parsed = tryParseSpreadsheet(rawText);
  if (!parsed.ok) {
    throw new Error(parsed.reason);
  }
  return parsed.data;
};

const TRAFFIC =
  "Source\tVisits\nSearch\t500\nSocial\t250\nEmail\t150\nAds\t100";

const texts = (rawText: string, chartType: "pie" | "donut") =>
  renderSpreadsheet(chartType, parse(rawText), 0, 0, 0.5)!.flatMap((element) =>
    element.type === "text" ? [element.text] : [],
  );

const ellipses = (rawText: string, chartType: "pie" | "donut") =>
  renderSpreadsheet(chartType, parse(rawText), 0, 0, 0.5)!.flatMap((element) =>
    element.type === "ellipse" ? [element] : [],
  );

describe("pie and donut charts", () => {
  describe("when they're offered", () => {
    it("is offered for one series of parts", () => {
      expect(isSpreadsheetValidForChartType(parse(TRAFFIC), "pie")).toBe(true);
      expect(isSpreadsheetValidForChartType(parse(TRAFFIC), "donut")).toBe(
        true,
      );
    });

    it("isn't offered for several series", () => {
      const table = parse("Month,Sales,Costs\nJan,40,30\nFeb,55,45");
      expect(isSpreadsheetValidForChartType(table, "pie")).toBe(false);
      expect(isSpreadsheetValidForChartType(table, "bar")).toBe(true);
    });

    it("isn't offered for negative values", () => {
      const table = parse("Item\tChange\nA\t40\nB\t-10\nC\t20");
      expect(isSpreadsheetValidForChartType(table, "pie")).toBe(false);
    });

    it("needs at least two parts that aren't zero", () => {
      const table = parse("Item\tCount\nA\t40\nB\t0\nC\t0");
      expect(isSpreadsheetValidForChartType(table, "pie")).toBe(false);
    });
  });

  describe("getPieSlices", () => {
    it("gives each row its share of the whole, clockwise from 12 o'clock", () => {
      const slices = getPieSlices(parse(TRAFFIC));

      expect(slices.map((slice) => slice.label)).toEqual([
        "Search",
        "Social",
        "Email",
        "Ads",
      ]);
      expect(slices.map((slice) => slice.share)).toEqual([
        0.5, 0.25, 0.15, 0.1,
      ]);
      expect(slices[0].start).toBeCloseTo(-Math.PI / 2);
      expect(slices[0].sweep).toBeCloseTo(Math.PI);
      // each slice starts where the one before it ends
      for (let index = 1; index < slices.length; index++) {
        expect(slices[index].start).toBeCloseTo(
          slices[index - 1].start + slices[index - 1].sweep,
        );
      }
      const total = slices.reduce((sum, slice) => sum + slice.sweep, 0);
      expect(total).toBeCloseTo(Math.PI * 2);
    });

    it("leaves out empty rows", () => {
      const slices = getPieSlices(parse("Item\tCount\nA\t3\nB\t0\nC\t1"));
      expect(slices.map((slice) => slice.label)).toEqual(["A", "C"]);
    });
  });

  describe("rendering", () => {
    it("draws one wedge per slice, all on the same circle", () => {
      const wedges = ellipses(TRAFFIC, "pie");
      const slices = getPieSlices(parse(TRAFFIC));

      expect(wedges).toHaveLength(4);
      wedges.forEach((wedge, index) => {
        expect(wedge.arc?.sweep).toBeCloseTo(slices[index].sweep);
        expect(wedge.x).toBe(wedges[0].x);
        expect(wedge.y).toBe(wedges[0].y);
        expect(wedge.width).toBe(wedge.height);
      });
      // each slice has its own colour
      expect(new Set(wedges.map((wedge) => wedge.backgroundColor)).size).toBe(
        4,
      );
    });

    it("labels slices with their percentage, the title and a legend", () => {
      const labels = texts(TRAFFIC, "pie");

      expect(labels).toEqual(
        expect.arrayContaining([
          "Visits",
          "50%",
          "25%",
          "15%",
          "10%",
          "Search",
          "Social",
          "Email",
          "Ads",
        ]),
      );
    });

    it("leaves very small slices unlabelled", () => {
      const labels = texts("Item\tCount\nA\t97\nB\t2\nC\t1", "pie");

      expect(PIE_MIN_LABELLED_SHARE).toBeGreaterThan(0.02);
      expect(labels).toContain("97%");
      expect(labels).not.toContain("2%");
      expect(labels).not.toContain("1%");
    });

    it("gives a donut a hole with the total in it", () => {
      const pie = ellipses(TRAFFIC, "pie");
      const donut = ellipses(TRAFFIC, "donut");
      const hole = donut.at(-1)!;

      expect(donut).toHaveLength(pie.length + 1);
      expect(hole.arc).toBe(null);
      expect(hole.width).toBeCloseTo(pie[0].width * DONUT_HOLE_RATIO);
      // centred on the pie
      expect(hole.x + hole.width / 2).toBeCloseTo(pie[0].x + pie[0].width / 2);
      expect(hole.y + hole.height / 2).toBeCloseTo(
        pie[0].y + pie[0].height / 2,
      );
      expect(texts(TRAFFIC, "donut")).toContain((1000).toLocaleString());
      expect(texts(TRAFFIC, "pie")).not.toContain((1000).toLocaleString());
    });
  });
});
