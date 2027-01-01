/**
 * @fileoverview Tool to aggregate federal spending grouped by a dimension (NAICS, PSC, agency, etc.).
 * @module mcp-server/tools/definitions/spending-by-category.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { getUSASpendingService } from '@/services/usaspending/usaspending-service.js';
import { countLimit, LimitClampSchema, limitClampTrailer } from './count-limit.js';
import { amountNotice } from './filters.js';
import { formatCurrency } from './formatting.js';
import { emptyPageNotice, formatPaginationLine } from './pagination.js';
import {
  PRIME_FILTER_ENRICHMENT,
  PrimeSearchFilters,
  resolvePrimeFilters,
} from './prime-search-filters.js';
import { cumulativeMeasureNotice, loanMeasureNotice } from './spending-measures.js';

/** Upstream's page maximum; one above it answers HTTP 422. */
const LIMIT = countLimit({ tool: 'usaspending_spending_by_category', default: 10, cap: 100 });

const CATEGORIES = [
  'naics',
  'psc',
  'awarding_agency',
  'awarding_subagency',
  'funding_agency',
  'funding_subagency',
  'cfda',
  'recipient_duns',
  'federal_account',
  'defc',
] as const;

const spendingLevel = z.enum(['transactions', 'awards', 'award_financial']);

const CATEGORY_SET: ReadonlySet<string> = new Set(CATEGORIES);

/**
 * Normalizes case and surrounding whitespace for every canonical category (required
 * because the framework skips `string_as_option`/`padded_string` repair on fields routed
 * through `z.preprocess()`), and maps `"recipient"` to `"recipient_duns"`. Unknown and
 * non-string values pass through unchanged so Zod's `Invalid option` / `Missing required
 * field` rejections stay identical.
 */
function preprocessCategory(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'recipient') return 'recipient_duns';
  return CATEGORY_SET.has(normalized) ? normalized : value;
}

export const spendingByCategoryTool = tool('usaspending_spending_by_category', {
  title: 'Spending by Category',
  description:
    'Aggregate federal spending grouped by a specific dimension: NAICS industry code, PSC product/service code, awarding or funding agency or subagency, CFDA assistance program, recipient, federal account, or Disaster Emergency Fund Code (DEF). Returns top items by obligations, with cumulative outlays at award and financial levels. Filter by keyword, award type, agency, recipient, NAICS code, Assistance Listing, PSC, DEF code, extent competed, set-aside, contract pricing, place of performance or recipient location, or date range. The contract filters extent_competed_type_codes, set_aside_type_codes, and contract_pricing_type_codes take the FPDS codes usaspending_get_award returns: 1–8 letters or digits, sent uppercased; an empty list is unset, several values match any of them, and an unknown code matches nothing. Only contracts and IDVs carry these codes, so a call whose award types are all assistance codes is rejected as contract_filters_type_mismatch. With transactions or awards, federal_account and defc rows overlap and never sum to a total. filters.def_codes selects awards but defc lists every code each carries. Use spending_level award_financial on defc for obligations and outlays attributable to each selected code. Chain NAICS, PSC, CFDA, and DEF codes back into these filters, into usaspending_search_awards filters, or into usaspending_autocomplete_filters lookups; a federal_account code (AGENCY-MAIN, e.g. 047-4534) opens in usaspending_get_federal_account. Agency rows carry agency_slug, which opens the agency in usaspending_get_agency — on a subagency row, its parent department. recipient_duns rows carry recipient_id, which opens the recipient profile in usaspending_get_recipient, and uei.',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
  // Sibling breakdown tools (`usaspending_disaster_spending`, `usaspending_get_federal_account_breakdown`) name this axis `dimension`.
  inputAliases: { dimension: 'category' },

  input: z.object({
    spending_level: spendingLevel
      .optional()
      .describe(
        'transactions (default) sums obligations for matching actions. awards returns whole-award obligations and outlays to date. award_financial (defc only) uses File C obligations and outlays by DEF code. For both cumulative levels dates select awards, by default signed by the end with latest action on or after the start.',
      ),
    category: z
      .preprocess(preprocessCategory, z.enum(CATEGORIES))
      .describe(
        'Breakdown dimension: naics (industry), psc (product/service code), awarding_agency, awarding_subagency, funding_agency, funding_subagency, cfda (assistance programs), recipient_duns (recipients), federal_account (appropriations accounts; code is the AGENCY-MAIN account code usaspending_get_federal_account takes), or defc (Disaster Emergency Fund Codes; code is the DEF code the def_codes filters take). For transactions and awards, federal_account and defc rows count the whole amount under each account or code, so they overlap and never sum to a total. On defc, filters.def_codes selects awards and only award_financial restricts the returned codes.',
      ),
    filters: PrimeSearchFilters.describe(
      "Optional filters to scope the aggregation. With neither date bound, results use USAspending's available coverage without a date filter.",
    ),
    limit: LIMIT.schema.describe('Items per page. Default 10, at most 100 per call.'),
    page: z.number().int().min(1).default(1).describe('Page number (1-based)'),
  }),

  output: z.object({
    category: z.string().describe('Breakdown dimension used'),
    results: z
      .array(
        z
          .object({
            id: z
              .string()
              .optional()
              .describe(
                'Item identifier (varies by category); absent on recipient_duns and defc rows',
              ),
            code: z
              .string()
              .optional()
              .describe(
                'Code value: NAICS, PSC, agency code, CFDA number, recipient DUNS, federal account code (AGENCY-MAIN, e.g. 047-4534), or DEF code (e.g. Z)',
              ),
            name: z.string().optional().describe('Item name or description'),
            agency_slug: z
              .string()
              .optional()
              .describe(
                "Agency slug (awarding_agency, awarding_subagency, funding_agency, funding_subagency rows; on a subagency row, its parent department's) — pass to usaspending_get_agency as agency_slug. Absent when upstream has none.",
              ),
            amount: z
              .number()
              .optional()
              .describe(
                'Obligations in USD. Loan transactions contribute original subsidy cost, which can be negative.',
              ),
            total_outlays: z
              .number()
              .optional()
              .describe(
                'Cumulative outlays in USD for the selected awards or File C funding code, when reported',
              ),
            recipient_id: z
              .string()
              .optional()
              .describe(
                'Recipient hash ID (recipient_duns rows) — pass to usaspending_get_recipient for the profile. Absent when upstream has none.',
              ),
            uei: z
              .string()
              .optional()
              .describe(
                'Recipient Unique Entity Identifier (recipient_duns rows). Absent when upstream has none.',
              ),
          })
          .describe('Category item with code, name, and obligation amount'),
      )
      .describe('Top items in this category by obligation amount'),
    page_metadata: z
      .object({
        has_next: z.boolean().describe('Whether there are more pages'),
        page: z.number().describe('Current page'),
        total: z.number().optional().describe('Total items'),
        limit: z.number().describe('Items per page'),
      })
      .describe('Pagination metadata'),
  }),

  // Agent-facing context: pagination totals and a recovery notice for empty pages.
  enrichment: {
    applied_spending_level: spendingLevel.describe('Basis of the category amounts'),
    ...PRIME_FILTER_ENRICHMENT,
    totalCount: z
      .number()
      .optional()
      .describe('Total number of items in this category (when available)'),
    page: z.number().describe('Current page returned'),
    has_next: z.boolean().describe('Whether there are more pages'),

    limitClamp: LimitClampSchema,
    notice: z
      .string()
      .optional()
      .describe(
        'Discloses cumulative amounts, loan measures, a reduced limit, the use of available coverage without a date filter or any filled date bound, and parent recipient attribution scope. On an empty page, reports the empty page without assuming zero matches; on page 1 without a total (or with total 0), names active scope filters and how to broaden them.',
      ),
  },

  enrichmentTrailer: {
    limitClamp: limitClampTrailer,
    notice: { render: (notice) => (notice ? `> ${escapeMarkdownInline(notice)}` : '') },
  },

  errors: [
    {
      reason: 'incompatible_spending_level',
      code: JsonRpcErrorCode.ValidationError,
      when: 'award_financial was requested for a category other than defc.',
      recovery: 'Use category defc, or select spending_level transactions or awards.',
      retryable: false,
    },
    {
      reason: 'invalid_keyword',
      code: JsonRpcErrorCode.ValidationError,
      when: 'An effective keyword has fewer than three characters.',
      retryable: false,
      recovery:
        'Supply keywords of at least three characters; whitespace-only entries are ignored, and whitespace in nonblank keywords is significant.',
    },
    {
      reason: 'invalid_naics_code',
      code: JsonRpcErrorCode.ValidationError,
      when: 'An effective NAICS code is known to be invalid.',
      retryable: false,
      recovery:
        'Use a 2, 4, or 6 digit NAICS code from usaspending_autocomplete_filters type=naics.',
    },
    {
      reason: 'invalid_recipient_id',
      code: JsonRpcErrorCode.ValidationError,
      when: 'An active analytics recipient_id is malformed.',
      retryable: false,
      recovery:
        'Use recipient_id from usaspending_search_recipients: hexadecimal 8-4-4-4-12 hash followed by -P, -C, or -R (case-insensitive).',
    },
    {
      reason: 'invalid_federal_account',
      code: JsonRpcErrorCode.ValidationError,
      when: 'An effective federal_accounts item is not an AGENCY-MAIN code.',
      retryable: false,
      recovery:
        'Use a three-digit agency and four-digit main account code, such as 014-1125, from usaspending_search_federal_accounts.',
    },
    {
      reason: 'invalid_recipient_type',
      code: JsonRpcErrorCode.ValidationError,
      when: 'An effective recipient_types item is not a USAspending business category code.',
      retryable: false,
      recovery:
        'Choose an exact code from the recipient_types field description, such as small_business or nonprofit.',
    },
    {
      reason: 'invalid_location',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A location filter names an unknown US state, a short county or district code without a state, a county or district under an armed-forces code, a county, district, or FIPS-number state under a non-USA country, a county and district together, or parts that name different states.',
      retryable: false,
      recovery:
        'Under USA (the default) or a US territory, send state as a postal code or 2-digit FIPS code. Send a short county or district code with its state, or a combined 5-digit county or 4-digit district code. Choose either county or district. Under another country, send its own 2-letter subdivision code and omit county and district.',
    },
    {
      reason: 'api_rejected',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'USAspending explains why it rejected the request.',
      retryable: false,
      thrownBy: 'service',
      recovery:
        'Correct the value named in the USAspending error before retrying. Check supported codes with usaspending_autocomplete_filters. If access was denied, ask the server operator to check access.',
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
      recovery:
        'Narrow the query — a shorter time_period in filters, or a smaller limit — then retry.',
    },
    {
      reason: 'date_type_requires_range',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A date_type was specified without any effective date bound.',
      retryable: false,
      recovery: 'Supply a start or end date, or omit date_type.',
    },
    {
      reason: 'award_amount_range_inverted',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The effective award_amount_min exceeds award_amount_max.',
      retryable: false,
      recovery: 'Set award_amount_min at or below award_amount_max, or omit one bound.',
    },
    {
      reason: 'date_range_inverted',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Both filters.time_period_start and filters.time_period_end were supplied and the start falls after the end.',
      retryable: false,
      recovery: 'Swap the two dates so the start date is on or before the end date, then retry.',
    },
    {
      reason: 'date_before_earliest',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The resolved start date precedes the 2007-10-01 earliest date this endpoint can search.',
      retryable: false,
      recovery:
        'Re-request with a start date of 2007-10-01 or later. For award data back to 2000-10-01, use the Custom Award Download feature on usaspending.gov or the bulk_download API endpoints.',
    },
    {
      reason: 'assistance_listings_type_mismatch',
      code: JsonRpcErrorCode.ValidationError,
      when: 'filters.assistance_listings was given while every code in filters.award_type_codes is a contract or IDV code.',
      retryable: false,
      recovery:
        'Add an assistance group to filters.award_type_codes — grants 02/03/04/05/F001/F002, direct payments 06/10/F006/F007, loans 07/08/F003/F004, or other assistance 09/11/-1/F005/F008/F009/F010 — or leave award_type_codes out to cover every award type.',
    },
    {
      reason: 'psc_codes_type_mismatch',
      code: JsonRpcErrorCode.ValidationError,
      when: 'filters.psc_codes was given while every code in filters.award_type_codes is an assistance code.',
      retryable: false,
      recovery:
        'Add contracts A/B/C/D or IDVs IDV_A/IDV_B/IDV_B_A/IDV_B_B/IDV_B_C/IDV_C/IDV_D/IDV_E to filters.award_type_codes, or leave award_type_codes out to cover every award type.',
    },
    {
      reason: 'contract_filters_type_mismatch',
      code: JsonRpcErrorCode.ValidationError,
      when: 'filters.extent_competed_type_codes, filters.set_aside_type_codes, or filters.contract_pricing_type_codes was given while every code in filters.award_type_codes is an assistance code.',
      retryable: false,
      recovery:
        'Add contracts A/B/C/D or IDVs IDV_A/IDV_B/IDV_B_A/IDV_B_B/IDV_B_C/IDV_C/IDV_D/IDV_E to filters.award_type_codes, leave award_type_codes out to cover every award type, or drop the contract filters.',
    },
  ],

  async handler(input, ctx) {
    const level = input.spending_level ?? 'transactions';
    if (level === 'award_financial' && input.category !== 'defc') {
      throw ctx.fail(
        'incompatible_spending_level',
        'Only the defc category reports File C spending.',
      );
    }
    const limit = LIMIT.apply(ctx, 'limit', input.limit);
    ctx.log.info('usaspending_spending_by_category', {
      category: input.category,
      limit: limit.applied,
      page: input.page,
    });
    const svc = getUSASpendingService();

    const resolved = await resolvePrimeFilters(svc, ctx, input.filters, 'category');
    if ('reason' in resolved) throw ctx.fail(resolved.reason, resolved.message);
    const { filters } = resolved;
    const data = await svc.spendingByCategory(
      input.category,
      {
        filters,
        limit: limit.applied,
        page: input.page,
        ...(input.spending_level && { spending_level: level }),
      },
      ctx,
    );

    const results = (data.results ?? []).map((r) => ({
      ...(r.id != null ? { id: String(r.id) } : {}),
      ...(r.code ? { code: r.code } : {}),
      ...(r.name || r.description ? { name: r.name ?? r.description ?? undefined } : {}),
      ...(r.agency_slug ? { agency_slug: r.agency_slug } : {}),
      ...(typeof r.amount === 'number' ? { amount: r.amount } : {}),
      ...(level !== 'transactions' && typeof r.total_outlays === 'number'
        ? { total_outlays: r.total_outlays }
        : {}),
      ...(r.recipient_id ? { recipient_id: r.recipient_id } : {}),
      ...(r.uei ? { uei: r.uei } : {}),
    }));

    const pageMeta = data.page_metadata ?? {};
    /**
     * Direct read, verified: `search/spending_by_category/{category}/` reported
     * `hasNext` truthfully on the interior, exactly-full final, and past-the-end pages
     * of small result sets, and kept doing so at offsets 10,000 through 50,000 — it has
     * no cutoff there, and answers HTTP 503 past ~200,000 rather than a misleading flag.
     * The endpoint publishes no `total`, so the read below never fires against the live API.
     */
    const page_metadata = {
      has_next: pageMeta.hasNext ?? false,
      page: pageMeta.page ?? input.page,
      ...(typeof pageMeta.total === 'number' ? { total: pageMeta.total } : {}),
      limit: limit.applied,
    };

    if (typeof page_metadata.total === 'number') ctx.enrich.total(page_metadata.total);
    ctx.enrich({
      applied_spending_level: level,
      page: page_metadata.page,
      has_next: page_metadata.has_next,
      ...resolved.echo,
    });

    // enrich.notice is last-wins, so every notice source joins into one string.
    const notices = [
      cumulativeMeasureNotice(level),
      loanMeasureNotice(filters, level, input.category),
      limit.notice,
      ...resolved.notices,
    ];
    if (results.length === 0) {
      notices.push(amountNotice(input.filters));
      const filterClause = resolved.describe();
      const zeroNotice = `No ${input.category} data matched the filters${filterClause}. Try broadening filters or selecting a different category.`;
      notices.push(
        emptyPageNotice(page_metadata.page, limit.applied, page_metadata.total, zeroNotice),
      );
      if (page_metadata.total === undefined && page_metadata.page === 1) {
        notices.push(
          `Try broadening filters${filterClause} or selecting a different category than ${input.category}.`,
        );
      }
    }
    const notice = notices.filter(Boolean).join(' ');
    if (notice) ctx.enrich.notice(notice);

    return { category: input.category, results, page_metadata };
  },

  format: (result) => {
    const lines: string[] = [
      `## Spending by Category: ${escapeMarkdownInline(result.category)}`,
      formatPaginationLine(result.page_metadata),
    ];
    if (result.results.length > 0) {
      /**
       * Recipient identifiers and agency slugs get their own columns only when a row
       * carries one, so other categories keep their table; a missing one is an empty cell.
       */
      const recipientCols = result.results.some((r) => r.recipient_id || r.uei);
      const outlays = result.results.some((r) => r.total_outlays !== undefined);
      const slugCol = result.results.some((r) => r.agency_slug);
      const header = [
        'Rank',
        'ID',
        'Name',
        'Code',
        ...(recipientCols ? ['UEI', 'Recipient ID'] : []),
        ...(slugCol ? ['Agency Slug'] : []),
        'Obligation',
        ...(outlays ? ['Outlays'] : []),
      ];
      lines.push('', `| ${header.join(' | ')} |`);
      lines.push(`|${header.map((h) => `:${'-'.repeat(h.length + 1)}`).join('|')}|`);
      // Ranks continue across pages: page 2 at limit 3 starts at 4.
      const firstRank = (result.page_metadata.page - 1) * result.page_metadata.limit + 1;
      result.results.forEach((r, i) => {
        const cells = [
          String(firstRank + i),
          escapeMarkdownInline(r.id ?? 'N/A'),
          escapeMarkdownInline(r.name ?? 'N/A'),
          escapeMarkdownInline(r.code ?? 'N/A'),
          ...(recipientCols
            ? [escapeMarkdownInline(r.uei ?? ''), escapeMarkdownInline(r.recipient_id ?? '')]
            : []),
          ...(slugCol ? [escapeMarkdownInline(r.agency_slug ?? '')] : []),
          r.amount !== undefined ? formatCurrency(r.amount) : 'N/A',
          ...(outlays
            ? [r.total_outlays !== undefined ? formatCurrency(r.total_outlays) : 'N/A']
            : []),
        ];
        lines.push(`| ${cells.join(' | ')} |`);
      });
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
