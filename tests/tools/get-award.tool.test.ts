/**
 * @fileoverview Tests for get-award tool.
 * @module tests/tools/get-award.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';
import { getAwardTool } from '@/mcp-server/tools/definitions/get-award.tool.js';

const mockGetAward = vi.fn();
const mockGetIdvAmounts = vi.fn();

vi.mock('@/services/usaspending/usaspending-service.js', () => ({
  getUSASpendingService: () => ({ getAward: mockGetAward, getIdvAmounts: mockGetIdvAmounts }),
}));

const fullAwardFixture = {
  generated_unique_award_id: 'CONT_AWD_FA862118F6251_9700',
  piid: 'FA862118F6251',
  type: 'D',
  type_description: 'Definitive Contract',
  category: 'contract',
  description: 'IT services contract for cloud infrastructure',
  total_obligation: 5_000_000,
  total_outlay: 4_200_000,
  base_and_all_options: 6_000_000,
  subaward_count: 3,
  date_signed: '2018-06-01',
  period_of_performance: {
    start_date: '2018-07-01',
    end_date: '2023-06-30',
    // Upstream ships this field with a midnight time component; its siblings are plain dates.
    potential_end_date: '2025-06-30 00:00:00',
  },
  place_of_performance: {
    city_name: 'Seattle',
    state_code: 'WA',
    location_country_code: 'USA',
    zip5: '98101',
  },
  recipient: {
    recipient_name: 'Acme Corp',
    recipient_uei: 'AAAAAAAAAAAA',
    recipient_hash: 'abc123',
    parent_recipient_name: 'Acme Holdings',
    business_categories: ['Category Business'],
    location: { city_name: 'Seattle', state_code: 'WA', location_country_code: 'USA' },
  },
  awarding_agency: {
    toptier_agency: { name: 'Department of Defense', code: '097', slug: 'department-of-defense' },
    subtier_agency: { name: 'Air Force' },
  },
  funding_agency: {
    toptier_agency: { name: 'Department of Defense', code: '097' },
    subtier_agency: { name: 'Air Force' },
  },
  account_obligations_by_defc: [{ code: 'M', amount: 500_000 }],
  latest_transaction_contract_data: {
    naics: '541512',
    naics_description: 'Computer Systems Design',
    product_or_service_code: 'D306',
    product_or_service_description: 'IT Services',
  },
};

describe('getAwardTool', () => {
  it('returns full award details for a valid award ID', async () => {
    mockGetAward.mockResolvedValueOnce(fullAwardFixture);

    const ctx = createMockContext({ errors: getAwardTool.errors });
    const input = getAwardTool.input.parse({ award_id: 'CONT_AWD_FA862118F6251_9700' });
    const result = await getAwardTool.handler(input, ctx);

    expect(result.generated_unique_award_id).toBe('CONT_AWD_FA862118F6251_9700');
    expect(result.piid).toBe('FA862118F6251');
    expect(result.category).toBe('contract');
    expect(result.total_obligation).toBe(5_000_000);
    // #36: renamed raw fields flow through to the unchanged public output names.
    expect(result.total_outlays).toBe(4_200_000);
    expect(result.base_and_all_options_value).toBe(6_000_000);
    expect(result.product_or_service_code?.description).toBe('IT Services');
    // #12: transactions_count is never returned by the live award endpoint — output field dropped.
    expect(result).not.toHaveProperty('transactions_count');
    expect(result.recipient?.recipient_name).toBe('Acme Corp');
    expect(result.recipient?.recipient_id).toBe('abc123');
    expect(result.awarding_agency?.toptier_name).toBe('Department of Defense');
    expect(result.naics?.code).toBe('541512');
    expect(result.account_obligations_by_defc).toHaveLength(1);
  });

  it('drops the time component from potential_end_date so period dates share one shape', async () => {
    mockGetAward.mockResolvedValueOnce(fullAwardFixture);

    const ctx = createMockContext({ errors: getAwardTool.errors });
    const input = getAwardTool.input.parse({ award_id: 'CONT_AWD_FA862118F6251_9700' });
    const result = await getAwardTool.handler(input, ctx);

    expect(result.period_of_performance).toEqual({
      start_date: '2018-07-01',
      end_date: '2023-06-30',
      potential_end_date: '2025-06-30',
    });

    const blocks = getAwardTool.format!(result);
    expect((blocks[0] as { text: string }).text).toContain('(potential: 2025-06-30)');
  });

  it('leaves an already-plain potential_end_date unchanged', async () => {
    mockGetAward.mockResolvedValueOnce({
      ...fullAwardFixture,
      period_of_performance: {
        start_date: '2022-02-01',
        end_date: '2024-01-31',
        potential_end_date: '2026-01-31',
      },
    });

    const ctx = createMockContext({ errors: getAwardTool.errors });
    const input = getAwardTool.input.parse({ award_id: 'CONT_AWD_FA862118F6251_9700' });
    const result = await getAwardTool.handler(input, ctx);

    expect(result.period_of_performance?.potential_end_date).toBe('2026-01-31');
  });

  it('throws award_not_found for an award with no identifier fields', async () => {
    mockGetAward.mockResolvedValueOnce({ type: 'D' });

    const ctx = createMockContext({ errors: getAwardTool.errors });
    const input = getAwardTool.input.parse({ award_id: 'NONEXISTENT' });
    await expect(getAwardTool.handler(input, ctx)).rejects.toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      data: { reason: 'award_not_found' },
    });
  });

  it('throws when service call fails', async () => {
    mockGetAward.mockRejectedValueOnce(new Error('Network error'));

    const ctx = createMockContext({ errors: getAwardTool.errors });
    const input = getAwardTool.input.parse({ award_id: 'CONT_AWD_TEST' });
    await expect(getAwardTool.handler(input, ctx)).rejects.toThrow();
  });

  it('handles sparse upstream payload — no contract data', async () => {
    mockGetAward.mockResolvedValueOnce({
      generated_unique_award_id: 'ASST_AWD_GRANT_001',
      fain: 'GRANT001',
      type: '02',
      type_description: 'Block Grant',
      category: 'grant',
      total_obligation: 100_000,
      cfda_info: [{ cfda_number: '10.001', cfda_title: 'Farm Income' }],
    });

    const ctx = createMockContext({ errors: getAwardTool.errors });
    const input = getAwardTool.input.parse({ award_id: 'ASST_AWD_GRANT_001' });
    const result = await getAwardTool.handler(input, ctx);

    expect(result.fain).toBe('GRANT001');
    expect(result.assistance_listings?.[0]?.number).toBe('10.001');
    expect(result.naics).toBeUndefined();
    expect(result.piid).toBeUndefined();
  });

  it('handles IDV award with parent_award data', async () => {
    const amounts = {
      child_award_count: 0,
      child_award_total_obligation: 0,
      child_award_base_and_all_options_value: 0,
      child_idv_count: 0,
      grandchild_award_count: 0,
      grandchild_award_total_obligation: 0,
    };
    mockGetIdvAmounts.mockResolvedValueOnce(amounts);
    mockGetAward.mockResolvedValueOnce({
      generated_unique_award_id: 'IDV_AWD_GWAC_001',
      piid: 'GS35F0001P',
      type: 'IDV_B',
      type_description: 'IDV - GWAC',
      category: 'idv',
      total_obligation: 500_000_000,
      parent_award: {
        piid: 'PARENT-GWAC',
        generated_unique_award_id: 'IDV_PARENT_001',
        agency_name: 'GSA',
        idv_type_description: 'GWAC',
      },
    });

    const ctx = createMockContext({ errors: getAwardTool.errors });
    const input = getAwardTool.input.parse({ award_id: 'IDV_AWD_GWAC_001' });
    const result = await getAwardTool.handler(input, ctx);

    expect(result.type).toBe('IDV_B');
    expect(result.category).toBe('idv');
    expect(result.idv_amounts).toEqual(amounts);
    expect(result.parent_award?.award_id).toBe('PARENT-GWAC');
    expect(result.parent_award?.generated_unique_award_id).toBe('IDV_PARENT_001');
    expect(result.parent_award?.agency_name).toBe('GSA');
    expect(result.parent_award?.type_description).toBe('GWAC');
  });

  it('handles loan award with loan value and assistance listing', async () => {
    mockGetAward.mockResolvedValueOnce({
      generated_unique_award_id: 'ASST_AWD_LOAN_001',
      fain: 'LOAN001',
      type: '07',
      type_description: 'Direct Loan',
      category: 'loans',
      total_obligation: 250_000,
      total_loan_value: 1_000_000,
      total_subsidy_cost: 12_000,
      cfda_info: [{ cfda_number: '59.012', cfda_title: 'Small Business Loans' }],
    });

    const ctx = createMockContext({ errors: getAwardTool.errors });
    const input = getAwardTool.input.parse({ award_id: 'ASST_AWD_LOAN_001' });
    const result = await getAwardTool.handler(input, ctx);

    expect(result.fain).toBe('LOAN001');
    expect(result.type).toBe('07');
    expect(result.assistance_listings?.[0]?.number).toBe('59.012');
    expect(result.assistance_listings?.[0]?.title).toBe('Small Business Loans');
    expect(result.total_loan_value).toBe(1_000_000);
    expect(result.total_subsidy_cost).toBe(12_000);
    expect(result.naics).toBeUndefined();
  });

  it('takes recipient_id from recipient_hash only, ignoring the retired recipient_id path', async () => {
    mockGetAward.mockResolvedValueOnce({
      generated_unique_award_id: 'CONT_AWD_REC_ID',
      piid: 'PIID-REC',
      type: 'D',
      recipient: {
        recipient_name: 'Test Corp',
        recipient_id: 'explicit-hash-P',
        // no recipient_hash
      },
    });

    const ctx = createMockContext({ errors: getAwardTool.errors });
    const input = getAwardTool.input.parse({ award_id: 'CONT_AWD_REC_ID' });
    const result = await getAwardTool.handler(input, ctx);

    expect(result.recipient).toEqual({ recipient_name: 'Test Corp' });
  });

  it('formats output with recipient, agency, and amount fields', () => {
    const output = {
      generated_unique_award_id: 'CONT_AWD_GEN',
      piid: 'PIID-001',
      type: 'D',
      type_description: 'Definitive Contract',
      category: 'contract',
      description: 'Test contract',
      total_obligation: 1_000_000,
      total_outlays: 900_000,
      base_and_all_options_value: 1_500_000,
      subaward_count: 2,
      date_signed: '2022-01-01',
      period_of_performance: {
        start_date: '2022-02-01',
        end_date: '2024-01-31',
        potential_end_date: '2026-01-31',
      },
      place_of_performance: {
        city_name: 'Seattle',
        state_code: 'WA',
        country_code: 'USA',
        zip5: '98101',
      },
      recipient: {
        recipient_name: 'Test Corp',
        uei: 'UUUUUUUUUUUU',
        recipient_id: 'hash-abc',
        parent_recipient_name: 'Parent Inc',
        business_categories: ['Category Business'],
        location: { city_name: 'Seattle', state_code: 'WA', country_code: 'USA' },
      },
      awarding_agency: {
        toptier_name: 'DoD',
        toptier_code: '097',
        toptier_slug: 'dod',
        subtier_name: 'Army',
      },
      funding_agency: { toptier_name: 'DoD', toptier_code: '097', subtier_name: 'Army' },
      naics: { code: '541512', description: 'Computer Systems Design' },
      product_or_service_code: { code: 'D306', description: 'IT Services' },
      account_obligations_by_defc: [{ code: 'M', amount: 500_000 }],
    };

    const blocks = getAwardTool.format!(output);
    expect(blocks.some((b) => b.type === 'text')).toBe(true);
    const text = (blocks[0] as { text: string }).text;
    expect(text).toContain('CONT_AWD_GEN');
    expect(text).toContain('PIID-001');
    expect(text).toContain('Test Corp');
    expect(text).toContain('1,000,000');
    expect(text).toContain('541512');
    expect(text).toContain('DEF Code');
  });
});
