/**
 * @fileoverview Shared filter builder for USAspending analytics endpoints, and the
 * program, product/service, emergency-funding, contract competition/set-aside/pricing,
 * and place-of-performance and recipient location filters shared by
 * `usaspending_search_awards` and the three spending analytics tools.
 * @module mcp-server/tools/definitions/filters
 */

import { z } from '@cyanheads/mcp-ts-core';
import { type AgencyFilters, applyAgencyFilters } from './agency-filters.js';
import { keywordIdVariants } from './award-identifiers.js';
import { type AWARD_DATE_TYPE, type DateRange, resolveDateRange } from './dates.js';
import {
  describeLocation,
  LocationFilterSchema,
  locationFilterTwin,
  resolveLocation,
  type SentLocation,
} from './locations.js';
import { textVariants } from './text-variants.js';

const PARENT_RECIPIENT_SCOPE =
  'A -P recipient ID covers awards USAspending attributes to that parent. Historical parent attribution can vary. For the entity’s own awards, use the returned -C ID for awards recorded with a parent or the returned -R ID for awards recorded without one. Check both when usaspending_search_recipients returns both. Use returned IDs directly.';

/** Describe the recipient hash and the attribution role it selects. */
export const RECIPIENT_FILTER_DESCRIPTION = `recipient_id from usaspending_search_recipients: hexadecimal 8-4-4-4-12 hash plus -P, -C, or -R, case-insensitive. The hash is sent lowercase and the suffix uppercase; blank is unset. ${PARENT_RECIPIENT_SCOPE}`;

/** Disclose the attribution scope of an effective, normalized parent ID. */
export function parentRecipientNotice(recipientId: string | undefined): string | undefined {
  return recipientId?.endsWith('-P') ? PARENT_RECIPIENT_SCOPE : undefined;
}

/** The award page endpoint requires integers. Analytics and transaction rows accept cents. */
export function amountFields(scope: 'award-search' | 'analytics' | 'prime') {
  const bound = (scope === 'award-search' ? z.int() : z.number()).optional();
  const unit = scope === 'award-search' ? 'whole USD' : 'USD';
  const subaward =
    scope === 'prime' ? '' : ' In subaward mode this tests each subaward’s own amount.';
  return {
    award_amount_min: bound.describe(
      `Inclusive minimum in ${unit} for the current total award obligation, or total subsidy cost for a loan. This selects whole awards independently of individual transaction amounts.${subaward}`,
    ),
    award_amount_max: bound.describe(
      `Inclusive maximum in ${unit} on the same basis as award_amount_min. Either bound can be used alone. Zero and negative bounds are valid.`,
    ),
  };
}

type RangeInput = {
  date_type?: z.infer<typeof AWARD_DATE_TYPE>;
  award_amount_min?: number | undefined;
  award_amount_max?: number | undefined;
};

/** Shared echo fields for explicit choices. Defaults stay absent. */
export const RANGE_ENRICHMENT = {
  applied_date_type: z
    .string()
    .optional()
    .describe('Explicit date basis sent with the time period'),
  applied_award_amount_min: z.number().optional().describe('Inclusive lower bound sent in USD'),
  applied_award_amount_max: z.number().optional().describe('Inclusive upper bound sent in USD'),
};

/** Validate after per-field precedence and date filling, before any directory lookup. */
export function rangeError(input: RangeInput | undefined, period: DateRange | undefined) {
  if (input?.date_type && !period)
    return {
      reason: 'date_type_requires_range',
      message: 'date_type needs at least one nonblank date bound.',
    } as const;
  const min = input?.award_amount_min;
  const max = input?.award_amount_max;
  if (min !== undefined && max !== undefined && min > max)
    return {
      reason: 'award_amount_range_inverted',
      message: `award_amount_min (${min}) exceeds award_amount_max (${max}).`,
    } as const;
  return;
}

/** Send a single inclusive band, preserving zero on either side. */
export function applyRanges(
  filters: Record<string, unknown>,
  period: DateRange | undefined,
  input: RangeInput,
) {
  // `filled` belongs in the response notice only.
  if (period)
    filters.time_period = [
      {
        start_date: period.start_date,
        end_date: period.end_date,
        ...(input.date_type ? { date_type: input.date_type } : {}),
      },
    ];
  const { award_amount_min: min, award_amount_max: max } = input;
  if (min !== undefined || max !== undefined)
    filters.award_amounts = [
      {
        ...(min !== undefined ? { lower_bound: min } : {}),
        ...(max !== undefined ? { upper_bound: max } : {}),
      },
    ];
}

/** Keep the date and amount echoes aligned with the effective range inputs. */
export function rangeEcho(input: RangeInput | undefined, period: DateRange | undefined) {
  return {
    ...(input?.date_type ? { applied_date_type: input.date_type } : {}),
    ...(input?.award_amount_min !== undefined
      ? { applied_award_amount_min: input.award_amount_min }
      : {}),
    ...(input?.award_amount_max !== undefined
      ? { applied_award_amount_max: input.award_amount_max }
      : {}),
    ...(period
      ? { applied_time_period_start: period.start_date, applied_time_period_end: period.end_date }
      : {}),
  };
}

/** Separate from page guidance so exhausted and unknown-total pages keep their bounds too. */
export function amountNotice(input: RangeInput | undefined): string | undefined {
  const parts: string[] = [];
  if (input?.award_amount_min !== undefined)
    parts.push(`award_amount_min=${input.award_amount_min}`);
  if (input?.award_amount_max !== undefined)
    parts.push(`award_amount_max=${input.award_amount_max}`);
  return parts.length ? `Applied ${parts.join(', ')} (USD).` : undefined;
}

/** Values selected after merge precedence, before an upstream request. */
interface EffectiveFilters {
  keywords?: string[] | undefined;
  naics_codes?: string[] | undefined;
  recipient_id?: string | undefined;
}

/** Normalize recognized integer aliases; leave Python-only grammar to the provider. */
export function normalizeEffectiveFilters(
  f: EffectiveFilters,
):
  | (EffectiveFilters & { keywordNotice?: string })
  | { reason: 'invalid_keyword' | 'invalid_naics_code' | 'invalid_recipient_id'; message: string } {
  const keywords = f.keywords?.filter((keyword) => keyword.trim().length > 0);
  if (keywords?.some((keyword) => keyword.length < 3))
    return {
      reason: 'invalid_keyword',
      message:
        'Effective keywords must contain at least three characters; whitespace-only entries are ignored, and whitespace in nonblank keywords is significant.',
    };
  const expanded = new Set<string>();
  let added = false;
  for (const term of keywords ?? []) {
    for (const spelling of textVariants(term)) {
      if (spelling.length < 3) continue;
      for (const variant of keywordIdVariants(spelling)) {
        expanded.add(variant);
        added ||= variant !== term;
      }
    }
  }
  const naics: string[] = [];
  for (const raw of f.naics_codes ?? []) {
    const text = raw.trim();
    if (text.length === 0) continue;
    let digits = '';
    let recognized = true;
    let previousDigit = false;
    let alphabetic = true;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      const digit = c >= 48 && c <= 57;
      alphabetic &&= (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
      if (digit) digits += text[i];
      else if (
        !(i === 0 && c === 43) &&
        !(
          c === 95 &&
          previousDigit &&
          i + 1 < text.length &&
          text.charCodeAt(i + 1) >= 48 &&
          text.charCodeAt(i + 1) <= 57
        )
      )
        recognized = false;
      previousDigit = digit;
    }
    recognized &&= previousDigit;
    let canonical = raw;
    if (recognized) {
      let start = 0;
      while (start < digits.length - 1 && digits[start] === '0') start++;
      canonical = digits.slice(start);
    }
    if (alphabetic || (recognized && ![2, 4, 6].includes(canonical.length)))
      return {
        reason: 'invalid_naics_code',
        message:
          'Effective naics_codes require a 2, 4, or 6 digit NAICS code; use usaspending_autocomplete_filters type=naics.',
      };
    naics.push(canonical);
  }
  const recipient = f.recipient_id?.trim();
  if (
    recipient &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[pcr]$/i.test(recipient)
  )
    return {
      reason: 'invalid_recipient_id',
      message:
        'filters.recipient_id must be a hexadecimal 8-4-4-4-12 hash followed by -P, -C, or -R (case-insensitive) from usaspending_search_recipients.',
    };
  return {
    ...(expanded.size ? { keywords: [...expanded] } : {}),
    ...(added
      ? {
          keywordNotice: `Searched spelling or identifier variants of the supplied keywords ${JSON.stringify(keywords)}.`,
        }
      : {}),
    ...(naics.length ? { naics_codes: naics } : {}),
    ...(recipient
      ? {
          recipient_id: `${recipient.slice(0, -2).toLowerCase()}${recipient.slice(-2).toUpperCase()}`,
        }
      : {}),
  };
}

/** Assistance Listing (CFDA) number: two digits, a dot, three digits or capitals (`11.67A`). */
const ASSISTANCE_LISTING_PATTERN = /^\d{2}\.[0-9A-Z]{3}$/;

/** Product and Service Code, or a prefix of one: 1–4 letters or digits, either case. */
const PSC_CODE_PATTERN = /^[0-9A-Za-z]{1,4}$/;

/** Disaster Emergency Fund Code: 1–3 letters or digits, either case. */
const DEF_CODE_PATTERN = /^[0-9A-Za-z]{1,3}$/;

/**
 * Award type codes by the groups `search/spending_by_award/` accepts one at a
 * time — the partition its mixed-group 422 lists, F-codes and -1 included.
 */
export const AWARD_TYPE_CODES = {
  contracts: ['A', 'B', 'C', 'D'],
  idvs: ['IDV_A', 'IDV_B', 'IDV_B_A', 'IDV_B_B', 'IDV_B_C', 'IDV_C', 'IDV_D', 'IDV_E'],
  grants: ['02', '03', '04', '05', 'F001', 'F002'],
  direct_payments: ['06', '10', 'F006', 'F007'],
  loans: ['07', '08', 'F003', 'F004'],
  other: ['09', '11', '-1', 'F005', 'F008', 'F009', 'F010'],
} satisfies Record<string, readonly string[]>;

type AwardTypeGroupKey = keyof typeof AWARD_TYPE_CODES;

const AWARD_TYPE_GROUP_LABELS = {
  contracts: 'contracts',
  idvs: 'IDVs',
  grants: 'grants',
  direct_payments: 'direct payments',
  loans: 'loans',
  other: 'other assistance',
} satisfies Record<AwardTypeGroupKey, string>;

/**
 * Every award type code by group, as the `award_type_codes` descriptions list
 * them: `A/B/C/D (contracts), IDV_A/… (IDVs), …`.
 */
export const AWARD_TYPE_GROUP_LIST = (Object.keys(AWARD_TYPE_CODES) as AwardTypeGroupKey[])
  .map((group) => `${AWARD_TYPE_CODES[group].join('/')} (${AWARD_TYPE_GROUP_LABELS[group]})`)
  .join(', ');

/** Canonical group names accepted by `award_type_codes`, in `AWARD_TYPE_CODES` order. */
export const AWARD_TYPE_GROUP_NAMES_LIST = Object.keys(AWARD_TYPE_CODES).join(', ');

/**
 * Group name aliases mapped to their full `AWARD_TYPE_CODES` lists. Keyed on the
 * lowercased, separator-normalized form (`[\s_-]+` → `_`) in a `Map` so untrusted
 * strings like `constructor` or `__proto__` never hit `Object.prototype`.
 */
const AWARD_TYPE_GROUP_ALIASES: ReadonlyMap<string, readonly string[]> = new Map([
  ['contracts', AWARD_TYPE_CODES.contracts],
  ['contract', AWARD_TYPE_CODES.contracts],
  ['idvs', AWARD_TYPE_CODES.idvs],
  ['idv', AWARD_TYPE_CODES.idvs],
  ['grants', AWARD_TYPE_CODES.grants],
  ['grant', AWARD_TYPE_CODES.grants],
  ['direct_payments', AWARD_TYPE_CODES.direct_payments],
  ['direct_payment', AWARD_TYPE_CODES.direct_payments],
  ['loans', AWARD_TYPE_CODES.loans],
  ['loan', AWARD_TYPE_CODES.loans],
  ['other', AWARD_TYPE_CODES.other],
  ['other_assistance', AWARD_TYPE_CODES.other],
  ['other_financial_assistance', AWARD_TYPE_CODES.other],
]);

/** Contract and IDV award type codes — the awards that carry a PSC and no Assistance Listing. */
export const PROCUREMENT_AWARD_TYPE_CODES: ReadonlySet<string> = new Set([
  ...AWARD_TYPE_CODES.contracts,
  ...AWARD_TYPE_CODES.idvs,
]);

/**
 * Grant, direct payment, loan, and other assistance award type codes — the
 * awards that carry an Assistance Listing and no PSC.
 */
export const ASSISTANCE_AWARD_TYPE_CODES: ReadonlySet<string> = new Set([
  ...AWARD_TYPE_CODES.grants,
  ...AWARD_TYPE_CODES.direct_payments,
  ...AWARD_TYPE_CODES.loans,
  ...AWARD_TYPE_CODES.other,
]);

/**
 * Trims, expands award-type group names, uppercases codes, drops blanks, and
 * deduplicates in first-seen order; returns undefined when none remain.
 */
export function normalizeAwardTypeCodes(
  codes: readonly string[] | undefined,
): string[] | undefined {
  if (!codes?.length) return undefined;
  const seen = new Set<string>();
  for (const raw of codes) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const expanded = AWARD_TYPE_GROUP_ALIASES.get(trimmed.toLowerCase().replace(/[\s_-]+/g, '_'));
    if (expanded) {
      for (const code of expanded) seen.add(code);
    } else {
      seen.add(trimmed.toUpperCase());
    }
  }
  return seen.size ? [...seen] : undefined;
}

/**
 * Turns blank strings (`""`, `"   "`) into `undefined`, leaves strings whose
 * trimmed form opens `[` or `{` untouched for framework JSON repair (preserving
 * `'["02","03"]'` and `' [ "02", "03" ] '`, rejecting `'[02,03]'` and `'{"a":1}'`),
 * splits any other string on `,` (covering comma lists and lone tokens), and
 * rejects bare numbers with a custom issue so framework `integer_as_string`
 * repair cannot turn `{ award_type_codes: 123 }` into `["123"]` while `[123]`
 * still repairs element-wise.
 */
function preprocessAwardTypeCodes(value: unknown, ctx: z.RefinementCtx): unknown {
  if (typeof value === 'number') {
    ctx.addIssue({
      code: 'custom',
      message: 'Invalid input: expected array, received number',
    });
    return z.NEVER;
  }
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) return value;
  return value.split(',');
}

/**
 * Shared optional `award_type_codes` schema for analytics, disaster spending,
 * and nested `search_awards` `filters`. Keeps `.optional()` inside
 * `z.preprocess()` and `.describe()` outside so `tools/list` advertises
 * `type: "array"` of `string`.
 */
export function awardTypeCodesField(description: string) {
  return z
    .preprocess(preprocessAwardTypeCodes, z.array(z.string()).optional())
    .describe(description);
}

/**
 * Shared defaulting `award_type_codes` schema for top-level
 * `usaspending_search_awards`. Keeps `.min(1).default(...)` inside
 * `z.preprocess()` and `.describe()` outside so `tools/list` keeps
 * `type: "array"`, `minItems: 1`, and `default: ["A", "B", "C", "D"]`.
 */
export function defaultAwardTypeCodesField(description: string) {
  return z
    .preprocess(
      preprocessAwardTypeCodes,
      z
        .array(z.string())
        .min(1)
        .default([...AWARD_TYPE_CODES.contracts]),
    )
    .describe(description);
}

/**
 * Re-describes each field as a pointer to its top-level twin, for a tool that
 * declares the same fields flat and again in a nested object: one schema per
 * key, its full description stated once per tool, at the top level.
 */
export function nestedTwins<const T extends Record<string, z.ZodType>>(fields: T): T {
  return Object.fromEntries(
    Object.entries(fields).map(([key, schema]) => [
      key,
      schema.describe(`Same as the top-level ${key}.`),
    ]),
  ) as T;
}

/**
 * The three code filters, keyed as every tool that takes them declares them.
 * One schema per key, spread into each tool's input; award search, which
 * declares them flat and in `filters`, points the nested copy at the flat one
 * with {@link nestedTwins}.
 */
export const CODE_FILTER_FIELDS = {
  assistance_listings: z
    .array(
      z
        .string()
        .regex(
          ASSISTANCE_LISTING_PATTERN,
          'Expected an Assistance Listing number as NN.NNN (e.g. 93.866 or 11.67A)',
        )
        .describe('Assistance Listing number, e.g. 15.507'),
    )
    .optional()
    .describe(
      'Filter by Assistance Listing (CFDA) program numbers, e.g. ["15.507"]: two digits, a dot, then three digits or capital letters (11.67A). Matches an award when any of its listings equals one of these exactly; several values match any of them. A matching award\'s primary listing can differ from the one requested, and amounts cover the whole award, not that listing\'s share. Only assistance awards (grants, direct payments, loans, other assistance) carry listings, so a call whose award types are all contracts or IDVs — including a contract default — is rejected as assistance_listings_type_mismatch. Use usaspending_autocomplete_filters type=cfda to look up numbers.',
    ),
  psc_codes: z
    .array(
      z
        .string()
        .regex(PSC_CODE_PATTERN, 'Expected a Product and Service Code of 1–4 letters or digits')
        .describe('Product and Service Code or prefix, e.g. Y1NE or Y1'),
    )
    .optional()
    .describe(
      'Filter by Product and Service Codes (PSC), e.g. ["Y1NE"]: 1–4 letters or digits, sent uppercased. A shorter code covers every code under it ("Y1" covers "Y1NE"); several values match any of them. Only contracts and IDVs carry a PSC, so a call whose award types are all assistance types is rejected as psc_codes_type_mismatch, and pairing psc_codes with assistance_listings matches nothing, since no award carries both. Use usaspending_autocomplete_filters type=psc to look up codes.',
    ),
  def_codes: z
    .array(
      z
        .string()
        .regex(DEF_CODE_PATTERN, 'Expected a DEF code of 1–3 letters or digits')
        .describe('Disaster Emergency Fund Code, e.g. Z or L'),
    )
    .optional()
    .describe(
      'Filter by Disaster Emergency Fund Codes (DEF), e.g. ["Z"], or ["L", "M", "N", "O", "P"] for COVID-19: 1–3 letters or digits, sent uppercased. Discover codes with usaspending_autocomplete_filters type=def_code. Matches awards of any type funded under any of these codes. Amounts can include funding from other codes. For the share attributed to each code use usaspending_spending_by_category with category=defc and spending_level=award_financial. DEF-filtered totals can be negative. An unknown code is rejected with the list of codes USAspending accepts.',
    ),
};

/** The code filters as a call supplied them; an empty list is unset. */
export interface CodeFilterInput {
  assistance_listings?: string[] | undefined;
  def_codes?: string[] | undefined;
  psc_codes?: string[] | undefined;
}

/** The code filters as sent: uppercased, with an empty list dropped. */
export interface CodeFilters {
  assistance_listings?: string[];
  def_codes?: string[];
  psc_codes?: string[];
}

/** Upstream rejects lowercase PSC and DEF codes and an empty list, so both are normalized away. */
export function normalizeCodeFilters(f: CodeFilterInput): CodeFilters {
  const upper = (codes: string[] | undefined) =>
    codes?.length ? codes.map((code) => code.toUpperCase()) : undefined;
  const listings = f.assistance_listings?.length ? f.assistance_listings : undefined;
  const psc = upper(f.psc_codes);
  const def = upper(f.def_codes);
  return {
    ...(listings ? { assistance_listings: listings } : {}),
    ...(psc ? { psc_codes: psc } : {}),
    ...(def ? { def_codes: def } : {}),
  };
}

/** Writes the code filters into an upstream `filters` object under the endpoint's keys. */
export function applyCodeFilters(filters: Record<string, unknown>, codes: CodeFilters): void {
  if (codes.assistance_listings) filters.program_numbers = codes.assistance_listings;
  if (codes.psc_codes) filters.psc_codes = codes.psc_codes;
  if (codes.def_codes) filters.def_codes = codes.def_codes;
}

/** The code filters sent, as the comma-joined `applied_*` echo every tool carries. */
export function codeFilterEcho(codes: CodeFilters): {
  applied_assistance_listings?: string;
  applied_def_codes?: string;
  applied_psc_codes?: string;
} {
  return {
    ...(codes.assistance_listings
      ? { applied_assistance_listings: codes.assistance_listings.join(', ') }
      : {}),
    ...(codes.psc_codes ? { applied_psc_codes: codes.psc_codes.join(', ') } : {}),
    ...(codes.def_codes ? { applied_def_codes: codes.def_codes.join(', ') } : {}),
  };
}

/** The code filters sent, as `key=value` parts an empty-result notice names. */
export function describeCodeFilters(codes: CodeFilters): string[] {
  return [
    ...(codes.assistance_listings
      ? [`assistance_listings=${codes.assistance_listings.join(',')}`]
      : []),
    ...(codes.psc_codes ? [`psc_codes=${codes.psc_codes.join(',')}`] : []),
    ...(codes.def_codes ? [`def_codes=${codes.def_codes.join(',')}`] : []),
  ];
}

/**
 * An FPDS code as USAspending stores it on contracts and IDVs: 1–8 letters or
 * digits. Upstream matches these exactly and case-sensitively, publishes no list
 * of them, and stores every code observed in uppercase.
 */
const FPDS_CODE_PATTERN = /^[0-9A-Za-z]{1,8}$/;

const fpdsCodes = (item: string, description: string) =>
  z
    .array(
      z
        .string()
        .regex(FPDS_CODE_PATTERN, 'Expected an FPDS code of 1–8 letters or digits')
        .describe(item),
    )
    .optional()
    .describe(description);

/**
 * The contract filters, sent under these same upstream keys by
 * `usaspending_search_awards` (flat, and as pointer twins in its nested
 * `filters`) and the three spending analytics tools (`filters`). Each tool
 * states the shared contract-only rule once in its tool description.
 */
export const CONTRACT_FILTER_FIELDS = {
  extent_competed_type_codes: fpdsCodes(
    'FPDS extent-competed code, e.g. C',
    'Filter by extent competed, the competition.extent_competed.code usaspending_get_award returns: A full and open competition, B not available for competition, C not competed, D full and open after exclusion of sources, E follow-on to competed action, F competed under simplified acquisition procedures (SAP), G not competed under SAP, CDO competitive delivery order, NDO non-competitive delivery order.',
  ),
  set_aside_type_codes: fpdsCodes(
    'FPDS set-aside code, e.g. SBA',
    'Filter by set-aside type, the competition.type_set_aside.code usaspending_get_award returns: NONE no set-aside used, SBA small business total, SBP small business partial, 8A 8(a) competed, 8AN 8(a) sole source, 8AC SDB 8(a) set-aside, HZC HUBZone, HZS HUBZone sole source, HS2 HUBZone and 8(a), HS3 8(a) with HUBZone preference, SDVOSBC service-disabled veteran-owned small business (SDVOSB), SDVOSBS SDVOSB sole source, VSA veteran, VSS veteran sole source, WOSB women-owned small business, WOSBSS WOSB sole source, EDWOSB economically disadvantaged WOSB, EDWOSBSS EDWOSB sole source, HMT HBCU or minority institution total, HMP HBCU or minority institution partial, ESB emerging small business, RSB reserved for small business, VSB very small business, BI Buy Indian, IEE Indian economic enterprise, ISBEE Indian small business economic enterprise. Most recent contracts carry no set-aside code at all, not even NONE, so no value matches them; most IDVs (IDV_A–IDV_E) carry one.',
  ),
  contract_pricing_type_codes: fpdsCodes(
    'FPDS contract pricing code, e.g. J',
    'Filter by contract pricing type, the contract_pricing.code usaspending_get_award returns: J firm fixed price, K fixed price with economic price adjustment, L fixed price incentive, M fixed price award fee, A fixed price redetermination, B fixed price level of effort, R cost plus award fee, S cost no fee, T cost sharing, U cost plus fixed fee, V cost plus incentive fee, Y time and materials, Z labor hours, 1 order dependent, 2 combination, 3 other.',
  ),
};

/** Echo the contract filters sent, mirrored onto both response surfaces by enrichment. */
export const CONTRACT_FILTER_ENRICHMENT = {
  applied_extent_competed_type_codes: z
    .string()
    .optional()
    .describe('Extent-competed codes sent, uppercased (comma-separated)'),
  applied_set_aside_type_codes: z
    .string()
    .optional()
    .describe('Set-aside codes sent, uppercased (comma-separated)'),
  applied_contract_pricing_type_codes: z
    .string()
    .optional()
    .describe('Contract pricing codes sent, uppercased (comma-separated)'),
};

type ContractFilterKey = keyof typeof CONTRACT_FILTER_FIELDS;

const CONTRACT_FILTER_KEYS = Object.keys(CONTRACT_FILTER_FIELDS) as ContractFilterKey[];

/** The contract filters as a call supplied them; an empty list is unset. */
export type ContractFilterInput = { [K in ContractFilterKey]?: string[] | undefined };

/** The contract filters as sent: uppercased, with an empty list dropped. */
export type ContractFilters = { [K in ContractFilterKey]?: string[] };

/**
 * Upstream matches the codes case-sensitively, answering a lowercase one with
 * zero rows, and 422s on an empty list, so both are normalized away.
 */
export function normalizeContractFilters(f: ContractFilterInput): ContractFilters {
  const codes: ContractFilters = {};
  for (const key of CONTRACT_FILTER_KEYS) {
    const values = f[key];
    if (values?.length) codes[key] = values.map((code) => code.toUpperCase());
  }
  return codes;
}

/** Writes the contract filters into an upstream `filters` object under the endpoint's keys. */
export function applyContractFilters(
  filters: Record<string, unknown>,
  contracts: ContractFilters,
): void {
  for (const key of CONTRACT_FILTER_KEYS) {
    const values = contracts[key];
    if (values) filters[key] = values;
  }
}

/** The contract filters sent, as the comma-joined `applied_*` echo every tool carries. */
export function contractFilterEcho(codes: ContractFilters): {
  applied_contract_pricing_type_codes?: string;
  applied_extent_competed_type_codes?: string;
  applied_set_aside_type_codes?: string;
} {
  const { extent_competed_type_codes, set_aside_type_codes, contract_pricing_type_codes } = codes;
  return {
    ...(extent_competed_type_codes
      ? { applied_extent_competed_type_codes: extent_competed_type_codes.join(', ') }
      : {}),
    ...(set_aside_type_codes
      ? { applied_set_aside_type_codes: set_aside_type_codes.join(', ') }
      : {}),
    ...(contract_pricing_type_codes
      ? { applied_contract_pricing_type_codes: contract_pricing_type_codes.join(', ') }
      : {}),
  };
}

/** The contract filters sent, as `key=value` parts an empty-result notice names. */
export function describeContractFilters(codes: ContractFilters): string[] {
  return CONTRACT_FILTER_KEYS.flatMap((key) => {
    const values = codes[key];
    return values ? [`${key}=${values.join(',')}`] : [];
  });
}

/** What recipient_location changes from the place-of-performance object it otherwise repeats. */
const RECIPIENT_LOCATION_DIFFERENCE =
  'but filters by where the recipient is based, which can differ from where the work is done; the location sent is echoed as applied_recipient_location.';

/**
 * The two location filters, keyed as every `filters` object that takes them
 * declares them, for the analytics tools: place_of_performance_location states
 * the location fields in full, and recipient_location, validated the same way,
 * points at it.
 */
export const LOCATION_FILTER_FIELDS = {
  place_of_performance_location: LocationFilterSchema.describe(
    'Filter by place of performance — where the work is done. Resolve country, state, county, or district codes with usaspending_autocomplete_filters type=location. Blank fields are ignored, and an all-blank object is no location filter. The location sent is echoed as applied_location.',
  ),
  recipient_location: locationFilterTwin('filters.place_of_performance_location').describe(
    `Same as filters.place_of_performance_location, ${RECIPIENT_LOCATION_DIFFERENCE}`,
  ),
};

type LocationFilterKey = keyof typeof LOCATION_FILTER_FIELDS;

/**
 * The location filters of `usaspending_search_awards`' nested `filters`, both
 * pointing at its top-level location_filter, which states the location fields
 * first.
 */
export const NESTED_LOCATION_FILTER_FIELDS = {
  place_of_performance_location: locationFilterTwin('location_filter').describe(
    'Same as the top-level location_filter.',
  ),
  recipient_location: locationFilterTwin('location_filter').describe(
    `Same as the top-level location_filter, ${RECIPIENT_LOCATION_DIFFERENCE}`,
  ),
} satisfies Record<LocationFilterKey, unknown>;

/** The location filters as a call supplied them. */
export type LocationFilterInput = {
  [K in LocationFilterKey]?: z.infer<typeof LocationFilterSchema>;
};

/** The locations sent, normalized; a key whose object was all blank is absent. */
export type LocationFilters = { [K in LocationFilterKey]?: SentLocation };

/** The upstream `filters` key each location filter is sent under, as a one-element list. */
const UPSTREAM_LOCATION_KEYS = {
  place_of_performance_location: 'place_of_performance_locations',
  recipient_location: 'recipient_locations',
} as const satisfies Record<LocationFilterKey, string>;

const LOCATION_KEYS = Object.keys(UPSTREAM_LOCATION_KEYS) as LocationFilterKey[];

/**
 * Resolves both location filters per {@link resolveLocation}, naming the failing
 * key's path (`filters.recipient_location.county "049" …`) in the message.
 */
export function resolveLocationFilters(
  f: LocationFilterInput,
): { locations: LocationFilters; ok: true } | { message: string; ok: false } {
  const locations: LocationFilters = {};
  for (const key of LOCATION_KEYS) {
    const resolved = resolveLocation(f[key], `filters.${key}`);
    if (!resolved.ok) return resolved;
    if (resolved.location) locations[key] = resolved.location;
  }
  return { ok: true, locations };
}

/** Writes the locations into an upstream `filters` object under the endpoint's keys. */
export function applyLocationFilters(
  filters: Record<string, unknown>,
  locations: LocationFilters,
): void {
  for (const key of LOCATION_KEYS) {
    const location = locations[key];
    if (location) filters[UPSTREAM_LOCATION_KEYS[key]] = [location];
  }
}

/** The locations sent, as the `applied_*` echo every tool carries. */
export function locationFilterEcho(locations: LocationFilters): {
  applied_location?: string;
  applied_recipient_location?: string;
} {
  const pop = locations.place_of_performance_location;
  const recipient = locations.recipient_location;
  return {
    ...(pop ? { applied_location: describeLocation(pop) } : {}),
    ...(recipient ? { applied_recipient_location: describeLocation(recipient) } : {}),
  };
}

/** The locations sent, as `key="…"` parts an empty-result notice names. */
export function describeLocationFilters(locations: LocationFilters): string[] {
  return LOCATION_KEYS.flatMap((key) => {
    const location = locations[key];
    return location ? [`${key}="${describeLocation(location)}"`] : [];
  });
}

/**
 * Upstream answers a code or contract filter no award type in the call can carry
 * with $0 and no message, so an analytics call is rejected when every effective
 * award type is one that cannot match. `awardTypeCodes` undefined or all blank
 * means every type, which always can; an unrecognized code is left for upstream
 * to judge. `psc_codes` keeps precedence over `contract_filters` when both apply.
 * Returns the message for the first filter that cannot match, or `undefined`.
 */
export function analyticsTypeMismatch(
  codes: CodeFilters,
  awardTypeCodes: readonly string[] | undefined,
  field: string,
  contracts?: ContractFilters,
):
  | { filter: 'assistance_listings' | 'psc_codes' | 'contract_filters'; message: string }
  | undefined {
  const normalized = normalizeAwardTypeCodes(awardTypeCodes);
  if (!normalized) return;
  const list = `${field} [${normalized.join(', ')}]`;
  if (
    codes.assistance_listings &&
    normalized.every((code) => PROCUREMENT_AWARD_TYPE_CODES.has(code))
  ) {
    return {
      filter: 'assistance_listings',
      message: `assistance_listings match only assistance awards, but ${list} holds only contract and IDV codes, which carry no listings.`,
    };
  }
  if (codes.psc_codes && normalized.every((code) => ASSISTANCE_AWARD_TYPE_CODES.has(code))) {
    return {
      filter: 'psc_codes',
      message: `psc_codes match only contracts and IDVs, but ${list} holds only assistance codes, which carry no PSC.`,
    };
  }
  const contractKeys = contracts
    ? CONTRACT_FILTER_KEYS.filter((key) => contracts[key]?.length)
    : [];
  if (
    contractKeys.length > 0 &&
    normalized.every((code) => ASSISTANCE_AWARD_TYPE_CODES.has(code))
  ) {
    return {
      filter: 'contract_filters',
      message: `${contractKeys.join(', ')} match only contracts and IDVs, but ${list} holds only assistance codes, which carry no competition, set-aside, or pricing codes.`,
    };
  }
  return;
}

/**
 * Builds the `filters` object for spending analytics endpoints (geography,
 * category, over-time), and returns the time window it sent — padded, with a
 * lone start or end filled per {@link resolveDateRange} — so the calling tool
 * can echo exactly what was applied and disclose a filled bound, plus the code
 * filters normalized per {@link normalizeCodeFilters}, the contract filters
 * normalized per {@link normalizeContractFilters}, and `award_type_codes`
 * normalized per {@link normalizeAwardTypeCodes}.
 */
export function buildFilters(
  f?:
    | ({
        keywords?: string[] | undefined;
        award_type_codes?: string[] | undefined;
        recipient_id?: string | undefined;
        naics_codes?: string[] | undefined;
        time_period_start?: string | undefined;
        time_period_end?: string | undefined;
      } & RangeInput &
        CodeFilterInput &
        ContractFilterInput &
        AgencyFilters)
    | null,
): {
  filters: Record<string, unknown> & { award_type_codes?: readonly string[] };
  timePeriod: DateRange | undefined;
  codes: CodeFilters;
  contracts: ContractFilters;
} {
  const filters: Record<string, unknown> & { award_type_codes?: readonly string[] } = {};
  if (!f) return { filters, timePeriod: undefined, codes: {}, contracts: {} };
  if (f.keywords?.length) filters.keywords = f.keywords;
  const awardTypeCodes = normalizeAwardTypeCodes(f.award_type_codes);
  if (awardTypeCodes) filters.award_type_codes = awardTypeCodes;
  applyAgencyFilters(filters, f);
  if (f.recipient_id) filters.recipient_id = f.recipient_id;
  if (f.naics_codes?.length) filters.naics_codes = { require: f.naics_codes };
  const codes = normalizeCodeFilters(f);
  applyCodeFilters(filters, codes);
  const contracts = normalizeContractFilters(f);
  applyContractFilters(filters, contracts);
  const timePeriod = resolveDateRange(f.time_period_start, f.time_period_end);
  applyRanges(filters, timePeriod, f);
  return { filters, timePeriod, codes, contracts };
}
