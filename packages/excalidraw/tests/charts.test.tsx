import { SPREADSHEET_MAX_CELLS } from "@excalidraw/element";

import { tryParseSpreadsheet, tryParseTable } from "../charts";

describe("tryParseSpreadsheet", () => {
  it("works for numbers with comma in them", () => {
    const result = tryParseSpreadsheet(
      `Week Index${"\t"}Users
Week 1${"\t"}814
Week 2${"\t"}10,301
Week 3${"\t"}4,264`,
    );
    expect(result).toMatchSnapshot();
  });

  it("parses multi-series CSV for radar charts", () => {
    const result = tryParseSpreadsheet(
      `Metric,Player A,Player B,Player C
Speed,80,60,75
Strength,65,85,70
Agility,90,70,88
Intelligence,70,88,92
Stamina,85,75,80`,
    );

    expect(result).toEqual({
      ok: true,
      data: {
        title: "Metric",
        labels: ["Speed", "Strength", "Agility", "Intelligence", "Stamina"],
        series: [
          { title: "Player A", values: [80, 65, 90, 70, 85] },
          { title: "Player B", values: [60, 85, 70, 88, 75] },
          { title: "Player C", values: [75, 70, 88, 92, 80] },
        ],
      },
    });
  });

  it("parses TSV with empty chart-name header cell", () => {
    const result = tryParseSpreadsheet(
      `\tDunk\tEgg
Physical Strength\t10\t2
Swordsmanship\t8\t1
Political Instinct\t3\t9`,
    );

    expect(result).toEqual({
      ok: true,
      data: {
        title: null,
        labels: ["Physical Strength", "Swordsmanship", "Political Instinct"],
        series: [
          { title: "Dunk", values: [10, 8, 3] },
          { title: "Egg", values: [2, 1, 9] },
        ],
      },
    });
  });

  it("parses 2-row multi-series TSV without transposing", () => {
    const result = tryParseSpreadsheet(
      `Physical Strength\t10\t2
Swordsmanship skill\t8\t1`,
    );

    expect(result).toEqual({
      ok: true,
      data: {
        title: null,
        labels: ["Physical Strength", "Swordsmanship skill"],
        series: [
          { title: "Series 1", values: [10, 8] },
          { title: "Series 2", values: [2, 1] },
        ],
      },
    });
  });

  it("parses semicolon-separated values", () => {
    const result = tryParseSpreadsheet(
      `Metric;Player A;Player B
Speed;80;60
Strength;65;85
Agility;90;70`,
    );

    expect(result).toEqual({
      ok: true,
      data: {
        title: "Metric",
        labels: ["Speed", "Strength", "Agility"],
        series: [
          { title: "Player A", values: [80, 65, 90] },
          { title: "Player B", values: [60, 85, 70] },
        ],
      },
    });
  });

  it("transposes wide data (more value cols than rows) into series-per-row", () => {
    const result = tryParseSpreadsheet(
      `trait,Dunk,Egg,Daeron
Physical,10,2,7
Mental,10,2,7`,
    );

    expect(result).toEqual({
      ok: true,
      data: {
        title: "trait",
        labels: ["Dunk", "Egg", "Daeron"],
        series: [
          { title: "Physical", values: [10, 2, 7] },
          { title: "Mental", values: [10, 2, 7] },
        ],
      },
    });
  });

  it("transposes single data row with header into single series", () => {
    const result = tryParseSpreadsheet(
      `trait,Dunk,Egg,Daeron
Physical,10,2,7`,
    );

    expect(result).toEqual({
      ok: true,
      data: {
        title: "Physical",
        labels: ["Dunk", "Egg", "Daeron"],
        series: [{ title: "Physical", values: [10, 2, 7] }],
      },
    });
  });

  it("transposes single data row without header into single series", () => {
    const result = tryParseSpreadsheet(`Physical,10,2,7`);

    expect(result).toEqual({
      ok: true,
      data: {
        title: "Physical",
        labels: null,
        series: [{ title: "Physical", values: [10, 2, 7] }],
      },
    });
  });

  it("prefers tab over comma/semicolon when tabs produce multiple columns", () => {
    const result = tryParseSpreadsheet(
      `Label\tValue
A\t10
B\t20`,
    );

    expect(result).toEqual({
      ok: true,
      data: {
        title: "Value",
        labels: ["A", "B"],
        series: [{ title: "Value", values: [10, 20] }],
      },
    });
  });

  it("parses quoted CSV cells containing commas and quotes", () => {
    const result = tryParseSpreadsheet(
      `App or package,LOC,SLOC
excalidraw-app,"8,456","7,134"
packages/utils,452,358
"Scripts, ""rules"", and other source","4,680","3,675"`,
    );

    expect(result).toEqual({
      ok: true,
      data: {
        title: "App or package",
        labels: [
          "excalidraw-app",
          "packages/utils",
          'Scripts, "rules", and other source',
        ],
        series: [
          { title: "LOC", values: [8456, 452, 4680] },
          { title: "SLOC", values: [7134, 358, 3675] },
        ],
      },
    });
  });

  it("parses quoted multi-line cells copied from a spreadsheet", () => {
    const result = tryParseSpreadsheet(
      `Label\tValue
"first\nline"\t10
B\t20`,
    );

    expect(result).toEqual({
      ok: true,
      data: {
        title: "Value",
        labels: ["first\nline", "B"],
        series: [{ title: "Value", values: [10, 20] }],
      },
    });
  });

  it("doesn't split by commas when a quoted cell ends at a semicolon", () => {
    const result = tryParseSpreadsheet(
      `Region;Revenue, USD
"West, retail";1,200
East;2,300`,
    );

    expect(result).toEqual({
      ok: true,
      data: {
        title: "Revenue, USD",
        labels: ["West, retail", "East"],
        series: [{ title: "Revenue, USD", values: [1200, 2300] }],
      },
    });
  });

  it("doesn't accept a value with an unclosed quote", () => {
    const result = tryParseSpreadsheet(
      `Label,Value
A,1
B,"2`,
    );

    expect(result).toEqual({ ok: false, reason: "Value is not numeric" });
  });
});

describe("tryParseTable", () => {
  it.each([
    ["CSV", "Name,Role\r\nAda,Engineer\r\n"],
    ["semicolons", "Name;Role\nAda;Engineer"],
    ["TSV", "Name\tRole\nAda\tEngineer"],
  ])("parses %s", (_, text) => {
    expect(tryParseTable(text)).toEqual([
      ["Name", "Role"],
      ["Ada", "Engineer"],
    ]);
  });

  it("parses quoted cells", () => {
    expect(
      tryParseTable('Name,Notes\nAda,"one, ""two""\nthree"\nAlan,'),
    ).toEqual([
      ["Name", "Notes"],
      ["Ada", 'one, "two"\nthree'],
      ["Alan", ""],
    ]);
  });

  it("keeps empty cells and rows, but for blank lines", () => {
    expect(tryParseTable("\tQ1\tQ2\n\t\t\n\nAda\tyes\t\n")).toEqual([
      ["", "Q1", "Q2"],
      ["", "", ""],
      ["Ada", "yes", ""],
    ]);
  });

  it("parses a single row only if it's been copied from a spreadsheet", () => {
    expect(tryParseTable("Ada\tEngineer\n")).toEqual([["Ada", "Engineer"]]);
    expect(tryParseTable("Hello, world")).toBe(null);
  });

  it.each([
    ["nothing", ""],
    ["lines", "one\ntwo\nthree"],
    ["prose", "Hello, world\nThis is, as you see, some text"],
    ["code", "let a = 1;\nlet b = 2;"],
    ["indented lines", "\tone\n\ttwo"],
  ])("isn't taken in by %s", (_, text) => {
    expect(tryParseTable(text)).toBe(null);
  });

  it("parses no more than fits a spreadsheet", () => {
    const getText = (rowCount: number) =>
      Array.from({ length: rowCount }, (_, row) => `a${row},b`).join("\n");
    expect(tryParseTable(getText(SPREADSHEET_MAX_CELLS / 2))?.length).toBe(
      SPREADSHEET_MAX_CELLS / 2,
    );
    expect(tryParseTable(getText(SPREADSHEET_MAX_CELLS / 2 + 1))).toBe(null);
  });
});
