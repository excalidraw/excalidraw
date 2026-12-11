import {
  detectValueFormat,
  formatAxisValue,
  renderSpreadsheet,
  tryParseSpreadsheet,
} from "../charts";

const parse = (rawText: string) => {
  const parsed = tryParseSpreadsheet(rawText);
  if (!parsed.ok) {
    throw new Error(parsed.reason);
  }
  return parsed.data;
};

const axisTexts = (rawText: string, chartType: "bar" | "line" = "bar") =>
  renderSpreadsheet(chartType, parse(rawText), 0, 0, 0.5)!.flatMap((element) =>
    element.type === "text" ? [element.text] : [],
  );

describe("chart number formats", () => {
  describe("detectValueFormat", () => {
    it("finds a currency symbol that every value has", () => {
      expect(detectValueFormat(["$40", "$1,200", "-$5"])).toEqual({
        prefix: "$",
        suffix: "",
      });
      expect(detectValueFormat(["€10", "€20"])?.prefix).toBe("€");
    });

    it("finds a percent sign that every value has", () => {
      expect(detectValueFormat(["45%", "12.5%"])).toEqual({
        prefix: "",
        suffix: "%",
      });
    });

    it("ignores symbols that only some values have", () => {
      expect(detectValueFormat(["$40", "55"])).toBe(null);
      expect(detectValueFormat(["40%", "55"])).toBe(null);
    });

    it("has no format for plain numbers", () => {
      expect(detectValueFormat(["40", "1,200"])).toBe(null);
      expect(detectValueFormat([])).toBe(null);
    });
  });

  describe("formatAxisValue", () => {
    it("writes small values as before", () => {
      expect(formatAxisValue(0)).toBe("0");
      expect(formatAxisValue(120)).toBe("120");
      expect(formatAxisValue(9999)).toBe((9999).toLocaleString());
      expect(formatAxisValue(1.256)).toBe("1.26");
    });

    it("shortens large values", () => {
      expect(formatAxisValue(10_000)).toBe("10K");
      expect(formatAxisValue(12_500)).toBe("12.5K");
      expect(formatAxisValue(1_250_000)).toBe("1.25M");
      expect(formatAxisValue(3_000_000_000)).toBe("3B");
      expect(formatAxisValue(-45_000)).toBe("-45K");
    });

    it("adds the table's symbols", () => {
      const dollars = { prefix: "$", suffix: "" };
      expect(formatAxisValue(120, dollars)).toBe("$120");
      expect(formatAxisValue(1_250_000, dollars)).toBe("$1.25M");
      expect(formatAxisValue(-5, dollars)).toBe("-$5");
      expect(formatAxisValue(45, { prefix: "", suffix: "%" })).toBe("45%");
    });
  });

  describe("parsing", () => {
    it("keeps the format of a two-column table", () => {
      expect(parse("Month\tRevenue\nJan\t$40\nFeb\t$1,200").format).toEqual({
        prefix: "$",
        suffix: "",
      });
    });

    it("keeps the format of a multi-series table", () => {
      expect(
        parse("Month,Sales,Costs\nJan,10%,8%\nFeb,15%,9%\nMar,20%,11%").format,
      ).toEqual({ prefix: "", suffix: "%" });
    });

    it("keeps the format of a single column", () => {
      expect(parse("£5\n£7\n£9").format?.prefix).toBe("£");
    });

    it("doesn't look at the label column", () => {
      // years in the first column have no "$", the values all do
      expect(parse("Year\tSales\n2023\t$40\n2024\t$55").format?.prefix).toBe(
        "$",
      );
    });

    it("adds nothing for plain numbers", () => {
      expect(parse("Month\tSales\nJan\t40\nFeb\t55")).not.toHaveProperty(
        "format",
      );
    });
  });

  describe("axis labels", () => {
    it("shows currency on the axis", () => {
      const texts = axisTexts("Month\tRevenue\nJan\t$40\nFeb\t$55\nMar\t$120");
      expect(texts).toContain("$0");
      expect(texts).toContain("$120");
    });

    it("shows percentages on the axis of a line chart", () => {
      const texts = axisTexts("Month\tShare\nJan\t10%\nFeb\t45%", "line");
      expect(texts).toContain("0%");
      expect(texts).toContain("45%");
    });

    it("shortens a large maximum", () => {
      const texts = axisTexts("Year\tUsers\n2023\t850,000\n2024\t1,250,000");
      expect(texts).toContain("1.25M");
      expect(texts).not.toContain((1_250_000).toLocaleString());
    });

    it("leaves plain small numbers unchanged", () => {
      const texts = axisTexts("Month\tSales\nJan\t40\nFeb\t120");
      expect(texts).toContain("0");
      expect(texts).toContain("120");
    });
  });
});
