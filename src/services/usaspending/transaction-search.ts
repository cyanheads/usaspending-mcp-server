/**
 * @fileoverview USAspending's cross-award action fields and page envelope.
 * @module services/usaspending/transaction-search
 */
import { z } from '@cyanheads/mcp-ts-core';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';

const money = z.union([z.number(), z.string().trim().min(1).pipe(z.coerce.number())]).nullish();
const text = z.string().nullish();
const fields = {
  'Award ID': text,
  Mod: text,
  'Action Date': text,
  'Action Type': text,
  'Transaction Amount': money,
  'Transaction Description': text,
  'Recipient Name': text,
  'Recipient UEI': text,
  recipient_id: text,
  'Awarding Agency': text,
  'Awarding Sub Agency': text,
  'Award Type': text,
  'Loan Value': money,
  'Subsidy Cost': money,
};

/** The provider returns generated_internal_id with every selectable field set. */
export const transactionFields = Object.keys(fields);
const Page = z.object({
  results: z.array(z.object({ ...fields, generated_internal_id: text })),
  page_metadata: z.object({ page: z.number().int().positive(), hasNext: z.boolean() }),
  messages: z.array(z.string()).optional(),
});

/** Retain sparse actions without turning a missing page into zero matches. */
export function transactionPage(raw: unknown) {
  const page = Page.safeParse(raw);
  if (!page.success)
    throw serviceUnavailable('USAspending returned an unreadable transaction page.', {
      reason: 'api_unavailable',
      retryable: false,
    });
  return page.data;
}
