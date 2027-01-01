/**
 * @fileoverview Alternate printed forms of PIIDs and Defense assistance identifiers.
 * @module mcp-server/tools/definitions/award-identifiers
 */

/** FAR 4.1603 and 32 CFR 21.560 share a six-character office code and a two-digit year. */
const COMPACT = /^[a-zA-Z0-9]{6}[0-9]{2}(?:[a-zA-Z][a-zA-Z0-9]{4,8}|[123][a-zA-Z0-9]{4})$/;
const PRINTED = /^[a-zA-Z0-9]{6}-[0-9]{2}-(?:[a-zA-Z]-[a-zA-Z0-9]{4,8}|[123]-[a-zA-Z0-9]{4})$/;

/** Expand a whole dashed identifier only. Free text and significant whitespace stay literal. */
export function keywordIdVariants(value: string): string[] {
  if (!PRINTED.test(value)) return [value];
  const upper = value.toUpperCase();
  const compact = upper.replaceAll('-', '');
  return upper === value ? [value, compact] : [value, upper, compact];
}

/** Exact lookups also try uppercase for compact identifiers. Keep every original spelling. */
export function awardIdVariants(value: string): string[] {
  if (!COMPACT.test(value)) return keywordIdVariants(value);
  const upper = value.toUpperCase();
  return upper === value ? [value] : [value, upper];
}
