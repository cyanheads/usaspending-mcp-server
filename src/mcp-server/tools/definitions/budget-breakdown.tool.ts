/**
 * @fileoverview Cumulative federal obligations across awards and other spending.
 * @module mcp-server/tools/definitions/budget-breakdown.tool
 */
import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { getUSASpendingService } from '@/services/usaspending/usaspending-service.js';
import { countInput } from './count-limit.js';
import { formatCurrency } from './formatting.js';

const Breakdown = z.enum([
  'budget_function',
  'budget_subfunction',
  'agency',
  'federal_account',
  'object_class',
]);
const Filters = z.strictObject({
  budget_function: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Budget function code including leading zeros (050 for National Defense).'),
  budget_subfunction: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Budget subfunction code from a budget_subfunction row, such as 051.'),
  agency_id: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Agency ID from usaspending_get_agency or an agency row (561 for VA).'),
  object_class: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Major object class code from an object_class row, such as 10.'),
});
const amountText = (value: number | null) => (value === null ? 'unknown' : formatCurrency(value));

/** The Treasury adjustment is a reported row and can have either sign. */
export const budgetBreakdownTool = tool('usaspending_budget_breakdown', {
  title: 'Federal Budget Breakdown',
  description:
    'Rank cumulative fiscal-year obligations in USD through a published reporting period, including non-award spending such as payroll. Start with budget_function for Medicare or defense, then reuse codes as filters to drill down. Unreported Data is the difference between Treasury totals and reported obligations and can be negative. For award transactions use usaspending_search_transactions. For program activities in one account use usaspending_get_federal_account_breakdown.',
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },
  input: z.object({
    breakdown: Breakdown.describe(
      'Group obligations by this dimension, in descending amount order.',
    ),
    fiscal_year: z
      .number()
      .int()
      .min(2017)
      .optional()
      .describe(
        'Fiscal year from 2017. Omitted year or period selects the latest published combination matching the other input.',
      ),
    period: z
      .number()
      .int()
      .min(2)
      .max(12)
      .optional()
      .describe(
        'Cumulative fiscal month through which to report (2–12, September is 12). Earlier years have only quarterly reports.',
      ),
    filters: Filters.optional().describe(
      'Intersect these reporting categories. Omit to include all reported spending.',
    ),
    limit: countInput()
      .default(10)
      .describe('Number of ranked rows to show. Raise to totalCount for every row.'),
  }),
  output: z.object({
    breakdown: Breakdown.describe('Grouping used for this report.'),
    fiscal_year: z.number().int().describe('Published reporting fiscal year.'),
    period: z.number().int().describe('Last fiscal month included in this year-to-date report.'),
    end_date: z.string().describe('Reporting cutoff returned by USAspending (YYYY-MM-DD).'),
    filters: Filters.optional().describe('Reporting categories applied together.'),
    total: z
      .number()
      .nullable()
      .describe('Provider total obligations in USD before limiting rows. Null when unavailable.'),
    results: z
      .array(
        z
          .object({
            id: z
              .string()
              .optional()
              .describe('Group identifier. For an agency, use this numeric ID as agency_id.'),
            code: z
              .string()
              .optional()
              .describe(
                'Group code. Use function, subfunction and object class codes as filters on subsequent calls.',
              ),
            name: z.string().optional().describe('Name of the group or Treasury adjustment.'),
            account_number: z
              .string()
              .optional()
              .describe('Agency and main account code for usaspending_get_federal_account.'),
            amount: z
              .number()
              .nullable()
              .describe('Cumulative obligations in USD for this group, null when unknown.'),
          })
          .describe('One group, with identifiers where reported.'),
      )
      .describe('Ranked groups including any reported adjustment.'),
  }),
  enrichment: {
    totalCount: z.number().int().describe('Number of groups before applying limit.'),
    truncated: z.boolean().optional().describe('True when limit omitted rows.'),
    notice: z.string().optional().describe('Guidance for empty or limited results.'),
  },
  enrichmentTrailer: {
    notice: { render: (notice) => (notice ? `> ${escapeMarkdownInline(notice)}` : '') },
  },
  errors: [
    {
      reason: 'unpublished_period',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The year and period do not select a published report.',
      retryable: false,
      recovery: 'Omit fiscal_year and period for the latest published report.',
    },
    {
      reason: 'api_rejected',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'USAspending explains why it rejected the request.',
      retryable: false,
      thrownBy: 'service',
      recovery:
        'Correct the named value. For agency_id use the numeric ID from usaspending_get_agency.',
    },
    {
      reason: 'api_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The submission calendar or spending report is unavailable or unreadable.',
      retryable: true,
      thrownBy: 'service',
      recovery: 'Retry later when USAspending can supply both the calendar and report.',
    },
    {
      reason: 'api_timeout',
      code: JsonRpcErrorCode.Timeout,
      when: 'The reporting request exceeded its deadline.',
      retryable: true,
      thrownBy: 'service',
      recovery: 'Retry later or narrow the report with a budget function or agency_id.',
    },
  ],
  async handler(input, ctx) {
    const svc = getUSASpendingService();
    const deadline = svc.requestDeadline();
    const { periods, latest } = await svc.getSubmissionPeriods(ctx, deadline);
    const selection = periods.find(
      (p) =>
        (input.fiscal_year === undefined || input.fiscal_year === p.fiscal_year) &&
        (input.period === undefined || input.period === p.period),
    );
    if (!selection) {
      throw ctx.fail(
        'unpublished_period',
        'No published USAspending period matches that selection.',
        {
          recovery: {
            hint: `Use fiscal_year ${latest.fiscal_year}, period ${latest.period} for the latest published report, or omit both.`,
          },
        },
      );
    }
    const { agency_id, ...codes } = input.filters ?? {};
    const report = await svc.getBudgetBreakdown(
      input.breakdown,
      {
        fy: selection.fiscal_year,
        period: selection.period,
        ...codes,
        ...(agency_id !== undefined ? { agency: agency_id } : {}),
      },
      ctx,
      deadline,
    );
    const count = report.results.length;
    ctx.enrich.total(count);
    if (count > input.limit) {
      ctx.enrich.truncated({
        shown: input.limit,
        cap: input.limit,
        guidance: `Showing the first ${input.limit} of ${count} groups. Raise limit to ${count} to see every group.`,
      });
    } else if (count === 0) {
      ctx.enrich.notice(
        'No rows matched this selection. Check the codes against an unfiltered breakdown or try another reporting period.',
      );
    }
    const results = report.results
      .sort((a, b) =>
        a.amount === null
          ? Number(b.amount !== null)
          : b.amount === null
            ? -1
            : b.amount - a.amount,
      )
      .slice(0, input.limit)
      .map(({ id, code, account_number, name, amount }) => ({
        ...(id ? { id } : {}),
        ...(code ? { code } : {}),
        ...(account_number ? { account_number } : {}),
        ...(name ? { name } : {}),
        amount,
      }));
    return {
      breakdown: input.breakdown,
      ...selection,
      end_date: report.end_date,
      total: report.total,
      results,
      ...(input.filters ? { filters: input.filters } : {}),
    };
  },
  format: ({ breakdown, fiscal_year, period, end_date, total, results, filters }) => {
    const lines = [
      `## ${escapeMarkdownInline(breakdown)} obligations — FY${fiscal_year} period ${period} (through ${end_date})`,
      `**Total:** ${amountText(total)}`,
    ];
    if (filters)
      for (const [key, value] of Object.entries(filters))
        lines.push(`**${escapeMarkdownInline(key)}:** ${escapeMarkdownInline(String(value))}`);
    for (const row of results) {
      const fields = [
        row.name && escapeMarkdownInline(row.name),
        row.id && `ID ${escapeMarkdownInline(row.id)}`,
        row.code && `Code ${escapeMarkdownInline(row.code)}`,
        row.account_number && `Account ${escapeMarkdownInline(row.account_number)}`,
        amountText(row.amount),
      ];
      lines.push(`- ${fields.filter(Boolean).join(' · ')}`);
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
