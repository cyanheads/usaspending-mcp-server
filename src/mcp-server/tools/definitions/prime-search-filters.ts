/**
 * @fileoverview Prime filters shared by category totals and cross-award transaction search.
 * @module mcp-server/tools/definitions/prime-search-filters
 */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import type { USASpendingService } from '@/services/usaspending/usaspending-service.js';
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
  applyAwardScope,
  awardScopeEcho,
  describeAwardScope,
  PRIME_AWARD_SCOPE_FILTER_FIELDS,
  resolveAwardScope,
} from './award-scope-filters.js';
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
  AWARD_TYPE_CODES,
  AWARD_TYPE_GROUP_LIST,
  AWARD_TYPE_GROUP_NAMES_LIST,
  amountFields,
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

/** Category and transaction queries take the same strict filter object. */
export const PrimeSearchFilters = z
  .object({
    keywords: z
      .array(z.string())
      .optional()
      .describe(
        'Full-text keyword filters, including spelling variants and compact forms of whole dashed PIIDs and Defense assistance numbers. Each effective term needs at least three characters (whitespace-only entries are ignored, and whitespace in nonblank keywords is significant).',
      ),
    award_type_codes: awardTypeCodesField(
      `Award type codes or group names (${AWARD_TYPE_GROUP_NAMES_LIST}; array or comma-separated string): ${AWARD_TYPE_GROUP_LIST}; groups may be mixed.`,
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
    ...PRIME_AWARD_SCOPE_FILTER_FIELDS,
    recipient_name: ANALYTICS_RECIPIENT_NAME_FIELD,
    ...LOCATION_FILTER_FIELDS,
    ...amountFields('prime'),
    date_type: analyticsDateType('prime'),
    time_period_start: optionalIsoDate(
      'Start date (YYYY-MM-DD), 2007-10-01 or later. Given alone, the window runs through today (UTC).',
    ),
    time_period_end: optionalIsoDate(
      'End date (YYYY-MM-DD). Given alone, the window starts at 2007-10-01, the earliest searchable date.',
    ),
  })
  .strict()
  .optional();

/** The effective filter values displayed on both surfaces. */
export const PRIME_FILTER_ENRICHMENT = {
  ...RANGE_ENRICHMENT,
  applied_award_type_codes: z
    .string()
    .optional()
    .describe('Award type codes sent, comma-separated'),
  applied_recipient_id: z.string().optional().describe('Normalized recipient hash and level sent'),
  ...AWARD_SCOPE_FILTER_ENRICHMENT,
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
  applied_psc_codes: z.string().optional().describe('PSC codes sent, uppercased (comma-separated)'),
  applied_def_codes: z.string().optional().describe('DEF codes sent, uppercased (comma-separated)'),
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
  applied_time_period_start: z
    .string()
    .optional()
    .describe('Start date sent (YYYY-MM-DD), including a filled-in start'),
  applied_time_period_end: z
    .string()
    .optional()
    .describe('End date sent (YYYY-MM-DD), including a filled-in end'),
};

/** Validate before agency lookup. Transaction search requires an explicit award group. */
export async function resolvePrimeFilters(
  svc: USASpendingService,
  ctx: Context,
  input: z.infer<typeof PrimeSearchFilters>,
  source: 'category' | 'transactions',
) {
  const effective = normalizeEffectiveFilters(input ?? {});
  if ('reason' in effective) return effective;
  const located = resolveLocationFilters(input ?? {});
  if (!located.ok) return { reason: 'invalid_location', message: located.message } as const;
  const { locations } = located;
  const { filters, timePeriod, codes, contracts } = buildFilters({
    ...input,
    keywords: effective.keywords,
    naics_codes: effective.naics_codes,
    recipient_id: effective.recipient_id,
  });
  if (source === 'transactions') filters.award_type_codes ??= AWARD_TYPE_CODES.contracts;
  applyLocationFilters(filters, locations);
  const scoped = resolveAwardScope(input ?? {});
  if ('reason' in scoped) return scoped;
  const awardScope = scoped.scope;
  const variantNotice = applyAwardScope(filters, awardScope, effective);
  const inverted = invertedRangeMessage(timePeriod, ANALYTICS_DATE_FIELDS);
  if (inverted) {
    return { reason: 'date_range_inverted', message: inverted } as const;
  }
  // Upstream answers a start before the floor with an undeclared 422.
  const beforeFloor = floorViolationMessage(timePeriod);
  if (beforeFloor) {
    return { reason: 'date_before_earliest', message: beforeFloor } as const;
  }
  const invalid = rangeError(input, timePeriod);
  if (invalid) return invalid;
  // Upstream answers a code or contract filter no award type here can carry with $0 and no message.
  const mismatch = analyticsTypeMismatch(
    codes,
    filters.award_type_codes,
    'filters.award_type_codes',
    contracts,
  );
  if (mismatch) {
    return { reason: `${mismatch.filter}_type_mismatch`, message: mismatch.message } as const;
  }
  const agencies = await resolveAgencyFilters(svc, input, ctx);
  applyAgencyFilters(filters, agencies.names);
  return {
    filters,
    echo: {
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
      ...rangeEcho(input, timePeriod),
    },
    notices: [
      timePeriod ? filledBoundNotice(timePeriod, ANALYTICS_DATE_FIELDS) : NO_DATE_FILTER_NOTICE,
      ...agencies.notices,
      variantNotice,
      parentRecipientNotice(effective.recipient_id),
    ],
    describe() {
      const codeParts = [
        ...describeCodeFilters(codes),
        ...describeContractFilters(contracts),
        ...describeAgencyFilters(agencies.names),
      ];
      if (effective.recipient_id) codeParts.push(`recipient_id=${effective.recipient_id}`);
      codeParts.push(...describeAwardScope(awardScope));
      codeParts.push(...describeLocationFilters(locations));
      return codeParts.length ? ` (${codeParts.join(', ')})` : '';
    },
  };
}
