/**
 * @fileoverview Tool to list child contracts and orders placed under an IDV (Indefinite
 * Delivery Vehicle) award.
 * @module mcp-server/tools/definitions/get-idv-awards.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { getUSASpendingService } from '@/services/usaspending/usaspending-service.js';
import { countLimit, LimitClampSchema, limitClampTrailer } from './count-limit.js';
import { formatCurrency } from './formatting.js';
import { emptyPageNotice, resolveHasNext } from './pagination.js';

/** The `idvs/awards/` page maximum. */
const LIMIT = countLimit({ tool: 'usaspending_get_idv_awards', default: 10, cap: 100 });
const IDV_AWARD_TYPES = ['child_awards', 'child_idvs', 'grandchild_awards'] as const;

export const getIdvAwardsTool = tool('usaspending_get_idv_awards', {
  title: 'Get IDV Child Awards',
  description:
    'List child contracts and task/delivery orders placed under an IDV (Indefinite Delivery Vehicle) award. Each row includes the generated_unique_award_id to chain into usaspending_get_award for full detail. The award_id must be the generated_unique_award_id of the parent IDV — obtainable from usaspending_search_awards (generated_internal_id field) or from usaspending_get_award. IDV category awards returned by usaspending_get_award have child orders accessible via this tool.',
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },

  input: z.object({
    award_id: z
      .string()
      .min(1)
      .describe(
        'Parent IDV generated_unique_award_id (e.g., CONT_IDV_NNK14MA74C_8000) — use generated_internal_id from usaspending_search_awards or generated_unique_award_id from usaspending_get_award',
      ),
    type: z
      .enum(IDV_AWARD_TYPES)
      .default('child_awards')
      .describe(
        'Type of child awards to list: child_awards = task/delivery orders, child_idvs = sub-IDVs, grandchild_awards = orders under sub-IDVs',
      ),
    sort: z
      .enum([
        'award_type',
        'description',
        'funding_agency',
        'awarding_agency',
        'last_date_to_order',
        'obligated_amount',
        'period_of_performance_current_end_date',
        'period_of_performance_start_date',
        'piid',
      ])
      .default('obligated_amount')
      .describe(
        'Field to sort child awards by (e.g., obligated_amount, period_of_performance_start_date)',
      ),
    order: z.enum(['asc', 'desc']).default('desc').describe('Sort direction'),
    limit: LIMIT.schema.describe('Child awards per page. Default 10, at most 100 per call.'),
    page: z.number().int().min(1).default(1).describe('Page number (1-based)'),
  }),

  output: z.object({
    award_id: z.string().describe('Parent IDV award ID queried'),
    results: z
      .array(
        z
          .object({
            generated_unique_award_id: z
              .string()
              .optional()
              .describe(
                'Generated unique award ID for this child award — pass to usaspending_get_award to fetch full details',
              ),
            piid: z.string().optional().describe('Procurement Instrument Identifier'),
            award_type: z.string().optional().describe('Award type (e.g., "DELIVERY ORDER")'),
            description: z.string().optional().describe('Award description'),
            obligated_amount: z.number().optional().describe('Total obligated amount in USD'),
            period_of_performance_start_date: z
              .string()
              .optional()
              .describe('Performance start date (YYYY-MM-DD)'),
            period_of_performance_current_end_date: z
              .string()
              .optional()
              .describe('Performance current end date (YYYY-MM-DD)'),
            last_date_to_order: z
              .string()
              .optional()
              .describe('Last date to place orders against this IDV (YYYY-MM-DD, nullable)'),
            awarding_agency: z.string().optional().describe('Name of the awarding agency'),
            funding_agency: z.string().optional().describe('Name of the funding agency'),
          })
          .describe('Child award record with ID, amounts, agencies, and performance dates'),
      )
      .describe('Child awards placed under this IDV'),
    page_metadata: z
      .object({
        has_next: z
          .boolean()
          .describe(
            'Whether more child awards may remain — true on a full page even when the upstream flag reports none (this endpoint returns no total). A short or empty page marks the end.',
          ),
        has_previous: z.boolean().describe('Whether there are previous pages'),
        page: z.number().describe('Current page number'),
        limit: z.number().describe('Results per page'),
      })
      .describe('Pagination metadata (no total count available from this endpoint)'),
  }),

  // Agent-facing context: pagination state and an optional notice for empty results.
  // This endpoint returns no total count, so truncation is disclosed from the upstream
  // next-page flag (truncated/shown/cap) rather than a total.
  enrichment: {
    parent_award_id: z.string().describe('Parent IDV award ID whose children were listed'),
    current_page: z.number().describe('Current page returned'),
    has_next_page: z
      .boolean()
      .describe(
        'Whether more pages of child awards may remain — set on a full page even when the upstream flag reports none.',
      ),
    truncated: z
      .boolean()
      .optional()
      .describe(
        'True when the upstream reports more child awards beyond this page. Absent on a full page the upstream marks as last — has_next_page still says whether to request another.',
      ),
    shown: z
      .number()
      .optional()
      .describe('Number of child awards returned on this page, when truncated.'),
    cap: z.number().optional().describe('The per-page limit that was applied, when truncated.'),
    limitClamp: LimitClampSchema,
    notice: z
      .string()
      .optional()
      .describe(
        'A reduced limit; how to continue when truncated, or empty-page guidance (on page 1, suggests verifying the award_id and trying the other child award types). Absent otherwise.',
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
    ctx.log.info('usaspending_get_idv_awards', {
      award_id: input.award_id,
      type: input.type,
      page: input.page,
    });
    const limit = LIMIT.apply(ctx, 'limit', input.limit);
    const svc = getUSASpendingService();

    const data = await svc.getIdvAwards(
      {
        award_id: input.award_id,
        type: input.type,
        sort: input.sort,
        order: input.order,
        limit: limit.applied,
        page: input.page,
      },
      ctx,
    );

    const results = ((data.results as unknown[]) ?? []).map((r) => {
      const raw = r as Record<string, unknown>;
      return {
        ...(raw.generated_unique_award_id
          ? { generated_unique_award_id: String(raw.generated_unique_award_id) }
          : {}),
        ...(raw.piid ? { piid: String(raw.piid) } : {}),
        ...(raw.award_type ? { award_type: String(raw.award_type) } : {}),
        ...(raw.description ? { description: String(raw.description) } : {}),
        ...(typeof raw.obligated_amount === 'number'
          ? { obligated_amount: raw.obligated_amount }
          : {}),
        ...(raw.period_of_performance_start_date
          ? { period_of_performance_start_date: String(raw.period_of_performance_start_date) }
          : {}),
        ...(raw.period_of_performance_current_end_date
          ? {
              period_of_performance_current_end_date: String(
                raw.period_of_performance_current_end_date,
              ),
            }
          : {}),
        ...(raw.last_date_to_order != null
          ? { last_date_to_order: String(raw.last_date_to_order) }
          : {}),
        ...(raw.awarding_agency ? { awarding_agency: String(raw.awarding_agency) } : {}),
        ...(raw.funding_agency ? { funding_agency: String(raw.funding_agency) } : {}),
      };
    });

    // idvs/awards/ nests every pagination field under page_metadata; reading them from
    // the top level resolves each one to undefined, which silently pinned has_previous
    // to false and discarded the upstream hasNext entirely.
    const pageMeta = data.page_metadata ?? {};
    const rawHasNext = pageMeta.hasNext ?? false;
    const hasPrevious = pageMeta.hasPrevious ?? false;
    const currentPage = typeof pageMeta.page === 'number' ? pageMeta.page : input.page;
    /**
     * The guard is precautionary, not a description of observed behavior. Verified:
     * `idvs/awards/` reported `hasNext` truthfully at every constructible boundary —
     * interior full page, exactly-full final page, and the empty page past it, across
     * IDVs with 6 and 16 children. Not verified: the deep-offset regime that breaks
     * `search/spending_by_award/` past 10,000 results, which no IDV in the fleet's
     * largest is big enough to reach. The guard trades one wrong `has_next: true` and an
     * extra round trip, on any child count that is an exact multiple of `limit`, against
     * silent truncation in that untested region — on an endpoint that publishes no
     * total, leaving a caller no independent cross-check.
     *
     * The truncation disclosure below keys on the upstream flag alone, not on that
     * guard: `truncated` means child awards are known to exist past this page, and a
     * full page the upstream marks as last carries no such evidence.
     */
    const hasNext = resolveHasNext(rawHasNext, results.length, limit.applied);

    ctx.enrich({
      parent_award_id: input.award_id,
      current_page: currentPage,
      has_next_page: hasNext,
    });

    const notices = limit.notice ? [limit.notice] : [];
    if (results.length === 0) {
      const otherTypes = IDV_AWARD_TYPES.filter((t) => t !== input.type);
      const discoveryHint = `Verify "${input.award_id}" is a valid IDV, or try type="${otherTypes[0]}" or type="${otherTypes[1]}".`;
      notices.push(
        emptyPageNotice(
          currentPage,
          limit.applied,
          undefined,
          `No child awards of type "${input.type}" found for IDV "${input.award_id}". ${discoveryHint}`,
        ),
      );
      if (currentPage === 1) notices.push(discoveryHint);
    } else if (rawHasNext) {
      notices.push(
        `More child awards remain beyond this page. Request the next page to continue; an empty or short page marks the end.${limit.applied < LIMIT.cap ? ` Raise limit up to ${LIMIT.cap} for fewer round-trips.` : ''}`,
      );
      ctx.enrich.truncated({ shown: results.length, cap: limit.applied });
    }
    // After truncated(), whose generated notice this replaces.
    if (notices.length) ctx.enrich.notice(notices.join(' '));

    return {
      award_id: input.award_id,
      results,
      page_metadata: {
        has_next: hasNext,
        has_previous: hasPrevious,
        page: currentPage,
        limit: limit.applied,
      },
    };
  },

  format: (result) => {
    const lines: string[] = [
      `## Child Awards for IDV: ${escapeMarkdownInline(result.award_id)}`,
      `**Page:** ${result.page_metadata.page} | **Per page:** ${result.page_metadata.limit} | **Has previous:** ${result.page_metadata.has_previous ? 'Yes' : 'No'} | **Has next:** ${result.page_metadata.has_next ? 'Yes' : 'No'}`,
    ];
    for (const a of result.results) {
      lines.push('');
      lines.push(`### ${escapeMarkdownInline(a.piid ?? a.generated_unique_award_id ?? 'Unknown')}`);
      if (a.generated_unique_award_id)
        lines.push(
          `**Chain ID (for get_award):** ${escapeMarkdownInline(a.generated_unique_award_id)}`,
        );
      if (a.piid) lines.push(`**PIID:** ${escapeMarkdownInline(a.piid)}`);
      if (a.award_type) lines.push(`**Type:** ${escapeMarkdownInline(a.award_type)}`);
      if (typeof a.obligated_amount === 'number')
        lines.push(`**Obligated:** ${formatCurrency(a.obligated_amount)}`);
      if (a.awarding_agency)
        lines.push(`**Awarding Agency:** ${escapeMarkdownInline(a.awarding_agency)}`);
      if (a.funding_agency)
        lines.push(`**Funding Agency:** ${escapeMarkdownInline(a.funding_agency)}`);
      if (a.period_of_performance_start_date || a.period_of_performance_current_end_date)
        lines.push(
          `**Period:** ${escapeMarkdownInline(a.period_of_performance_start_date ?? 'N/A')} → ${escapeMarkdownInline(a.period_of_performance_current_end_date ?? 'N/A')}`,
        );
      if (a.last_date_to_order)
        lines.push(`**Last Date to Order:** ${escapeMarkdownInline(a.last_date_to_order)}`);
      if (a.description) lines.push(`**Description:** ${escapeMarkdownInline(a.description)}`);
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
