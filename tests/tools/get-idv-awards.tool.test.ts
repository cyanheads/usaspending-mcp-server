/**
 * @fileoverview Tests for get-idv-awards tool.
 * @module tests/tools/get-idv-awards.tool.test
 */

import { createMockContext, getEnrichment, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getIdvAwardsTool } from '@/mcp-server/tools/definitions/get-idv-awards.tool.js';
import { advertisedProperty, loadWithClampLimits } from '../helpers/clamp-mode.js';
import { markdownText } from '../helpers/markdown-text.js';
import { renderedContentText } from '../helpers/tool-result.js';

const mockGetIdvAwards = vi.fn();

vi.mock('@/services/usaspending/usaspending-service.js', () => ({
  getUSASpendingService: () => ({ getIdvAwards: mockGetIdvAwards }),
}));

/** Wiring of the shared count-limit mechanism (full table in tests/tools/count-limit.test.ts). */
describe('limit above the 100 cap (#99)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    mockGetIdvAwards.mockReset();
  });

  const raw = (result: Awaited<ReturnType<typeof runToolContract>>) =>
    result.content.map((b) => ('text' in b ? b.text : '')).join('\n');
  const fullPage = (hasNext: boolean) => ({
    page_metadata: { page: 1, hasNext, hasPrevious: false },
    results: Array.from({ length: 100 }, (_, i) => ({
      generated_unique_award_id: `CONT_AWD_CHILD_${i}`,
    })),
  });

  it.each([100, 101])(
    'a full 100-row page the upstream marks as last reports has_next at limit %i, since the fullness guard reads the applied limit',
    async (limit) => {
      mockGetIdvAwards.mockResolvedValueOnce(fullPage(false));

      const result = await runToolContract(getIdvAwardsTool, { award_id: 'CONT_IDV_X', limit });

      expect(result.isError).toBeFalsy();
      expect(mockGetIdvAwards.mock.calls[0]?.[0]).toMatchObject({ limit: 100 });
      expect(result.structuredContent).toMatchObject({
        page_metadata: { has_next: true, limit: 100 },
        has_next_page: true,
      });
      expect(raw(result)).toContain('**Has next:** Yes');
      expect(raw(result)).toContain('**Per page:** 100');
      if (limit === 101) {
        expect(result.structuredContent).toMatchObject({
          limitClamp: { field: 'limit', requested: 101, applied: 100 },
          notice: 'limit 101 exceeds the per-call maximum of 100; this call used limit 100.',
        });
        expect(raw(result)).toContain('**Limit clamp:** `limit` requested 101, applied 100');
      } else {
        expect(result.structuredContent).not.toHaveProperty('limitClamp');
      }
    },
  );

  it('keeps the clamp sentence beside the truncation guidance, with truncated cap at the applied limit and no raise-limit hint', async () => {
    mockGetIdvAwards.mockResolvedValueOnce(fullPage(true));

    const result = await runToolContract(getIdvAwardsTool, { award_id: 'CONT_IDV_X', limit: 101 });

    const sc = result.structuredContent as Record<string, unknown>;
    expect(sc).toMatchObject({ truncated: true, shown: 100, cap: 100 });
    expect(sc.notice).toBe(
      'limit 101 exceeds the per-call maximum of 100; this call used limit 100. More child awards remain beyond this page. Request the next page to continue; an empty or short page marks the end.',
    );
    expect(markdownText(raw(result))).toContain(
      'this call used limit 100. More child awards remain beyond this page.',
    );
  });

  it('keeps the raise-limit hint below the cap', async () => {
    mockGetIdvAwards.mockResolvedValueOnce({
      page_metadata: { page: 1, hasNext: true, hasPrevious: false },
      results: [{ generated_unique_award_id: 'A' }, { generated_unique_award_id: 'B' }],
    });

    const result = await runToolContract(getIdvAwardsTool, { award_id: 'CONT_IDV_X', limit: 2 });

    expect((result.structuredContent as { notice?: string }).notice).toBe(
      'More child awards remain beyond this page. Request the next page to continue; an empty or short page marks the end. Raise limit up to 100 for fewer round-trips.',
    );
  });

  it('keeps the clamp sentence beside the empty-page notice', async () => {
    mockGetIdvAwards.mockResolvedValueOnce({
      page_metadata: { page: 1, hasNext: false, hasPrevious: false },
      results: [],
    });

    const result = await runToolContract(getIdvAwardsTool, {
      award_id: 'CONT_IDV_EMPTY',
      limit: 250,
    });

    const notice = (result.structuredContent as { notice?: string }).notice;
    expect(notice).toContain('limit 250 exceeds the per-call maximum of 100');
    expect(notice).toContain(
      'Page 1 returned no results. The API did not supply a total match count.',
    );
    expect(notice).toContain('CONT_IDV_EMPTY');
    expect(notice).toContain('type="child_idvs"');
    expect(notice).toContain('type="grandchild_awards"');
    expect(notice).not.toContain('No child awards');
  });

  it('advertises no maximum by default, and maximum 100 with rejection under USASPENDING_CLAMP_LIMITS=false', async () => {
    expect(advertisedProperty(getIdvAwardsTool.input, 'limit')).toEqual({
      type: 'integer',
      minimum: 1,
      default: 10,
      description: 'Child awards per page. Default 10, at most 100 per call.',
    });

    const strict = await loadWithClampLimits(
      'false',
      async () =>
        (await import('@/mcp-server/tools/definitions/get-idv-awards.tool.js')).getIdvAwardsTool,
    );

    expect(advertisedProperty(strict.input, 'limit')).toMatchObject({ maximum: 100 });
    const rejected = await runToolContract(strict, { award_id: 'X', limit: 101 });
    expect(rejected.isError).toBe(true);
    expect(raw(rejected)).toContain('Too big: expected number to be <=100');
    expect(mockGetIdvAwards).not.toHaveBeenCalled();
  });
});

/**
 * POST idvs/awards/ returns only `results` and `page_metadata` at the top level —
 * every pagination field is nested. Fixtures mirror that shape so a handler reading
 * the flat top level cannot pass.
 */
describe('getIdvAwardsTool', () => {
  it.each(['amount', '', ' ', 'OBLIGATED_AMOUNT'])(
    'rejects unsupported sort %j before I/O',
    async (sort) => {
      mockGetIdvAwards.mockClear();
      expect(getIdvAwardsTool.input.safeParse({ award_id: 'CONT_IDV_PARENT', sort }).success).toBe(
        false,
      );
      expect(mockGetIdvAwards).not.toHaveBeenCalled();
    },
  );
  it.each([
    'award_type',
    'description',
    'funding_agency',
    'awarding_agency',
    'last_date_to_order',
    'obligated_amount',
    'period_of_performance_current_end_date',
    'period_of_performance_start_date',
    'piid',
  ] as const)('accepts sort %s', async (sort) => {
    mockGetIdvAwards.mockResolvedValueOnce({ results: [] });
    const result = await runToolContract(getIdvAwardsTool, { award_id: 'CONT_IDV_PARENT', sort });
    expect(result.isError).toBeFalsy();
    expect(mockGetIdvAwards.mock.lastCall?.[0]).toMatchObject({ sort });
  });
  it('returns child awards for a valid IDV award_id', async () => {
    mockGetIdvAwards.mockResolvedValueOnce({
      page_metadata: { page: 1, next: 2, previous: null, hasNext: true, hasPrevious: false },
      results: [
        {
          award_id: 291813109,
          generated_unique_award_id: 'CONT_AWD_80KSC024FA106_8000_NNK14MA74C_8000',
          piid: '80KSC024FA106',
          award_type: 'DELIVERY ORDER',
          description: 'SPECIAL STUDIES SERVICES',
          obligated_amount: 295048.0,
          period_of_performance_start_date: '2024-08-12',
          period_of_performance_current_end_date: '2024-09-12',
          last_date_to_order: null,
          awarding_agency: 'National Aeronautics and Space Administration',
          funding_agency: 'National Aeronautics and Space Administration',
          awarding_agency_slug: 'national-aeronautics-and-space-administration',
          funding_agency_slug: 'national-aeronautics-and-space-administration',
        },
      ],
    });

    const ctx = createMockContext({ errors: getIdvAwardsTool.errors });
    const input = getIdvAwardsTool.input.parse({ award_id: 'CONT_IDV_NNK14MA74C_8000' });
    const result = await getIdvAwardsTool.handler(input, ctx);

    expect(result.award_id).toBe('CONT_IDV_NNK14MA74C_8000');
    expect(result.results).toHaveLength(1);
    expect(result.results[0]!.generated_unique_award_id).toBe(
      'CONT_AWD_80KSC024FA106_8000_NNK14MA74C_8000',
    );
    expect(result.results[0]!.piid).toBe('80KSC024FA106');
    expect(result.results[0]!.award_type).toBe('DELIVERY ORDER');
    expect(result.results[0]!.obligated_amount).toBe(295048.0);
    expect(result.results[0]!.awarding_agency).toBe(
      'National Aeronautics and Space Administration',
    );
    // last_date_to_order is null — should be omitted from output
    expect(result.results[0]!.last_date_to_order).toBeUndefined();
    expect(result.page_metadata.has_next).toBe(true);
    expect(result.page_metadata.has_previous).toBe(false);

    const enrichment = getEnrichment(ctx);
    expect(enrichment.parent_award_id).toBe('CONT_IDV_NNK14MA74C_8000');
    expect(enrichment.has_next_page).toBe(true);
    expect(enrichment.current_page).toBe(1);
  });

  it('discloses truncation when a full page has more results', async () => {
    mockGetIdvAwards.mockResolvedValueOnce({
      page_metadata: { page: 1, next: 2, previous: null, hasNext: true, hasPrevious: false },
      results: Array.from({ length: 2 }, (_, i) => ({
        generated_unique_award_id: `CONT_AWD_CHILD_${i}`,
      })),
    });

    const ctx = createMockContext({ errors: getIdvAwardsTool.errors });
    const input = getIdvAwardsTool.input.parse({ award_id: 'CONT_IDV_FULLPAGE_000', limit: 2 });
    await getIdvAwardsTool.handler(input, ctx);

    const enrichment = getEnrichment(ctx);
    expect(enrichment.truncated).toBe(true);
    expect(enrichment.shown).toBe(2);
    expect(enrichment.cap).toBe(2);
    expect(enrichment.notice).toBeDefined();
  });

  it('keeps continuation but sets no truncated on a full page the upstream marks as last (#76)', async () => {
    // The live shape for CONT_IDV_NNK14MA74C_8000 at limit 12: twelve rows, hasNext
    // false, and an empty page 2. has_next keeps the precautionary fullness guard;
    // truncated needs evidence that rows exist beyond the page, and there is none.
    mockGetIdvAwards.mockResolvedValueOnce({
      page_metadata: { page: 1, next: null, previous: null, hasNext: false, hasPrevious: false },
      results: Array.from({ length: 12 }, (_, i) => ({
        generated_unique_award_id: `CONT_AWD_CHILD_${i}`,
      })),
    });

    const result = await runToolContract(getIdvAwardsTool, {
      award_id: 'CONT_IDV_NNK14MA74C_8000',
      limit: 12,
    });

    expect(result.isError).toBeFalsy();
    const sc = result.structuredContent as Record<string, unknown>;
    expect((sc.page_metadata as { has_next: boolean }).has_next).toBe(true);
    expect(sc.has_next_page).toBe(true);
    expect(sc.truncated).toBeUndefined();
    expect(sc.shown).toBeUndefined();
    expect(sc.cap).toBeUndefined();
    expect(sc.notice).toBeUndefined();
    const text = result.content.map((b) => (b.type === 'text' ? b.text : '')).join('\n');
    expect(text).toContain('**Has next:** Yes');
    expect(text).not.toContain('truncated');
  });

  it('sets truncated from the upstream hasNext on both surfaces (#76)', async () => {
    // Same IDV at limit 6: page 1 is full and the upstream reports a next page.
    mockGetIdvAwards.mockResolvedValueOnce({
      page_metadata: { page: 1, next: 2, previous: null, hasNext: true, hasPrevious: false },
      results: Array.from({ length: 6 }, (_, i) => ({
        generated_unique_award_id: `CONT_AWD_CHILD_${i}`,
      })),
    });

    const result = await runToolContract(getIdvAwardsTool, {
      award_id: 'CONT_IDV_NNK14MA74C_8000',
      limit: 6,
    });

    const sc = result.structuredContent as Record<string, unknown>;
    expect(sc.truncated).toBe(true);
    expect(sc.shown).toBe(6);
    expect(sc.cap).toBe(6);
    expect(sc.notice).toContain('next page');
    const text = result.content.map((b) => (b.type === 'text' ? b.text : '')).join('\n');
    expect(text).toContain('next page');
  });

  it('does not disclose continuation on a short final page', async () => {
    mockGetIdvAwards.mockResolvedValueOnce({
      page_metadata: { page: 2, next: null, previous: 1, hasNext: false, hasPrevious: true },
      results: [{ generated_unique_award_id: 'CONT_AWD_LAST_001' }],
    });

    const ctx = createMockContext({ errors: getIdvAwardsTool.errors });
    const input = getIdvAwardsTool.input.parse({ award_id: 'CONT_IDV_END_000', limit: 2, page: 2 });
    const result = await getIdvAwardsTool.handler(input, ctx);

    expect(result.page_metadata.has_next).toBe(false);
    expect(result.page_metadata.has_previous).toBe(true);
    const enrichment = getEnrichment(ctx);
    expect(enrichment.has_next_page).toBe(false);
    expect(enrichment.truncated).toBeUndefined();
  });

  it('reports has_previous on a page past the first (#46)', async () => {
    // The live page-2 shape for CONT_IDV_FA862115D6276_9700 at limit 2. Reading these
    // from the response top level instead of page_metadata pinned has_previous to false
    // on every page.
    mockGetIdvAwards.mockResolvedValueOnce({
      page_metadata: { page: 2, next: 3, previous: 1, hasNext: true, hasPrevious: true },
      results: [
        { generated_unique_award_id: 'CONT_AWD_CHILD_P2_A', piid: 'FA862115F6276A' },
        { generated_unique_award_id: 'CONT_AWD_CHILD_P2_B', piid: 'FA862115F6276B' },
      ],
    });

    const ctx = createMockContext({ errors: getIdvAwardsTool.errors });
    const input = getIdvAwardsTool.input.parse({
      award_id: 'CONT_IDV_FA862115D6276_9700',
      limit: 2,
      page: 2,
    });
    const result = await getIdvAwardsTool.handler(input, ctx);

    expect(result.page_metadata.has_previous).toBe(true);
    expect(result.page_metadata.page).toBe(2);
    expect(result.page_metadata.has_next).toBe(true);
    expect(getEnrichment(ctx).current_page).toBe(2);
  });

  it('honors the upstream hasNext on a short page instead of discarding it (#46)', async () => {
    // A short page cannot trigger the page-fullness fallback, so has_next here is
    // truthful only if the nested upstream flag is actually read.
    mockGetIdvAwards.mockResolvedValueOnce({
      page_metadata: { page: 1, next: 2, previous: null, hasNext: true, hasPrevious: false },
      results: [{ generated_unique_award_id: 'CONT_AWD_SHORT_001' }],
    });

    const ctx = createMockContext({ errors: getIdvAwardsTool.errors });
    const input = getIdvAwardsTool.input.parse({ award_id: 'CONT_IDV_SHORT_000', limit: 2 });
    const result = await getIdvAwardsTool.handler(input, ctx);

    expect(result.results).toHaveLength(1);
    expect(result.page_metadata.has_next).toBe(true);
    expect(getEnrichment(ctx).has_next_page).toBe(true);
  });

  it('populates empty-results notice on page 1 suggesting only the other two types', async () => {
    mockGetIdvAwards.mockResolvedValueOnce({
      page_metadata: { page: 1, next: null, previous: null, hasNext: false, hasPrevious: false },
      results: [],
    });

    const ctx = createMockContext({ errors: getIdvAwardsTool.errors });
    const input = getIdvAwardsTool.input.parse({
      award_id: 'CONT_IDV_NOSUBS_0000',
      type: 'child_idvs',
    });
    const result = await getIdvAwardsTool.handler(input, ctx);

    expect(result.results).toHaveLength(0);
    const enrichment = getEnrichment(ctx);
    expect(typeof enrichment.notice).toBe('string');
    expect(enrichment.notice).toContain('Page 1 returned no results.');
    expect(enrichment.notice).toContain('CONT_IDV_NOSUBS_0000');
    expect(enrichment.notice).toContain('type="child_awards"');
    expect(enrichment.notice).toContain('type="grandchild_awards"');
    expect(enrichment.notice).not.toContain('child_idvs');
  });

  it('handles sparse child award — optional fields omitted by upstream', async () => {
    mockGetIdvAwards.mockResolvedValueOnce({
      page_metadata: { page: 1, next: null, previous: null, hasNext: false, hasPrevious: false },
      results: [
        {
          // Only generated_unique_award_id present; everything else omitted
          generated_unique_award_id: 'CONT_AWD_SPARSE_001',
        },
      ],
    });

    const ctx = createMockContext({ errors: getIdvAwardsTool.errors });
    const input = getIdvAwardsTool.input.parse({ award_id: 'CONT_IDV_SPARSE_000' });
    const result = await getIdvAwardsTool.handler(input, ctx);

    expect(result.results).toHaveLength(1);
    expect(result.results[0]!.generated_unique_award_id).toBe('CONT_AWD_SPARSE_001');
    expect(result.results[0]!.piid).toBeUndefined();
    expect(result.results[0]!.award_type).toBeUndefined();
    expect(result.results[0]!.obligated_amount).toBeUndefined();
    expect(result.results[0]!.awarding_agency).toBeUndefined();
    expect(result.results[0]!.last_date_to_order).toBeUndefined();
  });

  it('throws when service call fails', async () => {
    mockGetIdvAwards.mockRejectedValueOnce(new Error('API error'));

    const ctx = createMockContext({ errors: getIdvAwardsTool.errors });
    const input = getIdvAwardsTool.input.parse({ award_id: 'INVALID' });
    await expect(getIdvAwardsTool.handler(input, ctx)).rejects.toThrow();
  });

  it('formats output with all child award fields', () => {
    const output = {
      award_id: 'CONT_IDV_NNK14MA74C_8000',
      results: [
        {
          generated_unique_award_id: 'CONT_AWD_80KSC024FA106_8000_NNK14MA74C_8000',
          piid: '80KSC024FA106',
          award_type: 'DELIVERY ORDER',
          description: 'SPECIAL STUDIES SERVICES',
          obligated_amount: 295048.0,
          period_of_performance_start_date: '2024-08-12',
          period_of_performance_current_end_date: '2024-09-12',
          last_date_to_order: '2025-01-01',
          awarding_agency: 'NASA',
          funding_agency: 'NASA',
        },
      ],
      page_metadata: { has_next: false, has_previous: false, page: 1, limit: 10 },
    };

    const blocks = getIdvAwardsTool.format!(output);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('CONT_IDV_NNK14MA74C_8000');
    expect(text).toContain('**Has previous:** No');
    expect(text).toContain('CONT_AWD_80KSC024FA106_8000_NNK14MA74C_8000');
    expect(text).toContain('80KSC024FA106');
    expect(text).toContain('DELIVERY ORDER');
    expect(text).toContain('295,048');
    expect(text).toContain('NASA');
    expect(text).toContain('2025-01-01');
  });

  it('renders has_previous for content[]-only clients (#46)', () => {
    const output = {
      award_id: 'CONT_IDV_FA862115D6276_9700',
      results: [{ generated_unique_award_id: 'CONT_AWD_CHILD_P2_A' }],
      page_metadata: { has_next: true, has_previous: true, page: 2, limit: 2 },
    };

    const text = (getIdvAwardsTool.format!(output)[0] as { text: string }).text;
    expect(text).toContain('**Has previous:** Yes');
    expect(text).toContain('**Has next:** Yes');
  });

  describe('exhausted pages and type suggestions (#146)', () => {
    it.each([
      ['child_awards', ['child_idvs', 'grandchild_awards']],
      ['child_idvs', ['child_awards', 'grandchild_awards']],
      ['grandchild_awards', ['child_awards', 'child_idvs']],
    ] as const)(
      'suggests only the two other types on empty page 1 for type=%s on both surfaces',
      async (queriedType, [otherA, otherB]) => {
        mockGetIdvAwards.mockResolvedValueOnce({
          results: [],
          page_metadata: {
            page: 1,
            next: null,
            previous: null,
            hasNext: false,
            hasPrevious: false,
          },
        });

        const result = await runToolContract(getIdvAwardsTool, {
          award_id: 'CONT_IDV_NNK14MA74C_8000',
          type: queriedType,
          page: 1,
        });

        expect(result.isError).toBeFalsy();
        const notice = (result.structuredContent as { notice?: string }).notice;
        expect(notice).toContain(
          'Page 1 returned no results. The API did not supply a total match count.',
        );
        expect(notice).toContain(`type="${otherA}"`);
        expect(notice).toContain(`type="${otherB}"`);
        expect(notice).not.toContain(`type="${queriedType}"`);
        expect(notice).not.toContain('No child awards');
        const rendered = renderedContentText(result);
        expect(rendered).toContain(`type="${otherA}"`);
        expect(rendered).toContain(`type="${otherB}"`);
        expect(rendered).not.toContain(`type="${queriedType}"`);
      },
    );

    it('emits a page-only notice on empty page 2+ without type suggestions or zero-match wording', async () => {
      // Live capture: CONT_IDV_NNK14MA74C_8000, type="child_awards", page=99.
      mockGetIdvAwards.mockResolvedValueOnce({
        results: [],
        page_metadata: { page: 99, next: null, previous: 98, hasNext: false, hasPrevious: true },
      });

      const result = await runToolContract(getIdvAwardsTool, {
        award_id: 'CONT_IDV_NNK14MA74C_8000',
        type: 'child_awards',
        page: 99,
      });

      expect(result.isError).toBeFalsy();
      const expectedNotice =
        'Page 99 returned no results. The API did not supply a total match count.';
      const notice = (result.structuredContent as { notice?: string }).notice;
      expect(notice).toBe(expectedNotice);
      expect(notice).not.toContain('No child awards');
      expect(notice).not.toContain('type=');
      expect(renderedContentText(result)).toContain(expectedNotice);
    });
  });
});
