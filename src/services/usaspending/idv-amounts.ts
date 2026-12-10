/**
 * @fileoverview The IDV order-level financial indicators exposed to callers.
 * @module services/usaspending/idv-amounts
 */

import { z } from '@cyanheads/mcp-ts-core';

/** Selects and validates the financial rollups from the upstream IDV amounts record. */
export const IdvAmountsSchema = z.object({
  child_award_count: z
    .number()
    .int()
    .nonnegative()
    .describe('Awards issued directly under this IDV'),
  child_award_total_obligation: z
    .number()
    .describe('Total obligations on direct child awards in USD'),
  child_award_base_and_all_options_value: z
    .number()
    .describe('Base and all options value of direct child awards in USD'),
  child_idv_count: z.number().int().nonnegative().describe('IDVs issued directly under this IDV'),
  grandchild_award_count: z
    .number()
    .int()
    .nonnegative()
    .describe('Awards issued under the child IDVs'),
  grandchild_award_total_obligation: z
    .number()
    .describe('Total obligations on grandchild awards in USD'),
});
