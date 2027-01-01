/**
 * @fileoverview Tool to look up valid code values for filter fields: NAICS, PSC, CFDA, DEF,
 * agency names, recipient names, and country, US state, county, and congressional district codes.
 * @module mcp-server/tools/definitions/autocomplete-filters.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import {
  LOCATION_AUTOCOMPLETE_LIMIT_MAX,
  type RawAgencyAutocomplete,
  type RawLocationAutocompleteResponse,
} from '@/services/usaspending/types.js';
import { getUSASpendingService } from '@/services/usaspending/usaspending-service.js';
import { countLimit, LimitClampSchema, limitClampTrailer } from './count-limit.js';
import { postalForStateFips, postalForUpstreamStateName, stateFipsForPostal } from './locations.js';
import { lookupSpelling, mergeSpellings, spellingDeadline, textVariants } from './text-variants.js';

/** Capped at the largest `limit` the code and name autocomplete routes accept; 501 is rejected with HTTP 400. */
const LIMIT = countLimit({ tool: 'usaspending_autocomplete_filters', default: 10, cap: 500 });

/** A congressional district as `autocomplete/location/` writes it: postal code, dash, two-digit district. */
const CURRENT_DISTRICT = /^([A-Z]{2})-(\d{2})$/;

const locationKind = z.enum(['state', 'county', 'district', 'country']);
type LocationKind = z.infer<typeof locationKind>;

/**
 * Rows a location filter or `shape_codes` takes, in table order: states (postal code,
 * from upstream's name), counties (5-digit FIPS code, state from its prefix), current
 * districts (state FIPS + district number), then countries. A row whose state the postal ↔ FIPS table
 * lacks is dropped, never guessed. `full` names each bucket that came back holding
 * `requested` rows, so more of that kind may exist.
 */
function mapLocationBuckets(resp: RawLocationAutocompleteResponse, requested: number) {
  const states = resp.results?.states ?? [];
  const counties = resp.results?.counties ?? [];
  const districts = resp.results?.districts_current ?? [];
  const countries = resp.results?.countries ?? [];
  const rows = [
    ...states.flatMap(({ state_name: name }) => {
      const postal = name ? postalForUpstreamStateName(name) : undefined;
      return name && postal ? [{ kind: 'state' as const, code: postal, name }] : [];
    }),
    ...counties.flatMap(({ county_fips: fips, county_name: name }) => {
      const state = fips && /^\d{5}$/.test(fips) ? postalForStateFips(fips.slice(0, 2)) : undefined;
      return fips && state
        ? [{ kind: 'county' as const, code: fips, ...(name ? { name } : {}), state }]
        : [];
    }),
    ...districts.flatMap(({ current_cd }) => {
      const match = current_cd ? CURRENT_DISTRICT.exec(current_cd) : null;
      const fips = match?.[1] ? stateFipsForPostal(match[1]) : undefined;
      return match?.[1] && fips
        ? [
            {
              kind: 'district' as const,
              code: `${fips}${match[2]}`,
              name: match[0],
              state: match[1],
            },
          ]
        : [];
    }),
    ...countries.flatMap(({ country_code: code, country_name: name }) =>
      code && /^[a-zA-Z0-9]{3}$/.test(code) && name
        ? [{ kind: 'country' as const, code: code.toUpperCase(), name }]
        : [],
    ),
  ];
  const buckets: [LocationKind, unknown[]][] = [
    ['state', states],
    ['county', counties],
    ['district', districts],
    ['country', countries],
  ];
  const full = buckets.filter(([, bucket]) => bucket.length >= requested).map(([kind]) => kind);
  return { rows, full };
}

/** Accented county names in USAspending's Census population table. Plain Rio Grande also matches Colorado. */
const ACCENTED_COUNTIES = new Map(
  [
    'Doña Ana',
    'Añasco',
    'Bayamón',
    'Canóvanas',
    'Cataño',
    'Comerío',
    'Guánica',
    'Juana Díaz',
    'Las Marías',
    'Loíza',
    'Manatí',
    'Mayagüez',
    'Peñuelas',
    'Rincón',
    'Río Grande',
    'San Germán',
    'San Sebastián',
  ].map((name) => [name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(), name]),
);

function countySpellings(value: string): string[] {
  const name = value
    .trim()
    .toLowerCase()
    .replace(/ {2,}/g, ' ')
    .replace(/ (?:county|municipio)$/, '');
  const accented = ACCENTED_COUNTIES.get(name);
  return accented ? [value, accented] : [value];
}

export const autocompleteFiltersTool = tool('usaspending_autocomplete_filters', {
  title: 'Autocomplete Codes and Names',
  description:
    'Look up valid code values for filter fields by searching free-text descriptions. Use the type parameter to select the lookup table: naics (NAICS industry codes), psc (product/service codes), cfda (CFDA/Assistance Listing program numbers), def_code (Disaster/Emergency Funding codes by code, appropriation title, or public law), awarding_agency and funding_agency (agency and sub-agency names from the awarding and the funding directory, each with its tier and top-tier parent — agency_name takes an awarding_agency match and funding_agency_name a funding_agency match; a sub-tier name shared by several parents matches under all parents), recipient (recipient names with UEI/DUNS), or location (country, US state, county, and congressional district names for usaspending_spending_by_geography shape_codes and location filters). Call this before filtering awards when you know a description but not the exact code. Returns matching codes and names for use in other tool filters.',
  annotations: { readOnlyHint: true, openWorldHint: true, idempotentHint: true },

  input: z.object({
    type: z
      .enum([
        'naics',
        'psc',
        'cfda',
        'awarding_agency',
        'funding_agency',
        'recipient',
        'location',
        'def_code',
      ])
      .describe(
        'Lookup table to search: naics (industry codes, including year_retired when reported. Awards can still carry retired codes. Include relevant current and retired codes together in naics_codes for coverage across years), psc (product/service codes, for psc_codes), cfda (Assistance Listing program numbers, for assistance_listings), def_code (Disaster/Emergency Funding codes, for def_codes), awarding_agency (awarding agency and sub-agency names, for agency_name), funding_agency (funding agency and sub-agency names, for funding_agency_name), recipient (recipient names), location (countries, US states with DC and the territories, counties, and current congressional districts, e.g. "Ukraine", "King County", "Santa Fe", "WA-07". Cities and ZIP codes are excluded). The psc_codes, assistance_listings, and def_codes filters are taken by usaspending_search_awards and the spending analytics tools.',
      ),
    search_text: z
      .string()
      .min(1)
      .describe(
        'Free-text search string (must contain non-whitespace characters). For def_code, use an exact code or part of an appropriation title or public law. For other lookups, use a description, keyword, or partial code. NAICS, PSC and CFDA combine spelling variants. Recipient names try variants only after no matches. Plain county names also find accented spellings.',
      ),
    limit: LIMIT.schema.describe(
      'Maximum number of results to return. Default 10, at most 500 per call. Agency matches combine independently capped top-tier then sub-tier buckets, preserving their order without deduplicating names; offices are excluded. Location matches combine state, county, district and country rows in that order, and upstream returns at most 100 of each kind. The recipient lookup unions three upstream match buckets (name, UEI, DUNS) and can return up to 3x this value, so its results are capped to this limit before returning — the cap keeps them in bucket order, so name matches fill the page first and identifier matches appear only in whatever room is left. To resolve a specific UEI or DUNS, pass the identifier itself as search_text. Every lookup returns at most limit rows.',
    ),
  }),

  output: z.object({
    type: z.string().describe('Lookup table searched'),
    search_text: z.string().describe('Search text used'),
    results: z
      .array(
        z
          .object({
            kind: locationKind
              .optional()
              .describe(
                'Location kind — country, US state (including DC or a territory), county or current congressional district',
              ),
            code: z
              .string()
              .optional()
              .describe(
                "Code value (NAICS, PSC, Assistance Listing/CFDA, DEF, or location code); use this in filter parameters — an Assistance Listing number goes in assistance_listings and a DEF code in def_codes. A location row's code by kind: country, 3 characters for country shape_codes (UKR, AX2). Location filters take only three-letter codes and normalize US territories to USA plus state. For state, the 2-letter postal code for a location filter's state and state shape_codes; county, the 5-digit state + county FIPS code for a location filter's county and county shape_codes; district, the 4-digit state FIPS + district number for a location filter's district and district shape_codes on usaspending_spending_by_geography. Agency rows carry toptier_code instead.",
              ),
            name: z
              .string()
              .optional()
              .describe(
                "Human-readable name or description; for awarding_agency and funding_agency, the matched agency's own name, which for a sub-agency differs from toptier_name; for location, upstream's uppercase name (WASHINGTON, KING, WA-07)",
              ),
            year_retired: z
              .number()
              .int()
              .optional()
              .describe('NAICS only: retirement year when reported by USAspending'),
            public_law: z
              .string()
              .optional()
              .describe('def_code only: public law for the funding code, when supplied'),
            disaster_group: z
              .string()
              .optional()
              .describe('def_code only: USAspending disaster grouping, when supplied'),
            state: z
              .string()
              .optional()
              .describe(
                'location only: the 2-letter postal code of the state a county or district lies in',
              ),
            abbreviation: z
              .string()
              .optional()
              .describe(
                "awarding_agency and funding_agency only: the matched agency's own abbreviation, when it has one",
              ),
            tier: z
              .enum(['toptier', 'subtier'])
              .optional()
              .describe(
                'awarding_agency and funding_agency only: toptier for a department-level agency, subtier for a component under one',
              ),
            toptier_name: z
              .string()
              .optional()
              .describe(
                'awarding_agency and funding_agency only: the top-tier parent name. Use the matched name in agency_name (from awarding_agency) or funding_agency_name (from funding_agency) on usaspending_search_awards and spending analytics to select the sub-agency; use toptier_name intentionally to select its whole parent department.',
              ),
            toptier_code: z
              .string()
              .optional()
              .describe(
                'awarding_agency and funding_agency only: the directory top-tier agency code, accepted by usaspending_get_agency',
              ),
            subtier_code: z
              .string()
              .optional()
              .describe(
                'awarding_agency and funding_agency only: the matched sub-tier agency code, when supplied',
              ),
            uei: z
              .string()
              .optional()
              .describe(
                'Unique Entity Identifier (SAM.gov) — recipient type only; populated when the search text matches a UEI',
              ),
            duns: z
              .string()
              .optional()
              .describe(
                'DUNS number (legacy) — recipient type only; populated when the search text matches a DUNS',
              ),
          })
          .describe(
            'Matched entry — code/name for code lookups, name with tier and top-tier parent for agencies, name plus optional UEI/DUNS for recipients, kind/code/name plus state for locations',
          ),
      )
      .describe('Matching codes and names'),
    total: z.number().describe('Number of results returned'),
  }),

  // Agent-facing context: echoed query parameters and result count. The autocomplete
  // endpoints return no total, so the handler asks for one row past the limit and
  // discloses truncation only when that row (or a recipient bucket overflow) came back.
  enrichment: {
    lookup_type: z.string().describe('Lookup table that was searched'),
    query: z.string().describe('Lookup search text'),
    result_count: z.number().describe('Number of matching results returned'),
    truncated: z
      .boolean()
      .optional()
      .describe(
        'True when more matches exist beyond the limit and were left out. Absent when every match was returned.',
      ),
    shown: z.number().optional().describe('Number of results returned, when truncated.'),
    cap: z.number().optional().describe('The limit that was applied, when truncated.'),
    limitClamp: LimitClampSchema,
    notice: z
      .string()
      .optional()
      .describe(
        'Alternate spellings searched or unavailable, retired NAICS guidance, a reduced limit, how to reach omitted matches, or an upstream maximum reached (500 matches or 100 rows of one location kind). Absent when none applies.',
      ),
  },

  enrichmentTrailer: {
    limitClamp: limitClampTrailer,
    notice: { render: (notice) => (notice ? `> ${escapeMarkdownInline(notice)}` : '') },
  },

  errors: [
    {
      reason: 'invalid_search_text',
      code: JsonRpcErrorCode.ValidationError,
      when: 'search_text is blank or contains only whitespace.',
      retryable: false,
      recovery: 'Provide non-whitespace search_text to look up matching codes or names.',
    },
    {
      reason: 'no_match',
      code: JsonRpcErrorCode.NotFound,
      when: 'No codes or names matched the search text; for location, no country, US state, county, or congressional district did.',
      recovery: 'Try a broader search term, different spelling, or shorter keyword fragment.',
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
      recovery: 'Retry with a longer search_text and a smaller limit to shrink the match set.',
    },
  ],

  async handler(input, ctx) {
    ctx.log.info('usaspending_autocomplete_filters', {
      type: input.type,
      search_text: input.search_text,
    });
    if (input.search_text.trim().length === 0) {
      throw ctx.fail(
        'invalid_search_text',
        'search_text must contain at least one non-whitespace character.',
        { type: input.type },
      );
    }
    const limit = LIMIT.apply(ctx, 'limit', input.limit);
    const notices = limit.notice ? [limit.notice] : [];
    const svc = getUSASpendingService();

    type ResultItem = {
      kind?: LocationKind;
      code?: string;
      name?: string;
      year_retired?: number;
      public_law?: string;
      disaster_group?: string;
      state?: string;
      abbreviation?: string;
      tier?: 'toptier' | 'subtier';
      toptier_name?: string;
      toptier_code?: string;
      subtier_code?: string;
      uei?: string;
      duns?: string;
    };
    let rawResults: ResultItem[] = [];
    /** Location buckets that came back holding `requested` rows: more of that kind may exist. */
    let fullLocationKinds: LocationKind[] = [];
    /**
     * One row past `limit` tells a capped list from one that exactly fills the page. Every
     * code and name route rejects `limit` above 500 with HTTP 400, and the location route
     * fails above 100, so at that ceiling there is no room for the extra row and a full
     * page or bucket can only say the ceiling was reached.
     */
    const requested = Math.min(
      limit.applied + 1,
      input.type === 'location' ? LOCATION_AUTOCOMPLETE_LIMIT_MAX : LIMIT.cap,
    );

    if (input.type === 'location') {
      const terms = countySpellings(input.search_text);
      const deadline = spellingDeadline(svc, terms);
      rawResults = await mergeSpellings(
        terms,
        async (term) => {
          const resp = await svc.autocompleteLocation(term, requested, ctx, ...deadline);
          const mapped = mapLocationBuckets(resp, requested);
          fullLocationKinds.push(...mapped.full);
          return mapped.rows;
        },
        (row) => `${row.kind}:${row.code}`,
        notices,
        ctx,
      );
      fullLocationKinds = [...new Set(fullLocationKinds)];
    } else if (input.type === 'def_code') {
      const codes = await svc.getDefCodesReference(ctx);
      const query = input.search_text.trim().toLowerCase();
      const exact: ResultItem[] = [];
      const byText: ResultItem[] = [];
      for (const entry of codes) {
        const codeMatch = entry.code.toLowerCase() === query;
        const textMatch =
          entry.title?.toLowerCase().includes(query) ||
          entry.public_law?.toLowerCase().includes(query);
        if (!codeMatch && !textMatch) continue;
        const row = {
          code: entry.code,
          ...(entry.title ? { name: entry.title } : {}),
          ...(entry.public_law ? { public_law: entry.public_law } : {}),
          ...(entry.disaster ? { disaster_group: entry.disaster } : {}),
        };
        (codeMatch ? exact : byText).push(row);
      }
      rawResults = [...exact, ...byText];
    } else if (input.type === 'naics' || input.type === 'psc' || input.type === 'cfda') {
      const terms = textVariants(input.search_text);
      const deadline = spellingDeadline(svc, terms);
      rawResults = await mergeSpellings<ResultItem>(
        terms,
        async (term) => {
          if (input.type === 'naics') {
            const resp = await svc.autocompleteNaics(term, requested, ctx, ...deadline);
            return (resp.results ?? []).map((r) => ({
              ...(r.naics ? { code: r.naics } : {}),
              ...(r.naics_description ? { name: r.naics_description } : {}),
              ...(typeof r.year_retired === 'number' ? { year_retired: r.year_retired } : {}),
            }));
          }
          if (input.type === 'psc') {
            const resp = await svc.autocompletePsc(term, requested, ctx, ...deadline);
            return (resp.results ?? []).map((r) => ({
              ...(r.product_or_service_code ? { code: r.product_or_service_code } : {}),
              ...(r.psc_description ? { name: r.psc_description } : {}),
            }));
          }
          const resp = await svc.autocompleteCfda(term, requested, ctx, ...deadline);
          return (resp.results ?? []).map((r) => {
            const name = r.program_title || r.popular_name;
            return {
              ...(r.program_number ? { code: r.program_number } : {}),
              ...(name ? { name } : {}),
            };
          });
        },
        (row) => row.code,
        notices,
        ctx,
      );
    } else if (input.type === 'awarding_agency' || input.type === 'funding_agency') {
      const role = input.type === 'awarding_agency' ? 'awarding' : 'funding';
      const resp = await svc.autocompleteAgency(role, input.search_text, requested, ctx);
      const mapAgency = (r: RawAgencyAutocomplete, tier: 'toptier' | 'subtier'): ResultItem => {
        const parent = tier === 'toptier' ? r : r.toptier_agency;
        return {
          ...(r.name ? { name: r.name } : {}),
          ...(r.abbreviation ? { abbreviation: r.abbreviation } : {}),
          tier,
          ...(parent?.name ? { toptier_name: parent.name } : {}),
          ...(parent?.code ? { toptier_code: parent.code } : {}),
          ...(tier === 'subtier' && r.code ? { subtier_code: r.code } : {}),
        };
      };
      rawResults = [
        ...(resp.results?.toptier_agency ?? []).map((r) => mapAgency(r, 'toptier')),
        ...(resp.results?.subtier_agency ?? []).map((r) => mapAgency(r, 'subtier')),
      ];
    } else {
      // recipient
      const terms = textVariants(input.search_text);
      const deadline = spellingDeadline(svc, terms);
      const resp = await lookupSpelling(
        terms,
        (term) => svc.autocompleteRecipient(term, requested, ctx, ...deadline),
        (response) => response.results?.length === 0,
        notices,
        ctx,
      );
      rawResults = (resp.results ?? []).map((r) => ({
        ...(r.recipient_name ? { name: r.recipient_name } : {}),
        ...(r.uei ? { uei: r.uei } : {}),
        ...(r.duns ? { duns: r.duns } : {}),
      }));
    }

    /**
     * `autocomplete/recipient/` applies `limit` per match bucket (name, UEI, DUNS) and
     * unions them. Agency autocomplete caps each tier independently; omit offices and
     * union top-tier then sub-tier rows. Location autocomplete caps each kind; union
     * states, counties, then districts. Judge truncation on the relevant bucket union
     * before the combined caller slice to `limit`.
     */
    const received = rawResults.length;
    rawResults = rawResults.slice(0, limit.applied);
    if (rawResults.some((row) => row.year_retired !== undefined)) {
      notices.push(
        'Awards can still carry retired NAICS codes. Include relevant current and retired codes together in naics_codes for coverage across years.',
      );
    }

    if (rawResults.length === 0 && input.type === 'location') {
      throw ctx.fail(
        'no_match',
        `No country, US state, county, or congressional district matched "${input.search_text}"`,
        {
          recovery: {
            hint: `Search for a country, US state, county or district such as "Ukraine", "King County" or "WA-07". Cities and ZIP codes are excluded.`,
          },
        },
      );
    }
    if (rawResults.length === 0) {
      throw ctx.fail('no_match', `No ${input.type} results matched "${input.search_text}"`, {
        recovery: {
          hint: `Try a broader search term for "${input.search_text}", or check spelling and use shorter keywords.`,
        },
      });
    }

    ctx.enrich({
      lookup_type: input.type,
      query: input.search_text,
      result_count: rawResults.length,
    });
    const narrow =
      limit.applied < LIMIT.cap
        ? `Raise limit (max ${LIMIT.cap}) or use a more specific search term.`
        : 'Use a more specific search term.';
    /**
     * A location bucket holding the probe row proves more matches of its kind even when
     * rows dropped for an unmapped state leave fewer than `limit` kept. A bucket that
     * filled the 100-row ceiling without a probe row can only say the ceiling was reached.
     */
    const truncated =
      received > limit.applied || (requested > limit.applied && fullLocationKinds.length > 0);
    const kindsAtCeiling = requested <= limit.applied ? fullLocationKinds : [];
    if (truncated) {
      /**
       * The recipient cap is a head-slice over name-then-UEI-then-DUNS, and upstream
       * fills the name bucket to the requested size on its own whenever the corpus
       * allows. So a saturated recipient page holds name matches only, and raising
       * `limit` raises the name bucket with it — it never reaches the identifier buckets
       * behind it. Pointing that caller at `limit` alone would misdirect them.
       */
      notices.push(
        input.type === 'recipient'
          ? `More matches exist beyond limit. ${narrow} Matches on a UEI or DUNS are not reachable this way once name matches fill the page; to resolve one, pass the identifier itself as search_text.`
          : `More matches exist beyond limit. ${narrow}`,
      );
    } else if (
      input.type !== 'location' &&
      input.type !== 'def_code' &&
      requested === limit.applied &&
      received === limit.applied
    ) {
      notices.push(
        `Returned the upstream maximum of ${LIMIT.cap} matches, so more may exist. ${narrow}`,
      );
    }
    if (kindsAtCeiling.length > 0) {
      notices.push(
        `Upstream returns at most ${LOCATION_AUTOCOMPLETE_LIMIT_MAX} location matches of each kind, and the ${kindsAtCeiling.join(' and ')} matches reached it, so more may exist. Use a more specific search term.`,
      );
    }
    // `notice` is last-wins and `truncated({ guidance })` writes it too, so every sentence joins into one write.
    if (truncated) {
      ctx.enrich.truncated({
        shown: rawResults.length,
        cap: limit.applied,
        guidance: notices.join(' '),
      });
    } else if (notices.length) {
      ctx.enrich.notice(notices.join(' '));
    }
    return {
      type: input.type,
      search_text: input.search_text,
      results: rawResults,
      total: rawResults.length,
    };
  },

  format: (result) => {
    const lines = [
      `## Autocomplete: ${escapeMarkdownInline(result.type)} — "${escapeMarkdownInline(result.search_text)}"`,
      '',
    ];
    for (const r of result.results) {
      const parts: string[] = [];
      if (r.kind) parts.push(`**Kind:** ${escapeMarkdownInline(r.kind)}`);
      if (r.code) parts.push(`**Code:** ${escapeMarkdownInline(r.code)}`);
      if (r.name)
        parts.push(
          `**Name:** ${escapeMarkdownInline(r.name)}${r.abbreviation ? ` (${escapeMarkdownInline(r.abbreviation)})` : ''}`,
        );
      if (r.year_retired !== undefined) parts.push(`**Year retired:** ${r.year_retired}`);
      if (r.state) parts.push(`**State:** ${escapeMarkdownInline(r.state)}`);
      if (r.tier) parts.push(`**Tier:** ${escapeMarkdownInline(r.tier)}`);
      if (r.toptier_name)
        parts.push(
          `**Top-tier agency:** ${escapeMarkdownInline(r.toptier_name)}${r.toptier_code ? ` (toptier_code ${escapeMarkdownInline(r.toptier_code)})` : ''}`,
        );
      if (r.uei) parts.push(`**UEI:** ${escapeMarkdownInline(r.uei)}`);
      if (r.subtier_code) parts.push(`**Sub-tier code:** ${escapeMarkdownInline(r.subtier_code)}`);
      if (r.duns) parts.push(`**DUNS:** ${escapeMarkdownInline(r.duns)}`);
      if (r.public_law) parts.push(`**Public Law:** ${escapeMarkdownInline(r.public_law)}`);
      if (r.disaster_group)
        parts.push(`**Disaster Group:** ${escapeMarkdownInline(r.disaster_group)}`);
      lines.push(`- ${parts.join(' | ')}`);
    }
    lines.push(`\n**Total:** ${result.total}`);
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
