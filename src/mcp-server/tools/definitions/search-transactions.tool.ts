/**
 * @fileoverview Search award actions across federal awards with transaction-level sorting.
 * @module mcp-server/tools/definitions/search-transactions.tool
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
import { readTransactionPage } from './transaction-page.js';
import {
  renderUnavailableSections,
  unavailableNotice,
  unavailableSectionSchema,
} from './unavailable-sections.js';

const LIMIT = countLimit({ tool: 'usaspending_search_transactions', default: 10, cap: 100 });
const WINDOW = 50_000;
const SORT = z.enum(['Transaction Amount', 'Action Date']);
const ORDER = z.enum(['asc', 'desc']);

/** Returns actions independently, including multiple modifications of one award. */
export const searchTransactionsTool = tool('usaspending_search_transactions', {
  title: 'Search Award Transactions',
  description:
    'Search individual actions across federal awards. Defaults to contracts and action dates. Mixed award groups are allowed. Sort Transaction Amount ascending to see the largest deobligations first. A decrease alone does not establish a termination. For contracts inspect action_type E (termination for default), F (convenience) or X (cause). There is no action-type filter. Pass generated_internal_id to usaspending_get_award_transactions for the history and action wording. Use usaspending_search_awards for whole awards.',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
  input: z.object({
    filters: PrimeSearchFilters.describe(
      'Prime filters on individual actions. Defaults to contracts (A, B, C, D) across available dates.',
    ),
    sort: SORT.default('Transaction Amount').describe('Field to rank actions by.'),
    order: ORDER.default('desc').describe(
      'Descending by default. Use asc for the most negative amounts first.',
    ),
    page: z
      .number()
      .int()
      .positive()
      .default(1)
      .describe('One-based page. Page times effective limit cannot exceed 50,000.'),
    limit: LIMIT.schema.describe('Actions per page. Default 10, maximum 100.'),
  }),
  output: z.object({
    sort: SORT.describe('Field used to order actions.'),
    order: ORDER.describe('Direction of the sort.'),
    results: z
      .array(
        z
          .object({
            award_id: z
              .string()
              .optional()
              .describe('Published award number. Several actions can share it.'),
            generated_internal_id: z
              .string()
              .optional()
              .describe(
                'Pass to usaspending_get_award or usaspending_get_award_transactions as award_id.',
              ),
            award_type: z.string().optional().describe('Provider award type, when reported.'),
            modification_number: z
              .string()
              .optional()
              .describe('Modification number or amendment, with leading zeros.'),
            action_date: z.string().optional().describe('Date of the transaction (YYYY-MM-DD).'),
            action_type: z
              .string()
              .optional()
              .describe('Action code. Use the award history to look up its wording.'),
            transaction_amount: z
              .number()
              .optional()
              .describe(
                'Signed federal action obligation in USD. A negative amount is a deobligation. This can be zero even for a loan with subsidy cost.',
              ),
            description: z.string().optional().describe('Transaction description as reported.'),
            recipient_name: z.string().optional().describe('Name recorded on this action.'),
            uei: z.string().optional().describe('Recipient Unique Entity Identifier.'),
            recipient_id: z
              .string()
              .optional()
              .describe('Recipient profile ID for usaspending_get_recipient.'),
            awarding_agency: z.string().optional().describe('Agency making the award.'),
            awarding_sub_agency: z.string().optional().describe('Sub-agency making the award.'),
            loan_value: z
              .number()
              .optional()
              .describe('Face value of the loan action in USD, when identifiable.'),
            subsidy_cost: z
              .number()
              .optional()
              .describe('Original loan subsidy cost in USD, which can be negative.'),
          })
          .describe('One award action, with fields omitted where unavailable.'),
      )
      .describe('Transactions in the requested order.'),
    page_metadata: z
      .object({
        page: z.number().describe('Page number returned.'),
        limit: z.number().describe('Applied page size.'),
        total: z
          .number()
          .optional()
          .describe('Matching actions across all groups when the count succeeded.'),
        has_next: z.boolean().describe('Another page is available inside the page window.'),
      })
      .describe('Transaction page and continuation.'),
  }),
  enrichment: {
    ...PRIME_FILTER_ENRICHMENT,
    totalCount: z.number().optional().describe('Total number of matching actions when known.'),
    limitClamp: LimitClampSchema,
    unavailable_sections: z
      .array(unavailableSectionSchema(['total'], 'The total transaction count.'))
      .optional()
      .describe('Unavailable supplementary results.'),
    upstream_messages: z
      .array(z.string())
      .optional()
      .describe('Messages from USAspending about this search.'),
    truncated: z.boolean().optional().describe('More actions match than this page shows.'),
    notice: z
      .string()
      .optional()
      .describe('Filter scope, unavailable counts, empty pages and continuation guidance.'),
  },
  enrichmentTrailer: {
    limitClamp: limitClampTrailer,
    unavailable_sections: { render: renderUnavailableSections },
    upstream_messages: {
      render: (messages) => messages?.map((m) => `- ${escapeMarkdownInline(m)}`).join('\n') ?? '',
    },
    notice: { render: (notice) => (notice ? `> ${escapeMarkdownInline(notice)}` : '') },
  },
  errors: [
    {
      reason: 'pagination_limit_exceeded',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The requested page ends beyond the 50,000-result window.',
      retryable: false,
      recovery: 'Narrow the filters or request an earlier page.',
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
      recovery:
        'Retry after a short wait. If page times limit equals 50,000, narrow the filters and restart at page 1 because USAspending can fail at that boundary.',
    },
    {
      reason: 'api_timeout',
      code: JsonRpcErrorCode.Timeout,
      when: 'USAspending.gov did not respond before the request deadline elapsed.',
      retryable: true,
      thrownBy: 'service',
      recovery:
        'Narrow the query — a shorter date range in filters, or a smaller limit — then retry.',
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
        'Add an assistance group to filters.award_type_codes — grants 02/03/04/05/F001/F002, direct payments 06/10/F006/F007, loans 07/08/F003/F004, or other assistance 09/11/-1/F005/F008/F009/F010 — or drop the Assistance Listing filter.',
    },
    {
      reason: 'psc_codes_type_mismatch',
      code: JsonRpcErrorCode.ValidationError,
      when: 'filters.psc_codes was given while every code in filters.award_type_codes is an assistance code.',
      retryable: false,
      recovery:
        'Add contracts A/B/C/D or IDVs IDV_A/IDV_B/IDV_B_A/IDV_B_B/IDV_B_C/IDV_C/IDV_D/IDV_E to filters.award_type_codes, or drop the PSC filter.',
    },
    {
      reason: 'contract_filters_type_mismatch',
      code: JsonRpcErrorCode.ValidationError,
      when: 'filters.extent_competed_type_codes, filters.set_aside_type_codes, or filters.contract_pricing_type_codes was given while every code in filters.award_type_codes is an assistance code.',
      retryable: false,
      recovery:
        'Add contracts A/B/C/D or IDVs IDV_A/IDV_B/IDV_B_A/IDV_B_B/IDV_B_C/IDV_C/IDV_D/IDV_E to filters.award_type_codes, or drop the contract filters.',
    },
  ],
  async handler(input, ctx) {
    const { applied: limit, notice } = LIMIT.apply(ctx, 'limit', input.limit);
    if (input.page * limit > WINDOW)
      throw ctx.fail(
        'pagination_limit_exceeded',
        `At limit ${limit}, the last supported page is ${Math.floor(WINDOW / limit)}.`,
      );
    const svc = getUSASpendingService();
    const deadline = svc.requestDeadline();
    const resolved = await resolvePrimeFilters(svc, ctx, input.filters, 'transactions');
    if ('reason' in resolved) throw ctx.fail(resolved.reason, resolved.message);
    const { page, hasNext, results, total, unavailable, messages } = await readTransactionPage(
      svc,
      ctx,
      { filters: resolved.filters, page: input.page, limit, sort: input.sort, order: input.order },
      deadline,
    );
    const nextPageEnd = (page + 1) * limit;
    const has_next = hasNext && nextPageEnd <= WINDOW;
    ctx.enrich({
      ...resolved.echo,
      ...(messages?.length ? { upstream_messages: messages } : {}),
      ...(unavailable.length ? { unavailable_sections: unavailable } : {}),
    });
    if (total !== undefined) ctx.enrich.total(total);
    const notices = [notice, ...resolved.notices];
    if (unavailable.length) notices.push(unavailableNotice(unavailable));
    if (hasNext) {
      ctx.enrich.truncated({ shown: results.length, cap: limit });
      if (nextPageEnd === WINDOW) {
        notices.push(
          'The next page ends at result 50,000, where USAspending can fail. Narrow the filters and restart at page 1 to avoid that boundary.',
        );
      } else {
        notices.push(
          has_next
            ? `Request page ${page + 1} with the same filters and limit.`
            : 'The next page would exceed the 50,000-result window. Narrow the filters and restart at page 1.',
        );
      }
    }
    if (!results.length)
      notices.push(
        amountNotice(input.filters),
        emptyPageNotice(
          page,
          limit,
          total,
          `No transactions matched the filters${resolved.describe()}. Try a broader date range or other award types.`,
        ),
      );
    const combined = notices.filter(Boolean).join(' ');
    if (combined) ctx.enrich.notice(combined);
    return {
      sort: input.sort,
      order: input.order,
      results,
      page_metadata: { page, limit, has_next, ...(total !== undefined ? { total } : {}) },
    };
  },
  format: ({ sort, order, page_metadata, results }) => {
    const lines = [`## Award actions by ${sort} (${order})`, formatPaginationLine(page_metadata)];
    for (const [i, row] of results.entries()) {
      lines.push(`### Action ${i + 1}`);
      if (row.award_id !== undefined)
        lines.push(`**Award ID:** ${escapeMarkdownInline(row.award_id)}`);
      if (row.generated_internal_id !== undefined)
        lines.push(`**Award chain ID:** ${escapeMarkdownInline(row.generated_internal_id)}`);
      if (row.award_type !== undefined)
        lines.push(`**Award type:** ${escapeMarkdownInline(row.award_type)}`);
      if (row.modification_number !== undefined)
        lines.push(`**Modification:** ${escapeMarkdownInline(row.modification_number)}`);
      if (row.action_date !== undefined)
        lines.push(`**Action date:** ${escapeMarkdownInline(row.action_date)}`);
      if (row.action_type !== undefined)
        lines.push(`**Action type:** ${escapeMarkdownInline(row.action_type)}`);
      if (row.transaction_amount !== undefined)
        lines.push(`**Transaction amount:** ${formatCurrency(row.transaction_amount)}`);
      if (row.description !== undefined)
        lines.push(`**Description:** ${escapeMarkdownInline(row.description)}`);
      if (row.recipient_name !== undefined)
        lines.push(`**Recipient:** ${escapeMarkdownInline(row.recipient_name)}`);
      if (row.uei !== undefined) lines.push(`**UEI:** ${escapeMarkdownInline(row.uei)}`);
      if (row.recipient_id !== undefined)
        lines.push(`**Recipient ID:** ${escapeMarkdownInline(row.recipient_id)}`);
      if (row.awarding_agency !== undefined)
        lines.push(`**Awarding agency:** ${escapeMarkdownInline(row.awarding_agency)}`);
      if (row.awarding_sub_agency !== undefined)
        lines.push(`**Awarding sub-agency:** ${escapeMarkdownInline(row.awarding_sub_agency)}`);
      if (row.loan_value !== undefined)
        lines.push(`**Loan face value:** ${formatCurrency(row.loan_value)}`);
      if (row.subsidy_cost !== undefined)
        lines.push(`**Subsidy cost:** ${formatCurrency(row.subsidy_cost)}`);
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
