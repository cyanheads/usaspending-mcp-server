/**
 * @fileoverview Tests for the USAspending service HTTP primitives — the layer the
 * tool suites mock away. Exercises the real service against a stubbed
 * `globalThis.fetch` returning the upstream's actual miss/error shapes.
 * @module tests/services/usaspending-service.test
 */

import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode, type McpError } from '@cyanheads/mcp-ts-core/errors';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerConfig } from '@/config/server-config.js';
import { autocompleteFiltersTool } from '@/mcp-server/tools/definitions/autocomplete-filters.tool.js';
import { disasterSpendingTool } from '@/mcp-server/tools/definitions/disaster-spending.tool.js';
import { getRecipientTool } from '@/mcp-server/tools/definitions/get-recipient.tool.js';
import { searchAwardsTool } from '@/mcp-server/tools/definitions/search-awards.tool.js';
import { spendingByCategoryTool } from '@/mcp-server/tools/definitions/spending-by-category.tool.js';
import { spendingByGeographyTool } from '@/mcp-server/tools/definitions/spending-by-geography.tool.js';
import { spendingOverTimeTool } from '@/mcp-server/tools/definitions/spending-over-time.tool.js';
import type { DisasterBreakdownRequest } from '@/services/usaspending/types.js';
import {
  initUSASpendingService,
  USASpendingService,
} from '@/services/usaspending/usaspending-service.js';

/**
 * Every test starts with a fetch that rejects, so a test that forgets to stub
 * the upstream fails loudly instead of reaching the live API. Per-test stubs
 * below replace it; `vi.unstubAllGlobals()` restores the real fetch afterwards.
 */
beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      throw new Error(`Unmocked fetch in usaspending-service.test: ${url}`);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The service ignores appConfig and storage — only serverConfig is read. */
const serverConfig: ServerConfig = {
  baseUrl: 'https://api.usaspending.gov/api/v2/',
  timeoutMs: 30_000,
};

const newService = () =>
  new USASpendingService({} as AppConfig, {} as StorageService, serverConfig);

const newServiceWith = (overrides: Partial<ServerConfig>) =>
  new USASpendingService({} as AppConfig, {} as StorageService, { ...serverConfig, ...overrides });

describe('DEF autocomplete against the real service', () => {
  it.each(['infrastructure', '117-58'])('finds codes by %s', async (search_text) => {
    initUSASpendingService({} as AppConfig, {} as StorageService, serverConfig);
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({
        codes: [
          {
            code: '1',
            title: 'Infrastructure Investment and Jobs Act',
            public_law: 'P.L. 117-58',
            disaster: 'infrastructure',
          },
          {
            code: 'Z',
            title: 'Infrastructure Investment and Jobs Act',
            public_law: 'Emergency P.L. 117-58',
            disaster: 'infrastructure',
          },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const result = await runToolContract(autocompleteFiltersTool, {
      type: 'def_code',
      search_text,
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      results: [
        {
          code: '1',
          name: 'Infrastructure Investment and Jobs Act',
          public_law: 'P.L. 117-58',
          disaster_group: 'infrastructure',
        },
        {
          code: 'Z',
          name: 'Infrastructure Investment and Jobs Act',
          public_law: 'Emergency P.L. 117-58',
          disaster_group: 'infrastructure',
        },
      ],
      total: 2,
    });
    expect(result.content).toContainEqual(
      expect.objectContaining({
        text: expect.stringContaining(
          '**Public Law:** Emergency P.L. 117-58 | **Disaster Group:** infrastructure',
        ),
      }),
    );
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      `${serverConfig.baseUrl}references/def_codes/`,
    );
  });

  it.each(['Z', 'z'])('ranks the exact %s code ahead of text at the limit', async (search_text) => {
    initUSASpendingService({} as AppConfig, {} as StorageService, serverConfig);
    vi.stubGlobal('fetch', async () =>
      Response.json({
        codes: [
          { code: '1', title: 'Zone funding', disaster: 'infrastructure' },
          { code: 'Z', public_law: 'P.L. 117-58', disaster: null },
        ],
      }),
    );
    const result = await runToolContract(autocompleteFiltersTool, {
      type: 'def_code',
      search_text,
      limit: 1,
    });
    expect(result.structuredContent).toMatchObject({
      results: [{ code: 'Z', public_law: 'P.L. 117-58' }],
      truncated: true,
      shown: 1,
      cap: 1,
    });
    expect(result.structuredContent).not.toHaveProperty('results.0.name');
    expect(result.structuredContent).not.toHaveProperty('results.0.disaster_group');
    expect(result.content).toContainEqual(
      expect.objectContaining({
        text: expect.stringContaining('**Code:** Z | **Public Law:** P.L. 117-58'),
      }),
    );
    expect(result.content).toContainEqual(
      expect.objectContaining({ text: expect.stringContaining('More matches exist beyond limit') }),
    );
  });

  it.each([{ codes: [] }, { codes: [{ code: 'ZZ', disaster: null }] }])(
    'reports no_match for an empty match set in %j',
    async ({ codes }) => {
      initUSASpendingService({} as AppConfig, {} as StorageService, serverConfig);
      vi.stubGlobal('fetch', async () => Response.json({ codes }));
      const result = await runToolContract(autocompleteFiltersTool, {
        type: 'def_code',
        search_text: 'z',
      });
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.NotFound, data: { reason: 'no_match' } },
      });
      expect(result.content).toContainEqual(
        expect.objectContaining({
          text: expect.stringContaining('No def_code results matched "z"'),
        }),
      );
    },
  );

  it('surfaces an invalid DEF catalog as the declared upstream failure', async () => {
    initUSASpendingService({} as AppConfig, {} as StorageService, serverConfig);
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ codes: [{ code: 1 }] }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await runToolContract(autocompleteFiltersTool, {
      type: 'def_code',
      search_text: '1',
    });
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ServiceUnavailable,
        data: { reason: 'api_unavailable', retryable: false },
      },
    });
    expect(result.content).toContainEqual(
      expect.objectContaining({ text: expect.stringContaining('unexpected shape') }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects an empty DEF search before reading the reference', async () => {
    initUSASpendingService({} as AppConfig, {} as StorageService, serverConfig);
    const result = await runToolContract(autocompleteFiltersTool, {
      type: 'def_code',
      search_text: '',
    });
    expect(result.isError).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
});

/** Stubs the next fetch with a verbatim upstream response body and status. */
const stubFetch = (status: number, body: string) => {
  const fetchMock = vi.fn<typeof fetch>(async () => new Response(body, { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

/**
 * Stubs a 200 whose headers arrive immediately and whose body then stalls — the
 * shape of a peer that answers promptly and never finishes streaming. The body
 * errors when the request signal aborts, as a runtime's own fetch body does, so
 * the deadline the framework hands to the body has something to cancel.
 */
const stubStalledBodyFetch = () => {
  const fetchMock = vi.fn(
    async (_url: string, init: RequestInit) =>
      new Response(
        new ReadableStream({
          start(controller) {
            init.signal?.addEventListener('abort', () => {
              controller.error(init.signal?.reason);
            });
          },
        }),
        { status: 200 },
      ),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

/**
 * Stubs a fetch that never answers and only settles when its signal aborts —
 * the shape of an endpoint that cannot respond inside any budget.
 */
const stubHangingFetch = () => {
  const fetchMock = vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

describe('USASpendingService.autocompleteLocation (#108)', () => {
  /** Verbatim live body for "King County". */
  const KING_COUNTY = {
    count: 4,
    results: {
      cities: [
        { city_name: 'KING COUNTY', state_name: 'TEXAS', country_name: 'UNITED STATES' },
        { city_name: 'KING COUNTY', state_name: 'WASHINGTON', country_name: 'UNITED STATES' },
      ],
      counties: [
        {
          county_name: 'KING',
          county_fips: '48269',
          state_name: 'TEXAS',
          country_name: 'UNITED STATES',
        },
        {
          county_name: 'KING',
          county_fips: '53033',
          state_name: 'WASHINGTON',
          country_name: 'UNITED STATES',
        },
      ],
    },
    messages: [''],
  };

  it.each([
    [11, 11],
    [100, 100],
    [101, 100],
    [500, 100],
  ])('posts limit %i as %i, never above the 100 the route answers', async (limit, sent) => {
    const fetchMock = stubFetch(200, JSON.stringify(KING_COUNTY));

    const result = await newService().autocompleteLocation(
      'King County',
      limit,
      createMockContext(),
    );

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.usaspending.gov/api/v2/autocomplete/location/');
    expect(JSON.parse(init.body as string)).toEqual({ search_text: 'King County', limit: sent });
    expect(result).toEqual(KING_COUNTY);
  });

  it.each([
    [1, 2],
    [99, 100],
    [100, 100],
    [500, 100],
    [501, 100],
  ])('sends limit <= 100 from the tool at caller limit %i (%i)', async (limit, sent) => {
    initUSASpendingService({} as AppConfig, {} as StorageService, serverConfig);
    const fetchMock = stubFetch(200, JSON.stringify(KING_COUNTY));

    const response = await runToolContract(autocompleteFiltersTool, {
      type: 'location',
      search_text: 'King County',
      limit,
    });

    expect(response.isError).toBeFalsy();
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ search_text: 'King County', limit: sent });
    expect((response.structuredContent as { results: unknown[] }).results).toEqual(
      limit === 1
        ? [{ kind: 'county', code: '48269', name: 'KING', state: 'TX' }]
        : [
            { kind: 'county', code: '48269', name: 'KING', state: 'TX' },
            { kind: 'county', code: '53033', name: 'KING', state: 'WA' },
          ],
    );
  });
});

describe('USASpendingService entity lookups', () => {
  it('carries each agency-name consumer through the real service to its HTTP request', async () => {
    initUSASpendingService({} as AppConfig, {} as StorageService, serverConfig);
    const agency_name = 'U.S. Geological Survey';
    const cases = [
      ['search/spending_by_award/', () => runToolContract(searchAwardsTool, { agency_name })],
      [
        'search/spending_by_award/',
        () => runToolContract(searchAwardsTool, { filters: { agency_name } }),
      ],
      [
        'search/spending_by_category/awarding_agency/',
        () =>
          runToolContract(spendingByCategoryTool, {
            category: 'awarding_agency',
            filters: { agency_name },
          }),
      ],
      [
        'search/spending_by_geography/',
        () =>
          runToolContract(spendingByGeographyTool, {
            scope: 'place_of_performance',
            geo_layer: 'state',
            filters: { agency_name },
          }),
      ],
      [
        'search/spending_over_time/',
        () =>
          runToolContract(spendingOverTimeTool, { group: 'fiscal_year', filters: { agency_name } }),
      ],
    ] as const;
    for (const [endpoint, run] of cases) {
      const spendingUrl = `${serverConfig.baseUrl}${endpoint}`;
      const fetchMock = vi.fn<typeof fetch>(async (url) =>
        String(url) === `${serverConfig.baseUrl}autocomplete/awarding_agency_office/`
          ? Response.json({ results: { toptier_agency: [], subtier_agency: [] } })
          : Response.json({ results: [], page_metadata: { hasNext: false } }),
      );
      vi.stubGlobal('fetch', fetchMock);
      const response = await run();
      expect(response.isError).toBeFalsy();
      const spendingCall = fetchMock.mock.calls.find(([url]) => String(url) === spendingUrl);
      expect(spendingCall?.[0]).toBe(spendingUrl);
      expect(JSON.parse(String(spendingCall?.[1]?.body)).filters.agencies).toEqual([
        { type: 'awarding', tier: 'toptier', name: agency_name },
        { type: 'awarding', tier: 'subtier', name: agency_name },
      ]);
      expect(response.structuredContent).toMatchObject({ applied_agency_name: agency_name });
    }
  });
  it('requests the replacement agency autocomplete and retains its bucket response', async () => {
    const payload = {
      results: {
        toptier_agency: [],
        subtier_agency: [
          {
            name: 'U.S. Geological Survey',
            code: '1434',
            toptier_agency: { code: '014', name: 'Department of the Interior' },
          },
        ],
        office: [{ name: 'Office' }],
      },
    };
    const fetchMock = stubFetch(200, JSON.stringify(payload));
    const result = await newService().autocompleteAgency(
      'awarding',
      'Geological',
      11,
      createMockContext(),
    );
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.usaspending.gov/api/v2/autocomplete/awarding_agency_office/');
    expect(JSON.parse(init.body as string)).toEqual({ search_text: 'Geological', limit: 11 });
    expect(result).toEqual(payload);
  });
  it('requests the funding directory on its own route under both lookup branches', async () => {
    const route = 'https://api.usaspending.gov/api/v2/autocomplete/funding_agency_office/';
    const name = 'Northern Border Regional Commission';
    const payload = {
      results: {
        toptier_agency: [{ name, abbreviation: 'NBRC', code: '573' }],
        subtier_agency: [
          { name, abbreviation: 'NBRC', code: '9557', toptier_agency: { code: '573', name } },
        ],
        office: [],
      },
    };
    const plain = stubFetch(200, JSON.stringify(payload));
    const svc = newService();
    const lookup = (deadlineAt?: number) =>
      svc.autocompleteAgency('funding', 'Northern Border', 11, createMockContext(), deadlineAt);
    expect(await lookup()).toEqual(payload);
    const [url, init] = plain.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(route);
    expect(JSON.parse(init.body as string)).toEqual({ search_text: 'Northern Border', limit: 11 });

    const bounded = stubFetch(200, JSON.stringify(payload));
    const row = { name, abbreviation: 'NBRC' };
    expect(await lookup(Date.now() + 10_000)).toEqual({
      results: { toptier_agency: [row], subtier_agency: [row] },
    });
    expect(bounded.mock.calls.map(([sent]) => String(sent))).toEqual([route]);

    const unavailable = stubFetch(503, JSON.stringify({ detail: 'Service Unavailable' }));
    await expect(lookup(Date.now() + 10_000)).rejects.toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'api_unavailable', retryable: true },
    });
    expect(unavailable).toHaveBeenCalledTimes(1);

    stubFetch(200, JSON.stringify({ results: { subtier_agency: [null] } }));
    await expect(lookup(Date.now() + 10_000)).rejects.toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: {
        reason: 'api_unavailable',
        retryable: false,
        operation: 'POST autocomplete/funding_agency_office/',
      },
    });
  });
  let ctx: ReturnType<typeof createMockContext>;

  beforeEach(() => {
    ctx = createMockContext();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /**
   * Upstream bodies below are verbatim live responses. Each detail method must
   * resolve to undefined on its miss status so the tool handler's existence
   * check runs and its declared not-found contract fires (#27).
   */
  it('getRecipient resolves undefined on the upstream 400 miss', async () => {
    stubFetch(400, JSON.stringify({ detail: "Recipient ID not found: '00000000-…-R'." }));
    const result = await newService().getRecipient(
      '00000000-0000-0000-0000-000000000000-R',
      {},
      ctx,
    );
    expect(result).toBeUndefined();
  });

  it('getRecipient resolves undefined on a malformed-identifier 400', async () => {
    // A bad recipient-level suffix is a 400, not a 404 — still "no such recipient".
    stubFetch(400, JSON.stringify({ detail: "Invalid Recipient-Level: 'X'" }));
    const result = await newService().getRecipient(
      'b97d19b0-833c-8d8f-3a2c-157d04ea55ef-X',
      {},
      ctx,
    );
    expect(result).toBeUndefined();
  });

  it('getRecipient sends a fiscal year as the year parameter the endpoint reads (#67)', async () => {
    const fetchMock = stubFetch(200, JSON.stringify({ name: 'Acme' }));
    await newService().getRecipient(
      '3885d3e7-520b-bb82-7faa-5bb319ec94e2-P',
      { fiscal_year: 2020 },
      ctx,
    );
    const [sent] = fetchMock.mock.calls[0] as unknown as [string];
    const url = new URL(sent);
    expect(url.pathname).toBe('/api/v2/recipient/3885d3e7-520b-bb82-7faa-5bb319ec94e2-P/');
    expect([...url.searchParams.entries()]).toEqual([['year', '2020']]);
  });

  it('getRecipient sends no query string without a fiscal year', async () => {
    const fetchMock = stubFetch(200, JSON.stringify({ name: 'Acme' }));
    await newService().getRecipient('3885d3e7-520b-bb82-7faa-5bb319ec94e2-P', {}, ctx);
    const [sent] = fetchMock.mock.calls[0] as unknown as [string];
    expect(sent).toBe(
      'https://api.usaspending.gov/api/v2/recipient/3885d3e7-520b-bb82-7faa-5bb319ec94e2-P/',
    );
  });

  it('getRecipient sends year=all for cumulative amounts', async () => {
    const fetchMock = stubFetch(200, JSON.stringify({ name: 'Acme' }));
    await newService().getRecipient(
      '3885d3e7-520b-bb82-7faa-5bb319ec94e2-P',
      { fiscal_year: 'all' },
      ctx,
    );
    expect(new URL(String(fetchMock.mock.calls[0]?.[0])).search).toBe('?year=all');
  });

  it('does not start optional awarding-agency autocomplete after its deadline', async () => {
    const fetchMock = stubFetch(200, JSON.stringify({ results: {} }));
    await expect(
      newService().autocompleteAgency('awarding', 'Interior', 25, ctx, Date.now() - 1),
    ).rejects.toMatchObject({ code: JsonRpcErrorCode.Timeout });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('skips retries only for awarding-agency autocomplete with a caller deadline', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const fetchMock = stubFetch(503, JSON.stringify({ detail: 'Service Unavailable' }));
      const svc = newService();
      const assertUnavailable = {
        code: JsonRpcErrorCode.ServiceUnavailable,
        data: { reason: 'api_unavailable', retryable: true },
      };
      await expect(
        svc.autocompleteAgency('awarding', 'Interior', 25, ctx, Date.now() + 10_000),
      ).rejects.toMatchObject(assertUnavailable);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const primary = expect(
        svc.autocompleteAgency('awarding', 'Interior', 25, ctx),
      ).rejects.toMatchObject(assertUnavailable);
      await vi.advanceTimersByTimeAsync(10_000);
      await primary;
      expect(fetchMock).toHaveBeenCalledTimes(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([undefined, 2024, 2025])(
    'forwards federal-account detail year %s without changing omitted defaults',
    async (fiscalYear) => {
      const payload = {
        account_title: 'Water and Related Resources',
        fiscal_year: fiscalYear === undefined ? 2027 : String(fiscalYear),
      };
      const fetchMock = stubFetch(200, JSON.stringify(payload));
      const result = await newService().getFederalAccount(
        '014-0680',
        createMockContext(),
        fiscalYear,
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe(
        fiscalYear === undefined
          ? 'https://api.usaspending.gov/api/v2/federal_accounts/014-0680/'
          : `https://api.usaspending.gov/api/v2/federal_accounts/014-0680/?fiscal_year=${fiscalYear}`,
      );
      expect(new Request(url, init).method).toBe('GET');
      expect(result?.fiscal_year).toBe(fiscalYear === undefined ? 2027 : String(fiscalYear));
    },
  );

  it('getFederalAccount resolves undefined on the upstream 400 miss', async () => {
    stubFetch(
      400,
      JSON.stringify({ detail: "Cannot find Federal Account with the code of '000-0000'" }),
    );
    const result = await newService().getFederalAccount('000-0000', ctx);
    expect(result).toBeUndefined();
  });

  it('getFederalAccount resolves undefined on a malformed-code 404', async () => {
    // A code that fails URL routing answers 404 rather than the 400 a well-formed miss gets.
    stubFetch(404, '<!doctype html><html><body><h1>Not Found</h1></body></html>');
    const result = await newService().getFederalAccount('garbage', ctx);
    expect(result).toBeUndefined();
  });

  it('getAgency resolves undefined on the upstream 404 miss', async () => {
    stubFetch(
      404,
      JSON.stringify({ detail: "Agency with a toptier code of '999' does not exist" }),
    );
    const result = await newService().getAgency('999', ctx);
    expect(result).toBeUndefined();
  });

  it('getAward resolves undefined on the upstream 404 miss', async () => {
    // This endpoint answers a miss with an HTML body, not JSON.
    stubFetch(404, '<!doctype html><html><body><h1>Not Found</h1></body></html>');
    const result = await newService().getAward('NOT_A_REAL_GENERATED_ID_987654', ctx);
    expect(result).toBeUndefined();
  });

  it('returns the parsed body on 200', async () => {
    stubFetch(200, JSON.stringify({ account_title: 'Operation and Maintenance, Navy' }));
    const result = await newService().getFederalAccount('017-1804', ctx);
    expect(result).toEqual({ account_title: 'Operation and Maintenance, Navy' });
  });

  it('propagates a non-miss status instead of reporting the entity as absent', async () => {
    // 422 is what the agency endpoint returns for an out-of-range fiscal_year — a real
    // record with a rejected request, which must never be flattened into "not found".
    stubFetch(
      422,
      JSON.stringify({ detail: "Field 'fiscal_year' value '1899' is below min '2008'" }),
    );
    await expect(newService().getAgency('097', ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
    });
  });
});

describe('USASpendingService non-entity GETs', () => {
  let ctx: ReturnType<typeof createMockContext>;

  beforeEach(() => {
    ctx = createMockContext();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /**
   * These share the same private get<T>() primitive but have no not-found contract
   * and no handler existence check. Swallowing their 4xx would turn a real upstream
   * failure into an empty success, so the miss mapping must not reach them (#27).
   */
  it('listAgencies still throws on a 404', async () => {
    stubFetch(404, JSON.stringify({ detail: 'Not found' }));
    await expect(newService().listAgencies({}, ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.NotFound,
    });
  });

  it('getAgencySubAgencies still throws on a 400', async () => {
    stubFetch(400, JSON.stringify({ detail: 'Bad request' }));
    await expect(newService().getAgencySubAgencies('097', {}, ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.InvalidParams,
    });
  });

  it('getAgencySubAgencies sends only page and limit when no fiscal year is given', async () => {
    const fetchMock = stubFetch(200, JSON.stringify({ results: [] }));
    await newService().getAgencySubAgencies('014', { page: 2, limit: 10 }, ctx);
    const [sent] = fetchMock.mock.calls[0] as unknown as [string];
    expect(sent).toBe('https://api.usaspending.gov/api/v2/agency/014/sub_agency/?page=2&limit=10');
  });

  it('getAgencySubAgencies sends a fiscal year when given (#86)', async () => {
    const fetchMock = stubFetch(200, JSON.stringify({ fiscal_year: 2026, results: [] }));
    const res = await newService().getAgencySubAgencies(
      '014',
      { page: 1, limit: 10, fiscal_year: 2026 },
      ctx,
    );
    const [sent] = fetchMock.mock.calls[0] as unknown as [string];
    expect(new URL(sent).searchParams.get('fiscal_year')).toBe('2026');
    expect(res.fiscal_year).toBe(2026);
  });

  it('getAgencyBudgetaryResources still throws on a 400', async () => {
    stubFetch(400, JSON.stringify({ detail: 'Bad request' }));
    await expect(newService().getAgencyBudgetaryResources('097', ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.InvalidParams,
    });
  });

  it('getDisasterOverview still throws on a 404', async () => {
    stubFetch(404, JSON.stringify({ detail: 'Not found' }));
    await expect(newService().getDisasterOverview(ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.NotFound,
    });
  });
});

describe('USASpendingService federal-account POSTs', () => {
  let ctx: ReturnType<typeof createMockContext>;

  beforeEach(() => {
    ctx = createMockContext();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /**
   * The two breakdown dimensions differ only by a path segment, so the segment is
   * the whole contract of these methods — and the tool suite mocks the service
   * away, making this the only layer that can observe it.
   */
  it('getFederalAccountProgramActivities posts to the program_activities/total route', async () => {
    const fetchMock = stubFetch(200, JSON.stringify({ results: [], page_metadata: {} }));
    await newService().getFederalAccountProgramActivities('097-0100', { limit: 10, page: 1 }, ctx);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'https://api.usaspending.gov/api/v2/federal_accounts/097-0100/program_activities/total',
    );
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ limit: 10, page: 1 });
  });

  it('getFederalAccountObjectClasses posts to the object_classes/total route', async () => {
    const fetchMock = stubFetch(200, JSON.stringify({ results: [], page_metadata: {} }));
    await newService().getFederalAccountObjectClasses('097-0100', { limit: 10, page: 1 }, ctx);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'https://api.usaspending.gov/api/v2/federal_accounts/097-0100/object_classes/total',
    );
    expect(init.method).toBe('POST');
  });

  /**
   * A well-formed but nonexistent account code answers 200 with `total: 0` here,
   * unlike the sibling GET federal_accounts/{code}/, which 400s. The empty body
   * must reach the caller as data so the tool can disclose it as a notice — this
   * route must never be wired through getEntity(), which would flatten a real 4xx
   * into an indistinguishable `undefined`.
   */
  it('getFederalAccountProgramActivities returns the empty 200 body for a nonexistent account', async () => {
    stubFetch(
      200,
      JSON.stringify({
        results: [],
        page_metadata: { page: 1, total: 0, limit: 3, hasNext: false, hasPrevious: false },
      }),
    );
    const result = await newService().getFederalAccountProgramActivities(
      '999-9999',
      { limit: 3, page: 1 },
      ctx,
    );
    expect(result.results).toEqual([]);
    expect(result.page_metadata?.total).toBe(0);
  });

  it('getFederalAccountObjectClasses propagates a 404 rather than reporting an empty breakdown', async () => {
    // An account code that fails URL routing answers 404 with an HTML body.
    stubFetch(404, '<!doctype html><html><body><h1>Not Found</h1></body></html>');
    await expect(
      newService().getFederalAccountObjectClasses('garbage', { limit: 10, page: 1 }, ctx),
    ).rejects.toMatchObject({ code: JsonRpcErrorCode.NotFound });
  });
});

describe('USASpendingService getAwardFederalAccounts', () => {
  let ctx: ReturnType<typeof createMockContext>;

  beforeEach(() => {
    ctx = createMockContext();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('posts award_id, limit, and page to awards/accounts/', async () => {
    const fetchMock = stubFetch(200, JSON.stringify({ results: [], page_metadata: {} }));
    await newService().getAwardFederalAccounts(
      { award_id: 'CONT_AWD_GSFC0198106DNAS526555_8000_-NONE-_-NONE-', limit: 2, page: 1 },
      ctx,
    );

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.usaspending.gov/api/v2/awards/accounts/');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      award_id: 'CONT_AWD_GSFC0198106DNAS526555_8000_-NONE-_-NONE-',
      limit: 2,
      page: 1,
    });
  });

  /**
   * A nonexistent award_id answers 200 with zero rows — the endpoint has no miss
   * status at all. The body must reach the caller as data (not `undefined`) so the
   * tool discloses it as a notice instead of a not-found that could never fire.
   */
  it('returns the empty 200 body for a nonexistent award_id', async () => {
    stubFetch(
      200,
      JSON.stringify({
        results: [],
        page_metadata: {
          page: 1,
          count: 0,
          next: null,
          previous: null,
          hasNext: false,
          hasPrevious: false,
        },
      }),
    );
    const result = await newService().getAwardFederalAccounts(
      { award_id: 'CONT_AWD_NOTAREALAWARD_0000_-NONE-_-NONE-', limit: 2, page: 1 },
      ctx,
    );
    expect(result.results).toEqual([]);
    expect(result.page_metadata?.count).toBe(0);
  });

  it('propagates the 422 an empty award_id draws', async () => {
    stubFetch(
      422,
      JSON.stringify({
        detail: "Invalid value in 'award_id'. '' is not a valid type (integer, text)",
      }),
    );
    await expect(
      newService().getAwardFederalAccounts({ award_id: '', limit: 2, page: 1 }, ctx),
    ).rejects.toMatchObject({ code: JsonRpcErrorCode.ValidationError });
  });
});

describe('USASpendingService POST', () => {
  let ctx: ReturnType<typeof createMockContext>;

  beforeEach(() => {
    ctx = createMockContext();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns the parsed body on 200', async () => {
    stubFetch(200, JSON.stringify({ group: 'fiscal_year', results: [] }));
    const result = await newService().spendingOverTime({ group: 'fiscal_year', filters: {} }, ctx);
    expect(result).toEqual({ group: 'fiscal_year', results: [] });
  });

  it('surfaces a non-2xx as the status-mapped error from fetchWithTimeout (#40)', async () => {
    // fetchWithTimeout owns non-2xx classification on the POST path too, which is why
    // the hand-rolled httpErrorFromResponse guard here was unreachable and removed.
    stubFetch(
      422,
      JSON.stringify({ detail: 'start_date falls before the earliest available search date' }),
    );
    await expect(
      newService().searchAwards(
        { filters: {}, fields: ['Award ID'], sort: 'Award Amount', limit: 1 },
        ctx,
      ),
    ).rejects.toMatchObject({
      code: JsonRpcErrorCode.ValidationError,
      data: { errorSource: 'FetchHttpError' },
    });
  });

  it('classifies an HTML error body rather than trying to parse it', async () => {
    stubFetch(403, '<!doctype html><html><body><h1>Forbidden</h1></body></html>');
    await expect(
      newService().spendingOverTime({ group: 'month', filters: {} }, ctx),
    ).rejects.toMatchObject({ code: JsonRpcErrorCode.Forbidden });
  });
});

/**
 * The award count is a side read beside a search: one attempt, never retried, cut
 * at the caller's deadline, and a body without the per-group buckets is an
 * upstream failure rather than a count.
 */
describe('USASpendingService countAwards (#114)', () => {
  const COUNT_URL = 'https://api.usaspending.gov/api/v2/search/spending_by_award_count/';
  const buckets = { contracts: 90, direct_payments: 0, grants: 0, idvs: 3, loans: 0, other: 0 };
  let ctx: ReturnType<typeof createMockContext>;

  beforeEach(() => {
    ctx = createMockContext();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('posts the filters alone to the count endpoint and returns the buckets', async () => {
    const fetchMock = stubFetch(
      200,
      JSON.stringify({ results: buckets, spending_level: 'awards', messages: ['advisory'] }),
    );
    const filters = { award_type_codes: ['A', 'B', 'C', 'D'], keywords: ['hydrographic'] };

    await expect(newService().countAwards(filters, ctx, Date.now() + 10_000)).resolves.toEqual(
      buckets,
    );
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(COUNT_URL);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ filters });
  });

  it('makes one attempt and never retries a transient failure', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const fetchMock = stubFetch(503, JSON.stringify({ detail: 'Service Unavailable' }));
    let settled = false;
    const outcome = newService()
      .countAwards({}, ctx, Date.now() + 10_000)
      .then(failIfResolved, (e: unknown) => e as McpError)
      .finally(() => {
        settled = true;
      });

    // A retried request would now be asleep in its first backoff.
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(true);
    expect(await outcome).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'api_unavailable' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('aborts the request at the deadline and fails as api_timeout', async () => {
    // Date is faked too: the service measures the deadline's budget against Date.now().
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const fetchMock = stubHangingFetch();
    let settled = false;
    const outcome = newServiceWith({ timeoutMs: 60_000, retryBudgetMs: 60_000 })
      .countAwards({}, ctx, Date.now() + 10_000)
      .then(failIfResolved, (e: unknown) => e as McpError)
      .finally(() => {
        settled = true;
      });

    await vi.advanceTimersByTimeAsync(9_000);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(settled).toBe(true);
    expect(await outcome).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      message:
        'USAspending did not answer POST search/spending_by_award_count/ within its 10000ms deadline (one attempt, not retried).',
      data: { reason: 'api_timeout', errorSource: 'RequestBudgetExhausted' },
    });
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.signal?.aborted).toBe(true);
  });

  it('aborts the request when its own signal fires, leaving the caller signal untouched', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const fetchMock = stubHangingFetch();
    const cut = new AbortController();
    let settled = false;
    const outcome = newServiceWith({ timeoutMs: 60_000, retryBudgetMs: 60_000 })
      .countAwards({}, ctx, Date.now() + 10_000, cut.signal)
      .then(failIfResolved, (e: unknown) => e as McpError)
      .finally(() => {
        settled = true;
      });

    await vi.advanceTimersByTimeAsync(2_000);
    expect(settled).toBe(false);
    cut.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(true);
    expect(await outcome).toMatchObject({ code: JsonRpcErrorCode.RequestCancelled });
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.signal?.aborted).toBe(true);
    expect(ctx.signal.aborted).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['an array of results', { results: [] }],
    ['a missing bucket', { results: { contracts: 1, grants: 0, idvs: 0, loans: 0, other: 0 } }],
    ['a string count', { results: { ...buckets, contracts: '90' } }],
  ])('fails %s as api_unavailable', async (_label, body) => {
    stubFetch(200, JSON.stringify(body));

    await expect(newService().countAwards({}, ctx, Date.now() + 10_000)).rejects.toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'api_unavailable', retryable: true },
    });
  });

  it("carries a 4xx detail into the message, as every request's classification does", async () => {
    stubFetch(422, JSON.stringify({ detail: 'Field filters|keywords must be a list' }));

    await expect(newService().countAwards({}, ctx, Date.now() + 10_000)).rejects.toMatchObject({
      message:
        'USAspending rejected POST search/spending_by_award_count/ (HTTP 422): Field filters|keywords must be a list',
      data: { status: 422 },
    });
  });
});

/**
 * The retry loop runs under one wall-clock budget, so a per-attempt timeout is
 * not re-paid on every attempt (#52). Budget expiry reaches the service mid-fetch
 * (the attempt cut at the time left, or the deadline clock aborting it) or in
 * place of a backoff that would outlast the budget. Every path must land as one
 * Timeout naming the budget — never a bare AbortError or a RequestCancelled.
 */
describe('USASpendingService request budget', () => {
  let ctx: ReturnType<typeof createMockContext>;

  beforeEach(() => {
    ctx = createMockContext();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('normalizes a deadline that expires mid-fetch', async () => {
    const fetchMock = stubHangingFetch();
    const svc = newServiceWith({ timeoutMs: 60_000, retryBudgetMs: 1000 });

    await expect(svc.getDisasterOverview(ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      message: expect.stringContaining('within the 1000ms request budget'),
      data: { errorSource: 'RequestBudgetExhausted', budgetMs: 1000, timeoutMs: 60_000 },
    });
    // The per-attempt timeout never fired — only the shared deadline ended it.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('normalizes a deadline that expires during the backoff sleep', async () => {
    // 503 is transient, so the first failure is fast and the loop is asleep when
    // the deadline lands. Raw, that surfaces as a bare AbortError with no code.
    //
    // The budget must stay clear of the backoff's jitter floor. withRetry applies
    // 25% jitter to RETRY_BASE_DELAY_MS, so the first sleep lands anywhere in
    // 750-1250ms; a budget inside that range wakes the loop before the deadline on
    // some runs and fires a second fetch. 200ms is below the floor, so the deadline
    // always lands mid-sleep.
    const fetchMock = stubFetch(503, JSON.stringify({ detail: 'Service Unavailable' }));
    const svc = newServiceWith({ timeoutMs: 5000, retryBudgetMs: 200 });

    const err = await svc.getDisasterOverview(ctx).catch((e: unknown) => e);
    expect(err).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      message: expect.stringContaining('within the 200ms request budget'),
      data: { errorSource: 'RequestBudgetExhausted' },
    });
    expect((err as Error).name).not.toBe('AbortError');
    // One attempt, then the budget stopped the loop — not the default four.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the 45s default budget under a shorter per-attempt timeout (#79)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const fetchMock = stubHangingFetch();
      const svc = newServiceWith({ timeoutMs: 400 });
      let settled = false;
      const outcome = svc
        .getDisasterOverview(ctx)
        .then(failIfResolved, (e: unknown) => e as McpError)
        .finally(() => {
          settled = true;
        });

      // One 400ms attempt, not retried — versus four attempts plus 1s/2s/4s of backoff.
      await vi.advanceTimersByTimeAsync(500);
      expect(settled).toBe(true);
      expect(await outcome).toMatchObject({
        code: JsonRpcErrorCode.Timeout,
        data: { budgetMs: 45_000, timeoutMs: 400, errorSource: 'AttemptTimeout' },
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  /**
   * `timeoutMs` bounds the whole exchange, not just the header phase: a 2xx
   * carrying a body comes back as a passthrough wrapper that keeps the deadline
   * armed until the body closes. Before that, a peer that answered headers and
   * then stalled the stream held the request open past every budget.
   */
  it('times out a 200 whose body never closes', async () => {
    const fetchMock = stubStalledBodyFetch();
    const svc = newServiceWith({ timeoutMs: 100, retryBudgetMs: 400 });

    await expect(svc.getDisasterOverview(ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.Timeout,
    });
    // The header phase succeeded every time — only the body read timed out.
    expect(fetchMock).toHaveBeenCalled();
  });

  it('leaves a caller-initiated abort classified as a caller abort', async () => {
    stubHangingFetch();
    const caller = new AbortController();
    const callerCtx = createMockContext({ signal: caller.signal });
    const svc = newServiceWith({ timeoutMs: 60_000, retryBudgetMs: 60_000 });

    const pending = svc.getDisasterOverview(callerCtx).catch((e: unknown) => e);
    caller.abort();

    // RequestCancelled, never the budget Timeout: the caller went away, so the
    // deadline never fired and there is no budget to name.
    expect(await pending).toMatchObject({
      code: JsonRpcErrorCode.RequestCancelled,
      data: { errorSource: 'FetchAborted' },
    });
  });
});

/** Fails the test when a request expected to reject resolves instead. */
const failIfResolved = (): never => {
  throw new Error('Expected the request to fail');
};

/** Stubs fetch with a scripted sequence of responders, one per attempt (last repeats). */
const stubSequence = (...responders: Array<(init: RequestInit) => Promise<Response>>) => {
  const fetchMock = vi.fn((_url: string, init: RequestInit) => {
    const responder = responders[Math.min(fetchMock.mock.calls.length - 1, responders.length - 1)];
    if (!responder) throw new Error('stubSequence needs at least one responder');
    return responder(init);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

const respond = (status: number, body: string) => async () => new Response(body, { status });

const hang = (init: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
  });

describe('disaster agency ranking and shared deadline', () => {
  afterEach(() => vi.useRealTimers());
  const body = (page: number, limit: number, awardTypes?: string[]): DisasterBreakdownRequest => ({
    filter: { def_codes: ['L'], ...(awardTypes ? { award_type_codes: awardTypes } : {}) },
    pagination: { page, limit, sort: 'obligation', order: 'desc' },
  });

  it.each([1, 2, 3, 4])(
    're-slices the complete ranking at page %i with stable code/ID ties and original totals',
    async (page) => {
      const pages = [
        {
          results: [
            { id: 'z', code: '002', obligation: 5 },
            { id: 'missing', code: '000', obligation: null },
          ],
          messages: ['first'],
          totals: { obligation: 300, outlay: null },
          page_metadata: { total: 6, hasNext: true },
        },
        {
          results: [
            { id: 'b', code: '001', obligation: 5 },
            { id: 'negative', code: '003', obligation: -2 },
          ],
          messages: ['second'],
          page_metadata: { total: 6, hasNext: true },
        },
        {
          results: [
            { id: 'a', code: '001', obligation: 5 },
            { id: 'top', code: '004', obligation: 9 },
          ],
          messages: ['first', 'third'],
          page_metadata: { total: 6, hasNext: false },
        },
      ];
      const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
        const sent = JSON.parse(String(init.body));
        expect(sent.pagination).toMatchObject({ limit: 100, sort: 'obligation', order: 'desc' });
        return Response.json(pages[sent.pagination.page - 1]);
      });
      vi.stubGlobal('fetch', fetchMock);
      const result = await newService().getDisasterByAgency(
        'award',
        body(page, 2),
        createMockContext(),
      );
      expect(result.results?.map((row) => row.id)).toEqual(
        [['top', 'a'], ['b', 'z'], ['negative', 'missing'], []][page - 1],
      );
      expect(result.totals).toEqual({ obligation: 300, outlay: null });
      expect(result.messages).toEqual(['first', 'second', 'third']);
      expect(result.page_metadata).toEqual({ total: 6, page, limit: 2, hasNext: page < 3 });
      expect(fetchMock).toHaveBeenCalledTimes(3);
    },
  );

  it.each([
    { mode: 'total' as const, types: undefined },
    { mode: 'award' as const, types: ['A'] },
  ])('preserves direct pagination for $mode with types $types', async ({ mode, types }) => {
    const fetchMock = stubFetch(
      200,
      JSON.stringify({
        results: [{ id: 'direct' }],
        page_metadata: { total: 500, hasNext: true, page: 4 },
      }),
    );
    const request = body(4, 2, types);
    const result = await newService().getDisasterByAgency(mode, request, createMockContext());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      ...request,
      spending_type: mode,
    });
    expect(result.page_metadata).toEqual({ total: 500, hasNext: true, page: 4 });
  });

  it('collects an empty effective award-type filter and stops on an empty final page', async () => {
    const fetchMock = stubFetch(
      200,
      JSON.stringify({
        results: [],
        totals: { obligation: 0 },
        page_metadata: { total: 0, hasNext: false },
      }),
    );
    const result = await newService().getDisasterByAgency(
      'award',
      body(2, 2, []),
      createMockContext(),
    );
    expect(result.results).toEqual([]);
    expect(result.page_metadata).toMatchObject({ page: 2, hasNext: false, total: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)).pagination.page).toBe(1);
  });

  it('bounds the complete page walk including the last body read by one deadline', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      if (JSON.parse(String(init.body)).pagination.page === 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 30_000));
        return Response.json({ results: [{ id: 'partial' }], page_metadata: { hasNext: true } });
      }
      return new Response(
        new ReadableStream({
          start(controller) {
            init.signal?.addEventListener('abort', () => controller.error(init.signal?.reason));
          },
        }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    const pending = newServiceWith({ timeoutMs: 60_000, retryBudgetMs: 60_000 })
      .getDisasterByAgency('award', body(1, 2), createMockContext())
      .then(failIfResolved, (error: unknown) => error);
    await vi.advanceTimersByTimeAsync(45_001);
    expect(await pending).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      data: { reason: 'api_timeout', budgetMs: 15_000 },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shares the remaining page-walk budget with retries instead of restarting it', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      if (JSON.parse(String(init.body)).pagination.page === 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 44_900));
        return Response.json({ results: [{ id: 'partial' }], page_metadata: { hasNext: true } });
      }
      return Response.json({ detail: 'Busy' }, { status: 503 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const pending = newServiceWith({ timeoutMs: 60_000, retryBudgetMs: 60_000 })
      .getDisasterByAgency('award', body(1, 2), createMockContext())
      .then(failIfResolved, (error: unknown) => error);
    await vi.advanceTimersByTimeAsync(45_001);
    expect(await pending).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      data: { reason: 'api_timeout', budgetMs: 100 },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

/**
 * Every tool declares `api_timeout` and `api_unavailable` as service-thrown
 * reasons. The service is where the upstream failure is classified, so it is
 * where the reason and the retryable flag are attached (#57). The calling tool's
 * recovery text is not: the framework fills `data.recovery` from the tool's
 * `errors[]` entry for that reason on the error envelope, which
 * `tests/tools/tool-contract.test.ts` asserts end to end. A contract-bearing
 * mock context stands in for the handler ctx the service receives.
 *
 * Retry ladders run under fake timers so the backoff (1s/2s/4s with jitter) is
 * walked in full without spending real seconds — each case asserts the attempt
 * count to prove the loop actually ran past the first attempt.
 */
describe('USASpendingService upstream-failure contract (#57)', () => {
  const contractCtx = () => createMockContext({ errors: disasterSpendingTool.errors });
  let ctx: ReturnType<typeof contractCtx>;

  beforeEach(() => {
    ctx = contractCtx();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Runs a request to completion while advancing fake time through every backoff. */
  const settle = async (pending: Promise<unknown>) => {
    const outcome = pending.then(failIfResolved, (e: unknown) => e as McpError);
    await vi.advanceTimersByTimeAsync(120_000);
    return await outcome;
  };

  it('tags a budget that expires on a later attempt as api_timeout', async () => {
    // First attempt fails fast with a transient 503; the second hangs until the
    // shared deadline fires mid-fetch.
    const fetchMock = stubSequence(respond(503, '{"detail":"Service Unavailable"}'), hang);
    const svc = newServiceWith({ timeoutMs: 60_000, retryBudgetMs: 5_000 });

    const err = await settle(svc.getDisasterOverview(ctx));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(err).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      message:
        'USAspending did not answer GET disaster/overview/ within the 5000ms request budget (60000ms per attempt, retries included).',
      data: {
        reason: 'api_timeout',
        retryable: true,
        errorSource: 'RequestBudgetExhausted',
        budgetMs: 5_000,
        timeoutMs: 60_000,
      },
    });
  });

  it('tags a per-attempt timeout inside the budget as api_timeout without retrying it (#79)', async () => {
    // A timed-out attempt is not retried, so one attempt times out on its own
    // clock with most of the budget left, and nothing more is sent.
    const fetchMock = stubSequence(hang);
    const svc = newServiceWith({ timeoutMs: 100, retryBudgetMs: 60_000 });

    const err = await settle(svc.getDisasterOverview(ctx));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(err.code).toBe(JsonRpcErrorCode.Timeout);
    expect(err.message).toContain('within the 100ms per-attempt timeout');
    expect(err.message).not.toContain('failed after');
    expect(err.data).toMatchObject({
      reason: 'api_timeout',
      retryable: true,
      errorSource: 'AttemptTimeout',
      timeoutMs: 100,
      budgetMs: 60_000,
    });
  });

  it('tags an upstream 504 that exhausts the retries as api_timeout', async () => {
    const fetchMock = stubSequence(respond(504, '<html><body>504 Gateway Time-out</body></html>'));
    const svc = newServiceWith({ timeoutMs: 60_000, retryBudgetMs: 60_000 });

    const err = await settle(svc.getDisasterOverview(ctx));

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(err).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      data: { reason: 'api_timeout', retryable: true, status: 504 },
    });
  });

  it.each([
    ['a 5xx status', () => respond(503, '{"detail":"Service Unavailable"}'), 'Status: 503'],
    [
      'a network failure',
      () => async () => {
        throw new TypeError('fetch failed');
      },
      'Network error',
    ],
    [
      'an HTML body on a 200',
      () => respond(200, '<!DOCTYPE html><html><body>Maintenance</body></html>'),
      'returned HTML instead of JSON',
    ],
    ['an invalid JSON body on a 200', () => respond(200, '{"results": ['), 'invalid JSON'],
  ])(
    'tags %s that exhausts the retries as api_unavailable',
    async (_label, makeResponder, messagePart) => {
      const fetchMock = stubSequence(makeResponder());
      const svc = newServiceWith({ timeoutMs: 60_000, retryBudgetMs: 60_000 });

      const err = await settle(svc.getDisasterOverview(ctx));

      expect(fetchMock).toHaveBeenCalledTimes(4);
      expect(err.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
      expect(err.message).toContain(messagePart);
      expect(err.message).toContain('(failed after 4 attempts)');
      expect(err.data).toMatchObject({ reason: 'api_unavailable', retryable: true });
    },
  );

  it('keeps a caller-initiated abort as RequestCancelled with no reason', async () => {
    stubSequence(hang);
    const caller = new AbortController();
    const callerCtx = createMockContext({
      errors: disasterSpendingTool.errors,
      signal: caller.signal,
    });
    const svc = newServiceWith({ timeoutMs: 60_000, retryBudgetMs: 60_000 });

    const pending = svc
      .getDisasterOverview(callerCtx)
      .then(failIfResolved, (e: unknown) => e as McpError);
    caller.abort();
    const err = await pending;

    expect(err.code).toBe(JsonRpcErrorCode.RequestCancelled);
    expect(err.data?.reason).toBeUndefined();
    expect(err.data?.recovery).toBeUndefined();
  });

  it.each([
    [429, JsonRpcErrorCode.RateLimited],
    [408, JsonRpcErrorCode.Timeout],
    [425, JsonRpcErrorCode.Timeout],
  ] as const)(
    'keeps HTTP %i distinct from rejected values even with detail',
    async (status, code) => {
      stubSequence(respond(status, '{"detail":"Try later"}'));
      const err = await settle(newService().getDisasterByCfda('award', {}, ctx));

      expect(err.code).toBe(code);
      expect(err.data?.reason).not.toBe('api_rejected');
      expect(err.data?.retryable).not.toBe(false);
    },
  );

  it('leaves an unexplained HTTP 400 without a rejection reason', async () => {
    stubSequence(respond(400, '{"detail":null}'));
    const err = await settle(newService().getDisasterByCfda('award', {}, ctx));

    expect(err.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(err.data?.reason).toBeUndefined();
  });

  it.each([
    [400, JsonRpcErrorCode.InvalidParams, { detail: 'Unknown code' }],
    [422, JsonRpcErrorCode.ValidationError, { message: 'Choose a group' }],
  ] as const)(
    'tags an explained HTTP %i without changing its code (#175)',
    async (status, code, body) => {
      const calls = stubSequence(respond(status, JSON.stringify(body)));
      const err = await settle(newService().getDisasterByCfda('award', {}, ctx));

      expect(calls).toHaveBeenCalledTimes(1);
      expect(err.code).toBe(code);
      expect(err.data).toMatchObject({ status, reason: 'api_rejected', retryable: false });
      expect(err.data?.recovery).toBeUndefined();
    },
  );

  it('still resolves a getEntity 400/404 miss to undefined under a contract ctx', async () => {
    stubSequence(respond(404, '{"detail":"Agency with a toptier code of \'999\' does not exist"}'));
    await expect(newService().getAgency('999', ctx)).resolves.toBeUndefined();
  });
});

/** The server config `USASPENDING_*` env vars resolve to, with none of them set. */
const defaultServerConfig = async (): Promise<ServerConfig> => {
  vi.stubEnv('USASPENDING_BASE_URL', undefined);
  vi.stubEnv('USASPENDING_TIMEOUT_MS', undefined);
  vi.stubEnv('USASPENDING_RETRY_BUDGET_MS', undefined);
  vi.resetModules();
  const { getServerConfig } = await import('@/config/server-config.js');
  return getServerConfig();
};

/** Answers 200 after `delayMs` unless the request signal aborts first. */
const answerAfter =
  (delayMs: number, body = '{"total_budget_authority":1}') =>
  (init: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => resolve(new Response(body, { status: 200 })), delayMs);
      init.signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(init.signal?.reason);
      });
    });

/**
 * One call-level budget (#52) with each attempt cut at the smaller of the
 * per-attempt timeout and the time left in that budget, and a timed-out attempt
 * never retried (#79). An answer arriving inside the budget is never lost to an
 * earlier per-attempt cut, and a never-answering upstream sees one request, not
 * an identical uncached aggregation re-sent with less time to finish.
 */
describe('USASpendingService attempt timeout inside the request budget (#79)', () => {
  const contractCtx = () => createMockContext({ errors: disasterSpendingTool.errors });
  let ctx: ReturnType<typeof contractCtx>;

  beforeEach(() => {
    ctx = contractCtx();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('defaults to a 45s per-attempt timeout and a 45s budget', async () => {
    const config = await defaultServerConfig();
    expect(config.timeoutMs).toBe(45_000);
    const svc = new USASpendingService({} as AppConfig, {} as StorageService, config);
    stubSequence(hang);
    const outcome = svc
      .getDisasterOverview(ctx)
      .then(failIfResolved, (e: unknown) => e as McpError);
    await vi.advanceTimersByTimeAsync(46_000);
    expect(await outcome).toMatchObject({ data: { budgetMs: 45_000, timeoutMs: 45_000 } });
  });

  it('raises the default budget to a per-attempt timeout above 45s', async () => {
    const svc = newServiceWith({ timeoutMs: 60_000 });
    const fetchMock = stubSequence(answerAfter(55_000));
    const pending = svc.getDisasterOverview(ctx);
    await vi.advanceTimersByTimeAsync(55_001);

    await expect(pending).resolves.toEqual({ total_budget_authority: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('succeeds in one attempt when the upstream answers after 40s', async () => {
    const svc = new USASpendingService(
      {} as AppConfig,
      {} as StorageService,
      await defaultServerConfig(),
    );
    const fetchMock = stubSequence(answerAfter(40_000));

    const pending = svc.getDisasterOverview(ctx);
    await vi.advanceTimersByTimeAsync(40_001);

    await expect(pending).resolves.toEqual({ total_budget_authority: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fails a never-answering upstream as api_timeout at 45s, having sent one request', async () => {
    const svc = new USASpendingService(
      {} as AppConfig,
      {} as StorageService,
      await defaultServerConfig(),
    );
    const fetchMock = stubSequence(hang);
    let settled = false;
    const outcome = svc
      .getDisasterOverview(ctx)
      .then(failIfResolved, (e: unknown) => e as McpError)
      .finally(() => {
        settled = true;
      });

    await vi.advanceTimersByTimeAsync(44_900);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    const err = await outcome;

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(err).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      message:
        'USAspending did not answer GET disaster/overview/ within the 45000ms request budget (45000ms per attempt, retries included).',
      data: {
        reason: 'api_timeout',
        retryable: true,
        errorSource: 'RequestBudgetExhausted',
        budgetMs: 45_000,
        timeoutMs: 45_000,
      },
    });
  });

  it('still retries a 503 and succeeds within the budget', async () => {
    const svc = new USASpendingService(
      {} as AppConfig,
      {} as StorageService,
      await defaultServerConfig(),
    );
    const fetchMock = stubSequence(
      respond(503, '{"detail":"Service Unavailable"}'),
      respond(200, '{"total_budget_authority":2}'),
    );

    const pending = svc.getDisasterOverview(ctx);
    await vi.advanceTimersByTimeAsync(2_000);

    await expect(pending).resolves.toEqual({ total_budget_authority: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('cuts the attempt after a retry at the time left in the budget', async () => {
    // 503 at once, 0.75–1.25s of jittered backoff, then an upstream that answers
    // 44.5s later: past what is left of the 45s budget, so the second attempt is
    // cut there.
    const svc = newServiceWith({ timeoutMs: 45_000, retryBudgetMs: 45_000 });
    const fetchMock = stubSequence(
      respond(503, '{"detail":"Service Unavailable"}'),
      answerAfter(44_500),
    );
    let settled = false;
    const outcome = svc
      .getDisasterOverview(ctx)
      .then(failIfResolved, (e: unknown) => e as McpError)
      .finally(() => {
        settled = true;
      });

    await vi.advanceTimersByTimeAsync(44_900);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(200);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await outcome).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      data: { reason: 'api_timeout', errorSource: 'RequestBudgetExhausted' },
    });
  });

  it('caps each attempt at an explicit USASPENDING_TIMEOUT_MS below the budget, without retrying', async () => {
    const svc = newServiceWith({ timeoutMs: 10_000, retryBudgetMs: 45_000 });
    const fetchMock = stubSequence(hang);
    let settled = false;
    const outcome = svc
      .getDisasterOverview(ctx)
      .then(failIfResolved, (e: unknown) => e as McpError)
      .finally(() => {
        settled = true;
      });

    await vi.advanceTimersByTimeAsync(9_900);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    const err = await outcome;

    expect(settled).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(err).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      message:
        'USAspending did not answer GET disaster/overview/ within the 10000ms per-attempt timeout; a timed-out attempt is not retried.',
      data: {
        reason: 'api_timeout',
        retryable: true,
        errorSource: 'AttemptTimeout',
        budgetMs: 45_000,
        timeoutMs: 10_000,
      },
    });
    // Nothing more is sent once the attempt timed out.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not retry a 200 whose body stalls past the attempt timeout', async () => {
    const fetchMock = stubStalledBodyFetch();
    const svc = newServiceWith({ timeoutMs: 1_000, retryBudgetMs: 45_000 });
    const outcome = svc
      .getDisasterOverview(ctx)
      .then(failIfResolved, (e: unknown) => e as McpError);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(await outcome).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      data: { reason: 'api_timeout', errorSource: 'AttemptTimeout' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('propagates a caller cancellation mid-attempt as RequestCancelled', async () => {
    stubSequence(hang);
    const caller = new AbortController();
    const callerCtx = createMockContext({
      errors: disasterSpendingTool.errors,
      signal: caller.signal,
    });
    const svc = newServiceWith({ timeoutMs: 45_000, retryBudgetMs: 45_000 });

    const outcome = svc
      .getDisasterOverview(callerCtx)
      .then(failIfResolved, (e: unknown) => e as McpError);
    await vi.advanceTimersByTimeAsync(20_000);
    caller.abort();
    const err = await outcome;

    expect(err.code).toBe(JsonRpcErrorCode.RequestCancelled);
    expect(err.data?.reason).toBeUndefined();
  });

  it('propagates a caller cancellation during the retry backoff as the abort, not a timeout', async () => {
    const fetchMock = stubSequence(respond(503, '{"detail":"Service Unavailable"}'));
    const caller = new AbortController();
    const callerCtx = createMockContext({
      errors: disasterSpendingTool.errors,
      signal: caller.signal,
    });
    const svc = newServiceWith({ timeoutMs: 45_000, retryBudgetMs: 45_000 });

    const outcome = svc
      .getDisasterOverview(callerCtx)
      .then(failIfResolved, (e: unknown) => e as Error);
    await vi.advanceTimersByTimeAsync(100);
    caller.abort();
    const err = await outcome;

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(err.name).toBe('AbortError');
    expect((err as McpError).code).not.toBe(JsonRpcErrorCode.Timeout);
  });
});

/**
 * USAspending explains every 4xx in a `detail` string naming the offending
 * field. The framework's captured `data.body` is elided at 500 bytes, which
 * breaks a longer body mid-string, so the service reads the whole body and puts
 * the (capped) detail into the message itself (#58).
 */
describe('USASpendingService 4xx detail (#58)', () => {
  let ctx: ReturnType<typeof createMockContext>;

  beforeEach(() => {
    ctx = createMockContext();
  });

  it('puts the upstream detail into the message, keeping the code and status', async () => {
    stubFetch(
      422,
      JSON.stringify({
        detail:
          "Invalid value in 'filters|time_period|start_date': Date must be in YYYY-MM-DD format",
      }),
    );
    const err = await newService()
      .searchAwards({ filters: {}, fields: ['Award ID'], sort: 'Award Amount', limit: 1 }, ctx)
      .then(failIfResolved, (e: unknown) => e as McpError);

    expect(err.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(err.message).toBe(
      "USAspending rejected POST search/spending_by_award/ (HTTP 422): Invalid value in 'filters|time_period|start_date': Date must be in YYYY-MM-DD format",
    );
    expect(err.data).toMatchObject({ status: 422, errorSource: 'FetchHttpError' });
  });

  it('extracts a detail from a body past the 500-byte capture and caps it with an ellipsis', async () => {
    // Verbatim shape of the 1,430-byte loan-sort 400 (the mapping list is long).
    const mappings = Array.from({ length: 60 }, (_, i) => `'Mapped Field ${i + 1}'`).join(', ');
    const detail = `Sort value 'Award Amount' not found in Loan Award mappings: [${mappings}]`;
    const body = JSON.stringify({ detail });
    expect(body.length).toBeGreaterThan(1_000);
    stubFetch(400, body);

    const err = await newService()
      .searchAwards({ filters: {}, fields: ['Award ID'], sort: 'Award Amount', limit: 1 }, ctx)
      .then(failIfResolved, (e: unknown) => e as McpError);

    expect(err.code).toBe(JsonRpcErrorCode.InvalidParams);
    const prefix = 'USAspending rejected POST search/spending_by_award/ (HTTP 400): ';
    expect(
      err.message.startsWith(`${prefix}Sort value 'Award Amount' not found in Loan Award mappings`),
    ).toBe(true);
    expect(err.message.endsWith('…')).toBe(true);
    expect(err.message.length).toBe(prefix.length + 500);
    // The server-side body (logged, never sent) stays at the framework's bounded capture.
    expect(err.data?.status).toBe(400);
    expect(String(err.data?.body)).toContain('bytes elided');
    expect(new TextEncoder().encode(String(err.data?.body)).byteLength).toBeLessThan(560);
  });

  /**
   * The read bound is 4,096 bytes: well past the largest 4xx `detail` body seen
   * (the 1,430-byte loan-sort 400), and the framework logs the body it scans at
   * that size on every non-2xx, so it stays small.
   */
  it('reads a detail from a body just under the 4,096-byte read bound', async () => {
    const body = JSON.stringify({ detail: 'the detail', padding: 'x'.repeat(3_900) });
    expect(body.length).toBeLessThan(4_096);
    stubFetch(400, body);

    const err = await newService()
      .spendingOverTime({ group: 'month', filters: {} }, ctx)
      .then(failIfResolved, (e: unknown) => e as McpError);

    expect(err.message).toBe(
      'USAspending rejected POST search/spending_over_time/ (HTTP 400): the detail',
    );
  });

  it('loses a detail that sits past the 4,096-byte read bound', async () => {
    // Past the bound only a head and a tail of the body are kept, so a detail in
    // the middle of a long body is elided and the status line stands.
    const body = JSON.stringify({
      padding: 'x'.repeat(2_000),
      detail: 'the detail',
      more: 'y'.repeat(4_000),
    });
    stubFetch(400, body);

    const err = await newService()
      .spendingOverTime({ group: 'month', filters: {} }, ctx)
      .then(failIfResolved, (e: unknown) => e as McpError);

    expect(err.message).toBe('Fetch failed for https://api.usaspending.gov/…. Status: 400');
    expect(err.data?.status).toBe(400);
  });

  it('keeps the status-line message for a 4xx with a non-JSON body', async () => {
    stubFetch(403, '<!doctype html><html><body><h1>Forbidden</h1></body></html>');
    const err = await newService()
      .spendingOverTime({ group: 'month', filters: {} }, ctx)
      .then(failIfResolved, (e: unknown) => e as McpError);

    expect(err.code).toBe(JsonRpcErrorCode.Forbidden);
    expect(err.message).toBe('Fetch failed for https://api.usaspending.gov/…. Status: 403');
  });

  it('falls back to a string message when the 4xx carries no detail', async () => {
    // Verbatim shape of the live mixed-group 422 (award_type_groups abridged).
    const groups = {
      contracts: {
        A: 'BPA Call',
        B: 'Purchase Order',
        C: 'Delivery Order',
        D: 'Definitive Contract',
      },
      loans: { '07': 'Direct Loan', '08': 'Guaranteed/Insured Loan', F003: 'Direct Loan' },
    };
    stubFetch(
      422,
      JSON.stringify({
        message: "'award_type_codes' must only contain types from one group.",
        award_type_groups: groups,
      }),
    );
    const err = await newService()
      .searchAwards(
        {
          filters: { award_type_codes: ['A', '07'] },
          fields: ['Award ID'],
          sort: 'Award ID',
          limit: 1,
        },
        ctx,
      )
      .then(failIfResolved, (e: unknown) => e as McpError);

    expect(err.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(err.message).toBe(
      "USAspending rejected POST search/spending_by_award/ (HTTP 422): 'award_type_codes' must only contain types from one group.",
    );
    expect(err.message).not.toContain('award_type_groups');
    expect(err.data).toMatchObject({ status: 422, errorSource: 'FetchHttpError' });
    expect(String(err.data?.body)).toContain('award_type_groups');
  });

  it('prefers detail over message when a 4xx carries both', async () => {
    stubFetch(400, JSON.stringify({ detail: 'the detail', message: 'the message' }));
    const err = await newService()
      .spendingOverTime({ group: 'month', filters: {} }, ctx)
      .then(failIfResolved, (e: unknown) => e as McpError);

    expect(err.message).toBe(
      'USAspending rejected POST search/spending_over_time/ (HTTP 400): the detail',
    );
  });

  it('keeps the status-line message for a 4xx whose message is not a string', async () => {
    stubFetch(422, JSON.stringify({ message: { nested: true } }));
    const err = await newService()
      .spendingOverTime({ group: 'month', filters: {} }, ctx)
      .then(failIfResolved, (e: unknown) => e as McpError);

    expect(err.message).toBe('Fetch failed for https://api.usaspending.gov/…. Status: 422');
  });

  it('keeps the status-line message for a 4xx whose JSON carries no string detail', async () => {
    stubFetch(400, JSON.stringify({ detail: ['not', 'a', 'string'], messages: ['x'] }));
    const err = await newService()
      .spendingOverTime({ group: 'month', filters: {} }, ctx)
      .then(failIfResolved, (e: unknown) => e as McpError);

    expect(err.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(err.message).toBe('Fetch failed for https://api.usaspending.gov/…. Status: 400');
  });
});

/** A child row as `recipient/children/ZFKQZW16QPU3/` answered it on 2026-11-12. */
const ORACLE_HEALTH_CHILD = {
  recipient_id: '9232b26d-789d-bdd2-5a6d-28714f1dfa2c-C',
  name: 'ORACLE HEALTH GOVERNMENT SERVICES, INC.',
  duns: '080898173',
  uei: 'DT2KS3HH5FP5',
  amount: 2_063_908_489.28,
  state_province: 'MO',
};

describe('USASpendingService getRecipientChildren (#110)', () => {
  let ctx: ReturnType<typeof createMockContext>;
  const callDeadline = () => Date.now() + 45_000;

  beforeEach(() => {
    ctx = createMockContext();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('requests the children of a UEI with the fiscal year as year, and without year otherwise', async () => {
    const fetchMock = stubFetch(200, JSON.stringify([ORACLE_HEALTH_CHILD]));
    const svc = newService();

    expect(
      await svc.getRecipientChildren('ZFKQZW16QPU3', { fiscal_year: 2025 }, ctx, callDeadline()),
    ).toEqual([ORACLE_HEALTH_CHILD]);
    await svc.getRecipientChildren('ZFKQZW16QPU3', {}, ctx, callDeadline());

    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls).toEqual([
      'https://api.usaspending.gov/api/v2/recipient/children/ZFKQZW16QPU3/?year=2025',
      'https://api.usaspending.gov/api/v2/recipient/children/ZFKQZW16QPU3/',
    ]);
  });

  it('requests cumulative child amounts with year=all', async () => {
    const fetchMock = stubFetch(200, JSON.stringify([ORACLE_HEALTH_CHILD]));
    await expect(
      newService().getRecipientChildren(
        'ZFKQZW16QPU3',
        { fiscal_year: 'all' },
        ctx,
        callDeadline(),
      ),
    ).resolves.toEqual([ORACLE_HEALTH_CHILD]);
    expect(new URL(String(fetchMock.mock.calls[0]?.[0])).search).toBe('?year=all');
  });

  it('makes one attempt on a 503, where the profile request would retry', async () => {
    const fetchMock = stubFetch(503, JSON.stringify({ detail: 'Service Unavailable' }));

    const err = await newService()
      .getRecipientChildren('ZFKQZW16QPU3', {}, ctx, callDeadline())
      .then(failIfResolved, (e: unknown) => e as McpError);

    expect(err).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'api_unavailable', retryable: true },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the upstream 400 detail and does not retry it', async () => {
    const fetchMock = stubFetch(
      400,
      JSON.stringify({ detail: "Recipient not found: 'ZZZZ9Q9Q9Q9Q'." }),
    );

    const err = await newService()
      .getRecipientChildren('ZZZZ9Q9Q9Q9Q', {}, ctx, callDeadline())
      .then(failIfResolved, (e: unknown) => e as McpError);

    expect(err.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(err.message).toBe(
      "USAspending rejected GET recipient/children/ZZZZ9Q9Q9Q9Q/ (HTTP 400): Recipient not found: 'ZZZZ9Q9Q9Q9Q'.",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('stops waiting after 5 seconds inside a later call deadline', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const fetchMock = stubHangingFetch();
    let settled = false;
    const outcome = newService()
      .getRecipientChildren('ZFKQZW16QPU3', {}, ctx, callDeadline())
      .then(failIfResolved, (e: unknown) => e as McpError)
      .finally(() => {
        settled = true;
      });

    await vi.advanceTimersByTimeAsync(4_900);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(settled).toBe(true);
    expect(await outcome).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      data: { reason: 'api_timeout', retryable: true },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('stops at the call deadline when it comes before the 5 seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    stubHangingFetch();
    let settled = false;
    const outcome = newService()
      .getRecipientChildren('ZFKQZW16QPU3', {}, ctx, Date.now() + 1_000)
      .then(failIfResolved, (e: unknown) => e as McpError)
      .finally(() => {
        settled = true;
      });

    await vi.advanceTimersByTimeAsync(1_100);
    expect(settled).toBe(true);
    expect(await outcome).toMatchObject({ data: { reason: 'api_timeout' } });
  });

  it('fails at once, without a request, when the call deadline has passed', async () => {
    const fetchMock = stubFetch(200, '[]');

    const err = await newService()
      .getRecipientChildren('ZFKQZW16QPU3', {}, ctx, Date.now() - 1)
      .then(failIfResolved, (e: unknown) => e as McpError);

    expect(err).toMatchObject({
      code: JsonRpcErrorCode.Timeout,
      data: { reason: 'api_timeout', retryable: true },
    });
    expect(err.message).toBe(
      'The call deadline elapsed before USAspending was asked for GET recipient/children/ZFKQZW16QPU3/.',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['an object', { detail: 'not a list' }],
    ['a list of non-objects', ['x']],
    ['a row with a text amount', [{ ...ORACLE_HEALTH_CHILD, amount: '12' }]],
  ])('rejects %s as an unexpected children payload', async (_label, body) => {
    stubFetch(200, JSON.stringify(body));

    const err = await newService()
      .getRecipientChildren('ZFKQZW16QPU3', {}, ctx, callDeadline())
      .then(failIfResolved, (e: unknown) => e as McpError);

    expect(err).toMatchObject({
      code: JsonRpcErrorCode.ServiceUnavailable,
      data: { reason: 'api_unavailable', retryable: false },
    });
  });

  it('accepts sparse rows: null members, and a row without state_province', async () => {
    const { state_province: _omitted, ...withoutState } = ORACLE_HEALTH_CHILD;
    const rows = [withoutState, { ...ORACLE_HEALTH_CHILD, duns: null, uei: null }];
    stubFetch(200, JSON.stringify(rows));

    expect(
      await newService().getRecipientChildren('ZFKQZW16QPU3', {}, ctx, callDeadline()),
    ).toEqual(rows);
  });

  it('leaves a caller abort classified as a caller abort', async () => {
    stubHangingFetch();
    const caller = new AbortController();

    const pending = newService()
      .getRecipientChildren(
        'ZFKQZW16QPU3',
        {},
        createMockContext({ signal: caller.signal }),
        callDeadline(),
      )
      .then(failIfResolved, (e: unknown) => e);
    caller.abort();

    expect(await pending).toMatchObject({ code: JsonRpcErrorCode.RequestCancelled });
  });
});

describe('usaspending_get_recipient children side read through the real service (#110)', () => {
  const ORACLE_P = 'c406663e-71aa-fbe3-4678-97f901f9fee6-P';
  const ORACLE_PROFILE = {
    name: 'ORACLE CORP',
    recipient_id: ORACLE_P,
    recipient_level: 'P',
    uei: 'ZFKQZW16QPU3',
    duns: null,
    parent_id: ORACLE_P,
    parent_name: 'ORACLE CORP',
    parent_uei: 'ZFKQZW16QPU3',
    parent_duns: null,
    parents: [
      {
        parent_id: ORACLE_P,
        parent_duns: null,
        parent_uei: 'ZFKQZW16QPU3',
        parent_name: 'ORACLE CORP',
      },
    ],
    total_transaction_amount: 2_132_996_423.61,
  };

  /** Serves the profile and the children route; anything else fails the test. */
  const serve = (profile: unknown, children: (init: RequestInit) => Promise<Response>) => {
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      if (path.startsWith('/api/v2/recipient/children/')) return children(init);
      if (path.startsWith('/api/v2/recipient/')) return Response.json(profile);
      throw new Error(`Unmocked fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };
  const textOf = (result: Awaited<ReturnType<typeof runToolContract>>) =>
    result.content.map((b) => ('text' in b ? b.text : '')).join('\n');

  beforeEach(() => {
    initUSASpendingService({} as AppConfig, {} as StorageService, serverConfig);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the profile without children, never recipient_not_found, when the children read answers 400', async () => {
    const fetchMock = serve(ORACLE_PROFILE, async () =>
      Response.json({ detail: 'Recipient is not listed as a parent' }, { status: 400 }),
    );

    const result = await runToolContract(getRecipientTool, { recipient_id: ORACLE_P });

    expect(result.isError).toBeFalsy();
    const sc = result.structuredContent as Record<string, unknown>;
    expect(sc.name).toBe('ORACLE CORP');
    expect(sc).not.toHaveProperty('children');
    expect(sc).not.toHaveProperty('children_total');
    expect(sc.unavailable_sections).toEqual([
      {
        section: 'children',
        reason: 'upstream_error',
        retryable: false,
        message:
          'USAspending rejected GET recipient/children/ZFKQZW16QPU3/ (HTTP 400): Recipient is not listed as a parent',
      },
    ]);
    expect(textOf(result)).toContain(
      '- children: upstream_error — USAspending rejected GET recipient/children/ZFKQZW16QPU3/ (HTTP 400): Recipient is not listed as a parent',
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns the profile with children unavailable once the 5 second cap passes on a hung children read', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    serve(ORACLE_PROFILE, hang);
    let settled: Awaited<ReturnType<typeof runToolContract>> | undefined;
    const pending = runToolContract(getRecipientTool, { recipient_id: ORACLE_P }).then((r) => {
      settled = r;
    });

    await vi.advanceTimersByTimeAsync(5_100);

    expect(settled?.isError).toBeFalsy();
    expect(settled?.structuredContent).toMatchObject({
      name: 'ORACLE CORP',
      unavailable_sections: [{ section: 'children', reason: 'api_timeout', retryable: true }],
      notice: expect.stringContaining('Retry the call to load children'),
    });
    await pending;
  });

  it("ends a hung children read at the profile request's deadline, not 5 seconds after a slow profile", async () => {
    // Date is faked too: the request budget is measured against Date.now().
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    initUSASpendingService({} as AppConfig, {} as StorageService, {
      ...serverConfig,
      timeoutMs: 8_000,
      retryBudgetMs: 8_000,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (new URL(url).pathname.startsWith('/api/v2/recipient/children/')) return hang(init);
        await new Promise((resolve) => setTimeout(resolve, 7_000));
        return Response.json(ORACLE_PROFILE);
      }),
    );
    let settled: Awaited<ReturnType<typeof runToolContract>> | undefined;
    const pending = runToolContract(getRecipientTool, { recipient_id: ORACLE_P }).then((r) => {
      settled = r;
    });

    // The profile answers at 7 s, leaving 1 s of its 8 s deadline for the children read.
    await vi.advanceTimersByTimeAsync(7_900);
    expect(settled).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    expect(settled?.structuredContent).toMatchObject({
      name: 'ORACLE CORP',
      unavailable_sections: [{ section: 'children', reason: 'api_timeout', retryable: true }],
    });
    await pending;
  });

  it('returns the children of a live-shaped parent, ranked by amount', async () => {
    serve(ORACLE_PROFILE, async () =>
      Response.json([
        {
          ...ORACLE_HEALTH_CHILD,
          recipient_id: 'a-C',
          name: 'CERNER FEDERAL SOLUTIONS LLC',
          amount: 0,
        },
        {
          ...ORACLE_HEALTH_CHILD,
          recipient_id: 'b-C',
          name: 'ORACLE AMERICA, INC',
          amount: 69_087_934.33,
        },
        ORACLE_HEALTH_CHILD,
      ]),
    );

    const result = await runToolContract(getRecipientTool, { recipient_id: ORACLE_P });

    const sc = result.structuredContent as {
      children: { amount: number }[];
      children_total: number;
    };
    expect(sc.children.map((c) => c.amount)).toEqual([2_063_908_489.28, 69_087_934.33, 0]);
    expect(sc.children_total).toBe(3);
  });

  it.each([
    [{ fiscal_year: 2025 }, '?year=2025'],
    [{}, ''],
  ])('sends the same year on the profile and children requests for %j', async (extra, query) => {
    const fetchMock = serve(ORACLE_PROFILE, async () => Response.json([]));

    await runToolContract(getRecipientTool, { recipient_id: ORACLE_P, ...extra });

    expect(fetchMock.mock.calls.map(([url]) => new URL(url).search)).toEqual([query, query]);
  });

  it('sends no children request for a -R profile', async () => {
    const fetchMock = serve(
      {
        name: 'UNIVERSITY OF CALIFORNIA, SAN DIEGO',
        recipient_id: 'ce42d274-7283-659b-de1c-e11666794c48-R',
        recipient_level: 'R',
        uei: 'UYTTZT6G9DT1',
        duns: '804355790',
        parent_id: null,
        parents: [],
      },
      async () => Response.json([]),
    );

    const result = await runToolContract(getRecipientTool, {
      recipient_id: 'ce42d274-7283-659b-de1c-e11666794c48-R',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    for (const key of ['parent_id', 'parents', 'children', 'children_total'])
      expect(result.structuredContent).not.toHaveProperty(key);
  });
});
