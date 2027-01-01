/**
 * @fileoverview Aggregate federal spending by country, state, county or congressional district.
 * @module mcp-server/tools/definitions/spending-by-geography.tool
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
import { countInput } from './count-limit.js';
import {
  ANALYTICS_DATE_FIELDS,
  analyticsDateType,
  filledBoundNotice,
  floorViolationMessage,
  invertedRangeMessage,
  NO_DATE_FILTER_NOTICE,
  optionalIsoDate,
} from './dates.js';
import {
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
  normalizeEffectiveFilters,
  parentRecipientNotice,
  RANGE_ENRICHMENT,
  RECIPIENT_FILTER_DESCRIPTION,
  rangeEcho,
  rangeError,
  resolveLocationFilters,
} from './filters.js';
import { formatCurrency } from './formatting.js';
import { cumulativeMeasureNotice, loanMeasureNotice } from './spending-measures.js';

/** Common filter fields for spending analytics tools */
const SpendingFiltersSchema = z
  .object({
    keywords: z
      .array(z.string())
      .optional()
      .describe(
        'Full-text keyword filters, including spelling variants and compact forms of whole dashed PIIDs and Defense assistance numbers. Each effective term needs at least three characters (whitespace-only entries are ignored, and whitespace in nonblank keywords is significant).',
      ),
    award_type_codes: awardTypeCodesField(
      `Award type codes or group names (${AWARD_TYPE_GROUP_NAMES_LIST}; array or comma-separated string): ${AWARD_TYPE_GROUP_LIST}. Groups may be mixed here. Omit to aggregate every type.`,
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
    date_type: analyticsDateType('geography'),
    time_period_start: optionalIsoDate(
      'Start of time period (YYYY-MM-DD), 2007-10-01 or later. Given alone, the period runs through today (UTC).',
    ),
    time_period_end: optionalIsoDate(
      'End of time period (YYYY-MM-DD). Given alone, the period starts at 2007-10-01, the earliest searchable date.',
    ),
  })
  .strict()
  .optional()
  .describe(
    "Optional filters to scope the spending aggregation. With neither date bound, results use USAspending's available coverage without a date filter.",
  );

/**
 * Every award type code `search/spending_by_geography/` accepts, minus the `no intersection`
 * sentinel. Sent when the caller supplies no filters at all: the endpoint answers HTTP 500 to an
 * empty `filters` object, and narrowing the default to contracts (A/B/C/D) would drop grants,
 * direct payments, loans, and insurance — roughly 85% of total federal obligations — without
 * telling the caller. The full set keeps "no filter" meaning "everything".
 */
const ALL_AWARD_TYPE_CODES = [
  'A',
  'B',
  'C',
  'D',
  'IDV_A',
  'IDV_B',
  'IDV_B_A',
  'IDV_B_B',
  'IDV_B_C',
  'IDV_C',
  'IDV_D',
  'IDV_E',
  '02',
  '03',
  '04',
  '05',
  '06',
  '07',
  '08',
  '09',
  '10',
  '11',
  'F001',
  'F002',
  'F003',
  'F004',
  'F005',
  'F006',
  'F007',
  'F008',
  'F009',
  'F010',
  '-1',
] as const;

/** The `shape_code` form each layer returns, and so the form `shape_codes` selects by. */
const SHAPE_CODE_FORM = {
  country: 'a 3-character alphanumeric country code ("UKR" or "AX2")',
  state: 'a 2-letter postal code ("NY")',
  county: 'a 5-digit state + county FIPS code ("36117")',
  district: 'a 4-digit state FIPS + district number ("3623")',
} as const;

export const spendingByGeographyTool = tool('usaspending_spending_by_geography', {
  title: 'Spending by Geography',
  description:
    'Aggregate federal spending by country, state, county or congressional district. Useful for per-capita analysis, regional comparisons, and mapping federal investment patterns. Filter by keyword, award type, agency, recipient, NAICS code, Assistance Listing, PSC, DEF code, extent competed, set-aside, contract pricing, place of performance or recipient location, or date range. The contract filters extent_competed_type_codes, set_aside_type_codes, and contract_pricing_type_codes take the FPDS codes usaspending_get_award returns: 1–8 letters or digits, sent uppercased; an empty list is unset, several values match any of them, and an unknown code matches nothing. Only contracts and IDVs carry these codes, so a call whose award types are all assistance codes is rejected as contract_filters_type_mismatch. scope picks the location results are grouped by, separately from the location filters: the counties of one state are geo_layer county with filters.place_of_performance_location set to that state and scope place_of_performance. Areas are ranked by obligation and capped at limit; to retrieve specific areas, including ones ranked past the cap, list their codes in shape_codes — a 3-character country code, a 2-letter postal code for state, a 5-digit state + county FIPS code for county, or a 4-digit state FIPS + district number for district — NOT place names. Resolve a country, state, county, or district name to its code with usaspending_autocomplete_filters type=location. Chain per-capita results with Census population data for meaningful comparisons.',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },

  input: z.object({
    spending_level: z
      .enum(['transactions', 'awards'])
      .optional()
      .describe(
        'transactions (default) sums obligations for matching actions. awards returns whole-award obligations and outlays to date and cannot be paired with subawards. Dates then select awards, by default signed by the end with latest action on or after the start.',
      ),
    scope: z
      .enum(['place_of_performance', 'recipient_location'])
      .describe(
        'Which location to aggregate by: place_of_performance (where work is done) or recipient_location (where the recipient is based)',
      ),
    geo_layer: z
      .enum(['state', 'county', 'district', 'country'])
      .describe(
        'Geographic granularity: country (worldwide), state (states, DC, and territories), county (county-level), or district (congressional district)',
      ),
    filters: SpendingFiltersSchema,
    limit: countInput()
      .default(50)
      .describe(
        'Maximum geographic areas to return, ranked by aggregated_amount descending. Default 50, no maximum. The upstream endpoint is not paginated — it returns every matching area in one response — so this caps client-side. A nationwide county query matches over 3,000 areas; raise limit to see them all, or use shape_codes to retrieve one ranked past the cap.',
      ),
    shape_codes: z
      .array(
        z
          .string()
          .regex(/^(?:[A-Za-z]{2}|[A-Za-z0-9]{3}|\d{4,5})$/)
          .describe(
            'One area code: 3-character alphanumeric country code (e.g. "UKR", "AX2"), 2-letter postal code (e.g. "NY"), 5-digit county FIPS (e.g. "36117"), or 4-digit district code (e.g. "3623")',
          ),
      )
      .min(1)
      .max(500)
      .optional()
      .describe(
        'Return only these areas (1–500 codes), in the shape_code form this tool returns for geo_layer: 3-character alphanumeric country code ("UKR" or "AX2"), 2-letter postal code for state ("NY"), 5-digit state + county FIPS for county ("36117" is Wayne County, NY), or 4-digit state FIPS + 2-digit district number for district ("3623" is NY-23, "5600" is Wyoming\'s at-large seat). usaspending_autocomplete_filters type=location resolves a country, state, county, or district name to its code. Selection runs over every area the filters matched, so it reaches areas ranked past limit; selected areas stay ranked by aggregated_amount and capped at limit. A code that matches no area is named in the notice.',
      ),
    subawards: z
      .boolean()
      .optional()
      .describe(
        "Include subaward data instead of prime award data. Defaults to false (prime awards). Use filters.recipient_name to search subaward recipients; filters.recipient_id is rejected as subaward_recipient_id_unsupported in subaward mode. In subaward mode, filters.recipient_types matches the prime recipient's business categories (USAspending offers no sub-awardee business-category filter).",
      ),
  }),

  output: z.object({
    applied_subawards: z
      .boolean()
      .optional()
      .describe('Whether the explicitly requested subaward mode was applied.'),
    scope: z.string().describe('Location scope used for aggregation'),
    geo_layer: z.string().describe('Geographic granularity used'),
    results: z
      .array(
        z
          .object({
            shape_code: z
              .string()
              .optional()
              .describe(
                'Area code, the form shape_codes takes: 3 alphanumeric characters (country), 2-letter postal code (state), 5-digit state + county FIPS (county), or 4-digit state FIPS + district number (district). Absent on the row for spending with no recorded location.',
              ),
            display_name: z
              .string()
              .optional()
              .describe('Human-readable name for the geographic area'),
            aggregated_amount: z
              .number()
              .optional()
              .describe(
                'Area obligations in USD. Loan transactions contribute original subsidy cost, which can be negative.',
              ),
            total_outlays: z
              .number()
              .optional()
              .describe('Cumulative outlays in USD on matching whole awards, when reported'),
            population: z
              .number()
              .optional()
              .describe('Population of the geographic area (when available)'),
            per_capita: z
              .number()
              .optional()
              .describe('Per-capita obligation amount in USD (aggregated_amount / population)'),
          })
          .describe('Geographic area with spending totals and optional per-capita data'),
      )
      .describe('Spending totals by geographic area'),
    total: z.number().describe('Number of geographic areas returned'),
    total_areas_available: z
      .number()
      .describe(
        'Number of geographic areas the filters matched, before shape_codes selection and limit were applied',
      ),
  }),

  // Agent-facing context: scope, layer, count, the applied filters, disclosure of the
  // no-filter award-type default, the client-side cap, and a recovery notice for empty results.
  enrichment: {
    applied_spending_level: z
      .enum(['transactions', 'awards', 'subawards'])
      .describe('Basis of the geography amounts, including subaward mode'),
    applied_award_type_codes: z
      .string()
      .optional()
      .describe('Award type codes sent, comma-separated'),
    applied_recipient_id: z
      .string()
      .optional()
      .describe('Normalized recipient hash and level sent'),
    ...AWARD_SCOPE_FILTER_ENRICHMENT,
    applied_scope: z
      .string()
      .describe('Location scope applied: place_of_performance or recipient_location'),
    applied_geo_layer: z
      .string()
      .describe('Geographic granularity applied: country, state, county or district'),
    area_count: z.number().describe('Number of geographic areas returned'),
    applied_shape_codes: z
      .string()
      .optional()
      .describe(
        'Area codes listed in shape_codes, letters uppercased and duplicates removed (comma-separated)',
      ),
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
      .describe('Start of the time period sent (YYYY-MM-DD), including a filled-in start'),
    applied_time_period_end: z
      .string()
      .optional()
      .describe('End of the time period sent (YYYY-MM-DD), including a filled-in end'),
    applied_award_type_default: z
      .string()
      .optional()
      .describe(
        'Disclosure that no filters were supplied, so award_type_codes defaulted to the complete set. Absent when the caller supplied at least one filter.',
      ),
    truncated: z.boolean().optional().describe('True when the area list was capped at limit.'),
    shown: z.number().optional().describe('Number of geographic areas returned.'),
    cap: z.number().optional().describe('The limit that was applied.'),
    truncationCeiling: z
      .number()
      .optional()
      .describe(
        'Obligation amount of the lowest-ranked area shown — an upper bound on omitted ones.',
      ),
    notice: z
      .string()
      .optional()
      .describe(
        'Discloses loan measures, cumulative amounts, paging, unmatched shape_codes, the use of available coverage without a date filter or any filled date bound, parent recipient attribution scope, and prime-recipient matching when subawards is paired with recipient_types. On empty results, names active scope filters and how to broaden them.',
      ),
  },

  enrichmentTrailer: {
    notice: { render: (notice) => (notice ? `> ${escapeMarkdownInline(notice)}` : '') },
  },

  errors: [
    {
      reason: 'incompatible_spending_level',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Whole-award amounts were requested with subawards enabled.',
      recovery: 'Set subawards to false or use spending_level transactions for subaward amounts.',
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
        'Narrow the filters — a shorter time_period or a coarser geo_layer — then retry the aggregation.',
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
    ctx.log.info('usaspending_spending_by_geography', {
      scope: input.scope,
      geo_layer: input.geo_layer,
    });
    const svc = getUSASpendingService();

    if (input.subawards && input.spending_level === 'awards') {
      throw ctx.fail(
        'incompatible_spending_level',
        'Whole-award totals cannot describe subawards.',
      );
    }
    const level = input.subawards ? 'subawards' : (input.spending_level ?? 'transactions');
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
    // Upstream answers a code or contract filter no award type here can carry with $0 and no message.
    const mismatch = analyticsTypeMismatch(
      codes,
      filters.award_type_codes,
      'filters.award_type_codes',
      contracts,
    );
    if (mismatch?.filter === 'assistance_listings') {
      throw ctx.fail('assistance_listings_type_mismatch', mismatch.message);
    }
    if (mismatch?.filter === 'psc_codes') {
      throw ctx.fail('psc_codes_type_mismatch', mismatch.message);
    }
    if (mismatch?.filter === 'contract_filters') {
      throw ctx.fail('contract_filters_type_mismatch', mismatch.message);
    }
    const agencies = await resolveAgencyFilters(svc, input.filters, ctx);
    applyAgencyFilters(filters, agencies.names);
    // The endpoint answers HTTP 500 to `filters: {}`; any one populated key satisfies it.
    const defaultedAwardTypes = Object.keys(filters).length === 0;
    if (defaultedAwardTypes) filters.award_type_codes = ALL_AWARD_TYPE_CODES;

    const data = await svc.spendingByGeography(
      {
        scope: input.scope,
        geo_layer: input.geo_layer,
        filters,
        subawards: input.subawards ?? false,
        ...(input.spending_level && { spending_level: input.spending_level }),
      },
      ctx,
    );

    const areas = (data.results ?? []).map((r) => ({
      ...(r.shape_code ? { shape_code: r.shape_code } : {}),
      ...(r.display_name ? { display_name: r.display_name } : {}),
      ...(typeof r.aggregated_amount === 'number'
        ? { aggregated_amount: r.aggregated_amount }
        : {}),
      ...(level === 'awards' && typeof r.total_outlays === 'number'
        ? { total_outlays: r.total_outlays }
        : {}),
      ...(typeof r.population === 'number' ? { population: r.population } : {}),
      ...(typeof r.per_capita === 'number' ? { per_capita: r.per_capita } : {}),
    }));
    // Upstream returns every matching area in one unordered page — rank before capping so the
    // head answers "which areas got the most" and the omitted tail is bounded by the last row.
    areas.sort((a, b) => (b.aggregated_amount ?? 0) - (a.aggregated_amount ?? 0));
    /**
     * Selection runs over the whole aggregate already in hand. Upstream's geo_layer_filters
     * runs after the same full aggregation, so it would save no upstream work.
     */
    const wanted =
      input.shape_codes && new Set(input.shape_codes.map((code) => code.toUpperCase()));
    const selected = wanted
      ? areas.filter((a) => a.shape_code !== undefined && wanted.has(a.shape_code))
      : areas;
    const results = selected.slice(0, input.limit);
    const matchedCodes = new Set(selected.map((a) => a.shape_code));
    const unmatched = wanted ? [...wanted].filter((code) => !matchedCodes.has(code)) : [];

    ctx.enrich({
      applied_spending_level: level,
      applied_scope: input.scope,
      applied_geo_layer: input.geo_layer,
      area_count: results.length,
      ...(wanted ? { applied_shape_codes: [...wanted].join(', ') } : {}),
      ...(effective.keywords?.length ? { applied_keywords: effective.keywords.join(', ') } : {}),
      ...agencyFilterEcho(agencies.names),
      ...(effective.recipient_id ? { applied_recipient_id: effective.recipient_id } : {}),
      ...(filters.award_type_codes
        ? { applied_award_type_codes: filters.award_type_codes.join(', ') }
        : {}),
      ...(effective.naics_codes?.length
        ? { applied_naics_codes: effective.naics_codes.join(', ') }
        : {}),
      ...codeFilterEcho(codes),
      ...contractFilterEcho(contracts),
      ...awardScopeEcho(awardScope),
      ...locationFilterEcho(locations),
      ...rangeEcho(input.filters, timePeriod),
      ...(defaultedAwardTypes
        ? {
            applied_award_type_default:
              'No filters were supplied, so award_type_codes defaulted to the complete set — contracts, IDVs, grants, direct payments, loans, insurance, other financial assistance, and unspecified. The endpoint rejects an empty filter set.',
          }
        : {}),
    });

    // enrich.notice is last-wins, and enrich.truncated writes the notice too, so
    // every notice source joins into one string written after both.
    const notices: (string | undefined)[] = [...agencies.notices, variantNotice];
    if (selected.length > results.length) {
      const ceiling = results.at(-1)?.aggregated_amount;
      const guidance = wanted
        ? `Showing the ${results.length} highest-obligation of the ${selected.length} selected areas. Raise limit to ${selected.length} to see every selected area.`
        : `Showing the ${results.length} highest-obligation areas of ${areas.length}. Raise limit to ${areas.length} to see every area, list an omitted area's code in shape_codes, or narrow with agency_name, keywords, or a coarser geo_layer to reach the rest.`;
      ctx.enrich.truncated({
        shown: results.length,
        cap: input.limit,
        ...(typeof ceiling === 'number' ? { ceiling } : {}),
        guidance,
      });
      notices.push(guidance);
    }
    if (unmatched.length > 0) {
      notices.push(
        `shape_codes ${unmatched.join(', ')} matched no ${input.geo_layer} area for these filters. A ${input.geo_layer} code is ${SHAPE_CODE_FORM[input.geo_layer]}, and an area with no spending under the filters is not listed.`,
      );
    }
    notices.push(
      cumulativeMeasureNotice(level),
      loanMeasureNotice(filters, level),
      timePeriod ? filledBoundNotice(timePeriod, ANALYTICS_DATE_FIELDS) : NO_DATE_FILTER_NOTICE,
      parentRecipientNotice(effective.recipient_id),
      subawardRecipientTypesNotice(input.subawards === true, awardScope.recipient_types),
    );
    if (results.length === 0) notices.push(amountNotice(input.filters));
    if (areas.length === 0) {
      const codeParts = [
        ...describeCodeFilters(codes),
        ...describeContractFilters(contracts),
        ...describeAgencyFilters(agencies.names),
      ];
      if (effective.recipient_id) codeParts.push(`recipient_id=${effective.recipient_id}`);
      codeParts.push(...describeAwardScope(awardScope));
      codeParts.push(...describeLocationFilters(locations));
      notices.push(
        `No spending data matched the filters${codeParts.length ? ` (${codeParts.join(', ')})` : ''} for the selected geography. ` +
          'Try broader filters, a different scope (place_of_performance vs recipient_location), or remove the time period constraint.',
      );
    }
    const notice = notices.filter(Boolean).join(' ');
    if (notice) ctx.enrich.notice(notice);

    return {
      ...(input.subawards !== undefined ? { applied_subawards: input.subawards } : {}),
      scope: input.scope,
      geo_layer: input.geo_layer,
      results,
      total: results.length,
      total_areas_available: areas.length,
    };
  },

  format: (result) => {
    const outlays = result.results.some((r) => r.total_outlays !== undefined);
    const lines: string[] = [
      `## Federal Spending by Geography`,
      ...(result.applied_subawards !== undefined
        ? [`**applied_subawards:** ${result.applied_subawards}`]
        : []),
      `**Scope:** ${escapeMarkdownInline(result.scope)} | **Layer:** ${escapeMarkdownInline(result.geo_layer)} | **Areas:** ${result.total} of ${escapeMarkdownInline(String(result.total_areas_available))} matched`,
      '',
      `| Area | Code | ${result.applied_subawards ? 'Subawards' : 'Obligation'} |${outlays ? ' Outlays |' : ''} Population | Per Capita |`,
      `|:-----|:-----|:-----------|${outlays ? ':--------|' : ''}:-----------|:-----------|`,
    ];
    for (const r of result.results) {
      const label =
        !r.shape_code && result.geo_layer === 'country'
          ? 'Unattributed (no recorded country)'
          : (r.display_name ?? 'N/A');
      const outlay = outlays
        ? ` ${r.total_outlays !== undefined ? formatCurrency(r.total_outlays) : 'N/A'} |`
        : '';
      const amt = r.aggregated_amount !== undefined ? formatCurrency(r.aggregated_amount) : 'N/A';
      const pop = r.population !== undefined ? r.population.toLocaleString() : 'N/A';
      const perCap = r.per_capita !== undefined ? formatCurrency(r.per_capita) : 'N/A';
      lines.push(
        `| ${escapeMarkdownInline(label)} | ${escapeMarkdownInline(r.shape_code ?? 'N/A')} | ${amt} |${outlay} ${pop} | ${perCap} |`,
      );
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
