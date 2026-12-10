/**
 * @fileoverview Federal account and recipient filters shared by award search and spending analytics.
 * @module mcp-server/tools/definitions/award-scope-filters
 */

import { z } from '@cyanheads/mcp-ts-core';

/** Keys of USAspending's BUSINESS_CATEGORIES_LOOKUP_DICT, including its stored spellings. */
const RECIPIENT_TYPES = [
  'category_business',
  'small_business',
  'other_than_small_business',
  'corporate_entity_tax_exempt',
  'corporate_entity_not_tax_exempt',
  'partnership_or_limited_liability_partnership',
  'sole_proprietorship',
  'manufacturer_of_goods',
  'subchapter_s_corporation',
  'limited_liability_corporation',
  'minority_owned_business',
  'alaskan_native_corporation_owned_firm',
  'american_indian_owned_business',
  'asian_pacific_american_owned_business',
  'black_american_owned_business',
  'hispanic_american_owned_business',
  'native_american_owned_business',
  'native_hawaiian_organization_owned_firm',
  'subcontinent_asian_indian_american_owned_business',
  'tribally_owned_firm',
  'other_minority_owned_business',
  'woman_owned_business',
  'women_owned_small_business',
  'economically_disadvantaged_women_owned_small_business',
  'joint_venture_women_owned_small_business',
  'joint_venture_economically_disadvantaged_women_owned_small_business',
  'veteran_owned_business',
  'service_disabled_veteran_owned_business',
  'special_designations',
  '8a_program_participant',
  'ability_one_program',
  'dot_certified_disadvantaged_business_enterprise',
  'emerging_small_business',
  'federally_funded_research_and_development_corp',
  'historically_underutilized_business_firm',
  'labor_surplus_area_firm',
  'sba_certified_8a_joint_venture',
  'self_certified_small_disadvanted_business',
  'small_agricultural_cooperative',
  'small_disadvantaged_business',
  'community_developed_corporation_owned_firm',
  'us_owned_business',
  'foreign_owned_and_us_located_business',
  'foreign_owned',
  'foreign_government',
  'international_organization',
  'domestic_shelter',
  'hospital',
  'veterinary_hospital',
  'nonprofit',
  'foundation',
  'community_development_corporations',
  'higher_education',
  'public_institution_of_higher_education',
  'private_institution_of_higher_education',
  'minority_serving_institution_of_higher_education',
  'educational_institution',
  'school_of_forestry',
  'veterinary_college',
  'government',
  'national_government',
  'regional_and_state_government',
  'regional_organization',
  'interstate_entity',
  'us_territory_or_possession',
  'local_government',
  'indian_native_american_tribal_government',
  'authorities_and_commissions',
  'council_of_governments',
  'individuals',
] as const;

const RECIPIENT_TYPE_SET: ReadonlySet<string> = new Set(RECIPIENT_TYPES);
const FEDERAL_ACCOUNT_PATTERN = /^\d{3}-\d{4}$/;

/** Validate codes after resolving flat versus nested precedence. */
export const AWARD_SCOPE_FILTER_FIELDS = {
  federal_accounts: z
    .array(z.string())
    .optional()
    .describe(
      'Filter by federal account codes (AGENCY-MAIN, e.g. 014-1125); several codes match any listed account. Use account_number from usaspending_search_federal_accounts or federal_account from usaspending_get_award_federal_accounts. Amounts retain the selected endpoint’s measure and can include funding from other accounts.',
    ),
  recipient_types: z
    .array(z.string())
    .optional()
    .describe(
      `Filter by USAspending recipient business category codes. Several values match any listed category. Valid codes: ${RECIPIENT_TYPES.join(', ')}.`,
    ),
};

/** Name filter shared by the three spending analytics tools. */
export const ANALYTICS_RECIPIENT_NAME_FIELD = z
  .string()
  .optional()
  .describe(
    'Filter by recipient name, UEI, or DUNS text, like recipient_name on usaspending_search_awards. An empty string is unset. Combined with recipient_id in prime analytics, both must match.',
  );

/** The applied values, mirrored onto both response surfaces by enrichment. */
export const AWARD_SCOPE_FILTER_ENRICHMENT = {
  applied_federal_accounts: z
    .string()
    .optional()
    .describe('Federal account codes sent, comma-separated'),
  applied_recipient_types: z
    .string()
    .optional()
    .describe('Recipient type codes sent, comma-separated'),
  applied_recipient_name: z.string().optional().describe('Recipient name filter text sent'),
};

interface AwardScopeInput {
  federal_accounts?: string[] | undefined;
  recipient_name?: string | undefined;
  recipient_types?: string[] | undefined;
}

interface AwardScope {
  federal_accounts?: string[];
  recipient_name?: string;
  recipient_types?: string[];
}

/** Validate the effective code lists at the call boundary; empty lists and names are unset. */
export function resolveAwardScope(
  input: AwardScopeInput,
):
  | { scope: AwardScope }
  | { reason: 'invalid_federal_account' | 'invalid_recipient_type'; message: string } {
  const { federal_accounts, recipient_types, recipient_name } = input;
  const invalidAccount = federal_accounts?.find((code) => !FEDERAL_ACCOUNT_PATTERN.test(code));
  if (invalidAccount !== undefined)
    return {
      reason: 'invalid_federal_account',
      message: `federal_accounts contains ${JSON.stringify(invalidAccount)}. Supply AGENCY-MAIN digits, such as 014-1125.`,
    };
  const invalidType = recipient_types?.find((code) => !RECIPIENT_TYPE_SET.has(code));
  if (invalidType !== undefined)
    return {
      reason: 'invalid_recipient_type',
      message: `recipient_types contains ${JSON.stringify(invalidType)}, which is not a USAspending business category code.`,
    };
  return {
    scope: {
      ...(federal_accounts?.length ? { federal_accounts } : {}),
      ...(recipient_types?.length ? { recipient_types } : {}),
      ...(recipient_name ? { recipient_name } : {}),
    },
  };
}

/** Map the effective values to the upstream request keys. */
export function applyAwardScope(filters: Record<string, unknown>, scope: AwardScope): void {
  if (scope.federal_accounts) {
    filters.treasury_account_components = scope.federal_accounts.map((code) => ({
      aid: code.slice(0, 3),
      main: code.slice(4),
    }));
  }
  if (scope.recipient_types) filters.recipient_type_names = scope.recipient_types;
  if (scope.recipient_name) filters.recipient_search_text = [scope.recipient_name];
}

/** Echo the scope that was sent. */
export function awardScopeEcho(scope: AwardScope) {
  return {
    ...(scope.federal_accounts
      ? { applied_federal_accounts: scope.federal_accounts.join(', ') }
      : {}),
    ...(scope.recipient_types ? { applied_recipient_types: scope.recipient_types.join(', ') } : {}),
    ...(scope.recipient_name ? { applied_recipient_name: scope.recipient_name } : {}),
  };
}

/** Name the scope in an empty-results notice. */
export function describeAwardScope(scope: AwardScope): string[] {
  return [
    ...(scope.federal_accounts ? [`federal_accounts=${scope.federal_accounts.join(',')}`] : []),
    ...(scope.recipient_types ? [`recipient_types=${scope.recipient_types.join(',')}`] : []),
    ...(scope.recipient_name ? [`recipient_name="${scope.recipient_name}"`] : []),
  ];
}
