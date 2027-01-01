/**
 * @fileoverview Tool to search federal awards by keyword, award ID, recipient, agency, award type,
 * NAICS, Assistance Listing, PSC, or DEF code, contract competition, set-aside, or
 * pricing code, place of performance or recipient location, or date range.
 * @module mcp-server/tools/definitions/search-awards.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import {
  type AwardCounts,
  getUSASpendingService,
  type SubawardCountBucket,
} from '@/services/usaspending/usaspending-service.js';
import {
  AGENCY_FILTER_ENRICHMENT,
  AGENCY_FILTER_FIELDS,
  agencyFilterEcho,
  applyAgencyFilters,
  describeAgencyFilters,
  resolveAgencyFilters,
} from './agency-filters.js';
import { awardIdVariants } from './award-identifiers.js';
import {
  AWARD_SCOPE_FILTER_ENRICHMENT,
  AWARD_SCOPE_FILTER_FIELDS,
  applyAwardScope,
  awardScopeEcho,
  describeAwardScope,
  resolveAwardScope,
  subawardRecipientTypesNotice,
} from './award-scope-filters.js';
import { countLimit, LimitClampSchema, limitClampTrailer } from './count-limit.js';
import {
  ANALYTICS_DATE_FIELDS,
  AWARD_DATE_TYPE,
  blankableIsoDate,
  type DateFields,
  filledBoundNotice,
  floorViolationMessage,
  invertedRangeMessage,
  NO_DATE_FILTER_NOTICE,
  optionalIsoDate,
  resolveDateRange,
} from './dates.js';
import {
  ASSISTANCE_AWARD_TYPE_CODES,
  AWARD_TYPE_CODES,
  AWARD_TYPE_GROUP_LIST,
  AWARD_TYPE_GROUP_NAMES_LIST,
  amountFields,
  amountNotice,
  applyCodeFilters,
  applyContractFilters,
  applyLocationFilters,
  applyRanges,
  awardTypeCodesField,
  CODE_FILTER_FIELDS,
  CONTRACT_FILTER_ENRICHMENT,
  CONTRACT_FILTER_FIELDS,
  codeFilterEcho,
  contractFilterEcho,
  defaultAwardTypeCodesField,
  describeCodeFilters,
  describeContractFilters,
  describeLocationFilters,
  locationFilterEcho,
  NESTED_LOCATION_FILTER_FIELDS,
  nestedTwins,
  normalizeAwardTypeCodes,
  normalizeCodeFilters,
  normalizeContractFilters,
  normalizeEffectiveFilters,
  PROCUREMENT_AWARD_TYPE_CODES,
  RANGE_ENRICHMENT,
  rangeEcho,
  rangeError,
  resolveLocationFilters,
} from './filters.js';
import { formatCurrency } from './formatting.js';
import { LocationFilterSchema, resolveLocation } from './locations.js';
import { emptyPageNotice, resolveHasNext } from './pagination.js';
import {
  formatSubawardRow,
  readSubawardPage,
  SUBAWARD_COUNT_GRACE_MS,
  SUBAWARD_ROW_FIELDS,
  SUBAWARD_SORTS,
  subawardContinuation,
} from './subaward-search.js';
import {
  renderUnavailableSections,
  settleSection,
  settleWithinGrace,
  type UnavailableSection,
  unavailableNotice,
  unavailableSectionSchema,
} from './unavailable-sections.js';

/** Award search default fields — covers summary + chaining IDs. */
const AWARD_SEARCH_FIELDS = [
  'Award ID',
  'Recipient Name',
  'recipient_id',
  'Recipient UEI',
  'Award Amount',
  'Total Outlays',
  'Awarding Agency',
  'Awarding Sub Agency',
  'Award Type',
  'Contract Award Type',
  'Start Date',
  'End Date',
  'Description',
  'generated_internal_id',
  'Last Modified Date',
  'Funding Agency',
  'Primary Place of Performance',
  'Place of Performance State Code',
  'Place of Performance Country Code',
  'agency_slug',
];

/**
 * Loan-only fields. A loan row carries no Award Amount, Total Outlays, or
 * dates, and upstream sorts only by a field the request names, so a loan search
 * requests these on top of {@link AWARD_SEARCH_FIELDS}.
 */
const LOAN_FIELDS = ['Loan Value', 'Subsidy Cost', 'Issued Date'];

const CONTRACT_SORTS = [
  'Award Amount',
  'Total Outlays',
  'Start Date',
  'End Date',
  'Recipient Name',
  'Awarding Agency',
] as const;
const LOAN_SORTS = [
  'Loan Value',
  'Subsidy Cost',
  'Issued Date',
  'Recipient Name',
  'Awarding Agency',
] as const;

type AwardSort = (typeof CONTRACT_SORTS)[number] | (typeof LOAN_SORTS)[number];
const PRIME_SORTS = [
  ...new Set<AwardSort>(CONTRACT_SORTS).difference(new Set(LOAN_SORTS)),
  ...LOAN_SORTS,
];
/** USAspending references/def_codes/ groups. A filtered amount sums only the selected codes in its group. */
const INFRASTRUCTURE_CODES = ['Z', '1'];
const COVID_CODES = ['L', 'M', 'N', 'O', 'P', 'U', 'V'];
const INFRASTRUCTURE_FIELDS = ['Infrastructure Obligations', 'Infrastructure Outlays'] as const;
const COVID_FIELDS = ['COVID-19 Obligations', 'COVID-19 Outlays'] as const;
const SEARCH_SORTS = [
  ...new Set([...PRIME_SORTS, ...SUBAWARD_SORTS, ...INFRASTRUCTURE_FIELDS, ...COVID_FIELDS]),
];

interface AwardTypeGroup {
  codes: readonly string[];
  label: string;
  sorts: readonly AwardSort[];
}

/**
 * The award-type groups `search/spending_by_award/` accepts one at a time — the
 * partition its mixed-group 422 lists, F-codes and -1 included — and the sorts
 * each group's field mapping allows; upstream answers any other sort with a 400.
 * IDVs have no End Date; loans have no amount or date fields of the contract
 * kind and sort by their own. Labels follow USAspending's type names. The keys
 * are the buckets `search/spending_by_award_count/` reports, one per group.
 */
const AWARD_TYPE_GROUPS = {
  contracts: { label: 'contracts', codes: AWARD_TYPE_CODES.contracts, sorts: CONTRACT_SORTS },
  idvs: {
    label: 'IDVs',
    codes: AWARD_TYPE_CODES.idvs,
    sorts: CONTRACT_SORTS.filter((sort) => sort !== 'End Date'),
  },
  grants: { label: 'grants', codes: AWARD_TYPE_CODES.grants, sorts: CONTRACT_SORTS },
  direct_payments: {
    label: 'direct payments',
    codes: AWARD_TYPE_CODES.direct_payments,
    sorts: CONTRACT_SORTS,
  },
  loans: { label: 'loans', codes: AWARD_TYPE_CODES.loans, sorts: LOAN_SORTS },
  other: { label: 'other', codes: AWARD_TYPE_CODES.other, sorts: CONTRACT_SORTS },
} satisfies Record<keyof AwardCounts, AwardTypeGroup>;

type AwardTypeGroupName = keyof typeof AWARD_TYPE_GROUPS;

/** The group names in {@link AWARD_TYPE_GROUPS} order, which output and notices follow. */
const AWARD_TYPE_GROUP_NAMES = Object.keys(AWARD_TYPE_GROUPS) as AwardTypeGroupName[];

type AwardTypeGroupPartition =
  | { kind: 'single'; group: AwardTypeGroupName }
  | { kind: 'mixed'; byGroup: Map<AwardTypeGroupName, string[]> }
  | { kind: 'unknown' };

/**
 * Partitions normalized `award_type_codes` by prime award-type group:
 * - `'single'`: every code belongs to one known group
 * - `'mixed'`: every code is known, spanning two or more groups (refused pre-I/O in prime mode)
 * - `'unknown'`: at least one code is unrecognized (left for upstream unguessed, no counts sent)
 */
function partitionAwardTypeCodes(codes: readonly string[]): AwardTypeGroupPartition {
  const byGroup = new Map<AwardTypeGroupName, string[]>();
  for (const code of codes) {
    const name = AWARD_TYPE_GROUP_NAMES.find((group) =>
      AWARD_TYPE_GROUPS[group].codes.includes(code),
    );
    if (!name) return { kind: 'unknown' };
    const list = byGroup.get(name);
    if (list) list.push(code);
    else byGroup.set(name, [code]);
  }
  if (byGroup.size > 1) return { kind: 'mixed', byGroup };
  const [only] = byGroup.keys();
  return only ? { kind: 'single', group: only } : { kind: 'unknown' };
}

/** The flat `time_period` object's field paths, as messages name them. */
const FLAT_DATE_FIELDS = {
  start: 'time_period.start_date',
  end: 'time_period.end_date',
} as const satisfies DateFields;

/**
 * Page-number pagination on search/spending_by_award/ caps at a 50,000-result offset
 * (page × limit). Past that boundary the endpoint requires keyset (after-cursor)
 * pagination via last_record_sort_value + last_record_unique_id.
 */
const MAX_PAGE_OFFSET = 50_000;

/**
 * Result offset (page × limit) past which search/spending_by_award/ stops emitting
 * usable pagination metadata. From this offset on, every page still returns its full
 * rows but reports `hasNext: false` with `last_record_unique_id: null` and
 * `last_record_sort_value: "None"` — so page-number paging keeps working up to
 * MAX_PAGE_OFFSET while the keyset cursor becomes unobtainable. A caller who needs
 * the cursor must capture it before crossing this line.
 */
const CURSOR_WINDOW_OFFSET = 10_000;

/**
 * How long the count requests may run, measured from the start of the call: about
 * 2.5× the slowest cold total count measured (an 18-year all-contracts filter); warm
 * repeats answer in well under a second. Both counts share it. Past it a count is
 * aborted and its section reported unavailable, so a slow count never holds the
 * answer longer.
 */
const COUNT_DEADLINE_MS = 10_000;

/**
 * How long the group count may run past the later of the search and the total
 * count before it is cut and `matches_by_group` reported unavailable. On cold
 * queries the count across every group lags those two by under this on narrow
 * filters, but by several seconds on the widest date range, where waiting for it
 * under the shared deadline would more than double the call for a best-effort field.
 */
const GROUP_COUNT_GRACE_MS = 2_000;

/** search/spending_by_award/ answers a limit above 100 with a 422. */
const LIMIT = countLimit({ tool: 'usaspending_search_awards', default: 10, cap: 100 });

const UnavailableSectionSchema = unavailableSectionSchema(
  ['total', 'matches_by_group'],
  "total: page_metadata.total and totalCount, from the count sent with the search's filters. matches_by_group: matches_by_group, from the count sent without award_type_codes.",
);

/**
 * The other groups with matches, each with its count and the codes that search it.
 * Upstream applies every filter to every group, so a filter only some groups carry
 * (NAICS, PSC, the contract filters, assistance listings) zeroes the rest, and this
 * never points at a group the call's filters exclude.
 */
function otherGroupsNotice(selected: AwardTypeGroupName, matches: AwardCounts): string | undefined {
  const others = AWARD_TYPE_GROUP_NAMES.filter((name) => name !== selected && matches[name] > 0);
  if (others.length === 0) return;
  return `Other award-type groups match these filters: ${others.map((name) => `${name} ${matches[name].toLocaleString()} (award_type_codes ${AWARD_TYPE_GROUPS[name].codes.join(', ')})`).join(', ')}. Search one by setting award_type_codes to its codes.`;
}

/** Keep the requested split intact so callers can retry it without broadening their search. */
function remainingCodesNotice(name: AwardTypeGroupName, selected: readonly string[]) {
  const missing = AWARD_TYPE_GROUPS[name].codes.filter((code) => !selected.includes(code));
  return missing.length ? `The full ${name} group adds ${missing.join(', ')}.` : undefined;
}

/** Paging guidance before the 10,000-result offset where the cursor pair stops. */
const CURSOR_GUIDANCE = `More results may remain — request the next page, or chain last_record_sort_value + last_record_unique_id from page_metadata to page past the ${MAX_PAGE_OFFSET.toLocaleString()}-result page-number limit. The cursor pair stops being returned once page × limit reaches ${CURSOR_WINDOW_OFFSET.toLocaleString()}, so capture it before then; a short or empty page marks the true end.`;

/**
 * Paging guidance for a page-number page with rows past it and a known total.
 * The cursor guidance is kept only for matches page numbers cannot reach.
 */
function knownTotalGuidance(page: number, limit: number, total: number): string {
  const parts = [
    `${total.toLocaleString()} awards match; this page ends at result ${(page * limit).toLocaleString()}.`,
    (page + 1) * limit <= MAX_PAGE_OFFSET
      ? `Request page ${page + 1} for more.`
      : `The next page would pass the ${MAX_PAGE_OFFSET.toLocaleString()}-result page-number window.`,
  ];
  if (total > MAX_PAGE_OFFSET) {
    parts.push(
      `${(total - MAX_PAGE_OFFSET).toLocaleString()} of them lie past the ${MAX_PAGE_OFFSET.toLocaleString()}-result page-number window: reach them with last_record_sort_value + last_record_unique_id from page_metadata, returned only while page × limit stays under ${CURSOR_WINDOW_OFFSET.toLocaleString()}, so capture the pair before then — or narrow the filters.`,
    );
  }
  return parts.join(' ');
}

const AMOUNT_FIELDS = amountFields('award-search');

/**
 * Whole award identifiers (contract PIID, grant FAIN, or assistance URI),
 * declared flat and as a pointer twin in `filters`. Award-search-only.
 */
const AWARD_IDS_FIELD = {
  award_ids: z
    .array(z.string())
    .optional()
    .describe(
      'Filter by whole award identifiers (contract PIID, grant FAIN, or assistance URI). Each term is an exact, case-sensitive match. Any listed term can match. Blanks are ignored and surrounding whitespace is trimmed. PIID and Defense assistance layouts also include uppercase and compact uppercase variants alongside the original. In subaward mode, matches prime identifiers or subaward numbers. Some subaward numbers match only in lowercase even when displayed in uppercase.',
    ),
};

/** Trims award IDs and drops blank entries while preserving letter case; returns undefined when none remain. */
function normalizeAwardIds(ids: readonly string[] | undefined): string[] | undefined {
  if (!ids?.length) return undefined;
  const normalized = new Set<string>();
  for (const id of ids) {
    const value = id.trim();
    if (value) for (const variant of awardIdVariants(value)) normalized.add(variant);
  }
  return normalized.size ? [...normalized] : undefined;
}

const MULTI_KEYWORD_ERROR =
  'Top-level keyword accepts a single term; pass multiple keywords in filters.keywords.';

/** All-string array from a native array or trimmed JSON-encoded string array, else undefined. */
function parseStringArray(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    return value.every((item): item is string => typeof item === 'string') ? value : undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (
          Array.isArray(parsed) &&
          parsed.every((item): item is string => typeof item === 'string')
        ) {
          return parsed;
        }
      } catch {
        // Not valid JSON — preserve the literal string for free-text search.
      }
    }
  }
  return undefined;
}

/** Nonblank strings from an all-string array (or JSON-encoded string array), else undefined. */
function nonblankStrings(value: unknown): string[] | undefined {
  const strings = parseStringArray(value);
  return strings?.filter((item) => item.trim().length > 0);
}

/**
 * Unwraps single-term string arrays (and JSON-encoded string arrays) on top-level
 * `keyword` (including calls via the `keywords` alias) without trimming nonblank entries
 * (#147): empty or all-blank arrays become `undefined`, one nonblank entry unwraps
 * verbatim, and multi-entry arrays pass through as a string array to fail `z.string({ error })`.
 */
function preprocessKeyword(value: unknown): unknown {
  const nonblank = nonblankStrings(value);
  if (!nonblank) return value;
  if (nonblank.length === 0) return undefined;
  if (nonblank.length === 1) return nonblank[0];
  return nonblank;
}

export const searchAwardsTool = tool('usaspending_search_awards', {
  title: 'Search Federal Awards',
  description: `Search federal awards by keyword, award ID, recipient, agency, award type, federal account, recipient business type, NAICS code, assistance listing (CFDA) number, PSC, DEF code, extent competed, set-aside, contract pricing, location, or date range. Location filters by place of performance (location_filter, or filters.place_of_performance_location, which overrides it) or by where the recipient is based (filters.recipient_location). The contract filters extent_competed_type_codes, set_aside_type_codes, and contract_pricing_type_codes take the FPDS codes usaspending_get_award returns: 1–8 letters or digits, sent uppercased; an empty list is unset, several values match any of them, and an unknown code matches nothing. Only contracts and IDVs carry these codes, so a call whose award types include an assistance code is rejected as contract_filters_type_mismatch. Prime search returns ranked award summaries including recipient names, amounts, awarding agencies, and generated award IDs for use with usaspending_get_award; loan rows carry loan value, subsidy cost, and issue date in place of award amount and dates. Rows carry the recipient_id that opens usaspending_get_recipient, and the recipient UEI, when upstream has them; page_metadata.total counts every match for the call's filters and award_type_codes. Set subawards to true to search across primes by subaward recipient. Pass prime_award_generated_internal_id to usaspending_get_award or usaspending_get_award_subawards. Use page numbers for subawards and narrow the filters beyond the page-number window. Prime page numbers reach results up to a ${MAX_PAGE_OFFSET.toLocaleString()}-result offset (page × limit); past it, continue with last_record_sort_value and last_record_unique_id from page_metadata, which the upstream returns only while page × limit is under ${CURSOR_WINDOW_OFFSET.toLocaleString()}, so capture the pair before then. With both cursor fields supplied, page is ignored. Award types: A/B/C/D = contracts, IDV_A–IDV_E = IDVs, 02/03/04/05/F001/F002 = grants, 06/10/F006/F007 = direct payments, 07/08/F003/F004 = loans, 09/11/-1/F005/F008/F009/F010 = other assistance. Dates must be ISO 8601 (YYYY-MM-DD). Earliest data: 2007-10-01 via search API. DoD contracts have a 90-day publication lag.`,
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },
  inputAliases: {
    award_type: 'award_type_codes',
    keywords: 'keyword',
    recipient: 'recipient_name',
  },

  input: z.object({
    subawards: z
      .boolean()
      .optional()
      .describe(
        'Search across prime awards for subawards when true. Defaults to false (prime awards). In subaward mode, recipient_name matches the sub-awardee, recipient_types filters the prime recipient (USAspending offers no sub-awardee business-category filter), and only page-number pagination is supported.',
      ),
    keyword: z
      .preprocess(
        preprocessKeyword,
        z
          .string({
            error: (issue) => {
              const nonblank = nonblankStrings(issue.input);
              return nonblank && nonblank.length > 1 ? MULTI_KEYWORD_ERROR : undefined;
            },
          })
          .optional(),
      )
      .describe(
        'Full-text search across award descriptions, recipient names, and place names. Includes spelling variants and uppercase and compact uppercase forms of whole dashed PIIDs and Defense assistance numbers. Effective keywords need at least three characters without trimming. Blank (empty or whitespace-only) is unset.',
      ),
    ...AWARD_IDS_FIELD,
    award_type_codes: defaultAwardTypeCodesField(
      `Filter by award type codes or group names (${AWARD_TYPE_GROUP_NAMES_LIST}; array or comma-separated string). Defaults to contracts. Prime search accepts one group: ${AWARD_TYPE_GROUP_LIST}. Subaward search accepts any mix within procurement (contracts and IDVs) or within assistance (grants, direct payments, loans and other assistance).`,
    ),
    ...AGENCY_FILTER_FIELDS,
    recipient_name: z
      .string()
      .optional()
      .describe(
        'Filter by recipient name, UEI, or DUNS text (partial match). Includes name variants for punctuation, accents and repeated spaces. Matches the sub-awardee in subaward mode. A blank string is unset. This endpoint has no recipient_id filter — use usaspending_search_recipients to look up a recipient by name.',
      ),
    naics_codes: z
      .array(z.string())
      .optional()
      .describe(
        'NAICS codes: canonical 2, 4, or 6 digits; recognized ASCII integer aliases normalize whitespace, plus, leading zeros and digit underscores; unclassified spellings remain provider-validated. Use usaspending_autocomplete_filters type=naics to look up codes.',
      ),
    ...CODE_FILTER_FIELDS,
    ...AWARD_SCOPE_FILTER_FIELDS,
    ...CONTRACT_FILTER_FIELDS,
    ...AMOUNT_FIELDS,
    time_period: z
      .object({
        date_type: AWARD_DATE_TYPE.describe(
          'action_date tests the latest action, new_awards_only narrows the default to awards signed in range, and last_modified_date tests when the record changed. Requires at least one date bound. Subawards support action_date and last_modified_date only.',
        ),
        start_date: blankableIsoDate(
          'Start date in ISO 8601 format (YYYY-MM-DD); earliest valid: 2007-10-01. Blank ("") leaves the start open, filled with 2007-10-01.',
        ),
        end_date: blankableIsoDate(
          'End date in ISO 8601 format (YYYY-MM-DD). Blank ("") leaves the end open, filled with today (UTC).',
        ),
      })
      .strict()
      .optional()
      .describe(
        "By default, select awards signed by the end with a latest action on or after the start. Subawards default to their own action dates. Omit the range or leave both bounds blank to query USAspending's available coverage without a date filter. One blank end is filled and named in the notice.",
      ),
    location_filter: LocationFilterSchema,
    sort: z
      .enum(SEARCH_SORTS)
      .optional()
      .describe(
        `Sort field for results. Subaward sorts (default Sub-Award Amount): ${SUBAWARD_SORTS.join(', ')}. Prime loans sort by Loan Value, Subsidy Cost, Issued Date, Recipient Name, or Awarding Agency, defaulting to Loan Value. Other prime groups sort by Award Amount, Total Outlays, Start Date, End Date, Recipient Name, or Awarding Agency, defaulting to Award Amount. IDVs do not support End Date. All prime groups also support ${INFRASTRUCTURE_FIELDS.join(' or ')} when def_codes includes any of ${INFRASTRUCTURE_CODES.join(', ')}, and ${COVID_FIELDS.join(' or ')} for ${COVID_CODES.join(', ')}.`,
      ),
    order: z.enum(['asc', 'desc']).default('desc').describe('Sort direction'),
    limit: LIMIT.schema.describe('Awards per page. Default 10, at most 100 per call.'),
    page: z.number().int().min(1).default(1).describe('Page number (1-based).'),
    last_record_sort_value: z
      .string()
      .optional()
      .describe(
        'Keyset-pagination cursor: the last_record_sort_value from a prior response page_metadata. Provide together with last_record_unique_id.',
      ),
    last_record_unique_id: z
      .number()
      .int()
      .optional()
      .describe(
        'Keyset-pagination cursor: the last_record_unique_id from a prior response page_metadata. Provide together with last_record_sort_value.',
      ),
    filters: z
      .object({
        keywords: z
          .array(z.string())
          .optional()
          .describe('Same as the top-level keyword, as a list of terms.'),
        ...nestedTwins(AWARD_IDS_FIELD),
        ...nestedTwins(AMOUNT_FIELDS),
        date_type: AWARD_DATE_TYPE.describe('Same as the top-level time_period.date_type.'),
        award_type_codes: awardTypeCodesField('Same as the top-level award_type_codes.'),
        ...nestedTwins(AGENCY_FILTER_FIELDS),
        recipient_name: z.string().optional().describe('Same as the top-level recipient_name.'),
        naics_codes: z.array(z.string()).optional().describe('Same as the top-level naics_codes.'),
        ...nestedTwins(CODE_FILTER_FIELDS),
        ...nestedTwins(AWARD_SCOPE_FILTER_FIELDS),
        ...nestedTwins(CONTRACT_FILTER_FIELDS),
        ...NESTED_LOCATION_FILTER_FIELDS,
        time_period_start: optionalIsoDate('Same as the top-level time_period.start_date.'),
        time_period_end: optionalIsoDate('Same as the top-level time_period.end_date.'),
      })
      .strict()
      .optional()
      .describe(
        "Optional analytics-style filter object mirroring the shape the spending analytics tools accept, for reusing one filter set across tools. A nonempty value here wins over its top-level counterpart per field; an empty list, a blank string, or an all-blank location falls back to the top-level value. recipient_id is rejected — this endpoint silently ignores it; filter by recipient via recipient_name. award_ids is award search's alone; the analytics tools reject it.",
      ),
  }),

  output: z.object({
    applied_subawards: z
      .boolean()
      .optional()
      .describe('Whether the explicitly requested subaward mode was applied.'),
    results: z
      .array(
        z
          .object({
            award_id: z
              .string()
              .optional()
              .describe('Display award ID (piid, fain, or uri) — NOT the chaining ID'),
            generated_internal_id: z
              .string()
              .optional()
              .describe(
                'Generated unique award ID — pass to usaspending_get_award to fetch full details',
              ),
            recipient_name: z.string().optional().describe('Name of the award recipient'),
            recipient_id: z
              .string()
              .optional()
              .describe(
                'Recipient hash ID with its level suffix (-C, -R, or -P) — pass to usaspending_get_recipient for the profile. Absent when upstream has none, as on rows aggregated as MULTIPLE RECIPIENTS.',
              ),
            uei: z
              .string()
              .optional()
              .describe('Recipient Unique Entity Identifier. Absent when upstream has none.'),
            award_amount: z
              .number()
              .optional()
              .describe('Award amount in USD. For IDVs, covers the IDV record itself.'),
            total_outlays: z.number().optional().describe('Total outlays in USD'),
            infrastructure_obligations: z
              .number()
              .optional()
              .describe(
                'Agency account obligations in USD for selected infrastructure DEF codes. Can exceed the award amount.',
              ),
            infrastructure_outlays: z
              .number()
              .optional()
              .describe(
                'Agency account outlays in USD for selected infrastructure DEF codes. Can exceed the award amount.',
              ),
            covid19_obligations: z
              .number()
              .optional()
              .describe(
                'Agency account obligations in USD for selected COVID-19 DEF codes. Can exceed the award amount.',
              ),
            covid19_outlays: z
              .number()
              .optional()
              .describe(
                'Agency account outlays in USD for selected COVID-19 DEF codes. Can exceed the award amount.',
              ),
            loan_value: z
              .number()
              .optional()
              .describe('Face value of the loan in USD (loans only — they carry no award_amount)'),
            subsidy_cost: z
              .number()
              .optional()
              .describe(
                'Original subsidy cost of the loan in USD — the estimated long-term cost to the government (loans only)',
              ),
            issued_date: z
              .string()
              .optional()
              .describe(
                'Date the loan was issued (YYYY-MM-DD; loans only — they carry no start or end date)',
              ),
            awarding_agency: z.string().optional().describe('Name of the awarding agency'),
            awarding_sub_agency: z.string().optional().describe('Name of the awarding sub-agency'),
            agency_slug: z
              .string()
              .optional()
              .describe(
                'URL-friendly awarding-agency slug (e.g., national-aeronautics-and-space-administration) — pass to usaspending_get_agency as agency_slug. Absent when the agency has no profile page.',
              ),
            award_type: z.string().optional().describe('Award type description'),
            start_date: z.string().optional().describe('Award start date (YYYY-MM-DD)'),
            end_date: z.string().optional().describe('Award end date (YYYY-MM-DD)'),
            last_modified_date: z
              .string()
              .optional()
              .describe('Reported prime award record modification date (YYYY-MM-DD)'),
            last_date_to_order: z
              .string()
              .optional()
              .describe('Last date to place orders under the IDV (YYYY-MM-DD)'),
            description: z
              .string()
              .optional()
              .describe('Prime award or subaward description, according to search mode'),
            funding_agency: z.string().optional().describe('Name of the funding agency'),
            place_of_performance: z
              .object({
                city: z.string().optional().describe('City of performance'),
                state: z.string().optional().describe('State code of performance'),
                country: z.string().optional().describe('Country code of performance'),
              })
              .optional()
              .describe('Place of performance location'),
            ...SUBAWARD_ROW_FIELDS,
          })
          .describe('Award summary with amounts, agencies, and chaining IDs'),
      )
      .describe('Matching prime award or subaward summaries'),
    page_metadata: z
      .object({
        has_next: z
          .boolean()
          .describe(
            'Whether another page is available. Always false on the last reachable subaward page.',
          ),
        page: z.number().describe('Current page number'),
        limit: z.number().describe('Results per page'),
        total: z
          .number()
          .optional()
          .describe(
            'Prime awards or subawards matching every filter, award_type_codes included, across all pages. In prime mode, codes naming part of a group count only that part and matches_by_group can exceed it. When the count is unavailable, this field is omitted and unavailable_sections names total.',
          ),
        last_record_sort_value: z
          .string()
          .optional()
          .describe(
            'Keyset-pagination cursor for the next page — pass back as last_record_sort_value.',
          ),
        last_record_unique_id: z
          .number()
          .optional()
          .describe(
            'Keyset-pagination cursor for the next page — pass back as last_record_unique_id alongside last_record_sort_value.',
          ),
      })
      .describe(
        `Pagination metadata includes the page, limit, has_next, and total when known. Subawards use page numbers only. At the last reachable subaward page, has_next is false even when more matches exist. For prime awards with total known on page-number paging, has_next is true exactly when rows lie past this page. Without it — the count failed, or the page came by cursor — has_next is true on any full page, because the upstream's own next-page flag reads false on every page past a ${CURSOR_WINDOW_OFFSET.toLocaleString()}-result offset; an exactly-full final page then reports one page more than exists, and a short or empty page marks the end. The prime cursor pair is absent once page × limit reaches ${CURSOR_WINDOW_OFFSET.toLocaleString()}, where the upstream stops emitting it.`,
      ),
    matches_by_group: z
      .object({
        contracts: z.number().describe('Matching contracts.'),
        idvs: z.number().describe('Matching IDVs.'),
        grants: z.number().describe('Matching grants.'),
        direct_payments: z.number().describe('Matching direct payments.'),
        loans: z.number().describe('Matching loans.'),
        other: z.number().describe('Matching other assistance awards.'),
      })
      .optional()
      .describe(
        "Awards matching every filter but award_type_codes, per award-type group — what a search of another group would find. The selected group's entry counts the whole group, so it can exceed page_metadata.total when award_type_codes name part of it. A filter only some groups carry (naics_codes, psc_codes, the contract filters, assistance_listings) leaves the others at 0. Absent when award_type_codes is the only filter. Best-effort: absent when its count failed or ran more than 2 s past the search and the total count, which unavailable_sections then names.",
      ),
  }),

  // Agent-facing search context: applied filters, upstream API notices, and an optional
  // recovery notice for empty pages. Populated via ctx.enrich() so it reaches both
  // structuredContent and content[] without a format() entry.
  enrichment: {
    page: z.number().describe('Current page number returned'),
    has_next: z.boolean().describe('Same as page_metadata.has_next.'),
    truncated: z
      .boolean()
      .optional()
      .describe(
        'True when rows are known to lie past this page: page × limit is below the total, or the upstream reports a next page. Unlike has_next, a full page alone never sets it.',
      ),
    totalCount: z.number().optional().describe('Same as page_metadata.total.'),
    shown: z
      .number()
      .optional()
      .describe('Number of awards returned on this page, when truncated.'),
    cap: z
      .number()
      .optional()
      .describe('Per-page cap (limit) applied to this page, when truncated.'),
    upstream_messages: z
      .array(z.string())
      .optional()
      .describe(
        'Notices the USAspending API returned with this response — e.g. a supplied filter it ignored because this endpoint does not support it. Every successful response also carries a standing advisory that search covers 2007-10-01 onward; that advisory is boilerplate, not a verdict on the dates requested. Present whenever the API returns any messages.',
      ),
    applied_keyword: z.string().optional().describe('Keyword filter applied to this search'),
    applied_award_ids: z
      .string()
      .optional()
      .describe('Award IDs sent, including literal terms and any added variants, comma-separated'),
    ...AWARD_SCOPE_FILTER_ENRICHMENT,
    applied_award_type_codes: z.string().describe('Award type codes sent, comma-separated'),
    ...AGENCY_FILTER_ENRICHMENT,
    applied_naics_codes: z
      .string()
      .optional()
      .describe('NAICS codes filter applied (comma-separated)'),
    applied_assistance_listings: z
      .string()
      .optional()
      .describe('Assistance Listing numbers filter applied (comma-separated)'),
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
      .describe('Start of the date range sent (YYYY-MM-DD), including a filled-in start'),
    applied_time_period_end: z
      .string()
      .optional()
      .describe('End of the date range sent (YYYY-MM-DD), including a filled-in end'),
    unavailable_sections: z
      .array(UnavailableSectionSchema)
      .optional()
      .describe(
        `Present when a count request failed, was rejected, or ran past the ${COUNT_DEADLINE_MS / 1000}-second count deadline. The prime group count is also cut ${GROUP_COUNT_GRACE_MS / 1000} s after the search and total count finish; the subaward count is cut ${SUBAWARD_COUNT_GRACE_MS / 1000} s after the search finishes, or dropped if it contradicts the page. The rows on the page are unaffected. Absent when every count sent loaded consistently.`,
      ),
    limitClamp: LimitClampSchema,
    notice: z
      .string()
      .optional()
      .describe(
        'A reduced limit, how to page on, the use of available coverage without a date filter or any filled date bound, prime-recipient matching when subawards is paired with recipient_types, active filters on an empty page, other award-type groups with matches and their award_type_codes, and any section that failed to load. Absent when none applies.',
      ),
  },

  // upstream_messages is an array — supply a markdown renderer so the content[] trailer
  // shows a bullet list instead of a one-line JSON blob (structuredContent is unaffected).
  // The heading is emitted from inside render(): the trailer renderer treats render as a
  // full escape hatch and never consults a sibling `label`, so an unheaded bullet list
  // would otherwise sit unattributed between the surrounding `**key:** value` lines.
  enrichmentTrailer: {
    limitClamp: limitClampTrailer,
    notice: { render: (notice) => (notice ? `> ${escapeMarkdownInline(notice)}` : '') },
    unavailable_sections: { render: renderUnavailableSections },
    upstream_messages: {
      /**
       * The trailing empty element closes the bullet list with a blank line. The
       * framework joins trailer entries with a single `\n`, so without it the next
       * entry (`**applied_keyword:** …` and friends, which follow this key in the
       * enrichment insertion order) lands on the line directly after the last
       * bullet, where a strict markdown renderer reads it as a lazy continuation
       * of that bullet instead of its own line.
       */
      render: (msgs) =>
        ['**API notices:**', ...(msgs ?? []).map((m) => `- ${escapeMarkdownInline(m)}`), ''].join(
          '\n',
        ),
    },
  },

  errors: [
    {
      reason: 'subaward_cursor_unsupported',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A keyset cursor field was supplied in subaward mode.',
      retryable: false,
      recovery: 'Remove both cursor fields and use page numbers with the same limit and filters.',
    },
    {
      reason: 'subaward_page_window_exceeded',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A subaward page multiplied by the applied limit exceeds the page-number window.',
      retryable: false,
      recovery:
        'Request an earlier page at this limit, or narrow the filters to reach additional subawards.',
    },
    {
      reason: 'subaward_type_class_mismatch',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Subaward search mixes procurement and assistance award type codes.',
      retryable: false,
      recovery:
        'Send procurement codes or assistance codes in each search. Run one search per class to cover both.',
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
      reason: 'incomplete_cursor',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Only one of last_record_sort_value and last_record_unique_id was supplied.',
      retryable: false,
      recovery:
        'Provide both last_record_sort_value and last_record_unique_id from a prior page_metadata, or omit both to use page-number pagination.',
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
        'Narrow the search — a shorter time_period, fewer award_type_codes, or a smaller limit — then retry.',
    },
    {
      reason: 'pagination_limit_exceeded',
      code: JsonRpcErrorCode.ValidationError,
      when: 'page multiplied by limit exceeds the endpoint 50,000-result page window and no cursor was supplied.',
      retryable: false,
      recovery: `Continue past ${MAX_PAGE_OFFSET.toLocaleString()} results with keyset pagination, using a cursor taken from a page below a ${CURSOR_WINDOW_OFFSET.toLocaleString()}-result offset — that is where the endpoint stops emitting last_record_sort_value and last_record_unique_id. Re-page from within that window to obtain the pair.`,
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
      when: 'Both ends of the date range were supplied and the start date falls after the end date.',
      retryable: false,
      recovery: 'Swap the two dates so the start date is on or before the end date, then retry.',
    },
    {
      reason: 'mixed_award_type_groups',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Prime award search received known award_type_codes spanning more than one award-type group.',
      retryable: false,
      recovery:
        'Prime award search takes one group per call. Search each group separately using one group name or its codes.',
    },
    {
      reason: 'unsupported_sort',
      code: JsonRpcErrorCode.ValidationError,
      when: 'The sort is unavailable for the search mode, award type group or selected DEF codes.',
      retryable: false,
      recovery:
        'Re-request with one of the sorts the error lists for this award type group, or omit sort to use the group default (Loan Value for loans, Award Amount otherwise).',
    },
    {
      reason: 'assistance_listings_type_mismatch',
      code: JsonRpcErrorCode.ValidationError,
      when: 'assistance_listings was given while the award type codes include contract or IDV codes, or were left at the contract default.',
      retryable: false,
      recovery:
        'Set award_type_codes to one assistance group — grants 02/03/04/05/F001/F002, direct payments 06/10/F006/F007, loans 07/08/F003/F004, or other assistance 09/11/-1/F005/F008/F009/F010 — alongside assistance_listings.',
    },
    {
      reason: 'psc_codes_type_mismatch',
      code: JsonRpcErrorCode.ValidationError,
      when: 'psc_codes was given while the award type codes include assistance codes.',
      retryable: false,
      recovery:
        'Set award_type_codes to contracts A/B/C/D (the default) or IDVs IDV_A/IDV_B/IDV_B_A/IDV_B_B/IDV_B_C/IDV_C/IDV_D/IDV_E alongside psc_codes.',
    },
    {
      reason: 'contract_filters_type_mismatch',
      code: JsonRpcErrorCode.ValidationError,
      when: 'extent_competed_type_codes, set_aside_type_codes, or contract_pricing_type_codes was given while the award type codes include assistance codes.',
      retryable: false,
      recovery:
        'Set award_type_codes to contracts A/B/C/D (the default) or IDVs IDV_A/IDV_B/IDV_B_A/IDV_B_B/IDV_B_C/IDV_C/IDV_D/IDV_E, or drop extent_competed_type_codes, set_aside_type_codes, and contract_pricing_type_codes to search assistance awards.',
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
      when: 'location_filter, filters.place_of_performance_location, or filters.recipient_location names an unknown US state, a short county or district code without a state, a county or district under an armed-forces code, a county, district, or FIPS-number state under a non-USA country, a county and district together, or parts that name different states.',
      retryable: false,
      recovery:
        'Under USA (the default) or a US territory, send state as a postal code (NM) or 2-digit FIPS code (35). Send a short county or district code with its state, or a 5-digit state + county code (35049) or 4-digit state + district code (5307). Choose either county or district. Under another country, send its own 2-letter subdivision code and omit county and district.',
    },
  ],

  async handler(input, ctx) {
    // Every read below uses the applied limit, never input.limit.
    const { applied: limit, notice: clampNotice } = LIMIT.apply(ctx, 'limit', input.limit);
    ctx.log.info('usaspending_search_awards', {
      keyword: input.keyword,
      limit,
      page: input.page,
    });
    const svc = getUSASpendingService();

    // Keyset pagination: both cursor values must be supplied together, else the lone
    // value would be silently dropped. When present, the cursor supersedes `page`.
    // Blank sort values are treated as unset while nonblank values (including "None") stay verbatim.
    const lastRecordSortValue = input.last_record_sort_value?.trim()
      ? input.last_record_sort_value
      : undefined;
    const hasSortValue = lastRecordSortValue !== undefined;
    const hasUniqueId = input.last_record_unique_id !== undefined;
    if (input.subawards && (hasSortValue || hasUniqueId)) {
      throw ctx.fail(
        'subaward_cursor_unsupported',
        'Subaward search uses page numbers because multiple subawards can share the upstream cursor.',
      );
    }
    if (hasSortValue !== hasUniqueId) {
      throw ctx.fail(
        'incomplete_cursor',
        'Cursor pagination requires both last_record_sort_value and last_record_unique_id — provide both (from a prior page_metadata) or neither.',
      );
    }
    const usingCursor = hasSortValue && hasUniqueId;

    // Page-number pagination caps at a 50,000-result offset; fail fast with the cursor
    // recovery path instead of letting the upstream 422 bubble up unclassified.
    if (!usingCursor && input.page * limit > MAX_PAGE_OFFSET) {
      if (input.subawards) {
        throw ctx.fail(
          'subaward_page_window_exceeded',
          `Requested page ${input.page} at applied limit ${limit} exceeds the ${MAX_PAGE_OFFSET.toLocaleString()}-result subaward window. At this limit, the last reachable page is ${Math.floor(MAX_PAGE_OFFSET / limit)}.`,
        );
      }
      throw ctx.fail(
        'pagination_limit_exceeded',
        `${clampNotice ? `${clampNotice} ` : ''}Requested page ${input.page} at limit ${limit} exceeds this endpoint's ${MAX_PAGE_OFFSET.toLocaleString()}-result page-number window.`,
      );
    }

    /**
     * Merge the analytics-style `filters` object over the flat inputs (nested wins
     * per-field). The strict `filters` schema rejects recipient_id before this point:
     * search/spending_by_award/ silently ignores it (it comes back in the response
     * `messages` as unused).
     */
    const f = input.filters;
    const nestedKeywords = f?.keywords?.filter((keyword) => keyword.trim().length > 0);
    const mergedKeywords = nestedKeywords?.length
      ? nestedKeywords
      : input.keyword?.trim()
        ? [input.keyword]
        : undefined;
    const awardIds = normalizeAwardIds(f?.award_ids) ?? normalizeAwardIds(input.award_ids);
    const awardTypeCodes = normalizeAwardTypeCodes(f?.award_type_codes) ??
      normalizeAwardTypeCodes(input.award_type_codes) ?? [...AWARD_TYPE_CODES.contracts];
    let subawardBucket: SubawardCountBucket | undefined;
    if (input.subawards) {
      const procurement = awardTypeCodes.some((code) => PROCUREMENT_AWARD_TYPE_CODES.has(code));
      const assistance = awardTypeCodes.some((code) => ASSISTANCE_AWARD_TYPE_CODES.has(code));
      if (procurement && assistance) {
        throw ctx.fail(
          'subaward_type_class_mismatch',
          'Subaward search accepts one class of award type codes per call.',
        );
      }
      if (awardTypeCodes.every((code) => PROCUREMENT_AWARD_TYPE_CODES.has(code)))
        subawardBucket = 'subcontracts';
      if (awardTypeCodes.every((code) => ASSISTANCE_AWARD_TYPE_CODES.has(code)))
        subawardBucket = 'subgrants';
    }
    const recipientName = f?.recipient_name?.trim() ? f.recipient_name : input.recipient_name;
    const scoped = resolveAwardScope({
      federal_accounts: f?.federal_accounts?.length ? f.federal_accounts : input.federal_accounts,
      recipient_types: f?.recipient_types?.length ? f.recipient_types : input.recipient_types,
      recipient_name: recipientName,
    });
    if ('reason' in scoped) throw ctx.fail(scoped.reason, scoped.message);
    const { scope } = scoped;
    const nestedNaicsCodes = f?.naics_codes?.filter((code) => code.trim().length > 0);
    const mergedNaicsCodes = nestedNaicsCodes?.length ? nestedNaicsCodes : input.naics_codes;
    const effective = normalizeEffectiveFilters({
      keywords: mergedKeywords,
      naics_codes: mergedNaicsCodes,
    });
    if ('reason' in effective) {
      throw ctx.fail(
        effective.reason === 'invalid_keyword' ? 'invalid_keyword' : 'invalid_naics_code',
        effective.message,
      );
    }
    const keywords = effective.keywords;
    const naicsCodes = effective.naics_codes;
    // Both input paths (the flat time_period and the nested filters.time_period_*)
    // merge here, nested winning per bound; a blank reads as absent. A lone bound
    // is filled to a two-ended range, padded, so a half-blank flat pair is a lone
    // bound and a fully blank one is no range at all.
    const timePeriod = resolveDateRange(
      f?.time_period_start || input.time_period?.start_date,
      f?.time_period_end || input.time_period?.end_date,
    );
    // Messages name the path each bound came from. Only a lone bound is filled,
    // so the omitted field belongs to the same path as the one supplied.
    const dateFields: DateFields = {
      start: f?.time_period_start ? ANALYTICS_DATE_FIELDS.start : FLAT_DATE_FIELDS.start,
      end: f?.time_period_end ? ANALYTICS_DATE_FIELDS.end : FLAT_DATE_FIELDS.end,
    };
    const filledFields: DateFields =
      f?.time_period_start || f?.time_period_end ? ANALYTICS_DATE_FIELDS : FLAT_DATE_FIELDS;

    // Upstream ignores an inverted range here and returns rows outside it, so the
    // echo would claim a window that was never applied.
    const inverted = invertedRangeMessage(timePeriod, dateFields);
    if (inverted) {
      throw ctx.fail('date_range_inverted', inverted);
    }

    // Upstream rejects a start before the floor with its own 422; failing here
    // instead carries the declared reason and the bulk-download recovery.
    const beforeFloor = floorViolationMessage(timePeriod);
    if (beforeFloor) {
      throw ctx.fail('date_before_earliest', beforeFloor);
    }
    const ranges = {
      date_type: f?.date_type ?? input.time_period?.date_type,
      award_amount_min: f?.award_amount_min ?? input.award_amount_min,
      award_amount_max: f?.award_amount_max ?? input.award_amount_max,
    };
    const invalid = rangeError(ranges, timePeriod);
    if (invalid) throw ctx.fail(invalid.reason, invalid.message);
    if (input.subawards && ranges.date_type === 'new_awards_only') {
      throw ctx.fail('subaward_date_type_unsupported', 'new_awards_only cannot filter subawards.');
    }

    /**
     * Code filters merge like the rest, nested winning per field; PSC and DEF codes
     * are uppercased and an empty list is unset, since upstream 422s on either.
     */
    const codes = normalizeCodeFilters({
      assistance_listings: f?.assistance_listings?.length
        ? f.assistance_listings
        : input.assistance_listings,
      psc_codes: f?.psc_codes?.length ? f.psc_codes : input.psc_codes,
      def_codes: f?.def_codes?.length ? f.def_codes : input.def_codes,
    });
    const contractCodes = normalizeContractFilters({
      extent_competed_type_codes: f?.extent_competed_type_codes?.length
        ? f.extent_competed_type_codes
        : input.extent_competed_type_codes,
      set_aside_type_codes: f?.set_aside_type_codes?.length
        ? f.set_aside_type_codes
        : input.set_aside_type_codes,
      contract_pricing_type_codes: f?.contract_pricing_type_codes?.length
        ? f.contract_pricing_type_codes
        : input.contract_pricing_type_codes,
    });

    /**
     * Contracts and IDVs carry no listings, and assistance awards no PSC or
     * contract filter code: upstream answers each such pairing with 200, zero
     * rows, and no message, which reads as "no such awards" rather than a
     * mismatched filter.
     */
    if (
      codes.assistance_listings &&
      awardTypeCodes.some((code) => PROCUREMENT_AWARD_TYPE_CODES.has(code))
    ) {
      throw ctx.fail(
        'assistance_listings_type_mismatch',
        `assistance_listings match only assistance awards, but award_type_codes [${awardTypeCodes.join(', ')}] include contract or IDV codes, which carry no listings. award_type_codes defaults to contracts when omitted.`,
      );
    }
    if (codes.psc_codes && awardTypeCodes.some((code) => ASSISTANCE_AWARD_TYPE_CODES.has(code))) {
      throw ctx.fail(
        'psc_codes_type_mismatch',
        `psc_codes match only contracts and IDVs, but award_type_codes [${awardTypeCodes.join(', ')}] include assistance codes, which carry no PSC.`,
      );
    }
    const contractKeys = Object.keys(contractCodes);
    if (
      contractKeys.length > 0 &&
      awardTypeCodes.some((code) => ASSISTANCE_AWARD_TYPE_CODES.has(code))
    ) {
      throw ctx.fail(
        'contract_filters_type_mismatch',
        `${contractKeys.join(', ')} match only contracts and IDVs, but award_type_codes [${awardTypeCodes.join(', ')}] include assistance codes, which carry no competition, set-aside, or pricing codes.`,
      );
    }

    const partition = partitionAwardTypeCodes(awardTypeCodes);
    if (!input.subawards && partition.kind === 'mixed') {
      const groups = AWARD_TYPE_GROUP_NAMES.flatMap((name) => {
        const groupCodes = partition.byGroup.get(name);
        return groupCodes ? [{ name, codes: groupCodes }] : [];
      });
      const split = groups.map((g) => `${g.name} (${g.codes.join(', ')})`).join('; ');
      const hasLocation = (loc: z.infer<typeof LocationFilterSchema>) =>
        Boolean(loc && Object.values(loc).some((value) => Boolean(value?.trim())));
      const hasOtherFilters = Boolean(
        keywords?.length ||
          awardIds?.length ||
          ranges.award_amount_min !== undefined ||
          ranges.award_amount_max !== undefined ||
          scope.federal_accounts ||
          scope.recipient_types ||
          scope.recipient_name ||
          naicsCodes?.length ||
          codes.assistance_listings ||
          codes.psc_codes ||
          codes.def_codes ||
          contractKeys.length > 0 ||
          timePeriod ||
          f?.agency_name?.trim() ||
          input.agency_name?.trim() ||
          f?.funding_agency_name?.trim() ||
          input.funding_agency_name?.trim() ||
          hasLocation(f?.place_of_performance_location) ||
          hasLocation(f?.recipient_location) ||
          hasLocation(input.location_filter),
      );
      const hintParts = [
        `Prime award search takes one group per call. Search each separately: ${split}.`,
      ];
      for (const { name, codes } of groups) {
        const remaining = remainingCodesNotice(name, codes);
        if (remaining) hintParts.push(remaining);
      }
      if (hasOtherFilters) {
        hintParts.push(
          'A search of one group also reports matches_by_group, the match count in every group, when that count loads in time.',
        );
      }
      if (!awardIds?.length) {
        hintParts.push(
          'usaspending_spending_over_time accepts mixed groups and gives obligation totals across them, not award rows.',
        );
      }
      throw ctx.fail(
        'mixed_award_type_groups',
        `award_type_codes [${awardTypeCodes.join(', ')}] span multiple prime award-type groups (${groups.map((g) => g.name).join(', ')}), and prime search accepts one group per call.`,
        { recovery: { hint: hintParts.join(' ') } },
      );
    }

    // Upstream checks the sort against the group's field mapping and answers 400
    // outside it. Lists containing an unrecognized code skip the group sort check
    // and default to Award Amount so upstream's own 400/422 decides.
    const groupName = partition.kind === 'single' ? partition.group : undefined;
    const group: AwardTypeGroup | undefined = groupName ? AWARD_TYPE_GROUPS[groupName] : undefined;
    const isLoan = groupName === 'loans';
    const sort =
      input.sort ?? (input.subawards ? 'Sub-Award Amount' : isLoan ? 'Loan Value' : 'Award Amount');
    if (input.subawards && !SUBAWARD_SORTS.some((choice) => choice === sort)) {
      throw ctx.fail(
        'unsupported_sort',
        `Sort "${sort}" is not available for subawards. Supported sorts: ${SUBAWARD_SORTS.join(', ')}.`,
        {
          recovery: { hint: 'Choose a listed subaward sort or omit sort to use Sub-Award Amount.' },
        },
      );
    }
    const infrastructure = codes.def_codes?.some((code) => INFRASTRUCTURE_CODES.includes(code));
    const covid = codes.def_codes?.some((code) => COVID_CODES.includes(code));
    const shareFields = [
      ...(infrastructure ? INFRASTRUCTURE_FIELDS : []),
      ...(covid ? COVID_FIELDS : []),
    ];
    const supported = [...(group?.sorts ?? PRIME_SORTS), ...shareFields];
    if (!input.subawards && !supported.some((choice) => choice === sort)) {
      throw ctx.fail(
        'unsupported_sort',
        group
          ? `Sort "${sort}" is not available for ${group.label} (award_type_codes ${awardTypeCodes.join(', ')}). Supported sorts for ${group.label}: ${supported.join(', ')}.`
          : `Sort "${sort}" is unavailable with these filters. Omit sort to use Award Amount.`,
      );
    }

    /**
     * Upstream 422s on a missing country or a 5-digit county, and answers an empty
     * page for a FIPS-number state or a territory's ISO code, so each location is
     * normalized to the one shape it matches, or rejected naming its input path,
     * before the request. A nested place of performance wins over the flat
     * location_filter, which is then neither sent nor checked.
     */
    const located = resolveLocationFilters(f ?? {});
    if (!located.ok) throw ctx.fail('invalid_location', located.message);
    const { locations } = located;
    if (!locations.place_of_performance_location) {
      const flat = resolveLocation(input.location_filter);
      if (!flat.ok) throw ctx.fail('invalid_location', flat.message);
      if (flat.location) locations.place_of_performance_location = flat.location;
    }

    const filters: Record<string, unknown> = {};
    if (keywords?.length) filters.keywords = keywords;
    if (awardIds?.length) filters.award_ids = awardIds;
    filters.award_type_codes = awardTypeCodes;
    const names = {
      agency_name: f?.agency_name?.trim() || input.agency_name,
      funding_agency_name: f?.funding_agency_name?.trim() || input.funding_agency_name,
    };
    const agencies =
      names.agency_name || names.funding_agency_name
        ? await resolveAgencyFilters(svc, names, ctx)
        : { names, notices: [] };
    applyAgencyFilters(filters, agencies.names);
    const variantNotice = applyAwardScope(filters, scope, effective);
    if (naicsCodes?.length) {
      filters.naics_codes = { require: naicsCodes };
    }
    applyCodeFilters(filters, codes);
    applyContractFilters(filters, contractCodes);
    applyRanges(filters, timePeriod, ranges);
    applyLocationFilters(filters, locations);

    const filterEcho = {
      ...(keywords?.length ? { applied_keyword: keywords.join(', ') } : {}),
      ...(awardIds?.length ? { applied_award_ids: awardIds.join(', ') } : {}),
      ...awardScopeEcho(scope),
      applied_award_type_codes: awardTypeCodes.join(', '),
      ...agencyFilterEcho(agencies.names),
      ...(naicsCodes?.length ? { applied_naics_codes: naicsCodes.join(', ') } : {}),
      ...codeFilterEcho(codes),
      ...contractFilterEcho(contractCodes),
      ...locationFilterEcho(locations),
      ...rangeEcho(ranges, timePeriod),
    };
    const dateNotice = timePeriod
      ? filledBoundNotice(timePeriod, filledFields)
      : NO_DATE_FILTER_NOTICE;
    const describeFilters = () =>
      [
        ...(keywords?.length ? [`keyword="${keywords.join(', ')}"`] : []),
        ...(awardIds?.length ? [`award_ids=${awardIds.join(',')}`] : []),
        ...describeAwardScope(scope),
        ...describeAgencyFilters(agencies.names),
        ...describeCodeFilters(codes),
        ...describeContractFilters(contractCodes),
        ...describeLocationFilters(locations),
        `types=${awardTypeCodes.join(',')}`,
      ].join(', ');

    if (input.subawards) {
      const {
        results,
        page_metadata: rawPage,
        messages,
        unavailable,
        total,
      } = await readSubawardPage(
        svc,
        ctx,
        { filters, sort, order: input.order, limit, page: input.page },
        subawardBucket,
        COUNT_DEADLINE_MS,
      );
      const page = rawPage.page;
      const continuation = subawardContinuation(
        page,
        limit,
        MAX_PAGE_OFFSET,
        results.length,
        rawPage.hasNext,
        total,
      );
      const page_metadata = {
        page,
        limit,
        has_next: continuation.hasNext,
        ...(total !== undefined ? { total } : {}),
      };
      ctx.enrich({
        page,
        has_next: continuation.hasNext,
        ...(messages?.length ? { upstream_messages: messages } : {}),
        ...filterEcho,
      });
      if (total !== undefined) ctx.enrich.total(total);
      if (continuation.truncated) ctx.enrich.truncated({ shown: results.length, cap: limit });
      const notices = [
        clampNotice,
        ...agencies.notices,
        variantNotice,
        subawardRecipientTypesNotice(true, scope.recipient_types),
        continuation.guidance,
        dateNotice,
      ];
      if (results.length === 0) {
        notices.push(
          amountNotice(ranges),
          emptyPageNotice(page, limit, total, `No subawards match ${describeFilters()}.`),
        );
      }
      if (unavailable.length > 0) {
        ctx.enrich({ unavailable_sections: unavailable });
        notices.push(unavailableNotice(unavailable));
      }
      const notice = notices.filter(Boolean).join(' ');
      if (notice) ctx.enrich.notice(notice);
      return { results, page_metadata, applied_subawards: true };
    }

    const countDeadlineAt = Date.now() + COUNT_DEADLINE_MS;
    const fields = [...AWARD_SEARCH_FIELDS, ...shareFields];
    if (isLoan) fields.push(...LOAN_FIELDS);
    if (groupName === 'idvs') fields.push('Last Date to Order');
    const searchRequest = svc.searchAwards(
      {
        filters,
        fields,
        sort,
        order: input.order,
        limit,
        // page and cursor are mutually exclusive; omit page when paging by cursor.
        // Re-test both fields inline so exactOptionalPropertyTypes narrows away `undefined`.
        ...(lastRecordSortValue !== undefined && input.last_record_unique_id !== undefined
          ? {
              last_record_sort_value: lastRecordSortValue,
              last_record_unique_id: input.last_record_unique_id,
            }
          : { page: input.page }),
      },
      ctx,
    );
    /**
     * Two counts run beside the search as best-effort side reads, one attempt each
     * under the shared deadline, and only when every code resolves to one known
     * group: lists containing an unrecognized code skip both counts so upstream
     * decides alone. The total count gets the
     * very `filters` object the search sends, so every filter reaches both. The group
     * count gets those filters without award_type_codes, so upstream reports every
     * group's matches. It is a separate request, not the source of `total`, because a
     * count across every group runs slower on broad filters and a late one must not
     * cost the total; nor may it cost the call much time, so it is cut once it runs
     * GROUP_COUNT_GRACE_MS past the search and the total count. USAspending's count
     * rejects an empty `filters`, so with no filter beside the codes it is not sent.
     * Settled up front, so a count that rejects after a failed search is still
     * handled; the search is awaited alone, so its failure surfaces at once. Any
     * count still in flight when the handler leaves is aborted.
     */
    const { award_type_codes: _awardTypeCodes, ...groupFilters } = filters;
    const sideReads = new AbortController();
    const settle = <T>(count: Promise<T> | undefined) =>
      Promise.allSettled([count]).then(([leg]) => leg);
    const totalLeg = settle(
      groupName ? svc.countAwards(filters, ctx, countDeadlineAt, sideReads.signal) : undefined,
    );
    const groupLeg = settle(
      groupName && Object.keys(groupFilters).length > 0
        ? svc.countAwards(groupFilters, ctx, countDeadlineAt, sideReads.signal)
        : undefined,
    );
    let data: Awaited<typeof searchRequest>;
    let countResult: Awaited<typeof totalLeg>;
    let groupCountResult: Awaited<typeof groupLeg>;
    try {
      data = await searchRequest;
      countResult = await totalLeg;
      groupCountResult = await settleWithinGrace(
        groupLeg,
        GROUP_COUNT_GRACE_MS,
        `The count across award-type groups was still running ${GROUP_COUNT_GRACE_MS / 1000} s after the search and the total count finished, so it was cut.`,
      );
    } finally {
      sideReads.abort();
    }

    // A failed count leaves its field unknown and is disclosed; a caller abort rethrows.
    const unavailable: UnavailableSection<'total' | 'matches_by_group'>[] = [];
    const counts = settleSection(ctx, 'total', countResult, unavailable);
    const matchesByGroup = settleSection(ctx, 'matches_by_group', groupCountResult, unavailable);
    const total = groupName && counts ? counts[groupName] : undefined;

    const results = (data.results ?? []).map((r) => ({
      ...(r['Award ID'] ? { award_id: String(r['Award ID']) } : {}),
      ...(r.generated_internal_id
        ? { generated_internal_id: String(r.generated_internal_id) }
        : {}),
      ...(r['Recipient Name'] ? { recipient_name: String(r['Recipient Name']) } : {}),
      ...(r.recipient_id ? { recipient_id: r.recipient_id } : {}),
      ...(r['Recipient UEI'] ? { uei: r['Recipient UEI'] } : {}),
      ...(typeof r['Award Amount'] === 'number' ? { award_amount: r['Award Amount'] } : {}),
      ...(typeof r['Total Outlays'] === 'number' ? { total_outlays: r['Total Outlays'] } : {}),
      ...(infrastructure && typeof r['Infrastructure Obligations'] === 'number'
        ? { infrastructure_obligations: r['Infrastructure Obligations'] }
        : {}),
      ...(infrastructure && typeof r['Infrastructure Outlays'] === 'number'
        ? { infrastructure_outlays: r['Infrastructure Outlays'] }
        : {}),
      ...(covid && typeof r['COVID-19 Obligations'] === 'number'
        ? { covid19_obligations: r['COVID-19 Obligations'] }
        : {}),
      ...(covid && typeof r['COVID-19 Outlays'] === 'number'
        ? { covid19_outlays: r['COVID-19 Outlays'] }
        : {}),
      ...(typeof r['Loan Value'] === 'number' ? { loan_value: r['Loan Value'] } : {}),
      ...(typeof r['Subsidy Cost'] === 'number' ? { subsidy_cost: r['Subsidy Cost'] } : {}),
      ...(r['Issued Date'] ? { issued_date: String(r['Issued Date']) } : {}),
      ...(r['Awarding Agency'] ? { awarding_agency: String(r['Awarding Agency']) } : {}),
      ...(r['Awarding Sub Agency']
        ? { awarding_sub_agency: String(r['Awarding Sub Agency']) }
        : {}),
      ...(r.agency_slug ? { agency_slug: String(r.agency_slug) } : {}),
      ...(r['Award Type'] || r['Contract Award Type']
        ? { award_type: String(r['Award Type'] ?? r['Contract Award Type']) }
        : {}),
      ...(r['Start Date'] ? { start_date: String(r['Start Date']) } : {}),
      ...(r['End Date'] ? { end_date: String(r['End Date']) } : {}),
      ...(r['Last Modified Date']
        ? { last_modified_date: r['Last Modified Date'].slice(0, 10) }
        : {}),
      ...(groupName === 'idvs' && r['Last Date to Order']
        ? { last_date_to_order: r['Last Date to Order'].slice(0, 10) }
        : {}),
      ...(r.Description ? { description: String(r.Description) } : {}),
      ...(r['Funding Agency'] ? { funding_agency: String(r['Funding Agency']) } : {}),
      ...(r['Primary Place of Performance']?.city_name ||
      r['Place of Performance State Code'] ||
      r['Place of Performance Country Code']
        ? {
            place_of_performance: {
              ...(r['Primary Place of Performance']?.city_name
                ? { city: r['Primary Place of Performance'].city_name }
                : {}),
              ...(r['Place of Performance State Code']
                ? { state: String(r['Place of Performance State Code']) }
                : {}),
              ...(r['Place of Performance Country Code']
                ? { country: String(r['Place of Performance Country Code']) }
                : {}),
            },
          }
        : {}),
    }));

    const pageMeta = data.page_metadata ?? {};
    const page = pageMeta.page ?? input.page;
    /**
     * A known total settles continuation on page-number paging: rows remain exactly
     * when this page ends before the total. Without one — the count failed, or the
     * page came by cursor, whose absolute offset is unknown — page fullness stands
     * in, since past a 10,000-result offset upstream reports hasNext: false on every
     * full page and forwarding the flag would strand the matches behind it.
     */
    const pagedTotal = usingCursor ? undefined : total;
    const hasNext =
      pagedTotal !== undefined
        ? page * limit < pagedTotal || pageMeta.hasNext === true
        : resolveHasNext(pageMeta.hasNext, results.length, limit);
    // The keyset cursor is usable only on interior pages. On the final page the upstream
    // returns last_record_unique_id: null and last_record_sort_value: "None" (a stringified
    // Python None) — a bare `!== undefined` forwards that null and crashes the z.number()
    // output schema on any search that reaches its last page, including a routine empty
    // result (#39). Emit the pair only when a next page exists and both values are genuinely
    // usable; the inlined type guards also narrow the values for exactOptionalPropertyTypes.
    const sortCursor = pageMeta.last_record_sort_value;
    const uniqueCursor = pageMeta.last_record_unique_id;
    const page_metadata = {
      has_next: hasNext,
      page,
      limit,
      ...(total !== undefined ? { total } : {}),
      ...(hasNext &&
      typeof sortCursor === 'string' &&
      sortCursor !== 'None' &&
      typeof uniqueCursor === 'number'
        ? { last_record_sort_value: sortCursor, last_record_unique_id: uniqueCursor }
        : {}),
    };

    ctx.enrich({
      page: page_metadata.page,
      has_next: page_metadata.has_next,
      ...(data.messages?.length ? { upstream_messages: data.messages } : {}),
      ...filterEcho,
    });

    if (total !== undefined) ctx.enrich.total(total);

    // enrich.notice is last-wins, and enrich.truncated writes the notice too, so
    // every notice source joins into one string written at the end.
    const notices: (string | undefined)[] = [clampNotice, ...agencies.notices, variantNotice];

    /**
     * The truncated/shown/cap disclosure needs evidence that rows exist past this
     * page: the known total, or the upstream hasNext. Without a total, an exactly-full
     * final page and every page past the CURSOR_WINDOW_OFFSET (where hasNext is always
     * false) carry the paging notice alone.
     */
    if (hasNext) {
      const guidance =
        pagedTotal !== undefined ? knownTotalGuidance(page, limit, pagedTotal) : CURSOR_GUIDANCE;
      if (pagedTotal !== undefined || pageMeta.hasNext) {
        ctx.enrich.truncated({ shown: results.length, cap: limit, guidance });
      }
      notices.push(guidance);
    }
    notices.push(dateNotice);

    if (results.length === 0) {
      notices.push(amountNotice(ranges));
      const agencyParts = describeAgencyFilters(agencies.names);
      const filterText = describeFilters();
      notices.push(
        pagedTotal !== undefined
          ? emptyPageNotice(page, limit, pagedTotal, `No awards match ${filterText}.`)
          : `Page ${page} returned no awards for ${filterText}.${total !== undefined ? ` The API reports ${total.toLocaleString()} matching awards across all pages.` : ' The total match count is unavailable, so an empty page does not establish zero matches.'}`,
      );
      if (pagedTotal !== undefined && pagedTotal > 0) {
        if (scope.recipient_name)
          notices.push(`Recipient filter: recipient_name="${scope.recipient_name}".`);
        if (agencyParts.length) notices.push(`Agency filters: ${agencyParts.join(', ')}.`);
      }
    }
    if (groupName && matchesByGroup) {
      if (total !== undefined && matchesByGroup[groupName] > total) {
        notices.push(remainingCodesNotice(groupName, awardTypeCodes));
      }
      notices.push(otherGroupsNotice(groupName, matchesByGroup));
    }
    if (unavailable.length > 0) {
      ctx.enrich({ unavailable_sections: unavailable });
      notices.push(unavailableNotice(unavailable));
    }
    const notice = notices.filter(Boolean).join(' ');
    if (notice) ctx.enrich.notice(notice);

    return {
      results,
      page_metadata,
      ...(input.subawards === false ? { applied_subawards: false } : {}),
      ...(matchesByGroup ? { matches_by_group: matchesByGroup } : {}),
    };
  },

  format: (result) => {
    const subawards = result.applied_subawards === true;
    const lines: string[] = [
      subawards ? '## Federal Subaward Search Results' : '## Federal Award Search Results',
    ];
    if (result.applied_subawards !== undefined) {
      lines.push(`\n**applied_subawards:** ${result.applied_subawards}`);
    }
    const { total } = result.page_metadata;
    lines.push(
      `\n**Results:** ${result.results.length} | **Page:** ${result.page_metadata.page}${total !== undefined ? ` | **Total matches:** ${total.toLocaleString()}` : ''} | **Per page:** ${result.page_metadata.limit} | **Has next:** ${result.page_metadata.has_next ? 'Yes' : 'No'}`,
    );
    const groups = result.matches_by_group;
    if (groups) {
      lines.push(
        `\n**Matches by award-type group:** ${AWARD_TYPE_GROUP_NAMES.map((name) => `${name} ${groups[name].toLocaleString()}`).join(' | ')}`,
      );
    }
    for (const r of result.results) {
      lines.push('');
      lines.push(
        `### ${escapeMarkdownInline(r.recipient_name ?? r.subaward_id ?? r.award_id ?? r.generated_internal_id ?? 'Unknown')}`,
      );
      lines.push(...formatSubawardRow(r));
      if (r.award_id) lines.push(`**Award ID:** ${escapeMarkdownInline(r.award_id)}`);
      if (r.generated_internal_id)
        lines.push(
          `**Chain ID (for get_award):** ${escapeMarkdownInline(r.generated_internal_id)}`,
        );
      if (r.recipient_id)
        lines.push(`**Recipient ID (for get_recipient):** ${escapeMarkdownInline(r.recipient_id)}`);
      if (r.uei) lines.push(`**UEI:** ${escapeMarkdownInline(r.uei)}`);
      if (r.agency_slug)
        lines.push(`**Agency Slug (for get_agency):** ${escapeMarkdownInline(r.agency_slug)}`);
      if (typeof r.award_amount === 'number')
        lines.push(`**Amount:** ${formatCurrency(r.award_amount)}`);
      if (typeof r.total_outlays === 'number')
        lines.push(`**Outlays:** ${formatCurrency(r.total_outlays)}`);
      if (r.infrastructure_obligations !== undefined)
        lines.push(
          `**Infrastructure Obligations:** ${formatCurrency(r.infrastructure_obligations)}`,
        );
      if (r.infrastructure_outlays !== undefined)
        lines.push(`**Infrastructure Outlays:** ${formatCurrency(r.infrastructure_outlays)}`);
      if (r.covid19_obligations !== undefined)
        lines.push(`**COVID-19 Obligations:** ${formatCurrency(r.covid19_obligations)}`);
      if (r.covid19_outlays !== undefined)
        lines.push(`**COVID-19 Outlays:** ${formatCurrency(r.covid19_outlays)}`);
      if (typeof r.loan_value === 'number')
        lines.push(`**Loan Value:** ${formatCurrency(r.loan_value)}`);
      if (typeof r.subsidy_cost === 'number')
        lines.push(`**Subsidy Cost:** ${formatCurrency(r.subsidy_cost)}`);
      if (r.issued_date) lines.push(`**Issued:** ${escapeMarkdownInline(r.issued_date)}`);
      if (r.last_modified_date)
        lines.push(`**Last modified:** ${escapeMarkdownInline(r.last_modified_date)}`);
      if (r.last_date_to_order)
        lines.push(`**Last date to order:** ${escapeMarkdownInline(r.last_date_to_order)}`);
      if (r.award_type) lines.push(`**Type:** ${escapeMarkdownInline(r.award_type)}`);
      if (r.awarding_agency)
        lines.push(
          `**Awarding Agency:** ${escapeMarkdownInline(r.awarding_agency)}${r.awarding_sub_agency ? ` / ${escapeMarkdownInline(r.awarding_sub_agency)}` : ''}`,
        );
      if (r.funding_agency)
        lines.push(`**Funding Agency:** ${escapeMarkdownInline(r.funding_agency)}`);
      if (r.start_date || r.end_date)
        lines.push(
          `**Period:** ${escapeMarkdownInline(r.start_date ?? 'N/A')} → ${escapeMarkdownInline(r.end_date ?? 'N/A')}`,
        );
      if (r.description) lines.push(`**Description:** ${escapeMarkdownInline(r.description)}`);
      if (r.place_of_performance) {
        const pop = r.place_of_performance;
        lines.push(
          `**Place of Performance:** ${escapeMarkdownInline([pop.city, pop.state, pop.country].filter(Boolean).join(', '))}`,
        );
      }
    }
    if (result.page_metadata.has_next) {
      if (
        result.page_metadata.last_record_sort_value !== undefined &&
        result.page_metadata.last_record_unique_id !== undefined
      ) {
        lines.push(
          '',
          `**Next-page cursor:** last_record_sort_value=${escapeMarkdownInline(result.page_metadata.last_record_sort_value)}, last_record_unique_id=${escapeMarkdownInline(String(result.page_metadata.last_record_unique_id))} — pass both to page past the ${MAX_PAGE_OFFSET.toLocaleString()}-result limit.`,
        );
      } else if (!subawards) {
        // The cursor is withheld both past the CURSOR_WINDOW_OFFSET boundary and on a
        // final page (the "None"/null sentinels), so this branch must not attribute its
        // absence to the boundary — it fires on any exactly-full last page too. And at
        // the MAX_PAGE_OFFSET cap there is no next page to direct to: the handler's own
        // pagination_limit_exceeded guard rejects it.
        const nextPage = result.page_metadata.page + 1;
        const beyond =
          total !== undefined
            ? ` — ${(total - result.page_metadata.page * result.page_metadata.limit).toLocaleString()} matching awards lie past it`
            : '';
        lines.push(
          '',
          nextPage * result.page_metadata.limit > MAX_PAGE_OFFSET
            ? `**No further pages reachable:** this page sits at the ${MAX_PAGE_OFFSET.toLocaleString()}-result page-number cap and no keyset cursor was returned, so nothing beyond it can be read${beyond}. Narrow the filters to bring the result set inside the window.`
            : `**Next page:** request page ${nextPage}. No keyset cursor was returned for this page — the endpoint withholds the pair on a final page and on every page past a ${CURSOR_WINDOW_OFFSET.toLocaleString()}-result offset, so continue by page number; a short or empty page marks the true end.`,
        );
      }
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
