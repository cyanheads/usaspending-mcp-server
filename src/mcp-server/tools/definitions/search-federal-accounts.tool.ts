/**
 * @fileoverview Tool to list and keyword-search federal accounts by agency or title keyword.
 * @module mcp-server/tools/definitions/search-federal-accounts.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { getUSASpendingService } from '@/services/usaspending/usaspending-service.js';
import { normalizeAgencyCode } from './agency-filters.js';
import { countLimit, LimitClampSchema, limitClampTrailer } from './count-limit.js';
import { accountFiscalYearSchema, normalizeAccountFiscalYear } from './fiscal-year.js';
import { formatCurrency } from './formatting.js';
import { emptyPageNotice, formatPaginationLine } from './pagination.js';
import { lookupSpelling, spellingDeadline, textVariants } from './text-variants.js';

/** The `federal_accounts/` page maximum. */
const LIMIT = countLimit({ tool: 'usaspending_search_federal_accounts', default: 10, cap: 100 });

export const searchFederalAccountsTool = tool('usaspending_search_federal_accounts', {
  title: 'Search Federal Accounts',
  description:
    'List and keyword-search federal accounts by directory toptier code or title keyword. Returns account numbers, names, managing agencies, and budgetary resources. fiscal_year selects the resource amounts, not account membership; omit it for the latest available submission year. Search and detail totals use different calculations and can differ for the same year. Use account_number from results as input to usaspending_get_federal_account for full budget detail. Use usaspending_list_agencies to look up the input agency_identifier (directory toptier_code, e.g. "097" for DoD or "1601" for Labor); account rows return their account-prefix agency_identifier, e.g. "016" for Labor.',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },

  input: z.object({
    fiscal_year: accountFiscalYearSchema,
    keyword: z
      .string()
      .optional()
      .describe(
        'Filter accounts by name or title keyword (e.g., "defense", "transportation"). A confirmed zero triggers alternate spellings for punctuation, accents and repeated spaces.',
      ),
    agency_identifier: z
      .string()
      .optional()
      .describe(
        'Directory toptier_code from usaspending_list_agencies (e.g., "097" for Defense, "1601" for Labor). One/two-digit numeric values are zero-padded to three digits ("80" becomes "080"); three/four-digit codes are preserved, and blank values are treated as unset. This differs from the account-prefix agency_identifier returned in account rows (e.g., "016" for Labor).',
      ),
    sort_field: z
      .enum(['account_name', 'account_number', 'budgetary_resources', 'managing_agency'])
      .default('budgetary_resources')
      .describe('Field to sort results by'),
    sort_direction: z.enum(['asc', 'desc']).default('desc').describe('Sort direction'),
    limit: LIMIT.schema.describe('Accounts per page. Default 10, at most 100 per call.'),
    page: z.number().int().min(1).default(1).describe('Page number (1-based)'),
  }),

  output: z.object({
    fiscal_year: z
      .number()
      .int()
      .optional()
      .describe(
        'Effective fiscal year of the budgetary resources, as reported by USAspending; account membership spans all submitted years',
      ),
    results: z
      .array(
        z
          .object({
            account_number: z
              .string()
              .optional()
              .describe(
                'Federal account code (e.g., "097-8097") — pass to usaspending_get_federal_account for full detail',
              ),
            account_name: z.string().optional().describe('Full federal account title'),
            agency_identifier: z
              .string()
              .optional()
              .describe(
                'Account-prefix agency identifier (e.g., 016 for Labor); distinct from the directory toptier_code used by the input filter',
              ),
            managing_agency: z.string().optional().describe('Name of the managing agency'),
            managing_agency_acronym: z
              .string()
              .optional()
              .describe('Acronym of the managing agency (e.g., "DOD")'),
            budgetary_resources: z
              .number()
              .optional()
              .describe('Total budgetary resources for this account in USD'),
          })
          .describe('Federal account record with code, name, agency, and budget'),
      )
      .describe('Matching federal accounts'),
    page_metadata: z
      .object({
        count: z.number().optional().describe('Total matching accounts across all pages'),
        page: z.number().describe('Current page number'),
        has_next: z.boolean().describe('Whether there are more pages of results'),
        limit: z.number().describe('Results per page'),
      })
      .describe('Pagination metadata'),
  }),

  // Agent-facing context: total match count, current page, and an optional
  // recovery notice for empty results.
  enrichment: {
    totalCount: z
      .number()
      .optional()
      .describe('Total number of matching accounts across all pages (when available)'),
    page: z.number().describe('Current page number returned'),
    has_next: z.boolean().describe('Whether there are more pages of results'),
    limitClamp: LimitClampSchema,
    notice: z
      .string()
      .optional()
      .describe(
        'A reduced limit, alternate spellings searched and empty-page guidance — directs callers to an earlier page when past a positive total, or echoes applied filters and suggests broadening when zero accounts match. Absent when none applies.',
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
      recovery: 'Retry with an agency_identifier set and a smaller limit to lighten the query.',
    },
  ],

  async handler(input, ctx) {
    const keyword = input.keyword?.trim() || undefined;
    const agencyIdentifier = normalizeAgencyCode(input.agency_identifier);
    ctx.log.info('usaspending_search_federal_accounts', {
      keyword,
      agency_identifier: agencyIdentifier,
      page: input.page,
    });
    const limit = LIMIT.apply(ctx, 'limit', input.limit);
    const svc = getUSASpendingService();

    const body: Record<string, unknown> = {
      sort: { field: input.sort_field, direction: input.sort_direction },
      page: input.page,
      limit: limit.applied,
    };
    if (agencyIdentifier || typeof input.fiscal_year === 'number') {
      body.filters = {
        ...(agencyIdentifier ? { agency_identifier: agencyIdentifier } : {}),
        ...(typeof input.fiscal_year === 'number' ? { fy: String(input.fiscal_year) } : {}),
      };
    }

    const terms = textVariants(keyword ?? '');
    const deadline = spellingDeadline(svc, terms);
    const notices = limit.notice ? [limit.notice] : [];
    const data = await lookupSpelling(
      terms,
      (term) =>
        svc.searchFederalAccounts(term ? { ...body, keyword: term } : body, ctx, ...deadline),
      (page) => page.count === 0 && page.results?.length === 0,
      notices,
      ctx,
    );
    const fiscalYear = normalizeAccountFiscalYear(data.fy);

    const results = ((data.results as unknown[]) ?? []).map((r) => {
      const raw = r as Record<string, unknown>;
      return {
        ...(raw.account_number ? { account_number: String(raw.account_number) } : {}),
        ...(raw.account_name ? { account_name: String(raw.account_name) } : {}),
        ...(raw.agency_identifier ? { agency_identifier: String(raw.agency_identifier) } : {}),
        ...(raw.managing_agency ? { managing_agency: String(raw.managing_agency) } : {}),
        ...(raw.managing_agency_acronym
          ? { managing_agency_acronym: String(raw.managing_agency_acronym) }
          : {}),
        ...(typeof raw.budgetary_resources === 'number'
          ? { budgetary_resources: raw.budgetary_resources }
          : {}),
      };
    });

    const total = typeof data.count === 'number' ? data.count : undefined;
    const currentPage = typeof data.page === 'number' ? data.page : input.page;
    /**
     * Direct read, verified: `federal_accounts/` was walked to the real end of its
     * unfiltered 2,261-account set, reporting `hasNext` truthfully on the interior,
     * final full, and past-the-end pages. Its total arrives top-level as `count`.
     */
    const hasNext = data.hasNext ?? false;

    if (total !== undefined) ctx.enrich.total(total);
    ctx.enrich({
      page: currentPage,
      has_next: hasNext,
    });

    if (results.length === 0) {
      const filterParts: string[] = [];
      if (keyword) filterParts.push(`keyword="${keyword}"`);
      if (agencyIdentifier) filterParts.push(`agency_identifier="${agencyIdentifier}"`);
      notices.push(
        emptyPageNotice(
          currentPage,
          limit.applied,
          total,
          filterParts.length > 0
            ? `No federal accounts matched: ${filterParts.join(', ')}. Try removing filters or using a broader keyword.`
            : 'No federal accounts matched. Try a different keyword or agency identifier.',
        ),
      );
    }
    if (notices.length) ctx.enrich.notice(notices.join(' '));

    return {
      ...(fiscalYear !== undefined ? { fiscal_year: fiscalYear } : {}),
      results,
      page_metadata: {
        ...(total !== undefined ? { count: total } : {}),
        page: currentPage,
        has_next: hasNext,
        limit: limit.applied,
      },
    };
  },

  format: (result) => {
    const lines: string[] = ['## Federal Account Search Results'];
    if (result.fiscal_year !== undefined) lines.push(`**Fiscal Year:** ${result.fiscal_year}`);
    const paginationLine = formatPaginationLine({
      page: result.page_metadata.page,
      limit: result.page_metadata.limit,
      has_next: result.page_metadata.has_next,
      total: result.page_metadata.count,
    });
    lines.push(`\n**Results:** ${result.results.length} | ${paginationLine}`);
    for (const a of result.results) {
      lines.push('');
      lines.push(`### ${escapeMarkdownInline(a.account_name ?? a.account_number ?? 'Unknown')}`);
      if (a.account_number)
        lines.push(`**Account Number:** ${escapeMarkdownInline(a.account_number)}`);
      if (a.agency_identifier)
        lines.push(`**Agency ID:** ${escapeMarkdownInline(a.agency_identifier)}`);
      if (a.managing_agency)
        lines.push(
          `**Managing Agency:** ${escapeMarkdownInline(a.managing_agency)}${a.managing_agency_acronym ? ` (${escapeMarkdownInline(a.managing_agency_acronym)})` : ''}`,
        );
      if (typeof a.budgetary_resources === 'number')
        lines.push(`**Budgetary Resources:** ${formatCurrency(a.budgetary_resources)}`);
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
