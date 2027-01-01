/**
 * @fileoverview `usaspending_search_awards` behavior keyed to the award-type
 * group: sort resolution and validation, the loan fields, the
 * `assistance_listings` filter, and the two count requests: the total (one
 * bucket) and the matches per award-type group.
 * Runs through the tool's public contract on a real `USASpendingService`
 * beneath a strict fetch fake, so every assertion reads the request body that
 * actually left the process — and a pre-request rejection is proven by an empty
 * call log.
 * @module tests/tools/search-awards-award-types.test
 */

import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { createFetchMock, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchAwardsTool } from '@/mcp-server/tools/definitions/search-awards.tool.js';
import { initUSASpendingService } from '@/services/usaspending/usaspending-service.js';
import { advertisedProperty } from '../helpers/clamp-mode.js';

const BASE = 'https://api.usaspending.gov/api/v2/';
const ENDPOINT = `${BASE}search/spending_by_award/`;
const COUNT_ENDPOINT = `${BASE}search/spending_by_award_count/`;

/** Unrouted requests reject, so nothing in this file can reach the live API. */
const http = createFetchMock();

const contractRow = {
  'Award ID': 'W91-CONTRACT',
  generated_internal_id: 'CONT_AWD_W91',
  'Recipient Name': 'Acme Corp',
  'Award Amount': 1_000_000,
};

/** Count buckets with no matches in any award-type group. */
const NO_MATCHES = { contracts: 0, idvs: 0, grants: 0, direct_payments: 0, loans: 0, other: 0 };

/** Routes the count endpoint's answer carrying `buckets`. */
const answerCount = (buckets: Record<string, number>) =>
  http.route({
    method: 'POST',
    match: COUNT_ENDPOINT,
    respond: Response.json({ results: buckets, spending_level: 'awards', messages: [] }),
  });

/** Routes one spending_by_award answer carrying `rows`, and a count matching them. */
const answer = (rows: Record<string, unknown>[] = [contractRow]) => {
  answerCount(Object.fromEntries(Object.keys(NO_MATCHES).map((key) => [key, rows.length])));
  return http.route({
    method: 'POST',
    match: ENDPOINT,
    respond: Response.json({
      results: rows,
      page_metadata: { page: 1, hasNext: false },
      messages: [],
    }),
  });
};

/** The calls sent to one endpoint, in order. */
const callsTo = (url: string) => http.calls.filter((call) => call.request.url === url);

/** The JSON body of the `n`th search request sent upstream. */
const sentBody = async (n = 0) =>
  JSON.parse(await callsTo(ENDPOINT)[n]!.request.text()) as {
    sort: string;
    fields: string[];
    filters: Record<string, unknown>;
  };

const run = (input: Record<string, unknown>) =>
  runToolContract(searchAwardsTool, { limit: 5, ...input } as never);

const textOf = (result: Awaited<ReturnType<typeof runToolContract>>) =>
  result.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');

const CONTRACT_SORTS = [
  'Award Amount',
  'Total Outlays',
  'Start Date',
  'End Date',
  'Recipient Name',
  'Awarding Agency',
] as const;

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

describe('usaspending_search_awards — current sort shape', () => {
  it.each([
    ['idvs', 'Award Amount'],
    ['loans', 'Loan Value'],
    ['contracts', 'Award Amount'],
  ])(
    'returns the modification date and only requests the IDV ordering deadline where supported: %s',
    async (group, sort) => {
      answer([
        {
          'Last Modified Date': '2026-12-10 13:34:39',
          'Last Date to Order': '2030-12-31',
          'End Date': null,
          agency_slug: 'national-aeronautics-and-space-administration',
        },
      ]);
      const result = await run({ award_type: group });
      expect(result.isError).toBeFalsy();
      const body = await sentBody();
      expect(body.sort).toBe(sort);
      expect(body.fields).toContain('Last Modified Date');
      expect(body.fields).toContain('Awarding Agency');
      expect(body.fields).not.toContain('Awarding Agency Code');
      expect(body.fields.includes('Last Date to Order')).toBe(group === 'idvs');
      expect(searchAwardsTool.output.parse(result.structuredContent).results).toEqual([
        {
          last_modified_date: '2026-12-10',
          agency_slug: 'national-aeronautics-and-space-administration',
          ...(group === 'idvs' ? { last_date_to_order: '2030-12-31' } : {}),
        },
      ]);
      const text = textOf(result);
      expect(text).toContain('2026-12-10');
      expect(text).not.toContain('13:34:39');
      expect(text.includes('2030-12-31')).toBe(group === 'idvs');
    },
  );

  it('sends contracts sorted by Award Amount when both sort and award types are omitted', async () => {
    answer();
    const result = await run({ keyword: 'bridge' });

    expect(result.isError).toBeFalsy();
    const body = await sentBody();
    expect(body.sort).toBe('Award Amount');
    expect(body.filters.award_type_codes).toEqual(['A', 'B', 'C', 'D']);
    expect(body.fields).not.toContain('Loan Value');
  });

  it.each(CONTRACT_SORTS)('sends contract sort %s unchanged', async (sort) => {
    answer();
    const result = await run({ sort });

    expect(result.isError).toBeFalsy();
    expect((await sentBody()).sort).toBe(sort);
  });
});

const LOAN_SORTS = [
  'Loan Value',
  'Subsidy Cost',
  'Issued Date',
  'Recipient Name',
  'Awarding Agency',
] as const;
const ALL_SORTS = [...new Set([...CONTRACT_SORTS, ...LOAN_SORTS])];

/**
 * The #60 sort table: one row per award-type group, with upstream's full
 * partition as its mixed-group 422 lists it (F-codes and -1 included).
 */
const GROUPS = [
  { label: 'contracts', codes: ['A', 'B', 'C', 'D'], sorts: CONTRACT_SORTS },
  {
    label: 'IDVs',
    codes: ['IDV_A', 'IDV_B', 'IDV_B_A', 'IDV_B_B', 'IDV_B_C', 'IDV_C', 'IDV_D', 'IDV_E'],
    sorts: CONTRACT_SORTS.filter((s) => s !== 'End Date'),
  },
  { label: 'grants', codes: ['02', '03', '04', '05', 'F001', 'F002'], sorts: CONTRACT_SORTS },
  { label: 'direct payments', codes: ['06', '10', 'F006', 'F007'], sorts: CONTRACT_SORTS },
  { label: 'loans', codes: ['07', '08', 'F003', 'F004'], sorts: LOAN_SORTS },
  {
    label: 'other',
    codes: ['09', '11', '-1', 'F005', 'F008', 'F009', 'F010'],
    sorts: CONTRACT_SORTS,
  },
] as const;

const allowedCases = GROUPS.flatMap((g) =>
  g.sorts.map((sort) => [g.label, sort, g.codes] as const),
);
const rejectedCases = GROUPS.flatMap((g) =>
  ALL_SORTS.filter((sort) => !(g.sorts as readonly string[]).includes(sort)).map(
    (sort) => [g.label, sort, g.codes, g.sorts] as const,
  ),
);

const recoveryOf = (reason: string) =>
  searchAwardsTool.errors?.find((e) => e.reason === reason)?.recovery;

describe('DEF-funded shares on prime awards', () => {
  const infra = ['Infrastructure Obligations', 'Infrastructure Outlays'];
  const covid = ['COVID-19 Obligations', 'COVID-19 Outlays'];
  const row = {
    'Award Amount': 54_886_012.74,
    'Infrastructure Obligations': 312_534.78,
    'Infrastructure Outlays': 1_489_532.58,
    'COVID-19 Obligations': 0,
    'COVID-19 Outlays': -1_000,
  };

  it.each(['Z', '1', 'L', 'M', 'N', 'O', 'P', 'U', 'V', 'AAA'])(
    'selects only amounts for %s',
    async (code) => {
      answer([row]);
      const result = await run({ def_codes: [code.toLowerCase()] });
      const request = await sentBody();
      const expected = code === 'AAA' ? [] : ['Z', '1'].includes(code) ? infra : covid;
      expect(request.filters.def_codes).toEqual([code]);
      expect(request.fields.filter((key) => [...infra, ...covid].includes(key))).toEqual(expected);
      expect(request.sort).toBe('Award Amount');
      const output = searchAwardsTool.output.parse(result.structuredContent);
      expect(output.results).toEqual([
        {
          award_amount: 54_886_012.74,
          ...(expected === infra
            ? { infrastructure_obligations: 312_534.78, infrastructure_outlays: 1_489_532.58 }
            : {}),
          ...(expected === covid ? { covid19_obligations: 0, covid19_outlays: -1_000 } : {}),
        },
      ]);
      const text = textOf(result);
      for (const amount of ['$312,534.78', '$1,489,532.58'])
        expect(text.includes(amount)).toBe(expected === infra);
      for (const amount of ['$0', '-$1,000'])
        expect(text.includes(amount)).toBe(expected === covid);
    },
  );

  it.each([...infra, ...covid])('forwards %s and keeps loan fields and cursor', async (sort) => {
    answer([{ ...row, 'Loan Value': 12, 'COVID-19 Outlays': null }]);
    const result = await run({
      award_type: 'loans',
      def_codes: ['AAA'],
      filters: { def_codes: ['z', 'v'] },
      sort,
      order: 'asc',
      last_record_sort_value: '-1.50',
      last_record_unique_id: 17,
    });
    expect(result.isError).toBeFalsy();
    expect(await sentBody()).toMatchObject({
      fields: expect.arrayContaining([...infra, ...covid, 'Loan Value']),
      filters: { def_codes: ['Z', 'V'] },
      sort,
      order: 'asc',
      last_record_sort_value: '-1.50',
      last_record_unique_id: 17,
    });
    const out = searchAwardsTool.output.parse(result.structuredContent).results[0];
    expect(out).toMatchObject({
      loan_value: 12,
      infrastructure_obligations: 312_534.78,
      covid19_obligations: 0,
    });
    expect(out).not.toHaveProperty('covid19_outlays');
    expect(textOf(result)).not.toContain('COVID-19 Outlays:');
    expect(callsTo(COUNT_ENDPOINT)).toHaveLength(2);
  });

  it.each([
    { sort: 'COVID-19 Obligations', def_codes: ['Z'] },
    { sort: 'Infrastructure Outlays', def_codes: ['Z'], filters: { def_codes: ['L'] } },
    { sort: 'COVID-19 Outlays' },
    { sort: 'Infrastructure Obligations', subawards: true, def_codes: ['1'] },
  ])('rejects inactive sorts before I/O: $sort', async (args) => {
    const result = await run(args);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: -32007,
        data: {
          reason: 'unsupported_sort',
          retryable: false,
          recovery: { hint: expect.stringMatching(/omit sort/) },
        },
      },
    });
    expect(textOf(result)).toContain('omit sort');
    expect(http.calls).toHaveLength(0);
  });
});

describe('usaspending_search_awards — award-type-aware sort (#60)', () => {
  it('defaults a loan search to Loan Value and requests the loan fields', async () => {
    answer([
      {
        'Award ID': 'P268K155150',
        generated_internal_id: 'ASST_NON_P268K155150_091',
        'Recipient Name': 'PURDUE UNIVERSITY GLOBAL, INC.',
        'Award Amount': null,
        'Loan Value': 46_402_867_113,
        'Subsidy Cost': 0,
        'Issued Date': '2025-09-19',
      },
    ]);
    const result = await run({
      award_type_codes: ['07', '08'],
      time_period: { start_date: '2024-01-01', end_date: '2024-12-31' },
    });

    expect(result.isError).toBeFalsy();
    const body = await sentBody();
    expect(body.sort).toBe('Loan Value');
    expect(body.fields).toEqual(
      expect.arrayContaining(['Loan Value', 'Subsidy Cost', 'Issued Date']),
    );

    // A real zero subsidy is a value, not an absence.
    expect(result.structuredContent).toMatchObject({
      results: [{ loan_value: 46_402_867_113, subsidy_cost: 0, issued_date: '2025-09-19' }],
    });
    expect(
      (result.structuredContent as { results: Record<string, unknown>[] }).results[0],
    ).not.toHaveProperty('award_amount');
    const text = textOf(result);
    expect(text).toContain('**Loan Value:** $46,402,867,113');
    expect(text).toContain('**Subsidy Cost:** $0');
    expect(text).toContain('**Issued:** 2025-09-19');
  });

  it('reads the group from nested filters.award_type_codes over the flat field', async () => {
    answer();
    await run({ award_type_codes: ['A', 'B'], filters: { award_type_codes: ['07'] } });

    const body = await sentBody();
    expect(body.filters.award_type_codes).toEqual(['07']);
    expect(body.sort).toBe('Loan Value');
  });

  it.each(GROUPS.filter((g) => g.label !== 'loans'))(
    'defaults $label to Award Amount without the loan fields',
    async ({ codes }) => {
      answer();
      await run({ award_type_codes: [...codes] });

      const body = await sentBody();
      expect(body.sort).toBe('Award Amount');
      expect(body.fields).not.toContain('Loan Value');
      expect(body.fields).not.toContain('Subsidy Cost');
      expect(body.fields).not.toContain('Issued Date');
    },
  );

  it.each(allowedCases)('sends %s sort %s unchanged', async (_label, sort, codes) => {
    answer();
    const result = await run({ award_type_codes: [...codes], sort });

    expect(result.isError).toBeFalsy();
    expect((await sentBody()).sort).toBe(sort);
  });

  it.each(rejectedCases)(
    'rejects %s sort %s before any request, listing the supported sorts',
    async (label, sort, codes, supported) => {
      const result = await run({ award_type_codes: [...codes], sort });

      expect(result.isError).toBe(true);
      expect(http.calls).toHaveLength(0);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: -32007,
          data: { reason: 'unsupported_sort', recovery: { hint: recoveryOf('unsupported_sort') } },
        },
      });
      const text = textOf(result);
      expect(text).toContain(`"${sort}"`);
      expect(text).toContain(label);
      expect(text).toContain(supported.join(', '));
      expect(text).toContain('(reason unsupported_sort · not retryable)');
    },
  );

  it('rejects a disallowed sort chosen through the nested codes, too', async () => {
    const result = await run({ filters: { award_type_codes: ['IDV_A'] }, sort: 'End Date' });

    expect(result.structuredContent).toMatchObject({
      error: { data: { reason: 'unsupported_sort' } },
    });
    expect(http.calls).toHaveLength(0);
  });

  it('refuses mixed known groups before the sort check and before any request (#157)', async () => {
    const result = await run({ award_type_codes: ['A', '07'], sort: 'Loan Value' });

    expect(http.calls).toHaveLength(0);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: -32007,
        data: { reason: 'mixed_award_type_groups', retryable: false },
      },
    });
    expect(textOf(result)).toContain('contracts (A); loans (07)');
    expect(JSON.stringify(result.structuredContent)).not.toContain('unsupported_sort');
  });

  it('defaults an F003-only loan search to Loan Value with the loan fields', async () => {
    answer();
    const result = await run({ award_type_codes: ['F003'] });

    expect(result.isError).toBeFalsy();
    const body = await sentBody();
    expect(body.sort).toBe('Loan Value');
    expect(body.fields).toEqual(
      expect.arrayContaining(['Loan Value', 'Subsidy Cost', 'Issued Date']),
    );
  });

  it('rejects Award Amount on an F-code loan search before any request', async () => {
    const result = await run({ award_type_codes: ['F004'], sort: 'Award Amount' });

    expect(http.calls).toHaveLength(0);
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason: 'unsupported_sort' } },
    });
    expect(textOf(result)).toContain('Supported sorts for loans: Loan Value');
  });

  it('rejects Loan Value on -1 as the other group before any request', async () => {
    const result = await run({ award_type_codes: ['-1'], sort: 'Loan Value' });

    expect(http.calls).toHaveLength(0);
    expect(textOf(result)).toContain('is not available for other');
  });

  it('defaults lists containing an unrecognized code to Award Amount and lets upstream decide', async () => {
    answer();
    await run({ award_type_codes: ['02', '06', 'UNKNOWN'] });
    expect((await sentBody()).sort).toBe('Award Amount');
  });

  it('rejects an empty flat award_type_codes at argument validation', async () => {
    const result = await run({ award_type_codes: [] });

    expect(result.structuredContent).toMatchObject({ error: { code: -32602 } });
    expect(textOf(result)).toContain('award_type_codes');
    expect(http.calls).toHaveLength(0);
  });

  it('treats an empty nested award_type_codes as unset, falling back to the flat codes', async () => {
    answer();
    await run({ award_type_codes: ['07', '08'], filters: { award_type_codes: [] } });

    const body = await sentBody();
    expect(body.filters.award_type_codes).toEqual(['07', '08']);
    expect(body.sort).toBe('Loan Value');
  });

  it('treats an empty nested award_type_codes as unset under the contract default', async () => {
    answer();
    await run({ filters: { award_type_codes: [] } });

    expect((await sentBody()).filters.award_type_codes).toEqual(['A', 'B', 'C', 'D']);
  });

  it('discloses a capped loan page and keeps the loan fields on every row', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => ({
      generated_internal_id: `ASST_NON_LOAN_${i}`,
      'Loan Value': 1_000 * (5 - i),
      'Subsidy Cost': 10,
      'Issued Date': '2024-06-01',
    }));
    // Capped means rows are known past the page (#76); a full page alone is not enough.
    answerCount({ ...NO_MATCHES, loans: 12 });
    http.route({
      method: 'POST',
      match: ENDPOINT,
      respond: Response.json({ results: rows, page_metadata: { page: 1, hasNext: true } }),
    });
    const result = await run({ award_type_codes: ['07'] });

    const sc = result.structuredContent as {
      results: Record<string, unknown>[];
      truncated?: boolean;
    };
    expect(sc.truncated).toBe(true);
    expect(sc.results).toHaveLength(5);
    for (const row of sc.results) expect(row).toHaveProperty('loan_value');
  });

  it('reports the end of a loan search on an empty page past the last result', async () => {
    answer([]);
    const result = await run({ award_type_codes: ['07', '08'], page: 40 });

    const sc = result.structuredContent as {
      results: unknown[];
      has_next: boolean;
      notice?: string;
    };
    expect(sc.results).toEqual([]);
    expect(sc.has_next).toBe(false);
    expect(sc.notice).toContain('types=07,08');
    expect((await sentBody()).sort).toBe('Loan Value');
  });
});

describe('usaspending_search_awards — assistance_listings filter (#61)', () => {
  it('sends the listing as program_numbers and echoes it on both surfaces', async () => {
    answer();
    const result = await run({
      assistance_listings: ['93.866'],
      award_type_codes: ['02', '03', '04', '05'],
    });

    expect(result.isError).toBeFalsy();
    expect((await sentBody()).filters.program_numbers).toEqual(['93.866']);
    expect(result.structuredContent).toMatchObject({ applied_assistance_listings: '93.866' });
    expect(textOf(result)).toContain('93.866');
  });

  it('sends several listings together and comma-joins the echo', async () => {
    answer();
    const result = await run({
      assistance_listings: ['93.866', '93.778'],
      award_type_codes: ['02'],
    });

    expect((await sentBody()).filters.program_numbers).toEqual(['93.866', '93.778']);
    expect(result.structuredContent).toMatchObject({
      applied_assistance_listings: '93.866, 93.778',
    });
  });

  it.each([['11.67A'], ['93.LM2']])('accepts the non-numeric listing %s', async (listing) => {
    answer();
    const result = await run({ assistance_listings: [listing], award_type_codes: ['02'] });

    expect(result.isError).toBeFalsy();
    expect((await sentBody()).filters.program_numbers).toEqual([listing]);
  });

  it.each([['93.86'], ['93.8660'], ['93.*'], ['93.lm2'], ['9.866']])(
    'rejects the malformed listing %s at argument validation',
    async (listing) => {
      const result = await run({ assistance_listings: [listing], award_type_codes: ['02'] });

      expect(result.structuredContent).toMatchObject({ error: { code: -32602 } });
      const text = textOf(result);
      expect(text).toContain('assistance_listings');
      expect(text).toContain('Expected an Assistance Listing number as NN.NNN');
      expect(http.calls).toHaveLength(0);
    },
  );

  it('sends no program_numbers and no echo without the filter', async () => {
    answer();
    const result = await run({ award_type_codes: ['02'] });

    expect((await sentBody()).filters).not.toHaveProperty('program_numbers');
    expect(result.structuredContent).not.toHaveProperty('applied_assistance_listings');
  });

  it('treats an empty list as no filter, even with the default contract codes', async () => {
    answer();
    const result = await run({ assistance_listings: [] });

    expect(result.isError).toBeFalsy();
    expect((await sentBody()).filters).not.toHaveProperty('program_numbers');
    expect(result.structuredContent).not.toHaveProperty('applied_assistance_listings');
  });

  it('allows an F-code assistance group and rejects it mixed with an IDV code', async () => {
    answer();
    const ok = await run({ assistance_listings: ['93.866'], award_type_codes: ['F001', 'F002'] });
    expect(ok.isError).toBeFalsy();
    const body = await sentBody();
    expect(body.filters.program_numbers).toEqual(['93.866']);
    expect(body.sort).toBe('Award Amount');

    const mixed = await run({
      assistance_listings: ['93.866'],
      award_type_codes: ['F001', 'IDV_A'],
    });
    expect(mixed.structuredContent).toMatchObject({
      error: { data: { reason: 'assistance_listings_type_mismatch' } },
    });
    // Only the first call reached upstream: its search, total count, and group count (#125).
    expect(callsTo(ENDPOINT)).toHaveLength(1);
    expect(callsTo(COUNT_ENDPOINT)).toHaveLength(2);
  });

  it('allows loans, which carry listings, and keeps the loan sort', async () => {
    answer();
    const result = await run({ assistance_listings: ['10.410'], award_type_codes: ['07', '08'] });

    expect(result.isError).toBeFalsy();
    const body = await sentBody();
    expect(body.filters.program_numbers).toEqual(['10.410']);
    expect(body.sort).toBe('Loan Value');
  });

  it.each([
    ['omitted codes (defaults to contracts)', {}],
    ['contract codes', { award_type_codes: ['A', 'B'] }],
    ['IDV codes', { award_type_codes: ['IDV_A'] }],
    ['codes mixing a contract code in', { award_type_codes: ['02', 'A'] }],
    [
      'nested contract codes over flat grants',
      {
        award_type_codes: ['02'],
        filters: { award_type_codes: ['C'] },
      },
    ],
  ])('rejects the filter with %s before any request', async (_label, codes) => {
    const result = await run({ assistance_listings: ['93.866'], ...codes });

    expect(result.isError).toBe(true);
    expect(http.calls).toHaveLength(0);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: -32007,
        data: {
          reason: 'assistance_listings_type_mismatch',
          recovery: { hint: recoveryOf('assistance_listings_type_mismatch') },
        },
      },
    });
    const text = textOf(result);
    expect(text).toContain('assistance_listings');
    expect(text).toContain('(reason assistance_listings_type_mismatch · not retryable)');
  });

  it('names the listings in the empty-result notice', async () => {
    answer([]);
    const result = await run({ assistance_listings: ['99.999'], award_type_codes: ['02'] });

    const notice = (result.structuredContent as { notice?: string }).notice;
    expect(notice).toContain('No awards match');
    expect(notice).toContain('assistance_listings=99.999');
  });
});

describe('usaspending_search_awards — contract filters by award-type group (#119)', () => {
  const CONTRACT_FILTERS = {
    extent_competed_type_codes: ['f'],
    set_aside_type_codes: ['sba'],
    contract_pricing_type_codes: ['j'],
  };
  const SENT = {
    extent_competed_type_codes: ['F'],
    set_aside_type_codes: ['SBA'],
    contract_pricing_type_codes: ['J'],
  };
  /** The total count's body: the count request carrying the award type codes the search sent. */
  const totalCountFilters = async () => {
    const bodies = await Promise.all(
      callsTo(COUNT_ENDPOINT).map(
        async (call) =>
          JSON.parse(await call.request.clone().text()) as { filters: Record<string, unknown> },
      ),
    );
    return bodies.find((body) => 'award_type_codes' in body.filters)?.filters;
  };
  const isProcurement = (g: (typeof GROUPS)[number]) =>
    g.label === 'contracts' || g.label === 'IDVs';
  const PROCUREMENT = GROUPS.filter(isProcurement);
  const ASSISTANCE = GROUPS.filter((g) => !isProcurement(g));

  it.each(PROCUREMENT)(
    'sends the codes uppercased with $label to the search and the total count',
    async ({ codes }) => {
      answer();
      const result = await run({ award_type_codes: [...codes], ...CONTRACT_FILTERS });

      expect(result.isError).toBeFalsy();
      const { filters } = await sentBody();
      expect(filters).toMatchObject({ award_type_codes: [...codes], ...SENT });
      expect(await totalCountFilters()).toEqual(filters);
    },
  );

  it.each(ASSISTANCE)('rejects any of them with $label before any request', async ({ codes }) => {
    const result = await run({ award_type_codes: [...codes], set_aside_type_codes: ['SBA'] });

    expect(result.isError).toBe(true);
    expect(http.calls).toHaveLength(0);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: -32007,
        message: `set_aside_type_codes match only contracts and IDVs, but award_type_codes [${codes.join(', ')}] include assistance codes, which carry no competition, set-aside, or pricing codes.`,
        data: {
          reason: 'contract_filters_type_mismatch',
          recovery: { hint: recoveryOf('contract_filters_type_mismatch') },
        },
      },
    });
    expect(textOf(result)).toContain('(reason contract_filters_type_mismatch · not retryable)');
  });

  it('names every contract filter given, flat or nested, under nested assistance codes', async () => {
    const result = await run({
      extent_competed_type_codes: ['C'],
      filters: {
        award_type_codes: ['02', 'A'],
        set_aside_type_codes: [],
        contract_pricing_type_codes: ['Y'],
      },
    });

    expect(http.calls).toHaveLength(0);
    expect(result.structuredContent).toMatchObject({
      error: {
        message:
          'extent_competed_type_codes, contract_pricing_type_codes match only contracts and IDVs, but award_type_codes [02, A] include assistance codes, which carry no competition, set-aside, or pricing codes.',
        data: { reason: 'contract_filters_type_mismatch' },
      },
    });
  });

  it('keeps psc_codes_type_mismatch, unchanged, when psc_codes rides along', async () => {
    const result = await run({
      award_type_codes: ['02'],
      psc_codes: ['Y1NE'],
      ...CONTRACT_FILTERS,
    });

    expect(http.calls).toHaveLength(0);
    expect(result.structuredContent).toMatchObject({
      error: {
        message:
          'psc_codes match only contracts and IDVs, but award_type_codes [02] include assistance codes, which carry no PSC.',
        data: {
          reason: 'psc_codes_type_mismatch',
          recovery: { hint: recoveryOf('psc_codes_type_mismatch') },
        },
      },
    });
  });

  it('leaves an assistance group without the contract filters to run as before', async () => {
    answer();
    const result = await run({
      award_type_codes: ['02'],
      ...Object.fromEntries(Object.keys(CONTRACT_FILTERS).map((key) => [key, []])),
    });

    expect(result.isError).toBeFalsy();
    expect((await sentBody()).filters).toEqual({ award_type_codes: ['02'] });
  });
});

/** The count bucket each group's award type codes select. */
const BUCKETS = { contracts: 11, idvs: 22, grants: 33, direct_payments: 44, loans: 55, other: 66 };

type CountKind = 'total' | 'group';

/** Which count a request is: the total count carries award_type_codes, the group count (#125) does not. */
const countKind = async (request: Request): Promise<CountKind> => {
  const { filters } = (await request.clone().json()) as { filters: Record<string, unknown> };
  return 'award_type_codes' in filters ? 'total' : 'group';
};

/** Routes the count endpoint, answering each count by its kind. */
const routeCounts = (
  respond: (kind: CountKind, request: Request) => Response | Promise<Response>,
) =>
  http.route({
    method: 'POST',
    match: COUNT_ENDPOINT,
    respond: async (request) => respond(await countKind(request), request),
  });

/** The count requests sent, by kind, in order. */
const countCalls = async () => {
  const calls = callsTo(COUNT_ENDPOINT);
  const kinds = await Promise.all(calls.map((call) => countKind(call.request)));
  return {
    total: calls.filter((_, i) => kinds[i] === 'total'),
    group: calls.filter((_, i) => kinds[i] === 'group'),
  };
};

/** A count answer carrying {@link BUCKETS}. */
const bucketsResponse = () =>
  Response.json({ results: BUCKETS, spending_level: 'awards', messages: [] });

describe('usaspending_search_awards — the total and group counts (#114, #125)', () => {
  type Content = Record<string, unknown> & { page_metadata: Record<string, unknown> };
  const contentOf = (result: Awaited<ReturnType<typeof runToolContract>>) =>
    result.structuredContent as Content;
  const answerSearch = () =>
    http.route({
      method: 'POST',
      match: ENDPOINT,
      respond: Response.json({ results: [contractRow], page_metadata: { page: 1 } }),
    });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['contracts', ['A', 'B', 'C', 'D']],
    ['contracts', ['A', 'B']],
    ['idvs', ['IDV_A', 'IDV_B_C', 'IDV_E']],
    ['grants', ['02', 'F002']],
    ['direct_payments', ['06', '10', 'F006', 'F007']],
    ['loans', ['07', 'F004']],
    ['other', ['-1', 'F010']],
  ] as const)('reads the %s bucket for codes %j', async (bucket, codes) => {
    answerCount(BUCKETS);
    answerSearch();

    const result = await run({ award_type_codes: [...codes], keyword: 'bridge' });

    expect(result.isError).toBeFalsy();
    expect(contentOf(result)).toMatchObject({
      totalCount: BUCKETS[bucket],
      page_metadata: { total: BUCKETS[bucket] },
      matches_by_group: BUCKETS,
    });
    // The total count carries exactly the filters the search sent and nothing else; the
    // group count, the same filters without award_type_codes.
    const { total, group } = await countCalls();
    expect(total).toHaveLength(1);
    expect(group).toHaveLength(1);
    const { filters } = await sentBody();
    const { award_type_codes: _codes, ...withoutCodes } = filters;
    expect(await total[0]!.request.clone().json()).toEqual({ filters });
    expect(await group[0]!.request.clone().json()).toEqual({ filters: withoutCodes });
  });

  it('sends only the total count when award_type_codes is the only filter', async () => {
    answerCount(BUCKETS);
    answerSearch();

    const result = await run({ award_type_codes: ['02'] });

    expect(contentOf(result)).toMatchObject({ page_metadata: { total: BUCKETS.grants } });
    expect(contentOf(result)).not.toHaveProperty('matches_by_group');
    expect(contentOf(result)).not.toHaveProperty('unavailable_sections');
    const { total, group } = await countCalls();
    expect(total).toHaveLength(1);
    expect(group).toHaveLength(0);
  });

  it.each([
    {
      label: 'the total count fails with a 4xx',
      failing: 'total',
      section: 'total',
      status: 422,
      body: { detail: 'Field filters|keywords must be a list' },
      reason: 'upstream_error',
      retryable: false,
    },
    {
      label: 'the total count fails with a 5xx',
      failing: 'total',
      section: 'total',
      status: 503,
      body: { detail: 'Service Unavailable' },
      reason: 'api_unavailable',
      retryable: true,
    },
    {
      label: 'the group count fails with a 5xx',
      failing: 'group',
      section: 'matches_by_group',
      status: 503,
      body: { detail: 'Service Unavailable' },
      reason: 'api_unavailable',
      retryable: true,
    },
  ] as const)('answers with the rows when $label, sending each count once', async (c) => {
    routeCounts((kind) =>
      kind === c.failing ? Response.json(c.body, { status: c.status }) : bucketsResponse(),
    );
    answerSearch();

    const result = await run({ keyword: 'bridge' });

    expect(result.isError).toBeFalsy();
    const sc = contentOf(result);
    expect(sc.results).toHaveLength(1);
    if (c.failing === 'total') {
      expect(sc).not.toHaveProperty('totalCount');
      expect(sc.page_metadata).not.toHaveProperty('total');
      expect(sc.matches_by_group).toEqual(BUCKETS);
    } else {
      expect(sc).toMatchObject({ totalCount: 11, page_metadata: { total: 11 } });
      expect(sc).not.toHaveProperty('matches_by_group');
    }
    expect(sc.unavailable_sections).toEqual([
      expect.objectContaining({ section: c.section, reason: c.reason, retryable: c.retryable }),
    ]);
    expect(sc.notice).toContain(`Partial result: ${c.section} (${c.reason})`);
    expect(textOf(result)).toContain('**Unavailable sections:**');
    const { total, group } = await countCalls();
    expect(total).toHaveLength(1);
    expect(group).toHaveLength(1);
  });

  it.each([
    { hanging: ['total'], sections: ['total'] },
    { hanging: ['group'], sections: ['matches_by_group'] },
    { hanging: ['total', 'group'], sections: ['total', 'matches_by_group'] },
  ] as const)(
    'aborts the counts that outrun the shared 10 s deadline ($hanging) and answers by then',
    async (c) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const hangs = (kind: CountKind) => (c.hanging as readonly CountKind[]).includes(kind);
      routeCounts((kind, request) =>
        hangs(kind)
          ? new Promise<Response>((_resolve, reject) => {
              request.signal.addEventListener('abort', () => reject(request.signal.reason));
            })
          : bucketsResponse(),
      );
      answerSearch();

      let settled = false;
      const pending = run({ keyword: 'bridge' }).finally(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(10_000);

      expect(settled).toBe(true);
      const sc = contentOf(await pending);
      expect(sc.results).toHaveLength(1);
      expect(sc.unavailable_sections).toEqual(
        c.sections.map((section) =>
          expect.objectContaining({ section, reason: 'api_timeout', retryable: true }),
        ),
      );
      if (hangs('total')) expect(sc).not.toHaveProperty('totalCount');
      else expect(sc).toMatchObject({ totalCount: 11 });
      if (hangs('group')) expect(sc).not.toHaveProperty('matches_by_group');
      else expect(sc.matches_by_group).toEqual(BUCKETS);
      const calls = await countCalls();
      for (const kind of c.hanging) expect(calls[kind][0]!.request.signal.aborted).toBe(true);
    },
  );
});

describe('usaspending_search_awards — award_type_codes normalization (#149)', () => {
  it('trims, drops blanks, and uppercases flat and nested award_type_codes before upstream requests', async () => {
    answer();
    const flat = await run({ award_type_codes: [' a ', '  ', 'b', 'c', 'd'] });
    expect(flat.isError).toBeFalsy();
    expect((await sentBody()).filters.award_type_codes).toEqual(['A', 'B', 'C', 'D']);
    expect(flat.structuredContent).toMatchObject({ applied_award_type_codes: 'A, B, C, D' });

    http.reset();
    answer();
    const fallback = await run({
      award_type_codes: ['f003'],
      filters: { award_type_codes: ['', '   '] },
    });
    expect(fallback.isError).toBeFalsy();
    const fallbackBody = await sentBody();
    expect(fallbackBody.filters.award_type_codes).toEqual(['F003']);
    expect(fallbackBody.sort).toBe('Loan Value');
    expect(fallbackBody.fields).toEqual(expect.arrayContaining(['Loan Value', 'Subsidy Cost']));

    http.reset();
    answer();
    const allBlankFlat = await run({ award_type_codes: ['   ', ''] });
    expect(allBlankFlat.isError).toBeFalsy();
    expect((await sentBody()).filters.award_type_codes).toEqual(['A', 'B', 'C', 'D']);
  });

  it('applies loan defaults, IDV sort rules, and type-mismatch checks to lowercase codes before I/O', async () => {
    answer();
    const loan = await run({ award_type_codes: ['f003'] });
    expect(loan.isError).toBeFalsy();
    expect((await sentBody()).sort).toBe('Loan Value');

    http.reset();
    const idvSort = await run({ award_type_codes: ['idv_a'], sort: 'End Date' });
    expect(idvSort.structuredContent).toMatchObject({
      error: { data: { reason: 'unsupported_sort' } },
    });

    const pscMismatch = await run({ award_type_codes: ['f001'], psc_codes: ['Y1NE'] });
    expect(pscMismatch.structuredContent).toMatchObject({
      error: { data: { reason: 'psc_codes_type_mismatch' } },
    });

    const contractMismatch = await run({
      filters: { award_type_codes: ['f001'] },
      set_aside_type_codes: ['SBA'],
    });
    expect(contractMismatch.structuredContent).toMatchObject({
      error: { data: { reason: 'contract_filters_type_mismatch' } },
    });

    const listingMismatch = await run({
      award_type_codes: ['a'],
      assistance_listings: ['93.866'],
    });
    expect(listingMismatch.structuredContent).toMatchObject({
      error: { data: { reason: 'assistance_listings_type_mismatch' } },
    });
    expect(http.calls).toHaveLength(0);
  });

  it('forwards unknown nonblank codes uppercased to upstream', async () => {
    answer();
    const unknown = await run({ award_type_codes: [' xyz '] });
    expect(unknown.isError).toBeFalsy();
    expect((await sentBody()).filters.award_type_codes).toEqual(['XYZ']);
    expect(callsTo(COUNT_ENDPOINT)).toHaveLength(0);
  });
});

describe('usaspending_search_awards — award_type_codes input contract characterization', () => {
  it('preserves existing framework coercions and rejections on flat and nested award_type_codes', async () => {
    const validCases: Array<{
      label: string;
      input: Record<string, unknown>;
      expectedCodes: string[];
    }> = [
      {
        label: 'stringified array tight',
        input: { award_type_codes: '["02","03"]' },
        expectedCodes: ['02', '03'],
      },
      {
        label: 'stringified array padded',
        input: { award_type_codes: ' [ "02", "03" ] ' },
        expectedCodes: ['02', '03'],
      },
      {
        label: 'lone string code',
        input: { award_type_codes: '02' },
        expectedCodes: ['02'],
      },
      {
        label: 'empty string defaults flat to contracts',
        input: { award_type_codes: '' },
        expectedCodes: ['A', 'B', 'C', 'D'],
      },
      {
        label: 'null defaults flat to contracts',
        input: { award_type_codes: null },
        expectedCodes: ['A', 'B', 'C', 'D'],
      },
      {
        label: 'integer item coerced to string',
        input: { award_type_codes: [123] },
        expectedCodes: ['123'],
      },
      {
        label: 'nested empty string falls back to flat',
        input: { award_type_codes: ['07'], filters: { award_type_codes: '' } },
        expectedCodes: ['07'],
      },
      {
        label: 'nested null falls back to flat',
        input: { award_type_codes: ['07'], filters: { award_type_codes: null } },
        expectedCodes: ['07'],
      },
      {
        label: 'nested stringified array',
        input: { filters: { award_type_codes: '["02","03"]' } },
        expectedCodes: ['02', '03'],
      },
      {
        label: 'nested lone string',
        input: { filters: { award_type_codes: '02' } },
        expectedCodes: ['02'],
      },
      {
        label: 'nested integer item coerced to string',
        input: { filters: { award_type_codes: [123] } },
        expectedCodes: ['123'],
      },
    ];

    for (const c of validCases) {
      http.reset();
      answer();
      const result = await run(c.input);
      expect(result.isError, c.label).toBeFalsy();
      expect((await sentBody()).filters.award_type_codes, c.label).toEqual(c.expectedCodes);
    }

    const rejectedCases: Array<{ label: string; input: Record<string, unknown> }> = [
      { label: 'malformed array string', input: { award_type_codes: '[02,03]' } },
      { label: 'JSON object string', input: { award_type_codes: '{"a":1}' } },
      { label: 'wrong type number', input: { award_type_codes: 123 } },
      { label: 'wrong type object', input: { award_type_codes: {} } },
      { label: 'nested wrong type number', input: { filters: { award_type_codes: 123 } } },
      { label: 'nested wrong type object', input: { filters: { award_type_codes: {} } } },
    ];

    for (const c of rejectedCases) {
      http.reset();
      const result = await run(c.input);
      expect(result.isError, c.label).toBe(true);
      expect(result.structuredContent, c.label).toMatchObject({
        error: { code: -32602, data: { reason: 'invalid_arguments' } },
      });
      expect(http.calls, c.label).toHaveLength(0);
    }
  });

  it('forwards lists containing an unrecognized code upstream with Award Amount and zero counts', async () => {
    for (const codes of [
      ['A', 'UNKNOWN'],
      ['A', '02', 'UNKNOWN'],
    ]) {
      http.reset();
      answer();
      const result = await run({ award_type_codes: codes, keyword: 'bridge' });
      expect(result.isError).toBeFalsy();
      const body = await sentBody();
      expect(body.filters.award_type_codes).toEqual(codes);
      expect(body.sort).toBe('Award Amount');
      expect(callsTo(COUNT_ENDPOINT)).toHaveLength(0);
    }
  });

  it('advertises flat award_type_codes as an array of strings with minItems 1 and contract default', () => {
    expect(advertisedProperty(searchAwardsTool.input, 'award_type_codes')).toMatchObject({
      type: 'array',
      items: { type: 'string' },
      minItems: 1,
      default: ['A', 'B', 'C', 'D'],
    });
    const filters = advertisedProperty(searchAwardsTool.input, 'filters') as {
      properties: Record<string, Record<string, unknown>>;
    };
    expect(filters.properties.award_type_codes).toMatchObject({
      type: 'array',
      items: { type: 'string' },
    });
  });
});

describe('usaspending_search_awards — award_type alias, group names, and comma lists (#156)', () => {
  const GRANTS = ['02', '03', '04', '05', 'F001', 'F002'];
  const LOANS = ['07', '08', 'F003', 'F004'];

  it.each([
    ['award_type: "grants"', { award_type: 'grants' }, GRANTS],
    ['awardType: "grants" (camelCase alias)', { awardType: 'grants' }, GRANTS],
    ['award_type: "02,03"', { award_type: '02,03' }, ['02', '03']],
    ['award_type: "grants, 02" (deduplicated)', { award_type: 'grants, 02' }, GRANTS],
    [
      'award_type_codes: "02,03,04,05"',
      { award_type_codes: '02,03,04,05' },
      ['02', '03', '04', '05'],
    ],
    ['award_type_codes: "grants"', { award_type_codes: 'grants' }, GRANTS],
    ['award_type_codes: ["grants", "02"]', { award_type_codes: ['grants', '02'] }, GRANTS],
    [
      'comma list with whitespace and trailing commas',
      { award_type_codes: ' 02 , , 03 , ' },
      ['02', '03'],
    ],
    ['nested comma list', { filters: { award_type_codes: '02, 03' } }, ['02', '03']],
    [
      'nested group name over flat award_type',
      { award_type: 'grants', filters: { award_type_codes: 'loans' } },
      LOANS,
    ],
    [
      'nested empty array falls back to flat award_type',
      { award_type: 'grants', filters: { award_type_codes: [] } },
      GRANTS,
    ],
    [
      'nested whitespace string falls back to flat award_type',
      { award_type: 'grants', filters: { award_type_codes: '   ' } },
      GRANTS,
    ],
    [
      'flat whitespace string defaults to contracts',
      { award_type_codes: '   ' },
      ['A', 'B', 'C', 'D'],
    ],
    [
      'flat comma-only blanks default to contracts',
      { award_type_codes: ' , ' },
      ['A', 'B', 'C', 'D'],
    ],
  ])(
    'accepts %s and echoes applied_award_type_codes on both surfaces',
    async (_label, input, expected) => {
      answer();
      const result = await run(input);

      expect(result.isError).toBeFalsy();
      expect((await sentBody()).filters.award_type_codes).toEqual(expected);
      const joined = expected.join(', ');
      expect(result.structuredContent).toMatchObject({ applied_award_type_codes: joined });
      expect(textOf(result)).toContain(`**applied_award_type_codes:** \`${joined}\``);
    },
  );

  it('rejects alias conflict when both award_type and award_type_codes are supplied', async () => {
    const result = await run({ award_type: 'grants', award_type_codes: ['A'] });

    expect(result.isError).toBe(true);
    expect(http.calls).toHaveLength(0);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: -32602,
        data: {
          reason: 'invalid_arguments',
          recovery: { hint: expect.stringContaining('award_type is an alias of award_type_codes') },
        },
      },
    });
  });

  it('applies group-name expansion before sort defaults and type-mismatch checks', async () => {
    answer();
    const loan = await run({ award_type: 'loans' });
    expect(loan.isError).toBeFalsy();
    expect((await sentBody()).sort).toBe('Loan Value');

    http.reset();
    const idvSort = await run({ award_type: 'idv', sort: 'End Date' });
    expect(idvSort.structuredContent).toMatchObject({
      error: { data: { reason: 'unsupported_sort' } },
    });

    const listing = await run({ award_type: 'contracts', assistance_listings: ['93.866'] });
    expect(listing.structuredContent).toMatchObject({
      error: { data: { reason: 'assistance_listings_type_mismatch' } },
    });

    const psc = await run({ award_type: 'grants', psc_codes: ['Y1NE'] });
    expect(psc.structuredContent).toMatchObject({
      error: { data: { reason: 'psc_codes_type_mismatch' } },
    });

    const contract = await run({ award_type: 'direct payment', set_aside_type_codes: ['SBA'] });
    expect(contract.structuredContent).toMatchObject({
      error: { data: { reason: 'contract_filters_type_mismatch' } },
    });
    expect(http.calls).toHaveLength(0);
  });
});

describe('usaspending_search_awards — mixed_award_type_groups pre-I/O refusal (#157)', () => {
  it('distinguishes requested and omitted codes for each partial group', async () => {
    const result = await run({ award_type_codes: ['a', '02', '03', '04', '05'] });
    expect(http.calls).toHaveLength(0);
    expect(result.structuredContent).toMatchObject({
      error: {
        data: {
          recovery: { hint: expect.stringContaining('The full grants group adds F001, F002') },
        },
      },
    });
    expect(textOf(result)).toContain('contracts (A); grants (02, 03, 04, 05)');
    expect(textOf(result)).toContain('The full contracts group adds B, C, D');
    expect(textOf(result)).toContain('The full grants group adds F001, F002');
  });

  it('counts zero as a separate filter in mixed-group recovery', async () => {
    const result = await run({ award_type_codes: ['A', '02'], filters: { award_amount_max: 0 } });
    expect(textOf(result)).toContain('matches_by_group');
    expect(http.calls).toHaveLength(0);
  });

  const MATCHES_SENTENCE =
    'A search of one group also reports matches_by_group, the match count in every group, when that count loads in time.';
  const OVER_TIME_SENTENCE =
    'usaspending_spending_over_time accepts mixed groups and gives obligation totals across them, not award rows.';

  it.each([
    [
      'flat code list',
      {
        recipient_name: 'Johns Hopkins University',
        award_type_codes: ['A', 'B', 'C', 'D', '02', '03', '04', '05'],
      },
      'contracts (A, B, C, D); grants (02, 03, 04, 05)',
      ' The full grants group adds F001, F002.',
    ],
    [
      'comma-separated group names',
      { recipient_name: 'Johns Hopkins University', award_type_codes: 'grants, contracts' },
      'contracts (A, B, C, D); grants (02, 03, 04, 05, F001, F002)',
      '',
    ],
    [
      'award_type alias with loans and idvs ordered by AWARD_TYPE_GROUP_NAMES',
      { agency_name: 'NASA', award_type: 'loans, idvs' },
      'idvs (IDV_A, IDV_B, IDV_B_A, IDV_B_B, IDV_B_C, IDV_C, IDV_D, IDV_E); loans (07, 08, F003, F004)',
      '',
    ],
    [
      'nested filters.award_type_codes out of canonical group order',
      { location_filter: { state: 'WA' }, filters: { award_type_codes: ['07', 'A', '08', 'B'] } },
      'contracts (A, B); loans (07, 08)',
      ' The full contracts group adds C, D. The full loans group adds F003, F004.',
    ],
    [
      'time_period with other + direct_payments',
      { time_period: { start_date: '2024-01-01', end_date: '' }, award_type_codes: ['-1', '06'] },
      'direct_payments (06); other (-1)',
      ' The full direct_payments group adds 10, F006, F007. The full other group adds 09, 11, F005, F008, F009, F010.',
    ],
    [
      'funding_agency_name + nested recipient_location',
      {
        funding_agency_name: 'DoD',
        filters: { recipient_location: { city: 'Seattle' }, time_period_start: '2024-01-01' },
        award_type_codes: 'loans, other',
      },
      'loans (07, 08, F003, F004); other (09, 11, -1, F005, F008, F009, F010)',
      '',
    ],
    [
      'keyword + def_codes + naics_codes + federal_accounts + recipient_types',
      {
        keyword: 'bridge',
        def_codes: ['L'],
        naics_codes: ['541512'],
        federal_accounts: ['014-1125'],
        recipient_types: ['nonprofit'],
        award_type_codes: ['A', '02'],
      },
      'contracts (A); grants (02)',
      ' The full contracts group adds B, C, D. The full grants group adds 03, 04, 05, F001, F002.',
    ],
  ])(
    'refuses %s pre-I/O with AWARD_TYPE_GROUP_NAMES split and both conditional sentences',
    async (_label, input, expectedSplit, remaining) => {
      const result = await run(input);

      expect(result.isError).toBe(true);
      expect(http.calls).toHaveLength(0);
      const expectedHint = `Prime award search takes one group per call. Search each separately: ${expectedSplit}.${remaining} ${MATCHES_SENTENCE} ${OVER_TIME_SENTENCE}`;
      expect(result.structuredContent).toMatchObject({
        error: {
          code: -32007,
          data: {
            reason: 'mixed_award_type_groups',
            retryable: false,
            recovery: { hint: expectedHint },
          },
        },
      });
      const text = textOf(result);
      expect(text).toContain(expectedSplit);
      expect(text).toContain(MATCHES_SENTENCE);
      expect(text).toContain(OVER_TIME_SENTENCE);
      expect(text).toContain('(reason mixed_award_type_groups · not retryable)');
    },
  );

  it('omits matches_by_group sentence when award_type_codes is the only effective filter (including blank agency/location)', async () => {
    for (const extra of [
      {},
      {
        agency_name: '   ',
        funding_agency_name: '',
        location_filter: { state: '' },
        filters: { recipient_location: { city: '  ' }, award_ids: ['   '] },
        time_period: { start_date: '', end_date: '' },
      },
    ]) {
      http.reset();
      const result = await run({ award_type_codes: ['A', '02'], ...extra });

      expect(result.isError).toBe(true);
      expect(http.calls).toHaveLength(0);
      const expectedHint = `Prime award search takes one group per call. Search each separately: contracts (A); grants (02). The full contracts group adds B, C, D. The full grants group adds 03, 04, 05, F001, F002. ${OVER_TIME_SENTENCE}`;
      expect(result.structuredContent).toMatchObject({
        error: {
          code: -32007,
          data: {
            reason: 'mixed_award_type_groups',
            retryable: false,
            recovery: { hint: expectedHint },
          },
        },
      });
      const text = textOf(result);
      expect(text).not.toContain('matches_by_group');
      expect(text).toContain(OVER_TIME_SENTENCE);
    }
  });

  it('keeps matches_by_group sentence and omits spending_over_time sentence when award_ids is active', async () => {
    for (const extra of [
      { award_ids: ['FA8621-18-F-6251'] },
      { recipient_name: 'Acme', filters: { award_ids: ['FA8621-18-F-6251'] } },
    ]) {
      http.reset();
      const result = await run({ award_type_codes: ['A', '02'], ...extra });

      expect(result.isError).toBe(true);
      expect(http.calls).toHaveLength(0);
      const expectedHint = `Prime award search takes one group per call. Search each separately: contracts (A); grants (02). The full contracts group adds B, C, D. The full grants group adds 03, 04, 05, F001, F002. ${MATCHES_SENTENCE}`;
      expect(result.structuredContent).toMatchObject({
        error: {
          code: -32007,
          data: {
            reason: 'mixed_award_type_groups',
            retryable: false,
            recovery: { hint: expectedHint },
          },
        },
      });
      const text = textOf(result);
      expect(text).toContain(MATCHES_SENTENCE);
      expect(text).not.toContain('usaspending_spending_over_time');
    }
  });

  it('enforces precedence: mismatch checks before mixed_award_type_groups, which runs before sort, location, and agency lookup', async () => {
    const listing = await run({ award_type_codes: ['A', '02'], assistance_listings: ['93.866'] });
    expect(listing.structuredContent).toMatchObject({
      error: { data: { reason: 'assistance_listings_type_mismatch' } },
    });

    const psc = await run({ award_type_codes: ['A', '02'], psc_codes: ['Y1NE'] });
    expect(psc.structuredContent).toMatchObject({
      error: { data: { reason: 'psc_codes_type_mismatch' } },
    });

    const contract = await run({ award_type_codes: ['A', '02'], set_aside_type_codes: ['SBA'] });
    expect(contract.structuredContent).toMatchObject({
      error: { data: { reason: 'contract_filters_type_mismatch' } },
    });

    const sort = await run({ award_type_codes: ['A', '07'], sort: 'Loan Value' });
    expect(sort.structuredContent).toMatchObject({
      error: { data: { reason: 'mixed_award_type_groups' } },
    });

    const loc = await run({ award_type_codes: ['A', '02'], location_filter: { state: 'XX' } });
    expect(loc.structuredContent).toMatchObject({
      error: { data: { reason: 'mixed_award_type_groups' } },
    });

    const agency = await run({ award_type_codes: ['A', '02'], agency_name: 'NASA' });
    expect(agency.structuredContent).toMatchObject({
      error: { data: { reason: 'mixed_award_type_groups' } },
    });

    expect(http.calls).toHaveLength(0);
  });
});
