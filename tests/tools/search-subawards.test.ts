/**
 * @fileoverview Tool contract tests for cross-prime subaward search with real HTTP request mapping.
 * @module tests/tools/search-subawards.test
 */

import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { createFetchMock, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchAwardsTool } from '@/mcp-server/tools/definitions/search-awards.tool.js';
import { initUSASpendingService } from '@/services/usaspending/usaspending-service.js';
import { markdownText } from '../helpers/markdown-text.js';

const base = 'https://api.usaspending.gov/api/v2/';
const search = `${base}search/spending_by_award/`;
const count = `${base}search/spending_by_award_count/`;
const http = createFetchMock();
const primary = {
  'Sub-Award ID': '00001659',
  'Sub-Awardee Name': 'PALANTIR USG INC',
  'Sub-Award Amount': 22_000_000,
  'Sub-Award Date': '2025-09-23',
  'Prime Award ID': 'N0002424C2135',
  'Prime Recipient Name': 'BLUEFORGE ALLIANCE',
  'Awarding Agency': 'Department of Defense',
  prime_award_generated_internal_id: 'CONT_AWD_N0002424C2135_9700_-NONE-_-NONE-',
};

const run = (input: Record<string, unknown>, options?: Parameters<typeof runToolContract>[2]) =>
  runToolContract(searchAwardsTool, input as never, options);

const textOf = (result: Awaited<ReturnType<typeof run>>) =>
  result.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');

const outputOf = (result: Awaited<ReturnType<typeof run>>) =>
  searchAwardsTool.output.parse(result.structuredContent);

function answer(endpoint: string, body: unknown) {
  http.route({ method: 'POST', match: endpoint, respond: Response.json(body) });
}

async function requestBody(endpoint: string, occurrence = 0) {
  return http.calls.filter((call) => call.request.url === endpoint)[occurrence]?.request.json();
}

beforeEach(() => {
  http.reset();
  http.install();
  initUSASpendingService({} as AppConfig, {} as StorageService, {
    baseUrl: base,
    timeoutMs: 60_000,
    retryBudgetMs: 60_000,
  });
});

afterEach(() => http.restore());

describe('cross-prime award search', () => {
  it('keeps subaward amount and modification dates on rows and count', async () => {
    answer(search, { results: [], page_metadata: { page: 1, hasNext: false } });
    answer(count, { results: { subcontracts: 0 } });
    const result = await run({
      subawards: true,
      award_ids: ['N0002417C2117'],
      award_amount_min: 1_000_000_000,
      time_period: {
        start_date: '2024-1-1',
        end_date: '2026-9-30',
        date_type: 'last_modified_date',
      },
    });
    expect(result.structuredContent).toMatchObject({
      applied_date_type: 'last_modified_date',
      applied_award_amount_min: 1_000_000_000,
      notice: expect.stringContaining('award_amount_min=1000000000'),
    });
    expect(textOf(result)).toContain('last_modified_date');
    for (const endpoint of [search, count])
      expect(await requestBody(endpoint)).toMatchObject({
        spending_level: 'subawards',
        filters: {
          award_amounts: [{ lower_bound: 1_000_000_000 }],
          time_period: [
            { start_date: '2024-01-01', end_date: '2026-09-30', date_type: 'last_modified_date' },
          ],
        },
      });
  });
  it('identifies the sub-awardee and keeps prime classifications and locations distinct', async () => {
    answer(search, {
      results: [
        {
          'Prime Award ID': 'N0002417C2117',
          'Sub-Awardee Name': 'BLUEFORGE ALLIANCE',
          'Sub-Recipient UEI': 'F8PEZKXES8B1',
          sub_award_recipient_id: null,
          prime_award_recipient_id: 'prime-only',
          'Sub-Award Description': 'SEE BELOW',
          'Sub-Recipient Location': {
            city_name: 'BRYAN',
            state_code: 'TX',
            location_country_code: 'USA',
            address_line1: 'private',
          },
          NAICS: { code: '541330' },
          PSC: { code: '1905' },
          'Assistance Listing': { cfda_number: null },
        },
      ],
      page_metadata: { page: 1, hasNext: false },
    });
    answer(count, { results: { subcontracts: 1 } });
    const result = await run({ subawards: true, award_ids: ['n00024-17-c-2117'] });
    for (const endpoint of [search, count])
      expect(await requestBody(endpoint)).toMatchObject({
        filters: { award_ids: ['n00024-17-c-2117', 'N00024-17-C-2117', 'N0002417C2117'] },
      });
    expect(outputOf(result).results).toEqual([
      {
        prime_award_id: 'N0002417C2117',
        sub_awardee_name: 'BLUEFORGE ALLIANCE',
        sub_awardee_uei: 'F8PEZKXES8B1',
        description: 'SEE BELOW',
        sub_awardee_location: { city: 'BRYAN', state: 'TX', country: 'USA' },
        naics_code: '541330',
        psc_code: '1905',
      },
    ]);
    const text = markdownText(textOf(result));
    for (const value of ['BRYAN', 'TX', 'USA', '541330', '1905', 'F8PEZKXES8B1', 'SEE BELOW'])
      expect(text).toContain(value);
    expect(text).not.toMatch(/private|prime-only/);
  });

  it('requests reported subgrant fields, omitting empty blocks and preserving multiple listings', async () => {
    const id = '9adce466-3b6d-ecdb-7412-8082d6529b1f-C';
    const description = 'Support [cohort](work)\n# Research';
    answer(search, {
      results: [
        {
          sub_award_recipient_id: id,
          'Sub-Award Description': description,
          NAICS: { code: null },
          PSC: null,
          'Sub-Recipient Location': { city_name: null },
          'Assistance Listing': { cfda_number: '93.866' },
        },
        {
          'Sub-Recipient Location': { location_country_code: 'CAN' },
          'Assistance Listing': { cfda_number: '97.036, 97.048' },
        },
      ],
      page_metadata: { page: 1, hasNext: false },
    });
    answer(count, { results: { subgrants: 2 } });
    const result = await run({ subawards: true, award_type: 'grants' });
    expect(await requestBody(search)).toMatchObject({
      fields: expect.arrayContaining([
        'Sub-Recipient UEI',
        'sub_award_recipient_id',
        'Sub-Award Description',
        'Sub-Recipient Location',
        'NAICS',
        'PSC',
        'Assistance Listing',
      ]),
    });
    expect(outputOf(result).results).toEqual([
      { sub_awardee_recipient_id: id, description, assistance_listing: '93.866' },
      { sub_awardee_location: { country: 'CAN' }, assistance_listing: '97.036, 97.048' },
    ]);
    const text = markdownText(textOf(result));
    expect(textOf(result)).toContain('Support \\[cohort\\](work)\\\n\\# Research');
    for (const value of [
      'Support [cohort](work)',
      '# Research',
      id,
      '93.866',
      '97.036, 97.048',
      'CAN',
    ])
      expect(text).toContain(value);
  });

  it('passes a subaward number through both searches without inferring a prime identity', async () => {
    answer(search, {
      results: [{ 'Sub-Award ID': '1000042855', 'Prime Award ID': 'N0002417C2117' }],
      page_metadata: { page: 1, hasNext: false },
    });
    answer(count, { results: { subcontracts: 1 } });
    const result = await run({ subawards: true, award_ids: ['1000042855'] });
    for (const endpoint of [search, count])
      expect(await requestBody(endpoint)).toMatchObject({ filters: { award_ids: ['1000042855'] } });
    expect(outputOf(result).results).toEqual([
      { subaward_id: '1000042855', prime_award_id: 'N0002417C2117' },
    ]);
  });

  it('keeps the existing default prime request and prime result fields', async () => {
    answer(search, {
      results: [
        {
          'Award ID': 'P-1',
          'Award Amount': 1234,
          'Recipient Name': 'Prime recipient',
          generated_internal_id: 'CONT_AWD_P-1',
        },
      ],
      page_metadata: { page: 1, hasNext: false },
    });
    answer(count, {
      results: { contracts: 1, idvs: 0, loans: 0, grants: 0, direct_payments: 0, other: 0 },
    });
    const result = await run({});
    expect(outputOf(result).results).toEqual([
      {
        award_id: 'P-1',
        award_amount: 1234,
        recipient_name: 'Prime recipient',
        generated_internal_id: 'CONT_AWD_P-1',
      },
    ]);
    expect(textOf(result)).toContain('**Award ID:** P-1');
    expect(await requestBody(search)).toMatchObject({ sort: 'Award Amount', page: 1 });
    expect(await requestBody(count)).toEqual({
      filters: { award_type_codes: ['A', 'B', 'C', 'D'] },
    });
  });

  it('passes the same filters to the subaward search and count and preserves reported IDs', async () => {
    answer(search, {
      results: [primary],
      page_metadata: {
        page: 1,
        hasNext: true,
        last_record_sort_value: '2200000000',
        last_record_unique_id: '143121995',
      },
    });
    answer(count, { spending_level: 'subawards', results: { subcontracts: 16, subgrants: 0 } });
    const result = await run({ subawards: true, recipient_name: 'Palantir', limit: 1 });
    const effectiveFilters = {
      award_type_codes: ['A', 'B', 'C', 'D'],
      recipient_search_text: ['Palantir'],
    };
    expect(await requestBody(search)).toMatchObject({
      spending_level: 'subawards',
      filters: effectiveFilters,
      sort: 'Sub-Award Amount',
      page: 1,
      limit: 1,
    });
    expect(await requestBody(count)).toEqual({
      spending_level: 'subawards',
      filters: effectiveFilters,
    });
    expect(http.calls).toHaveLength(2);
    expect(result.structuredContent).toMatchObject({
      applied_subawards: true,
      page_metadata: { page: 1, limit: 1, has_next: true, total: 16 },
      results: [
        {
          subaward_id: '00001659',
          sub_awardee_name: 'PALANTIR USG INC',
          amount: 22_000_000,
          action_date: '2025-09-23',
          prime_award_id: 'N0002424C2135',
          prime_recipient_name: 'BLUEFORGE ALLIANCE',
          awarding_agency: 'Department of Defense',
          prime_award_generated_internal_id: 'CONT_AWD_N0002424C2135_9700_-NONE-_-NONE-',
        },
      ],
    });
    expect(result.structuredContent).not.toHaveProperty('page_metadata.last_record_sort_value');
    expect(result.structuredContent).not.toHaveProperty('page_metadata.last_record_unique_id');
    expect(result.structuredContent).not.toHaveProperty('matches_by_group');
    for (const token of [
      '00001659',
      'PALANTIR USG INC',
      '$22,000,000',
      '2025-09-23',
      'N0002424C2135',
      'BLUEFORGE ALLIANCE',
      'Department of Defense',
      'CONT_AWD_N0002424C2135',
      'applied_subawards',
      '16',
    ])
      expect(textOf(result)).toContain(token);
  });

  it.each([
    [['A'], 'subcontracts'],
    [['IDV_A'], 'subcontracts'],
    [['A', 'IDV_A'], 'subcontracts'],
    [['02'], 'subgrants'],
    [['06'], 'subgrants'],
    [['07'], 'subgrants'],
    [['09'], 'subgrants'],
    [['02', '06', '07', '09', 'F010'], 'subgrants'],
  ] as const)('counts codes %j in the %s bucket', async (codes, bucket) => {
    answer(search, { results: [primary], page_metadata: { page: 1, hasNext: true } });
    answer(count, { results: { subcontracts: 200, subgrants: 300 } });
    const result = await run({ subawards: true, limit: 1, filters: { award_type_codes: codes } });

    expect(await requestBody(count)).toEqual({
      spending_level: 'subawards',
      filters: { award_type_codes: codes },
    });
    const total = bucket === 'subcontracts' ? 200 : 300;
    expect(outputOf(result).page_metadata).toMatchObject({ total });
    expect(textOf(result)).toContain(`**Total matches:** ${total}`);
  });

  it.each([
    'Sub-Award ID',
    'Sub-Award Type',
    'Sub-Awardee Name',
    'Sub-Award Date',
    'Sub-Award Amount',
    'Awarding Agency',
    'Awarding Sub Agency',
    'Prime Award ID',
    'Prime Recipient Name',
    'prime_award_recipient_id',
    'Sub-Award Description',
    'subaward_description_sorted',
    'Prime Award Recipient UEI',
    'NAICS',
    'PSC',
    'Assistance Listing',
    'Sub-Award Primary Place of Performance',
    'Sub-Recipient Location',
  ])('forwards the subaward sort %s and requests the sort field', async (sort) => {
    answer(search, { results: [], page_metadata: { page: 1, hasNext: false } });
    answer(count, { results: { subcontracts: 0 } });
    const result = await run({ subawards: true, sort, order: 'asc' });

    expect(result.isError).toBeFalsy();
    expect(await requestBody(search)).toMatchObject({
      sort,
      order: 'asc',
      fields: expect.arrayContaining([sort]),
    });
    expect(textOf(result)).toContain('No subawards match');
  });

  it.each([
    [{ sort: 'Award Amount' }, 'unsupported_sort', 'listed subaward sort'],
    [
      { last_record_sort_value: 'sort', last_record_unique_id: 1 },
      'subaward_cursor_unsupported',
      'Remove both cursor fields',
    ],
    [
      { last_record_sort_value: 'sort' },
      'subaward_cursor_unsupported',
      'Remove both cursor fields',
    ],
    [{ last_record_unique_id: 1 }, 'subaward_cursor_unsupported', 'Remove both cursor fields'],
    [
      { filters: { award_type_codes: ['D', 'F008'] } },
      'subaward_type_class_mismatch',
      'one search per class',
    ],
    [{ page: 506, limit: 99 }, 'subaward_page_window_exceeded', 'last reachable page is 505'],
    [{ page: 501, limit: 100 }, 'subaward_page_window_exceeded', 'last reachable page is 500'],
  ] as const)('rejects %j without an upstream call', async (input, reason, hint) => {
    const result = await run({ subawards: true, ...input });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason, retryable: false, recovery: { hint: expect.any(String) } } },
    });
    expect(textOf(result)).toContain(hint);
    expect(textOf(result)).toContain(`reason ${reason}`);
    expect(http.calls).toHaveLength(0);
  });

  it('rejects invalid subaward flags and subaward-only sorts in prime mode', async () => {
    const badFlag = await run({ subawards: 'perhaps' });
    expect(badFlag.isError).toBe(true);
    expect(textOf(badFlag)).toContain('subawards');
    const badSort = await run({ subawards: false, sort: 'Sub-Award ID' });
    expect(badSort.isError).toBe(true);
    expect(textOf(badSort)).toContain('reason unsupported_sort');
    expect(http.calls).toHaveLength(0);
  });

  it('echoes explicit false without changing prime requests or prime rows', async () => {
    answer(search, { results: [], page_metadata: { page: 1, hasNext: false } });
    answer(count, {
      results: { contracts: 0, idvs: 0, loans: 0, grants: 0, direct_payments: 0, other: 0 },
    });
    const result = await run({ subawards: false });
    expect(outputOf(result).applied_subawards).toBe(false);
    expect(textOf(result)).toContain('**applied_subawards:** false');
    expect(await requestBody(search)).not.toHaveProperty('spending_level');
    expect(await requestBody(count)).not.toHaveProperty('spending_level');
  });

  it('keeps tied subaward numbers across multiple pages, then reports a page past the end', async () => {
    const rowDates = ['2025-01-01', '2025-01-02', '2025-01-03'];
    http.route({
      method: 'POST',
      match: search,
      respond: async (request) => {
        const { page } = (await request.json()) as { page: number };
        const date = rowDates[page - 1];
        return Response.json({
          results: date ? [{ ...primary, 'Sub-Award Date': date }] : [],
          page_metadata: {
            page,
            hasNext: page < 3,
            last_record_sort_value: 'N0002424C2135',
            last_record_unique_id: '143121995',
          },
        });
      },
    });
    answer(count, { results: { subcontracts: 3 } });
    for (const [index, date] of rowDates.entries()) {
      const page = index + 1;
      const result = await run({ subawards: true, sort: 'Prime Award ID', limit: 1, page });
      const request = await requestBody(search, index);
      expect(request).toMatchObject({ page, limit: 1, sort: 'Prime Award ID' });
      expect(request).not.toHaveProperty('last_record_sort_value');
      expect(request).not.toHaveProperty('last_record_unique_id');
      const output = outputOf(result);
      expect(output.page_metadata).toEqual({
        page,
        limit: 1,
        total: 3,
        has_next: page < 3,
      });
      expect(output.results).toMatchObject([{ subaward_id: '00001659', action_date: date }]);
      expect(textOf(result)).toContain(date);
    }
    const pastEnd = await run({ subawards: true, sort: 'Prime Award ID', limit: 1, page: 4 });
    expect(pastEnd.structuredContent).toMatchObject({
      results: [],
      page_metadata: { page: 4, limit: 1, total: 3, has_next: false },
      notice: expect.stringContaining('past the end of the 3 matching results'),
    });
    expect(textOf(pastEnd)).toContain('earlier page');
  });

  it('preserves a zero amount and leaves unavailable row identifiers absent', async () => {
    answer(search, {
      results: [
        {
          'Sub-Award ID': '00001000',
          'Sub-Award Amount': 0,
          prime_award_internal_id: 1234,
          prime_award_generated_internal_id: null,
        },
        {
          'Sub-Award ID': null,
          'Prime Award ID': 'PRIME-2',
          prime_award_generated_internal_id: 'CHAIN-2',
        },
      ],
      page_metadata: { page: 1, hasNext: false, last_record_sort_value: '0' },
    });
    answer(count, { results: { subcontracts: 2 } });
    const result = await run({ subawards: true });
    expect(outputOf(result).results).toEqual([
      { subaward_id: '00001000', amount: 0 },
      { prime_award_id: 'PRIME-2', prime_award_generated_internal_id: 'CHAIN-2' },
    ]);
    expect(textOf(result)).toContain('**Subaward amount:** $0');
    expect(textOf(result)).toContain('CHAIN-2');
    expect(textOf(result)).not.toContain('1234');
  });

  it.each([
    [50_007, '12 matching subawards lie beyond this page', true],
    [49_995, undefined, undefined],
    [undefined, 'This page is full and the total is unknown', undefined],
  ] as const)(
    'discloses the actual last page at limit 99 with total %s',
    async (total, guidance, truncated) => {
      answer(search, {
        results: Array.from({ length: 99 }, () => primary),
        page_metadata: { page: 505, hasNext: false },
      });
      answer(count, { results: total === undefined ? { subgrants: 7 } : { subcontracts: total } });
      const result = await run({ subawards: true, page: 505, limit: 99 });
      const output = outputOf(result);
      expect(output.page_metadata).toMatchObject({
        page: 505,
        limit: 99,
        has_next: false,
      });
      if (truncated) expect(result.structuredContent).toHaveProperty('truncated', true);
      else expect(result.structuredContent).not.toHaveProperty('truncated');
      const rendered = textOf(result);
      if (guidance) {
        expect(result.structuredContent).toHaveProperty(
          'notice',
          expect.stringContaining(guidance),
        );
        expect(rendered).toContain(guidance);
        expect(rendered).toContain('49,995 of the 50,000-result page-number window');
        expect(rendered).toContain('Narrow the filters');
      } else {
        expect(rendered).not.toContain('last reachable page');
      }
      expect(rendered).not.toContain('request page 506');
    },
  );

  it('discloses a failed count beside an empty page without claiming zero matches', async () => {
    answer(search, { results: [], page_metadata: { page: 1, hasNext: false } });
    http.route({ method: 'POST', match: count, respond: new Response(null, { status: 503 }) });
    const result = await run({ subawards: true, recipient_name: 'No Such Recipient' });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).not.toHaveProperty('page_metadata.total');
    expect(result.structuredContent).toMatchObject({
      unavailable_sections: [{ section: 'total', reason: 'api_unavailable', retryable: true }],
    });
    expect(textOf(result)).toContain('The API did not supply a total match count.');
    expect(textOf(result)).toContain('total: api_unavailable (retryable)');
    expect(http.calls.filter((call) => call.request.url === count)).toHaveLength(1);
  });

  it('cuts a still-pending subaward count two seconds after its page is ready', async () => {
    vi.useFakeTimers();
    try {
      answer(search, { results: [primary], page_metadata: { page: 1, hasNext: false } });
      http.route({
        method: 'POST',
        match: count,
        respond: (request) =>
          new Promise<Response>((_resolve, reject) => {
            request.signal.addEventListener('abort', () => reject(request.signal.reason), {
              once: true,
            });
          }),
      });
      const pending = run({ subawards: true, limit: 1 });
      let answered = false;
      const observed = pending.then((result) => {
        answered = true;
        return result;
      });
      await vi.advanceTimersByTimeAsync(2_001);
      const answeredWithinGrace = answered;
      await vi.runAllTimersAsync();
      const result = await observed;

      expect(answeredWithinGrace).toBe(true);
      expect(http.calls.find((call) => call.request.url === count)?.request.signal.aborted).toBe(
        true,
      );
      expect(result.structuredContent).toMatchObject({
        results: [{ subaward_id: primary['Sub-Award ID'] }],
        page_metadata: { has_next: true },
        unavailable_sections: [{ section: 'total', reason: 'api_timeout', retryable: true }],
      });
      expect(result.structuredContent).not.toHaveProperty('page_metadata.total');
      expect(textOf(result)).toContain('Request page 2');
      expect(textOf(result)).toContain('total: api_timeout (retryable)');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [1, 0],
    [2, 1],
  ])('omits the total when page %s contradicts count %s', async (page, total) => {
    answer(search, { results: [primary], page_metadata: { page, hasNext: false } });
    answer(count, { results: { subcontracts: total } });
    const result = await run({ subawards: true, page, limit: 1 });

    expect(result.structuredContent).not.toHaveProperty('page_metadata.total');
    expect(result.structuredContent).not.toHaveProperty('totalCount');
    expect(result.structuredContent).toMatchObject({
      page_metadata: { has_next: true },
      unavailable_sections: [{ section: 'total', reason: 'api_unavailable', retryable: true }],
    });
    expect(textOf(result)).toContain('conflicts with the search page');
  });

  it.each([0, 1])('omits an overstated total on a final page with %i rows', async (shown) => {
    answer(search, {
      results: shown === 0 ? [] : [primary],
      page_metadata: { page: 2, hasNext: false },
    });
    answer(count, { results: { subcontracts: 8 } });
    const result = await run({ subawards: true, page: 2, limit: 3 });

    expect(outputOf(result).page_metadata).toEqual({ page: 2, limit: 3, has_next: false });
    expect(result.structuredContent).not.toHaveProperty('totalCount');
    expect(result.structuredContent).not.toHaveProperty('truncated');
    expect(result.structuredContent).toMatchObject({
      unavailable_sections: [{ section: 'total', reason: 'api_unavailable', retryable: true }],
    });
    expect(textOf(result)).toContain('conflicts with the search page');
  });

  it('cancels a pending count with the caller instead of returning a partial result', async () => {
    const controller = new AbortController();
    const started = Promise.withResolvers<void>();
    answer(search, { results: [primary], page_metadata: { page: 1, hasNext: false } });
    http.route({
      method: 'POST',
      match: count,
      respond: (request) =>
        new Promise<Response>((_resolve, reject) => {
          request.signal.addEventListener('abort', () => reject(request.signal.reason), {
            once: true,
          });
          started.resolve();
        }),
    });
    const pending = run({ subawards: true }, { context: { signal: controller.signal } });
    await started.promise;
    controller.abort();
    const result = await pending;
    expect(result.isError).toBe(true);
    expect(result.structuredContent).not.toHaveProperty('unavailable_sections');
    expect(textOf(result)).toMatch(/cancel|abort/i);
    expect(http.calls.find((call) => call.request.url === count)?.request.signal.aborted).toBe(
      true,
    );
  });

  it('discloses prime-recipient matching for recipient_types in subaward mode (#145)', async () => {
    const second = {
      ...primary,
      'Sub-Award ID': '4500301814',
      'Sub-Award Amount': 125_000,
      'Sub-Award Date': '2025-05-08',
      'Prime Award ID': 'FA880219C0001',
      'Prime Recipient Name': 'THE AEROSPACE CORPORATION',
      prime_award_generated_internal_id: 'CONT_AWD_FA880219C0001_9700_-NONE-_-NONE-',
    };
    answer(search, { results: [primary, second], page_metadata: { page: 1, hasNext: false } });
    answer(count, { spending_level: 'subawards', results: { subcontracts: 2, subgrants: 0 } });

    for (const args of [
      { subawards: true, recipient_name: 'Palantir', recipient_types: ['nonprofit'] },
      {
        subawards: true,
        filters: { recipient_name: 'Palantir', recipient_types: ['nonprofit'] },
      },
    ]) {
      const result = await run(args);
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({
        applied_recipient_types: 'nonprofit',
        notice: expect.stringContaining(
          "In subaward mode, recipient_types filters the prime recipient's business categories rather than the sub-awardee's",
        ),
      });
      const text = textOf(result);
      expect(text).toContain('**applied_recipient_types:** `nonprofit`');
      expect(text).toContain(
        "In subaward mode, recipient_types filters the prime recipient's business categories rather than the sub-awardee's",
      );
    }

    expect(searchAwardsTool.input.shape.subawards.description).toContain(
      'recipient_types filters the prime recipient',
    );
    expect(searchAwardsTool.enrichment?.notice?.description).toContain('prime-recipient');
  });

  it('omits the prime-recipient subaward notice when recipient_types is unset or in prime mode (#145)', async () => {
    answer(search, { results: [primary], page_metadata: { page: 1, hasNext: false } });
    answer(count, {
      results: {
        subcontracts: 1,
        subgrants: 0,
        contracts: 1,
        idvs: 0,
        grants: 0,
        direct_payments: 0,
        loans: 0,
        other: 0,
      },
    });

    const subNoTypes = await run({ subawards: true, recipient_types: [] });
    const primeWithTypes = await run({ subawards: false, recipient_types: ['nonprofit'] });
    for (const result of [subNoTypes, primeWithTypes]) {
      expect(result.isError).toBeFalsy();
      const notice = (result.structuredContent as { notice?: string }).notice ?? '';
      expect(notice).not.toContain('sub-awardee business-category filter');
      expect(textOf(result)).not.toContain('sub-awardee business-category filter');
    }
  });

  it('forwards normalized award_ids to subaward search and count and names them when empty (#151)', async () => {
    answer(search, { results: [primary], page_metadata: { page: 1, hasNext: false } });
    answer(count, { spending_level: 'subawards', results: { subcontracts: 6429, subgrants: 0 } });

    const hit = await run({
      subawards: true,
      award_ids: ['  N0002417C2117  ', '   ', ''],
      limit: 1,
    });
    expect(hit.isError).toBeFalsy();
    const expectedFilters = {
      award_type_codes: ['A', 'B', 'C', 'D'],
      award_ids: ['N0002417C2117'],
    };
    expect(await requestBody(search)).toMatchObject({
      spending_level: 'subawards',
      filters: expectedFilters,
    });
    expect(await requestBody(count)).toEqual({
      spending_level: 'subawards',
      filters: expectedFilters,
    });
    expect(hit.structuredContent).toMatchObject({ applied_award_ids: 'N0002417C2117' });
    expect(textOf(hit)).toContain('**applied_award_ids:** `N0002417C2117`');

    http.reset();
    answer(search, { results: [], page_metadata: { page: 1, hasNext: false } });
    answer(count, { spending_level: 'subawards', results: { subcontracts: 0, subgrants: 0 } });
    const miss = await run({ subawards: true, award_ids: ['n0002417c2117'] });
    expect(miss.structuredContent).toMatchObject({
      applied_award_ids: 'n0002417c2117, N0002417C2117',
      notice: expect.stringContaining('award_ids=n0002417c2117,N0002417C2117'),
    });
  });

  it('treats blank last_record_sort_value as unset in subaward mode while still rejecting nonblank cursors (#147)', async () => {
    answer(search, { results: [primary], page_metadata: { page: 1, hasNext: false } });
    answer(count, { spending_level: 'subawards', results: { subcontracts: 1, subgrants: 0 } });

    for (const blank of ['', '   ']) {
      const ok = await run({ subawards: true, last_record_sort_value: blank });
      expect(ok.isError).toBeFalsy();
    }
    const nonblank = await run({ subawards: true, last_record_sort_value: 'None' });
    expect(nonblank.isError).toBe(true);
    expect(nonblank.structuredContent).toMatchObject({
      error: { data: { reason: 'subaward_cursor_unsupported' } },
    });
  });

  it('normalizes lowercase award_type_codes in subaward mode before class checks and bucket selection (#149)', async () => {
    answer(search, { results: [primary], page_metadata: { page: 1, hasNext: true } });
    answer(count, { results: { subcontracts: 200, subgrants: 300 } });

    const ok = await run({ subawards: true, limit: 1, award_type_codes: [' a ', ' ', 'idv_a'] });
    expect(ok.isError).toBeFalsy();
    expect(await requestBody(search)).toMatchObject({
      filters: { award_type_codes: ['A', 'IDV_A'] },
    });
    expect(await requestBody(count)).toEqual({
      spending_level: 'subawards',
      filters: { award_type_codes: ['A', 'IDV_A'] },
    });
    expect(outputOf(ok).page_metadata.total).toBe(200);

    http.reset();
    answer(search, { results: [primary], page_metadata: { page: 1, hasNext: true } });
    answer(count, { results: { subcontracts: 200, subgrants: 300 } });
    const subgrants = await run({
      subawards: true,
      limit: 1,
      filters: { award_type_codes: ['02', 'f010'] },
    });
    expect(subgrants.isError).toBeFalsy();
    expect(await requestBody(count)).toEqual({
      spending_level: 'subawards',
      filters: { award_type_codes: ['02', 'F010'] },
    });
    expect(outputOf(subgrants).page_metadata.total).toBe(300);

    http.reset();
    const mismatch = await run({ subawards: true, filters: { award_type_codes: ['d', 'f008'] } });
    expect(mismatch.isError).toBe(true);
    expect(mismatch.structuredContent).toMatchObject({
      error: { data: { reason: 'subaward_type_class_mismatch' } },
    });
    expect(http.calls).toHaveLength(0);
  });

  it('expands group names and comma lists in subaward mode and keeps class rules over mixed_award_type_groups (#156, #157)', async () => {
    answer(search, { results: [primary], page_metadata: { page: 1, hasNext: true } });
    answer(count, { results: { subcontracts: 120, subgrants: 45 } });
    const proc = await run({ subawards: true, limit: 1, award_type_codes: 'contracts, idvs' });
    expect(proc.isError).toBeFalsy();
    expect(await requestBody(search)).toMatchObject({
      filters: {
        award_type_codes: [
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
        ],
      },
    });
    expect(outputOf(proc).page_metadata.total).toBe(120);

    http.reset();
    answer(search, { results: [primary], page_metadata: { page: 1, hasNext: true } });
    answer(count, { results: { subcontracts: 120, subgrants: 45 } });
    const asst = await run({ subawards: true, limit: 1, award_type: 'grants, loans' });
    expect(asst.isError).toBeFalsy();
    expect(await requestBody(search)).toMatchObject({
      filters: {
        award_type_codes: ['02', '03', '04', '05', 'F001', 'F002', '07', '08', 'F003', 'F004'],
      },
    });
    expect(outputOf(asst).page_metadata.total).toBe(45);

    http.reset();
    const crossClass = await run({ subawards: true, award_type: 'contracts, grants' });
    expect(crossClass.isError).toBe(true);
    expect(crossClass.structuredContent).toMatchObject({
      error: { data: { reason: 'subaward_type_class_mismatch' } },
    });
    expect(http.calls).toHaveLength(0);
  });
});
