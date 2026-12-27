import type { ValueFormat } from "./charts.types";

const CURRENCY_SYMBOLS = ["$", "€", "£", "¥", "₩"];

const getCellFormat = (cell: string): ValueFormat => {
  const trimmed = cell.trim().replace(/^[-+]/, "");
  const prefix = CURRENCY_SYMBOLS.find((symbol) => trimmed.startsWith(symbol));
  return {
    prefix: prefix ?? "",
    suffix: trimmed.endsWith("%") ? "%" : "",
  };
};

/**
 * The format shared by every value cell of a table, e.g. `$` for prices or
 * `%` for percentages. A symbol only counts if all the values have it, so a
 * table that mixes `$` and plain numbers gets no prefix.
 */
export const detectValueFormat = (
  valueCells: readonly string[],
): ValueFormat | null => {
  if (!valueCells.length) {
    return null;
  }
  const [first, ...rest] = valueCells.map(getCellFormat);
  const prefix = rest.every((format) => format.prefix === first.prefix)
    ? first.prefix
    : "";
  const suffix = rest.every((format) => format.suffix === first.suffix)
    ? first.suffix
    : "";
  return prefix || suffix ? { prefix, suffix } : null;
};

const COMPACT_UNITS = [
  { value: 1e12, unit: "T" },
  { value: 1e9, unit: "B" },
  { value: 1e6, unit: "M" },
  { value: 1e3, unit: "K" },
];

/** values from this size up are shortened, e.g. 12,500 → 12.5K */
export const COMPACT_THRESHOLD = 10_000;

const trimDecimals = (value: number, decimals: number) =>
  String(Number(value.toFixed(decimals)));

/**
 * A value as shown on a chart axis: in the table's format (`$120`, `45%`),
 * with large numbers shortened (`1.25M`).
 */
export const formatAxisValue = (
  value: number,
  format?: ValueFormat | null,
): string => {
  const absolute = Math.abs(value);
  let body: string;
  if (absolute >= COMPACT_THRESHOLD) {
    const { value: unitValue, unit } = COMPACT_UNITS.find(
      (candidate) => absolute >= candidate.value,
    )!;
    body = `${trimDecimals(absolute / unitValue, 2)}${unit}`;
  } else {
    body = Number(trimDecimals(absolute, 2)).toLocaleString();
  }
  const sign = value < 0 ? "-" : "";
  return `${sign}${format?.prefix ?? ""}${body}${format?.suffix ?? ""}`;
};
