/**
 * @fileoverview Spending Explorer's reporting calendar and cumulative obligation reports.
 * @module services/usaspending/spending-explorer
 */
import { z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';

/** The provider may list the same month both as a monthly and a quarterly submission. */
const Periods = z.object({
  available_periods: z.array(
    z.object({
      submission_fiscal_year: z.number().int().min(2017),
      submission_fiscal_month: z.number().int().min(2).max(12),
    }),
  ),
});

const Spending = z.object({
  end_date: z
    .string()
    .transform((value) => value.split('T', 1)[0])
    .pipe(z.iso.date()),
  total: z.number().nullable(),
  results: z.array(
    z.object({
      id: z.string().nullish(),
      code: z.string().nullish(),
      account_number: z.string().nullish(),
      name: z.string().nullish(),
      amount: z.number().nullable(),
    }),
  ),
});

/** Newest first, independent of upstream ordering. Duplicate periods have identical selection keys. */
export function submissionPeriods(raw: unknown) {
  const parsed = Periods.safeParse(raw);
  const periods = parsed.data?.available_periods
    .map((p) => ({ fiscal_year: p.submission_fiscal_year, period: p.submission_fiscal_month }))
    .sort((a, b) => b.fiscal_year - a.fiscal_year || b.period - a.period);
  const latest = periods?.[0];
  if (!periods || !latest)
    throw serviceUnavailable('USAspending returned an unusable submission calendar.', {
      reason: 'api_unavailable',
      retryable: false,
    });
  return { periods, latest };
}

/** Null totals and unnamed adjustments are valid reports. A missing result set is not. */
export function spendingReport(raw: unknown) {
  const parsed = Spending.safeParse(raw);
  if (!parsed.success)
    throw serviceUnavailable('USAspending returned an unreadable Spending Explorer report.', {
      reason: 'api_unavailable',
      retryable: false,
    });
  return parsed.data;
}
