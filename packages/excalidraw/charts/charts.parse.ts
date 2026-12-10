import { type ParseSpreadsheetResult } from "./charts.types";

type DecimalSeparator = "." | ",";

const NUMBER_REGEX =
  /^([-+]?)[$\u20AC\u00A3\u00A5\u20A9]?([-+]?)([\d.,]+)[%]?$/;
const THOUSANDS_DOT_REGEX = /^\d{1,3}(\.\d{3})+$/;
const THOUSANDS_COMMA_REGEX = /^\d{1,3}(,\d{3})+$/;

/**
 * Infers whether a single numeric token unambiguously uses "." or "," as its
 * decimal separator, or returns null when the token is ambiguous (e.g. "1,250"
 * or "1.234") or has no separator.
 */
const detectDecimalSeparator = (rawNum: string): DecimalSeparator | null => {
  const hasDot = rawNum.includes(".");
  const hasComma = rawNum.includes(",");

  if (!hasDot && !hasComma) {
    return null;
  }

  if (hasDot && hasComma) {
    return rawNum.lastIndexOf(",") > rawNum.lastIndexOf(".") ? "," : ".";
  }

  const sep = hasComma ? "," : ".";
  const otherSep = hasComma ? "." : ",";
  const parts = rawNum.split(sep);

  if (parts.length === 2) {
    const [intPart, fracPart] = parts;
    if (
      fracPart.length !== 3 ||
      intPart === "" ||
      intPart === "0" ||
      intPart.length > 3
    ) {
      return sep;
    }
    return null;
  }

  const thousandsRegex = hasComma ? THOUSANDS_COMMA_REGEX : THOUSANDS_DOT_REGEX;
  return thousandsRegex.test(rawNum) ? otherSep : null;
};

const inferColumnDecimalSeparator = (values: string[]): DecimalSeparator => {
  let commaEvidence = 0;
  let dotEvidence = 0;

  for (const value of values) {
    const match = NUMBER_REGEX.exec(value);
    if (!match) {
      continue;
    }
    const detected = detectDecimalSeparator(match[3]);
    if (detected === ",") {
      commaEvidence++;
    } else if (detected === ".") {
      dotEvidence++;
    }
  }

  return commaEvidence > dotEvidence ? "," : ".";
};

/**
 * @private exported for testing
 */
export const tryParseNumber = (
  s: string,
  decimalSeparator: DecimalSeparator = ".",
): number | null => {
  const match = NUMBER_REGEX.exec(s);
  if (!match) {
    return null;
  }
  const sign = match[1] || match[2];
  const rawNum = match[3];
  if (!/\d/.test(rawNum)) {
    return null;
  }

  const effectiveSeparator = detectDecimalSeparator(rawNum) ?? decimalSeparator;
  const normalized =
    effectiveSeparator === ","
      ? rawNum.replace(/\./g, "").replace(",", ".")
      : rawNum.replace(/,/g, "");

  if ((normalized.match(/[.,]/g)?.length ?? 0) > 1) {
    return null;
  }

  const parsed = parseFloat(sign + normalized);
  return Number.isNaN(parsed) ? null : parsed;
};

const isNumericColumn = (lines: string[][], columnIndex: number) =>
  lines.slice(1).every((line) => tryParseNumber(line[columnIndex]) !== null);

/**
 * @private exported for testing
 */
export const tryParseCells = (cells: string[][]): ParseSpreadsheetResult => {
  const numCols = cells[0].length;

  if (numCols > 2) {
    const hasHeader = cells[0].every((cell) => tryParseNumber(cell) === null);
    const rows = hasHeader ? cells.slice(1) : cells;

    if (rows.length < 1) {
      return { ok: false, reason: "No data rows" };
    }

    const colDecimalSeparators: DecimalSeparator[] = Array.from(
      { length: numCols },
      (_, colIndex) =>
        colIndex === 0
          ? "."
          : inferColumnDecimalSeparator(rows.map((row) => row[colIndex])),
    );

    const invalidNumericColumn = rows.some((row) =>
      row
        .slice(1)
        .some(
          (value, index) =>
            tryParseNumber(value, colDecimalSeparators[index + 1]) === null,
        ),
    );
    if (invalidNumericColumn) {
      return { ok: false, reason: "Value is not numeric" };
    }

    // When there are more value columns than data rows, the data is in
    // "wide" format — transpose so columns become labels (dimensions)
    // and rows become series. This enables e.g. radar charts for wide data.
    const numValueCols = numCols - 1;
    if (numValueCols > rows.length) {
      const labels = hasHeader ? cells[0].slice(1).map((h) => h.trim()) : null;
      const series = rows.map((row) => ({
        title: row[0]?.trim() || null,
        values: row
          .slice(1)
          .map(
            (v, index) => tryParseNumber(v, colDecimalSeparators[index + 1])!,
          ),
      }));
      const title =
        series.length === 1
          ? series[0].title
          : hasHeader
          ? cells[0][0].trim() || null
          : null;
      return {
        ok: true,
        data: { title, labels, series },
      };
    }

    const series = cells[0].slice(1).map((seriesTitle, index) => {
      const valueColumnIndex = index + 1;
      const fallbackTitle = `Series ${valueColumnIndex}`;
      return {
        title: hasHeader ? seriesTitle.trim() || fallbackTitle : fallbackTitle,
        values: rows.map(
          (row) =>
            tryParseNumber(
              row[valueColumnIndex],
              colDecimalSeparators[valueColumnIndex],
            )!,
        ),
      };
    });

    return {
      ok: true,
      data: {
        title: hasHeader ? cells[0][0].trim() || null : null,
        labels: rows.map((row) => row[0]),
        series,
      },
    };
  }

  if (numCols === 1) {
    if (!isNumericColumn(cells, 0)) {
      return { ok: false, reason: "Value is not numeric" };
    }

    const hasHeader = tryParseNumber(cells[0][0]) === null;
    const title = hasHeader ? cells[0][0] : null;
    const dataRows = hasHeader ? cells.slice(1) : cells;
    const decimalSeparator = inferColumnDecimalSeparator(
      dataRows.map((line) => line[0]),
    );
    const values = dataRows.map((line) =>
      tryParseNumber(line[0], decimalSeparator),
    );

    if (values.length < 2) {
      return { ok: false, reason: "Less than two rows" };
    }

    return {
      ok: true,
      data: {
        title,
        labels: null,
        series: [{ title, values: values as number[] }],
      },
    };
  }

  const hasHeader = tryParseNumber(cells[0][1]) === null;
  const rows = hasHeader ? cells.slice(1) : cells;

  if (rows.length < 2) {
    return { ok: false, reason: "Less than 2 rows" };
  }

  const decimalSeparator = inferColumnDecimalSeparator(
    rows.map((row) => row[1]),
  );

  const invalidNumericColumn = rows.some(
    (row) => tryParseNumber(row[1], decimalSeparator) === null,
  );
  if (invalidNumericColumn) {
    return { ok: false, reason: "Value is not numeric" };
  }

  const title = hasHeader ? cells[0][1] : null;

  return {
    ok: true,
    data: {
      title,
      labels: rows.map((row) => row[0]),
      series: [
        {
          title,
          values: rows.map((row) => tryParseNumber(row[1], decimalSeparator)!),
        },
      ],
    },
  };
};

/**
 * Splits delimited text into rows of trimmed cells, dropping empty rows.
 *
 * A cell that's quoted as a whole (`"8,456"`) can contain delimiters, line
 * breaks, and quotes escaped as `""`. Any other quotes are plain text, so that
 * a wrong delimiter doesn't seem to fit (`"a, b";1,200` split by commas).
 */
const parseDelimitedText = (
  text: string,
  delimiter: "\t" | "," | ";",
): string[][] => {
  const boundary = `[${delimiter}\\n]`;
  const quotedCell = ` *"([^"]*(?:""[^"]*)*)" *(?=${boundary}|$)`;
  const plainCell = `[^${delimiter}\\n]*`;
  const cellRegex = new RegExp(
    `(${boundary})(?:${quotedCell}|(${plainCell}))`,
    "g",
  );

  const rows: string[][] = [];
  // the added line break makes every cell start with a boundary
  for (const match of `\n${text}`.matchAll(cellRegex)) {
    const [, start, quoted, plain] = match;
    if (start === "\n") {
      rows.push([]);
    }
    rows[rows.length - 1].push((quoted?.replace(/""/g, '"') ?? plain).trim());
  }

  return rows.filter((row) => row.some((cell) => cell));
};

export const tryParseSpreadsheet = (text: string): ParseSpreadsheetResult => {
  // Copy/paste from excel, spreadsheets, TSV, CSV, semicolon-separated.
  const normalizedText = text.replace(/\r\n?/g, "\n");
  const parseDelimitedLines = (delimiter: "\t" | "," | ";") =>
    parseDelimitedText(normalizedText, delimiter);

  // Score each delimiter: prefer consistent column counts with the most columns.
  // A delimiter that produces all single-column rows likely isn't the right one.
  const candidates = (["\t", ",", ";"] as const).map((delimiter) => {
    const parsed = parseDelimitedLines(delimiter);
    const numCols = parsed[0]?.length ?? 0;
    const isConsistent =
      parsed.length > 0 && parsed.every((line) => line.length === numCols);
    return { delimiter, parsed, numCols, isConsistent };
  });

  // Prefer: consistent + most columns. Among ties, tab > comma > semicolon
  // (the array order already encodes this priority).
  const best =
    candidates.find((c) => c.isConsistent && c.numCols > 1) ??
    candidates.find((c) => c.isConsistent) ??
    candidates[0];

  const lines = best.parsed;

  if (lines.length === 0) {
    return { ok: false, reason: "No values" };
  }

  const numColsFirstLine = lines[0].length;
  const isSpreadsheet = lines.every((line) => line.length === numColsFirstLine);

  if (!isSpreadsheet) {
    return {
      ok: false,
      reason: "All rows don't have same number of columns",
    };
  }

  return tryParseCells(lines);
};
