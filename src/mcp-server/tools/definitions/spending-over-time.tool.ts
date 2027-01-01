/**
 * @fileoverview Tool to fetch aggregated federal spending over time by fiscal year,
 * fiscal quarter, or fiscal month.
 * @module mcp-server/tools/definitions/spending-over-time.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { getUSASpendingService } from '@/services/usaspending/usaspending-service.js';
import {
  AGENCY_FILTER_ENRICHMENT,
  AGENCY_FILTER_FIELDS,
  agencyFilterEcho,
  applyAgencyFilters,
  describeAgencyFilters,
  resolveAgencyFilters,
} from './agency-filters.js';
import {
  ANALYTICS_RECIPIENT_NAME_FIELD,
  AWARD_SCOPE_FILTER_ENRICHMENT,
  AWARD_SCOPE_FILTER_FIELDS,
  applyAwardScope,
  awardScopeEcho,
  describeAwardScope,
  resolveAwardScope,
  subawardRecipientTypesNotice,
} from './award-scope-filters.js';
import {
  ANALYTICS_DATE_FIELDS,
  analyticsDateType,
  filledBoundNotice,
  floorViolationMessage,
  invertedRangeMessage,
  optionalIsoDate,
} from './dates.js';
import {
  AWARD_TYPE_CODES,
  AWARD_TYPE_GROUP_LIST,
  AWARD_TYPE_GROUP_NAMES_LIST,
  amountFields,
  amountNotice,
  analyticsTypeMismatch,
  applyLocationFilters,
  awardTypeCodesField,
  buildFilters,
  CODE_FILTER_FIELDS,
  CONTRACT_FILTER_ENRICHMENT,
  CONTRACT_FILTER_FIELDS,
  codeFilterEcho,
  contractFilterEcho,
  describeCodeFilters,
  describeContractFilters,
  describeLocationFilters,
  LOCATION_FILTER_FIELDS,
  locationFilterEcho,
  normalizeAwardTypeCodes,
  normalizeEffectiveFilters,
  parentRecipientNotice,
  RANGE_ENRICHMENT,
  RECIPIENT_FILTER_DESCRIPTION,
  rangeEcho,
  rangeError,
  resolveLocationFilters,
} from './filters.js';
import { formatCurrency } from './formatting.js';
import { loanMeasureNotice } from './spending-measures.js';

/** Award types sent when the call names none: contracts. */
const DEFAULT_AWARD_TYPE_CODES = AWARD_TYPE_CODES.contracts;

export const spendingOverTimeTool = tool('usaspending_spending_over_time', {
  title: 'Spending Over Time',
  description:
    'Fetch aggregated federal obligation amounts grouped by fiscal year, fiscal quarter, or fiscal month. All grouping is relative to the US government fiscal year (Oct–Sep), so fiscal month 1 is October, not January. Filter by award type, agency, recipient, keyword, NAICS code, Assistance Listing, PSC, DEF code, extent competed, set-aside, contract pricing, or location (place of performance or recipient) to trace spending trends in a specific area; award types default to contracts. The contract filters extent_competed_type_codes, set_aside_type_codes, and contract_pricing_type_codes take the FPDS codes usaspending_get_award returns: 1–8 letters or digits, sent uppercased; an empty list is unset, several values match any of them, and an unknown code matches nothing. Only contracts and IDVs carry these codes, so a call whose award types are all assistance codes is rejected as contract_filters_type_mismatch. Returns per-period totals and optional breakdowns by award category (contracts, grants, direct payments, IDVs, loans, other).',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },

  input: z.object({
    group: z
      .enum(['fiscal_year', 'quarter', 'month'])
      .describe(
        'Time grouping: fiscal_year (annual US govt FY: Oct–Sep), quarter (fiscal quarter), or month (fiscal month — an ordinal within the fiscal year, where 1 = October)',
      ),
    filters: z
      .object({
        keywords: z
          .array(z.string())
          .optional()
          .describe(
            'Full-text keyword filters, including spelling variants and compact forms of whole dashed PIIDs and Defense assistance numbers. Each effective term needs at least three characters (whitespace-only entries are ignored, and whitespace in nonblank keywords is significant).',
          ),
        award_type_codes: awardTypeCodesField(
          `Award type codes or group names (${AWARD_TYPE_GROUP_NAMES_LIST}; array or comma-separated string): ${AWARD_TYPE_GROUP_LIST}; groups may be mixed. When omitted, defaults to contracts (${DEFAULT_AWARD_TYPE_CODES.join(', ')}).`,
        ),
        ...AGENCY_FILTER_FIELDS,
        recipient_id: z.string().optional().describe(RECIPIENT_FILTER_DESCRIPTION),
        naics_codes: z
          .array(z.string())
          .optional()
          .describe(
            'NAICS codes: canonical 2, 4, or 6 digits; recognized ASCII integer aliases normalize whitespace, plus, leading zeros and digit underscores; unclassified spellings remain provider-validated',
          ),
        ...CODE_FILTER_FIELDS,
        ...CONTRACT_FILTER_FIELDS,
        ...AWARD_SCOPE_FILTER_FIELDS,
        recipient_name: ANALYTICS_RECIPIENT_NAME_FIELD,
        ...LOCATION_FILTER_FIELDS,
        ...amountFields('analytics'),
        date_type: analyticsDateType('time'),
        time_period_start: optionalIsoDate(
          'Start of the time window (YYYY-MM-DD), 2007-10-01 or later. Given alone, the window runs through today (UTC).',
        ),
        time_period_end: optionalIsoDate(
          'End of the time window (YYYY-MM-DD). Given alone, the window starts at 2007-10-01, the earliest searchable date.',
        ),
      })
      .strict()
      .optional()
      .describe(
        'Filters to scope the time-series aggregation. Defaults to contract awards when omitted.',
      ),
    subawards: z
      .boolean()
      .optional()
      .describe(
        "Aggregate subaward data instead of prime award data. Defaults to false (prime awards). Use filters.recipient_name to search subaward recipients; filters.recipient_id is rejected as subaward_recipient_id_unsupported in subaward mode. In subaward mode, filters.recipient_types matches the prime recipient's business categories (USAspending offers no sub-awardee business-category filter).",
      ),
  }),

  output: z.object({
    applied_subawards: z
      .boolean()
      .optional()
      .describe('Whether the explicitly requested subaward mode was applied.'),
    group: z.string().describe('Time grouping used'),
    results: z
      .array(
        z
          .object({
            time_period: z
              .object({
                fiscal_year: z.string().optional().describe('Fiscal year (e.g., 2024)'),
                quarter: z.string().optional().describe('Fiscal quarter (1–4)'),
                month: z
                  .string()
                  .optional()
                  .describe(
                    'Fiscal month: an ordinal within fiscal_year, 1–12, where 1 = October and 12 = September. Fiscal month 1 of FY2025 is October 2024 — not January.',
                  ),
              })
              .describe(
                'Time period for this row. Populated per the requested grouping: fiscal_year alone, fiscal_year + quarter, or fiscal_year + month.',
              ),
            aggregated_amount: z
              .number()
              .optional()
              .describe(
                'Period obligations in USD. Loan transactions contribute original subsidy cost, which can be negative.',
              ),
            contracts: z
              .number()
              .optional()
              .describe('Contract obligation amount in USD for this period'),
            grants: z
              .number()
              .optional()
              .describe('Grant obligation amount in USD for this period'),
            direct_payments: z
              .number()
              .optional()
              .describe('Direct payment obligation amount in USD for this period'),
            idvs: z
              .number()
              .optional()
              .describe(
                'IDV (Indefinite Delivery Vehicle) obligation amount in USD for this period',
              ),
            loans: z
              .number()
              .optional()
              .describe('Original loan subsidy cost in USD for this period, possibly negative'),
            other: z
              .number()
              .optional()
              .describe('Other financial assistance obligation amount in USD for this period'),
          })
          .describe(
            'Time period row with total obligations and optional award-type breakdowns, all restricted to applied_award_type_codes; an excluded category is not an agency-wide zero',
          ),
      )
      .describe('Time-series of obligation totals'),
    total_periods: z.number().describe('Number of time periods returned'),
  }),

  // Agent-facing context: time grouping, period count, and optional recovery notice for empty results.
  enrichment: {
    applied_recipient_id: z
      .string()
      .optional()
      .describe('Normalized recipient hash and level sent'),
    ...AWARD_SCOPE_FILTER_ENRICHMENT,
    applied_award_type_codes: z
      .string()
      .describe(
        'Effective award type codes sent (comma-separated); totals and every breakdown cover only these codes',
      ),
    applied_award_type_default: z
      .literal('contracts')
      .optional()
      .describe('Present only when omitted or empty codes select the contract default'),
    time_group: z.string().describe('Time grouping applied: fiscal_year, quarter, or month'),
    period_count: z.number().describe('Number of time periods returned'),
    applied_keywords: z.string().optional().describe('Keyword filters applied (comma-separated)'),
    ...AGENCY_FILTER_ENRICHMENT,
    applied_naics_codes: z
      .string()
      .optional()
      .describe('NAICS code filters applied (comma-separated)'),
    applied_assistance_listings: z
      .string()
      .optional()
      .describe('Assistance Listing numbers sent (comma-separated)'),
    applied_psc_codes: z
      .string()
      .optional()
      .describe('PSC codes sent, uppercased (comma-separated)'),
    applied_def_codes: z
      .string()
      .optional()
      .describe('DEF codes sent, uppercased (comma-separated)'),
    ...CONTRACT_FILTER_ENRICHMENT,
    applied_location: z
      .string()
      .optional()
      .describe(
        'Place of performance location sent, as normalized (e.g. country=USA, state=NM, county=049)',
      ),
    applied_recipient_location: z
      .string()
      .optional()
      .describe('Recipient location sent, as normalized (e.g. country=USA, state=WA)'),
    ...RANGE_ENRICHMENT,
    applied_time_period_start: z
      .string()
      .optional()
      .describe('Start of the time window sent (YYYY-MM-DD), including a filled-in start'),
    applied_time_period_end: z
      .string()
      .optional()
      .describe('End of the time window sent (YYYY-MM-DD), including a filled-in end'),
    notice: z
      .string()
      .optional()
      .describe(
        'Discloses loan measures, effective award-type and parent recipient attribution scope, prime-recipient matching when subawards is paired with recipient_types, composes any filled time-window bound, and names active code, contract, recipient, and location filters when no periods are returned.',
      ),
  },

  enrichmentTrailer: {
    notice: { render: (notice) => (notice ? `> ${escapeMarkdownInline(notice)}` : '') },
  },

  errors: [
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
      reason: 'subaward_recipient_id_unsupported',
      code: JsonRpcErrorCode.ValidationError,
      when: 'subawards is true and filters.recipient_id is active.',
      retryable: false,
      recovery:
        'Use filters.recipient_name to filter subaward recipients, or omit filters.recipient_id / set subawards to false.',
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
        'Narrow the filters — a shorter time_period or a coarser group — then retry the aggregation.',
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
      reason: 'subaward_date_type_unsupported',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A subaward request used new_awards_only.',
      retryable: false,
      recovery: 'Use action_date, omit date_type, or set subawards to false.',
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
      when: 'filters.assistance_listings was given while every code in filters.award_type_codes is a contract or IDV code, or award_type_codes was left at its contract default.',
      retryable: false,
      recovery:
        'Set filters.award_type_codes to include an assistance group — grants 02/03/04/05/F001/F002, direct payments 06/10/F006/F007, loans 07/08/F003/F004, or other assistance 09/11/-1/F005/F008/F009/F010 — alongside assistance_listings.',
    },
    {
      reason: 'psc_codes_type_mismatch',
      code: JsonRpcErrorCode.ValidationError,
      when: 'filters.psc_codes was given while every code in filters.award_type_codes is an assistance code.',
      retryable: false,
      recovery:
        'Add contracts A/B/C/D or IDVs IDV_A/IDV_B/IDV_B_A/IDV_B_B/IDV_B_C/IDV_C/IDV_D/IDV_E to filters.award_type_codes, or leave award_type_codes out to use the contract default.',
    },
    {
      reason: 'contract_filters_type_mismatch',
      code: JsonRpcErrorCode.ValidationError,
      when: 'filters.extent_competed_type_codes, filters.set_aside_type_codes, or filters.contract_pricing_type_codes was given while every code in filters.award_type_codes is an assistance code.',
      retryable: false,
      recovery:
        'Add contracts A/B/C/D or IDVs IDV_A/IDV_B/IDV_B_A/IDV_B_B/IDV_B_C/IDV_C/IDV_D/IDV_E to filters.award_type_codes, leave award_type_codes out to use the contract default, or drop the contract filters.',
    },
  ],

  async handler(input, ctx) {
    ctx.log.info('usaspending_spending_over_time', { group: input.group });
    const svc = getUSASpendingService();

    const supplied = normalizeAwardTypeCodes(input.filters?.award_type_codes);
    const awardTypeCodes = supplied ?? DEFAULT_AWARD_TYPE_CODES;
    const effective = normalizeEffectiveFilters(input.filters ?? {});
    if ('reason' in effective) throw ctx.fail(effective.reason, effective.message);
    if (input.subawards === true && effective.recipient_id) {
      throw ctx.fail(
        'subaward_recipient_id_unsupported',
        'filters.recipient_id is not supported when subawards is true. Use filters.recipient_name to search subaward recipients.',
      );
    }
    const located = resolveLocationFilters(input.filters ?? {});
    if (!located.ok) throw ctx.fail('invalid_location', located.message);
    const { locations } = located;
    const { filters, timePeriod, codes, contracts } = buildFilters({
      ...input.filters,
      keywords: effective.keywords,
      naics_codes: effective.naics_codes,
      recipient_id: effective.recipient_id,
      award_type_codes: awardTypeCodes,
    });
    applyLocationFilters(filters, locations);
    const scoped = resolveAwardScope(input.filters ?? {});
    if ('reason' in scoped) throw ctx.fail(scoped.reason, scoped.message);
    const awardScope = scoped.scope;
    const variantNotice = applyAwardScope(filters, awardScope, effective);
    const inverted = invertedRangeMessage(timePeriod, ANALYTICS_DATE_FIELDS);
    if (inverted) {
      throw ctx.fail('date_range_inverted', inverted);
    }
    // Upstream answers a start before the floor with an undeclared 422.
    const beforeFloor = floorViolationMessage(timePeriod);
    if (beforeFloor) {
      throw ctx.fail('date_before_earliest', beforeFloor);
    }
    const invalid = rangeError(input.filters, timePeriod);
    if (invalid) throw ctx.fail(invalid.reason, invalid.message);
    if (input.subawards && input.filters?.date_type === 'new_awards_only') {
      throw ctx.fail('subaward_date_type_unsupported', 'new_awards_only cannot filter subawards.');
    }
    /**
     * Upstream answers a code or contract filter no award type here can carry with $0 and no
     * message — the contract default included, so a lone assistance_listings fails.
     */
    const mismatch = analyticsTypeMismatch(
      codes,
      awardTypeCodes,
      'filters.award_type_codes',
      contracts,
    );
    const defaultNote = supplied
      ? ''
      : ' filters.award_type_codes defaults to contracts when omitted.';
    if (mismatch?.filter === 'assistance_listings') {
      throw ctx.fail('assistance_listings_type_mismatch', `${mismatch.message}${defaultNote}`);
    }
    if (mismatch?.filter === 'psc_codes') {
      throw ctx.fail('psc_codes_type_mismatch', mismatch.message);
    }
    if (mismatch?.filter === 'contract_filters') {
      throw ctx.fail('contract_filters_type_mismatch', mismatch.message);
    }
    const agencies = await resolveAgencyFilters(svc, input.filters, ctx);
    applyAgencyFilters(filters, agencies.names);
    const data = await svc.spendingOverTime(
      { group: input.group, filters, subawards: input.subawards ?? false },
      ctx,
    );

    const results = (data.results ?? []).map((r) => {
      const tp = r.time_period ?? {};
      return {
        time_period: {
          ...(tp.fiscal_year ? { fiscal_year: tp.fiscal_year } : {}),
          ...(tp.quarter ? { quarter: tp.quarter } : {}),
          ...(tp.month ? { month: tp.month } : {}),
        },
        ...(typeof r.aggregated_amount === 'number'
          ? { aggregated_amount: r.aggregated_amount }
          : {}),
        ...(typeof r.Contract_Obligations === 'number'
          ? { contracts: r.Contract_Obligations }
          : {}),
        ...(typeof r.Grant_Obligations === 'number' ? { grants: r.Grant_Obligations } : {}),
        ...(typeof r.Direct_Obligations === 'number'
          ? { direct_payments: r.Direct_Obligations }
          : {}),
        ...(typeof r.Idv_Obligations === 'number' ? { idvs: r.Idv_Obligations } : {}),
        ...(typeof r.Loan_Obligations === 'number' ? { loans: r.Loan_Obligations } : {}),
        ...(typeof r.Other_Obligations === 'number' ? { other: r.Other_Obligations } : {}),
      };
    });

    ctx.enrich({
      applied_award_type_codes: awardTypeCodes.join(', '),
      ...(!supplied ? { applied_award_type_default: 'contracts' as const } : {}),
      time_group: input.group,
      period_count: results.length,
      ...(effective.keywords?.length ? { applied_keywords: effective.keywords.join(', ') } : {}),
      ...agencyFilterEcho(agencies.names),
      ...(effective.recipient_id ? { applied_recipient_id: effective.recipient_id } : {}),
      ...(effective.naics_codes?.length
        ? { applied_naics_codes: effective.naics_codes.join(', ') }
        : {}),
      ...codeFilterEcho(codes),
      ...contractFilterEcho(contracts),
      ...awardScopeEcho(awardScope),
      ...locationFilterEcho(locations),
      ...rangeEcho(input.filters, timePeriod),
    });

    // enrich.notice is last-wins, so every notice source joins into one string.
    const notices = [
      loanMeasureNotice(filters, input.subawards ? 'subawards' : 'transactions'),
      ...agencies.notices,
      variantNotice,
      `Totals and every breakdown are restricted to award type codes ${awardTypeCodes.join(', ')}${!supplied ? ' (contract default)' : ''}; excluded categories are not agency-wide zero spending.`,
      filledBoundNotice(timePeriod, ANALYTICS_DATE_FIELDS),
      parentRecipientNotice(effective.recipient_id),
      subawardRecipientTypesNotice(input.subawards === true, awardScope.recipient_types),
    ];
    if (results.length === 0) notices.push(amountNotice(input.filters));
    if (results.length === 0) {
      const codeParts = [
        ...describeCodeFilters(codes),
        ...describeContractFilters(contracts),
        ...describeAgencyFilters(agencies.names),
      ];
      if (effective.recipient_id) codeParts.push(`recipient_id=${effective.recipient_id}`);
      codeParts.push(...describeAwardScope(awardScope));
      codeParts.push(...describeLocationFilters(locations));
      notices.push(
        `No spending data periods returned${codeParts.length ? ` for ${codeParts.join(', ')}` : ''}. Try a broader time period or remove keyword/agency filters to get more data points.`,
      );
    }
    const notice = notices.filter(Boolean).join(' ');
    if (notice) ctx.enrich.notice(notice);

    return {
      ...(input.subawards !== undefined ? { applied_subawards: input.subawards } : {}),
      group: input.group,
      results,
      total_periods: results.length,
    };
  },

  format: (result) => {
    const lines: string[] = [
      `## Spending Over Time (${escapeMarkdownInline(result.group)})`,
      ...(result.applied_subawards !== undefined
        ? [`**applied_subawards:** ${result.applied_subawards}`]
        : []),
      `**Periods:** ${escapeMarkdownInline(String(result.total_periods))}`,
    ];

    // Explain the FM token only when rows actually carry one, so the legend and
    // the rendering can never disagree.
    if (result.results.some((r) => r.time_period.month)) {
      lines.push(
        '',
        '_FM = fiscal month: an ordinal within the fiscal year, where FM1 = October and FM12 = September._',
      );
    }

    lines.push(
      '',
      '| Period | Fiscal Year | Total | Contracts | Grants | Direct Pmts | IDVs | Loans | Other |',
      '|:-------|:------------|:------|:----------|:-------|:------------|:-----|:------|:------|',
    );

    for (const r of result.results) {
      const tp = r.time_period;
      let period = tp.fiscal_year ?? '';
      if (tp.quarter) period += ` Q${tp.quarter}`;
      if (tp.month) period += ` FM${tp.month}`;
      const fy = tp.fiscal_year ?? 'N/A';
      const amt = r.aggregated_amount !== undefined ? formatCurrency(r.aggregated_amount) : 'N/A';
      const c = r.contracts !== undefined ? formatCurrency(r.contracts) : 'N/A';
      const g = r.grants !== undefined ? formatCurrency(r.grants) : 'N/A';
      const dp = r.direct_payments !== undefined ? formatCurrency(r.direct_payments) : 'N/A';
      const idv = r.idvs !== undefined ? formatCurrency(r.idvs) : 'N/A';
      const l = r.loans !== undefined ? formatCurrency(r.loans) : 'N/A';
      const o = r.other !== undefined ? formatCurrency(r.other) : 'N/A';
      lines.push(
        `| ${escapeMarkdownInline(period)} | ${escapeMarkdownInline(fy)} | ${amt} | ${c} | ${g} | ${dp} | ${idv} | ${l} | ${o} |`,
      );
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
