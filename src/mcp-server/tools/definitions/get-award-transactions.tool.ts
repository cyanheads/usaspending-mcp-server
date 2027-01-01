/**
 * @fileoverview Tool to list individual transactions (modifications, amendments) on an award.
 * @module mcp-server/tools/definitions/get-award-transactions.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { getUSASpendingService } from '@/services/usaspending/usaspending-service.js';
import { countLimit, LimitClampSchema, limitClampTrailer } from './count-limit.js';
import { AWARD_TYPE_CODES } from './filters.js';
import { formatCurrency } from './formatting.js';
import { emptyPageNotice, formatPaginationLine } from './pagination.js';

/** The `transactions/` page maximum: upstream answers `limit` 5,001 with HTTP 422. */
const LIMIT = countLimit({ tool: 'usaspending_get_award_transactions', default: 10, cap: 5000 });

export const getAwardTransactionsTool = tool('usaspending_get_award_transactions', {
  title: 'Get Award Transactions',
  description:
    'List individual transactions (contract modifications, grant amendments) on a federal award. Each transaction represents a change event — obligation modifications, performance period extensions, scope changes, etc. Use this to trace the spending history and obligation changes over the life of an award. Award IDs come from usaspending_search_awards (generated_internal_id field).',
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },

  input: z.object({
    award_id: z
      .string()
      .min(1)
      .describe('Generated unique award ID (generated_internal_id from usaspending_search_awards)'),
    sort: z
      .enum(['action_date', 'federal_action_obligation', 'modification_number'])
      .default('action_date')
      .describe('Sort field for transactions'),
    order: z.enum(['asc', 'desc']).default('desc').describe('Sort direction'),
    limit: LIMIT.schema.describe('Transactions per page. Default 10, at most 5,000 per call.'),
    page: z.number().int().min(1).default(1).describe('Page number (1-based)'),
  }),

  output: z.object({
    award_id: z.string().describe('Award ID queried'),
    results: z
      .array(
        z
          .object({
            id: z.string().optional().describe('Generated transaction ID (ASST_TX or CONT_TX)'),
            type: z.string().optional().describe('Transaction type code'),
            type_description: z.string().optional().describe('Transaction type description'),
            action_date: z.string().optional().describe('Transaction action date (YYYY-MM-DD)'),
            action_type: z.string().optional().describe('Action type code'),
            action_type_description: z.string().optional().describe('Action type description'),
            federal_action_obligation: z
              .number()
              .optional()
              .describe(
                'Obligation change in USD for this transaction (positive = increase, negative = deobligation)',
              ),
            modification_number: z.string().optional().describe('Modification number or amendment'),
            description: z.string().optional().describe('Transaction description'),
            face_value_loan_guarantee: z
              .number()
              .optional()
              .describe('Loan face value in USD; absent for non-loan transactions'),
            original_loan_subsidy_cost: z
              .number()
              .optional()
              .describe('Original loan subsidy cost in USD; absent for non-loan transactions'),
            cfda_number: z
              .string()
              .optional()
              .describe('Assistance Listing (CFDA) number for assistance transactions'),
          })
          .describe('Transaction record with modification details and obligation change'),
      )
      .describe('List of transactions for this award'),
    page_metadata: z
      .object({
        has_next: z.boolean().describe('Whether there are more pages'),
        page: z.number().describe('Current page'),
        total: z.number().optional().describe('Total transaction count'),
        limit: z.number().describe('Transactions per page'),
      })
      .describe('Pagination metadata'),
  }),

  // Agent-facing context: pagination state for the transaction listing.
  enrichment: {
    queried_award_id: z.string().describe('Award ID whose transactions were listed'),
    totalCount: z
      .number()
      .optional()
      .describe('Total transaction count across all pages (when available)'),
    current_page: z.number().describe('Current page returned'),
    has_next_page: z.boolean().describe('Whether there are more pages of transactions'),
    limitClamp: LimitClampSchema,
    notice: z
      .string()
      .optional()
      .describe(
        'A reduced limit, and empty-page guidance (on page 1 without a total, suggests verifying the award_id is a valid generated_internal_id). Absent when neither applies.',
      ),
  },

  /**
   * No not-found reason: the transactions endpoint answers an unknown award_id
   * with HTTP 200 and zero rows, so the handler discloses that as an enrichment
   * notice rather than a failure. Declaring one would advertise a failure mode
   * no input can produce.
   */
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
    ctx.log.info('usaspending_get_award_transactions', {
      award_id: input.award_id,
      page: input.page,
    });
    const limit = LIMIT.apply(ctx, 'limit', input.limit);
    const svc = getUSASpendingService();
    const data = await svc.getAwardTransactions(
      {
        award_id: input.award_id,
        sort: input.sort,
        order: input.order,
        limit: limit.applied,
        page: input.page,
      },
      ctx,
    );

    const results = (data.results ?? []).map((t) => {
      const isLoan = AWARD_TYPE_CODES.loans.some((code) => code === t.type);
      return {
        ...(typeof t.id === 'string' && t.id ? { id: t.id } : {}),
        ...(t.type ? { type: t.type } : {}),
        ...(t.type_description ? { type_description: t.type_description } : {}),
        ...(t.action_date ? { action_date: t.action_date } : {}),
        ...(t.action_type ? { action_type: t.action_type } : {}),
        ...(t.action_type_description
          ? { action_type_description: t.action_type_description }
          : {}),
        ...(typeof t.federal_action_obligation === 'number'
          ? { federal_action_obligation: t.federal_action_obligation }
          : {}),
        ...(t.modification_number ? { modification_number: t.modification_number } : {}),
        ...(t.description ? { description: t.description } : {}),
        ...(isLoan && typeof t.face_value_loan_guarantee === 'number'
          ? { face_value_loan_guarantee: t.face_value_loan_guarantee }
          : {}),
        ...(isLoan && typeof t.original_loan_subsidy_cost === 'number'
          ? { original_loan_subsidy_cost: t.original_loan_subsidy_cost }
          : {}),
        ...(t.cfda_number ? { cfda_number: t.cfda_number } : {}),
      };
    });

    const pageMeta = data.page_metadata ?? {};
    /**
     * Direct read, verified: `transactions/` was paged to the end of a 7-row result set
     * at limits 1 and 7, reporting `hasNext` truthfully on the interior, exactly-full
     * final, and past-the-end pages. It publishes no `total`, so `hasNext` is the only
     * continuation signal a caller gets — and it is a correct one.
     */
    const hasNext = pageMeta.hasNext ?? false;
    const currentPage = pageMeta.page ?? input.page;
    const total = typeof pageMeta.total === 'number' ? pageMeta.total : undefined;
    if (total !== undefined) ctx.enrich.total(total);
    ctx.enrich({
      queried_award_id: input.award_id,
      current_page: currentPage,
      has_next_page: hasNext,
    });

    const notices = limit.notice ? [limit.notice] : [];
    if (results.length === 0) {
      const zeroNotice = `No transactions found for award ${input.award_id}. Verify the award_id is a valid generated_internal_id from usaspending_search_awards.`;
      notices.push(emptyPageNotice(currentPage, limit.applied, total, zeroNotice));
      if (total === undefined && currentPage === 1) {
        notices.push(
          `Verify award_id ${input.award_id} is a valid generated_internal_id from usaspending_search_awards.`,
        );
      }
    }
    if (notices.length) ctx.enrich.notice(notices.join(' '));

    return {
      award_id: input.award_id,
      results,
      page_metadata: {
        has_next: hasNext,
        page: currentPage,
        ...(total !== undefined ? { total } : {}),
        limit: limit.applied,
      },
    };
  },

  format: (result) => {
    const lines: string[] = [
      `## Transactions for Award: ${escapeMarkdownInline(result.award_id)}`,
      formatPaginationLine(result.page_metadata),
    ];
    for (const t of result.results) {
      lines.push('');
      lines.push(
        `### Mod ${escapeMarkdownInline(t.modification_number ?? t.id ?? 'N/A')} — ${escapeMarkdownInline(t.action_date ?? 'N/A')}`,
      );
      if (t.id !== undefined) lines.push(`**ID:** ${escapeMarkdownInline(t.id)}`);
      if (t.type) lines.push(`**Type Code:** ${escapeMarkdownInline(t.type)}`);
      if (t.type_description) lines.push(`**Type:** ${escapeMarkdownInline(t.type_description)}`);
      if (t.action_type) lines.push(`**Action Code:** ${escapeMarkdownInline(t.action_type)}`);
      if (t.action_type_description)
        lines.push(`**Action:** ${escapeMarkdownInline(t.action_type_description)}`);
      if (typeof t.federal_action_obligation === 'number')
        lines.push(
          `**Obligation Change:** ${t.federal_action_obligation >= 0 ? '+' : ''}${formatCurrency(t.federal_action_obligation)}`,
        );
      if (t.description) lines.push(`**Description:** ${escapeMarkdownInline(t.description)}`);
      if (typeof t.face_value_loan_guarantee === 'number')
        lines.push(`**Face Value Loan Guarantee:** ${formatCurrency(t.face_value_loan_guarantee)}`);
      if (typeof t.original_loan_subsidy_cost === 'number')
        lines.push(
          `**Original Loan Subsidy Cost:** ${formatCurrency(t.original_loan_subsidy_cost)}`,
        );
      if (t.cfda_number)
        lines.push(`**Assistance Listing:** ${escapeMarkdownInline(t.cfda_number)}`);
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
