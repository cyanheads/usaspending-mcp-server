/**
 * @fileoverview Spending level, loan measure and country selection through the service.
 * @module tests/tools/spending-measures.test
 */

import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import type { StorageService } from '@cyanheads/mcp-ts-core/storage';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spendingByCategoryTool } from '@/mcp-server/tools/definitions/spending-by-category.tool.js';
import { spendingByGeographyTool } from '@/mcp-server/tools/definitions/spending-by-geography.tool.js';
import { spendingOverTimeTool } from '@/mcp-server/tools/definitions/spending-over-time.tool.js';
import { USASpendingService } from '@/services/usaspending/usaspending-service.js';
import { renderedContentText } from '../helpers/tool-result.js';

const baseUrl = 'https://api.usaspending.gov/api/v2/';
const dates = { time_period_start: '2024-10-01', time_period_end: '2025-09-30' };
const period = [{ start_date: '2024-10-01', end_date: '2025-09-30' }];
const geography = { scope: 'place_of_performance', geo_layer: 'state' } as const;
const fetchMock = vi.fn<typeof fetch>();
const reply = (results: unknown[]) => fetchMock.mockResolvedValueOnce(Response.json({ results }));
const sent = () => JSON.parse(String(fetchMock.mock.lastCall?.[1]?.body));

vi.mock('@/services/usaspending/usaspending-service.js', async (original) => ({
  ...(await original<typeof import('@/services/usaspending/usaspending-service.js')>()),
  getUSASpendingService: () =>
    new USASpendingService({} as AppConfig, {} as StorageService, { baseUrl, timeoutMs: 45_000 }),
}));

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe('loan measures', () => {
  it.each(['07', '08', 'F003', 'F004', 'loans', 'A, F003', undefined])(
    'explains possible loan subsidy on category results for %s',
    async (award_type_codes) => {
      reply([{ code: '14.117', amount: -12 }]);
      const result = await runToolContract(spendingByCategoryTool, {
        category: 'cfda',
        filters: { award_type_codes, ...dates },
      });
      const text = renderedContentText(result);
      for (const part of [
        'original subsidy cost',
        'negative',
        'loan_value',
        'total_face_value_loan_amount',
      ]) {
        expect(result.structuredContent).toHaveProperty('notice', expect.stringContaining(part));
        expect(text).toContain(part);
      }
    },
  );

  it('keeps time-series scope, zero loans and a conditional notice on both surfaces', async () => {
    reply([{ time_period: { fiscal_year: '2025' }, Loan_Obligations: 0, aggregated_amount: 0 }]);
    const result = await runToolContract(spendingOverTimeTool, {
      group: 'fiscal_year',
      filters: { ...dates, award_type_codes: ['A', '08'] },
    });
    expect(result.structuredContent).toHaveProperty('results', [
      { time_period: { fiscal_year: '2025' }, loans: 0, aggregated_amount: 0 },
    ]);
    expect(result.structuredContent).toHaveProperty('notice', expect.stringContaining('A, 08'));
    expect(renderedContentText(result)).toContain('original subsidy cost');
  });

  it('includes the unrestricted geography default and composes notices', async () => {
    reply([]);
    const result = await runToolContract(spendingByGeographyTool, geography);
    expect(result.structuredContent).toHaveProperty(
      'applied_award_type_codes',
      expect.stringContaining('07'),
    );
    expect(result.structuredContent).toHaveProperty(
      'notice',
      expect.stringContaining('original subsidy cost'),
    );
    expect(renderedContentText(result)).toContain('No spending data matched');
  });

  it.each([
    ['naics', {}],
    ['psc', {}],
    ['awarding_agency', { award_type_codes: ['A', '02'] }],
    ['funding_agency', { naics_codes: ['54'] }],
    ['funding_agency', { psc_codes: ['Y1'] }],
    ['funding_agency', { extent_competed_type_codes: ['C'] }],
    ['funding_agency', { set_aside_type_codes: ['SBA'] }],
    ['funding_agency', { contract_pricing_type_codes: ['J'] }],
  ])('omits subsidy guidance for %s with %j', async (category, filters) => {
    reply([]);
    const result = await runToolContract(spendingByCategoryTool, {
      category,
      filters: { ...dates, ...filters },
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toHaveProperty(
      'notice',
      expect.stringContaining('Page 1 returned no results'),
    );
    expect(renderedContentText(result)).not.toContain('subsidy');
  });

  it('omits the notice for the time-series contract default and subawards', async () => {
    for (const subawards of [false, true]) {
      reply([]);
      const result = await runToolContract(spendingOverTimeTool, {
        group: 'month',
        filters: subawards ? { award_type_codes: ['A', '07'] } : {},
        subawards,
      });
      expect(result.isError).toBeFalsy();
      expect(renderedContentText(result)).not.toContain('subsidy');
    }
  });
});

describe('spending level and geography', () => {
  it.each(['transactions', 'awards', 'award_financial'] as const)(
    'sends normalized dates under %s and preserves monetary scope',
    async (spending_level) => {
      reply([
        { code: 'Z', amount: 10, total_outlays: 0 },
        { code: '1', amount: -5, total_outlays: null },
        { code: 'Q', amount: 8, total_outlays: 34 },
      ]);
      const result = await runToolContract(spendingByCategoryTool, {
        category: 'defc',
        spending_level,
        filters: { ...dates, time_period_start: '2024-10-1', award_type_codes: 'grants' },
      });
      expect(sent()).toMatchObject({ spending_level, filters: { time_period: period } });
      expect(result.structuredContent).toHaveProperty('applied_spending_level', spending_level);
      expect(renderedContentText(result)).toContain(spending_level);
      if (spending_level === 'transactions') {
        expect(result.structuredContent).toHaveProperty('results', [
          { code: 'Z', amount: 10 },
          { code: '1', amount: -5 },
          { code: 'Q', amount: 8 },
        ]);
        expect(renderedContentText(result)).not.toContain('Outlays');
      } else {
        expect(result.structuredContent).toHaveProperty('results', [
          { code: 'Z', amount: 10, total_outlays: 0 },
          { code: '1', amount: -5 },
          { code: 'Q', amount: 8, total_outlays: 34 },
        ]);
        const text = renderedContentText(result);
        expect(text).toContain('Outlays');
        expect(text).toContain('$34');
        expect(text).toContain('$0');
        expect(text).toContain(spending_level === 'awards' ? 'whole-award' : 'File C');
      }
    },
  );

  it('filters File C rows by code at the provider and identifies financial obligations', async () => {
    reply([{ amount: 10, total_outlays: 3, code: 'Z' }]);
    const result = await runToolContract(spendingByCategoryTool, {
      category: 'defc',
      spending_level: 'award_financial',
      filters: { def_codes: ['z'], time_period_end: '2025-09-30' },
    });
    expect(sent()).toMatchObject({
      filters: {
        def_codes: ['Z'],
        time_period: [{ start_date: '2007-10-01', end_date: '2025-09-30' }],
      },
    });
    expect(result.structuredContent).toHaveProperty('notice', expect.stringContaining('File C'));
    expect(renderedContentText(result)).toContain('2007-10-01');
    expect(renderedContentText(result)).not.toContain('original subsidy cost');
  });

  it('rejects conflicting levels before any directory or spending request', async () => {
    const filters = { agency_name: 'Department of Defense' };
    const badCategory = await runToolContract(spendingByCategoryTool, {
      category: 'cfda',
      spending_level: 'award_financial',
      filters,
    });
    const badGeography = await runToolContract(spendingByGeographyTool, {
      ...geography,
      spending_level: 'awards',
      subawards: true,
      filters,
    });
    for (const result of [badCategory, badGeography]) {
      expect(result.structuredContent).toMatchObject({
        error: {
          data: {
            reason: 'incompatible_spending_level',
            recovery: { hint: expect.stringContaining('transactions') },
          },
        },
      });
      expect(renderedContentText(result)).toContain('transactions');
    }
    const unsupported = await runToolContract(spendingByGeographyTool, {
      ...geography,
      spending_level: 'award_financial',
      filters,
    } as never);
    expect(unsupported.structuredContent).toMatchObject({ error: { code: -32602 } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('selects country codes on the whole aggregate before limiting by obligations', async () => {
    reply([
      { shape_code: 'USA', aggregated_amount: 100, total_outlays: 200 },
      { shape_code: 'AX2', aggregated_amount: 5, total_outlays: 4 },
      { shape_code: 'UKR', aggregated_amount: 8, per_capita: 2, total_outlays: 0 },
    ]);
    const result = await runToolContract(spendingByGeographyTool, {
      ...geography,
      geo_layer: 'country',
      spending_level: 'awards',
      filters: dates,
      limit: 1,
      shape_codes: ['ukr', 'AX2', 'UKR', 'NY'],
    });
    expect(sent()).toEqual({
      ...geography,
      geo_layer: 'country',
      spending_level: 'awards',
      subawards: false,
      filters: { time_period: period },
    });
    expect(result.structuredContent).toMatchObject({
      applied_spending_level: 'awards',
      applied_shape_codes: 'UKR, AX2, NY',
      results: [{ shape_code: 'UKR', aggregated_amount: 8, per_capita: 2, total_outlays: 0 }],
      total_areas_available: 3,
      total: 1,
      truncated: true,
      truncationCeiling: 8,
    });
    const text = renderedContentText(result);
    for (const value of [
      'Outlays',
      '$0',
      'NY matched no country',
      'total subsidy cost',
      'whole-award',
    ]) {
      expect(text).toContain(value);
    }
  });

  it.each([undefined, 'transactions'] as const)(
    'preserves recipient-location subawards for %s',
    async (spending_level) => {
      reply([
        { shape_code: '', aggregated_amount: -2, population: null, total_outlays: null },
        { shape_code: 'AX2', aggregated_amount: 0, total_outlays: 6 },
      ]);
      const result = await runToolContract(spendingByGeographyTool, {
        scope: 'recipient_location',
        geo_layer: 'country',
        spending_level,
        subawards: true,
        filters: dates,
      });
      expect(sent()).toMatchObject({
        filters: { time_period: period },
        scope: 'recipient_location',
        subawards: true,
      });
      expect(result.structuredContent).toMatchObject({
        applied_spending_level: 'subawards',
        applied_subawards: true,
      });
      expect(result.structuredContent).toHaveProperty('results', [
        { shape_code: 'AX2', aggregated_amount: 0 },
        { aggregated_amount: -2 },
      ]);
      const text = renderedContentText(result);
      expect(text).toContain('no recorded country');
      expect(text).toContain('AX2');
      expect(text).not.toMatch(/subsidy|Outlays/);
    },
  );

  it('rejects malformed country shapes without widening location inputs', async () => {
    for (const args of [
      { shape_codes: ['U.K'] },
      { filters: { recipient_location: { country: 'AX2' } } },
    ]) {
      const result = await runToolContract(spendingByGeographyTool, {
        ...geography,
        geo_layer: 'country',
        ...args,
      });
      expect(result.structuredContent).toMatchObject({ error: { code: -32602 } });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('default transaction requests', () => {
  it('keeps prime filters, signed obligations and sparse outlays', async () => {
    reply([{ code: '14.117', amount: -12, total_outlays: null }]);
    const response = await runToolContract(spendingByCategoryTool, {
      category: 'cfda',
      filters: { ...dates, award_type_codes: ['07', '08'], assistance_listings: ['14.117'] },
    });
    expect(sent()).toEqual({
      filters: { time_period: period, award_type_codes: ['07', '08'], program_numbers: ['14.117'] },
      limit: 10,
      page: 1,
    });
    expect(response.structuredContent).toHaveProperty('results', [{ code: '14.117', amount: -12 }]);
    expect(renderedContentText(response)).toContain('14.117');
    expect(renderedContentText(response)).not.toContain('Outlays');
  });
});
