/**
 * @fileoverview Tests for disaster-spending tool.
 * @module tests/tools/disaster-spending.tool.test
 */

import { createMockContext, getEnrichment, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { disasterSpendingTool } from '@/mcp-server/tools/definitions/disaster-spending.tool.js';
import { advertisedProperty, loadWithClampLimits } from '../helpers/clamp-mode.js';

const mockGetDisasterOverview = vi.fn();
const mockGetDisasterByAgency = vi.fn();
const mockGetDisasterByCfda = vi.fn();
const mockGetDisasterByRecipient = vi.fn();
const mockGetDisasterByGeography = vi.fn();

vi.mock('@/services/usaspending/usaspending-service.js', () => ({
  getUSASpendingService: () => ({
    disasterDeadline: () => Date.now() + 45_000,
    getDisasterAmountCodes: async () => ['L', 'M', 'N', 'O', 'P', 'U', 'V'],
    getDisasterOverview: mockGetDisasterOverview,
    getDisasterByAgency: mockGetDisasterByAgency,
    getDisasterByCfda: mockGetDisasterByCfda,
    getDisasterByRecipient: mockGetDisasterByRecipient,
    getDisasterByGeography: mockGetDisasterByGeography,
  }),
}));

describe('disasterSpendingTool', () => {
  // Mocks are module-level; clear call history between tests so per-test call
  // indexing (mock.calls[0], mock.calls[1]) reflects only the current test.
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns overview data for dimension=overview', async () => {
    mockGetDisasterOverview.mockResolvedValueOnce({
      total_budget_authority: 2_000_000_000_000,
      spending: {
        award_obligations: 1_800_000_000_000,
        award_outlays: 1_600_000_000_000,
        total_obligations: 1_900_000_000_000,
        total_outlays: 1_700_000_000_000,
        unobligated_balance: 100_000_000_000,
      },
      funding: [
        {
          def_code: 'L',
          label: 'CARES Act - Other',
          public_law: '116-136',
          amount: 500_000_000_000,
        },
        { def_code: 'M', label: 'CARES Act - FEMA', public_law: '116-136', amount: 45_000_000_000 },
      ],
    });

    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({ dimension: 'overview' });
    const result = await disasterSpendingTool.handler(input, ctx);

    expect(result.dimension).toBe('overview');
    expect(result.overview?.total_budget_authority).toBe(2_000_000_000_000);
    expect(result.overview?.award_obligations).toBe(1_800_000_000_000);
    expect(result.overview?.funding_by_def_code).toHaveLength(2);
    expect(result.results).toHaveLength(0);
    const enrichment = getEnrichment(ctx);
    expect(enrichment.applied_dimension).toBe('overview');
  });

  it('returns agency breakdown for dimension=agency', async () => {
    mockGetDisasterByAgency.mockResolvedValueOnce({
      results: [
        {
          id: '517',
          code: '097',
          description: 'Department of Defense',
          obligation: 200_000_000_000,
          outlay: 180_000_000_000,
          award_count: 10_000,
        },
      ],
      page_metadata: { hasNext: false, page: 1, total: 1, limit: 10 },
    });

    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({
      dimension: 'agency',
      spending_type: 'award',
      filters: { def_codes: ['L', 'M'] },
    });
    const result = await disasterSpendingTool.handler(input, ctx);

    expect(result.dimension).toBe('agency');
    expect(result.results).toHaveLength(1);
    expect(result.results[0]!.id).toBe('517');
    expect(result.results[0]!.name).toBe('Department of Defense');
    expect(result.results[0]!.obligation).toBe(200_000_000_000);
    expect(result.page_metadata?.has_next).toBe(false);
    const enrichment = getEnrichment(ctx);
    expect(enrichment.applied_dimension).toBe('agency');
    expect(enrichment.totalCount).toBe(1);
    expect(enrichment.has_next_page).toBe(false);
  });

  it('passes spending_type as body field for agency dimension', async () => {
    mockGetDisasterByAgency.mockResolvedValueOnce({
      results: [],
      page_metadata: { hasNext: false, page: 1, total: 0, limit: 10 },
    });

    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({
      dimension: 'agency',
      spending_type: 'total',
      filters: { def_codes: ['L'] },
    });
    await disasterSpendingTool.handler(input, ctx);

    // Service is called with 'total' as the spendingType arg (forwarded as body field in service)
    expect(mockGetDisasterByAgency).toHaveBeenCalledWith(
      'total',
      expect.any(Object),
      ctx,
      expect.any(Number),
    );
  });

  it('returns geography breakdown mapping the real amount field (issue #18)', async () => {
    // The disaster geography endpoint returns `amount` (not `aggregated_amount`) plus
    // population, per_capita, and award_count. Shape confirmed live against the v2 API.
    mockGetDisasterByGeography.mockResolvedValueOnce({
      geo_layer: 'state',
      scope: 'place_of_performance',
      spending_type: 'obligation',
      results: [
        {
          shape_code: 'CA',
          display_name: 'California',
          amount: 167_052_572_147.29,
          population: 39_538_223,
          per_capita: 4225.09,
          award_count: 2_655_932,
        },
        {
          shape_code: 'WA',
          display_name: 'Washington',
          amount: 20_000_000_000,
          population: 7_705_281,
          per_capita: 2595.6,
          award_count: 500_000,
        },
      ],
    });

    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({
      dimension: 'geography',
      filters: { def_codes: ['L', 'M', 'N', 'O', 'P'] },
    });
    const result = await disasterSpendingTool.handler(input, ctx);

    expect(result.dimension).toBe('geography');
    expect(result.spending_type).toBe('obligation');
    expect(result.results).toHaveLength(2);
    // `amount` is surfaced as aggregated_amount; the phantom aggregated_amount is gone.
    expect(result.results[0]!.aggregated_amount).toBe(167_052_572_147.29);
    expect(result.results[0]!.population).toBe(39_538_223);
    expect(result.results[0]!.per_capita).toBe(4225.09);
    expect(result.results[0]!.award_count).toBe(2_655_932);
    expect(result.results[0]!.shape_code).toBe('CA');
    expect(result.results[0]!.display_name).toBe('California');

    // Without spending_type in the body the endpoint returns HTTP 422 — assert it is sent.
    const geoBody = mockGetDisasterByGeography.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(geoBody.spending_type).toBe('obligation');
    expect(geoBody.scope).toBe('place_of_performance');
    expect(geoBody.geo_layer).toBe('state');
  });

  it('ignores the phantom aggregated_amount field on geography rows (issue #18)', async () => {
    // A row carrying only the old (non-existent) aggregated_amount must not populate output —
    // the mapping reads `amount`, so a missing `amount` yields no value.
    mockGetDisasterByGeography.mockResolvedValueOnce({
      results: [{ shape_code: 'CA', display_name: 'California', aggregated_amount: 999 }],
    });

    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({
      dimension: 'geography',
      filters: { def_codes: ['L'] },
    });
    const result = await disasterSpendingTool.handler(input, ctx);

    expect(result.results[0]!.aggregated_amount).toBeUndefined();
  });

  it('throws ValidationError when def_codes is omitted for non-overview dimension', async () => {
    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({ dimension: 'agency' });
    await expect(disasterSpendingTool.handler(input, ctx)).rejects.toMatchObject({
      message: expect.stringContaining('def_codes is required'),
    });
  });

  it('throws when service call fails (with def_codes present)', async () => {
    mockGetDisasterByAgency.mockRejectedValueOnce(new Error('Service error'));

    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({
      dimension: 'agency',
      filters: { def_codes: ['L'] },
    });
    await expect(disasterSpendingTool.handler(input, ctx)).rejects.toThrow();
  });

  it('formats overview output with budget totals', () => {
    const output = {
      dimension: 'overview',
      spending_type: 'spending',
      overview: {
        total_budget_authority: 2_000_000_000_000,
        award_obligations: 1_800_000_000_000,
        award_outlays: 1_600_000_000_000,
        total_obligations: 1_900_000_000_000,
        total_outlays: 1_700_000_000_000,
        unobligated_balance: 100_000_000_000,
        funding_by_def_code: [
          { def_code: 'L', label: 'CARES Act', public_law: '116-136', amount: 500_000_000_000 },
        ],
      },
      results: [],
    };

    const blocks = disasterSpendingTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('overview');
    expect(text).toContain('2,000,000,000,000');
    expect(text).toContain('CARES Act');
  });

  it('returns CFDA breakdown for dimension=cfda', async () => {
    mockGetDisasterByCfda.mockResolvedValueOnce({
      results: [
        {
          id: '301',
          code: '10.001',
          name: 'Agriculture Research',
          description: null,
          obligation: 50_000_000,
          outlay: 45_000_000,
          award_count: 120,
          face_value_of_loan: 0,
        },
      ],
      page_metadata: { hasNext: false, page: 1, total: 1, limit: 10 },
    });

    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({
      dimension: 'cfda',
      spending_type: 'award',
      filters: { def_codes: ['L', 'M'] },
    });
    const result = await disasterSpendingTool.handler(input, ctx);

    expect(result.dimension).toBe('cfda');
    expect(result.results).toHaveLength(1);
    expect(result.results[0]!.id).toBe('301');
    expect(result.results[0]!.code).toBe('10.001');
    expect(result.results[0]!.name).toBe('Agriculture Research');
    expect(result.results[0]!.obligation).toBe(50_000_000);
  });

  it('returns recipient breakdown with face_value_of_loan field', async () => {
    mockGetDisasterByRecipient.mockResolvedValueOnce({
      results: [
        {
          id: '501',
          code: null,
          name: 'Small Biz Corp',
          obligation: 0,
          outlay: 0,
          award_count: 1,
          face_value_of_loan: 350_000,
        },
      ],
      page_metadata: { hasNext: false, page: 1, total: 1, limit: 10 },
    });

    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({
      dimension: 'recipient',
      spending_type: 'award',
      filters: { def_codes: ['N'] },
    });
    const result = await disasterSpendingTool.handler(input, ctx);

    expect(result.dimension).toBe('recipient');
    expect(result.results[0]!.face_value_of_loan).toBe(350_000);
    expect(result.results[0]!.name).toBe('Small Biz Corp');
  });

  describe('recipient id from an upstream array (#65)', () => {
    const HASH = 'fc4f80c3-8d23-149a-daef-5faf394ef076';
    const runRecipient = async (id: unknown) => {
      mockGetDisasterByRecipient.mockResolvedValueOnce({
        results: [
          { id, code: '617565247', description: 'ABT GLOBAL LLC', obligation: 0, outlay: 0 },
        ],
        page_metadata: { hasNext: false, page: 1, total: 1, limit: 10 },
      });
      return runToolContract(disasterSpendingTool, {
        dimension: 'recipient',
        filters: { def_codes: ['Z'] },
      });
    };
    const idOf = (result: Awaited<ReturnType<typeof runRecipient>>) =>
      (result.structuredContent as { results: { id?: string }[] }).results[0]?.id;
    const textOf = (result: Awaited<ReturnType<typeof runRecipient>>) =>
      result.content.map((b) => (b.type === 'text' ? b.text : '')).join('\n');

    it('picks the recipient-level -R entry from a child + recipient pair', async () => {
      const result = await runRecipient([`${HASH}-C`, `${HASH}-R`]);

      expect(idOf(result)).toBe(`${HASH}-R`);
      const text = textOf(result);
      expect(text).toContain(`${HASH}-R`);
      expect(text).not.toContain(`${HASH}-C`);
    });

    it('takes the first entry when none is recipient-level', async () => {
      const result = await runRecipient([`${HASH}-C`, `${HASH}-P`]);
      expect(idOf(result)).toBe(`${HASH}-C`);
    });

    it('passes a plain string id through unchanged', async () => {
      const result = await runRecipient(`${HASH}-R`);
      expect(idOf(result)).toBe(`${HASH}-R`);
    });

    it('omits the id for an empty array', async () => {
      const result = await runRecipient([]);
      expect(result.isError).toBeFalsy();
      expect(idOf(result)).toBeUndefined();
    });
  });

  /**
   * `disaster/recipient/spending/` publishes a ceiling in its `total` field: unrelated
   * broad def_codes filters all report exactly 10,000, the page at offset 9,900 comes
   * back full with hasNext: false, and the next page is empty. Without a disclosure a
   * caller reads 10,000 as a count and never learns the tail is unreachable.
   */
  it('discloses a saturated recipient total as a ceiling', async () => {
    mockGetDisasterByRecipient.mockResolvedValueOnce({
      results: [{ id: '1', name: 'Recipient A', obligation: 1, outlay: 1, award_count: 1 }],
      page_metadata: { hasNext: false, page: 100, total: 10_000, limit: 100 },
    });

    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({
      dimension: 'recipient',
      spending_type: 'award',
      filters: { def_codes: ['L', 'M', 'N', 'O', 'P'] },
      limit: 100,
      page: 100,
    });
    const result = await disasterSpendingTool.handler(input, ctx);

    // The upstream total still ships verbatim — the disclosure qualifies it, not replaces it.
    expect(result.page_metadata?.total).toBe(10_000);
    const enrichment = getEnrichment(ctx);
    expect(enrichment.truncated).toBe(true);
    expect(enrichment.cap).toBe(10_000);
    expect(enrichment.shown).toBe(1);
    expect(enrichment.notice).toContain('lower bound on possible matches');
  });

  it('leaves an honest recipient total undisclosed', async () => {
    // A single DEF code stays under the cap and reports a real count (3,045 for "L").
    mockGetDisasterByRecipient.mockResolvedValueOnce({
      results: [{ id: '1', name: 'Recipient A', obligation: 1, outlay: 1, award_count: 1 }],
      page_metadata: { hasNext: true, page: 1, total: 3045, limit: 10 },
    });

    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({
      dimension: 'recipient',
      spending_type: 'award',
      filters: { def_codes: ['L'] },
    });
    await disasterSpendingTool.handler(input, ctx);

    const enrichment = getEnrichment(ctx);
    expect(enrichment.truncated).toBeUndefined();
    expect(enrichment.notice).toBeUndefined();
  });

  it('does not read the ceiling into other dimensions', async () => {
    // Only the recipient breakdown saturates; an agency total of 10,000 is a real count.
    mockGetDisasterByAgency.mockResolvedValueOnce({
      results: [{ id: '1', code: '097', description: 'DoD', obligation: 1, outlay: 1 }],
      page_metadata: { hasNext: false, page: 1, total: 10_000, limit: 10 },
    });

    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({
      dimension: 'agency',
      filters: { def_codes: ['L'] },
    });
    await disasterSpendingTool.handler(input, ctx);

    expect(getEnrichment(ctx).truncated).toBeUndefined();
  });

  it('passes def_codes filter in filter body', async () => {
    mockGetDisasterByAgency.mockResolvedValueOnce({
      results: [],
      page_metadata: { hasNext: false, page: 1, total: 0, limit: 10 },
    });

    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({
      dimension: 'agency',
      filters: { def_codes: ['L', 'M'] },
    });
    await disasterSpendingTool.handler(input, ctx);

    expect(mockGetDisasterByAgency).toHaveBeenCalledWith(
      'award',
      expect.objectContaining({ filter: { def_codes: ['L', 'M'] } }),
      ctx,
      expect.any(Number),
    );
  });

  it('uses county geo_layer filter and sends obligation spending_type (issue #18)', async () => {
    mockGetDisasterByGeography.mockResolvedValueOnce({
      results: [
        {
          shape_code: '06037',
          display_name: 'Los Angeles',
          amount: 40_408_945_418.74,
          population: 10_014_009,
          per_capita: 4035.24,
          award_count: 970_642,
        },
      ],
    });

    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({
      dimension: 'geography',
      filters: { def_codes: ['L'], geo_layer: 'county' },
    });
    const result = await disasterSpendingTool.handler(input, ctx);

    expect(result.results[0]!.shape_code).toBe('06037');
    expect(result.results[0]!.display_name).toBe('Los Angeles');
    expect(result.results[0]!.aggregated_amount).toBe(40_408_945_418.74);
    expect(mockGetDisasterByGeography).toHaveBeenCalledWith(
      expect.objectContaining({ geo_layer: 'county', spending_type: 'obligation' }),
      ctx,
      expect.any(Number),
    );
  });

  it('formats agency breakdown with all row fields', () => {
    const output = {
      dimension: 'agency',
      spending_type: 'spending',
      results: [
        {
          id: '517',
          code: '097',
          name: 'Department of Defense',
          display_name: 'DoD',
          shape_code: undefined,
          obligation: 200_000_000_000,
          outlay: 180_000_000_000,
          award_count: 10_000,
          face_value_of_loan: undefined,
          aggregated_amount: undefined,
        },
      ],
      page_metadata: { has_next: false, page: 1, total: 1, limit: 10 },
    };

    const blocks = disasterSpendingTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('517');
    expect(text).toContain('097');
    expect(text).toContain('200,000,000,000');
    expect(text).toContain('Page:');
  });

  it('nests pagination under a pagination key for agency (issue #19)', async () => {
    mockGetDisasterByAgency.mockResolvedValueOnce({
      results: [{ id: '882', obligation: 1_000, outlay: 900, award_count: 3 }],
      page_metadata: { hasNext: true, page: 2, total: 38, limit: 2 },
    });

    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({
      dimension: 'agency',
      spending_type: 'award',
      filters: { def_codes: ['L', 'M', 'N', 'O', 'P'] },
      limit: 2,
      page: 2,
    });
    await disasterSpendingTool.handler(input, ctx);

    // Top-level {limit,page} are ignored upstream; the fix nests them under `pagination`.
    const body = mockGetDisasterByAgency.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(body.pagination).toEqual({ page: 2, limit: 2, sort: 'obligation', order: 'desc' });
    expect(body.limit).toBeUndefined();
    expect(body.page).toBeUndefined();
  });

  it('nests pagination under a pagination key for cfda (issue #19)', async () => {
    mockGetDisasterByCfda.mockResolvedValueOnce({
      results: [],
      page_metadata: { hasNext: true, page: 3, total: 387, limit: 5 },
    });

    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({
      dimension: 'cfda',
      filters: { def_codes: ['L', 'M', 'N', 'O', 'P'] },
      limit: 5,
      page: 3,
    });
    await disasterSpendingTool.handler(input, ctx);

    const body = mockGetDisasterByCfda.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(body.pagination).toEqual({ page: 3, limit: 5, sort: 'obligation', order: 'desc' });
    expect(body.limit).toBeUndefined();
    expect(body.page).toBeUndefined();
  });

  it('nests pagination under a pagination key for recipient (issue #19)', async () => {
    mockGetDisasterByRecipient.mockResolvedValueOnce({
      results: [],
      page_metadata: { hasNext: true, page: 1, total: 10_000, limit: 2 },
    });

    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({
      dimension: 'recipient',
      spending_type: 'award',
      filters: { def_codes: ['N'] },
      limit: 2,
      page: 1,
    });
    await disasterSpendingTool.handler(input, ctx);

    const body = mockGetDisasterByRecipient.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(body.pagination).toEqual({ page: 1, limit: 2, sort: 'obligation', order: 'desc' });
    expect(body.limit).toBeUndefined();
    expect(body.page).toBeUndefined();
  });

  it('advances to distinct rows when the page changes (issue #19)', async () => {
    // Live API confirmed page 1 and page 2 return different row ids; assert the page number
    // flows through to the nested pagination body so upstream can advance.
    mockGetDisasterByAgency
      .mockResolvedValueOnce({
        results: [{ id: '882' }, { id: '95' }],
        page_metadata: { hasNext: true, page: 1, total: 38, limit: 2 },
      })
      .mockResolvedValueOnce({
        results: [{ id: '1132' }, { id: '11' }],
        page_metadata: { hasNext: true, page: 2, total: 38, limit: 2 },
      });

    const base = {
      dimension: 'agency' as const,
      spending_type: 'award' as const,
      filters: { def_codes: ['L', 'M', 'N', 'O', 'P'] },
      limit: 2,
    };
    const page1 = await disasterSpendingTool.handler(
      disasterSpendingTool.input.parse({ ...base, page: 1 }),
      createMockContext({ errors: disasterSpendingTool.errors }),
    );
    const page2 = await disasterSpendingTool.handler(
      disasterSpendingTool.input.parse({ ...base, page: 2 }),
      createMockContext({ errors: disasterSpendingTool.errors }),
    );

    const call1Body = mockGetDisasterByAgency.mock.calls[0]?.[1] as Record<string, unknown>;
    const call2Body = mockGetDisasterByAgency.mock.calls[1]?.[1] as Record<string, unknown>;
    expect(call1Body.pagination).toEqual({ page: 1, limit: 2, sort: 'obligation', order: 'desc' });
    expect(call2Body.pagination).toEqual({ page: 2, limit: 2, sort: 'obligation', order: 'desc' });
    const ids1 = page1.results.map((r) => r.id);
    const ids2 = page2.results.map((r) => r.id);
    expect(ids1).toEqual(['882', '95']);
    expect(ids2).toEqual(['1132', '11']);
    expect(ids1).not.toEqual(ids2);
  });

  it('does not declare the unreachable no_data error contract (issue #35)', () => {
    const reasons = (disasterSpendingTool.errors ?? []).map((e) => e.reason);
    expect(reasons).not.toContain('no_data');
    // The valid, reachable contract stays.
    expect(reasons).toContain('api_unavailable');
  });

  it('empty-results message does not tell callers to remove required DEF codes (issue #35)', async () => {
    mockGetDisasterByAgency.mockResolvedValueOnce({
      results: [],
      page_metadata: { hasNext: false, page: 1, total: 0, limit: 10 },
    });
    const result = await runToolContract(disasterSpendingTool, {
      dimension: 'agency',
      filters: { def_codes: ['L'] },
    });
    const text = result.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('\n');
    expect(text).not.toMatch(/remov(e|ing) DEF/i);
    expect(text.toLowerCase()).toContain('no data found');
  });

  it('formats geography rows with population and per_capita columns (issue #18)', () => {
    const output = {
      dimension: 'geography',
      spending_type: 'obligation',
      results: [
        {
          shape_code: 'CA',
          display_name: 'California',
          aggregated_amount: 167_052_572_147,
          population: 39_538_223,
          per_capita: 4225,
          award_count: 2_655_932,
        },
      ],
      page_metadata: { has_next: false, page: 1, total: 1, limit: 1 },
    };

    const blocks = disasterSpendingTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('California');
    expect(text).toContain('39,538,223'); // population rendered
    expect(text).toContain('4,225'); // per_capita rendered
    expect(text).toContain('167,052,572,147'); // aggregated_amount (from `amount`)
  });

  it('renders the item total as a labeled count, not a page count (issue #34)', () => {
    // total=38 is the item total; it must be labeled, not interpolated after "Page:" as a page count.
    const output = {
      dimension: 'agency',
      spending_type: 'award',
      results: [{ id: '517', code: '097', name: 'Department of Defense', obligation: 1_000 }],
      page_metadata: { has_next: true, page: 1, total: 38, limit: 2 },
    };

    const text = (disasterSpendingTool.format!(output)[0] as { text: string }).text;
    expect(text).toContain('**Total items:** ~38');
    expect(text).not.toContain(' of ~');
  });
});

/**
 * `disaster/spending_by_geography/` is not paginated: it returns every area whatever
 * paging the request carries, so the tool ranks and slices the whole set itself (#73).
 * The fixture is shuffled, ties on amount (TX and WA at 50, AK and NY at 0), and carries
 * the live unattributed row — null shape_code, display_name, population, and per_capita.
 * Ranked: CA 100, unattributed 75, TX 50, WA 50, AK 0, NY 0, 06041 −10.
 */
describe('disasterSpendingTool geography paging (#73)', () => {
  const AREAS = [
    { shape_code: 'NY', display_name: 'New York', amount: 0, award_count: 1 },
    { shape_code: 'WA', display_name: 'Washington', amount: 50, award_count: 2 },
    {
      shape_code: null,
      display_name: null,
      amount: 75,
      population: null,
      per_capita: null,
      award_count: 782,
    },
    { shape_code: '06041', display_name: 'Marin', amount: -10, award_count: 4 },
    { shape_code: 'CA', display_name: 'California', amount: 100, award_count: 9 },
    { shape_code: 'AK', display_name: 'Alaska', amount: 0, award_count: 1 },
    { shape_code: 'TX', display_name: 'Texas', amount: 50, award_count: 3 },
  ];
  const run = (args: Record<string, unknown>) => {
    mockGetDisasterByGeography.mockResolvedValueOnce({
      geo_layer: 'state',
      scope: 'place_of_performance',
      spending_type: 'obligation',
      results: AREAS,
    });
    return runToolContract(disasterSpendingTool, {
      dimension: 'geography',
      filters: { def_codes: ['L'] },
      ...args,
    } as never);
  };
  type Row = { shape_code?: string; display_name?: string; aggregated_amount?: number };
  const sc = (result: Awaited<ReturnType<typeof run>>) =>
    result.structuredContent as {
      results: Row[];
      page_metadata: { has_next: boolean; page: number; limit: number; total: number };
      totals?: unknown;
      totalCount?: number;
      has_next_page?: boolean;
      current_page?: number;
      truncated?: boolean;
      shown?: number;
      cap?: number;
      truncationCeiling?: number;
      notice?: string;
    };
  const textOf = (result: Awaited<ReturnType<typeof run>>) =>
    result.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sends the upstream no paging, which it ignores', async () => {
    await run({ limit: 1, page: 3 });

    const body = mockGetDisasterByGeography.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(body).not.toHaveProperty('pagination');
    expect(body).not.toHaveProperty('limit');
    expect(body).not.toHaveProperty('page');
  });

  it('returns one row, has_next, and the whole-set count for limit 1 page 1', async () => {
    const result = await run({ limit: 1, page: 1 });

    expect(result.isError).toBeFalsy();
    const out = sc(result);
    expect(out.results.map((r) => r.shape_code)).toEqual(['CA']);
    expect(out.page_metadata).toEqual({ has_next: true, page: 1, limit: 1, total: 7 });
    expect(out.totalCount).toBe(7);
    expect(out.has_next_page).toBe(true);
    expect(out.current_page).toBe(1);
  });

  it('ranks by amount descending with ties broken by shape_code, keeping the unattributed row', async () => {
    const result = await run({ limit: 100 });

    expect(sc(result).results.map((r) => r.shape_code ?? null)).toEqual([
      'CA',
      null,
      'TX',
      'WA',
      'AK',
      'NY',
      '06041',
    ]);
  });

  it('re-slices the ranking on a later page and discloses what lies beyond on both surfaces', async () => {
    const result = await run({ limit: 2, page: 2 });

    const out = sc(result);
    expect(out.results.map((r) => r.shape_code)).toEqual(['TX', 'WA']);
    expect(out.page_metadata).toEqual({ has_next: true, page: 2, limit: 2, total: 7 });
    expect(out.truncated).toBe(true);
    expect(out.shown).toBe(2);
    expect(out.cap).toBe(2);
    expect(out.truncationCeiling).toBe(50);
    expect(out.notice).toContain('page 3');
    const text = textOf(result);
    expect(text).toContain('**truncationCeiling:** 50');
    expect(text).toContain('page 3');
  });

  it('suggests raising limit only while it is below the 100 maximum', async () => {
    expect(sc(await run({ limit: 2, page: 1 })).notice).toContain('raise limit (max 100)');

    mockGetDisasterByGeography.mockResolvedValueOnce({
      results: Array.from({ length: 101 }, (_, i) => ({
        shape_code: String(i).padStart(5, '0'),
        display_name: `County ${i}`,
        amount: 1000 - i,
      })),
    });
    const atMax = sc(
      await runToolContract(disasterSpendingTool, {
        dimension: 'geography',
        filters: { def_codes: ['L'], geo_layer: 'county' },
        limit: 100,
      } as never),
    );
    expect(atMax.truncated).toBe(true);
    expect(atMax.notice).toContain('Request page 2');
    expect(atMax.notice).not.toMatch(/raise limit/i);
  });

  it('carries the unattributed amount as the ceiling when it closes the page', async () => {
    const out = sc(await run({ limit: 2, page: 1 }));

    expect(out.results.map((r) => r.aggregated_amount)).toEqual([100, 75]);
    expect(out.truncationCeiling).toBe(75);
  });

  it('sets no truncation fields on the last page', async () => {
    const out = sc(await run({ limit: 2, page: 4 }));

    expect(out.results.map((r) => r.shape_code)).toEqual(['06041']);
    expect(out.page_metadata).toEqual({ has_next: false, page: 4, limit: 2, total: 7 });
    expect(out.truncated).toBeUndefined();
    expect(out.shown).toBeUndefined();
    expect(out.cap).toBeUndefined();
    expect(out.truncationCeiling).toBeUndefined();
    expect(out.notice).toBeUndefined();
  });

  it('sets no truncation on an exactly-full last page', async () => {
    const out = sc(await run({ limit: 7, page: 1 }));

    expect(out.results).toHaveLength(7);
    expect(out.page_metadata.has_next).toBe(false);
    expect(out.truncated).toBeUndefined();
  });

  it('returns no rows and the full total for a page past the end', async () => {
    const result = await run({ limit: 2, page: 5 });

    const out = sc(result);
    expect(out.results).toEqual([]);
    expect(out.page_metadata).toEqual({ has_next: false, page: 5, limit: 2, total: 7 });
    expect(out.totalCount).toBe(7);
    expect(out.truncated).toBeUndefined();
    const text = textOf(result);
    expect(text.toLowerCase()).not.toContain('no data found');
    expect(text).toContain('past the end');
  });

  it('labels the unattributed row in format()', async () => {
    const text = textOf(await run({ limit: 2, page: 1 }));

    const row = text.split('\n').find((line) => line.includes('$75'));
    expect(row).toContain('Unattributed');
  });

  it('computes no geography totals', async () => {
    const result = await run({ limit: 3 });

    expect(sc(result)).not.toHaveProperty('totals');
    expect(textOf(result)).not.toContain('**Totals:**');
  });

  it('describes limit as applying to geography', () => {
    const limitDescription = disasterSpendingTool.input.shape.limit.description ?? '';
    expect(limitDescription).toContain('geography');
    expect(limitDescription).not.toMatch(/ignored for[^.]*geography/);
  });
});

/**
 * Wiring of the shared count-limit mechanism (full table in
 * tests/tools/count-limit.test.ts). One input feeds the paginated breakdowns and the
 * locally sliced geography ranking, so the cap is 100 on every dimension.
 */
describe('disasterSpendingTool limit above the 100 cap (#99)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    // Drop any queued response a rejected call left unconsumed.
    for (const mock of [
      mockGetDisasterOverview,
      mockGetDisasterByCfda,
      mockGetDisasterByRecipient,
      mockGetDisasterByGeography,
    ])
      mock.mockReset();
  });

  const CLAMP = 'limit 101 exceeds the per-call maximum of 100; this call used limit 100.';
  const raw = (result: Awaited<ReturnType<typeof runToolContract>>) =>
    result.content.map((b) => ('text' in b ? b.text : '')).join('\n');
  const sc = (result: Awaited<ReturnType<typeof runToolContract>>) =>
    result.structuredContent as Record<string, unknown> & {
      results: { shape_code?: string }[];
      notice?: string;
    };
  /** 150 ranked areas, amounts descending: A000 (150) … A149 (1). */
  const serveAreas = () =>
    mockGetDisasterByGeography.mockResolvedValueOnce({
      results: Array.from({ length: 150 }, (_, i) => ({
        shape_code: `A${String(i).padStart(3, '0')}`,
        display_name: `Area ${i}`,
        amount: 150 - i,
      })),
    });

  it('reads limit 101 as 100 on a breakdown: pagination.limit, page_metadata.limit, limitClamp, and the notice on both surfaces', async () => {
    mockGetDisasterByCfda.mockResolvedValueOnce({
      results: [{ code: '93.498', description: 'Provider Relief', obligation: 1, outlay: 1 }],
      page_metadata: { hasNext: true, page: 2, total: 387 },
    });

    const result = await runToolContract(disasterSpendingTool, {
      dimension: 'cfda',
      filters: { def_codes: ['L'] },
      limit: 101,
      page: 2,
    });

    expect(result.isError).toBeFalsy();
    const body = mockGetDisasterByCfda.mock.calls[0]?.[0] as { pagination: unknown };
    expect(body.pagination).toEqual({ page: 2, limit: 100, sort: 'obligation', order: 'desc' });
    expect(sc(result)).toMatchObject({
      page_metadata: { limit: 100, page: 2 },
      limitClamp: { field: 'limit', requested: 101, applied: 100 },
      notice: CLAMP,
    });
    expect(raw(result)).toContain('**Per page:** 100');
    expect(raw(result)).toContain('**Limit clamp:** `limit` requested 101, applied 100');
  });

  it('keeps the clamp sentence beside the ignored-filter notice, the recipient ceiling guidance, and upstream messages', async () => {
    mockGetDisasterByRecipient.mockResolvedValueOnce({
      results: [{ id: '1', name: 'Recipient A', obligation: 1 }],
      page_metadata: { hasNext: true, page: 1, total: 10_000 },
      messages: ['Upstream message.'],
    });

    const result = await runToolContract(disasterSpendingTool, {
      dimension: 'recipient',
      filters: { def_codes: ['L'], geo_layer: 'state' },
      limit: 101,
    });

    const out = sc(result);
    expect(out).toMatchObject({ truncated: true, cap: 10_000 });
    expect(out.notice).toMatch(
      /^Ignored for dimension "recipient": filters\.geo_layer\. limit 101 exceeds the per-call maximum of 100; this call used limit 100\. The recipient breakdown caps .* Upstream message\.$/,
    );
  });

  it('slices geography with the applied limit: limit 101 page 2 returns the rows limit 100 page 2 returns', async () => {
    serveAreas();
    const clamped = sc(
      await runToolContract(disasterSpendingTool, {
        dimension: 'geography',
        filters: { def_codes: ['L'] },
        limit: 101,
        page: 2,
      }),
    );
    serveAreas();
    const atCap = sc(
      await runToolContract(disasterSpendingTool, {
        dimension: 'geography',
        filters: { def_codes: ['L'] },
        limit: 100,
        page: 2,
      }),
    );

    expect(clamped.results.map((r) => r.shape_code)).toEqual(
      atCap.results.map((r) => r.shape_code),
    );
    expect(clamped.results).toHaveLength(50);
    expect(clamped.results[0]?.shape_code).toBe('A100');
    expect(clamped).toMatchObject({
      page_metadata: { has_next: false, page: 2, limit: 100, total: 150 },
      limitClamp: { field: 'limit', requested: 101, applied: 100 },
      notice: CLAMP,
    });
  });

  it('discloses the remaining geography areas against the applied limit, with no raise-limit hint at the cap', async () => {
    serveAreas();

    const out = sc(
      await runToolContract(disasterSpendingTool, {
        dimension: 'geography',
        filters: { def_codes: ['L'] },
        limit: 101,
      }),
    );

    expect(out.results).toHaveLength(100);
    expect(out).toMatchObject({
      page_metadata: { has_next: true, page: 1, limit: 100, total: 150 },
      truncated: true,
      shown: 100,
      cap: 100,
      truncationCeiling: 51,
    });
    expect(out.notice).toBe(
      `${CLAMP} 50 more of 150 areas rank below this page, none above $51 in the reported amount scope. Request page 2 to continue.`,
    );
  });

  it('places an empty geography page against the applied limit', async () => {
    serveAreas();

    const out = sc(
      await runToolContract(disasterSpendingTool, {
        dimension: 'geography',
        filters: { def_codes: ['L'] },
        limit: 101,
        page: 3,
      }),
    );

    expect(out.results).toEqual([]);
    expect(out.notice).toBe(
      `${CLAMP} Page 3 is past the end of the 150 matching results. Request an earlier page with the same filters.`,
    );
  });

  it('ignores limit on overview and reports no clamp', async () => {
    mockGetDisasterOverview.mockResolvedValueOnce({ total_budget_authority: 1, spending: {} });

    const result = await runToolContract(disasterSpendingTool, {
      dimension: 'overview',
      limit: 101,
    });

    expect(result.isError).toBeFalsy();
    expect(sc(result)).not.toHaveProperty('limitClamp');
    expect(sc(result)).not.toHaveProperty('notice');
    expect(raw(result)).not.toContain('Limit clamp');
  });

  it('advertises no maximum by default, and maximum 100 with rejection under USASPENDING_CLAMP_LIMITS=false', async () => {
    expect(advertisedProperty(disasterSpendingTool.input, 'limit')).toMatchObject({
      type: 'integer',
      minimum: 1,
      default: 10,
    });
    expect(advertisedProperty(disasterSpendingTool.input, 'limit')).not.toHaveProperty('maximum');
    expect(disasterSpendingTool.input.shape.limit.description).toMatch(
      /^Results per page\. Default 10, at most 100 per call\. /,
    );

    const strict = await loadWithClampLimits(
      'false',
      async () =>
        (await import('@/mcp-server/tools/definitions/disaster-spending.tool.js'))
          .disasterSpendingTool,
    );

    expect(advertisedProperty(strict.input, 'limit')).toMatchObject({ maximum: 100 });
    const rejected = await runToolContract(strict, {
      dimension: 'cfda',
      filters: { def_codes: ['L'] },
      limit: 101,
    });
    expect(rejected.isError).toBe(true);
    expect(raw(rejected)).toContain('Too big: expected number to be <=100');
    expect(mockGetDisasterByCfda).not.toHaveBeenCalled();
  });
});

/**
 * This entry's text reaches every timeout the tool sees (#57) — the service tags
 * the reason and the framework fills the recovery from it — so it has to name a lever that actually exists for each dimension: overview
 * accepts optional def_codes but no limit, and the geography endpoint returns every area whatever limit asks for.
 */
describe('disasterSpendingTool api_timeout recovery (#57)', () => {
  const hint = () => {
    const entry = disasterSpendingTool.errors?.find((e) => e.reason === 'api_timeout');
    if (!entry) throw new Error('api_timeout is not declared');
    return entry.recovery;
  };
  const clause = (from: string, to?: string) => {
    const text = hint();
    const start = text.indexOf(from);
    expect(start).toBeGreaterThanOrEqual(0);
    return text.slice(start, to ? text.indexOf(to) : undefined);
  };

  it('points direct agency, cfda, and recipient paths at fewer def_codes or a smaller limit', () => {
    const text = clause(
      'agency total, agency award with filters.award_type_codes, cfda, recipient:',
      'geography:',
    );
    expect(text).toContain('fewer filters.def_codes');
    expect(text).toContain('smaller limit');
  });

  it('does not suggest reducing limit to reduce a complete agency award page walk', () => {
    const text = clause('agency award without filters.award_type_codes:', 'agency total,');
    expect(text).toContain('fewer filters.def_codes');
    expect(text).toContain('a smaller limit does not reduce that work');
  });

  it('points geography at fewer def_codes only — limit does not shrink its upstream response', () => {
    const text = clause('geography:', 'overview:');
    expect(text).toContain('fewer filters.def_codes');
    expect(text).not.toMatch(/limit/);
  });

  it('points overview at optional codes, a later retry, or the agency breakdown', () => {
    const text = clause('overview:');
    expect(text).toContain('optional filters.def_codes');
    expect(text).toContain('filtered requests can still time out');
    expect(text).toContain('retry later');
    expect(text).toContain('dimension "agency"');
    expect(text).toContain('spending_type "total"');
    expect(text).toContain('limit 100');
  });
});

/**
 * The breakdown endpoints return a `totals` object beside the page of rows, and
 * the agency endpoint adds per-row `total_budgetary_resources`. Shapes below are
 * the live responses: `spending_type: total` totals carry budgetary resources,
 * award-level totals carry an award count instead, and geography has none (#63).
 */
describe('disasterSpendingTool breakdown totals (#63)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const text = (output: Parameters<NonNullable<typeof disasterSpendingTool.format>>[0]) =>
    (disasterSpendingTool.format!(output)[0] as { text: string }).text;

  it('surfaces spending_type=total totals and per-row budgetary resources on both surfaces', async () => {
    mockGetDisasterByAgency.mockResolvedValueOnce({
      totals: {
        obligation: 2_926_824_638_265.76,
        outlay: 2_912_646_493_659.59,
        total_budgetary_resources: 3_050_104_300_214.82,
      },
      results: [
        {
          id: 1522,
          code: '077',
          description: 'U.S. International Development Finance Corporation',
          award_count: null,
          obligation: 99_043.63,
          outlay: 99_043.63,
          total_budgetary_resources: 99_043.63,
          children: [],
        },
      ],
      page_metadata: { page: 1, total: 39, limit: 1, hasNext: true },
    });

    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({
      dimension: 'agency',
      spending_type: 'total',
      filters: { def_codes: ['L', 'M', 'N', 'O', 'P'] },
      limit: 1,
    });
    const result = disasterSpendingTool.output.parse(
      await disasterSpendingTool.handler(input, ctx),
    );

    expect(result.totals).toEqual({
      obligation: 2_926_824_638_265.76,
      outlay: 2_912_646_493_659.59,
      total_budgetary_resources: 3_050_104_300_214.82,
    });
    expect(result.results[0]!.total_budgetary_resources).toBe(99_043.63);

    const rendered = text(result);
    expect(rendered).toContain('**Totals:**');
    expect(rendered).toContain('Obligation $2,926,824,638,265.76');
    expect(rendered).toContain('Outlay $2,912,646,493,659.59');
    expect(rendered).toContain('Budgetary Resources $3,050,104,300,214.82');
    expect(rendered).toContain('| Budgetary Resources |');
    expect(rendered).toContain('$99,043.63 |');
  });

  it('surfaces award-level totals with their award count and no budgetary column', async () => {
    mockGetDisasterByCfda.mockResolvedValueOnce({
      totals: {
        obligation: 1_512_344_945_679.33,
        outlay: 1_497_013_666_503.08,
        award_count: 21_178_482,
      },
      results: [
        {
          id: 2246,
          code: '98.008',
          description: 'Food for Peace Emergency Program (EP)',
          award_count: 1,
          obligation: 5,
          outlay: 5,
        },
      ],
      page_metadata: { page: 1, total: 400, limit: 1, hasNext: true },
    });

    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({
      dimension: 'cfda',
      filters: { def_codes: ['L', 'M', 'N', 'O', 'P'] },
      limit: 1,
    });
    const result = disasterSpendingTool.output.parse(
      await disasterSpendingTool.handler(input, ctx),
    );

    expect(result.totals).toEqual({
      obligation: 1_512_344_945_679.33,
      outlay: 1_497_013_666_503.08,
      award_count: 21_178_482,
    });
    expect(result.results[0]).not.toHaveProperty('total_budgetary_resources');

    const rendered = text(result);
    expect(rendered).toContain('**Totals:**');
    expect(rendered).toContain('21,178,482');
    expect(rendered).not.toContain('Budgetary Resources');
  });

  it('drops null totals members and null per-row budgetary resources instead of zeroing them', async () => {
    mockGetDisasterByAgency.mockResolvedValueOnce({
      totals: { obligation: 10, outlay: null, award_count: null },
      results: [
        {
          id: 882,
          code: '086',
          description: 'HUD',
          obligation: 10,
          total_budgetary_resources: null,
        },
      ],
      page_metadata: { page: 1, total: 1, limit: 10, hasNext: false },
    });

    const ctx = createMockContext({ errors: disasterSpendingTool.errors });
    const input = disasterSpendingTool.input.parse({
      dimension: 'agency',
      filters: { def_codes: ['L'] },
    });
    const result = await disasterSpendingTool.handler(input, ctx);

    expect(result.totals).toEqual({ obligation: 10 });
    expect(result.results[0]).not.toHaveProperty('total_budgetary_resources');
  });

  it('omits totals when the response carries none (geography, overview, sparse breakdown)', async () => {
    mockGetDisasterByGeography.mockResolvedValueOnce({
      results: [{ shape_code: 'CA', display_name: 'California', amount: 1 }],
    });
    mockGetDisasterByRecipient.mockResolvedValueOnce({
      results: [],
      page_metadata: { page: 1, total: 0, limit: 10, hasNext: false },
    });
    mockGetDisasterOverview.mockResolvedValueOnce({ total_budget_authority: 1, spending: {} });

    const run = async (args: Record<string, unknown>) =>
      disasterSpendingTool.handler(
        disasterSpendingTool.input.parse(args),
        createMockContext({ errors: disasterSpendingTool.errors }),
      );

    const geo = await run({ dimension: 'geography', filters: { def_codes: ['L'] } });
    const recipient = await run({ dimension: 'recipient', filters: { def_codes: ['L'] } });
    const overview = await run({ dimension: 'overview' });

    for (const result of [geo, recipient, overview]) {
      expect(result).not.toHaveProperty('totals');
      expect(text(result)).not.toContain('**Totals:**');
    }
  });
});

describe('disasterSpendingTool award_type_codes normalization (#149)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('passes uppercase award_type_codes through to breakdowns and marks them ignored on overview', async () => {
    mockGetDisasterByAgency.mockResolvedValueOnce({
      results: [{ id: '1', code: '097', description: 'DoD', obligation: 100 }],
      page_metadata: { hasNext: false, page: 1, total: 1, limit: 10 },
    });
    await runToolContract(disasterSpendingTool, {
      dimension: 'agency',
      filters: { def_codes: ['L'], award_type_codes: ['A', 'B'] },
    });
    const body = mockGetDisasterByAgency.mock.calls[0]?.[1] as {
      filter?: { award_type_codes?: string[] };
    };
    expect(body.filter?.award_type_codes).toEqual(['A', 'B']);

    mockGetDisasterOverview.mockResolvedValueOnce({ total_budget_authority: 1, spending: {} });
    const overview = await runToolContract(disasterSpendingTool, {
      dimension: 'overview',
      filters: { award_type_codes: ['A'] },
    });
    expect((overview.structuredContent as { notice?: string }).notice).toContain(
      'Ignored for dimension "overview": filters.award_type_codes.',
    );
  });

  it('trims, uppercases, and drops blank award_type_codes before upstream breakdown requests', async () => {
    mockGetDisasterByAgency.mockResolvedValueOnce({
      results: [{ id: '1', code: '097', description: 'DoD', obligation: 100 }],
      page_metadata: { hasNext: false, page: 1, total: 1, limit: 10 },
    });
    await runToolContract(disasterSpendingTool, {
      dimension: 'agency',
      filters: { def_codes: ['L'], award_type_codes: [' a ', '', 'idv_a', '   ', 'zz'] },
    });
    const agencyBody = mockGetDisasterByAgency.mock.calls[0]?.[1] as {
      filter?: { award_type_codes?: string[] };
    };
    expect(agencyBody.filter?.award_type_codes).toEqual(['A', 'IDV_A', 'ZZ']);

    mockGetDisasterByGeography.mockResolvedValueOnce({
      results: [{ shape_code: 'WA', display_name: 'Washington', amount: 50 }],
    });
    await runToolContract(disasterSpendingTool, {
      dimension: 'geography',
      filters: { def_codes: ['L'], award_type_codes: ['   ', ''] },
    });
    const geoBody = mockGetDisasterByGeography.mock.calls[0]?.[0] as {
      filter?: Record<string, unknown>;
    };
    expect(geoBody.filter).toEqual({ def_codes: ['L'] });
  });

  it('ignores all-blank award_type_codes on overview without a bogus ignored notice, while lowercase still triggers one', async () => {
    mockGetDisasterOverview.mockResolvedValueOnce({ total_budget_authority: 1, spending: {} });
    const blankOverview = await runToolContract(disasterSpendingTool, {
      dimension: 'overview',
      filters: { award_type_codes: ['   ', ''] },
    });
    expect((blankOverview.structuredContent as { notice?: string }).notice).toBeUndefined();

    mockGetDisasterOverview.mockResolvedValueOnce({ total_budget_authority: 1, spending: {} });
    const lowerOverview = await runToolContract(disasterSpendingTool, {
      dimension: 'overview',
      filters: { award_type_codes: ['a'] },
    });
    expect((lowerOverview.structuredContent as { notice?: string }).notice).toContain(
      'Ignored for dimension "overview": filters.award_type_codes.',
    );
  });

  it('expands group names and comma lists, echoes applied_award_type_codes on breakdowns, and omits it on overview (#156)', async () => {
    const GRANTS = ['02', '03', '04', '05', 'F001', 'F002'];
    const GRANTS_TEXT = GRANTS.join(', ');
    const textOf = (res: Awaited<ReturnType<typeof runToolContract>>) =>
      res.content.map((b) => (b.type === 'text' ? b.text : '')).join('\n');
    const sentFilter = (body: unknown) =>
      (body as { filter?: Record<string, unknown> } | undefined)?.filter;

    mockGetDisasterByAgency.mockResolvedValueOnce({
      results: [{ id: '1', code: '097', description: 'DoD', obligation: 100 }],
      page_metadata: { hasNext: false, page: 1, total: 1, limit: 10 },
    });
    const agency = await runToolContract(disasterSpendingTool, {
      dimension: 'agency',
      filters: { def_codes: ['L'], award_type_codes: 'grants, 02' },
    });
    expect(agency.isError).toBeFalsy();
    expect(sentFilter(mockGetDisasterByAgency.mock.calls[0]?.[1])?.award_type_codes).toEqual(
      GRANTS,
    );
    expect(agency.structuredContent).toMatchObject({ applied_award_type_codes: GRANTS_TEXT });
    expect(textOf(agency)).toContain(`**applied_award_type_codes:** \`${GRANTS_TEXT}\``);

    mockGetDisasterByCfda.mockResolvedValueOnce({
      results: [{ id: '1', code: '93.866', description: 'Aging Research', obligation: 50 }],
      page_metadata: { hasNext: false, page: 1, total: 1, limit: 10 },
    });
    const cfda = await runToolContract(disasterSpendingTool, {
      dimension: 'cfda',
      filters: { def_codes: ['L'], award_type_codes: 'direct-payment' },
    });
    expect(cfda.isError).toBeFalsy();
    expect(sentFilter(mockGetDisasterByCfda.mock.calls[0]?.[0])?.award_type_codes).toEqual([
      '06',
      '10',
      'F006',
      'F007',
    ]);
    expect(cfda.structuredContent).toMatchObject({
      applied_award_type_codes: '06, 10, F006, F007',
    });
    expect(textOf(cfda)).toContain('**applied_award_type_codes:** `06, 10, F006, F007`');

    mockGetDisasterByRecipient.mockResolvedValueOnce({
      results: [{ id: 'abc-R', name: 'Acme', obligation: 25 }],
      page_metadata: { hasNext: false, page: 1, total: 1, limit: 10 },
    });
    const recipient = await runToolContract(disasterSpendingTool, {
      dimension: 'recipient',
      filters: { def_codes: ['L'], award_type_codes: ['other financial assistance'] },
    });
    expect(recipient.isError).toBeFalsy();
    expect(sentFilter(mockGetDisasterByRecipient.mock.calls[0]?.[1])?.award_type_codes).toEqual([
      '09',
      '11',
      '-1',
      'F005',
      'F008',
      'F009',
      'F010',
    ]);
    expect(recipient.structuredContent).toMatchObject({
      applied_award_type_codes: '09, 11, -1, F005, F008, F009, F010',
    });
    expect(textOf(recipient)).toContain(
      '**applied_award_type_codes:** `09, 11, -1, F005, F008, F009, F010`',
    );

    mockGetDisasterByGeography.mockResolvedValueOnce({
      results: [{ shape_code: 'WA', display_name: 'Washington', amount: 50 }],
    });
    const geography = await runToolContract(disasterSpendingTool, {
      dimension: 'geography',
      filters: { def_codes: ['L'], award_type_codes: 'contracts, loans' },
    });
    expect(geography.isError).toBeFalsy();
    expect(geography.structuredContent).toMatchObject({
      applied_award_type_codes: 'A, B, C, D, 07, 08, F003, F004',
    });
    expect(textOf(geography)).toContain(
      '**applied_award_type_codes:** `A, B, C, D, 07, 08, F003, F004`',
    );

    // Blank string on breakdown omits applied_award_type_codes and sends no award_type_codes.
    mockGetDisasterByAgency.mockResolvedValueOnce({
      results: [],
      page_metadata: { hasNext: false, page: 1, total: 0, limit: 10 },
    });
    const blankBreakdown = await runToolContract(disasterSpendingTool, {
      dimension: 'agency',
      filters: { def_codes: ['L'], award_type_codes: '   ' },
    });
    expect(blankBreakdown.isError).toBeFalsy();
    expect(blankBreakdown.structuredContent).not.toHaveProperty('applied_award_type_codes');
    expect(sentFilter(mockGetDisasterByAgency.mock.calls[1]?.[1])).toEqual({ def_codes: ['L'] });

    // Overview omits applied_award_type_codes while noting nonblank codes and ignoring blank strings.
    mockGetDisasterOverview.mockResolvedValueOnce({ total_budget_authority: 1, spending: {} });
    const overviewWithCodes = await runToolContract(disasterSpendingTool, {
      dimension: 'overview',
      filters: { award_type_codes: 'grants' },
    });
    expect(overviewWithCodes.isError).toBeFalsy();
    expect(overviewWithCodes.structuredContent).not.toHaveProperty('applied_award_type_codes');
    expect(textOf(overviewWithCodes)).not.toContain('applied_award_type_codes');
    expect((overviewWithCodes.structuredContent as { notice?: string }).notice).toContain(
      'Ignored for dimension "overview": filters.award_type_codes.',
    );

    mockGetDisasterOverview.mockResolvedValueOnce({ total_budget_authority: 1, spending: {} });
    const overviewBlank = await runToolContract(disasterSpendingTool, {
      dimension: 'overview',
      filters: { award_type_codes: '   ' },
    });
    expect(overviewBlank.isError).toBeFalsy();
    expect(overviewBlank.structuredContent).not.toHaveProperty('applied_award_type_codes');
    expect((overviewBlank.structuredContent as { notice?: string }).notice).toBeUndefined();
  });

  it('ignores nonblank award_type_codes with a notice on agency spending_type=total and omits applied_award_type_codes (#156)', async () => {
    const textOf = (res: Awaited<ReturnType<typeof runToolContract>>) =>
      res.content.map((b) => (b.type === 'text' ? b.text : '')).join('\n');
    const sentFilter = (body: unknown) =>
      (body as { filter?: Record<string, unknown> } | undefined)?.filter;

    mockGetDisasterByAgency.mockResolvedValueOnce({
      results: [{ id: '1', code: '075', description: 'HHS', obligation: 100 }],
      page_metadata: { hasNext: false, page: 1, total: 1, limit: 10 },
    });
    const agencyTotal = await runToolContract(disasterSpendingTool, {
      dimension: 'agency',
      spending_type: 'total',
      filters: { def_codes: ['L'], award_type_codes: 'contracts' },
    });
    expect(agencyTotal.isError).toBeFalsy();
    expect(sentFilter(mockGetDisasterByAgency.mock.calls[0]?.[1])).toEqual({ def_codes: ['L'] });
    expect(agencyTotal.structuredContent).not.toHaveProperty('applied_award_type_codes');
    expect(textOf(agencyTotal)).not.toContain('applied_award_type_codes');
    const totalNotice = (agencyTotal.structuredContent as { notice?: string }).notice;
    expect(totalNotice).toContain(
      'Ignored for dimension "agency" with spending_type "total": filters.award_type_codes',
    );
    expect(textOf(agencyTotal)).toContain(
      'Ignored for dimension "agency" with spending_type "total": filters.award_type_codes',
    );

    // Blank award_type_codes on agency total emits no ignored-filter notice.
    mockGetDisasterByAgency.mockResolvedValueOnce({
      results: [{ id: '1', code: '075', description: 'HHS', obligation: 100 }],
      page_metadata: { hasNext: false, page: 1, total: 1, limit: 10 },
    });
    const agencyTotalBlank = await runToolContract(disasterSpendingTool, {
      dimension: 'agency',
      spending_type: 'total',
      filters: { def_codes: ['L'], award_type_codes: '   ' },
    });
    expect(agencyTotalBlank.isError).toBeFalsy();
    expect(agencyTotalBlank.structuredContent).not.toHaveProperty('applied_award_type_codes');
    expect((agencyTotalBlank.structuredContent as { notice?: string }).notice).toBeUndefined();

    // Combining query and award_type_codes on agency total reports both ignored filters.
    mockGetDisasterByAgency.mockResolvedValueOnce({
      results: [{ id: '1', code: '075', description: 'HHS', obligation: 100 }],
      page_metadata: { hasNext: false, page: 1, total: 1, limit: 10 },
    });
    const combined = await runToolContract(disasterSpendingTool, {
      dimension: 'agency',
      spending_type: 'total',
      filters: { def_codes: ['L'], query: 'acme', award_type_codes: 'grants' },
    });
    expect(combined.isError).toBeFalsy();
    const combinedNotice = (combined.structuredContent as { notice?: string }).notice ?? '';
    expect(combinedNotice).toContain('Ignored for dimension "agency": filters.query.');
    expect(combinedNotice).toContain(
      'Ignored for dimension "agency" with spending_type "total": filters.award_type_codes',
    );
  });

  it('advertises filters.award_type_codes as array of strings naming groups and cfda assistance-only scope (#156)', () => {
    const filtersNode = advertisedProperty(disasterSpendingTool.input, 'filters') as {
      properties: Record<string, Record<string, unknown>>;
    };
    const node = filtersNode.properties.award_type_codes!;
    expect(node).toMatchObject({ type: 'array', items: { type: 'string' } });
    const desc = String(node.description);
    for (const group of ['contracts', 'idvs', 'grants', 'direct_payments', 'loans', 'other']) {
      expect(desc).toContain(group);
    }
    expect(desc).toContain('cfda');
    expect(desc).toMatch(/assistance/i);
    expect(desc).toContain('spending_type "total"');
  });
});
