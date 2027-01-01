/**
 * @fileoverview Interpret analytics amounts using the effective award scope and spending level.
 * @module mcp-server/tools/definitions/spending-measures
 */

import { AWARD_TYPE_CODES, CONTRACT_FILTER_FIELDS } from './filters.js';

/** Defaults describe the actual upstream level, including legacy subaward requests. */
type SpendingLevel = 'transactions' | 'awards' | 'award_financial' | 'subawards';

/** Cumulative totals refer to the selected awards even when dates bound the search. */
export function cumulativeMeasureNotice(level: SpendingLevel): string | undefined {
  if (level === 'awards') {
    return 'Obligations and outlays are whole-award totals to date. Dates and DEF codes select awards without limiting the amounts to that period or funding source.';
  }
  if (level === 'award_financial') {
    return 'File C obligations and outlays are attributed to each DEF code. Dates select awards without limiting these amounts to that period.';
  }
  return undefined;
}

const procurementOnly = ['naics_codes', 'psc_codes', ...Object.keys(CONTRACT_FILTER_FIELDS)];

/** Use the normalized outbound filters. A matching scope need not contain an actual loan. */
export function loanMeasureNotice(
  filters: Record<string, unknown> & { award_type_codes?: readonly string[] },
  level: SpendingLevel,
  category?: string,
): string | undefined {
  if (
    level === 'subawards' ||
    category === 'naics' ||
    category === 'psc' ||
    procurementOnly.some((field) => Object.hasOwn(filters, field)) ||
    (filters.award_type_codes &&
      !filters.award_type_codes.some((code) => AWARD_TYPE_CODES.loans.includes(code)))
  )
    return;

  const measure =
    level === 'award_financial'
      ? 'reported financial obligations by DEF code'
      : level === 'awards'
        ? 'total subsidy cost to date (the estimated cost to the government, which can be negative)'
        : 'original subsidy cost (the estimated cost to the government, which can be negative)';
  return `If loans are present, their amounts reflect ${measure}. For face value, see loan_value on individual usaspending_search_awards loan rows or total_face_value_loan_amount for the selected recipient and period on usaspending_get_recipient.`;
}
