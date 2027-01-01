/**
 * @fileoverview Domain types for the USAspending.gov API v2 service.
 * @module services/usaspending/types
 */

/** Raw award summary from spending_by_award search results */
export interface RawAwardSummary {
  'Award Amount'?: number | string | null;
  'Award Type'?: string | null;
  Award_ID?: string;
  'Awarding Agency'?: string | null;
  'Awarding Agency Code'?: string | null;
  'Awarding Sub Agency'?: string | null;
  'Awarding SubAgency Code'?: string | null;
  agency_slug?: string | null;
  'Base Obligation Date'?: string | null;
  'COVID-19 Obligations'?: number | null;
  'COVID-19 Outlays'?: number | null;
  'Contract Award Type'?: string | null;
  Description?: string | null;
  'End Date'?: string | null;
  'Funding Agency'?: string | null;
  'Funding Agency Code'?: string | null;
  'Funding Sub Agency'?: string | null;
  'Funding Sub Agency Code'?: string | null;
  generated_internal_id?: string;
  'Infrastructure Obligations'?: number | null;
  'Infrastructure Outlays'?: number | null;
  'Issued Date'?: string | null;
  'Last Date to Order'?: string | null;
  'Last Modified Date'?: string | null;
  'Loan Value'?: number | null;
  'Place of Performance City Code'?: string | null;
  'Place of Performance Country Code'?: string | null;
  'Place of Performance State Code'?: string | null;
  'Place of Performance Zip5'?: string | null;
  'Primary Place of Performance'?: { city_name?: string | null } | null;
  program_activities?: unknown;
  'Recipient City Name'?: string | null;
  'Recipient Country Code'?: string | null;
  'Recipient Name'?: string;
  'Recipient State Code'?: string | null;
  'Recipient UEI'?: string | null;
  'Recipient Zip Code'?: string | null;
  /**
   * Recipient hash plus level suffix (`-C`, `-R`, `-P`); null when the award's
   * recipient key carries no level, as on rows aggregated as MULTIPLE RECIPIENTS.
   */
  recipient_id?: string | null;
  'Start Date'?: string | null;
  'Subsidy Cost'?: number | null;
  'Total Outlays'?: number | string | null;
  [key: string]: unknown;
}

/** Page metadata returned by search endpoints */
export interface RawPageMetadata {
  hasNext?: boolean;
  hasPrevious?: boolean;
  /**
   * Keyset-pagination cursor (spending_by_award). A real sort token on interior pages;
   * the literal string "None" on the final page (hasNext: false).
   */
  last_record_sort_value?: string | null;
  /**
   * Keyset-pagination cursor (spending_by_award). Numeric on interior pages; null on the
   * final page (hasNext: false).
   */
  last_record_unique_id?: number | null;
  limit?: number;
  page?: number;
  total?: number;
}

/** Raw award detail object */
export interface RawAwardDetail {
  account_obligations_by_defc?: Array<{
    code?: string | null;
    def_codes?: unknown;
    amount?: number | null;
  }> | null;
  account_outlays_by_defc?: Array<{
    code?: string | null;
    amount?: number | null;
  }> | null;
  awarding_agency?: {
    /** The awarding office (e.g. "DENVER FED CENTER"); sent on contracts and assistance alike. */
    office_agency_name?: string | null;
    toptier_agency?: {
      name?: string | null;
      abbreviation?: string | null;
      code?: string | null;
      slug?: string | null;
    } | null;
    subtier_agency?: {
      name?: string | null;
      abbreviation?: string | null;
      code?: string | null;
    } | null;
  } | null;
  base_and_all_options?: number | null;
  base_exercised_options?: number | null;
  category?: string | null;
  /** Assistance listings in upstream order; absent on contracts and IDVs. */
  cfda_info?: Array<{
    cfda_number?: string | null;
    cfda_title?: string | null;
    federal_action_obligation_amount?: number | null;
  }> | null;
  date_signed?: string | null;
  description?: string | null;
  /**
   * The recipient's five highest-compensated officers. Always five rows; an unreported
   * officer arrives as `{ name: null, amount: null }`.
   */
  executive_details?: {
    officers?: Array<{
      name?: string | null;
      amount?: number | null;
    }> | null;
  } | null;
  fain?: string | null;
  funding_agency?: {
    /** The funding office; may differ from the awarding office. */
    office_agency_name?: string | null;
    toptier_agency?: {
      name?: string | null;
      abbreviation?: string | null;
      code?: string | null;
      slug?: string | null;
    } | null;
    subtier_agency?: {
      name?: string | null;
      abbreviation?: string | null;
      code?: string | null;
    } | null;
  } | null;
  /**
   * Assistance only; absent on contracts and IDVs. Loans and direct payments send both
   * members null; grants may send "NOT APPLICABLE", or a fixed sentence as `goals` that
   * says no goals text exists.
   */
  funding_opportunity?: {
    number?: string | null;
    goals?: string | null;
  } | null;
  generated_unique_award_id?: string | null;
  id?: number | null;
  /** Contracts and IDVs only; assistance awards carry no such key. Every member is a nullable string. */
  latest_transaction_contract_data?: {
    naics?: string | null;
    naics_description?: string | null;
    product_or_service_code?: string | null;
    product_or_service_description?: string | null;
    type_of_contract_pricing?: string | null;
    type_of_contract_pricing_description?: string | null;
    extent_competed?: string | null;
    extent_competed_description?: string | null;
    solicitation_identifier?: string | null;
    solicitation_procedures?: string | null;
    solicitation_procedures_description?: string | null;
    type_set_aside?: string | null;
    type_set_aside_description?: string | null;
    other_than_full_and_open?: string | null;
    other_than_full_and_open_description?: string | null;
    fair_opportunity_limited?: string | null;
    fair_opportunity_limited_description?: string | null;
    /** A digit string (e.g. "4") on most records. */
    number_of_offers_received?: string | null;
  } | null;
  /**
   * Assistance only; absent on contracts and IDVs, and a placeholder 0 on loans.
   */
  non_federal_funding?: number | null;
  parent_award?: {
    agency_name?: string | null;
    agency_slug?: string | null;
    award_id?: string | null;
    generated_unique_award_id?: string | null;
    idv_type_description?: string | null;
    last_date_to_order?: string | null;
    piid?: string | null;
    solicitation_id?: string | null;
  } | null;
  period_of_performance?: {
    start_date?: string | null;
    end_date?: string | null;
    last_modified_date?: string | null;
    potential_end_date?: string | null;
  } | null;
  piid?: string | null;
  place_of_performance?: {
    city_name?: string | null;
    /** Three-digit county FIPS code within the state, leading zeros kept. */
    county_code?: string | null;
    county_name?: string | null;
    state_code?: string | null;
    state_name?: string | null;
    country_name?: string | null;
    zip5?: string | null;
    congressional_code?: string | null;
    location_country_code?: string | null;
  } | null;
  recipient?: {
    recipient_name?: string | null;
    recipient_hash?: string | null;
    recipient_uei?: string | null;
    recipient_unique_id?: string | null;
    parent_recipient_hash?: string | null;
    parent_recipient_name?: string | null;
    parent_recipient_uei?: string | null;
    parent_recipient_unique_id?: string | null;
    location?: {
      address_line1?: string | null;
      address_line2?: string | null;
      city_name?: string | null;
      /** Three-digit county FIPS code within the state, leading zeros kept. */
      county_code?: string | null;
      county_name?: string | null;
      congressional_code?: string | null;
      state_code?: string | null;
      zip5?: string | null;
      zip4?: string | null;
      country_name?: string | null;
      location_country_code?: string | null;
    } | null;
    /** Human-readable category names (e.g. "U.S. Local Government"), not business type codes. */
    business_categories?: string[] | null;
  } | null;
  subaward_count?: number | null;
  total_account_obligation?: number | null;
  total_account_outlay?: number | null;
  /**
   * `total_obligation` plus `non_federal_funding` (assistance only; absent on contracts
   * and IDVs, a placeholder 0 on loans).
   */
  total_funding?: number | null;
  total_loan_value?: number | null;
  total_obligation?: number | null;
  total_outlay?: number | null;
  total_subaward_amount?: number | null;
  total_subsidy_cost?: number | null;
  type?: string | null;
  type_description?: string | null;
  unique_awards?: number | null;
  uri?: string | null;
}

/** Raw transaction from /transactions/ endpoint */
export interface RawTransaction {
  action_date?: string | null;
  action_type?: string | null;
  action_type_description?: string | null;
  cfda_number?: string | null;
  description?: string | null;
  face_value_loan_guarantee?: number | null;
  federal_action_obligation?: number | null;
  funding_agency_name?: string | null;
  id?: string | null;
  is_fpds?: boolean | null;
  modification_number?: string | null;
  original_loan_subsidy_cost?: number | null;
  type?: string | null;
  type_description?: string | null;
}

/** Raw subaward from /subawards/ endpoint */
export interface RawSubaward {
  action_date?: string | null;
  amount?: number | null;
  business_type_description?: string | null;
  description?: string | null;
  id?: number | null;
  prime_award_id?: string | null;
  prime_award_internal_id?: string | null;
  recipient_duns?: string | null;
  recipient_location?: {
    city_name?: string | null;
    state_code?: string | null;
    country_code?: string | null;
    zip5?: string | null;
  } | null;
  recipient_name?: string | null;
  subaward_number?: string | null;
}

/**
 * Raw federal account row from POST /awards/accounts/ (the upstream
 * `AccountListing` contract). Every field is part of the fixed response shape —
 * confirmed against the live API across all 29 rows of a multi-account award.
 * `federal_account` is the AGENCY-MAIN code (e.g. `080-0120`) and chains
 * unmodified into `usaspending_get_federal_account`.
 */
export interface RawAwardFederalAccount {
  account_title?: string | null;
  federal_account?: string | null;
  funding_agency_abbreviation?: string | null;
  funding_agency_id?: number | null;
  funding_agency_name?: string | null;
  funding_agency_slug?: string | null;
  funding_toptier_agency_id?: number | null;
  total_transaction_obligated_amount?: number | null;
}

/**
 * Raw paginated response from POST /awards/accounts/. Its `page_metadata` keys
 * differ from {@link RawPageMetadata}: the grand total across pages is `count`
 * (not `total`) and no `limit` is echoed back, so it needs its own shape.
 */
export interface RawAwardFederalAccountsResponse {
  page_metadata?: {
    count?: number | null;
    hasNext?: boolean | null;
    hasPrevious?: boolean | null;
    next?: number | null;
    page?: number | null;
    previous?: number | null;
  } | null;
  results?: RawAwardFederalAccount[] | null;
}

/**
 * Raw recipient search result row from POST /recipient/ (RecipientListing contract).
 * The endpoint returns only these fields — no location/address data (confirmed against
 * the live API across broad and narrow queries).
 */
export interface RawRecipientSearchResult {
  amount?: number | null;
  duns?: string | null;
  id?: string | null;
  name?: string | null;
  recipient_level?: string | null;
  uei?: string | null;
}

/** Raw paginated response from POST /recipient/ */
export interface RawRecipientSearchResponse {
  page_metadata?: RawPageMetadata | null;
  results?: RawRecipientSearchResult[] | null;
}

/**
 * Raw recipient detail from GET /recipient/{id}/.
 * Aggregate totals are returned as flat top-level fields (transaction/loan amounts and counts),
 * not a nested per-category `total` object; `location.zip` is the ZIP field name (confirmed
 * against the live API). No `business_types_description` is returned — only `business_types` codes.
 */
export interface RawRecipientDetail {
  alternate_names?: string[] | null;
  business_types?: string[] | null;
  duns?: string | null;
  location?: {
    address_line1?: string | null;
    address_line2?: string | null;
    city_name?: string | null;
    state_code?: string | null;
    zip?: string | null;
    zip4?: string | null;
    country_code?: string | null;
    country_name?: string | null;
    congressional_code?: string | null;
  } | null;
  name?: string | null;
  parent_duns?: string | null;
  parent_id?: string | null;
  parent_name?: string | null;
  parent_uei?: string | null;
  /**
   * Every parent, in upstream order: a -C child's affiliated parents (which can
   * include its own -P record), a -P parent itself, `[]` for -R. The single
   * `parent_*` fields above are the first entry. An entry is all-null when an
   * affiliated UEI has no recipient record.
   */
  parents?: Array<{
    parent_duns?: string | null;
    parent_id?: string | null;
    parent_name?: string | null;
    parent_uei?: string | null;
  }> | null;
  recipient_id?: string | null;
  recipient_level?: string | null;
  total_face_value_loan_amount?: number | null;
  total_face_value_loan_transactions?: number | null;
  total_transaction_amount?: number | null;
  total_transactions?: number | null;
  uei?: string | null;
}

/** Raw agency list entry */
export interface RawAgencyEntry {
  abbreviation?: string | null;
  active_fq?: string | null;
  active_fy?: string | null;
  agency_id?: number | null;
  agency_name?: string | null;
  agency_slug?: string | null;
  budget_authority_amount?: number | null;
  budget_authority_change?: number | null;
  congressional_justification_url?: string | null;
  has_agency_page?: boolean | null;
  icon_filename?: string | null;
  mission?: string | null;
  obligated_amount?: number | null;
  obligated_change?: number | null;
  outlay_amount?: number | null;
  outlay_change?: number | null;
  percentage_of_total_budget_authority?: number | null;
  toptier_code?: string | null;
  website?: string | null;
}

/**
 * Raw agency detail from GET /agency/{code}/ (overview).
 * This endpoint carries no budget/obligation/transaction totals — those come from
 * GET /agency/{code}/budgetary_resources/ (see RawBudgetaryResources), fetched separately.
 */
export interface RawAgencyDetail {
  abbreviation?: string | null;
  agency_id?: number | null;
  agency_overview?: {
    mission?: string | null;
    about_agency_data?: string | null;
    congression_justification?: {
      cj_title?: string | null;
      cj_pdf_url?: string | null;
      cj_html_url?: string | null;
    } | null;
  } | null;
  def_codes?: Array<{
    code?: string | null;
    public_law?: string | null;
    title?: string | null;
    group?: string | null;
    urls?: Array<{
      url?: string | null;
      name?: string | null;
    }> | null;
  }> | null;
  fiscal_year?: number | null;
  icon_filename?: string | null;
  mission?: string | null;
  name?: string | null;
  new_award_summary?: {
    quarter_dts?: string | null;
    transaction_count?: number | null;
    agency_slug?: string | null;
  } | null;
  slug?: string | null;
  sub_agency_count?: number | null;
  subtier_agency_count?: number | null;
  toptier_code?: string | null;
  website?: string | null;
}

/** Sub-agency breakdown entry */
export interface RawSubAgencyEntry {
  abbreviation?: string | null;
  name?: string | null;
  new_award_count?: number | null;
  subagency_code?: string | null;
  total_obligations?: number | null;
  transaction_count?: number | null;
}

/**
 * Raw budgetary resources entry: one fiscal year, as of that year's latest closed
 * reporting period.
 */
export interface RawBudgetaryResources {
  agency_budget_authority_amount?: number | null;
  agency_budgetary_resources?: number | null;
  agency_obligated_amount?: number | null;
  /**
   * Cumulative obligations at each reported period (1–12, 1 = October): quarterly
   * (3, 6, 9, 12) before FY2022, monthly after. Empty for a year with no submission.
   */
  agency_obligation_by_period?: Array<{
    obligated?: number | null;
    period?: number | null;
  }> | null;
  agency_total_obligated?: number | null;
  agency_total_outlayed?: number | null;
  fiscal_year?: number | null;
}

/**
 * Raw `search/spending_by_geography/` row. Only award-level results include outlays.
 */
export interface RawGeographyResult {
  aggregated_amount?: number | null;
  display_name?: string | null;
  per_capita?: number | null;
  population?: number | null;
  shape_code?: string | null;
  total_outlays?: number | null;
}

/**
 * Raw spending by category result. `recipient_duns` rows carry no `id`; they
 * carry `recipient_id` (the recipient hash) and `uei` instead, either of which
 * can be null. `defc` rows carry a null `id`. Agency-category rows carry
 * `agency_slug` — on a subagency row, the parent department's — null when the
 * agency has no published profile.
 */
export interface RawSpendingByCategoryResult {
  agency_slug?: string | null;
  amount?: number | null;
  category?: string | null;
  code?: string | null;
  description?: string | null;
  id?: number | string | null;
  name?: string | null;
  recipient_id?: string | null;
  total_outlays?: number | null;
  uei?: string | null;
}

/**
 * Raw spending over time result. The award-category obligation keys are
 * `<Category>_Obligations` where the category is the upstream's own short label:
 * direct payments are `Direct_Obligations`, not `Direct Payment_Obligations`.
 * A matching `*_Outlays` family (plus `total_outlays`) is returned alongside but
 * is null in every sampled response, so it stays unmodeled until upstream
 * populates it.
 */
export interface RawSpendingOverTimeResult {
  aggregated_amount?: number | null;
  Contract_Obligations?: number | null;
  Direct_Obligations?: number | null;
  Grant_Obligations?: number | null;
  Idv_Obligations?: number | null;
  Loan_Obligations?: number | null;
  Other_Obligations?: number | null;
  /**
   * Upstream returns exactly one shape per `group` mode, never a mix:
   * `fiscal_year` → `{fiscal_year}`, `quarter` → `{fiscal_year, quarter}`,
   * `month` → `{fiscal_year, month}` where `month` is a fiscal-year ordinal
   * (1 = October). The only calendar-native mode, `calendar_year`, returns
   * `{calendar_year}` alone with no month breakdown, and this server's `group`
   * input does not expose it.
   */
  time_period?: {
    fiscal_year?: string | null;
    quarter?: string | null;
    month?: string | null;
  } | null;
}

/** Raw disaster overview response */
export interface RawDisasterOverview {
  funding?: Array<{
    def_code?: string | null;
    amount?: number | null;
    label?: string | null;
    public_law?: string | null;
    fiscal_year?: number | null;
    title?: string | null;
    group?: string | null;
    urls?: unknown;
  }> | null;
  spending?: {
    award_obligations?: number | null;
    award_outlays?: number | null;
    face_value_of_loans?: number | null;
    total_obligations?: number | null;
    total_outlays?: number | null;
    unobligated_balance?: number | null;
  } | null;
  total_budget_authority?: number | null;
}

/**
 * Result-set totals the disaster agency, cfda, and recipient breakdowns return
 * beside the page of rows. Members vary by request: `spending_type: total` on
 * the agency breakdown carries `total_budgetary_resources`; award-level
 * responses (agency `award`, cfda, recipient) carry `award_count` instead. The
 * geography breakdown returns no totals at all.
 */
export interface RawDisasterTotals {
  award_count?: number | null;
  face_value_of_loan?: number | null;
  obligation?: number | null;
  outlay?: number | null;
  total_budgetary_resources?: number | null;
}

/** Breakdown route selector. Geography uses its own measure vocabulary. */
export type DisasterSpendingType = 'award' | 'total' | 'loans';

/** Nested paging request shared by disaster breakdowns, ranked by the requested measure. */
export interface DisasterBreakdownRequest extends Record<string, unknown> {
  filter?: { def_codes?: string[]; award_type_codes?: string[]; query?: string };
  pagination: {
    page: number;
    limit: number;
    sort: 'obligation' | 'face_value_of_loan';
    order: 'desc';
  };
}

/** Raw disaster breakdown response (agency/cfda/recipient) */
export interface RawDisasterBreakdownResponse {
  messages?: string[];
  page_metadata?: RawPageMetadata;
  results?: RawDisasterResult[];
  totals?: RawDisasterTotals | null;
}

/**
 * Raw disaster breakdown result (agency/cfda/recipient). `total_budgetary_resources`
 * is populated only on agency rows under `spending_type: total` (null under `award`).
 */
export interface RawDisasterResult {
  award_count?: number | null;
  children?: unknown[] | null;
  code?: string | null;
  count?: number | null;
  description?: string | null;
  face_value_of_loan?: number | null;
  /** A number or string on agency/cfda rows; an array of recipient hash IDs on recipient rows. */
  id?: number | string | Array<number | string> | null;
  name?: string | null;
  obligated_amount?: number | null;
  obligation?: number | null;
  outlay?: number | null;
  outlays?: number | null;
  total_budgetary_resources?: number | null;
}

/** Raw disaster geography result */
export interface RawDisasterGeoResult {
  amount?: number | null;
  award_count?: number | null;
  display_name?: string | null;
  per_capita?: number | null;
  population?: number | null;
  shape_code?: string | null;
}

/**
 * Raw Treasury Account Symbol (TAS) component of a federal account, from the
 * `children` array of GET /federal_accounts/{code}/. `code` is the full TAS
 * (e.g. `080-2020/2021-0120-000`), distinct from the parent's AGENCY-MAIN
 * `federal_account_code`. One entry per TAS under the account — bounded and
 * small (7 for 080-0120, 16 for 097-0100 against the live API).
 */
export interface RawFederalAccountChild {
  budgetary_resources_amount?: number | null;
  code?: string | null;
  gross_outlay_amount?: number | null;
  name?: string | null;
  obligated_amount?: number | null;
}

/** Raw federal account response from /federal_accounts/{code}/ */
export interface RawFederalAccount {
  account_title?: string | null;
  agency_identifier?: string | null;
  bureau_name?: string | null;
  bureau_slug?: string | null;
  children?: RawFederalAccountChild[] | null;
  federal_account_code?: string | null;
  fiscal_year?: number | string | null;
  id?: number | null;
  main_account_code?: string | null;
  parent_agency_name?: string | null;
  parent_agency_toptier_code?: string | null;
  total_budgetary_resources?: number | null;
  total_gross_outlay_amount?: number | null;
  total_obligated_amount?: number | null;
}

/**
 * Raw breakdown row from POST /federal_accounts/{code}/program_activities/total/
 * and POST /federal_accounts/{code}/object_classes/total/. Both endpoints share
 * this row shape; `type` is returned only by the program-activity route
 * (`PAC/PAN` for the legacy program activity code/name pair, `PARK` for a
 * Program Activity Reporting Key) and is absent from object-class rows.
 */
export interface RawFederalAccountBreakdownRow {
  code?: string | null;
  name?: string | null;
  obligations?: number | null;
  type?: string | null;
}

/**
 * Raw paginated response from the federal-account breakdown endpoints. Its
 * `page_metadata` carries an honest `total` (plus `limit`), so it maps onto
 * {@link RawPageMetadata} — unlike the sibling POST /awards/accounts/, which
 * reports `count` and omits `limit`.
 */
export interface RawFederalAccountBreakdownResponse {
  page_metadata?: RawPageMetadata | null;
  results?: RawFederalAccountBreakdownRow[] | null;
}

/** Raw search result row from POST /federal_accounts/ */
export interface RawFederalAccountSearchRow {
  account_id?: number | null;
  account_name?: string | null;
  account_number?: string | null;
  agency_identifier?: string | null;
  budgetary_resources?: number | null;
  managing_agency?: string | null;
  managing_agency_acronym?: string | null;
}

/** Raw paginated response from POST /federal_accounts/ */
export interface RawFederalAccountSearchResponse {
  count?: number | null;
  fy?: string | number | null;
  hasNext?: boolean | null;
  hasPrevious?: boolean | null;
  keyword?: string | null;
  limit?: number | null;
  next?: number | null;
  page?: number | null;
  previous?: number | null;
  results?: RawFederalAccountSearchRow[] | null;
}

/** Raw child award row from POST /idvs/awards/ */
export interface RawIdvChildAward {
  award_id?: number | null;
  award_type?: string | null;
  awarding_agency?: string | null;
  awarding_agency_id?: number | null;
  awarding_agency_slug?: string | null;
  description?: string | null;
  funding_agency?: string | null;
  funding_agency_id?: number | null;
  funding_agency_slug?: string | null;
  generated_unique_award_id?: string | null;
  last_date_to_order?: string | null;
  obligated_amount?: number | null;
  period_of_performance_current_end_date?: string | null;
  period_of_performance_start_date?: string | null;
  piid?: string | null;
}

/**
 * Raw paginated response from POST /idvs/awards/. Only `results` and
 * `page_metadata` are returned at the top level — the pagination fields are
 * nested, never flat. Its `page_metadata` needs its own shape rather than
 * {@link RawPageMetadata}: it carries `next`/`previous` page pointers and omits
 * the `total`, `limit`, and cursor fields that interface models.
 */
export interface RawIdvAwardsResponse {
  page_metadata?: {
    hasNext?: boolean | null;
    hasPrevious?: boolean | null;
    next?: number | null;
    page?: number | null;
    previous?: number | null;
  } | null;
  results?: RawIdvChildAward[] | null;
}

/** Raw NAICS autocomplete result */
export interface RawNaicsAutocomplete {
  naics?: string | null;
  naics_description?: string | null;
  year_retired?: number | null;
}

/** Raw PSC autocomplete result */
export interface RawPscAutocomplete {
  product_or_service_code?: string | null;
  psc_description?: string | null;
}

/** Raw CFDA autocomplete result */
export interface RawCfdaAutocomplete {
  popular_name?: string | null;
  program_number?: string | null;
  program_title?: string | null;
}

/** Raw agency autocomplete bucket row; nested arrays are unused by agency-only callers. */
export interface RawAgencyAutocomplete {
  abbreviation?: string | null | undefined;
  code?: string | null;
  name?: string | null | undefined;
  toptier_agency?: {
    code?: string | null;
    abbreviation?: string | null;
    name?: string | null;
  } | null;
}

/**
 * Raw recipient autocomplete result from POST /autocomplete/recipient/.
 * uei and duns are independent — each populates only when the search text matches that
 * specific field, so a name search leaves both null (confirmed against the live API).
 */
export interface RawRecipientAutocomplete {
  duns?: string | null;
  recipient_level?: string | null;
  recipient_name?: string | null;
  uei?: string | null;
}

/**
 * Largest `limit` POST /autocomplete/location/ answers. Its contract allows 500, but
 * 101 and above draw an HTTP 503 with an empty body (measured at the 100/101 boundary).
 */
export const LOCATION_AUTOCOMPLETE_LIMIT_MAX = 100;

/**
 * Raw response from POST /autocomplete/location/. `limit` applies to each bucket on
 * its own, an empty bucket is omitted, and a search matching nothing answers
 * `results: {}`. Names are uppercase upstream spellings (`U.S. VIRGIN ISLANDS`).
 * The `cities`, `zip_codes`, and `districts_original` buckets also
 * arrive and are not read.
 */
export interface RawLocationAutocompleteResponse {
  count?: number | null;
  messages?: string[] | null;
  results?: {
    countries?: Array<{ country_code?: string | null; country_name?: string | null }> | null;
    /** 5-digit state + county FIPS code in `county_fips`. */
    counties?: Array<{
      country_name?: string | null;
      county_fips?: string | null;
      county_name?: string | null;
      state_name?: string | null;
    }> | null;
    /**
     * `current_cd` is the postal code, a dash, and the two-digit district (`WA-07`,
     * `WY-00`). Built from award records, so it includes codes no district carries (`DC-14`).
     */
    districts_current?: Array<{
      country_name?: string | null;
      current_cd?: string | null;
      state_name?: string | null;
    }> | null;
    states?: Array<{ country_name?: string | null; state_name?: string | null }> | null;
  } | null;
}
