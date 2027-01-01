/**
 * @fileoverview Tool to fetch full details of a federal award by its generated ID.
 * @module mcp-server/tools/definitions/get-award.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { IdvAmountsSchema } from '@/services/usaspending/idv-amounts.js';
import type { RawAwardDetail } from '@/services/usaspending/types.js';
import { getUSASpendingService } from '@/services/usaspending/usaspending-service.js';
import { formatCurrency } from './formatting.js';
import {
  renderUnavailableSections,
  settleSection,
  type UnavailableSection,
  unavailableSectionSchema,
} from './unavailable-sections.js';

type Present<T> = { [K in keyof T]?: Exclude<T[K], null | undefined> };

/**
 * Keeps the members upstream populated — dropping null, undefined, and empty
 * strings, keeping zeros — and returns undefined when none are left, so an
 * all-null upstream block emits no key rather than `{}`. A member that is itself
 * a `compact()` result is dropped the same way when it came back empty.
 */
function compact<T extends Record<string, unknown>>(fields: T): Present<T> | undefined {
  const entries = Object.entries(fields).filter(
    ([, value]) => value !== null && value !== undefined && value !== '',
  );
  return entries.length ? (Object.fromEntries(entries) as Present<T>) : undefined;
}

/**
 * Upstream sends the offer count as a string. A whole number becomes a number;
 * any other text is kept as sent rather than dropped.
 */
function offersReceived(value: string | null | undefined): number | string | null | undefined {
  return value && /^\d+$/.test(value) && Number.isSafeInteger(Number(value))
    ? Number(value)
    : value;
}

/** An upstream code with its description — the shape `naics` and `product_or_service_code` use. */
const codedValue = (what: string, meaning: string) =>
  z
    .object({
      code: z.string().optional().describe(`${what} code`),
      description: z.string().optional().describe(`${what} description`),
    })
    .optional()
    .describe(meaning);

/** Renders a code and its description as `CODE — DESCRIPTION`, either alone when the other is absent. */
const codeLine = (value: { code?: string | undefined; description?: string | undefined }) =>
  escapeMarkdownInline([value.code, value.description].filter(Boolean).join(' — '));

/** The awarding or funding agency hierarchy upstream sends, with its office. */
const agencyHierarchy = (agency: RawAwardDetail['awarding_agency']) =>
  compact({
    toptier_name: agency?.toptier_agency?.name,
    toptier_code: agency?.toptier_agency?.code,
    toptier_slug: agency?.toptier_agency?.slug,
    subtier_name: agency?.subtier_agency?.name,
    subtier_code: agency?.subtier_agency?.code,
    subtier_abbreviation: agency?.subtier_agency?.abbreviation,
    office_name: agency?.office_agency_name,
  });

/** Renders one agency hierarchy: `TOP / SUB (ABBR) (code: X) (sub-tier code: Y) (slug: Z)`. */
const agencyLine = (agency: {
  toptier_name?: string | undefined;
  toptier_code?: string | undefined;
  toptier_slug?: string | undefined;
  subtier_name?: string | undefined;
  subtier_code?: string | undefined;
  subtier_abbreviation?: string | undefined;
}) =>
  `${escapeMarkdownInline(agency.toptier_name ?? 'N/A')}${agency.subtier_name ? ` / ${escapeMarkdownInline(agency.subtier_name)}` : ''}${agency.subtier_abbreviation ? ` (${escapeMarkdownInline(agency.subtier_abbreviation)})` : ''}${agency.toptier_code ? ` (code: ${escapeMarkdownInline(agency.toptier_code)})` : ''}${agency.subtier_code ? ` (sub-tier code: ${escapeMarkdownInline(agency.subtier_code)})` : ''}${agency.toptier_slug ? ` (slug: ${escapeMarkdownInline(agency.toptier_slug)})` : ''}`;

/** Sent for a funding-opportunity member that does not apply to the award. */
const NOT_APPLICABLE = 'NOT APPLICABLE';

/** Sent as `goals` for an opportunity issued before the goals element existed: no goals text exists. */
const NO_GOALS_TEXT =
  'THE FUNDING OPPORTUNITY WAS ISSUED PRIOR TO THE AVAILABILITY OF THE FUNDING OPPORTUNITY GOALS TEXT DATA ELEMENT';

/**
 * The value as sent, or undefined when it is null, blank, or one of `placeholders`
 * (compared trimmed and case-insensitively).
 */
function reported(
  value: string | null | undefined,
  placeholders: readonly string[],
): string | undefined {
  if (value == null) return;
  const normalized = value.trim().toUpperCase();
  return normalized && !placeholders.includes(normalized) ? value : undefined;
}

export const getAwardTool = tool('usaspending_get_award', {
  title: 'Get Award Details',
  description:
    'Fetch full details of a federal award by its generated unique award ID. Returns contract or assistance award data including recipient identity (UEI, parent organization, business categories, executive compensation), the awarding and funding agency hierarchy with each office, period of performance, place of performance with its county code, Assistance Listings with the obligation under each, loan face value and subsidy cost for loans, cost share (non_federal_funding, total_funding) and the funding opportunity for assistance awards that report them, funding account linkages (account_obligations_by_defc), parent IDV information, and subaward count and total. For contracts and IDVs it also returns competition (extent competed, solicitation procedure, set-aside, the authority for not competing, the fair-opportunity status of an order under a multiple-award IDV, offers received) and contract_pricing. Use generated_internal_id values from usaspending_search_awards as input. Recipient and parent recipient hashes can be passed to usaspending_get_recipient; NAICS codes can be used in usaspending_search_awards filters, Assistance Listing numbers in its assistance_listings filter, and the place of performance county_code with state_code in its location_filter. On IDVs, total_obligation covers the IDV record and idv_amounts summarizes the child and grandchild awards. Use usaspending_get_idv_awards to list them.',
  annotations: { readOnlyHint: true, openWorldHint: false, idempotentHint: true },

  input: z.object({
    award_id: z
      .string()
      .min(1)
      .describe(
        'Generated unique award ID (e.g., CONT_AWD_FA862118F6251_9700_FA862115D6276_9700) — use generated_internal_id from usaspending_search_awards',
      ),
  }),

  output: z.object({
    generated_unique_award_id: z.string().optional().describe('Generated unique award ID'),
    piid: z.string().optional().describe('Procurement Instrument Identifier (for contracts)'),
    fain: z.string().optional().describe('Federal Award Identification Number (for assistance)'),
    type: z.string().optional().describe('Award type code'),
    type_description: z.string().optional().describe('Human-readable award type'),
    category: z
      .string()
      .optional()
      .describe('Award category: contract, idv, grant, loans, direct payment, insurance, or other'),
    description: z.string().optional().describe('Award description'),
    total_obligation: z
      .number()
      .optional()
      .describe(
        'Total obligation in USD on this award record. For IDVs, order obligations are reported separately in idv_amounts.',
      ),
    idv_amounts: IdvAmountsSchema.optional().describe(
      'Order amounts and counts for IDV awards. Child awards are direct orders; grandchild awards are orders placed under child IDVs. Absent when the side read fails (see unavailable_sections).',
    ),
    total_outlays: z.number().optional().describe('Total outlay amount in USD'),
    total_account_obligation: z
      .number()
      .optional()
      .describe('Total federal-account obligation in USD'),
    total_account_outlay: z.number().optional().describe('Total federal-account outlay in USD'),
    base_exercised_options: z
      .number()
      .optional()
      .describe('Base and exercised options value in USD when reported for contracts or IDVs'),
    base_and_all_options_value: z
      .number()
      .optional()
      .describe('Base and all options value in USD (contracts)'),
    total_loan_value: z
      .number()
      .optional()
      .describe(
        'Face value of the loan in USD (category "loans" only). A loan reports its value here, not in total_obligation, which is often 0.',
      ),
    total_subsidy_cost: z
      .number()
      .optional()
      .describe(
        'Estimated cost to the government of the loan subsidy in USD (category "loans" only)',
      ),
    non_federal_funding: z
      .number()
      .optional()
      .describe(
        'Non-federal (recipient cost-share) funding in USD, zero kept; assistance awards only, and absent on loans, which report a placeholder 0',
      ),
    total_funding: z
      .number()
      .optional()
      .describe(
        'Federal plus non-federal funding in USD: total_obligation + non_federal_funding; assistance awards only, and absent on loans, which report a placeholder 0',
      ),
    subaward_count: z
      .number()
      .optional()
      .describe('Number of subawards; use with usaspending_get_award_subawards'),
    total_subaward_amount: z
      .number()
      .optional()
      .describe('Total amount of the subawards in USD; absent when upstream reports none'),
    date_signed: z.string().optional().describe('Date award was signed (YYYY-MM-DD)'),
    last_modified_date: z
      .string()
      .optional()
      .describe('Reported award record modification date (YYYY-MM-DD)'),
    solicitation_id: z
      .string()
      .optional()
      .describe(
        'Solicitation number on the latest contract or IDV transaction. Search this number in SAM.gov Contract Opportunities.',
      ),
    period_of_performance: z
      .object({
        start_date: z.string().optional().describe('Performance start date (YYYY-MM-DD)'),
        end_date: z.string().optional().describe('Performance end date (YYYY-MM-DD)'),
        potential_end_date: z
          .string()
          .optional()
          .describe('Potential end date including options (YYYY-MM-DD)'),
      })
      .optional()
      .describe('Period of performance dates'),
    place_of_performance: z
      .object({
        city_name: z.string().optional().describe('City of performance'),
        state_code: z.string().optional().describe('State code of performance'),
        country_code: z
          .string()
          .optional()
          .describe('Three-letter country code of performance (e.g. USA)'),
        zip5: z.string().optional().describe('ZIP code of performance'),
        congressional_code: z
          .string()
          .optional()
          .describe('Congressional district of performance, preserving leading zeros'),
        county_name: z.string().optional().describe('County of performance'),
        county_code: z
          .string()
          .optional()
          .describe(
            'Three-digit county FIPS code of performance, preserving leading zeros. With state_code it fills usaspending_search_awards location_filter.county and location_filter.state.',
          ),
      })
      .optional()
      .describe('Place of performance; absent when upstream reports no location fields'),
    recipient: z
      .object({
        recipient_name: z.string().optional().describe('Recipient legal business name'),
        uei: z.string().optional().describe('Recipient Unique Entity Identifier'),
        recipient_id: z
          .string()
          .optional()
          .describe('Recipient hash ID — pass to usaspending_get_recipient for full profile'),
        parent_recipient_name: z.string().optional().describe('Parent organization name'),
        parent_uei: z.string().optional().describe('Parent organization Unique Entity Identifier'),
        parent_recipient_id: z
          .string()
          .optional()
          .describe(
            'Parent recipient hash ID (ends in -P) — pass to usaspending_get_recipient for the parent organization profile',
          ),
        business_categories: z
          .array(z.string())
          .optional()
          .describe(
            'Recipient business category names (e.g. "Higher Education", "U.S. Local Government") — not the codes usaspending_get_recipient returns as business_types',
          ),
        location: z
          .object({
            city_name: z.string().optional().describe('Recipient city'),
            state_code: z.string().optional().describe('Recipient state code'),
            zip5: z.string().optional().describe('Recipient ZIP code, preserving leading zeros'),
            congressional_code: z
              .string()
              .optional()
              .describe('Recipient congressional district, preserving leading zeros'),
            county_name: z.string().optional().describe('Recipient county'),
            county_code: z
              .string()
              .optional()
              .describe('Recipient three-digit county FIPS code, preserving leading zeros'),
            country_code: z
              .string()
              .optional()
              .describe('Recipient three-letter country code (e.g. USA)'),
          })
          .optional()
          .describe('Recipient address; absent when upstream reports no location fields'),
        executive_compensation: z
          .array(
            z
              .object({
                name: z.string().optional().describe('Officer name as upstream sends it'),
                amount: z.number().optional().describe('Total compensation in USD'),
              })
              .describe('One highly compensated officer'),
          )
          .optional()
          .describe(
            "The recipient's highest-compensated officers in upstream order. It describes the recipient, so every award to that recipient carries the same list; absent when upstream reports no officer.",
          ),
      })
      .optional()
      .describe('Recipient details'),
    awarding_agency: z
      .object({
        toptier_name: z.string().optional().describe('Top-tier agency name'),
        toptier_code: z.string().optional().describe('Top-tier agency code'),
        toptier_slug: z.string().optional().describe('Top-tier agency slug'),
        subtier_name: z.string().optional().describe('Sub-tier agency name'),
        subtier_code: z.string().optional().describe('Sub-tier agency code, e.g. 7529'),
        subtier_abbreviation: z
          .string()
          .optional()
          .describe('Sub-tier agency abbreviation, e.g. NIH'),
        office_name: z
          .string()
          .optional()
          .describe(
            'Awarding office within the sub-tier, e.g. NIH National Institute of Allergy and Infectious Diseases',
          ),
      })
      .optional()
      .describe('Awarding agency hierarchy'),
    funding_agency: z
      .object({
        toptier_name: z.string().optional().describe('Top-tier funding agency name'),
        toptier_code: z.string().optional().describe('Top-tier funding agency code'),
        toptier_slug: z
          .string()
          .optional()
          .describe('Same as awarding_agency.toptier_slug, for the funding agency.'),
        subtier_name: z.string().optional().describe('Sub-tier funding agency name'),
        subtier_code: z
          .string()
          .optional()
          .describe('Same as awarding_agency.subtier_code, for the funding sub-tier.'),
        subtier_abbreviation: z
          .string()
          .optional()
          .describe('Same as awarding_agency.subtier_abbreviation, for the funding sub-tier.'),
        office_name: z
          .string()
          .optional()
          .describe('Funding office; may differ from awarding_agency.office_name.'),
      })
      .optional()
      .describe('Funding agency hierarchy'),
    parent_award: z
      .object({
        award_id: z.string().optional().describe('Parent award display ID'),
        generated_unique_award_id: z
          .string()
          .optional()
          .describe(
            'Parent award chaining ID — pass to usaspending_get_award for parent IDV details',
          ),
        agency_name: z.string().optional().describe('Parent award agency name'),
        type_description: z.string().optional().describe('Parent award type description'),
      })
      .optional()
      .describe('Parent IDV information (contracts only)'),
    naics: z
      .object({
        code: z.string().optional().describe('NAICS industry code'),
        description: z.string().optional().describe('NAICS industry description'),
      })
      .optional()
      .describe('NAICS code (contracts)'),
    product_or_service_code: z
      .object({
        code: z.string().optional().describe('PSC product or service code'),
        description: z.string().optional().describe('PSC description'),
      })
      .optional()
      .describe('Product or service code (contracts)'),
    contract_pricing: codedValue(
      'Contract pricing type',
      'Type of contract pricing, e.g. J FIRM FIXED PRICE (contracts and IDVs)',
    ),
    competition: z
      .object({
        extent_competed: codedValue(
          'Extent competed',
          'Whether the action was competed, e.g. A FULL AND OPEN COMPETITION, C NOT COMPETED',
        ),
        solicitation_procedures: codedValue(
          'Solicitation procedure',
          'How offers were solicited, e.g. NP NEGOTIATED PROPOSAL/QUOTE, SSS ONLY ONE SOURCE',
        ),
        type_set_aside: codedValue(
          'Set-aside type',
          'Set-aside used, e.g. SBA SMALL BUSINESS SET ASIDE - TOTAL, NONE when no set-aside was used',
        ),
        other_than_full_and_open: codedValue(
          'Other than full and open competition',
          'The authority for not competing, reported when extent_competed is not competed, e.g. PI PUBLIC INTEREST (FAR 6.302-7)',
        ),
        fair_opportunity_limited: codedValue(
          'Fair opportunity',
          'Fair-opportunity status of an order placed under a multiple-award IDV, e.g. FAIR FAIR OPPORTUNITY GIVEN, or the exception that limited it',
        ),
        number_of_offers_received: z
          .union([
            z.number().describe('Offer count'),
            z.string().describe('Upstream offer text that is not a whole number'),
          ])
          .optional()
          .describe(
            'Number of offers received: a number when upstream reports a whole number, otherwise the upstream text as sent',
          ),
      })
      .optional()
      .describe(
        'Competition data from the latest contract transaction (contracts and IDVs); each attribute is omitted when upstream reports it null, and the block is absent when every attribute is',
      ),
    assistance_listings: z
      .array(
        z
          .object({
            number: z
              .string()
              .optional()
              .describe(
                'Assistance Listing (CFDA) number, e.g. 93.855 — usable in usaspending_search_awards assistance_listings',
              ),
            title: z.string().optional().describe('Assistance Listing program title'),
            obligation: z
              .number()
              .optional()
              .describe('Federal obligation in USD made under this listing'),
          })
          .describe('One Assistance Listing funding the award'),
      )
      .optional()
      .describe(
        'Every Assistance Listing (CFDA program) funding the award, in upstream order; absent for contracts and IDVs',
      ),
    funding_opportunity: z
      .object({
        number: z.string().optional().describe('Funding opportunity number, e.g. PA-24-254'),
        goals: z.string().optional().describe('Funding opportunity goals text'),
      })
      .optional()
      .describe(
        'The funding opportunity the assistance award was made under. Upstream placeholders (NOT APPLICABLE, and the sentence saying no goals text exists) are dropped; absent when nothing remains.',
      ),
    account_outlays_by_defc: z
      .array(
        z
          .object({
            code: z.string().optional().describe('DEF code identifying the emergency supplemental'),
            amount: z.number().optional().describe('Outlay amount in USD for this DEF code'),
          })
          .describe('DEF code entry with code and outlay amount'),
      )
      .optional()
      .describe('Federal-account outlays by Disaster/Emergency Funding code in upstream order'),
    account_obligations_by_defc: z
      .array(
        z
          .object({
            code: z.string().optional().describe('DEF code identifying the emergency supplemental'),
            amount: z.number().optional().describe('Obligation amount in USD for this DEF code'),
          })
          .describe('DEF code entry with code and obligation amount'),
      )
      .optional()
      .describe(
        'Funding breakdown by Disaster/Emergency Funding (DEF) code — links to disaster appropriations',
      ),
  }),

  enrichment: {
    unavailable_sections: z
      .array(unavailableSectionSchema(['idv_amounts'], 'The IDV order amounts failed to load'))
      .optional()
      .describe('A side read failed; the award record was still returned.'),
  },

  enrichmentTrailer: {
    unavailable_sections: { render: renderUnavailableSections },
  },

  errors: [
    {
      reason: 'award_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'No award exists for the given award ID.',
      recovery:
        'Verify the award_id from usaspending_search_awards results. IDs are case-sensitive and use the generated_internal_id format.',
    },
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
      recovery:
        'Retry the request; award detail is a single record, so there is nothing to narrow.',
    },
  ],

  async handler(input, ctx) {
    ctx.log.info('usaspending_get_award', { award_id: input.award_id });
    const svc = getUSASpendingService();
    const startedAt = Date.now();
    const r = await svc.getAward(input.award_id, ctx);

    if (!r || (!r.generated_unique_award_id && !r.piid && !r.fain)) {
      throw ctx.fail('award_not_found', `Award not found: ${input.award_id}`);
    }

    const unavailable: UnavailableSection<'idv_amounts'>[] = [];
    const [idvLeg] =
      r.category === 'idv'
        ? await Promise.allSettled([
            svc.getIdvAmounts(r.generated_unique_award_id || input.award_id, ctx, startedAt),
          ])
        : [];
    const idvAmounts = idvLeg && settleSection(ctx, 'idv_amounts', idvLeg, unavailable);
    if (unavailable.length) ctx.enrich({ unavailable_sections: unavailable });

    const contractData = r.latest_transaction_contract_data;
    const solicitation =
      r.category === 'contract' || r.category === 'idv'
        ? reported(contractData?.solicitation_identifier, [NOT_APPLICABLE])
        : undefined;
    const pop = r.place_of_performance;
    const rcp = r.recipient;

    const periodOfPerformance = compact({
      start_date: r.period_of_performance?.start_date,
      end_date: r.period_of_performance?.end_date,
      /**
       * Upstream returns this one as "YYYY-MM-DD HH:MM:SS" while its siblings are plain
       * dates; the time component is always midnight, so drop it for a single shape.
       */
      potential_end_date: r.period_of_performance?.potential_end_date?.slice(0, 10),
    });
    const placeOfPerformance = compact({
      city_name: pop?.city_name,
      state_code: pop?.state_code,
      country_code: pop?.location_country_code,
      zip5: pop?.zip5,
      congressional_code: pop?.congressional_code,
      county_name: pop?.county_name,
      county_code: pop?.county_code,
    });
    const recipientLocation = compact({
      city_name: rcp?.location?.city_name,
      state_code: rcp?.location?.state_code,
      country_code: rcp?.location?.location_country_code,
      zip5: rcp?.location?.zip5,
      congressional_code: rcp?.location?.congressional_code,
      county_name: rcp?.location?.county_name,
      county_code: rcp?.location?.county_code,
    });
    const contractPricing = compact({
      code: contractData?.type_of_contract_pricing,
      description: contractData?.type_of_contract_pricing_description,
    });
    const competition = compact({
      extent_competed: compact({
        code: contractData?.extent_competed,
        description: contractData?.extent_competed_description,
      }),
      solicitation_procedures: compact({
        code: contractData?.solicitation_procedures,
        description: contractData?.solicitation_procedures_description,
      }),
      type_set_aside: compact({
        code: contractData?.type_set_aside,
        description: contractData?.type_set_aside_description,
      }),
      other_than_full_and_open: compact({
        code: contractData?.other_than_full_and_open,
        description: contractData?.other_than_full_and_open_description,
      }),
      fair_opportunity_limited: compact({
        code: contractData?.fair_opportunity_limited,
        description: contractData?.fair_opportunity_limited_description,
      }),
      number_of_offers_received: offersReceived(contractData?.number_of_offers_received),
    });
    const businessCategories = rcp?.business_categories?.length
      ? rcp.business_categories
      : undefined;
    const recipientIdentity = compact({
      recipient_name: rcp?.recipient_name,
      uei: rcp?.recipient_uei,
      recipient_id: rcp?.recipient_hash,
      parent_recipient_name: rcp?.parent_recipient_name,
      parent_uei: rcp?.parent_recipient_uei,
      parent_recipient_id: rcp?.parent_recipient_hash,
    });
    // Upstream always sends five rows; unreported officers are all-null rows.
    const executiveCompensation = (r.executive_details?.officers ?? []).flatMap((officer) => {
      const entry = compact({ name: officer.name, amount: officer.amount });
      return entry ? [entry] : [];
    });
    const recipient =
      recipientIdentity || businessCategories || recipientLocation || executiveCompensation.length
        ? {
            ...recipientIdentity,
            ...(businessCategories ? { business_categories: businessCategories } : {}),
            ...(recipientLocation ? { location: recipientLocation } : {}),
            ...(executiveCompensation.length
              ? { executive_compensation: executiveCompensation }
              : {}),
          }
        : undefined;
    const awardingAgency = agencyHierarchy(r.awarding_agency);
    const fundingAgency = agencyHierarchy(r.funding_agency);
    const fundingOpportunity = compact({
      number: reported(r.funding_opportunity?.number, [NOT_APPLICABLE]),
      goals: reported(r.funding_opportunity?.goals, [NOT_APPLICABLE, NO_GOALS_TEXT]),
    });
    const parentAward = compact({
      award_id: r.parent_award?.piid,
      generated_unique_award_id: r.parent_award?.generated_unique_award_id,
      agency_name: r.parent_award?.agency_name,
      type_description: r.parent_award?.idv_type_description,
    });
    const assistanceListings = (r.cfda_info ?? []).flatMap((listing) => {
      const entry = compact({
        number: listing.cfda_number,
        title: listing.cfda_title,
        obligation: listing.federal_action_obligation_amount,
      });
      return entry ? [entry] : [];
    });
    // Non-loans carry placeholder zeros in the loan fields; loans carry them in the cost-share fields.
    const isLoan = r.category === 'loans';
    const accountOutlays = (r.account_outlays_by_defc ?? []).flatMap((row) => {
      const entry = compact({ code: row.code, amount: row.amount });
      return entry ? [entry] : [];
    });

    return {
      ...(r.generated_unique_award_id
        ? { generated_unique_award_id: r.generated_unique_award_id }
        : {}),
      ...(r.piid ? { piid: r.piid } : {}),
      ...(r.fain ? { fain: r.fain } : {}),
      ...(r.type ? { type: r.type } : {}),
      ...(r.type_description ? { type_description: r.type_description } : {}),
      ...(r.category ? { category: r.category } : {}),
      ...(r.description ? { description: r.description } : {}),
      ...(typeof r.total_obligation === 'number' ? { total_obligation: r.total_obligation } : {}),
      ...(idvAmounts ? { idv_amounts: idvAmounts } : {}),
      ...(typeof r.total_outlay === 'number' ? { total_outlays: r.total_outlay } : {}),
      ...(typeof r.total_account_obligation === 'number'
        ? { total_account_obligation: r.total_account_obligation }
        : {}),
      ...(typeof r.total_account_outlay === 'number'
        ? { total_account_outlay: r.total_account_outlay }
        : {}),
      ...(typeof r.base_exercised_options === 'number'
        ? { base_exercised_options: r.base_exercised_options }
        : {}),
      ...(accountOutlays.length ? { account_outlays_by_defc: accountOutlays } : {}),
      ...(typeof r.base_and_all_options === 'number'
        ? { base_and_all_options_value: r.base_and_all_options }
        : {}),
      ...(isLoan && typeof r.total_loan_value === 'number'
        ? { total_loan_value: r.total_loan_value }
        : {}),
      ...(isLoan && typeof r.total_subsidy_cost === 'number'
        ? { total_subsidy_cost: r.total_subsidy_cost }
        : {}),
      ...(!isLoan && typeof r.non_federal_funding === 'number'
        ? { non_federal_funding: r.non_federal_funding }
        : {}),
      ...(!isLoan && typeof r.total_funding === 'number' ? { total_funding: r.total_funding } : {}),
      ...(typeof r.subaward_count === 'number' ? { subaward_count: r.subaward_count } : {}),
      ...(typeof r.total_subaward_amount === 'number'
        ? { total_subaward_amount: r.total_subaward_amount }
        : {}),
      ...(r.date_signed ? { date_signed: r.date_signed } : {}),
      ...(r.period_of_performance?.last_modified_date
        ? { last_modified_date: r.period_of_performance.last_modified_date.slice(0, 10) }
        : {}),
      ...(solicitation ? { solicitation_id: solicitation } : {}),
      ...(periodOfPerformance ? { period_of_performance: periodOfPerformance } : {}),
      ...(placeOfPerformance ? { place_of_performance: placeOfPerformance } : {}),
      ...(recipient ? { recipient } : {}),
      ...(awardingAgency ? { awarding_agency: awardingAgency } : {}),
      ...(fundingAgency ? { funding_agency: fundingAgency } : {}),
      ...(parentAward ? { parent_award: parentAward } : {}),
      ...(contractData?.naics
        ? {
            naics: {
              code: contractData.naics,
              ...(contractData.naics_description
                ? { description: contractData.naics_description }
                : {}),
            },
          }
        : {}),
      ...(contractData?.product_or_service_code
        ? {
            product_or_service_code: {
              code: contractData.product_or_service_code,
              ...(contractData.product_or_service_description
                ? { description: contractData.product_or_service_description }
                : {}),
            },
          }
        : {}),
      ...(contractPricing ? { contract_pricing: contractPricing } : {}),
      ...(competition ? { competition } : {}),
      ...(assistanceListings.length ? { assistance_listings: assistanceListings } : {}),
      ...(fundingOpportunity ? { funding_opportunity: fundingOpportunity } : {}),
      ...(r.account_obligations_by_defc?.length
        ? {
            account_obligations_by_defc: r.account_obligations_by_defc
              .filter((d) => d.code || typeof d.amount === 'number')
              .map((d) => ({
                ...(d.code ? { code: d.code } : {}),
                ...(typeof d.amount === 'number' ? { amount: d.amount } : {}),
              })),
          }
        : {}),
    };
  },

  format: (result) => {
    const lines: string[] = ['## Award Details'];
    if (result.generated_unique_award_id)
      lines.push(`**Award ID:** ${escapeMarkdownInline(result.generated_unique_award_id)}`);
    if (result.piid) lines.push(`**PIID:** ${escapeMarkdownInline(result.piid)}`);
    if (result.fain) lines.push(`**FAIN:** ${escapeMarkdownInline(result.fain)}`);
    if (result.type) lines.push(`**Type Code:** ${escapeMarkdownInline(result.type)}`);
    if (result.type_description)
      lines.push(`**Type:** ${escapeMarkdownInline(result.type_description)}`);
    if (result.category) lines.push(`**Category:** ${escapeMarkdownInline(result.category)}`);
    if (result.description)
      lines.push(`**Description:** ${escapeMarkdownInline(result.description)}`);
    if (typeof result.total_obligation === 'number')
      lines.push(`**Total Obligation:** ${formatCurrency(result.total_obligation)}`);
    if (typeof result.total_outlays === 'number')
      lines.push(`**Total Outlays:** ${formatCurrency(result.total_outlays)}`);
    if (typeof result.total_account_obligation === 'number')
      lines.push(
        `**Total Account Obligation:** ${formatCurrency(result.total_account_obligation)}`,
      );
    if (typeof result.total_account_outlay === 'number')
      lines.push(`**Total Account Outlay:** ${formatCurrency(result.total_account_outlay)}`);
    if (typeof result.base_exercised_options === 'number')
      lines.push(`**Base + Exercised Options:** ${formatCurrency(result.base_exercised_options)}`);
    if (typeof result.base_and_all_options_value === 'number')
      lines.push(`**Base + All Options:** ${formatCurrency(result.base_and_all_options_value)}`);
    if (typeof result.total_loan_value === 'number')
      lines.push(`**Total Loan Value:** ${formatCurrency(result.total_loan_value)}`);
    if (typeof result.total_subsidy_cost === 'number')
      lines.push(`**Total Subsidy Cost:** ${formatCurrency(result.total_subsidy_cost)}`);
    if (typeof result.non_federal_funding === 'number')
      lines.push(`**Non-Federal Funding:** ${formatCurrency(result.non_federal_funding)}`);
    if (typeof result.total_funding === 'number')
      lines.push(`**Total Funding:** ${formatCurrency(result.total_funding)}`);
    if (result.idv_amounts) {
      const amounts = result.idv_amounts;
      lines.push(
        `**Child Awards:** ${amounts.child_award_count.toLocaleString()}`,
        `**Child Award Obligations:** ${formatCurrency(amounts.child_award_total_obligation)}`,
        `**Child Award Base + All Options:** ${formatCurrency(amounts.child_award_base_and_all_options_value)}`,
        `**Child IDVs:** ${amounts.child_idv_count.toLocaleString()}`,
        `**Grandchild Awards:** ${amounts.grandchild_award_count.toLocaleString()}`,
        `**Grandchild Award Obligations:** ${formatCurrency(amounts.grandchild_award_total_obligation)}`,
      );
    }
    if (result.date_signed)
      lines.push(`**Date Signed:** ${escapeMarkdownInline(result.date_signed)}`);
    if (result.last_modified_date)
      lines.push(`**Last modified:** ${escapeMarkdownInline(result.last_modified_date)}`);
    if (result.solicitation_id)
      lines.push(`**Solicitation ID:** ${escapeMarkdownInline(result.solicitation_id)}`);

    if (result.period_of_performance) {
      const p = result.period_of_performance;
      lines.push(
        `**Period:** ${escapeMarkdownInline(p.start_date ?? 'N/A')} → ${escapeMarkdownInline(p.end_date ?? 'N/A')}${p.potential_end_date ? ` (potential: ${escapeMarkdownInline(p.potential_end_date)})` : ''}`,
      );
    }

    if (result.place_of_performance) {
      const pop = result.place_of_performance;
      const loc = [pop.city_name, pop.state_code, pop.zip5, pop.country_code]
        .filter(Boolean)
        .join(', ');
      if (loc) lines.push(`**Place of Performance:** ${escapeMarkdownInline(loc)}`);
      if (pop.congressional_code)
        lines.push(
          `**Performance Congressional District:** ${escapeMarkdownInline(pop.congressional_code)}`,
        );
      if (pop.county_name)
        lines.push(`**Performance County:** ${escapeMarkdownInline(pop.county_name)}`);
      if (pop.county_code)
        lines.push(`**Performance County Code:** ${escapeMarkdownInline(pop.county_code)}`);
    }

    if (result.recipient) {
      lines.push('\n### Recipient');
      if (result.recipient.recipient_name)
        lines.push(`**Name:** ${escapeMarkdownInline(result.recipient.recipient_name)}`);
      if (result.recipient.uei)
        lines.push(`**UEI:** ${escapeMarkdownInline(result.recipient.uei)}`);
      if (result.recipient.recipient_id)
        lines.push(
          `**Recipient ID (for get_recipient):** ${escapeMarkdownInline(result.recipient.recipient_id)}`,
        );
      if (result.recipient.parent_recipient_name)
        lines.push(`**Parent:** ${escapeMarkdownInline(result.recipient.parent_recipient_name)}`);
      if (result.recipient.parent_uei)
        lines.push(`**Parent UEI:** ${escapeMarkdownInline(result.recipient.parent_uei)}`);
      if (result.recipient.parent_recipient_id)
        lines.push(
          `**Parent Recipient ID (for get_recipient):** ${escapeMarkdownInline(result.recipient.parent_recipient_id)}`,
        );
      if (result.recipient.business_categories?.length)
        lines.push(
          `**Business Categories:** ${escapeMarkdownInline(result.recipient.business_categories.join(', '))}`,
        );
      if (result.recipient.location) {
        const loc = result.recipient.location;
        const address = [loc.city_name, loc.state_code, loc.zip5, loc.country_code]
          .filter(Boolean)
          .join(', ');
        if (address) lines.push(`**Location:** ${escapeMarkdownInline(address)}`);
        if (loc.congressional_code)
          lines.push(
            `**Recipient Congressional District:** ${escapeMarkdownInline(loc.congressional_code)}`,
          );
        if (loc.county_name)
          lines.push(`**Recipient County:** ${escapeMarkdownInline(loc.county_name)}`);
        if (loc.county_code)
          lines.push(`**Recipient County Code:** ${escapeMarkdownInline(loc.county_code)}`);
      }
      if (result.recipient.executive_compensation?.length) {
        lines.push('**Executive Compensation:**');
        for (const officer of result.recipient.executive_compensation)
          lines.push(
            `- ${escapeMarkdownInline(officer.name ?? 'N/A')}${typeof officer.amount === 'number' ? `: ${formatCurrency(officer.amount)}` : ''}`,
          );
      }
    }

    // A blank line ends the recipient's officer list, so neither agency line continues it.
    if (result.awarding_agency || result.funding_agency) lines.push('');
    if (result.awarding_agency) {
      lines.push(`**Awarding Agency:** ${agencyLine(result.awarding_agency)}`);
      if (result.awarding_agency.office_name)
        lines.push(
          `**Awarding Office:** ${escapeMarkdownInline(result.awarding_agency.office_name)}`,
        );
    }
    if (result.funding_agency) {
      lines.push(`**Funding Agency:** ${agencyLine(result.funding_agency)}`);
      if (result.funding_agency.office_name)
        lines.push(
          `**Funding Office:** ${escapeMarkdownInline(result.funding_agency.office_name)}`,
        );
    }

    if (result.naics)
      lines.push(
        `**NAICS:** ${escapeMarkdownInline(String(result.naics.code))}${result.naics.description ? ` — ${escapeMarkdownInline(result.naics.description)}` : ''}`,
      );
    if (result.product_or_service_code)
      lines.push(
        `**PSC:** ${escapeMarkdownInline(String(result.product_or_service_code.code))}${result.product_or_service_code.description ? ` — ${escapeMarkdownInline(result.product_or_service_code.description)}` : ''}`,
      );
    if (result.contract_pricing)
      lines.push(`**Contract Pricing:** ${codeLine(result.contract_pricing)}`);

    if (typeof result.subaward_count === 'number')
      lines.push(`**Subaward Count:** ${escapeMarkdownInline(String(result.subaward_count))}`);
    if (typeof result.total_subaward_amount === 'number')
      lines.push(`**Total Subaward Amount:** ${formatCurrency(result.total_subaward_amount)}`);

    if (result.competition) {
      const c = result.competition;
      lines.push('\n### Competition');
      if (c.extent_competed) lines.push(`**Extent Competed:** ${codeLine(c.extent_competed)}`);
      if (c.solicitation_procedures)
        lines.push(`**Solicitation Procedures:** ${codeLine(c.solicitation_procedures)}`);
      if (c.type_set_aside) lines.push(`**Set-Aside:** ${codeLine(c.type_set_aside)}`);
      if (c.other_than_full_and_open)
        lines.push(`**Other Than Full and Open:** ${codeLine(c.other_than_full_and_open)}`);
      if (c.fair_opportunity_limited)
        lines.push(`**Fair Opportunity Limited:** ${codeLine(c.fair_opportunity_limited)}`);
      if (c.number_of_offers_received !== undefined)
        lines.push(
          `**Offers Received:** ${escapeMarkdownInline(String(c.number_of_offers_received))}`,
        );
    }

    if (result.assistance_listings?.length) {
      lines.push('\n### Assistance Listings');
      for (const l of result.assistance_listings) {
        lines.push(
          `- **${escapeMarkdownInline(l.number ?? 'N/A')}**${l.title ? ` — ${escapeMarkdownInline(l.title)}` : ''}${typeof l.obligation === 'number' ? `: ${formatCurrency(l.obligation)}` : ''}`,
        );
      }
    }

    if (result.funding_opportunity) {
      const o = result.funding_opportunity;
      lines.push('\n### Funding Opportunity');
      if (o.number) lines.push(`**Number:** ${escapeMarkdownInline(o.number)}`);
      if (o.goals) lines.push(`**Goals:** ${escapeMarkdownInline(o.goals)}`);
    }

    if (result.parent_award) {
      lines.push('\n### Parent Award (IDV)');
      if (result.parent_award.award_id)
        lines.push(`**PIID:** ${escapeMarkdownInline(result.parent_award.award_id)}`);
      if (result.parent_award.generated_unique_award_id)
        lines.push(
          `**Chain ID (for get_award):** ${escapeMarkdownInline(result.parent_award.generated_unique_award_id)}`,
        );
      if (result.parent_award.agency_name)
        lines.push(`**Agency:** ${escapeMarkdownInline(result.parent_award.agency_name)}`);
      if (result.parent_award.type_description)
        lines.push(`**Type:** ${escapeMarkdownInline(result.parent_award.type_description)}`);
    }

    if (result.account_obligations_by_defc?.length) {
      lines.push('\n### Disaster/Emergency Funding (DEF Codes)');
      for (const d of result.account_obligations_by_defc) {
        lines.push(
          `- **${escapeMarkdownInline(d.code ?? 'N/A')}:** ${typeof d.amount === 'number' ? formatCurrency(d.amount) : 'N/A'}`,
        );
      }
    }

    if (result.account_outlays_by_defc?.length) {
      lines.push('\n### Account Outlays by DEF Code');
      for (const row of result.account_outlays_by_defc)
        lines.push(
          `- **${escapeMarkdownInline(row.code ?? 'N/A')}:** ${typeof row.amount === 'number' ? formatCurrency(row.amount) : 'N/A'}`,
        );
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
