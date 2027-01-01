/**
 * @fileoverview Cross-award transaction pages and the independent count request.
 * @module tests/tools/search-transactions.tool.test
 */
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { createFetchMock, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchTransactionsTool } from '@/mcp-server/tools/definitions/search-transactions.tool.js';
import { initUSASpendingService } from '@/services/usaspending/usaspending-service.js';
import { renderedContentText } from '../helpers/tool-result.js';

const baseUrl = 'https://api.usaspending.gov/api/v2/';
const http = createFetchMock();
const row = {
  'Award ID': '7200AA22C00044',
  generated_internal_id: 'CONT_AWD_7200AA22C00044_7200_-NONE-_-NONE-',
  Mod: 'P00013',
  'Action Date': '2025-02-11',
  'Action Type': 'F',
  'Transaction Amount': -103776404.52,
  'Transaction Description': 'Scope | update\nSecond line',
  'Recipient Name': 'CHEMONICS INTERNATIONAL, INC.',
  'Recipient UEI': 'DSUSFJFR9A33',
  recipient_id: '71710641-1c0a-d4c7-a593-1c039ee88fa2-C',
  'Awarding Agency': 'Agency for International Development',
  'Awarding Sub Agency': 'USAID',
  'Award Type': 'DEFINITIVE CONTRACT',
  'Loan Value': 0,
  'Subsidy Cost': 0,
};
const page = {
  results: [row, { ...row, Mod: 'P00014', 'Transaction Amount': 0 }],
  page_metadata: { page: 1, hasNext: false },
};
const buckets = { contracts: 2, grants: 0, loans: 0, other: 0, idvs: 0, direct_payments: 0 };
const counts = { results: buckets };
const pages = (payload: unknown = page, total: unknown = counts) => {
  http.route({
    method: 'POST',
    match: `${baseUrl}search/spending_by_transaction/`,
    respond: Response.json(payload),
  });
  http.route({
    method: 'POST',
    match: `${baseUrl}search/spending_by_transaction_count/`,
    respond: Response.json(total),
  });
};

beforeEach(() => {
  initUSASpendingService({} as AppConfig, {} as StorageService, { baseUrl, timeoutMs: 45_000 });
  http.reset();
  http.install();
});
afterEach(() => {
  http.restore();
  vi.useRealTimers();
});

describe('search transactions', () => {
  it('applies the parent award band to actions and their count, with both dates in range', async () => {
    pages();
    const result = await runToolContract(searchTransactionsTool, {
      filters: {
        award_amount_min: 0.01,
        award_amount_max: 999.99,
        date_type: 'new_awards_only',
        time_period_start: '2024-10-01',
        time_period_end: '2025-09-30',
      },
    });
    expect(result.structuredContent).toMatchObject({
      applied_date_type: 'new_awards_only',
      applied_award_amount_min: 0.01,
      applied_award_amount_max: 999.99,
    });
    for (const part of ['0.01', '999.99', 'new_awards_only'])
      expect(renderedContentText(result)).toContain(part);
    expect(http.calls).toHaveLength(2);
    for (const c of http.calls)
      expect(await c.request.json()).toMatchObject({
        filters: {
          award_amounts: [{ lower_bound: 0.01, upper_bound: 999.99 }],
          time_period: [
            { start_date: '2024-10-01', end_date: '2025-09-30', date_type: 'new_awards_only' },
          ],
        },
      });
  });
  it('names zero and preserves unknown-total guidance on an empty page', async () => {
    pages({ results: [], page_metadata: { page: 2, hasNext: false } }, {});
    const result = await runToolContract(searchTransactionsTool, {
      page: 2,
      filters: { award_amount_max: 0 },
    });
    expect(result.structuredContent).toMatchObject({
      notice: expect.stringContaining('award_amount_max=0'),
    });
    expect(renderedContentText(result)).toContain('award_amount_max=0');
    expect(renderedContentText(result)).toContain('did not supply a total');
  });
  it('keeps modifications of the same award, signed amounts, IDs and multiline text', async () => {
    pages();
    const r = await runToolContract(searchTransactionsTool, { order: 'asc' });
    expect(r.structuredContent).toMatchObject({
      results: [
        {
          award_id: '7200AA22C00044',
          modification_number: 'P00013',
          action_type: 'F',
          transaction_amount: -103776404.52,
          recipient_id: row.recipient_id,
          uei: 'DSUSFJFR9A33',
        },
        { modification_number: 'P00014', transaction_amount: 0 },
      ],
      page_metadata: { page: 1, limit: 10, total: 2, has_next: false },
      applied_award_type_codes: 'A, B, C, D',
    });
    expect(JSON.stringify(r.structuredContent)).not.toContain('loan_value');
    const text = renderedContentText(r);
    for (const value of [
      'P00013',
      'P00014',
      '-$103,776,404.52',
      '$0',
      'Scope | update\nSecond line',
      'USAID',
      row.recipient_id,
      row.generated_internal_id,
    ])
      expect(text).toContain(value);
    const sent = await Promise.all(http.calls.map((c) => c.request.json()));
    expect(sent).toContainEqual({ filters: { award_type_codes: ['A', 'B', 'C', 'D'] } });
    expect(sent).toContainEqual(
      expect.objectContaining({
        sort: 'Transaction Amount',
        order: 'asc',
        filters: { award_type_codes: ['A', 'B', 'C', 'D'] },
      }),
    );
  });
  it('sums all six groups with identical mixed filters on search and count', async () => {
    pages(
      { ...page, page_metadata: { page: 1, hasNext: true } },
      { results: { contracts: 2, grants: 3, loans: 4, idvs: 5, other: 6, direct_payments: 7 } },
    );
    const r = await runToolContract(searchTransactionsTool, {
      sort: 'Action Date',
      limit: 2,
      filters: {
        award_type_codes: ['A', 'grants', 'loans', 'IDV_A', '09', '06'],
        time_period_start: '2025-1-1',
        time_period_end: '2025-1-2',
        recipient_name: 'Example',
      },
    });
    expect(r.structuredContent).toMatchObject({
      page_metadata: { total: 27, has_next: true },
      applied_recipient_name: 'Example',
      applied_time_period_start: '2025-01-01',
    });
    const sent = await Promise.all(http.calls.map((c) => c.request.json()));
    expect(sent).toHaveLength(2);
    for (const request of sent)
      expect(request).toMatchObject({
        filters: {
          award_type_codes: [
            'A',
            '02',
            '03',
            '04',
            '05',
            'F001',
            'F002',
            '07',
            '08',
            'F003',
            'F004',
            'IDV_A',
            '09',
            '06',
          ],
          time_period: [{ start_date: '2025-01-01', end_date: '2025-01-02' }],
          recipient_search_text: ['Example'],
        },
      });
  });
  it('preserves numeric strings and loan data even on actions with no type label', async () => {
    pages(
      {
        ...page,
        results: [
          {
            'Transaction Amount': '0.00',
            'Loan Value': 50000,
            'Subsidy Cost': -12.25,
            'Award Type': null,
            Mod: null,
          },
          { 'Transaction Amount': null, 'Loan Value': 0, 'Subsidy Cost': 0 },
        ],
      },
      { results: { ...buckets, contracts: 0, loans: 2 } },
    );
    const r = await runToolContract(searchTransactionsTool, {
      filters: { award_type_codes: ['07', 'F004'] },
    });
    expect(r.structuredContent).toMatchObject({
      results: [
        { transaction_amount: 0, loan_value: 50000, subsidy_cost: -12.25 },
        { loan_value: 0, subsidy_cost: 0 },
      ],
    });
    expect(renderedContentText(r)).toContain('-$12.25');
    expect(renderedContentText(r)).toContain('$50,000');
  });
  it.each([{}, { results: { contracts: 2 } }, { results: { ...buckets, contracts: 1 } }])(
    'withholds an incomplete or contradictory count %#',
    async (incomplete) => {
      pages(page, incomplete);
      const r = await runToolContract(searchTransactionsTool, {});
      expect(r.isError).toBeFalsy();
      expect(r.structuredContent).toMatchObject({
        results: [{ modification_number: 'P00013' }, { modification_number: 'P00014' }],
        unavailable_sections: [{ section: 'total' }],
      });
      expect(r.structuredContent).not.toHaveProperty('totalCount');
      expect(renderedContentText(r)).toContain('total');
    },
  );
  it('cancels a stalled count once its grace expires', async () => {
    vi.useFakeTimers();
    let aborted = false;
    http.route({
      method: 'POST',
      match: `${baseUrl}search/spending_by_transaction/`,
      respond: Response.json(page),
    });
    http.route({
      method: 'POST',
      match: `${baseUrl}search/spending_by_transaction_count/`,
      respond: (req) =>
        new Promise<Response>((_, reject) =>
          req.signal.addEventListener('abort', () => {
            aborted = true;
            reject(req.signal.reason);
          }),
        ),
    });
    const answer = runToolContract(searchTransactionsTool, {});
    await vi.advanceTimersByTimeAsync(2500);
    expect((await answer).structuredContent).toMatchObject({
      unavailable_sections: [{ section: 'total', reason: 'api_timeout' }],
    });
    expect(aborted).toBe(true);
  });
  it('warns when the next request lands on the provider’s unreliable window boundary', async () => {
    pages(
      { results: [row], page_metadata: { page: 49999, hasNext: true } },
      { results: { ...buckets, contracts: 60000 } },
    );
    const result = await runToolContract(searchTransactionsTool, { page: 49999, limit: 1 });
    expect(result.structuredContent).toMatchObject({ page_metadata: { has_next: true } });
    expect(renderedContentText(result)).toContain('50,000');
    expect(renderedContentText(result)).toContain('Narrow');
  });

  it('does not present an exhausted page as no matches', async () => {
    pages({ results: [], page_metadata: { page: 3, hasNext: false } });
    const r = await runToolContract(searchTransactionsTool, { limit: 1, page: 3 });
    expect(renderedContentText(r)).toContain('past the end');
  });
  it('discloses a known empty set and a clamped limit', async () => {
    pages(
      { results: [], page_metadata: { page: 1, hasNext: false } },
      { results: { ...buckets, contracts: 0 } },
    );
    const r = await runToolContract(searchTransactionsTool, { limit: 101 });
    expect(r.structuredContent).toMatchObject({
      totalCount: 0,
      limitClamp: { requested: 101, applied: 100 },
    });
    expect(renderedContentText(r)).toContain('No transactions');
  });
  it('stops at the last complete page in the window, even at uneven limits', async () => {
    pages(
      { results: [row], page_metadata: { page: 505, hasNext: true } },
      { results: { ...buckets, contracts: 60000 } },
    );
    const r = await runToolContract(searchTransactionsTool, { limit: 99, page: 505 });
    expect(r.structuredContent).toMatchObject({ page_metadata: { has_next: false, total: 60000 } });
    expect(renderedContentText(r)).toContain('Narrow');
  });
  it.each([
    [{ limit: 100, page: 501 }, 'pagination_limit_exceeded'],
    [{ filters: { action_type: 'F' } }, 'invalid_arguments'],
    [{ filters: { award_amount_min: 1, award_amount_max: 0 } }, 'award_amount_range_inverted'],
    [{ filters: { date_type: 'new_awards_only' } }, 'date_type_requires_range'],
    [{ filters: { time_period_end: '2000-01-01' } }, 'date_before_earliest'],
    [{ filters: { assistance_listings: ['97.047'] } }, 'assistance_listings_type_mismatch'],
    [{ filters: { keywords: ['ab'] } }, 'invalid_keyword'],
  ] as const)(
    'rejects %j before sending a request',
    async (params: Record<string, unknown>, reason) => {
      const r = await runToolContract(searchTransactionsTool, params);
      expect(r.structuredContent).toMatchObject({ error: { data: { reason } } });
      expect(http.calls).toHaveLength(0);
    },
  );
});
