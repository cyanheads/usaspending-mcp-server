/**
 * @fileoverview Read an action page with an independent bounded count.
 * @module mcp-server/tools/definitions/transaction-page
 */
import type { Context } from '@cyanheads/mcp-ts-core';
import type { USASpendingService } from '@/services/usaspending/usaspending-service.js';
import { AWARD_TYPE_CODES } from './filters.js';
import {
  settleSection,
  settleWithinGrace,
  type UnavailableSection,
} from './unavailable-sections.js';

type Transaction = Awaited<ReturnType<USASpendingService['searchTransactions']>>['results'][number];

/**
 * Non-loan actions can carry two placeholder zeros. The provider sometimes omits the
 * type on loan actions, so a loan-only filter or a nonzero loan value also identifies one.
 */
function action(row: Transaction, loanOnly: boolean) {
  const value = row['Loan Value'];
  const subsidy = row['Subsidy Cost'];
  const loan =
    loanOnly ||
    row['Award Type']?.toUpperCase().includes('LOAN') ||
    (value != null && value !== 0) ||
    (subsidy != null && subsidy !== 0);
  return {
    award_id: row['Award ID'] ?? undefined,
    generated_internal_id: row.generated_internal_id ?? undefined,
    award_type: row['Award Type'] ?? undefined,
    modification_number: row.Mod ?? undefined,
    action_date: row['Action Date'] ?? undefined,
    action_type: row['Action Type'] ?? undefined,
    transaction_amount: row['Transaction Amount'] ?? undefined,
    description: row['Transaction Description'] ?? undefined,
    recipient_name: row['Recipient Name'] ?? undefined,
    uei: row['Recipient UEI'] ?? undefined,
    recipient_id: row.recipient_id ?? undefined,
    awarding_agency: row['Awarding Agency'] ?? undefined,
    awarding_sub_agency: row['Awarding Sub Agency'] ?? undefined,
    ...(loan && value != null ? { loan_value: value } : {}),
    ...(loan && subsidy != null ? { subsidy_cost: subsidy } : {}),
  };
}

/** Count failures must neither hide a page nor silently imply the end of the list. */
export async function readTransactionPage(
  svc: USASpendingService,
  ctx: Context,
  params: Parameters<USASpendingService['searchTransactions']>[0],
  deadline: number,
) {
  const cut = new AbortController();
  const search = svc.searchTransactions(params, ctx, deadline);
  const count = Promise.allSettled([
    svc.countTransactions(params.filters, ctx, Math.min(deadline, Date.now() + 10_000), cut.signal),
  ]);
  try {
    const data = await search;
    const result = await settleWithinGrace(
      count.then(([item]) => item),
      2000,
      'The transaction count did not finish within two seconds of the page.',
    );
    ctx.signal.throwIfAborted();
    const unavailable: UnavailableSection<'total'>[] = [];
    let total = settleSection(ctx, 'total', result, unavailable);
    const { page, hasNext } = data.page_metadata;
    const seen = (page - 1) * params.limit + data.results.length;
    if (
      total !== undefined &&
      ((data.results.length > 0 && total < seen) ||
        (hasNext && total <= seen) ||
        (!hasNext && total > seen))
    ) {
      unavailable.push({
        section: 'total',
        reason: 'api_unavailable',
        retryable: true,
        message: 'The reported transaction count conflicts with the page.',
      });
      total = undefined;
    }
    const codes = params.filters.award_type_codes;
    const loanOnly =
      Array.isArray(codes) &&
      codes.length > 0 &&
      codes.every((code) => AWARD_TYPE_CODES.loans.includes(code));
    return {
      page,
      hasNext,
      total,
      unavailable,
      messages: data.messages,
      results: data.results.map((row) => action(row, loanOnly)),
    };
  } finally {
    cut.abort();
  }
}
