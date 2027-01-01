/**
 * @fileoverview `usaspending_get_award` run through its public contract against
 * the real USAspending service, with `globalThis.fetch` serving award-detail
 * records captured from the live API (`tests/fixtures/award-detail/`, long prose
 * fields trimmed). Covers the variable record shape across grant, multi-listing
 * grant, cost-share grant, loan, contract, and IDV awards, plus records with null or
 * absent blocks.
 * @module tests/tools/get-award-upstream.test
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAwardTool } from '@/mcp-server/tools/definitions/get-award.tool.js';
import { getAwardSubawardsTool } from '@/mcp-server/tools/definitions/get-award-subawards.tool.js';
import { getAwardTransactionsTool } from '@/mcp-server/tools/definitions/get-award-transactions.tool.js';
import { initUSASpendingService } from '@/services/usaspending/usaspending-service.js';
import { markdownText } from '../helpers/markdown-text.js';

const BASE = 'https://api.usaspending.gov/api/v2/';

const GRANT = 'ASST_NON_R24AP00702_014';
const MULTI_LISTING_GRANT = 'ASST_NON_UM1AI068636_075';
const COST_SHARE_GRANT = 'ASST_NON_WA-2024-060_069';
const LOAN = 'ASST_NON_P268K155150_091';
const CONTRACT = 'CONT_AWD_36C10B22F0089_3600_47QTCA22D003G_4732';
const IDV = 'CONT_IDV_47QTCA22D003G_4732';
const IDV_WITH_ORDERS = 'CONT_IDV_H9240820D0004_9700';
const IDV_WITH_GRANDCHILDREN = 'CONT_IDV_GS10F0201R_4730';

const directOrderAmounts = {
  child_award_count: 3,
  child_award_total_obligation: 77_214_630.37,
  child_award_base_and_all_options_value: 106_655_288.47,
  child_idv_count: 0,
  grandchild_award_count: 0,
  grandchild_award_total_obligation: 0,
};

function serveIdvAmounts(
  response: (signal?: AbortSignal | null) => Response | Promise<Response>,
  awardId = IDV_WITH_ORDERS,
) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === `${BASE}awards/${awardId}/`) {
      return Response.json({
        generated_unique_award_id: awardId,
        category: 'idv',
        total_obligation: 0,
      });
    }
    expect(url).toBe(`${BASE}idvs/amounts/${awardId}/`);
    return response(init?.signal);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const fixture = (id: string): Record<string, unknown> =>
  JSON.parse(readFileSync(resolve('tests/fixtures/award-detail', `${id}.json`), 'utf-8'));

/** Serves each award record at its detail path; any other request fails the test. */
const serveAwards = (records: Record<string, unknown>[]) => {
  const byPath = new Map(
    records.map((r) => [`/api/v2/awards/${String(r.generated_unique_award_id)}/`, r]),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = new URL(url).pathname;
      if (path === `/api/v2/idvs/amounts/${IDV}/` && byPath.has(`/api/v2/awards/${IDV}/`)) {
        return Response.json({ detail: 'No fixture for IDV amounts' }, { status: 404 });
      }
      const record = byPath.get(path);
      if (!record) throw new Error(`Unmocked fetch in get-award-upstream.test: ${url}`);
      return new Response(JSON.stringify(record), { status: 200 });
    }),
  );
};

const run = async (record: Record<string, unknown>) => {
  serveAwards([record]);
  const result = await runToolContract(getAwardTool, {
    award_id: String(record.generated_unique_award_id),
  });
  expect(result.isError).toBeFalsy();
  const text = result.content.map((b) => ('text' in b ? b.text : '')).join('\n');
  return { structured: result.structuredContent as Record<string, unknown>, text };
};

beforeEach(() => {
  initUSASpendingService({} as AppConfig, {} as StorageService, {
    baseUrl: BASE,
    timeoutMs: 30_000,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('reported modification date and solicitation', () => {
  it.each([
    [IDV, '2026-10-06', '47QSMD20R0001'],
    [CONTRACT, '2026-04-20', undefined],
    [LOAN, '2025-10-06', undefined],
    [GRANT, '2025-05-05', undefined],
  ] as const)(
    'maps the record for %s independently of its parent',
    async (id, date, solicitation) => {
      const { structured, text } = await run({
        ...fixture(id),
        parent_award: { solicitation_id: 'PARENT-ONLY' },
      });
      expect(structured.last_modified_date).toBe(date);
      expect(text).toContain(date);
      if (solicitation) {
        expect(structured.solicitation_id).toBe(solicitation);
        expect(text).toContain(solicitation);
      } else {
        expect(structured).not.toHaveProperty('solicitation_id');
        expect(text).not.toContain('Solicitation ID:');
      }
      expect(text).not.toContain('PARENT-ONLY');
    },
  );

  it('uses the latest contract transaction and omits an absent period', async () => {
    const { structured, text } = await run({
      generated_unique_award_id: 'CONT_AWD_N0002417C2117_9700_-NONE-_-NONE-',
      category: 'contract',
      latest_transaction_contract_data: { solicitation_identifier: 'N0002416R2117' },
    });
    expect(structured.solicitation_id).toBe('N0002416R2117');
    expect(text).toContain('N0002416R2117');
    expect(structured).not.toHaveProperty('last_modified_date');
  });
});

describe('IDV order amounts through the real service', () => {
  const textOf = (result: Awaited<ReturnType<typeof runToolContract>>) =>
    result.content.map((block) => ('text' in block ? block.text : '')).join('\n');

  it('keeps a contract’s obligation on both surfaces without a side read', async () => {
    const record = {
      generated_unique_award_id: CONTRACT,
      category: 'contract',
      total_obligation: 123,
    };
    const { structured, text } = await run(record);
    expect(structured).toMatchObject({ total_obligation: 123, category: 'contract' });
    expect(text).toContain('**Total Obligation:** $123');
    expect(structured).not.toHaveProperty('idv_amounts');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the IDV record amount and returns all six order indicators on both surfaces', async () => {
    const upstream = serveIdvAmounts(() =>
      Response.json({
        ...directOrderAmounts,
        award_id: 188872473,
        generated_unique_award_id: IDV_WITH_ORDERS,
        child_award_total_outlay: 0,
        grandchild_award_total_outlay: null,
      }),
    );
    const result = await runToolContract(getAwardTool, { award_id: IDV_WITH_ORDERS });
    expect(result.structuredContent).toMatchObject({
      total_obligation: 0,
      idv_amounts: directOrderAmounts,
    });
    expect(result.structuredContent).not.toHaveProperty('idv_amounts.child_award_total_outlay');
    const text = textOf(result);
    expect(text).toContain('**Total Obligation:** $0');
    for (const line of [
      '**Child Awards:** 3',
      '**Child Award Obligations:** $77,214,630.37',
      '**Child Award Base + All Options:** $106,655,288.47',
      '**Child IDVs:** 0',
      '**Grandchild Awards:** 0',
      '**Grandchild Award Obligations:** $0',
    ])
      expect(text).toContain(line);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it('keeps obligations distinct when child IDVs have orders of their own', async () => {
    const amounts = {
      child_award_count: 25,
      child_award_total_obligation: 363_410.59,
      child_award_base_and_all_options_value: 297_285.59,
      child_idv_count: 2,
      grandchild_award_count: 29,
      grandchild_award_total_obligation: 13_477.82,
    };
    serveIdvAmounts(() => Response.json(amounts), IDV_WITH_GRANDCHILDREN);
    const result = await runToolContract(getAwardTool, { award_id: IDV_WITH_GRANDCHILDREN });
    expect(result.structuredContent).toMatchObject({ idv_amounts: amounts });
    expect(textOf(result)).toContain('**Child Award Obligations:** $363,410.59');
    expect(textOf(result)).toContain('**Grandchild Awards:** 29');
    expect(textOf(result)).toContain('**Grandchild Award Obligations:** $13,477.82');
  });

  it.each([
    {
      status: 404,
      body: { detail: 'IDV amounts unavailable' },
      reason: 'upstream_error',
      retryable: false,
    },
    {
      status: 503,
      body: { detail: 'Temporarily unavailable' },
      reason: 'api_unavailable',
      retryable: true,
    },
    { status: 200, body: { child_award_count: 0 }, reason: 'api_unavailable', retryable: false },
  ])(
    'returns the award with the $status side-read failure disclosed',
    async ({ status, body, reason, retryable }) => {
      const upstream = serveIdvAmounts(() => Response.json(body, { status }));
      const result = await runToolContract(getAwardTool, { award_id: IDV_WITH_ORDERS });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({
        total_obligation: 0,
        unavailable_sections: [{ section: 'idv_amounts', reason, retryable }],
      });
      expect(result.structuredContent).not.toHaveProperty('idv_amounts');
      expect(textOf(result)).toContain('**Unavailable sections:**');
      expect(markdownText(textOf(result))).toContain(`idv_amounts: ${reason}`);
      expect(upstream).toHaveBeenCalledTimes(2);
    },
  );

  it('cuts the pending side read at its deadline and returns the award', async () => {
    vi.useFakeTimers();
    const upstream = serveIdvAmounts(
      (signal) =>
        new Promise((_, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        }),
    );
    const running = runToolContract(getAwardTool, { award_id: IDV_WITH_ORDERS });
    await vi.advanceTimersByTimeAsync(5_000);
    const result = await running;
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      total_obligation: 0,
      unavailable_sections: [{ section: 'idv_amounts', reason: 'api_timeout', retryable: true }],
    });
    expect(markdownText(textOf(result))).toContain('idv_amounts: api_timeout');
    expect(upstream).toHaveBeenCalledTimes(2);
    expect(upstream.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  });

  it('propagates caller cancellation while the side read is in flight', async () => {
    const caller = new AbortController();
    const started = Promise.withResolvers<void>();
    serveIdvAmounts(
      (signal) =>
        new Promise((_, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
          started.resolve();
        }),
    );
    const running = runToolContract(
      getAwardTool,
      { award_id: IDV_WITH_ORDERS },
      {
        context: { signal: caller.signal },
      },
    );
    await started.promise;
    caller.abort();
    const result = await running;
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.RequestCancelled },
    });
    expect(result.structuredContent).not.toHaveProperty('unavailable_sections');
  });
});

describe('award child records through the real service', () => {
  const runChild = (
    endpoint: 'transactions' | 'subawards',
    input: { award_id: string; page?: number; limit?: number },
  ) =>
    endpoint === 'transactions'
      ? runToolContract(getAwardTransactionsTool, input)
      : runToolContract(getAwardSubawardsTool, input);
  const servePage = (endpoint: string, payload: unknown) => {
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe(`${BASE}${endpoint}/`);
      expect(init?.method).toBe('POST');
      return Response.json(payload);
    });
    vi.stubGlobal('fetch', fetch);
    return fetch;
  };

  it.each(['transactions-contract', 'transactions-loan'])(
    'preserves captured string IDs and supported transaction values: %s (#90)',
    async (name) => {
      const payload = fixture(name);
      const fetch = servePage('transactions', payload);
      const result = await runToolContract(getAwardTransactionsTool, {
        award_id: LOAN,
        order: 'asc',
        limit: 2,
      });
      expect(result.isError).toBeFalsy();
      expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
        award_id: LOAN,
        order: 'asc',
        sort: 'action_date',
        limit: 2,
        page: 1,
      });
      const structured = result.structuredContent as { results: Record<string, unknown>[] };
      const text = markdownText(result.content.map((b) => ('text' in b ? b.text : '')).join('\n'));
      if (name === 'transactions-loan') {
        expect(structured.results[0]).toMatchObject({
          id: 'ASST_TX_9100_P268K155150_-NONE-_84.268_0001',
          federal_action_obligation: 0,
          face_value_loan_guarantee: 10770988,
          original_loan_subsidy_cost: 0,
          cfda_number: '84.268',
        });
        for (const value of ['ASST_TX_9100_P268K155150_', '10,770,988', '84.268'])
          expect(text).toContain(value);
        expect(text).toMatch(/Original Loan Subsidy Cost:\s+\$0/);
      } else {
        expect(structured.results[0]).toMatchObject({
          id: 'CONT_TX_9700_-NONE-_N0001917C0015_0_-NONE-_0',
        });
        expect(text).toContain('CONT_TX_9700_');
        for (const row of structured.results) {
          for (const key of [
            'face_value_loan_guarantee',
            'original_loan_subsidy_cost',
            'cfda_number',
            'recipient_name',
            'awarding_agency_name',
          ])
            expect(row).not.toHaveProperty(key);
        }
      }
    },
  );

  it.each(['07', '08', 'F003', 'F004', '02'])(
    'gates loan values by shared type membership and retains assistance CFDA: %s (#90)',
    async (type) => {
      servePage('transactions', {
        results: [
          {
            id: 'ASST_TX_TEST',
            type,
            face_value_loan_guarantee: 0,
            original_loan_subsidy_cost: null,
            cfda_number: '01.001',
          },
        ],
        page_metadata: { page: 1, hasNext: false },
      });
      const result = await runToolContract(getAwardTransactionsTool, { award_id: LOAN });
      expect(result.isError).toBeFalsy();
      const structured = result.structuredContent as { results: Record<string, unknown>[] };
      expect(structured.results[0]).toEqual({
        id: 'ASST_TX_TEST',
        type,
        cfda_number: '01.001',
        ...(type === '02' ? {} : { face_value_loan_guarantee: 0 }),
      });
      const text = markdownText(result.content.map((b) => ('text' in b ? b.text : '')).join('\n'));
      expect(text).toContain('01.001');
      expect(/Face Value Loan Guarantee:\s+\$0/.test(text)).toBe(type !== '02');
      expect(text).not.toContain('Original Loan Subsidy Cost');
    },
  );

  it('advertises only the six source-supported subaward keys (#96)', () => {
    const row = getAwardSubawardsTool.output.shape.results.element;
    expect(Object.keys(row.shape).sort()).toEqual([
      'action_date',
      'amount',
      'description',
      'id',
      'recipient_name',
      'subaward_number',
    ]);
  });

  it('preserves captured subawards, including zero amounts, on both surfaces (#96)', async () => {
    const payload = fixture('subawards');
    servePage('subawards', payload);
    const result = await runToolContract(getAwardSubawardsTool, { award_id: CONTRACT, limit: 2 });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      results: [
        {
          id: 2106468,
          subaward_number: '1423526',
          description: 'PURCHASED OUTSIDE PRODUCTION',
          action_date: '2017-06-20',
          amount: 76419.2,
          recipient_name: 'A & G MACHINE, INC.',
        },
        { id: 2108182 },
      ],
    });
    const text = markdownText(result.content.map((b) => ('text' in b ? b.text : '')).join('\n'));
    for (const value of [
      '2106468',
      '1423526',
      'PURCHASED OUTSIDE PRODUCTION',
      '2017-06-20',
      '76,419.2',
      'A & G MACHINE, INC.',
    ])
      expect(text).toContain(value);
    servePage('subawards', {
      results: [{ id: 1, amount: 0 }],
      page_metadata: { page: 1, hasNext: false },
    });
    const zero = await runToolContract(getAwardSubawardsTool, { award_id: CONTRACT });
    expect(zero.structuredContent).toMatchObject({ results: [{ id: 1, amount: 0 }] });
    expect(zero.content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ text: expect.stringContaining('**Amount:** $0') }),
      ]),
    );
  });

  for (const endpoint of ['transactions', 'subawards'] as const) {
    it(`preserves a full 100-row ${endpoint} page and its continuation signal`, async () => {
      const rows = Array.from({ length: 100 }, (_, index) =>
        endpoint === 'transactions'
          ? { id: `ASST_TX_${index}`, federal_action_obligation: 0 }
          : { id: index, amount: 0 },
      );
      servePage(endpoint, { results: rows, page_metadata: { page: 2, hasNext: true } });
      const result = await runChild(endpoint, { award_id: CONTRACT, page: 2, limit: 100 });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({
        results: rows,
        page_metadata: { page: 2, has_next: true, limit: 100 },
        has_next_page: true,
      });
      const text = markdownText(result.content.map((b) => ('text' in b ? b.text : '')).join('\n'));
      expect(text).toContain(endpoint === 'transactions' ? 'ASST_TX_99' : '99');
    });

    it(`omits absent, null and blank optional ${endpoint} values without inventing zeros`, async () => {
      servePage(endpoint, {
        results: [{}, { id: null, description: null, action_date: '' }],
        page_metadata: { page: 1, hasNext: false },
      });
      const result = await runChild(endpoint, { award_id: CONTRACT });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toMatchObject({ results: [{}, {}] });
      const text = markdownText(result.content.map((b) => ('text' in b ? b.text : '')).join('\n'));
      expect(text).not.toContain('$0');
    });

    it.each([1, 2, 5])(
      `retains empty and past-end notices for ${endpoint}, page %i`,
      async (page) => {
        const fetch = servePage(endpoint, { results: [], page_metadata: { page, hasNext: false } });
        const result = await runChild(endpoint, { award_id: CONTRACT, page, limit: 100 });
        expect(result.isError).toBeFalsy();
        const pageNotice = `Page ${page} returned no results. The API did not supply a total match count.`;
        const page1Hint = endpoint === 'transactions' ? 'generated_internal_id' : 'subaward_count';
        expect(result.structuredContent).toMatchObject({
          results: [],
          page_metadata: { page, has_next: false, limit: 100 },
          current_page: page,
          has_next_page: false,
          notice: page === 1 ? expect.stringContaining(page1Hint) : pageNotice,
        });
        const text = markdownText(
          result.content.map((b) => ('text' in b ? b.text : '')).join('\n'),
        );
        expect(text).toContain(pageNotice);
        if (page === 1) {
          expect(text).toContain(page1Hint);
        } else {
          expect(text).not.toContain(page1Hint);
        }
        expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toMatchObject({
          page,
          limit: 100,
        });
      },
    );

    it.each([
      { award_id: '' },
      { award_id: CONTRACT, page: 0 },
      { award_id: CONTRACT, limit: 0 },
      { award_id: CONTRACT, limit: 1.5 },
    ])(`rejects invalid ${endpoint} inputs before upstream I/O`, async (input) => {
      const fetch = servePage(endpoint, {});
      const result = await runChild(endpoint, input);
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.InvalidParams },
      });
      expect(result.content).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ text: expect.stringContaining('Invalid arguments') }),
        ]),
      );
      expect(fetch).not.toHaveBeenCalled();
    });

    it.each(['api_timeout', 'api_unavailable'] as const)(
      `keeps the ${endpoint} service error and recovery on both surfaces: %s`,
      async (reason) => {
        const fetch = vi.fn(async () => {
          if (reason === 'api_timeout')
            throw new McpError(JsonRpcErrorCode.Timeout, 'Attempt timed out', {
              errorSource: 'FetchTimeout',
            });
          return new Response('Unavailable', { status: 501 });
        });
        vi.stubGlobal('fetch', fetch);
        const result = await runChild(endpoint, { award_id: CONTRACT });
        expect(result.isError).toBe(true);
        const definition =
          endpoint === 'transactions' ? getAwardTransactionsTool : getAwardSubawardsTool;
        const recovery = definition.errors?.find((entry) => entry.reason === reason)?.recovery;
        expect(recovery).toBeDefined();
        expect(result.structuredContent).toMatchObject({
          error: { data: { reason, recovery: { hint: recovery } } },
        });
        const text = markdownText(
          result.content.map((b) => ('text' in b ? b.text : '')).join('\n'),
        );
        expect(text).toContain(reason);
        expect(text).toContain(recovery!);
        expect(fetch).toHaveBeenCalledTimes(1);
      },
    );
  }
});

describe('usaspending_get_award — fields read from current paths', () => {
  it('preserves populated geography, account totals, outlays and exercised options (#87)', async () => {
    const { structured, text } = await run(fixture(CONTRACT));
    expect(structured).toMatchObject({
      place_of_performance: { congressional_code: '17', county_name: 'WILLIAMSON' },
      recipient: {
        location: { congressional_code: '17', county_name: 'WILLIAMSON', zip5: '78682' },
      },
      total_account_obligation: 648463028.11,
      total_account_outlay: 727245982.37,
      base_exercised_options: 1590242856.86,
      account_outlays_by_defc: [
        { code: 'Q', amount: 711500406.36 },
        { code: 'V', amount: 15745576.01 },
      ],
    });
    for (const value of [
      '17',
      'WILLIAMSON',
      '78682',
      '648,463,028.11',
      '727,245,982.37',
      '1,590,242,856.86',
      '711,500,406.36',
      '15,745,576.01',
    ])
      expect(text).toContain(value);
    const idv = await run(fixture(IDV));
    expect(idv.structured).toMatchObject({
      total_account_obligation: 198497.56,
      total_account_outlay: 678240.02,
    });
    expect(idv.structured).not.toHaveProperty('base_exercised_options');
    expect(idv.text).toContain('198,497.56');
    expect(idv.text).toContain('678,240.02');
  });

  it('keeps new-only locations, leading zeros and ordered sparse outlay rows (#87)', async () => {
    const { structured, text } = await run({
      generated_unique_award_id: CONTRACT,
      place_of_performance: { congressional_code: '01' },
      recipient: { location: { county_name: 'COUNTY', zip5: '00123' } },
      total_account_obligation: 0,
      total_account_outlay: 0,
      base_exercised_options: 0,
      account_outlays_by_defc: [
        { code: 'Q', amount: null },
        { code: null, amount: 0 },
        { code: '', amount: null },
        { code: 'V', amount: 2 },
      ],
    });
    expect(structured).toMatchObject({
      place_of_performance: { congressional_code: '01' },
      recipient: { location: { county_name: 'COUNTY', zip5: '00123' } },
      total_account_obligation: 0,
      total_account_outlay: 0,
      base_exercised_options: 0,
      account_outlays_by_defc: [{ code: 'Q' }, { amount: 0 }, { code: 'V', amount: 2 }],
    });
    for (const value of ['01', 'COUNTY', '00123', '$0', '**Q:** N/A', '**N/A:** $0', '**V:** $2'])
      expect(text).toContain(value);
  });

  it.each([undefined, null, [], [{ code: null, amount: null }]])(
    'omits an unpopulated outlay array %j (#87)',
    async (rows) => {
      const { structured, text } = await run({
        generated_unique_award_id: CONTRACT,
        account_outlays_by_defc: rows,
      });
      expect(structured).not.toHaveProperty('account_outlays_by_defc');
      expect(text).not.toContain('Account Outlays by DEF Code');
    },
  );

  it.each([
    ['congressional_code', '01'],
    ['county_name', 'COUNTY'],
    ['zip5', '00123'],
  ])('keeps a recipient location populated only by %s (#87)', async (field, value) => {
    const { structured, text } = await run({
      generated_unique_award_id: CONTRACT,
      recipient: { location: { [field]: value } },
    });
    expect(structured.recipient).toEqual({ location: { [field]: value } });
    expect(markdownText(text)).toContain(value);
    expect(text).not.toContain('**Location:** \n');
  });
  it('maps the contract record onto the existing output fields', async () => {
    const { structured, text } = await run(fixture(CONTRACT));

    expect(structured).toMatchObject({
      generated_unique_award_id: CONTRACT,
      piid: '36C10B22F0089',
      type: 'C',
      type_description: 'DELIVERY ORDER',
      category: 'contract',
      description: 'VA MICROSOFT ENTERPRISE LICENSE AGREEMENT.',
      total_obligation: 1_590_136_261.87,
      total_outlays: 727_245_982.37,
      base_and_all_options_value: 1_637_215_100,
      subaward_count: 0,
      date_signed: '2022-03-29',
      period_of_performance: {
        start_date: '2022-04-01',
        end_date: '2026-03-31',
        potential_end_date: '2026-03-31',
      },
      place_of_performance: { city_name: 'ROUND ROCK', state_code: 'TX', zip5: '78682' },
      recipient: {
        recipient_name: 'DELL FEDERAL SYSTEMS L.P',
        recipient_id: '3612de0a-9635-3846-a5a1-7f555fba52df-C',
        parent_recipient_name: 'FRANCISCO PARTNERS MANAGEMENT, L.P.',
        location: { city_name: 'ROUND ROCK', state_code: 'TX' },
      },
      awarding_agency: {
        toptier_name: 'Department of Veterans Affairs',
        toptier_code: '036',
        toptier_slug: 'department-of-veterans-affairs',
        subtier_name: 'Department of Veterans Affairs',
      },
      funding_agency: {
        toptier_name: 'Department of Veterans Affairs',
        toptier_code: '036',
        subtier_name: 'Department of Veterans Affairs',
      },
      parent_award: {
        award_id: '47QTCA22D003G',
        generated_unique_award_id: IDV,
        agency_name: 'General Services Administration',
        type_description: 'FSS',
      },
      naics: { code: '511210', description: 'SOFTWARE PUBLISHERS' },
      product_or_service_code: { code: 'DA01' },
      account_obligations_by_defc: [
        { code: 'Q', amount: 648_463_028.11 },
        { code: 'V', amount: 0 },
      ],
    });
    expect(text).toContain('**Recipient ID (for get_recipient):** 3612de0a-');
    expect(text).toContain('**Chain ID (for get_award):** CONT_IDV_47QTCA22D003G_4732');
    expect(text).toContain('**NAICS:** 511210 — SOFTWARE PUBLISHERS');
  });

  it('maps an IDV with a null parent_award and no assistance data', async () => {
    const { structured } = await run(fixture(IDV));

    expect(structured).toMatchObject({ category: 'idv', type: 'IDV_C', total_obligation: 0 });
    expect(structured).not.toHaveProperty('parent_award');
    expect(structured).not.toHaveProperty('fain');
  });

  it('maps a grant without contract data', async () => {
    const { structured } = await run(fixture(GRANT));

    expect(structured).toMatchObject({
      fain: 'R24AP00702',
      category: 'grant',
      total_obligation: 5_000_000,
      recipient: { recipient_id: '8bbcbc66-94d6-bba8-7169-6930c70d6167-R' },
    });
    expect(structured).not.toHaveProperty('naics');
    expect(structured).not.toHaveProperty('piid');
  });
});

describe('usaspending_get_award — competition, pricing, county codes, subaward total (#112)', () => {
  /** The contract fixture with its competition members replaced. */
  const contractWith = (competition: Record<string, unknown>) => {
    const record = fixture(CONTRACT);
    return {
      ...record,
      latest_transaction_contract_data: {
        ...(record.latest_transaction_contract_data as Record<string, unknown>),
        ...competition,
      },
    };
  };
  const NO_COMPETITION = {
    extent_competed: null,
    extent_competed_description: null,
    solicitation_procedures: null,
    solicitation_procedures_description: null,
    type_set_aside: null,
    type_set_aside_description: null,
    other_than_full_and_open: null,
    other_than_full_and_open_description: null,
    fair_opportunity_limited: null,
    fair_opportunity_limited_description: null,
    number_of_offers_received: null,
  };

  it('returns the populated competition attributes of a contract order and its pricing on both surfaces', async () => {
    const { structured, text } = await run(fixture(CONTRACT));

    expect(structured.competition).toEqual({
      extent_competed: { code: 'A', description: 'FULL AND OPEN COMPETITION' },
      solicitation_procedures: {
        code: 'MAFO',
        description: 'SUBJECT TO MULTIPLE AWARD FAIR OPPORTUNITY',
      },
      fair_opportunity_limited: { code: 'FAIR', description: 'FAIR OPPORTUNITY GIVEN' },
      number_of_offers_received: 2,
    });
    expect(structured.contract_pricing).toEqual({ code: 'J', description: 'FIRM FIXED PRICE' });
    for (const line of [
      '### Competition',
      '**Extent Competed:** A — FULL AND OPEN COMPETITION',
      '**Solicitation Procedures:** MAFO — SUBJECT TO MULTIPLE AWARD FAIR OPPORTUNITY',
      '**Fair Opportunity Limited:** FAIR — FAIR OPPORTUNITY GIVEN',
      '**Offers Received:** 2',
      '**Contract Pricing:** J — FIRM FIXED PRICE',
    ])
      expect(text).toContain(line);
    expect(text).not.toContain('Set-Aside');
    expect(text).not.toContain('Other Than Full and Open');
  });

  it('returns the not-competed justification and set-aside when upstream reports them', async () => {
    const { structured, text } = await run(
      contractWith({
        extent_competed: 'C',
        extent_competed_description: 'NOT COMPETED',
        solicitation_procedures: 'SSS',
        solicitation_procedures_description: 'ONLY ONE SOURCE',
        other_than_full_and_open: 'PI',
        other_than_full_and_open_description: 'PUBLIC INTEREST (FAR 6.302-7)',
        fair_opportunity_limited: null,
        fair_opportunity_limited_description: null,
        type_set_aside: 'SBA',
        type_set_aside_description: 'SMALL BUSINESS SET ASIDE - TOTAL',
        number_of_offers_received: null,
      }),
    );

    expect(structured.competition).toEqual({
      extent_competed: { code: 'C', description: 'NOT COMPETED' },
      solicitation_procedures: { code: 'SSS', description: 'ONLY ONE SOURCE' },
      type_set_aside: { code: 'SBA', description: 'SMALL BUSINESS SET ASIDE - TOTAL' },
      other_than_full_and_open: { code: 'PI', description: 'PUBLIC INTEREST (FAR 6.302-7)' },
    });
    expect(text).toContain('**Other Than Full and Open:** PI — PUBLIC INTEREST (FAR 6.302-7)');
    expect(text).toContain('**Set-Aside:** SBA — SMALL BUSINESS SET ASIDE - TOTAL');
    expect(text).not.toContain('Offers Received');
  });

  it('returns the competition block of an IDV', async () => {
    const { structured } = await run(fixture(IDV));

    expect(structured.competition).toEqual({
      extent_competed: { code: 'A', description: 'FULL AND OPEN COMPETITION' },
      solicitation_procedures: { code: 'NP', description: 'NEGOTIATED PROPOSAL/QUOTE' },
      type_set_aside: { code: 'NONE', description: 'NO SET ASIDE USED.' },
      number_of_offers_received: 999,
    });
    expect(structured.contract_pricing).toEqual({
      code: 'K',
      description: 'FIXED PRICE WITH ECONOMIC PRICE ADJUSTMENT',
    });
  });

  it('omits competition for an IDV whose competition members are all null, keeping its pricing', async () => {
    const record = fixture(IDV);
    const { structured, text } = await run({
      ...record,
      latest_transaction_contract_data: {
        ...(record.latest_transaction_contract_data as Record<string, unknown>),
        ...NO_COMPETITION,
      },
    });

    expect(structured).not.toHaveProperty('competition');
    expect(structured.contract_pricing).toEqual({
      code: 'K',
      description: 'FIXED PRICE WITH ECONOMIC PRICE ADJUSTMENT',
    });
    expect(text).not.toContain('### Competition');
    expect(text).toContain('**Contract Pricing:** K — FIXED PRICE WITH ECONOMIC PRICE ADJUSTMENT');
  });

  it('keeps a code whose description is null, and a description whose code is null', async () => {
    const { structured } = await run(
      contractWith({
        ...NO_COMPETITION,
        extent_competed: 'A',
        type_set_aside_description: 'NO SET ASIDE USED.',
        type_of_contract_pricing: null,
        type_of_contract_pricing_description: null,
      }),
    );

    expect(structured.competition).toEqual({
      extent_competed: { code: 'A' },
      type_set_aside: { description: 'NO SET ASIDE USED.' },
    });
    expect(structured).not.toHaveProperty('contract_pricing');
  });

  it.each([GRANT, LOAN])('returns no competition or contract_pricing for %s', async (id) => {
    const { structured, text } = await run(fixture(id));

    expect(structured).not.toHaveProperty('competition');
    expect(structured).not.toHaveProperty('contract_pricing');
    expect(text).not.toContain('Competition');
    expect(text).not.toContain('Contract Pricing');
  });

  it.each([
    ['"4"', '4', 4],
    ['a leading zero', '04', 4],
    ['a non-numeric string', '1 TO 3', '1 TO 3'],
    ['a decimal string', '2.5', '2.5'],
  ])('converts number_of_offers_received %s', async (_label, sent, expected) => {
    const { structured, text } = await run(
      contractWith({ ...NO_COMPETITION, number_of_offers_received: sent }),
    );

    expect(structured.competition).toEqual({ number_of_offers_received: expected });
    expect(text).toContain(`**Offers Received:** ${String(expected)}`);
  });

  it('returns county codes with leading zeros on both locations and both surfaces', async () => {
    const { structured, text } = await run(fixture(GRANT));

    expect(structured.place_of_performance).toMatchObject({ county_code: '099' });
    expect(structured.recipient).toMatchObject({ location: { county_code: '099' } });
    expect(text).toContain('**Performance County Code:** 099');
    expect(text).toContain('**Recipient County Code:** 099');
  });

  it('omits a null county_code and keeps an all-null place of performance absent', async () => {
    const idv = await run(fixture(IDV));
    expect(idv.structured).not.toHaveProperty('place_of_performance');
    expect(idv.structured.recipient).toMatchObject({ location: { county_code: '491' } });

    const record = fixture(CONTRACT);
    const { structured, text } = await run({
      ...record,
      place_of_performance: {
        ...(record.place_of_performance as Record<string, unknown>),
        county_code: null,
      },
    });
    expect(structured.place_of_performance).not.toHaveProperty('county_code');
    expect(text).not.toContain('Performance County Code');
  });

  it.each([
    ['a total', 56, 16_780_540.85, '$16,780,540.85'],
    ['a zero total', 0, 0, '$0'],
  ])('returns %s of subawards beside the count', async (_label, count, total, rendered) => {
    const { structured, text } = await run({
      ...fixture(CONTRACT),
      subaward_count: count,
      total_subaward_amount: total,
    });

    expect(structured).toMatchObject({ subaward_count: count, total_subaward_amount: total });
    expect(text).toContain(`**Total Subaward Amount:** ${rendered}`);
  });

  it('omits a null total_subaward_amount', async () => {
    const { structured, text } = await run(fixture(CONTRACT));

    expect(structured.subaward_count).toBe(0);
    expect(structured).not.toHaveProperty('total_subaward_amount');
    expect(text).not.toContain('Total Subaward Amount');
  });
});

describe('usaspending_get_award — assistance listings (#68)', () => {
  it('returns the single listing of a grant with its obligation', async () => {
    const { structured, text } = await run(fixture(GRANT));

    expect(structured.assistance_listings).toEqual([
      {
        number: '15.507',
        title: 'WaterSMART (Sustain and Manage America’s Resources for Tomorrow)',
        obligation: 5_000_000,
      },
    ]);
    expect(structured).not.toHaveProperty('cfda');
    expect(text).toContain('### Assistance Listings');
    expect(text).toContain(
      '- **15.507** — WaterSMART (Sustain and Manage America’s Resources for Tomorrow): $5,000,000',
    );
  });

  it('keeps every listing of a multi-listing grant in upstream order, summing to the award total', async () => {
    const { structured, text } = await run(fixture(MULTI_LISTING_GRANT));
    const listings = structured.assistance_listings as {
      number: string;
      title: string;
      obligation: number;
    }[];

    expect(listings.map((l) => l.number)).toEqual([
      '93.855',
      '93.279',
      '93.853',
      '93.242',
      '93.866',
      '93.310',
    ]);
    expect(listings[3]).toEqual({
      number: '93.242',
      title: 'Mental Health Research Grants',
      obligation: 2_241_243,
    });
    const sum = listings.reduce((acc, l) => acc + l.obligation, 0);
    expect(sum).toBeCloseTo(structured.total_obligation as number, 2);
    for (const l of listings) expect(text).toContain(`- **${l.number}** — ${l.title}`);
  });

  it('returns a zero-obligation listing on a loan rather than dropping it', async () => {
    const { structured } = await run(fixture(LOAN));

    expect(structured.assistance_listings).toEqual([
      { number: '84.268', title: 'Federal Direct Student Loans', obligation: 0 },
    ]);
  });

  it('emits no listings for a contract, which carries no cfda_info', async () => {
    const { structured, text } = await run(fixture(CONTRACT));

    expect(structured).not.toHaveProperty('assistance_listings');
    expect(text).not.toContain('Assistance Listings');
  });
});

describe('usaspending_get_award — recipient identity and location (#68)', () => {
  it('returns the grant recipient UEI, business categories, and both country codes', async () => {
    const { structured, text } = await run(fixture(GRANT));

    expect(structured.recipient).toMatchObject({
      uei: 'LK3EXNEPLMD9',
      business_categories: ['Government', 'U.S. Local Government'],
      location: { city_name: 'TURLOCK', state_code: 'CA', country_code: 'USA' },
    });
    expect(structured.place_of_performance).toEqual({
      state_code: 'CA',
      country_code: 'USA',
      congressional_code: '90',
      county_name: 'STANISLAUS',
      county_code: '099',
    });
    expect(structured.recipient).not.toHaveProperty('business_types');
    // Upstream nulls the parent identifiers on a standalone recipient.
    expect(structured.recipient).not.toHaveProperty('parent_uei');
    expect(structured.recipient).not.toHaveProperty('parent_recipient_id');
    expect(text).toContain('**UEI:** LK3EXNEPLMD9');
    expect(text).toContain('**Business Categories:** Government, U.S. Local Government');
    expect(text).toContain('**Location:** TURLOCK, CA, 95380, USA');
    expect(text).toContain('**Place of Performance:** CA, USA');
  });

  it('returns the contract parent UEI and a parent recipient_id that chains to get_recipient', async () => {
    const { structured, text } = await run(fixture(CONTRACT));

    expect(structured.recipient).toMatchObject({
      uei: 'N1C5QLNPJLS4',
      parent_recipient_name: 'FRANCISCO PARTNERS MANAGEMENT, L.P.',
      parent_uei: 'JGSNSER23GR6',
      parent_recipient_id: 'f96a8de9-a2b2-cc9d-cc9f-ec5976fb4c3b-P',
    });
    expect(text).toContain('**Parent UEI:** JGSNSER23GR6');
    expect(text).toContain(
      '**Parent Recipient ID (for get_recipient):** f96a8de9-a2b2-cc9d-cc9f-ec5976fb4c3b-P',
    );
  });

  it('returns the parent name alone when upstream has no parent identifiers', async () => {
    const { structured } = await run(fixture(LOAN));

    expect(structured.recipient).toMatchObject({
      uei: 'FJ4QL9QR39Z8',
      parent_recipient_name: 'PURDUE UNIVERSITY GLOBAL, INC.',
    });
    expect(structured.recipient).not.toHaveProperty('parent_uei');
    expect(structured.recipient).not.toHaveProperty('parent_recipient_id');
  });

  it('emits no place_of_performance key when every location field is null', async () => {
    const { structured, text } = await run(fixture(IDV));

    expect(structured).not.toHaveProperty('place_of_performance');
    expect(text).not.toContain('Place of Performance');
    expect(structured.recipient).toMatchObject({
      location: { city_name: 'ROUND ROCK', state_code: 'TX', country_code: 'USA' },
    });
  });
});

describe('usaspending_get_award — loan values (#68)', () => {
  it('returns the loan face value and subsidy cost of a direct loan', async () => {
    const { structured, text } = await run(fixture(LOAN));

    expect(structured).toMatchObject({
      category: 'loans',
      total_obligation: 0,
      total_loan_value: 46_402_867_113,
      total_subsidy_cost: 0,
    });
    expect(text).toContain('**Total Loan Value:** $46,402,867,113');
    expect(text).toContain('**Total Subsidy Cost:** $0');
  });

  it('omits the loan fields on non-loan awards, where upstream reports placeholder zeros', async () => {
    const grant = await run(fixture(GRANT));
    expect(grant.structured).not.toHaveProperty('total_loan_value');
    expect(grant.structured).not.toHaveProperty('total_subsidy_cost');
    expect(grant.text).not.toContain('Loan Value');

    const contract = await run(fixture(CONTRACT));
    expect(contract.structured).not.toHaveProperty('total_loan_value');
  });
});

describe('usaspending_get_award — null and absent blocks (#68)', () => {
  it('drops a recipient whose fields are all null or empty', async () => {
    const record = {
      ...fixture(GRANT),
      recipient: {
        recipient_hash: null,
        recipient_name: null,
        recipient_uei: null,
        parent_recipient_hash: null,
        parent_recipient_name: null,
        parent_recipient_uei: null,
        business_categories: [],
        location: { location_country_code: null, city_name: null, state_code: null },
      },
      place_of_performance: null,
      cfda_info: [],
    };
    const { structured, text } = await run(record);

    expect(structured).not.toHaveProperty('recipient');
    expect(structured).not.toHaveProperty('place_of_performance');
    expect(structured).not.toHaveProperty('assistance_listings');
    expect(text).not.toContain('### Recipient');
  });

  it('keeps the populated fields of a partial recipient and listing', async () => {
    const record: Record<string, unknown> = {
      ...fixture(GRANT),
      recipient: {
        recipient_name: 'PARTIAL RECIPIENT',
        recipient_uei: 'PARTIALUEI12',
        business_categories: null,
        location: { location_country_code: 'CAN', city_name: null, state_code: null },
      },
      cfda_info: [
        { cfda_number: null, cfda_title: null, federal_action_obligation_amount: null },
        { cfda_number: '10.001', cfda_title: null, federal_action_obligation_amount: 12.5 },
      ],
    };
    delete record.place_of_performance;
    const { structured, text } = await run(record);

    expect(structured.recipient).toEqual({
      recipient_name: 'PARTIAL RECIPIENT',
      uei: 'PARTIALUEI12',
      location: { country_code: 'CAN' },
    });
    expect(structured.assistance_listings).toEqual([{ number: '10.001', obligation: 12.5 }]);
    expect(text).toContain('- **10.001**: $12.5');
    expect(text).toContain('**Location:** CAN');
  });
});

describe('usaspending_get_award — executive compensation (#130)', () => {
  const OFFICERS = [
    { name: 'MATT  SEDLACEK', amount: 3_205_954 },
    { name: 'RAY  MCDUFFIE', amount: 1_049_477 },
    { name: 'SURI  DURVASULA', amount: 1_022_027 },
    { name: 'LEV  KATZ', amount: 942_687 },
    { name: 'JOHN  GARRETT', amount: 844_489 },
  ];
  const LINES = [
    '- MATT  SEDLACEK: $3,205,954',
    '- RAY  MCDUFFIE: $1,049,477',
    '- SURI  DURVASULA: $1,022,027',
    '- LEV  KATZ: $942,687',
    '- JOHN  GARRETT: $844,489',
  ];

  it.each([CONTRACT, IDV])(
    'returns the five named officers of %s in upstream order on both surfaces',
    async (id) => {
      const { structured, text } = await run(fixture(id));

      expect((structured.recipient as Record<string, unknown>).executive_compensation).toEqual(
        OFFICERS,
      );
      expect(text).toContain('**Executive Compensation:**');
      const positions = LINES.map((line) => text.indexOf(line));
      expect(positions.every((p) => p > text.indexOf('### Recipient'))).toBe(true);
      expect(positions).toEqual([...positions].sort((a, b) => a - b));
    },
  );

  it.each([GRANT, MULTI_LISTING_GRANT, COST_SHARE_GRANT, LOAN])(
    'omits executive_compensation when every officer row of %s is null',
    async (id) => {
      const { structured, text } = await run(fixture(id));

      expect(structured.recipient).toBeDefined();
      expect(structured.recipient).not.toHaveProperty('executive_compensation');
      expect(text).not.toContain('Executive Compensation');
    },
  );

  it('keeps a row with one member, drops empty rows, and emits a recipient from officers alone', async () => {
    const { structured, text } = await run({
      generated_unique_award_id: CONTRACT,
      executive_details: {
        officers: [
          { name: null, amount: null },
          { name: 'ONLY NAME', amount: null },
          { name: '', amount: 0 },
          { name: '', amount: null },
        ],
      },
    });

    expect(structured.recipient).toEqual({
      executive_compensation: [{ name: 'ONLY NAME' }, { amount: 0 }],
    });
    expect(text).toContain('### Recipient');
    expect(text).toContain('\n- ONLY NAME\n');
    expect(text).toContain('- N/A: $0');
  });

  it('ends the officer list before a funding agency line that follows it directly', async () => {
    const { text } = await run({
      generated_unique_award_id: CONTRACT,
      executive_details: { officers: [{ name: 'ONLY NAME', amount: 1 }] },
      funding_agency: { toptier_agency: { name: 'TOP' } },
    });

    expect(text).toContain('- ONLY NAME: $1\n\n**Funding Agency:** TOP');
  });

  it.each([null, { officers: null }, { officers: [] }])(
    'emits no recipient for executive_details %j and nothing else',
    async (details) => {
      const { structured, text } = await run({
        generated_unique_award_id: CONTRACT,
        executive_details: details,
      });

      expect(structured).not.toHaveProperty('recipient');
      expect(text).not.toContain('### Recipient');
    },
  );
});

describe('usaspending_get_award — awarding and funding offices (#130)', () => {
  it('returns both offices, the sub-tier code and abbreviation, and the funding slug on both surfaces', async () => {
    const { structured, text } = await run(fixture(MULTI_LISTING_GRANT));
    const hierarchy = {
      toptier_name: 'Department of Health and Human Services',
      toptier_code: '075',
      toptier_slug: 'department-of-health-and-human-services',
      subtier_name: 'National Institutes of Health',
      subtier_code: '7529',
      subtier_abbreviation: 'NIH',
    };

    expect(structured.awarding_agency).toEqual({
      ...hierarchy,
      office_name: 'NIH National Institute of Allergy and Infectious Diseases',
    });
    expect(structured.funding_agency).toEqual({
      ...hierarchy,
      office_name: 'NIH National Institute of Neurological Disorders and Stroke',
    });
    const line =
      'Department of Health and Human Services / National Institutes of Health (NIH) (code: 075) (sub-tier code: 7529) (slug: department-of-health-and-human-services)';
    expect(text).toContain(`**Awarding Agency:** ${line}`);
    expect(text).toContain(
      '**Awarding Office:** NIH National Institute of Allergy and Infectious Diseases',
    );
    expect(text).toContain(`**Funding Agency:** ${line}`);
    expect(text).toContain(
      '**Funding Office:** NIH National Institute of Neurological Disorders and Stroke',
    );
  });

  it('returns the offices of a contract', async () => {
    const { structured, text } = await run(fixture(CONTRACT));

    expect(structured.awarding_agency).toMatchObject({
      subtier_code: '3600',
      subtier_abbreviation: 'VA',
      office_name: 'TECHNOLOGY ACQUISITION CENTER NJ (36C10B)',
    });
    expect(structured.funding_agency).toMatchObject({
      toptier_slug: 'department-of-veterans-affairs',
      office_name: 'TECHNOLOGY ACQUISITION CENTER NJ (36C10B)',
    });
    expect(text).toContain('**Awarding Office:** TECHNOLOGY ACQUISITION CENTER NJ (36C10B)');
    expect(text).toContain('**Funding Office:** TECHNOLOGY ACQUISITION CENTER NJ (36C10B)');
    expect(text).toContain('(slug: department-of-veterans-affairs)\n**Funding Office:**');
  });

  it('omits a null or blank office, sub-tier code, abbreviation, and slug', async () => {
    const { structured, text } = await run({
      generated_unique_award_id: CONTRACT,
      awarding_agency: {
        office_agency_name: '',
        toptier_agency: { name: 'TOP', code: '001', slug: null },
        subtier_agency: { name: 'SUB', code: null, abbreviation: '' },
      },
      funding_agency: {
        office_agency_name: null,
        toptier_agency: { name: 'TOP', slug: null },
        subtier_agency: null,
      },
    });

    expect(structured.awarding_agency).toEqual({
      toptier_name: 'TOP',
      toptier_code: '001',
      subtier_name: 'SUB',
    });
    expect(structured.funding_agency).toEqual({ toptier_name: 'TOP' });
    expect(text).toMatch(/^\*\*Awarding Agency:\*\* TOP \/ SUB \(code: 001\)$/m);
    expect(text).toMatch(/^\*\*Funding Agency:\*\* TOP$/m);
    expect(text).not.toContain('Office:');
  });
});

describe('usaspending_get_award — cost share and funding opportunity (#130)', () => {
  it('returns non-federal and total funding of a cost-share grant on both surfaces', async () => {
    const { structured, text } = await run(fixture(COST_SHARE_GRANT));

    expect(structured).toMatchObject({
      total_obligation: 855_085,
      non_federal_funding: 213_771,
      total_funding: 1_068_856,
    });
    expect(text).toContain('**Non-Federal Funding:** $213,771');
    expect(text).toContain('**Total Funding:** $1,068,856');
  });

  it('keeps a zero non_federal_funding on a grant', async () => {
    const { structured, text } = await run(fixture(MULTI_LISTING_GRANT));

    expect(structured).toMatchObject({ non_federal_funding: 0, total_funding: 976_983_003.37 });
    expect(text).toContain('**Non-Federal Funding:** $0');
    expect(text).toContain('**Total Funding:** $976,983,003.37');
  });

  it('keeps total_funding when non_federal_funding is null, as on direct payments', async () => {
    const { structured, text } = await run({
      ...fixture(GRANT),
      category: 'direct payment',
      non_federal_funding: null,
      total_funding: 5_000_000,
    });

    expect(structured).not.toHaveProperty('non_federal_funding');
    expect(structured.total_funding).toBe(5_000_000);
    expect(text).not.toContain('Non-Federal Funding');
  });

  it('names the awards that carry cost share without reusing the "other assistance" group name', () => {
    // "other assistance" is award search's group for 09/11/-1/F005/F008/F009/F010, not "the rest".
    expect(getAwardTool.description).not.toContain('other assistance awards');
    expect(getAwardTool.output.shape.non_federal_funding.description).toContain('loans');
    expect(getAwardTool.output.shape.total_funding.description).toContain('loans');
  });

  /**
   * Two routes to "none": the loan sends placeholder zeros and an all-null opportunity,
   * which the handler drops; contracts and IDVs send none of the three keys. Each row
   * states what its record sends, so a row whose record sent nothing is read as such.
   */
  it.each([
    {
      id: LOAN,
      sends: {
        non_federal_funding: 0,
        total_funding: 0,
        funding_opportunity: { number: null, goals: null },
      },
    },
    { id: CONTRACT, sends: {} },
    { id: IDV, sends: {} },
  ])('returns no cost share or funding opportunity for $id', async ({ id, sends }) => {
    const record = fixture(id);
    const keys = ['non_federal_funding', 'total_funding', 'funding_opportunity'];
    expect(Object.fromEntries(keys.filter((k) => k in record).map((k) => [k, record[k]]))).toEqual(
      sends,
    );

    const { structured, text } = await run(record);

    for (const key of keys) expect(structured, key).not.toHaveProperty(key);
    for (const label of ['Non-Federal Funding', 'Total Funding', 'Funding Opportunity'])
      expect(text, label).not.toContain(label);
  });

  it.each([CONTRACT, IDV])(
    'returns cost share and a funding opportunity a %s record sends, as sent: the only category gate is the loan one',
    async (id) => {
      const { structured, text } = await run({
        ...fixture(id),
        non_federal_funding: 12_500,
        total_funding: 50_000,
        funding_opportunity: { number: 'PA-24-254', goals: null },
      });

      expect(structured).toMatchObject({
        non_federal_funding: 12_500,
        total_funding: 50_000,
        funding_opportunity: { number: 'PA-24-254' },
      });
      expect(text).toContain('**Non-Federal Funding:** $12,500');
      expect(text).toContain('**Total Funding:** $50,000');
      expect(text).toContain('### Funding Opportunity');
      expect(text).toContain('**Number:** PA-24-254');
    },
  );

  it('returns the number and goals of a funding opportunity on both surfaces', async () => {
    const { structured, text } = await run(fixture(GRANT));
    const goals =
      'FUNDING OPPORTUNITY GOALS THIS WATER AND ENERGY EFFICIENCY GRANTS NOFO PROVIDES FUNDING FOR PROJECTS THAT RESULT IN QUANTIFIABLE WATER SAVINGS';

    expect(structured.funding_opportunity).toEqual({ number: 'R-R-DO-24-026', goals });
    expect(text).toContain('### Funding Opportunity');
    expect(text).toContain('**Number:** R-R-DO-24-026');
    expect(text).toContain(`**Goals:** ${goals}`);
  });

  it('drops the no-goals-text sentence and keeps the number', async () => {
    const { structured, text } = await run(fixture(MULTI_LISTING_GRANT));

    expect(structured.funding_opportunity).toEqual({ number: 'PA-24-254' });
    expect(text).toContain('**Number:** PA-24-254');
    expect(text).not.toContain('**Goals:**');
    expect(text).not.toContain('ISSUED PRIOR TO THE AVAILABILITY');
  });

  it('omits a funding opportunity whose members are both NOT APPLICABLE', async () => {
    const { structured, text } = await run(fixture(COST_SHARE_GRANT));

    expect(structured).not.toHaveProperty('funding_opportunity');
    expect(text).not.toContain('Funding Opportunity');
    expect(text).not.toContain('NOT APPLICABLE');
  });

  it.each([
    [{ number: ' not applicable ', goals: 'Real goals' }, { goals: 'Real goals' }],
    [{ number: 'PA-1', goals: ' Not Applicable' }, { number: 'PA-1' }],
    [
      {
        number: 'PA-2',
        goals:
          ' the funding opportunity was issued prior to the availability of the funding opportunity goals text data element ',
      },
      { number: 'PA-2' },
    ],
    [{ number: '', goals: '   ' }, undefined],
    [{ number: null, goals: null }, undefined],
    [null, undefined],
  ])('reads funding_opportunity %j as %j', async (sent, expected) => {
    const { structured } = await run({
      ...fixture(GRANT),
      funding_opportunity: sent,
    });

    if (expected === undefined) expect(structured).not.toHaveProperty('funding_opportunity');
    else expect(structured.funding_opportunity).toEqual(expected);
  });
});
