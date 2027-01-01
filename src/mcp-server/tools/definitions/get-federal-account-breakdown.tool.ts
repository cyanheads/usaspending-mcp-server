/**
 * @fileoverview Tool to fetch a federal account's obligations broken down by
 * program activity or object class.
 * @module mcp-server/tools/definitions/get-federal-account-breakdown.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { getUSASpendingService } from '@/services/usaspending/usaspending-service.js';
import { countLimit, LimitClampSchema, limitClampTrailer } from './count-limit.js';
import { accountFiscalYearRange, accountFiscalYearSchema } from './fiscal-year.js';
import { formatCurrency } from './formatting.js';
import { emptyPageNotice, formatPaginationLine } from './pagination.js';

/** The page maximum of both breakdown routes. */
const LIMIT = countLimit({
  tool: 'usaspending_get_federal_account_breakdown',
  default: 10,
  cap: 100,
});

export const getFederalAccountBreakdownTool = tool('usaspending_get_federal_account_breakdown', {
  title: 'Get Federal Account Breakdown',
  description:
    "Fetch a federal account's obligations broken down by program activity (what the money funds) or object class (what it buys — personnel, supplies, contracts). Use the dimension parameter to select the axis. fiscal_year scopes financial reporting periods to the full October–September year, not award action dates; omit it for all available periods. Account codes are AGENCY-MAIN format and come from usaspending_search_federal_accounts (its account_number output field), usaspending_get_award_federal_accounts (its federal_account field), or usaspending_get_federal_account. Paginated with an honest total count. For the account's own metadata and top-level totals, use usaspending_get_federal_account.",
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },

  input: z.object({
    fiscal_year: accountFiscalYearSchema,
    account_code: z
      .string()
      .min(1)
      .describe(
        'Federal account code in AGENCY-MAIN format (e.g., 097-0100). Returned as account_number by usaspending_search_federal_accounts and as federal_account by usaspending_get_award_federal_accounts.',
      ),
    dimension: z
      .enum(['program_activity', 'object_class'])
      .describe(
        'Breakdown axis: program_activity (obligations by the program the funds support) or object_class (obligations by the category of goods/services purchased)',
      ),
    limit: LIMIT.schema.describe('Breakdown rows per page. Default 10, at most 100 per call.'),
    page: z.number().int().min(1).default(1).describe('Page number (1-based)'),
  }),

  output: z.object({
    fiscal_year: z
      .number()
      .int()
      .optional()
      .describe('Fiscal year selected by the caller; omitted for all available periods'),
    period: z.string().describe('FY<year> for a selected year, otherwise all available periods'),
    time_period: z
      .object({
        start_date: z
          .string()
          .describe('Inclusive financial reporting period start date (YYYY-MM-DD)'),
        end_date: z.string().describe('Inclusive financial reporting period end date (YYYY-MM-DD)'),
      })
      .optional()
      .describe(
        'Full fiscal-year range applied to financial reporting periods, not award action dates; omitted for all available periods',
      ),
    account_code: z.string().describe('Federal account code queried'),
    dimension: z.string().describe('Breakdown dimension returned'),
    results: z
      .array(
        z
          .object({
            code: z
              .string()
              .optional()
              .describe('Program activity code or object class code (e.g., "0001", "25.2")'),
            name: z.string().optional().describe('Program activity name or object class name'),
            obligations: z.number().optional().describe('Obligated amount in USD'),
            type: z
              .string()
              .optional()
              .describe(
                'Program activity code system, returned only for the program_activity dimension: "PAC/PAN" (legacy program activity code/name) or "PARK" (Program Activity Reporting Key). Both can appear for the same account. Absent for object_class rows.',
              ),
          })
          .describe('Breakdown row with code, name, and obligated amount'),
      )
      .describe('Breakdown rows for the requested dimension'),
    page_metadata: z
      .object({
        total: z.number().optional().describe('Total rows across all pages'),
        page: z.number().describe('Current page number'),
        has_next: z.boolean().describe('Whether there are more pages of results'),
        has_previous: z.boolean().describe('Whether there are previous pages'),
        limit: z.number().describe('Results per page'),
      })
      .describe('Pagination metadata'),
  }),

  // Agent-facing context: the true total across pages, pagination state, and an
  // empty-result notice. Both breakdown endpoints answer a nonexistent account
  // code with HTTP 200 and total: 0 — indistinguishable from a real account with
  // no obligations on this axis — so the empty case is a notice, not a declared
  // failure. (usaspending_get_federal_account's GET route does 400 on a miss and
  // can therefore keep a not-found contract; these POST routes cannot.)
  enrichment: {
    applied_dimension: z.string().describe('Breakdown dimension applied'),
    totalCount: z
      .number()
      .optional()
      .describe('Total number of breakdown rows across all pages (when available)'),
    current_page: z.number().describe('Current page returned'),
    has_next_page: z.boolean().describe('Whether there are more pages of breakdown rows'),
    limitClamp: LimitClampSchema,
    notice: z
      .string()
      .optional()
      .describe(
        'A reduced limit, and recovery for an empty page, distinguished from a known zero total; absent when neither applies.',
      ),
  },

  enrichmentTrailer: {
    limitClamp: limitClampTrailer,
    notice: { render: (notice) => (notice ? `> ${escapeMarkdownInline(notice)}` : '') },
  },

  errors: [
    {
      reason: 'api_rejected',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'USAspending explains why it rejected the request.',
      retryable: false,
      thrownBy: 'service',
      recovery:
        'Correct the value named in the USAspending error before retrying. If access was denied, ask the server operator to check access.',
    },
    {
      reason: 'api_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'USAspending.gov is unreachable or returned a server error or unreadable response.',
      retryable: true,
      thrownBy: 'service',
      recovery: 'The API may be temporarily down. Retry the request after a few seconds.',
    },
    {
      reason: 'api_timeout',
      code: JsonRpcErrorCode.Timeout,
      when: 'USAspending.gov did not respond before the request deadline elapsed.',
      retryable: true,
      thrownBy: 'service',
      recovery: 'Retry with a smaller limit so the upstream assembles a lighter page.',
    },
  ],

  async handler(input, ctx) {
    ctx.log.info('usaspending_get_federal_account_breakdown', {
      account_code: input.account_code,
      dimension: input.dimension,
      page: input.page,
    });
    const limit = LIMIT.apply(ctx, 'limit', input.limit);
    const svc = getUSASpendingService();

    const fiscalYear = typeof input.fiscal_year === 'number' ? input.fiscal_year : undefined;
    const timePeriod = fiscalYear !== undefined ? accountFiscalYearRange(fiscalYear) : undefined;
    const body = {
      limit: limit.applied,
      page: input.page,
      ...(timePeriod ? { filters: { time_period: [timePeriod] } } : {}),
    };
    const data =
      input.dimension === 'program_activity'
        ? await svc.getFederalAccountProgramActivities(input.account_code, body, ctx)
        : await svc.getFederalAccountObjectClasses(input.account_code, body, ctx);

    const results = (data.results ?? []).map((r) => ({
      ...(r.code ? { code: r.code } : {}),
      ...(r.name ? { name: r.name } : {}),
      ...(typeof r.obligations === 'number' ? { obligations: r.obligations } : {}),
      ...(r.type ? { type: r.type } : {}),
    }));

    const pageMeta = data.page_metadata ?? {};
    const total = typeof pageMeta.total === 'number' ? pageMeta.total : undefined;
    const currentPage = typeof pageMeta.page === 'number' ? pageMeta.page : input.page;
    /**
     * Direct read, verified: both breakdown routes (`program_activities/total` and
     * `object_classes/total`) were paged to the end of 5- and 11-row result sets,
     * reporting `hasNext` truthfully on the interior, exactly-full final, and
     * past-the-end pages.
     */
    const hasNext = pageMeta.hasNext ?? false;
    const hasPrevious = pageMeta.hasPrevious ?? false;

    if (total !== undefined) ctx.enrich.total(total);
    ctx.enrich({
      applied_dimension: input.dimension,
      current_page: currentPage,
      has_next_page: hasNext,
    });

    const notices = limit.notice ? [limit.notice] : [];
    if (results.length === 0) {
      notices.push(
        emptyPageNotice(
          currentPage,
          limit.applied,
          total,
          `No ${input.dimension} obligations found for federal account "${input.account_code}". Verify the code with usaspending_search_federal_accounts and pass its account_number value — a nonexistent account code returns this same empty result. Try dimension="${input.dimension === 'program_activity' ? 'object_class' : 'program_activity'}" for the other breakdown axis.`,
        ),
      );
    }
    if (notices.length) ctx.enrich.notice(notices.join(' '));

    return {
      ...(fiscalYear !== undefined ? { fiscal_year: fiscalYear } : {}),
      period: fiscalYear !== undefined ? `FY${fiscalYear}` : 'all available periods',
      ...(timePeriod ? { time_period: timePeriod } : {}),
      account_code: input.account_code,
      dimension: input.dimension,
      results,
      page_metadata: {
        ...(total !== undefined ? { total } : {}),
        page: currentPage,
        has_next: hasNext,
        has_previous: hasPrevious,
        limit: limit.applied,
      },
    };
  },

  format: (result) => {
    const lines: string[] = [
      `## Federal Account ${escapeMarkdownInline(result.account_code)} — ${escapeMarkdownInline(result.dimension)} breakdown`,
    ];
    lines.push(`**Period:** ${result.period}`);
    if (result.fiscal_year !== undefined) lines.push(`**Fiscal Year:** ${result.fiscal_year}`);
    if (result.time_period)
      lines.push(
        `**Reporting Dates:** ${result.time_period.start_date} through ${result.time_period.end_date}`,
      );
    const paginationLine = formatPaginationLine({
      page: result.page_metadata.page,
      limit: result.page_metadata.limit,
      has_next: result.page_metadata.has_next,
      total: result.page_metadata.total,
    });
    lines.push(
      `**Results:** ${result.results.length} | ${paginationLine} | **Has previous:** ${result.page_metadata.has_previous ? 'Yes' : 'No'}`,
    );

    if (result.results.length > 0) {
      // `type` is a program-activity concept — object-class rows never carry one, so the
      // column appears only when a row has a value for it. An always-empty column reads
      // as missing data rather than an inapplicable concept.
      const hasType = result.results.some((r) => r.type);
      lines.push('');
      lines.push(
        hasType ? '| Code | Name | Obligations | Type |' : '| Code | Name | Obligations |',
      );
      lines.push(
        hasType ? '|:-----|:-----|:------------|:-----|' : '|:-----|:-----|:------------|',
      );
      for (const r of result.results) {
        const obligations =
          typeof r.obligations === 'number' ? formatCurrency(r.obligations) : 'N/A';
        const row = `| ${escapeMarkdownInline(r.code ?? 'N/A')} | ${escapeMarkdownInline(r.name ?? 'N/A')} | ${obligations} |`;
        lines.push(hasType ? `${row} ${escapeMarkdownInline(r.type ?? 'N/A')} |` : row);
      }
    }

    return [{ type: 'text', text: lines.join('\n') }];
  },
});
