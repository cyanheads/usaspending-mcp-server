#!/usr/bin/env node
/**
 * @fileoverview usaspending-mcp-server MCP server entry point.
 * Provides access to USAspending.gov federal award, recipient, agency, and spending data.
 * @module index
 */

import { createApp } from '@cyanheads/mcp-ts-core';
import { getServerConfig } from './config/server-config.js';
import { allToolDefinitions } from './mcp-server/tools/definitions/index.js';
import { initUSASpendingService } from './services/usaspending/usaspending-service.js';

await createApp({
  name: 'usaspending-mcp-server',
  title: 'usaspending-mcp-server',
  tools: [...allToolDefinitions],
  resources: [],
  prompts: [],
  skills: 'skills',
  landing: { requireAuth: false },
  usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' },
  /**
   * The tool surface is compiled in — static definitions, no dynamic
   * registration, no auth scopes filtering the list per caller — so it changes
   * only on a redeploy and is byte-identical for every client. An hour of
   * client-side caching on `tools/list` is well inside the release cadence.
   * Only 2026-07-28 clients read this; 2025-era responses are unaffected.
   */
  cacheHints: {
    'tools/list': { ttlMs: 3_600_000, cacheScope: 'public' },
  },
  /**
   * Every tool answers from the USAspending.gov response alone — no handler
   * calls `ctx.requestInput`, so none needs a session to be resumed into.
   * Declaring the posture here keeps it with the code rather than only in
   * `.env.example` and the Dockerfile; `MCP_SESSION_MODE` still wins when it
   * carries a meaningful value.
   */
  sessionMode: 'stateless',
  instructions:
    'USAspending.gov MCP server — federal award, recipient, agency, and spending data from the US Treasury DATA Act platform.\n- Start with usaspending_list_agencies or usaspending_autocomplete_filters to discover agency codes, NAICS/PSC/DEF codes, Assistance Listing numbers, and country, state, county, and district codes\n- Use usaspending_search_awards to find awards, then usaspending_get_award for full details. Use usaspending_search_transactions to rank individual actions across awards\n- Use usaspending_budget_breakdown for cumulative obligations through a published fiscal period, including spending outside awards\n- Reuse NAICS, PSC, Assistance Listing, and DEF codes as filters on usaspending_search_awards and the usaspending_spending_* tools to see where and when that money went\n- Chain recipient_id from usaspending_search_awards rows or usaspending_get_award into usaspending_get_recipient for entity profiles\n- Explicit award, transaction and analytics date ranges start no earlier than 2007-10-01. Check response notices for the applied scope. DoD contracts have a 90-day publication lag.',
  setup(core) {
    const serverConfig = getServerConfig();
    initUSASpendingService(core.config, core.storage, serverConfig);
  },
});
