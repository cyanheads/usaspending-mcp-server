/**
 * @fileoverview Subaward search rows, supported sorts, and bounded page-number continuation.
 * @module mcp-server/tools/definitions/subaward-search
 */

import { type Context, z } from '@cyanheads/mcp-ts-core';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import type {
  SubawardCountBucket,
  USASpendingService,
} from '@/services/usaspending/usaspending-service.js';
import { formatCurrency } from './formatting.js';
import {
  settleSection,
  settleWithinGrace,
  type UnavailableSection,
} from './unavailable-sections.js';

/** Bound the extra latency of a best-effort count after the search page is ready. */
export const SUBAWARD_COUNT_GRACE_MS = 2_000;

/** Requested fields that the provider also accepts for sorting. */
const SORTABLE_FIELDS = [
  'Sub-Award Amount',
  'Sub-Award ID',
  'Sub-Award Date',
  'Sub-Awardee Name',
  'Prime Award ID',
  'Prime Recipient Name',
  'Awarding Agency',
  'Sub-Award Description',
  'NAICS',
  'PSC',
  'Assistance Listing',
  'Sub-Recipient Location',
] as const;

/** The sub-awardee identifiers can be requested independently of the prime's generated ID. */
const SUBAWARD_FIELDS = [
  ...SORTABLE_FIELDS,
  'Sub-Recipient UEI',
  'sub_award_recipient_id',
] as const;

/** Sorts the provider accepts in subaward mode. */
export const SUBAWARD_SORTS = [
  ...SORTABLE_FIELDS,
  'Awarding Sub Agency',
  'prime_award_recipient_id',
  'subaward_description_sorted',
  'Sub-Award Type',
  'Prime Award Recipient UEI',
  'Sub-Award Primary Place of Performance',
] as const;

/** Additional fields on rows returned by subaward mode. */
export const SUBAWARD_ROW_FIELDS = {
  subaward_id: z
    .string()
    .optional()
    .describe('Subaward number as reported. It can repeat even under one prime.'),
  sub_awardee_name: z.string().optional().describe('Name of the subaward recipient.'),
  sub_awardee_uei: z
    .string()
    .optional()
    .describe(
      'Sub-awardee UEI. Try as keyword in usaspending_search_recipients when no profile ID is supplied. Multiple levels or no profile may match.',
    ),
  sub_awardee_recipient_id: z
    .string()
    .optional()
    .describe('Sub-awardee profile ID including level suffix for usaspending_get_recipient.'),
  sub_awardee_location: z
    .object({
      city: z.string().optional().describe('Sub-awardee city.'),
      state: z.string().optional().describe('Sub-awardee state code.'),
      country: z.string().optional().describe('Sub-awardee country code.'),
    })
    .optional()
    .describe('Reported sub-awardee location.'),
  naics_code: z.string().optional().describe('NAICS industry code of the prime award.'),
  psc_code: z.string().optional().describe('Product or service code of the prime award.'),
  assistance_listing: z
    .string()
    .optional()
    .describe('Reported Assistance Listing number or comma-separated numbers.'),
  amount: z.number().optional().describe('Reported subaward amount in USD.'),
  action_date: z.string().optional().describe('Reported subaward action date (YYYY-MM-DD).'),
  prime_award_id: z.string().optional().describe('Published award number of the associated prime.'),
  prime_recipient_name: z.string().optional().describe('Name of the prime award recipient.'),
  prime_award_generated_internal_id: z
    .string()
    .optional()
    .describe('Chain ID for usaspending_get_award and usaspending_get_award_subawards.'),
};

const SubawardSearchFieldsSchema = z.object(SUBAWARD_ROW_FIELDS);
type SubawardSearchFields = z.infer<typeof SubawardSearchFieldsSchema>;
type RawSubawardSearchRow = Awaited<
  ReturnType<USASpendingService['searchSubawards']>
>['results'][number];

/** Keeps published numbers as strings and does not manufacture IDs or amounts for sparse rows. */
function normalizeSubawardRow(row: RawSubawardSearchRow) {
  const location = row['Sub-Recipient Location'];
  const listing = row['Assistance Listing']?.cfda_number;
  return {
    ...(row['Sub-Award ID'] ? { subaward_id: row['Sub-Award ID'] } : {}),
    ...(row['Sub-Awardee Name'] ? { sub_awardee_name: row['Sub-Awardee Name'] } : {}),
    ...(row['Sub-Recipient UEI'] ? { sub_awardee_uei: row['Sub-Recipient UEI'] } : {}),
    ...(row.sub_award_recipient_id ? { sub_awardee_recipient_id: row.sub_award_recipient_id } : {}),
    ...(row['Sub-Award Description'] ? { description: row['Sub-Award Description'] } : {}),
    ...(location?.city_name || location?.state_code || location?.location_country_code
      ? {
          sub_awardee_location: {
            ...(location.city_name ? { city: location.city_name } : {}),
            ...(location.state_code ? { state: location.state_code } : {}),
            ...(location.location_country_code ? { country: location.location_country_code } : {}),
          },
        }
      : {}),
    ...(row.NAICS?.code ? { naics_code: row.NAICS.code } : {}),
    ...(row.PSC?.code ? { psc_code: row.PSC.code } : {}),
    ...(listing ? { assistance_listing: listing } : {}),
    ...(row['Sub-Award Amount'] != null ? { amount: row['Sub-Award Amount'] } : {}),
    ...(row['Sub-Award Date'] ? { action_date: row['Sub-Award Date'] } : {}),
    ...(row['Prime Award ID'] ? { prime_award_id: row['Prime Award ID'] } : {}),
    ...(row['Prime Recipient Name'] ? { prime_recipient_name: row['Prime Recipient Name'] } : {}),
    ...(row['Awarding Agency'] ? { awarding_agency: row['Awarding Agency'] } : {}),
    ...(row.prime_award_generated_internal_id
      ? { prime_award_generated_internal_id: row.prime_award_generated_internal_id }
      : {}),
  };
}

/** Fetches a page and a bounded, best-effort count under the same filters. */
export async function readSubawardPage(
  svc: USASpendingService,
  ctx: Context,
  params: Omit<Parameters<USASpendingService['searchSubawards']>[0], 'fields'>,
  countBucket: SubawardCountBucket | undefined,
  countDeadlineMs: number,
) {
  const deadlineAt = Date.now() + countDeadlineMs;
  const fields = [...new Set([...SUBAWARD_FIELDS, params.sort])];
  const cut = new AbortController();
  const search = svc.searchSubawards({ ...params, fields }, ctx);
  const count = countBucket
    ? Promise.allSettled([
        svc.countSubawards(params.filters, countBucket, ctx, deadlineAt, cut.signal),
      ])
    : undefined;
  try {
    const data = await search;
    const countResult = count
      ? await settleWithinGrace(
          count.then(([result]) => result),
          SUBAWARD_COUNT_GRACE_MS,
          `The subaward count was still running ${SUBAWARD_COUNT_GRACE_MS / 1000} s after the search page finished, so it was cut.`,
        )
      : undefined;
    ctx.signal.throwIfAborted();
    const unavailable: UnavailableSection<'total'>[] = [];
    if (!countBucket) {
      unavailable.push({
        section: 'total',
        reason: 'upstream_error',
        retryable: false,
        message: 'The effective award type codes do not identify a supported subaward count class.',
      });
    }
    let total = countResult ? settleSection(ctx, 'total', countResult, unavailable) : undefined;
    const { results, page_metadata: page } = data;
    const rowsSeen = (page.page - 1) * params.limit + results.length;
    // The upstream next-page flag can under-report on full pages. A short final
    // page still bounds the number of matches, including an empty page past the end.
    const shortFinalPage = !page.hasNext && results.length < params.limit;
    if (
      total !== undefined &&
      ((results.length > 0 && total < rowsSeen) ||
        (shortFinalPage && total > rowsSeen) ||
        (page.hasNext && total <= page.page * params.limit))
    ) {
      unavailable.push({
        section: 'total',
        reason: 'api_unavailable',
        retryable: true,
        message: 'USAspending returned a subaward count that conflicts with the search page.',
      });
      total = undefined;
    }
    return { ...data, results: data.results.map(normalizeSubawardRow), unavailable, total };
  } finally {
    cut.abort();
  }
}

/** Resolves page-number continuation and discloses matches that may exceed the reachable window. */
export function subawardContinuation(
  page: number,
  limit: number,
  maxOffset: number,
  shown: number,
  upstreamHasNext: boolean,
  total: number | undefined,
) {
  const end = page * limit;
  const reachableOffset = Math.floor(maxOffset / limit) * limit;
  const countShowsMore = total !== undefined && end < total;
  const truncated = countShowsMore || upstreamHasNext;
  const hasMore = truncated || (total === undefined && shown >= limit);
  if (!hasMore) return { hasNext: false, truncated: false };
  if (end < reachableOffset) {
    return {
      hasNext: true,
      truncated,
      guidance: `Request page ${page + 1} with the same limit and filters.`,
    };
  }
  const remaining = countShowsMore
    ? `${(total - end).toLocaleString()} matching subawards lie beyond this page.`
    : upstreamHasNext
      ? 'USAspending reports additional matching subawards.'
      : 'This page is full and the total is unknown, so additional subawards may remain.';
  return {
    hasNext: false,
    truncated,
    guidance: `At limit ${limit}, the last reachable page ends at result ${reachableOffset.toLocaleString()} of the ${maxOffset.toLocaleString()}-result page-number window. ${remaining} Narrow the filters to reach those results.`,
  };
}

/** Renders each available subaward field, including the prime chain ID. */
export function formatSubawardRow(row: SubawardSearchFields): string[] {
  const lines: string[] = [];
  if (row.subaward_id) lines.push(`**Subaward ID:** ${escapeMarkdownInline(row.subaward_id)}`);
  if (row.sub_awardee_name)
    lines.push(`**Sub-awardee:** ${escapeMarkdownInline(row.sub_awardee_name)}`);
  if (row.sub_awardee_uei)
    lines.push(`**Sub-awardee UEI:** ${escapeMarkdownInline(row.sub_awardee_uei)}`);
  if (row.sub_awardee_recipient_id)
    lines.push(
      `**Sub-awardee recipient ID:** ${escapeMarkdownInline(row.sub_awardee_recipient_id)}`,
    );
  if (row.sub_awardee_location) {
    const { city, state, country } = row.sub_awardee_location;
    lines.push(
      `**Sub-awardee location:** ${escapeMarkdownInline([city, state, country].filter(Boolean).join(', '))}`,
    );
  }
  if (row.naics_code) lines.push(`**Prime NAICS:** ${escapeMarkdownInline(row.naics_code)}`);
  if (row.psc_code) lines.push(`**Prime PSC:** ${escapeMarkdownInline(row.psc_code)}`);
  if (row.assistance_listing)
    lines.push(`**Assistance listing:** ${escapeMarkdownInline(row.assistance_listing)}`);
  if (row.amount !== undefined) lines.push(`**Subaward amount:** ${formatCurrency(row.amount)}`);
  if (row.action_date) lines.push(`**Action date:** ${escapeMarkdownInline(row.action_date)}`);
  if (row.prime_award_id)
    lines.push(`**Prime award ID:** ${escapeMarkdownInline(row.prime_award_id)}`);
  if (row.prime_recipient_name)
    lines.push(`**Prime recipient:** ${escapeMarkdownInline(row.prime_recipient_name)}`);
  if (row.prime_award_generated_internal_id) {
    lines.push(
      `**Prime chain ID (for get_award or get_award_subawards):** ${escapeMarkdownInline(row.prime_award_generated_internal_id)}`,
    );
  }
  return lines;
}
