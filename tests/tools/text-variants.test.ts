/**
 * @fileoverview Text search and retirement metadata across the real HTTP boundary.
 * @module tests/tools/text-variants.test
 */
import type { z } from '@cyanheads/mcp-ts-core';
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import {
  createFetchMock,
  createMockContext,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { autocompleteFiltersTool } from '@/mcp-server/tools/definitions/autocomplete-filters.tool.js';
import { disasterSpendingTool } from '@/mcp-server/tools/definitions/disaster-spending.tool.js';
import { normalizeEffectiveFilters } from '@/mcp-server/tools/definitions/filters.js';
import { searchAwardsTool } from '@/mcp-server/tools/definitions/search-awards.tool.js';
import { searchFederalAccountsTool } from '@/mcp-server/tools/definitions/search-federal-accounts.tool.js';
import { searchRecipientsTool } from '@/mcp-server/tools/definitions/search-recipients.tool.js';
import { searchTransactionsTool } from '@/mcp-server/tools/definitions/search-transactions.tool.js';
import { spendingByCategoryTool } from '@/mcp-server/tools/definitions/spending-by-category.tool.js';
import { spendingByGeographyTool } from '@/mcp-server/tools/definitions/spending-by-geography.tool.js';
import { spendingOverTimeTool } from '@/mcp-server/tools/definitions/spending-over-time.tool.js';
import { initUSASpendingService } from '@/services/usaspending/usaspending-service.js';
import { renderedContentText } from '../helpers/tool-result.js';

const http = createFetchMock();
const baseUrl = 'https://api.usaspending.gov/api/v2/';
beforeEach(() => {
  http.reset();
  http.install();
  initUSASpendingService({} as AppConfig, {} as StorageService, {
    baseUrl,
    timeoutMs: 1000,
    retryBudgetMs: 1000,
  });
});
afterEach(() => {
  http.restore();
  vi.useRealTimers();
});

function answer(path: string, ...responses: Response[]) {
  http.route({
    match: `${baseUrl}${path}`,
    respond: () => {
      const next = responses.shift();
      if (!next) throw new Error('Unexpected extra request');
      return next;
    },
  });
}

const sent = () => Promise.all(http.calls.map((c) => c.request.clone().json()));

const wired = [
  { naics: '517110', naics_description: 'Wired Telecommunications Carriers', year_retired: 2017 },
  { naics: '517111', naics_description: 'Wired Telecommunications Carriers', year_retired: null },
  { naics: '517311', naics_description: 'Wired Telecommunications Carriers', year_retired: 2022 },
];
const rows = (...results: unknown[]) => Response.json({ results });
const lookup = (
  type: z.infer<typeof autocompleteFiltersTool.input.shape.type>,
  search_text: string,
  limit?: number,
) =>
  runToolContract(autocompleteFiltersTool, {
    type,
    search_text,
    ...(limit !== undefined ? { limit } : {}),
  });

it('keeps a plain query literal, counts only visible codes and ignores retirement in the probe row', async () => {
  answer('autocomplete/naics/', rows(wired[1], wired[2]));
  const result = await lookup('naics', '517', 1);
  expect(await sent()).toEqual([{ search_text: '517', limit: 2 }]);
  expect(result.structuredContent).toMatchObject({
    total: 1,
    results: [{ code: '517111' }],
    truncated: true,
  });
  expect(renderedContentText(result)).not.toContain('retired');
  expect(renderedContentText(result)).not.toContain('2022');
});

it('reports both NAICS retirement years, preserving null as unknown', async () => {
  answer('autocomplete/naics/', rows(...wired));
  const result = await lookup('naics', 'wired telecommunications');
  expect(result.structuredContent).toMatchObject({
    total: 3,
    results: [
      { code: '517110', year_retired: 2017 },
      { code: '517111' },
      { code: '517311', year_retired: 2022 },
    ],
    notice: expect.stringContaining('naics_codes'),
  });
  expect(result.structuredContent).not.toHaveProperty('results.1.year_retired');
  for (const s of ['2017', '2022', 'retired', 'naics_codes'])
    expect(renderedContentText(result)).toContain(s);
});

it('merges distinct codes in original order before capping and composes notices', async () => {
  answer('autocomplete/naics/', rows(wired[1]), rows(wired[1], wired[0], wired[2]));
  const result = await lookup('naics', 'women’s', 2);
  expect(await sent()).toEqual([
    { search_text: 'women’s', limit: 3 },
    { search_text: "women's", limit: 3 },
  ]);
  expect(result.structuredContent).toMatchObject({
    results: [{ code: '517111' }, { code: '517110', year_retired: 2017 }],
    truncated: true,
    total: 2,
  });
  const text = renderedContentText(result);
  for (const s of ['women’s', "women's", 'naics_codes', 'Raise limit']) expect(text).toContain(s);
});

it('keeps both Rio Grande counties in order', async () => {
  answer(
    'autocomplete/location/',
    Response.json({ results: { counties: [{ county_name: 'RIO GRANDE', county_fips: '08105' }] } }),
    Response.json({ results: { counties: [{ county_name: 'RÍO GRANDE', county_fips: '72119' }] } }),
  );
  const result = await lookup('location', 'Rio Grande');
  expect(result.structuredContent).toMatchObject({
    results: [
      { code: '08105', state: 'CO' },
      { code: '72119', state: 'PR' },
    ],
    total: 2,
  });
  for (const s of ['08105', '72119', 'Río Grande'])
    expect(renderedContentText(result)).toContain(s);
});

it('tries recipient spelling only after an empty lookup', async () => {
  answer('autocomplete/recipient/', rows(), rows({ recipient_name: "Children's" }));
  const result = await lookup('recipient', 'Children’s');
  expect(result.structuredContent).toMatchObject({
    search_text: 'Children’s',
    total: 1,
    notice: expect.stringContaining("Children's"),
  });
  expect(renderedContentText(result)).toContain("Children's");
});

it('keeps original CFDA matches when the optional spelling times out', async () => {
  vi.useFakeTimers();
  answer(
    'autocomplete/cfda/',
    rows({ program_number: '16.015' }),
    new Response('', { status: 503 }),
  );
  const pending = lookup('cfda', "Alzheimer's");
  await vi.runAllTimersAsync();
  const result = await pending;
  expect(result.structuredContent).toMatchObject({
    results: [{ code: '16.015' }],
    notice: expect.stringContaining('Partial'),
  });
  expect(renderedContentText(result)).toContain('Alzheimer’s');
});

it.each([400, 403, 404, 422, 429])(
  'keeps original matches when USAspending refuses a generated spelling with HTTP %i',
  async (status) => {
    vi.useFakeTimers();
    const denied = () =>
      status === 403
        ? new Response('<html>Access denied</html>', { status })
        : Response.json({ detail: 'invalid query' }, { status });
    answer('autocomplete/cfda/', rows({ program_number: '16.015' }), denied(), denied(), denied());
    const pending = lookup('cfda', "Alzheimer's");
    await vi.runAllTimersAsync();
    const result = await pending;
    expect(result.structuredContent).toMatchObject({
      results: [{ code: '16.015' }],
      notice: expect.stringContaining('Partial'),
    });
    for (const part of ['16.015', 'Partial', 'Alzheimer’s'])
      expect(renderedContentText(result)).toContain(part);
  },
);

it('reports a rejected alternate when no original matches are available', async () => {
  answer('autocomplete/cfda/', rows(), Response.json({ detail: 'invalid query' }, { status: 422 }));
  const result = await lookup('cfda', "Veterans'");
  expect(result.structuredContent).toMatchObject({
    error: { data: { reason: 'api_rejected', status: 422 } },
  });
  expect(renderedContentText(result)).toContain('api_rejected');
});

it('propagates an upstream rejection instead of retrying it as a miss', async () => {
  answer('autocomplete/psc/', new Response('{"detail":"invalid query"}', { status: 400 }));
  const result = await lookup('psc', 'men’s');
  expect(result.isError).toBe(true);
  expect(http.calls).toHaveLength(1);
  expect(renderedContentText(result)).toContain('api_rejected');
});

it.each([
  ['recipient/', searchRecipientsTool],
  ['federal_accounts/', searchFederalAccountsTool],
] as const)('keeps paging and scope across spelling retries on %s', async (path, tool) => {
  const keyword = 'L’Université  – Paris';
  const page = (count: number, results: unknown[]) =>
    Response.json({ count, results, page_metadata: { total: count, page: 2 } });
  answer(path, page(0, []), page(0, []), page(2, [{ name: 'Paris', account_name: 'Paris' }]));
  const result = await runToolContract(tool, { keyword, page: 2, limit: 1 });
  expect(await sent()).toMatchObject(
    [keyword, "L'Universite - Paris", 'L’Universite - Paris'].map((value) => ({
      keyword: value,
      page: 2,
      limit: 1,
    })),
  );
  expect(result.structuredContent).toMatchObject({
    page_metadata: { page: 2 },
    totalCount: 2,
    notice: expect.stringContaining('L’Universite - Paris'),
  });
  expect(renderedContentText(result)).toContain('L’Universite - Paris');
});

it.each([1, undefined])('preserves an empty page when recipient total is %s', async (total) => {
  answer('recipient/', Response.json({ results: [], page_metadata: { page: 3, total } }));
  const result = await runToolContract(searchRecipientsTool, {
    keyword: 'Hewlett–Packard',
    page: 3,
    limit: 1,
  });
  expect(result.isError).toBeFalsy();
  expect(http.calls).toHaveLength(1);
});

it('keeps the original query echo and DEF filters on disaster recipient fallback', async () => {
  answer(
    'disaster/recipient/spending/',
    Response.json({ results: [], page_metadata: { total: 0 } }),
    Response.json({ results: [{ name: "Children's" }], page_metadata: { total: 1 } }),
  );
  answer('references/def_codes/', Response.json({ codes: [{ code: 'L', disaster: 'covid_19' }] }));
  const result = await runToolContract(disasterSpendingTool, {
    dimension: 'recipient',
    filters: { query: ' Children’s ', def_codes: ['L'] },
  });
  expect(result.structuredContent).toMatchObject({
    applied_query: 'Children’s',
    notice: expect.stringContaining("Children's"),
    totalCount: 1,
  });
  expect(await http.calls[1]?.request.clone().json()).toMatchObject({
    filter: { query: "Children's", def_codes: ['L'] },
  });
  expect(renderedContentText(result)).toContain("Children's");
});

it.each([
  [searchAwardsTool, {}],
  [searchAwardsTool, { subawards: true }],
  [searchTransactionsTool, {}],
  [spendingByCategoryTool, { category: 'naics' }],
  [spendingByCategoryTool, { category: 'defc', spending_level: 'award_financial' }],
  [spendingByGeographyTool, { scope: 'place_of_performance', geo_layer: 'state', subawards: true }],
  [spendingOverTimeTool, { group: 'fiscal_year' }],
] as const)('expands effective text once on $0.name (#$#)', async (tool, args) => {
  const isSearch = tool === searchAwardsTool;
  const sub = 'subawards' in args;
  http.route({
    match: () => true,
    respond: (request) =>
      Response.json({
        results: request.url.includes('_count/')
          ? {
              contracts: 0,
              grants: 0,
              idvs: 0,
              other: 0,
              direct_payments: 0,
              loans: 0,
              subcontracts: 0,
              subgrants: 0,
            }
          : [],
        page_metadata: { page: 1, hasNext: false },
      }),
  });
  const result = await runToolContract(tool, {
    ...args,
    ...(isSearch ? { recipient: 'OTHER', keywords: ['xx'] } : {}),
    filters: {
      recipient_name: 'Children’s',
      keywords: [' ', 'Université', 'ab ', "women's", 'women’s', 'N00024–17–C–2117'],
    },
  });
  expect(result.isError).toBeFalsy();
  expect(http.calls).toHaveLength(
    isSearch ? (sub ? 2 : 3) : tool === searchTransactionsTool ? 2 : 1,
  );
  const expanded = [
    'Université',
    'Universite',
    'ab ',
    "women's",
    'women’s',
    'N00024–17–C–2117',
    'N00024-17-C-2117',
    'N0002417C2117',
  ];
  for (const body of await sent())
    expect(body).toMatchObject({
      filters: { recipient_search_text: ['Children’s', "Children's"], keywords: expanded },
    });
  expect(result.structuredContent).toMatchObject({
    applied_recipient_name: 'Children’s',
    [isSearch ? 'applied_keyword' : 'applied_keywords']: expanded.join(', '),
    notice: expect.stringContaining("Children's"),
  });
  const text = renderedContentText(result);
  for (const part of ["Children's", 'Children’s', 'Université', 'Universite', 'N0002417C2117'])
    expect(text).toContain(part);
});

it.each([
  ['Doña Ana', '35013'],
  ['Añasco', '72011'],
  ['Bayamón', '72021'],
  ['Canóvanas', '72029'],
  ['Cataño', '72033'],
  ['Comerío', '72045'],
  ['Guánica', '72055'],
  ['Juana Díaz', '72075'],
  ['Las Marías', '72083'],
  ['Loíza', '72087'],
  ['Manatí', '72091'],
  ['Mayagüez', '72097'],
  ['Peñuelas', '72111'],
  ['Rincón', '72117'],
  ['Río Grande', '72119'],
  ['San Germán', '72125'],
  ['San Sebastián', '72131'],
] as const)('resolves the unaccented spelling of %s', async (name, fips) => {
  const plain = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  answer(
    'autocomplete/location/',
    Response.json({ results: {} }),
    Response.json({ results: { counties: [{ county_name: name, county_fips: fips }] } }),
  );
  const result = await lookup('location', plain);
  expect(await sent()).toEqual([
    { search_text: plain, limit: 11 },
    { search_text: name, limit: 11 },
  ]);
  expect(result.structuredContent).toMatchObject({ results: [{ code: fips }] });
  expect(renderedContentText(result)).toContain(fips);
});

it('skips short generated terms, preserves text edges and normalizes decomposed accents', () => {
  expect(
    normalizeEffectiveFilters({
      keywords: ['a\u0301b', '  ab  ', '“l’été”', 'Café—Bar', 'Cafe\u0301', 'ab '],
    }),
  ).toMatchObject({
    keywords: [
      'a\u0301b',
      '  ab  ',
      '“l’été”',
      '"l\'ete"',
      '"l’ete"',
      'Café—Bar',
      'Cafe-Bar',
      'Cafe\u0301',
      'Cafe',
      'ab ',
    ],
  });
});

it('keeps an original match without another spelling search', async () => {
  answer(
    'recipient/',
    Response.json({ results: [{ name: 'ORIGINAL' }], page_metadata: { total: 1 } }),
  );
  const result = await runToolContract(searchRecipientsTool, { keyword: "O'Brien" });
  expect(result.structuredContent).toMatchObject({ results: [{ name: 'ORIGINAL' }] });
  expect(http.calls).toHaveLength(1);
  expect(result.structuredContent).not.toHaveProperty('notice');
});

it('cuts alternate requests at the original deadline and reports incomplete lookups as errors', async () => {
  vi.useFakeTimers();
  let attempt = 0;
  http.route({
    match: `${baseUrl}recipient/`,
    respond: async (request) => {
      if (++attempt === 1) {
        await new Promise((resolve) => setTimeout(resolve, 900));
        return Response.json({ results: [], page_metadata: { total: 0 } });
      }
      return new Promise<Response>((_, reject) =>
        request.signal.addEventListener('abort', () => reject(request.signal.reason)),
      );
    },
  });
  let done = false;
  const pending = runToolContract(searchRecipientsTool, { keyword: 'Hewlett–Packard' }).then(
    (r) => {
      done = true;
      return r;
    },
  );
  await vi.advanceTimersByTimeAsync(1001);
  expect(done).toBe(true);
  expect(attempt).toBe(2);
  const result = await pending;
  expect(result.structuredContent).toMatchObject({ error: { data: { reason: 'api_timeout' } } });
  expect(renderedContentText(result)).toContain('api_timeout');
});

it('does not degrade caller cancellation to a partial code lookup', async () => {
  const caller = new AbortController();
  let attempt = 0;
  http.route({
    match: `${baseUrl}autocomplete/psc/`,
    respond: () => {
      if (++attempt === 1) return rows({ product_or_service_code: '8410' });
      caller.abort();
      return rows();
    },
  });
  const ctx = createMockContext({ signal: caller.signal, errors: autocompleteFiltersTool.errors });
  await expect(
    autocompleteFiltersTool.handler(
      autocompleteFiltersTool.input.parse({ type: 'psc', search_text: "men's" }),
      ctx,
    ),
  ).rejects.toBeDefined();
  expect(attempt).toBe(2);
});
