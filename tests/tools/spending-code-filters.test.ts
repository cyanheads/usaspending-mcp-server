/**
 * @fileoverview The program, product/service, and emergency-funding code
 * filters — `assistance_listings`, `psc_codes`, and `def_codes` — on
 * `usaspending_search_awards` and the three `usaspending_spending_*` analytics
 * tools. Every case runs through the tool's public contract on a real
 * `USASpendingService` beneath a strict fetch fake, so assertions read the
 * request body that actually left the process, a pre-request rejection is
 * proven by an empty call log, and an upstream 4xx reaches the caller through
 * the service's own classification.
 * @module tests/tools/spending-code-filters.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { createFetchMock, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { disasterSpendingTool } from '@/mcp-server/tools/definitions/disaster-spending.tool.js';
import { searchAwardsTool } from '@/mcp-server/tools/definitions/search-awards.tool.js';
import { spendingByCategoryTool } from '@/mcp-server/tools/definitions/spending-by-category.tool.js';
import { spendingByGeographyTool } from '@/mcp-server/tools/definitions/spending-by-geography.tool.js';
import { spendingOverTimeTool } from '@/mcp-server/tools/definitions/spending-over-time.tool.js';
import { initUSASpendingService } from '@/services/usaspending/usaspending-service.js';
import { markdownText } from '../helpers/markdown-text.js';

const BASE = 'https://api.usaspending.gov/api/v2/';

/** Unrouted requests reject, so nothing in this file can reach the live API. */
const http = createFetchMock();

type ContractResult = Awaited<ReturnType<typeof runToolContract>>;

/** The JSON body of the `n`th request sent upstream. */
const sentFilters = async (n = 0) =>
  (JSON.parse(await http.calls[n]!.request.text()) as { filters: Record<string, unknown> }).filters;

const textOf = (result: ContractResult) =>
  result.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');

/** One row per analytics tool: its endpoint, a successful and an empty answer, and how to call it. */
const ANALYTICS = [
  {
    name: 'usaspending_spending_by_category',
    tool: spendingByCategoryTool,
    endpoint: `${BASE}search/spending_by_category/naics/`,
    row: { results: [{ id: 1, code: 'X', name: 'Acme', amount: 10 }], page_metadata: {} },
    empty: { results: [], page_metadata: { hasNext: false, page: 1 } },
    run: (args: Record<string, unknown>) =>
      runToolContract(spendingByCategoryTool, { category: 'naics', ...args } as never),
  },
  {
    name: 'usaspending_spending_by_geography',
    tool: spendingByGeographyTool,
    endpoint: `${BASE}search/spending_by_geography/`,
    row: { results: [{ shape_code: 'WA', display_name: 'Washington', aggregated_amount: 10 }] },
    empty: { results: [] },
    run: (args: Record<string, unknown>) =>
      runToolContract(spendingByGeographyTool, {
        scope: 'place_of_performance',
        geo_layer: 'state',
        ...args,
      } as never),
  },
  {
    name: 'usaspending_spending_over_time',
    tool: spendingOverTimeTool,
    endpoint: `${BASE}search/spending_over_time/`,
    row: { results: [{ time_period: { fiscal_year: '2024' }, aggregated_amount: 10 }] },
    empty: { results: [] },
    run: (args: Record<string, unknown>) =>
      runToolContract(spendingOverTimeTool, { group: 'fiscal_year', ...args } as never),
  },
] as const;

type AnalyticsCase = (typeof ANALYTICS)[number];

const answer = (endpoint: string, body: unknown) =>
  http.route({ method: 'POST', match: endpoint, respond: Response.json(body) });

const SEARCH_ENDPOINT = `${BASE}search/spending_by_award/`;
/**
 * Routes one award search answer and its count: `rows.length` in every award-type
 * group. The search leaves first, so its body stays at its own call index.
 */
const answerSearch = (rows: Record<string, unknown>[] = [{ 'Award ID': 'A1' }]) => {
  answer(SEARCH_ENDPOINT, { results: rows, page_metadata: { page: 1, hasNext: false } });
  const n = rows.length;
  answer(`${BASE}search/spending_by_award_count/`, {
    results: { contracts: n, idvs: n, grants: n, direct_payments: n, loans: n, other: n },
  });
};
const runSearch = (args: Record<string, unknown>) =>
  runToolContract(searchAwardsTool, { limit: 5, ...args } as never);

beforeEach(() => {
  http.reset();
  http.install();
  initUSASpendingService({} as AppConfig, {} as StorageService, {
    baseUrl: BASE,
    timeoutMs: 60_000,
    retryBudgetMs: 60_000,
  });
});

afterEach(() => {
  http.restore();
});

describe('Federal account and recipient type filters', () => {
  it('award search validates only the effective lists and carries them to search and count', async () => {
    answerSearch([]);
    const result = await runSearch({
      federal_accounts: ['unusable'],
      recipient_types: ['Small Business'],
      filters: {
        federal_accounts: ['014-1125', '075-0512'],
        recipient_types: ['category_business', 'nonprofit'],
      },
    });
    expect(result.isError).toBeFalsy();
    expect(http.calls.map(({ request }) => request.url)).toEqual(
      expect.arrayContaining([SEARCH_ENDPOINT, `${BASE}search/spending_by_award_count/`]),
    );
    for (const index of http.calls.keys()) {
      expect(await sentFilters(index)).toMatchObject({
        treasury_account_components: [
          { aid: '014', main: '1125' },
          { aid: '075', main: '0512' },
        ],
        recipient_type_names: ['category_business', 'nonprofit'],
      });
    }
    expect(result.structuredContent).toMatchObject({
      applied_federal_accounts: '014-1125, 075-0512',
      applied_recipient_types: 'category_business, nonprofit',
      notice: expect.stringContaining('federal_accounts=014-1125,075-0512'),
    });
    expect(markdownText(textOf(result))).toContain('recipient_types=category_business,nonprofit');
  });

  it('award search falls back to flat values when nested lists are empty', async () => {
    answerSearch();
    const result = await runSearch({
      federal_accounts: ['014-1125'],
      recipient_types: ['educational_institution'],
      filters: { federal_accounts: [], recipient_types: [] },
    });
    expect(result.isError).toBeFalsy();
    expect(await sentFilters()).toMatchObject({
      treasury_account_components: [{ aid: '014', main: '1125' }],
      recipient_type_names: ['educational_institution'],
    });
  });

  it('award search ignores a conflicting flat district when the nested district is set', async () => {
    answerSearch([{ 'Award ID': 'A1' }]);
    const result = await runSearch({
      location_filter: { district: '5307', state: 'OR' },
      filters: {
        place_of_performance_location: { state: '53', district: '00' },
        recipient_location: { district: '5399' },
      },
    });
    expect(result.isError).toBeFalsy();
    expect(await sentFilters()).toMatchObject({
      place_of_performance_locations: [{ country: 'USA', state: 'WA', district_current: '00' }],
      recipient_locations: [{ country: 'USA', state: 'WA', district_current: '99' }],
    });
    expect(result.structuredContent).toMatchObject({
      applied_location: 'country=USA, state=WA, district_current=00',
      applied_recipient_location: 'country=USA, state=WA, district_current=99',
    });
    expect(markdownText(textOf(result))).toContain('district_current=99');
  });

  it('keeps the applied scope on a past-end award page at the applied cap', async () => {
    answer(SEARCH_ENDPOINT, { results: [], page_metadata: { page: 2, hasNext: false } });
    answer(`${BASE}search/spending_by_award_count/`, {
      results: { contracts: 1, grants: 0, idvs: 0, direct_payments: 0, loans: 0, other: 0 },
    });
    const result = await runSearch({ federal_accounts: ['014-1125'], page: 2, limit: 110 });
    expect(result.isError).toBeFalsy();
    expect(await http.calls[0]!.request.json()).toMatchObject({
      page: 2,
      limit: 100,
      filters: { treasury_account_components: [{ aid: '014', main: '1125' }] },
    });
    expect(result.structuredContent).toMatchObject({
      results: [],
      applied_federal_accounts: '014-1125',
      page_metadata: { total: 1, page: 2, limit: 100, has_next: false },
    });
    expect(markdownText(textOf(result))).toContain('Page 2');
    expect(markdownText(textOf(result))).toContain('014-1125');
  });

  it.each([
    { filters: { federal_accounts: ['14-1125'] }, reason: 'invalid_federal_account' },
    { filters: { recipient_types: ['Small Business'] }, reason: 'invalid_recipient_type' },
  ])('rejects malformed active input as $reason before fetching', async ({ filters, reason }) => {
    const result = await runSearch({ filters });
    expect(http.calls).toHaveLength(0);
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason, recovery: { hint: expect.any(String) } } },
    });
    expect(textOf(result)).toContain(reason);
  });

  it.each(ANALYTICS)(
    '$name: sends and echoes both filter lists',
    async ({ endpoint, empty, run }: AnalyticsCase) => {
      answer(endpoint, empty);
      const result = await run({
        filters: {
          federal_accounts: ['999-9999'],
          recipient_types: [
            'small_disadvantaged_business',
            'self_certified_small_disadvanted_business',
          ],
        },
      });
      expect(result.isError).toBeFalsy();
      expect(await sentFilters()).toMatchObject({
        treasury_account_components: [{ aid: '999', main: '9999' }],
        recipient_type_names: [
          'small_disadvantaged_business',
          'self_certified_small_disadvanted_business',
        ],
      });
      expect(result.structuredContent).toMatchObject({
        applied_federal_accounts: '999-9999',
        applied_recipient_types:
          'small_disadvantaged_business, self_certified_small_disadvanted_business',
        notice: expect.stringContaining('federal_accounts=999-9999'),
      });
      expect(markdownText(textOf(result))).toContain('federal_accounts=999-9999');
    },
  );
});

describe('Analytics recipient names', () => {
  const recipientId = '22d282c6-4508-7d30-97f1-7401ea73b12a-P';

  it.each(ANALYTICS)(
    '$name: sends recipient name and exact ID together',
    async ({ endpoint, empty, run }: AnalyticsCase) => {
      answer(endpoint, empty);
      const result = await run({
        filters: { recipient_name: 'Boeing', recipient_id: recipientId },
      });
      expect(result.isError).toBeFalsy();
      expect(await sentFilters()).toMatchObject({
        recipient_id: recipientId,
        recipient_search_text: ['Boeing'],
      });
      expect(result.structuredContent).toMatchObject({
        applied_recipient_name: 'Boeing',
        applied_recipient_id: recipientId,
        notice: expect.stringContaining('recipient_name="Boeing"'),
      });
      expect(markdownText(textOf(result))).toContain('USAspending attributes to that parent');
    },
  );

  it('time-series subawards preserve an explicit zero and leave an absent measure unknown', async () => {
    answer(ANALYTICS[2].endpoint, {
      results: [
        { time_period: { fiscal_year: '2024' }, aggregated_amount: 0 },
        { time_period: { fiscal_year: '2025' } },
      ],
    });
    const result = await ANALYTICS[2].run({
      subawards: true,
      filters: { recipient_name: 'Boeing' },
    });
    expect(result.isError).toBeFalsy();
    expect(await http.calls[0]!.request.json()).toMatchObject({
      subawards: true,
      filters: { recipient_search_text: ['Boeing'] },
    });
    expect(result.structuredContent).toMatchObject({
      applied_recipient_name: 'Boeing',
      results: [
        { time_period: { fiscal_year: '2024' }, aggregated_amount: 0 },
        { time_period: { fiscal_year: '2025' } },
      ],
    });
    expect((result.structuredContent as { results: unknown[] }).results[1]).not.toHaveProperty(
      'aggregated_amount',
    );
    const text = markdownText(textOf(result));
    expect(text).toContain('2024\n2024\n$0');
    expect(text).toContain('2025\n2025\nN/A');
    expect(text).toContain('Boeing');
  });
});

describe('Behavior the code filters leave unchanged', () => {
  it.each(ANALYTICS)(
    '$name: a filters object without code keys sends none of them',
    async ({ endpoint, row, run }: AnalyticsCase) => {
      answer(endpoint, row);
      const result = await run({ filters: { keywords: ['bridge'] } });

      expect(result.isError).toBeFalsy();
      const filters = await sentFilters();
      expect(filters).not.toHaveProperty('program_numbers');
      expect(filters).not.toHaveProperty('psc_codes');
      expect(filters).not.toHaveProperty('def_codes');
    },
  );

  it('usaspending_spending_over_time: award types spanning groups are sent as given', async () => {
    answer(`${BASE}search/spending_over_time/`, ANALYTICS[2].row);
    const result = await ANALYTICS[2].run({ filters: { award_type_codes: ['A', 'B', '02'] } });

    expect(result.isError).toBeFalsy();
    expect((await sentFilters()).award_type_codes).toEqual(['A', 'B', '02']);
  });

  it('usaspending_search_awards: flat assistance_listings beside a nested filters object without them is sent', async () => {
    answerSearch();
    const result = await runSearch({
      assistance_listings: ['15.507'],
      award_type_codes: ['02', '03', '04', '05'],
      filters: { keywords: ['water'] },
    });

    expect(result.isError).toBeFalsy();
    const filters = await sentFilters();
    expect(filters.program_numbers).toEqual(['15.507']);
    expect(filters.keywords).toEqual(['water']);
  });

  it.each(ANALYTICS)(
    '$name: an upstream 400 detail reaches the caller as the error message',
    async ({ endpoint, run }: AnalyticsCase) => {
      const detail =
        "Field 'filters|def_codes' is outside valid values ['1', '2', 'A', 'L', 'M', 'N', 'O', 'P', 'Z']";
      http.route({
        method: 'POST',
        match: endpoint,
        respond: Response.json({ detail }, { status: 400 }),
      });
      const result = await run({ filters: { keywords: ['bridge'] } });

      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({ error: { code: -32602 } });
      expect(markdownText(textOf(result))).toContain(detail);
      expect(http.calls).toHaveLength(1);
    },
  );
});

/** Award types every code filter can match on any of the four tools. */
const MIXED_TYPES = ['A', 'B', 'C', 'D', '02', '03', '04', '05'];

describe('Analytics tools send, echo, and name the code filters (#77)', () => {
  it.each(ANALYTICS)(
    '$name: maps the keys to program_numbers, psc_codes, and def_codes, uppercased',
    async ({ endpoint, row, run }: AnalyticsCase) => {
      answer(endpoint, row);
      const result = await run({
        filters: {
          award_type_codes: MIXED_TYPES,
          assistance_listings: ['15.507', '11.67A'],
          psc_codes: ['y1ne', 'R4'],
          def_codes: ['z', 'aab'],
        },
      });

      expect(result.isError).toBeFalsy();
      const filters = await sentFilters();
      expect(filters.program_numbers).toEqual(['15.507', '11.67A']);
      expect(filters.psc_codes).toEqual(['Y1NE', 'R4']);
      expect(filters.def_codes).toEqual(['Z', 'AAB']);
      expect(filters).not.toHaveProperty('assistance_listings');
      expect(result.structuredContent).toMatchObject({
        applied_assistance_listings: '15.507, 11.67A',
        applied_psc_codes: 'Y1NE, R4',
        applied_def_codes: 'Z, AAB',
      });
      const text = textOf(result);
      expect(text).toContain('15.507, 11.67A');
      expect(text).toContain('Y1NE, R4');
      expect(text).toContain('Z, AAB');
    },
  );

  it.each(ANALYTICS)(
    '$name: empty code lists send no key and echo nothing',
    async ({ endpoint, row, run }: AnalyticsCase) => {
      answer(endpoint, row);
      const result = await run({
        filters: { keywords: ['bridge'], assistance_listings: [], psc_codes: [], def_codes: [] },
      });

      expect(result.isError).toBeFalsy();
      const filters = await sentFilters();
      expect(filters).not.toHaveProperty('program_numbers');
      expect(filters).not.toHaveProperty('psc_codes');
      expect(filters).not.toHaveProperty('def_codes');
      expect(result.structuredContent).not.toHaveProperty('applied_assistance_listings');
      expect(result.structuredContent).not.toHaveProperty('applied_psc_codes');
      expect(result.structuredContent).not.toHaveProperty('applied_def_codes');
    },
  );

  it.each(ANALYTICS)(
    '$name: the empty-result notice names the codes sent',
    async ({ endpoint, empty, run }: AnalyticsCase) => {
      answer(endpoint, empty);
      const result = await run({
        filters: {
          award_type_codes: MIXED_TYPES,
          assistance_listings: ['99.999'],
          psc_codes: ['zz'],
          def_codes: ['q'],
        },
      });

      expect(result.isError).toBeFalsy();
      const notice = (result.structuredContent as { notice?: string }).notice;
      expect(notice).toContain('assistance_listings=99.999');
      expect(notice).toContain('psc_codes=ZZ');
      expect(notice).toContain('def_codes=Q');
      expect(textOf(result)).toContain('psc_codes=ZZ');
    },
  );

  it.each(
    ANALYTICS.flatMap((tool) => [
      { ...tool, field: 'assistance_listings', value: '15.5070' },
      { ...tool, field: 'assistance_listings', value: '15.50a' },
      { ...tool, field: 'psc_codes', value: 'Y1NE5' },
      { ...tool, field: 'psc_codes', value: 'Y1-N' },
      { ...tool, field: 'psc_codes', value: '' },
      { ...tool, field: 'def_codes', value: 'ABCD' },
      { ...tool, field: 'def_codes', value: 'L M' },
    ]),
  )(
    '$name: rejects $field "$value" at argument validation, before any request',
    async ({ run, field, value }) => {
      const result = await run({ filters: { [field]: [value] } });

      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { code: -32602, data: { reason: 'invalid_arguments' } },
      });
      expect(textOf(result)).toContain(`filters.${field}.0`);
      expect(http.calls).toHaveLength(0);
    },
  );

  it.each(ANALYTICS)(
    '$name: trims surrounding whitespace on def_codes via framework padded_string repair',
    async ({ endpoint, row, run }: AnalyticsCase) => {
      answer(endpoint, row);
      const result = await run({ filters: { def_codes: [' l '] } });

      expect(result.isError).toBeFalsy();
      expect((await sentFilters()).def_codes).toEqual(['L']);
      expect(result.structuredContent).toMatchObject({ applied_def_codes: 'L' });
      expect(textOf(result)).toContain('L');
    },
  );

  it.each(ANALYTICS)(
    "$name: an unknown well-formed DEF code is sent and upstream's 400 detail reaches the caller",
    async ({ endpoint, run }: AnalyticsCase) => {
      const detail =
        "Field 'filters|def_codes' is outside valid values ['1', '2', '3', 'A', 'AAA', 'L', 'M', 'N', 'O', 'P', 'Q', 'QQQ', 'Z']";
      http.route({
        method: 'POST',
        match: endpoint,
        respond: Response.json({ detail }, { status: 400 }),
      });
      const result = await run({ filters: { def_codes: ['zz9'] } });

      expect((await sentFilters()).def_codes).toEqual(['ZZ9']);
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { code: -32602, message: expect.stringContaining(detail) },
      });
      expect(markdownText(textOf(result))).toContain(detail);
    },
  );
});

describe('Analytics tools reject a code filter no award type can carry (#77)', () => {
  const recoveryOf = (tool: AnalyticsCase['tool'], reason: string) =>
    tool.errors?.find((e) => e.reason === reason)?.recovery;

  it.each(ANALYTICS)(
    '$name: assistance_listings with only contract and IDV codes fails as assistance_listings_type_mismatch',
    async ({ tool, run }: AnalyticsCase) => {
      const result = await run({
        filters: { award_type_codes: ['A', 'IDV_B'], assistance_listings: ['15.507'] },
      });

      expect(result.isError).toBe(true);
      expect(http.calls).toHaveLength(0);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: -32007,
          message:
            'assistance_listings match only assistance awards, but filters.award_type_codes [A, IDV_B] holds only contract and IDV codes, which carry no listings.',
          data: {
            reason: 'assistance_listings_type_mismatch',
            recovery: { hint: recoveryOf(tool, 'assistance_listings_type_mismatch') },
          },
        },
      });
      expect(textOf(result)).toContain(
        '(reason assistance_listings_type_mismatch · not retryable)',
      );
    },
  );

  it.each(ANALYTICS)(
    '$name: psc_codes with only assistance codes fails as psc_codes_type_mismatch',
    async ({ tool, run }: AnalyticsCase) => {
      const result = await run({
        filters: { award_type_codes: ['02', '03', '04', '05'], psc_codes: ['Y1NE'] },
      });

      expect(result.isError).toBe(true);
      expect(http.calls).toHaveLength(0);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: -32007,
          message:
            'psc_codes match only contracts and IDVs, but filters.award_type_codes [02, 03, 04, 05] holds only assistance codes, which carry no PSC.',
          data: {
            reason: 'psc_codes_type_mismatch',
            recovery: { hint: recoveryOf(tool, 'psc_codes_type_mismatch') },
          },
        },
      });
      expect(textOf(result)).toContain('(reason psc_codes_type_mismatch · not retryable)');
    },
  );

  it.each(ANALYTICS)(
    '$name: def_codes runs under any award type',
    async ({ endpoint, row, run }: AnalyticsCase) => {
      answer(endpoint, row);
      const result = await run({ filters: { award_type_codes: ['02'], def_codes: ['Z'] } });

      expect(result.isError).toBeFalsy();
      expect((await sentFilters()).def_codes).toEqual(['Z']);
    },
  );

  it.each([ANALYTICS[0], ANALYTICS[1]])(
    '$name: with no award_type_codes, listings and PSC run together over every award type',
    async ({ endpoint, row, run }: AnalyticsCase) => {
      answer(endpoint, row);
      const result = await run({
        filters: { assistance_listings: ['15.507'], psc_codes: ['Y1NE'] },
      });

      expect(result.isError).toBeFalsy();
      const filters = await sentFilters();
      expect(filters.program_numbers).toEqual(['15.507']);
      expect(filters.psc_codes).toEqual(['Y1NE']);
      expect(filters).not.toHaveProperty('award_type_codes');
    },
  );

  it('usaspending_spending_by_geography: code filters alone keep the no-filter award type default off', async () => {
    answer(ANALYTICS[1].endpoint, ANALYTICS[1].row);
    const result = await ANALYTICS[1].run({ filters: { def_codes: ['Z'] } });

    expect(result.isError).toBeFalsy();
    expect(await sentFilters()).toEqual({ def_codes: ['Z'] });
    expect(result.structuredContent).not.toHaveProperty('applied_award_type_default');
  });

  it('usaspending_spending_over_time: assistance_listings with award types omitted fails on the contract default', async () => {
    const result = await ANALYTICS[2].run({ filters: { assistance_listings: ['15.507'] } });

    expect(result.isError).toBe(true);
    expect(http.calls).toHaveLength(0);
    expect(result.structuredContent).toMatchObject({
      error: {
        message:
          'assistance_listings match only assistance awards, but filters.award_type_codes [A, B, C, D] holds only contract and IDV codes, which carry no listings. filters.award_type_codes defaults to contracts when omitted.',
        data: { reason: 'assistance_listings_type_mismatch' },
      },
    });
  });

  it('usaspending_spending_over_time: psc_codes with award types omitted runs on the contract default', async () => {
    answer(ANALYTICS[2].endpoint, ANALYTICS[2].row);
    const result = await ANALYTICS[2].run({ filters: { psc_codes: ['y1'] } });

    expect(result.isError).toBeFalsy();
    expect(await sentFilters()).toEqual({
      award_type_codes: ['A', 'B', 'C', 'D'],
      psc_codes: ['Y1'],
    });
  });

  it('usaspending_spending_over_time: listings and PSC run together when the award types span both', async () => {
    answer(ANALYTICS[2].endpoint, ANALYTICS[2].row);
    const result = await ANALYTICS[2].run({
      filters: {
        award_type_codes: MIXED_TYPES,
        assistance_listings: ['15.507'],
        psc_codes: ['Y1NE'],
      },
    });

    expect(result.isError).toBeFalsy();
    const filters = await sentFilters();
    expect(filters.award_type_codes).toEqual(MIXED_TYPES);
    expect(filters.program_numbers).toEqual(['15.507']);
    expect(filters.psc_codes).toEqual(['Y1NE']);
  });
});

describe('usaspending_search_awards code filters (#77)', () => {
  const recoveryOf = (reason: string) =>
    searchAwardsTool.errors?.find((e) => e.reason === reason)?.recovery;

  it('sends flat psc_codes and def_codes uppercased and echoes them on both surfaces', async () => {
    answerSearch();
    const result = await runSearch({ psc_codes: ['y1ne'], def_codes: ['z'] });

    expect(result.isError).toBeFalsy();
    const filters = await sentFilters();
    expect(filters.psc_codes).toEqual(['Y1NE']);
    expect(filters.def_codes).toEqual(['Z']);
    expect(filters.award_type_codes).toEqual(['A', 'B', 'C', 'D']);
    expect(result.structuredContent).toMatchObject({
      applied_psc_codes: 'Y1NE',
      applied_def_codes: 'Z',
    });
    const text = textOf(result);
    expect(text).toContain('Y1NE');
    expect(text).toContain('applied_def_codes');
  });

  it('nested code filters win over flat ones per field; an empty nested list falls back', async () => {
    answerSearch();
    const result = await runSearch({
      award_type_codes: ['02'],
      assistance_listings: ['93.866'],
      def_codes: ['L'],
      filters: { assistance_listings: ['15.507'], def_codes: [] },
    });

    expect(result.isError).toBeFalsy();
    const filters = await sentFilters();
    expect(filters.program_numbers).toEqual(['15.507']);
    expect(filters.def_codes).toEqual(['L']);
    expect(result.structuredContent).toMatchObject({
      applied_assistance_listings: '15.507',
      applied_def_codes: 'L',
    });
  });

  it('empty flat and nested code lists send no key', async () => {
    answerSearch();
    const result = await runSearch({
      psc_codes: [],
      def_codes: [],
      filters: { assistance_listings: [], psc_codes: [], def_codes: [] },
    });

    expect(result.isError).toBeFalsy();
    expect(await sentFilters()).toEqual({ award_type_codes: ['A', 'B', 'C', 'D'] });
  });

  it.each([
    ['grants', { award_type_codes: ['02', '03'] }],
    ['nested loans over flat contracts', { filters: { award_type_codes: ['07', '08'] } }],
    ['other assistance', { award_type_codes: ['-1'] }],
  ])('rejects psc_codes with %s before any request', async (_label, types) => {
    const result = await runSearch({ psc_codes: ['Y1NE'], ...types });

    expect(result.isError).toBe(true);
    expect(http.calls).toHaveLength(0);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: -32007,
        data: {
          reason: 'psc_codes_type_mismatch',
          recovery: { hint: recoveryOf('psc_codes_type_mismatch') },
        },
      },
    });
    expect(textOf(result)).toContain('include assistance codes, which carry no PSC');
  });

  it('runs psc_codes with IDVs', async () => {
    answerSearch();
    const result = await runSearch({ psc_codes: ['R4'], award_type_codes: ['IDV_A', 'IDV_B'] });

    expect(result.isError).toBeFalsy();
    expect((await sentFilters()).psc_codes).toEqual(['R4']);
  });

  it('rejects nested assistance_listings with the default contract codes', async () => {
    const result = await runSearch({ filters: { assistance_listings: ['15.507'] } });

    expect(result.structuredContent).toMatchObject({
      error: { data: { reason: 'assistance_listings_type_mismatch' } },
    });
    expect(http.calls).toHaveLength(0);
  });

  it('names the PSC and DEF codes in the empty-result notice', async () => {
    answerSearch([]);
    const result = await runSearch({ psc_codes: ['zz'], def_codes: ['q'] });

    const notice = (result.structuredContent as { notice?: string }).notice;
    expect(notice).toContain('No awards match');
    expect(notice).toContain('psc_codes=ZZ');
    expect(notice).toContain('def_codes=Q');
  });

  it('accepts an analytics filters object unchanged except recipient_id, and sends the same codes', async () => {
    const analyticsFilters = {
      keywords: ['water'],
      award_type_codes: ['02', '03', '04', '05'],
      agency_name: 'Department of the Interior',
      naics_codes: ['221310'],
      assistance_listings: ['15.507'],
      def_codes: ['z'],
      time_period_start: '2023-10-01',
      time_period_end: '2024-09-30',
    };
    answer(`${BASE}autocomplete/awarding_agency_office/`, {
      results: { toptier_agency: [{ name: analyticsFilters.agency_name }] },
    });
    answer(ANALYTICS[0].endpoint, ANALYTICS[0].row);
    answerSearch();

    const analytics = await ANALYTICS[0].run({ filters: analyticsFilters });
    const search = await runSearch({ filters: analyticsFilters });

    expect(analytics.isError).toBeFalsy();
    expect(search.isError).toBeFalsy();
    const [analyticsSent, searchSent] = [await sentFilters(1), await sentFilters(3)];
    for (const key of ['program_numbers', 'def_codes', 'award_type_codes', 'time_period']) {
      expect({ key, value: searchSent[key] }).toEqual({ key, value: analyticsSent[key] });
    }
    expect(searchSent.def_codes).toEqual(['Z']);
  });
});

interface Node {
  description?: string;
  items?: { pattern?: string; description?: string };
  properties?: Record<string, Node>;
}
const inputSchema = (tool: { input: z.ZodType }) =>
  z.toJSONSchema(tool.input, { io: 'input' }) as Node & Record<string, unknown>;

describe('tools/list advertises one schema per code filter on all four tools (#77, #131)', () => {
  const KEYS = ['assistance_listings', 'psc_codes', 'def_codes'] as const;

  it('describes each key in full once per tool, inline, with its pattern; the award search nested twin points at the top level', () => {
    const search = inputSchema(searchAwardsTool);
    for (const key of KEYS) {
      const flat = search.properties![key]!;
      expect(flat.description).toEqual(expect.any(String));
      expect(flat.items?.pattern).toEqual(expect.any(String));
      expect(search.properties!.filters!.properties![key]).toEqual({
        ...flat,
        description: `Same as the top-level ${key}.`,
      });
      for (const { name, tool } of ANALYTICS) {
        expect({ name, node: inputSchema(tool).properties!.filters!.properties![key] }).toEqual({
          name,
          node: flat,
        });
      }
    }
    for (const tool of [searchAwardsTool, ...ANALYTICS.map((a) => a.tool)]) {
      expect(JSON.stringify(inputSchema(tool))).not.toContain('$ref');
    }
  });

  const CONTRACT_KEYS = [
    'extent_competed_type_codes',
    'set_aside_type_codes',
    'contract_pricing_type_codes',
  ] as const;

  it('advertises the contract filters on award search and all three analytics tools (#119, #150)', () => {
    const search = inputSchema(searchAwardsTool);
    for (const key of CONTRACT_KEYS) {
      const flat = search.properties![key]!;
      const nested = search.properties!.filters!.properties![key]!;
      expect(flat.description).toContain('usaspending_get_award');
      expect(flat.items?.pattern).toBe('^[0-9A-Za-z]{1,8}$');
      expect(nested).toEqual({ ...flat, description: `Same as the top-level ${key}.` });
      for (const { name, tool } of ANALYTICS) {
        expect({ name, node: inputSchema(tool).properties!.filters!.properties![key] }).toEqual({
          name,
          node: flat,
        });
      }
    }
    for (const tool of [searchAwardsTool, ...ANALYTICS.map((a) => a.tool)]) {
      expect(tool.description).toContain('contract_filters_type_mismatch');
    }
  });
});

describe('Analytics contract filters (#150) and normalized award_type_codes (#149)', () => {
  const recoveryOf = (tool: AnalyticsCase['tool'], reason: string) =>
    tool.errors?.find((e) => e.reason === reason)?.recovery;

  it.each(ANALYTICS)(
    '$name: sends uppercased contract filters, echoes applied_* on both surfaces, and drops empty lists',
    async ({ endpoint, row, run }: AnalyticsCase) => {
      answer(endpoint, row);
      const result = await run({
        filters: {
          extent_competed_type_codes: ['c'],
          set_aside_type_codes: ['sba'],
          contract_pricing_type_codes: ['u', 'r', 'v'],
        },
      });

      expect(result.isError).toBeFalsy();
      const filters = await sentFilters();
      expect(filters.extent_competed_type_codes).toEqual(['C']);
      expect(filters.set_aside_type_codes).toEqual(['SBA']);
      expect(filters.contract_pricing_type_codes).toEqual(['U', 'R', 'V']);
      expect(result.structuredContent).toMatchObject({
        applied_extent_competed_type_codes: 'C',
        applied_set_aside_type_codes: 'SBA',
        applied_contract_pricing_type_codes: 'U, R, V',
      });
      const text = textOf(result);
      expect(text).toContain('applied_extent_competed_type_codes');
      expect(text).toContain('SBA');
      expect(text).toContain('U, R, V');

      answer(endpoint, row);
      const emptyResult = await run({
        filters: {
          keywords: ['bridge'],
          extent_competed_type_codes: [],
          set_aside_type_codes: [],
          contract_pricing_type_codes: [],
        },
      });
      expect(emptyResult.isError).toBeFalsy();
      const secondSent = await sentFilters(1);
      expect(secondSent).not.toHaveProperty('extent_competed_type_codes');
      expect(secondSent).not.toHaveProperty('set_aside_type_codes');
      expect(secondSent).not.toHaveProperty('contract_pricing_type_codes');
      expect(emptyResult.structuredContent).not.toHaveProperty(
        'applied_extent_competed_type_codes',
      );
      expect(emptyResult.structuredContent).not.toHaveProperty('applied_set_aside_type_codes');
      expect(emptyResult.structuredContent).not.toHaveProperty(
        'applied_contract_pricing_type_codes',
      );
    },
  );

  it.each(ANALYTICS)(
    '$name: empty-result notice names active contract filters on both surfaces',
    async ({ endpoint, empty, run }: AnalyticsCase) => {
      answer(endpoint, empty);
      const result = await run({
        filters: {
          extent_competed_type_codes: ['c'],
          set_aside_type_codes: ['sba'],
          contract_pricing_type_codes: ['u', 'v'],
        },
      });

      expect(result.isError).toBeFalsy();
      const notice = (result.structuredContent as { notice?: string }).notice;
      expect(notice).toContain('extent_competed_type_codes=C');
      expect(notice).toContain('set_aside_type_codes=SBA');
      expect(notice).toContain('contract_pricing_type_codes=U,V');
      expect(textOf(result)).toContain('contract_pricing_type_codes=U,V');
    },
  );

  it.each(ANALYTICS)(
    '$name: rejects contract filters with assistance-only award_type_codes (including lowercase #149) before I/O',
    async ({ tool, run }: AnalyticsCase) => {
      const result = await run({
        filters: {
          award_type_codes: ['02', 'f001'],
          extent_competed_type_codes: ['C'],
        },
      });

      expect(result.isError).toBe(true);
      expect(http.calls).toHaveLength(0);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: -32007,
          message:
            'extent_competed_type_codes match only contracts and IDVs, but filters.award_type_codes [02, F001] holds only assistance codes, which carry no competition, set-aside, or pricing codes.',
          data: {
            reason: 'contract_filters_type_mismatch',
            recovery: { hint: recoveryOf(tool, 'contract_filters_type_mismatch') },
          },
        },
      });
      expect(textOf(result)).toContain('(reason contract_filters_type_mismatch · not retryable)');
    },
  );

  it.each(ANALYTICS)(
    '$name: psc_codes_type_mismatch keeps precedence over contract_filters_type_mismatch',
    async ({ run }: AnalyticsCase) => {
      const result = await run({
        filters: {
          award_type_codes: ['02', '03'],
          psc_codes: ['Y1NE'],
          extent_competed_type_codes: ['C'],
        },
      });

      expect(result.isError).toBe(true);
      expect(http.calls).toHaveLength(0);
      expect(result.structuredContent).toMatchObject({
        error: { data: { reason: 'psc_codes_type_mismatch' } },
      });
    },
  );

  it.each(ANALYTICS)(
    '$name: allows contract filters with mixed contract and assistance award_type_codes',
    async ({ endpoint, row, run }: AnalyticsCase) => {
      answer(endpoint, row);
      const result = await run({
        filters: {
          award_type_codes: ['a', '02'],
          extent_competed_type_codes: ['c'],
        },
      });

      expect(result.isError).toBeFalsy();
      expect(await sentFilters()).toMatchObject({
        award_type_codes: ['A', '02'],
        extent_competed_type_codes: ['C'],
      });
      expect(result.structuredContent).toMatchObject({
        applied_award_type_codes: 'A, 02',
        applied_extent_competed_type_codes: 'C',
      });
    },
  );

  it.each(ANALYTICS)(
    '$name: rejects invalid FPDS contract code at Zod validation before I/O',
    async ({ run }: AnalyticsCase) => {
      const result = await run({
        filters: { extent_competed_type_codes: ['TOO-LONG!'] },
      });
      expect(result.isError).toBe(true);
      expect(http.calls).toHaveLength(0);
      expect(result.structuredContent).toMatchObject({
        error: { code: -32602, data: { reason: 'invalid_arguments' } },
      });
    },
  );

  it('usaspending_spending_by_geography: a lone contract filter keeps applied_award_type_default unset', async () => {
    answer(ANALYTICS[1].endpoint, ANALYTICS[1].row);
    const result = await ANALYTICS[1].run({
      filters: { extent_competed_type_codes: ['c'] },
    });

    expect(result.isError).toBeFalsy();
    expect(await sentFilters()).toEqual({ extent_competed_type_codes: ['C'] });
    expect(result.structuredContent).not.toHaveProperty('applied_award_type_default');
  });

  it.each([ANALYTICS[1], ANALYTICS[2]])(
    '$name: subawards=true forwards contract filters and discloses prime-recipient matching for recipient_types (#150, #145)',
    async ({ endpoint, row, run, tool }: AnalyticsCase) => {
      answer(endpoint, row);
      const result = await run({
        subawards: true,
        filters: {
          extent_competed_type_codes: ['c'],
          recipient_types: ['nonprofit'],
        },
      });

      expect(result.isError).toBeFalsy();
      expect(await http.calls[0]!.request.clone().json()).toMatchObject({
        subawards: true,
        filters: {
          extent_competed_type_codes: ['C'],
          recipient_type_names: ['nonprofit'],
        },
      });
      expect(result.structuredContent).toMatchObject({
        applied_subawards: true,
        applied_extent_competed_type_codes: 'C',
        applied_recipient_types: 'nonprofit',
        notice: expect.stringContaining('prime recipient'),
      });
      expect(markdownText(textOf(result))).toContain('prime recipient');
      expect(inputSchema(tool).properties!.subawards?.description).toContain('prime recipient');
    },
  );

  it.each(ANALYTICS)(
    '$name: lowercase procurement award_type_codes still trigger assistance_listings_type_mismatch (#149)',
    async ({ run }: AnalyticsCase) => {
      const result = await run({
        filters: { award_type_codes: ['a', ' idv_b '], assistance_listings: ['15.507'] },
      });

      expect(result.isError).toBe(true);
      expect(http.calls).toHaveLength(0);
      expect(result.structuredContent).toMatchObject({
        error: {
          message: expect.stringContaining('[A, IDV_B]'),
          data: { reason: 'assistance_listings_type_mismatch' },
        },
      });
    },
  );
});

describe('award_type_codes descriptions name every award type code under its group', () => {
  /** USAspending's award type partition, F-codes and -1 included, spelled out rather than read from the source. */
  const GROUPED =
    'A/B/C/D (contracts), IDV_A/IDV_B/IDV_B_A/IDV_B_B/IDV_B_C/IDV_C/IDV_D/IDV_E (IDVs), 02/03/04/05/F001/F002 (grants), 06/10/F006/F007 (direct payments), 07/08/F003/F004 (loans), 09/11/-1/F005/F008/F009/F010 (other assistance)';
  const GROUP_NAMES = ['contracts', 'idvs', 'grants', 'direct_payments', 'loans', 'other'];
  const SITES = [
    { name: 'usaspending_search_awards', node: () => inputSchema(searchAwardsTool).properties! },
    ...ANALYTICS.map(({ name, tool }) => ({
      name,
      node: () => inputSchema(tool).properties!.filters!.properties!,
    })),
    {
      name: 'usaspending_disaster_spending',
      node: () => inputSchema(disasterSpendingTool).properties!.filters!.properties!,
    },
  ];

  it.each(SITES)(
    '$name advertises array of strings and names all codes and groups (#156)',
    ({ node }) => {
      const field = node().award_type_codes!;
      expect(field).toMatchObject({ type: 'array', items: { type: 'string' } });
      expect(field.description).toContain(GROUPED);
      for (const group of GROUP_NAMES) expect(field.description).toContain(group);
    },
  );
});

describe('Analytics tools accept group names, comma lists, deduplication, and blank strings for award_type_codes (#156)', () => {
  it.each(ANALYTICS)(
    '$name: expands comma-separated group names, deduplicates, and echoes applied_award_type_codes on both surfaces',
    async ({ endpoint, row, run }: AnalyticsCase) => {
      answer(endpoint, row);
      const result = await run({ filters: { award_type_codes: 'grants, 02, loans' } });

      expect(result.isError).toBeFalsy();
      const expected = ['02', '03', '04', '05', 'F001', 'F002', '07', '08', 'F003', 'F004'];
      expect((await sentFilters()).award_type_codes).toEqual(expected);
      const joined = expected.join(', ');
      expect(result.structuredContent).toMatchObject({ applied_award_type_codes: joined });
      expect(textOf(result)).toContain(`**applied_award_type_codes:** \`${joined}\``);
    },
  );

  it.each(ANALYTICS)(
    '$name: treats blank string award_type_codes as unset',
    async ({ name, endpoint, row, run }: AnalyticsCase) => {
      answer(endpoint, row);
      const result = await run({ filters: { award_type_codes: '   ' } });

      expect(result.isError).toBeFalsy();
      const sent = await sentFilters();
      if (name === 'usaspending_spending_over_time') {
        expect(sent.award_type_codes).toEqual(['A', 'B', 'C', 'D']);
        expect(result.structuredContent).toMatchObject({ applied_award_type_default: 'contracts' });
      } else if (name === 'usaspending_spending_by_geography') {
        expect(Array.isArray(sent.award_type_codes)).toBe(true);
        expect((sent.award_type_codes as string[]).length).toBe(33);
      } else {
        expect(sent).not.toHaveProperty('award_type_codes');
      }
    },
  );

  it.each(ANALYTICS)(
    '$name: runs type-mismatch checks after expanding group names (#156)',
    async ({ run }: AnalyticsCase) => {
      const listing = await run({
        filters: { award_type_codes: 'contracts', assistance_listings: ['15.507'] },
      });
      expect(listing.structuredContent).toMatchObject({
        error: { data: { reason: 'assistance_listings_type_mismatch' } },
      });

      const psc = await run({
        filters: { award_type_codes: 'grants', psc_codes: ['Y1NE'] },
      });
      expect(psc.structuredContent).toMatchObject({
        error: { data: { reason: 'psc_codes_type_mismatch' } },
      });

      const contract = await run({
        filters: { award_type_codes: 'loans', set_aside_type_codes: ['SBA'] },
      });
      expect(contract.structuredContent).toMatchObject({
        error: { data: { reason: 'contract_filters_type_mismatch' } },
      });
      expect(http.calls).toHaveLength(0);
    },
  );
});

describe('recipient_types descriptions disclose subaward mode only on tools that accept subawards (#145)', () => {
  it.each([
    {
      name: 'usaspending_search_awards',
      description: () => inputSchema(searchAwardsTool).properties!.recipient_types?.description,
    },
    {
      name: 'usaspending_spending_by_geography',
      description: () =>
        inputSchema(ANALYTICS[1].tool).properties!.filters!.properties!.recipient_types
          ?.description,
    },
    {
      name: 'usaspending_spending_over_time',
      description: () =>
        inputSchema(ANALYTICS[2].tool).properties!.filters!.properties!.recipient_types
          ?.description,
    },
  ])('$name discloses prime-recipient matching in subaward mode', ({ description }) => {
    expect(description()).toContain('subawards: true');
    expect(description()).toContain('prime recipient');
  });

  it('usaspending_spending_by_category omits subaward mode wording because it has no subawards input', () => {
    const desc = inputSchema(ANALYTICS[0].tool).properties!.filters!.properties!.recipient_types
      ?.description;
    expect(desc).toBeDefined();
    expect(desc).not.toMatch(/subawards?/i);
  });
});
