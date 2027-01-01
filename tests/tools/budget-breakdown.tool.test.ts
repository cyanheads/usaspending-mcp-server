/**
 * @fileoverview Spending Explorer requests through the real service and MCP result builder.
 * @module tests/tools/budget-breakdown.tool.test
 */
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { createFetchMock, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { budgetBreakdownTool } from '@/mcp-server/tools/definitions/budget-breakdown.tool.js';
import { initUSASpendingService } from '@/services/usaspending/usaspending-service.js';
import { renderedContentText } from '../helpers/tool-result.js';

const baseUrl = 'https://api.usaspending.gov/api/v2/';
const http = createFetchMock();
const calendar = (years: number[][]) => ({
  available_periods: years.map(([year, month]) => ({
    submission_fiscal_year: year,
    submission_fiscal_month: month,
  })),
});
const published = calendar([
  [2025, 12],
  [2026, 4],
  [2026, 3],
  [2025, 12],
]);
const response = {
  total: 30,
  end_date: '2026-01-31T00:00:00Z',
  results: [
    { id: null, code: null, name: 'Unreported Data', amount: -12 },
    { id: '050', code: '050', name: 'National Defense', amount: 42 },
    { id: '570', code: '570', name: 'Medicare', amount: 0 },
  ],
};
function routes(data: unknown = response, periods: unknown = published, status = 200) {
  http.route({
    method: 'GET',
    match: `${baseUrl}references/submission_periods/`,
    respond: Response.json(periods),
  });
  http.route({
    method: 'POST',
    match: `${baseUrl}spending/`,
    respond: Response.json(data, { status }),
  });
}
beforeEach(() => {
  initUSASpendingService({} as AppConfig, {} as StorageService, { baseUrl, timeoutMs: 45_000 });
  http.reset();
  http.install();
});
afterEach(() => {
  http.restore();
  vi.useRealTimers();
});

describe('budget breakdown', () => {
  it('uses the latest published pair and keeps signed adjustments and zero on both surfaces', async () => {
    routes();
    const result = await runToolContract(budgetBreakdownTool, { breakdown: 'budget_function' });
    expect(result.structuredContent).toMatchObject({
      fiscal_year: 2026,
      period: 4,
      end_date: '2026-01-31',
      total: 30,
      totalCount: 3,
      results: [
        { code: '050', amount: 42 },
        { id: '570', amount: 0 },
        { name: 'Unreported Data', amount: -12 },
      ],
    });
    const text = renderedContentText(result);
    for (const fact of [
      '2026-01-31',
      '050',
      'National Defense',
      '$42',
      '$0',
      'Unreported Data',
      '-$12',
      '$30',
    ])
      expect(text).toContain(fact);
  });

  it.each([
    [{ fiscal_year: 2025 }, 2025, 12],
    [{ period: 12 }, 2025, 12],
    [{ fiscal_year: 2026, period: 3 }, 2026, 3],
  ] as const)(
    'resolves %j from the calendar and intersects every filter',
    async (selection, fy, period) => {
      routes({
        end_date: '2025-09-30',
        total: 7,
        results: [
          { id: '6479', code: '1126', name: 'A | B', amount: 7, account_number: '036-1126' },
        ],
      });
      const filters = {
        budget_function: '050',
        budget_subfunction: '051',
        object_class: '10',
        agency_id: 561,
      };
      const result = await runToolContract(budgetBreakdownTool, {
        breakdown: 'federal_account',
        filters,
        ...selection,
      });
      expect(await http.calls[1]?.request.json()).toEqual({
        type: 'federal_account',
        filters: {
          fy,
          period,
          budget_function: '050',
          budget_subfunction: '051',
          object_class: '10',
          agency: 561,
        },
      });
      expect(result.structuredContent).toMatchObject({
        filters,
        results: [{ id: '6479', account_number: '036-1126' }],
      });
      const text = renderedContentText(result);
      for (const fact of ['036-1126', '6479', '051', '561', 'A | B']) expect(text).toContain(fact);
    },
  );

  it('ranks before applying the limit and leaves the upstream total intact', async () => {
    routes();
    const result = await runToolContract(budgetBreakdownTool, {
      breakdown: 'budget_function',
      limit: 1,
    });
    expect(result.structuredContent).toMatchObject({
      total: 30,
      totalCount: 3,
      truncated: true,
      results: [{ id: '050' }],
    });
    expect(renderedContentText(result)).toContain('limit to 3');
  });
  it('keeps a null total unknown and explains an empty intersection', async () => {
    routes({ total: null, end_date: '2026-01-31', results: [] });
    const result = await runToolContract(budgetBreakdownTool, {
      breakdown: 'agency',
      filters: { object_class: 'ZZ' },
    });
    expect(result.structuredContent).toMatchObject({ results: [], total: null, totalCount: 0 });
    expect(renderedContentText(result)).toContain('unknown');
    expect(renderedContentText(result)).toContain('No rows');
  });
  it('names a published pair for an unavailable period without requesting spending', async () => {
    routes();
    const result = await runToolContract(budgetBreakdownTool, {
      breakdown: 'object_class',
      fiscal_year: 2026,
      period: 12,
    });
    expect(result.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'unpublished_period',
          retryable: false,
          recovery: { hint: expect.stringContaining('2026') },
        },
      },
    });
    expect(renderedContentText(result)).toContain('period 4');
    expect(http.calls).toHaveLength(1);
  });
  it.each([
    { period: 1 },
    { period: 13 },
    { fiscal_year: 2016 },
    { limit: 0 },
    { filters: { agency: 561 } },
  ])('rejects %j before I/O', async (invalid: Record<string, unknown>) => {
    const result = await runToolContract(budgetBreakdownTool, {
      breakdown: 'budget_subfunction',
      ...invalid,
    });
    expect(result.isError).toBe(true);
    expect(http.calls).toHaveLength(0);
  });
  it.each([{}, calendar([]), calendar([[2026, 15]])])(
    'does not infer an empty result from a broken calendar',
    async (bad) => {
      routes(response, bad);
      const result = await runToolContract(budgetBreakdownTool, { breakdown: 'agency' });
      expect(result.structuredContent).toMatchObject({
        error: { data: { reason: 'api_unavailable' } },
      });
      expect(http.calls).toHaveLength(1);
    },
  );
  it('keeps a rejected agency distinct from an unavailable reporting period', async () => {
    routes(
      { detail: 'Agency ID provided does not correspond to a toptier agency' },
      published,
      400,
    );
    const result = await runToolContract(budgetBreakdownTool, {
      breakdown: 'object_class',
      filters: { agency_id: 36 },
    });
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason: 'api_rejected', retryable: false } },
    });
    expect(renderedContentText(result)).toContain('usaspending_get_agency');
  });
  it('rejects an absent row list instead of returning an empty success', async () => {
    routes({ end_date: '2026-01-31', total: 0 });
    const result = await runToolContract(budgetBreakdownTool, { breakdown: 'budget_function' });
    expect(result.structuredContent).toMatchObject({
      error: { data: { reason: 'api_unavailable' } },
    });
  });
});
