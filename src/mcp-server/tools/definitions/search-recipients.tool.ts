/**
 * @fileoverview Tool to search for federal award recipients by name or UEI.
 * @module mcp-server/tools/definitions/search-recipients.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { getUSASpendingService } from '@/services/usaspending/usaspending-service.js';
import { countLimit, LimitClampSchema, limitClampTrailer } from './count-limit.js';
import { formatCurrency } from './formatting.js';
import { emptyPageNotice, formatPaginationLine } from './pagination.js';
import { lookupSpelling, spellingDeadline, textVariants } from './text-variants.js';

/** The `recipient/` page maximum; a full 1,000-row page measures about 170–200 KB per surface. */
const LIMIT = countLimit({ tool: 'usaspending_search_recipients', default: 10, cap: 1000 });

export const searchRecipientsTool = tool('usaspending_search_recipients', {
  title: 'Search Award Recipients',
  description:
    "Search for organizations or individuals receiving federal funds by name, UEI (Unique Entity Identifier), or DUNS. Returns recipient hash IDs, UEI/DUNS identifiers, trailing-12-month obligations, and hierarchy level. Amounts come from USAspending's precomputed snapshot and may differ from trailing-12-month profile totals. Results are paginated — use page to retrieve matches beyond the first page; page_metadata.total reports the full match count. Recipient hash IDs from this tool can be passed to usaspending_get_recipient for full profiles. Recipient level: P = parent organization, C = child entity, R = standalone.",
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },

  input: z.object({
    keyword: z
      .string()
      .min(1)
      .describe(
        'Name, UEI, DUNS, or keyword to search for — partial matches are supported. Surrounding whitespace is trimmed; blank text applies no keyword filter and is disclosed. A confirmed zero triggers alternate spellings for punctuation, accents and repeated spaces.',
      ),
    award_type: z
      .enum(['contracts', 'grants', 'direct_payments', 'loans', 'other_financial_assistance'])
      .optional()
      .describe('Filter by award type category to scope the trailing-12-month obligations'),
    limit: LIMIT.schema.describe('Recipients per page. Default 10, at most 1,000 per call.'),
    page: z
      .number()
      .int()
      .min(1)
      .default(1)
      .describe(
        'Page number (1-based) — request the next page to retrieve matches beyond the first',
      ),
  }),

  // Common and sibling-tool names for the same text: usaspending_search_awards `recipient_name`, usaspending_autocomplete_filters `search_text`.
  inputAliases: {
    name: 'keyword',
    query: 'keyword',
    recipient: 'keyword',
    recipient_name: 'keyword',
    search_text: 'keyword',
  },

  output: z.object({
    period: z.literal('trailing 12 months').describe('Window the obligation snapshot covers'),
    results: z
      .array(
        z
          .object({
            id: z
              .string()
              .optional()
              .describe(
                'Recipient hexadecimal 8-4-4-4-12 hash with level suffix: -P parent, -C child, -R standalone — pass to usaspending_get_recipient for full profile',
              ),
            name: z.string().optional().describe('Recipient legal business name'),
            uei: z.string().optional().describe('Unique Entity Identifier (SAM.gov)'),
            duns: z.string().optional().describe('DUNS number (legacy, being phased out)'),
            recipient_level: z
              .string()
              .optional()
              .describe('Hierarchy level: P = parent, C = child, R = standalone'),
            amount: z
              .number()
              .optional()
              .describe(
                'Precomputed trailing-12-month obligations in USD for the selected award type, or across all types when omitted',
              ),
          })
          .describe('Recipient entry with ID, name, and award totals'),
      )
      .describe('Matching recipients'),
    page_metadata: z
      .object({
        total: z.number().optional().describe('Total matching recipients across all pages'),
        page: z.number().describe('Current page number'),
        has_next: z.boolean().describe('Whether there are more pages of results'),
        limit: z.number().describe('Results per page'),
      })
      .describe('Pagination metadata — page through with the page input to reach later matches'),
  }),

  /**
   * Agent-facing search context: per-page count, total match count, current page, and
   * an optional recovery notice. Populated via ctx.enrich() so it reaches both surfaces.
   * The recipient endpoint publishes a real, uncapped total and a truthful hasNext, so
   * continuation is disclosed by pagination state rather than a hit-the-cap heuristic.
   */
  enrichment: {
    recipient_count: z.number().describe('Number of matching recipients returned on this page'),
    totalCount: z.number().optional().describe('Total matching recipients across all pages'),
    page: z.number().describe('Current page number returned'),
    has_next: z.boolean().describe('Whether there are more pages of results'),
    limitClamp: LimitClampSchema,
    notice: z
      .string()
      .optional()
      .describe(
        'A reduced limit, blank-keyword disclosure, alternate spellings searched and pagination recovery. An empty page is distinguished from a known zero total; absent when no notice applies.',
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
      recovery: 'Retry with a more specific keyword and a smaller limit to lighten the query.',
    },
  ],

  async handler(input, ctx) {
    ctx.log.info('usaspending_search_recipients', {
      keyword: input.keyword,
      page: input.page,
      limit: input.limit,
    });
    const limit = LIMIT.apply(ctx, 'limit', input.limit);
    const svc = getUSASpendingService();
    const keyword = input.keyword.trim();
    const terms = textVariants(keyword);
    const deadline = spellingDeadline(svc, terms);
    const notices = limit.notice ? [limit.notice] : [];
    const data = await lookupSpelling(
      terms,
      (term) =>
        svc.searchRecipients(
          {
            ...(term ? { keyword: term } : {}),
            ...(input.award_type !== undefined ? { award_type: input.award_type } : {}),
            limit: limit.applied,
            page: input.page,
          },
          ctx,
          ...deadline,
        ),
      (page) => page.page_metadata?.total === 0 && page.results?.length === 0,
      notices,
      ctx,
    );

    const results = (data.results ?? []).map((r) => ({
      ...(r.id ? { id: r.id } : {}),
      ...(r.name ? { name: r.name } : {}),
      ...(r.uei ? { uei: r.uei } : {}),
      ...(r.duns ? { duns: r.duns } : {}),
      ...(r.recipient_level ? { recipient_level: r.recipient_level } : {}),
      ...(typeof r.amount === 'number' ? { amount: r.amount } : {}),
    }));

    const meta = data.page_metadata ?? {};
    const total = typeof meta.total === 'number' ? meta.total : undefined;
    const currentPage = typeof meta.page === 'number' ? meta.page : input.page;
    /**
     * Direct read, verified: `recipient/` holds up at extreme depth — a 3,958,535-match
     * keyword set answered correctly on its last interior page, its final full page, and
     * the empty page past it, with none of the 10,000-offset cutoff that trips
     * `search/spending_by_award/`.
     */
    const hasNext = meta.hasNext ?? false;

    ctx.enrich({ recipient_count: results.length, page: currentPage, has_next: hasNext });
    if (total !== undefined) ctx.enrich.total(total);

    if (!keyword)
      notices.push(
        'No keyword filter was applied because keyword was blank after trimming; any award_type filter still applies.',
      );
    if (results.length === 0) {
      notices.push(
        emptyPageNotice(
          currentPage,
          limit.applied,
          total,
          `No recipients matched${keyword ? ` "${keyword}"` : ' the selected filters'}. Try a partial name, different spelling, or a UEI number directly.`,
        ),
      );
    } else if (hasNext) {
      const totalNote = total !== undefined ? ` (${total.toLocaleString()} total)` : '';
      notices.push(
        `More recipients match${totalNote}. Request page ${currentPage + 1} to continue.`,
      );
    }
    if (notices.length) ctx.enrich.notice(notices.join(' '));

    return {
      period: 'trailing 12 months' as const,
      results,
      page_metadata: {
        ...(total !== undefined ? { total } : {}),
        page: currentPage,
        has_next: hasNext,
        limit: limit.applied,
      },
    };
  },

  format: (result) => {
    const lines: string[] = ['## Recipient Search Results', `**Period:** ${result.period}`];
    lines.push(
      `\n**Results:** ${result.results.length} | ${formatPaginationLine(result.page_metadata)}`,
    );
    for (const r of result.results) {
      lines.push('');
      lines.push(`### ${escapeMarkdownInline(r.name ?? r.id ?? 'Unknown')}`);
      if (r.id) lines.push(`**Recipient ID (for get_recipient):** ${escapeMarkdownInline(r.id)}`);
      if (r.uei) lines.push(`**UEI:** ${escapeMarkdownInline(r.uei)}`);
      if (r.duns) lines.push(`**DUNS:** ${escapeMarkdownInline(r.duns)}`);
      if (r.recipient_level) lines.push(`**Level:** ${escapeMarkdownInline(r.recipient_level)}`);
      if (typeof r.amount === 'number') lines.push(`**Obligations:** ${formatCurrency(r.amount)}`);
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
