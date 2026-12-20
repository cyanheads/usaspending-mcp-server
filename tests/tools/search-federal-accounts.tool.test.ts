/**
 * @fileoverview Tests for search-federal-accounts tool.
 * @module tests/tools/search-federal-accounts.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, getEnrichment, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeAgencyCode } from '@/mcp-server/tools/definitions/agency-filters.js';
import { searchFederalAccountsTool } from '@/mcp-server/tools/definitions/search-federal-accounts.tool.js';
import { advertisedProperty, loadWithClampLimits } from '../helpers/clamp-mode.js';
import { markdownText } from '../helpers/markdown-text.js';
import { renderedContentText } from '../helpers/tool-result.js';

const mockSearchFederalAccounts = vi.fn();

vi.mock('@/services/usaspending/usaspending-service.js', () => ({
  getUSASpendingService: () => ({ searchFederalAccounts: mockSearchFederalAccounts }),
}));

/** Wiring of the shared count-limit mechanism (full table in tests/tools/count-limit.test.ts). */
describe('limit above the 100 cap (#99)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    mockSearchFederalAccounts.mockReset();
  });

  const raw = (result: Awaited<ReturnType<typeof runToolContract>>) =>
    result.content.map((b) => ('text' in b ? b.text : '')).join('\n');

  it('reads limit 101 as 100: the request, page_metadata.limit, limitClamp, and the notice on both surfaces', async () => {
    mockSearchFederalAccounts.mockResolvedValueOnce({
      results: [{ account_number: '097-0100' }],
      count: 1,
      page: 1,
      hasNext: false,
    });

    const result = await runToolContract(searchFederalAccountsTool, { limit: 101 });

    expect(result.isError).toBeFalsy();
    expect(mockSearchFederalAccounts.mock.calls[0]?.[0]).toMatchObject({ limit: 100, page: 1 });
    expect(result.structuredContent).toMatchObject({
      page_metadata: { limit: 100 },
      limitClamp: { field: 'limit', requested: 101, applied: 100 },
      notice: 'limit 101 exceeds the per-call maximum of 100; this call used limit 100.',
    });
    expect(raw(result)).toContain('**Per page:** 100');
    expect(raw(result)).toContain('**Limit clamp:** `limit` requested 101, applied 100');
    expect(markdownText(raw(result))).toContain('limit 101 exceeds the per-call maximum of 100');
  });

  it('keeps the clamp sentence beside the empty-result notice', async () => {
    mockSearchFederalAccounts.mockResolvedValueOnce({
      results: [],
      count: 0,
      page: 1,
      hasNext: false,
    });

    const result = await runToolContract(searchFederalAccountsTool, {
      keyword: 'nothing',
      limit: 101,
    });

    expect((result.structuredContent as { notice?: string }).notice).toBe(
      'limit 101 exceeds the per-call maximum of 100; this call used limit 100. No federal accounts matched: keyword="nothing". Try removing filters or using a broader keyword.',
    );
  });

  it('advertises no maximum by default, and maximum 100 with rejection under USASPENDING_CLAMP_LIMITS=false', async () => {
    expect(advertisedProperty(searchFederalAccountsTool.input, 'limit')).toEqual({
      type: 'integer',
      minimum: 1,
      default: 10,
      description: 'Accounts per page. Default 10, at most 100 per call.',
    });

    const strict = await loadWithClampLimits(
      'false',
      async () =>
        (await import('@/mcp-server/tools/definitions/search-federal-accounts.tool.js'))
          .searchFederalAccountsTool,
    );

    expect(advertisedProperty(strict.input, 'limit')).toMatchObject({ maximum: 100 });
    const rejected = await runToolContract(strict, { limit: 101 });
    expect(rejected.isError).toBe(true);
    expect(raw(rejected)).toContain('Too big: expected number to be <=100');
    expect(mockSearchFederalAccounts).not.toHaveBeenCalled();
  });
});

describe('searchFederalAccountsTool', () => {
  beforeEach(() => {
    mockSearchFederalAccounts.mockReset();
  });
  // Budgetary-resource values captured from the FY2024/FY2025 upstream controls.
  it.each([
    [2024, 10_735_613_505.05],
    [2025, 11_130_641_014.63],
  ])(
    'forwards FY%i alongside agency filters and preserves the returned year on both surfaces',
    async (year, resources) => {
      mockSearchFederalAccounts.mockResolvedValueOnce({
        fy: String(year),
        count: 2,
        results: [
          { account_number: '014-0680', budgetary_resources: resources },
          { account_number: '014-5430', budgetary_resources: 0 },
        ],
      });
      const result = await runToolContract(searchFederalAccountsTool, {
        agency_identifier: '014',
        fiscal_year: year,
      });
      expect(mockSearchFederalAccounts).toHaveBeenLastCalledWith(
        expect.objectContaining({ filters: { agency_identifier: '014', fy: String(year) } }),
        expect.anything(),
      );
      expect(result.structuredContent).toMatchObject({
        fiscal_year: year,
        results: [{ budgetary_resources: resources }, { budgetary_resources: 0 }],
      });
      expect(result.content).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'text',
            text: expect.stringContaining(`**Fiscal Year:** ${year}`),
          }),
        ]),
      );
      const rendered = markdownText(
        result.content
          .filter((block) => block.type === 'text')
          .map((block) => block.text)
          .join('\n'),
      );
      expect(rendered).toContain('Fiscal Year:');
      expect(rendered).toContain(String(year));
    },
  );

  it('rejects a nonblank string year before calling the service', async () => {
    const result = await runToolContract(searchFederalAccountsTool, { fiscal_year: '2025' });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams },
    });
    expect(mockSearchFederalAccounts).not.toHaveBeenCalled();
  });

  it('preserves the effective year on an empty search', async () => {
    mockSearchFederalAccounts.mockResolvedValueOnce({ fy: 2025, count: 0, results: [] });
    const result = await runToolContract(searchFederalAccountsTool, { fiscal_year: 2025 });
    expect(result.structuredContent).toMatchObject({
      fiscal_year: 2025,
      results: [],
      notice: expect.any(String),
    });
    expect(JSON.stringify(result.content)).toContain('2025');
  });

  it('treats a blank year as omitted', async () => {
    mockSearchFederalAccounts.mockResolvedValueOnce({ results: [] });
    const result = await runToolContract(searchFederalAccountsTool, { fiscal_year: '  ' });
    expect(result.isError).not.toBe(true);
    expect(mockSearchFederalAccounts).toHaveBeenLastCalledWith(
      { sort: { field: 'budgetary_resources', direction: 'desc' }, page: 1, limit: 10 },
      expect.anything(),
    );
  });
  it('preserves the unfiltered default request', async () => {
    mockSearchFederalAccounts.mockResolvedValueOnce({
      fy: '2025',
      results: [{ account_number: '014-0680', account_name: 'Water Resources' }],
    });
    const result = await runToolContract(searchFederalAccountsTool, {});
    expect(mockSearchFederalAccounts).toHaveBeenLastCalledWith(
      { sort: { field: 'budgetary_resources', direction: 'desc' }, page: 1, limit: 10 },
      expect.anything(),
    );
    expect(result.isError).not.toBe(true);
    expect(searchFederalAccountsTool.output.parse(result.structuredContent)).toEqual({
      fiscal_year: 2025,
      results: [{ account_number: '014-0680', account_name: 'Water Resources' }],
      page_metadata: { page: 1, has_next: false, limit: 10 },
    });
    expect(
      markdownText(
        result.content
          .filter((block) => block.type === 'text')
          .map((block) => block.text)
          .join('\n'),
      ),
    ).toContain('Water Resources');
  });
  it('returns accounts for a keyword search', async () => {
    mockSearchFederalAccounts.mockResolvedValueOnce({
      count: 42,
      page: 1,
      hasNext: true,
      hasPrevious: false,
      results: [
        {
          account_id: 6052,
          account_number: '097-8097',
          account_name: 'Department of Defense Military Retirement Fund',
          agency_identifier: '097',
          managing_agency: 'Department of Defense',
          managing_agency_acronym: 'DOD',
          budgetary_resources: 257716000000.0,
        },
      ],
    });

    const ctx = createMockContext({ errors: searchFederalAccountsTool.errors });
    const input = searchFederalAccountsTool.input.parse({ keyword: 'defense', limit: 5 });
    const result = await searchFederalAccountsTool.handler(input, ctx);

    expect(result.results).toHaveLength(1);
    expect(result.results[0]!.account_number).toBe('097-8097');
    expect(result.results[0]!.account_name).toBe('Department of Defense Military Retirement Fund');
    expect(result.results[0]!.managing_agency).toBe('Department of Defense');
    expect(result.results[0]!.managing_agency_acronym).toBe('DOD');
    expect(result.results[0]!.budgetary_resources).toBe(257716000000.0);
    expect(result.page_metadata.count).toBe(42);
    expect(result.page_metadata.has_next).toBe(true);

    const enrichment = getEnrichment(ctx);
    expect(enrichment.totalCount).toBe(42);
    expect(enrichment.page).toBe(1);
    expect(enrichment.has_next).toBe(true);
  });

  it('populates empty-results notice when no accounts match', async () => {
    mockSearchFederalAccounts.mockResolvedValueOnce({
      count: 0,
      page: 1,
      hasNext: false,
      results: [],
    });

    const ctx = createMockContext({ errors: searchFederalAccountsTool.errors });
    const input = searchFederalAccountsTool.input.parse({
      keyword: 'zzznomatch',
      agency_identifier: '999',
    });
    const result = await searchFederalAccountsTool.handler(input, ctx);

    expect(result.results).toHaveLength(0);
    const enrichment = getEnrichment(ctx);
    expect(typeof enrichment.notice).toBe('string');
    expect(enrichment.notice).toContain('zzznomatch');
  });

  it('handles sparse account — optional fields omitted by upstream', async () => {
    mockSearchFederalAccounts.mockResolvedValueOnce({
      count: 1,
      page: 1,
      hasNext: false,
      results: [
        {
          account_number: '012-3456',
          account_name: 'Sparse Agency Fund',
          // agency_identifier, managing_agency, managing_agency_acronym, budgetary_resources omitted
        },
      ],
    });

    const ctx = createMockContext({ errors: searchFederalAccountsTool.errors });
    const input = searchFederalAccountsTool.input.parse({ keyword: 'sparse' });
    const result = await searchFederalAccountsTool.handler(input, ctx);

    expect(result.results).toHaveLength(1);
    expect(result.results[0]!.account_number).toBe('012-3456');
    expect(result.results[0]!.agency_identifier).toBeUndefined();
    expect(result.results[0]!.managing_agency).toBeUndefined();
    expect(result.results[0]!.managing_agency_acronym).toBeUndefined();
    expect(result.results[0]!.budgetary_resources).toBeUndefined();
  });

  it('throws when service call fails', async () => {
    mockSearchFederalAccounts.mockRejectedValueOnce(new Error('API error'));

    const ctx = createMockContext({ errors: searchFederalAccountsTool.errors });
    const input = searchFederalAccountsTool.input.parse({ keyword: 'defense' });
    await expect(searchFederalAccountsTool.handler(input, ctx)).rejects.toThrow();
  });

  it('formats output with all account fields', () => {
    const output = {
      results: [
        {
          account_number: '097-8097',
          account_name: 'DoD Military Retirement Fund',
          agency_identifier: '097',
          managing_agency: 'Department of Defense',
          managing_agency_acronym: 'DOD',
          budgetary_resources: 257716000000,
        },
      ],
      page_metadata: { count: 1, page: 1, has_next: false, limit: 10 },
    };

    const blocks = searchFederalAccountsTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('097-8097');
    expect(text).toContain('DoD Military Retirement Fund');
    expect(text).toContain('Department of Defense');
    expect(text).toContain('DOD');
    expect(text).toContain('257');
  });

  it('renders the item total as a labeled count, not a page count (issue #34)', () => {
    // count=200 is the item total; it must be labeled, not interpolated after "Page:" as a page count.
    const output = {
      results: [{ account_number: '012-3456', account_name: 'Sparse Fund' }],
      page_metadata: { count: 200, page: 1, has_next: true, limit: 2 },
    };

    const text = (searchFederalAccountsTool.format!(output)[0] as { text: string }).text;
    expect(text).toContain('**Total items:** ~200');
    expect(text).not.toContain(' of ~');
  });

  describe('agency_identifier and keyword normalization (#149)', () => {
    it.each([
      ['80', '080'],
      [' 80 ', '080'],
      ['7', '007'],
      [' 7 ', '007'],
      ['080', '080'],
      [' 080 ', '080'],
      ['1601', '1601'],
      [' 1601 ', '1601'],
      [' abc ', 'abc'],
    ])(
      'normalizes agency_identifier %j to %j before sending upstream',
      async (inputCode, expected) => {
        mockSearchFederalAccounts.mockResolvedValueOnce({
          count: 18,
          limit: 5,
          page: 1,
          fy: '2026',
          hasNext: true,
          results: [
            {
              account_number: '080-0124',
              account_name: 'Exploration, National Aeronautics and Space Administration',
              agency_identifier: '080',
              managing_agency: 'National Aeronautics and Space Administration',
              managing_agency_acronym: 'NASA',
              budgetary_resources: 15566848830.37,
            },
          ],
        });

        const result = await runToolContract(searchFederalAccountsTool, {
          agency_identifier: inputCode,
          limit: 5,
        });

        expect(result.isError).toBeFalsy();
        expect(mockSearchFederalAccounts).toHaveBeenLastCalledWith(
          expect.objectContaining({ filters: { agency_identifier: expected } }),
          expect.anything(),
        );
      },
    );

    it('echoes the normalized agency_identifier in the zero-match notice', async () => {
      mockSearchFederalAccounts.mockResolvedValueOnce({
        count: 0,
        limit: 10,
        page: 1,
        hasNext: false,
        results: [],
      });

      const result = await runToolContract(searchFederalAccountsTool, { agency_identifier: ' 7 ' });

      const notice = (result.structuredContent as { notice?: string }).notice;
      expect(notice).toContain('agency_identifier="007"');
      expect(notice).not.toContain('agency_identifier=" 7 "');
      expect(renderedContentText(result)).toContain('agency_identifier="007"');
    });

    it.each(['', '   '])('treats blank agency_identifier %j as unset', async (blank) => {
      mockSearchFederalAccounts.mockResolvedValueOnce({
        count: 0,
        limit: 10,
        page: 1,
        hasNext: false,
        results: [],
      });

      const result = await runToolContract(searchFederalAccountsTool, { agency_identifier: blank });

      expect(mockSearchFederalAccounts).toHaveBeenLastCalledWith(
        { sort: { field: 'budgetary_resources', direction: 'desc' }, page: 1, limit: 10 },
        expect.anything(),
      );
      const notice = (result.structuredContent as { notice?: string }).notice;
      expect(notice).toBe(
        'No federal accounts matched. Try a different keyword or agency identifier.',
      );
      expect(notice).not.toContain('agency_identifier=');
    });

    it('omits blank agency_identifier while keeping fiscal_year in filters', async () => {
      mockSearchFederalAccounts.mockResolvedValueOnce({
        fy: '2025',
        count: 1,
        page: 1,
        hasNext: false,
        results: [{ account_number: '080-0124' }],
      });

      await runToolContract(searchFederalAccountsTool, {
        agency_identifier: '   ',
        fiscal_year: 2025,
      });

      expect(mockSearchFederalAccounts).toHaveBeenLastCalledWith(
        expect.objectContaining({ filters: { fy: '2025' } }),
        expect.anything(),
      );
    });

    it.each(['', '   '])(
      'treats blank keyword %j as unset upstream and in empty-result notices',
      async (blank) => {
        mockSearchFederalAccounts.mockResolvedValueOnce({
          count: 0,
          limit: 10,
          page: 1,
          hasNext: false,
          results: [],
        });

        const result = await runToolContract(searchFederalAccountsTool, { keyword: blank });

        expect(mockSearchFederalAccounts).toHaveBeenLastCalledWith(
          { sort: { field: 'budgetary_resources', direction: 'desc' }, page: 1, limit: 10 },
          expect.anything(),
        );
        const notice = (result.structuredContent as { notice?: string }).notice;
        expect(notice).toBe(
          'No federal accounts matched. Try a different keyword or agency identifier.',
        );
        expect(notice).not.toContain('keyword=');
      },
    );

    it('preserves nonblank keyword forwarding and trims surrounding whitespace', async () => {
      mockSearchFederalAccounts.mockResolvedValueOnce({
        count: 0,
        limit: 10,
        page: 1,
        hasNext: false,
        results: [],
      });

      const result = await runToolContract(searchFederalAccountsTool, { keyword: ' defense ' });

      expect(mockSearchFederalAccounts).toHaveBeenLastCalledWith(
        expect.objectContaining({ keyword: 'defense' }),
        expect.anything(),
      );
      expect((result.structuredContent as { notice?: string }).notice).toContain(
        'keyword="defense"',
      );
    });

    it('documents 1-2 digit zero-padding on agency_identifier', () => {
      expect(
        advertisedProperty(searchFederalAccountsTool.input, 'agency_identifier'),
      ).toMatchObject({
        description: expect.stringMatching(/zero-padded.*"80" becomes "080"/i),
      });
    });
  });

  describe('normalizeAgencyCode', () => {
    it.each([
      [undefined, undefined],
      ['', undefined],
      ['   ', undefined],
      ['0', '000'],
      ['7', '007'],
      [' 80 ', '080'],
      ['080', '080'],
      ['1601', '1601'],
      ['00080', '00080'],
      [' abc ', 'abc'],
      [' 8a ', '8a'],
      ['-5', '-5'],
      ['٨٠', '٨٠'],
    ])('normalizes %j to %j', (rawCode, expected) => {
      expect(normalizeAgencyCode(rawCode)).toBe(expected);
    });
  });

  describe('exhausted pages (#146)', () => {
    it('reports past-the-end on both surfaces when page exceeds positive count', async () => {
      // Live capture: agency_identifier="070", page=999, limit=10.
      mockSearchFederalAccounts.mockResolvedValueOnce({
        count: 134,
        limit: 10,
        page: 999,
        fy: '2026',
        keyword: null,
        next: null,
        previous: 998,
        hasNext: false,
        hasPrevious: true,
        results: [],
      });

      const result = await runToolContract(searchFederalAccountsTool, {
        agency_identifier: '070',
        page: 999,
        limit: 10,
      });

      expect(result.isError).toBeFalsy();
      const expectedNotice =
        'Page 999 is past the end of the 134 matching results. Request an earlier page with the same filters.';
      expect((result.structuredContent as { notice?: string }).notice).toBe(expectedNotice);
      expect((result.structuredContent as { notice?: string }).notice).not.toContain(
        'No federal accounts matched',
      );
      expect(renderedContentText(result)).toContain(expectedNotice);
    });

    it('composes limit clamp and past-the-end notices on an exhausted page', async () => {
      mockSearchFederalAccounts.mockResolvedValueOnce({
        count: 134,
        limit: 100,
        page: 999,
        hasNext: false,
        results: [],
      });

      const result = await runToolContract(searchFederalAccountsTool, {
        agency_identifier: '070',
        page: 999,
        limit: 150,
      });

      const notice = (result.structuredContent as { notice?: string }).notice;
      expect(notice).toBe(
        'limit 150 exceeds the per-call maximum of 100; this call used limit 100. Page 999 is past the end of the 134 matching results. Request an earlier page with the same filters.',
      );
      expect(renderedContentText(result)).toContain(
        'Page 999 is past the end of the 134 matching results',
      );
    });

    it('avoids zero-match wording when count is omitted by upstream', async () => {
      mockSearchFederalAccounts.mockResolvedValueOnce({
        page: 2,
        hasNext: false,
        results: [],
      });

      const result = await runToolContract(searchFederalAccountsTool, { page: 2 });

      expect((result.structuredContent as { notice?: string }).notice).toBe(
        'Page 2 returned no results. The API did not supply a total match count.',
      );
    });
  });
});
