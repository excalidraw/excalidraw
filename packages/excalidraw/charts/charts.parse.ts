import { type ParseSpreadsheetResult } from "./charts.types";

export type DecimalSeparator = "." | ",";

const NUMBER_REGEX =
  /^([-+]?)[$\u20AC\u00A3\u00A5\u20A9]?([-+]?)([\d.,]+)[%]?$/;

/**
 * @private exported for testing
 *
 * With the default "." decimal separator, commas are thousands separators
 * ("1,234.5"). With ",", dots are thousands separators and the comma is the
 * decimal mark, as in many European locales ("1.234,5").
 */
export const tryParseNumber = (
  s: string,
  decimalSeparator: DecimalSeparator = ".",
): number | null => {
  const match = NUMBER_REGEX.exec(s);
  if (!match) {
    return null;
  }
  let digits = match[3];
  if (decimalSeparator === ",") {
    if ((digits.match(/,/g) || []).length > 1) {
      return null;
    }
    digits = digits.replace(/\./g, "").replace(",", ".");
  } else {
    digits = digits.replace(/,/g, "");
  }
  return parseFloat(`${match[1] || match[2]}${digits}`);
};

/**
 * Decide whether pasted cells use a comma as the decimal mark.
 *
 * Only true when at least one value can only be read that way ("0,6",
 * "9,25", "1.234,5") and no value is clearly written with a decimal dot
 * ("0.5", "1,234.5"). Ambiguous values such as "1,234" keep the default
 * reading, so existing pastes parse exactly as before.
 */
export const usesDecimalComma = (cells: string[][]): boolean => {
  let sawDecimalComma = false;
  for (const row of cells) {
    for (const cell of row) {
      const match = NUMBER_REGEX.exec(cell);
      if (!match) {
        continue;
      }
      const digits = match[3];
      const lastComma = digits.lastIndexOf(",");
      const lastDot = digits.lastIndexOf(".");
      if (lastComma === -1) {
        // "0.5" (not a thousands group of 3 digits) is a decimal dot
        if (lastDot !== -1 && digits.length - lastDot - 1 !== 3) {
          return false;
        }
        continue;
      }
      if (lastDot > lastComma) {
        // "1,234.5": comma for thousands, dot for decimals
        return false;
      }
      if (lastDot !== -1 || digits.length - lastComma - 1 !== 3) {
        sawDecimalComma = true;
      }
    }
  }
  return sawDecimalComma;
};

const isNumericColumn = (
  lines: string[][],
  columnIndex: number,
  decimalSeparator: DecimalSeparator = ".",
) =>
  lines
    .slice(1)
    .every(
      (line) => tryParseNumber(line[columnIndex], decimalSeparator) !== null,
    );

/**
 * @private exported for testing
 */
export const tryParseCells = (
  cells: string[][],
  decimalSeparator: DecimalSeparator = ".",
): ParseSpreadsheetResult => {
  const parseNumber = (value: string) =>
    tryParseNumber(value, decimalSeparator);
  const numCols = cells[0].length;

  if (numCols > 2) {
    const hasHeader = cells[0].every((cell) => parseNumber(cell) === null);
    const rows = hasHeader ? cells.slice(1) : cells;

    if (rows.length < 1) {
      return { ok: false, reason: "No data rows" };
    }

    const invalidNumericColumn = rows.some((row) =>
      row.slice(1).some((value) => parseNumber(value) === null),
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
        values: row.slice(1).map((v) => parseNumber(v)!),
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
        values: rows.map((row) => parseNumber(row[valueColumnIndex])!),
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
    if (!isNumericColumn(cells, 0, decimalSeparator)) {
      return { ok: false, reason: "Value is not numeric" };
    }

    const hasHeader = parseNumber(cells[0][0]) === null;
    const title = hasHeader ? cells[0][0] : null;
    const values = (hasHeader ? cells.slice(1) : cells).map((line) =>
      parseNumber(line[0]),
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

  const hasHeader = parseNumber(cells[0][1]) === null;
  const rows = hasHeader ? cells.slice(1) : cells;

  if (rows.length < 2) {
    return { ok: false, reason: "Less than 2 rows" };
  }

  const invalidNumericColumn = rows.some((row) => parseNumber(row[1]) === null);
  if (invalidNumericColumn) {
    return { ok: false, reason: "Value is not numeric" };
  }

  const title = hasHeader ? cells[0][1] : null;

  return {
    ok: true,
    data: {
      title,
      labels: rows.map((row) => row[0]),
      series: [{ title, values: rows.map((row) => parseNumber(row[1])!) }],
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

  // Comma-separated data can't contain unquoted decimal commas, so only
  // tab- or semicolon-separated pastes can use a comma as the decimal mark.
  const decimalSeparator: DecimalSeparator =
    best.delimiter !== "," && usesDecimalComma(lines) ? "," : ".";

  return tryParseCells(lines, decimalSeparator);
};
