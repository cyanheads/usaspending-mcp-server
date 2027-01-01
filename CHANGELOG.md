# Changelog

All notable changes to this project. Each entry links to its full per-version file in [changelog/](changelog/).

## [0.8.0](changelog/0.8.x/0.8.0.md) — 2026-12-31

Trace federal obligations from budget categories to individual award actions with two new tools.

## [0.7.7](changelog/0.7.x/0.7.7.md) — 2026-12-30

Add tool input aliases, award-type group and comma-list expansion with disaster spending echo, a pre-I/O prime mixed-group guard, and mcp-ts-core 0.13.29 on Bun 1.5.0.

## [0.7.6](changelog/0.7.x/0.7.6.md) — 2026-12-20

Add exact award ID lookup and spending-analytics contract filters, tighten subaward and blank-input handling, and fix exhausted-page notices.

## [0.7.5](changelog/0.7.x/0.7.5.md) — 2026-12-10

Search subawards across prime awards, filter spending by district, account, or recipient, and see order totals on IDVs.

## [0.7.4](changelog/0.7.x/0.7.4.md) — 2026-11-25

Award search filters by extent competed, set-aside, and contract pricing codes and reports matches in every award-type group. Award detail adds executive compensation, offices, and assistance cost share. Funding agency names resolve against the funding directory.

## [0.7.3](changelog/0.7.x/0.7.3.md) — 2026-11-13

Filter awards and spending by funding agency, look up DEF codes by title or public law, and get all-year recipient totals. Agency detail aligns DEF codes with the budget year, and spending results explain their applied scope.

## [0.7.2](changelog/0.7.x/0.7.2.md) — 2026-11-12

Resolve place names to location codes and filter category, geography, and time-series results by place; clamp oversized limits; open recipient parents and children; add multi-year agency budgets, award competition detail, and award search totals.

## [0.7.1](changelog/0.7.x/0.7.1.md) — 2026-11-03

Disclose federal spending scope and correct disaster ranking and effective input validation.

## [0.7.0](changelog/0.7.x/0.7.0.md) — 2026-10-25

Publish a federal spending research guide over MCP and adopt mcp-ts-core 0.13.18 with HTTP request cleanup and literal enrichment rendering.

## [0.6.0](changelog/0.6.x/0.6.0.md) — 2026-10-24 · ⚠️ Breaking

Federal spending drilldowns preserve provider identities and reporting periods.

## [0.5.1](changelog/0.5.x/0.5.1.md) — 2026-10-24

Correct search results and disaster spending recovery

## [0.5.0](changelog/0.5.x/0.5.0.md) — 2026-10-12 · ⚠️ Breaking

Autocomplete agency rows drop id and name the matched agency; get_agency rejects both identifiers; nested filter keys are strict. Fixes location_filter normalization, analytics code filters, geography shape_codes, award-detail fields, recipient fiscal-year totals, agency budget years, truncation labels, and request timeouts.

## [0.4.5](changelog/0.4.x/0.4.5.md) — 2026-10-07

Built on mcp-ts-core 0.13.13: tool errors carry a request ID, each tool's declared recovery hint is filled in by the framework, and the MCP Registry entry now starts the HTTP transport when HTTP is chosen.

## [0.4.4](changelog/0.4.x/0.4.4.md) — 2026-09-25

Upstream timeouts and outages reach the caller as api_timeout / api_unavailable with each tool's recovery hint, 4xx errors quote upstream's detail, date inputs are validated and half ranges filled, award search sorts by award type group and filters by assistance listing, and disaster breakdowns carry upstream totals.

## [0.4.3](changelog/0.4.x/0.4.3.md) — 2026-09-20

Adopts mcp-ts-core ^0.13.6: the framework skill tree moves to framework-skills/, the stateless session posture is declared in src/, and every error-contract entry the service layer throws is marked thrownBy: 'service' while handler-local throws forward their declared recovery hint.

## [0.4.2](changelog/0.4.x/0.4.2.md) — 2026-08-24 · ⚠️ Breaking

Adopts mcp-ts-core ^0.12.3 (SDK v2): tool inputs are now strict, the advertised outputSchema declares the error envelope, protocol revision 2026-07-28 is served everywhere, and session mode is pinned to stateless on every surface.

## [0.4.1](changelog/0.4.x/0.4.1.md) — 2026-07-27

Bounds the service's retry loop under one wall-clock deadline, audits nine paginated tools' hasNext reads against the live API, fixes a currency sign-placement bug and an enrichment-trailer spacing bug, and corrects a misdocumented NAICS autocomplete example.

## [0.4.0](changelog/0.4.x/0.4.0.md) — 2026-07-27 · ⚠️ Breaking

Renames usaspending_autocomplete to usaspending_autocomplete_filters (breaking), bounds and ranks usaspending_spending_by_geography results, fixes its empty-filters 500, and drops the time component from usaspending_get_award's potential_end_date.

## [0.3.2](changelog/0.3.x/0.3.2.md) — 2026-07-27

Fixes usaspending_search_awards's has_next going false at a 10,000-result offset, usaspending_spending_over_time's dropped direct-payment/IDV obligations, usaspending_get_idv_awards's pagination read from the wrong response path, and a dead enrichment-trailer label.

## [0.3.1](changelog/0.3.x/0.3.1.md) — 2026-07-27

@cyanheads/mcp-ts-core ^0.10.14 → ^0.11.0 (TypeScript 7, fetch-timeout Timeout reclassification, canonical error-data fields); every tool gains an api_timeout error contract entry; the two unreachable award_not_found contracts are removed; the changelog build now rejects leaked control markup in an entry body.

## [0.3.0](changelog/0.3.x/0.3.0.md) — 2026-07-17

Federal account drill-down: usaspending_get_award_federal_accounts links an award to the accounts that funded it, usaspending_get_federal_account_breakdown adds the program-activity and object-class axes, and usaspending_get_federal_account now maps its per-Treasury-Account-Symbol children.

## [0.2.9](changelog/0.2.x/0.2.9.md) — 2026-07-17

Declared not-found contracts now fire on upstream misses for usaspending_get_award, usaspending_get_recipient, usaspending_get_agency, and usaspending_get_federal_account; usaspending_search_awards guards the 2007-10-01 date floor client-side; usaspending_spending_over_time relabels month as a fiscal-year ordinal.

## [0.2.8](changelog/0.2.x/0.2.8.md) — 2026-07-17

Corrects raw-response drift against the live USAspending.gov API across four tools: usaspending_get_award and usaspending_get_agency drop a dead transactions_count field, usaspending_get_recipient's totals/ZIP mapping is fixed, and usaspending_get_agency now sources real budget data and paginates sub-agencies.

## [0.2.7](changelog/0.2.x/0.2.7.md) — 2026-07-16

Fixes six tools' content[] rendering an upstream item total as though it were a page count, via a new shared pagination-line helper.

## [0.2.6](changelog/0.2.x/0.2.6.md) — 2026-07-16

Fixes usaspending_get_idv_awards's false has_next hiding later pages, adds real pagination to usaspending_search_recipients, corrects usaspending_autocomplete's recipient field mapping, and raises its limit ceiling to 500.

## [0.2.5](changelog/0.2.x/0.2.5.md) — 2026-07-16

usaspending_search_awards gains a nested filters object mirroring the analytics tools, an agency_slug chaining field, and keyset-cursor pagination past the endpoint's 50,000-result window, plus a fix for a crash on any search's terminal page.

## [0.2.4](changelog/0.2.x/0.2.4.md) — 2026-07-16

Three usaspending_disaster_spending fixes — geography returns real obligation amounts plus population/per-capita (#18), breakdown pagination advances pages (#19), and the unreachable no_data contract is removed (#35) — atop @cyanheads/mcp-ts-core ^0.10.14 adoption with Socket install-time scanning.

## [0.2.3](changelog/0.2.x/0.2.3.md) — 2026-06-20

@cyanheads/mcp-ts-core ^0.10.9 maintenance: new check-dependency-specifiers devcheck step (floating latest/* specifier guard), plugin-manifest packaging checks gated by packaging.pluginManifests, fresh-scaffold + worktree-deletion devcheck guards, re-synced skills

## [0.2.2](changelog/0.2.x/0.2.2.md) — 2026-06-15

release:github npm script runs under bun run instead of tsx (an undeclared dependency), fixing the broken GitHub Release step

## [0.2.1](changelog/0.2.x/0.2.1.md) — 2026-06-12

@cyanheads/mcp-ts-core ^0.10.6 adoption: enrichment totals emit via ctx.enrich.total() under the canonical totalCount field, truncation disclosed on no-total endpoints via ctx.enrich.truncated(); Dockerfile HEALTHCHECK + version label; synced skills

## [0.2.0](changelog/0.2.x/0.2.0.md) — 2026-06-08 · ⚠️ Breaking

Two new tools (usaspending_search_federal_accounts, usaspending_get_idv_awards), applied-filter enrichment echoes on search and analytics tools, empty-result notices on subawards/transactions, naics_codes array input (breaking rename from naics_code)

## [0.1.7](changelog/0.1.x/0.1.7.md) — 2026-06-04

Fix POST timeout (fetchWithTimeout for all POST calls), fix def_codes validation for disaster_spending non-overview dimensions, convert empty-result throws to structured responses with ctx.enrich.notice()

## [0.1.6](changelog/0.1.x/0.1.6.md) — 2026-06-02

@cyanheads/mcp-ts-core ^0.9.21: per-request log context fix, secret-stripping in error messages, withRetry fail-fast; re-synced skills (8 updated + api-mirror + orchestrations); new devcheck/release/skill-version scripts

## [0.1.5](changelog/0.1.x/0.1.5.md) — 2026-05-30

Enrichment on search/analytics tools — query context, result totals, and empty-result guidance surface in a typed enrichment block on both channels; dead error contracts removed

## [0.1.4](changelog/0.1.x/0.1.4.md) — 2026-05-28

mcp-ts-core ^0.9.13: body cap (413), session-init gate, quieter 4xx logging, keywords on GET /mcp; ValidationError for missing agency input

## [0.1.3](changelog/0.1.x/0.1.3.md) — 2026-05-26

Package metadata, scripts, badges, and Docker alignment with ecosystem gold standard

## [0.1.2](changelog/0.1.x/0.1.2.md) — 2026-05-25

Add mcpName field and publish-mcp script for MCP Registry registration

## [0.1.1](changelog/0.1.x/0.1.1.md) — 2026-05-25

Patch: autocomplete schema, federal account output, disaster spending flexibility, spending-over-time month normalization

## [0.1.0](changelog/0.1.x/0.1.0.md) — 2026-05-25

Initial release — 14 tools covering USAspending.gov award search, analytics, and federal account data
