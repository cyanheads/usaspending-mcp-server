---
name: usaspending-guide
description: Use with usaspending_* tools to trace federal awards through recipients and funding accounts, compare spending across reporting periods, or investigate emergency funding without mixing award totals, transaction obligations, and budget data.
license: Apache-2.0
metadata:
  author: "cyanheads"
  version: "1.6"
---

## Scope

Use USAspending for federal award investigations and spending comparisons. Award search cannot establish coverage before 2007-10-01; use bulk downloads for earlier award searches. This restriction does not describe the federal-account tools' reporting-year coverage.

## Identifiers

Preserve identifiers returned at each hop rather than constructing them from display names:

- Award search's `generated_internal_id` opens the award detail and award drill-down tools. The displayed award number is not the chain ID. An IDV child's `generated_unique_award_id` opens that child's detail.
- When you already have a contract PIID, grant FAIN, or assistance URI, pass it in `award_ids` (flat or `filters.award_ids`) on usaspending_search_awards rather than `keyword`. `award_ids` matches whole identifiers exactly and case-sensitively (award-search-only; filters by prime award in subaward mode) and returns `generated_internal_id` for detail and drill-down tools, while `matches_by_group` flags IDs in other award-type groups under the contracts default.
- Recipient search's `id`, award search rows' and award detail's `recipient_id`, and recipient-category rows' `recipient_id` identify recipient profiles. Preserve the hierarchy suffix; UEI and DUNS are separate identifiers.
- Award funding rows' `federal_account` and account search's `account_number` open the federal-account tools. A detail's Treasury Account Symbol child code is not a federal-account code.

## Gates

Before comparing amounts across tools, fix the award types, period, recipient hierarchy, geographic scope, and measure being compared. Search and time series default to contracts; an unfiltered geography query covers every award type. Do not compare their defaults as if they describe the same population. A contracts search says nothing about grants or loans: use the `matches_by_group` counts and the notice naming the other groups with matches and their `award_type_codes` as the cross-group check. A filter only some groups carry (NAICS, PSC, the contract filters, assistance listings) zeroes the others, and a partial `award_type_codes` selection can leave `page_metadata.total` below its group's `matches_by_group` entry.

Before treating an empty ID-keyed listing as evidence of no activity, confirm the award or account with its detail tool. A nonexistent ID can also return an empty listing. Check pagination and response notices before describing any result as exhaustive.

Before interpreting an agency-filtered zero, check whether the response verified the agency name. An unresolved-name notice means zero spending does not establish that the agency had no activity; use the agency lookup to confirm the intended name. The awarding and funding roles resolve in separate directories: confirm `agency_name` with usaspending_autocomplete_filters `type=awarding_agency` and `funding_agency_name` with `type=funding_agency`, never one role's match in the other.

Before reading a contract-filter zero (`extent_competed_type_codes`, `set_aside_type_codes`, `contract_pricing_type_codes` on usaspending_search_awards and in `filters` on usaspending_spending_by_category, usaspending_spending_by_geography, and usaspending_spending_over_time), remember the codes are free FPDS strings and an unknown or misspelled one matches nothing without an error. Take them from the `competition` and `contract_pricing` codes of usaspending_get_award, and check the echoed `applied_*` codes. Contracts and IDVs only (assistance-only `award_type_codes` fails `contract_filters_type_mismatch` on the analytics tools; any assistance code fails on award search), and they narrow subawards too when `subawards: true`; most recent contracts carry no set-aside code at all.

Before attributing a matching award's amount to an Assistance Listing or DEF code, inspect the award's listing obligations or DEF funding breakdown. These filters select matching awards; the returned whole-award amount is not the requested listing's or code's share.

## Workflows

### Investigate a recipient

Resolve the organization with usaspending_search_recipients and inspect its profile before choosing a parent, child, or standalone entity. For the entity's own awards, carry the returned child (`-C`) or standalone (`-R`) ID into usaspending_spending_over_time and explicitly select award types. These roles depend on the parent recorded with each award; check both when search returns both, and never construct one ID by changing another's suffix. A parent (`-P`) ID covers awards attributed to that parent, whose historical attribution can change.

Recipient search amounts are precomputed trailing-12-month obligations and can differ from the profile's live totals. The profile covers every award type and defaults to the trailing 12 months; select a fiscal year for annual comparisons or all fiscal years for USAspending's available recipient history.

Use usaspending_search_awards to discover prime awards by recipient name. Check the identity using a row's `recipient_id`. The analytics tools also accept `filters.recipient_name`. A partial name can include several entities. For exact prime-award totals, use the returned recipient hash and select the relevant award types. If the profile times out, carry the hash directly into usaspending_spending_over_time with `group: "fiscal_year"`.

For subcontracts or subgrants the organization received, use award search with `subawards: true` and its recipient name (on usaspending_spending_over_time and usaspending_spending_by_geography, `filters.recipient_id` is rejected as `subaward_recipient_id_unsupported` in subaward mode — use `filters.recipient_name`). The subawardee and prime recipient can differ, and in subaward mode on all three tools `recipient_types` filters the prime recipient's business categories rather than the sub-awardee's (USAspending offers no sub-awardee business-category filter; the response discloses this in `notice` beside `applied_recipient_types`). Follow `prime_award_generated_internal_id` to inspect the prime, and keep the subaward number as text, including leading zeros. Page by number. A prime ID can repeat across subawards with the same sort value, making the provider's cursor unreliable.

A recipient can have several parents; the profile's `parents` lists each. A `-P` parent lists its child recipients, but that list is a best-effort second request: when `unavailable_sections` names `children`, the profile stands and the child list is unknown, not empty.

### Trace an award's funding

Open the award, then use usaspending_get_award_federal_accounts and carry each returned account code into usaspending_get_federal_account. Use usaspending_get_federal_account_breakdown to inspect program activity or object class for the same fiscal year. Account search defaults to the latest submission year, detail to the current fiscal year, and breakdown to all available periods: select one year across the chain. Even within one year, account search and detail budget totals use different upstream calculations and need not match.

For the reverse lookup, pass a returned account code in `federal_accounts` on award search or in analytics filters. One award can draw from several accounts. Use its funding breakdown to attribute dollars to a particular account.

For an IDV, read `idv_amounts` on the award detail to distinguish the IDV record's own obligation from the amounts obligated on orders placed under it. Direct and grandchild orders are reported separately. When `unavailable_sections` names the rollup, its amount is unknown.

### Compare places and periods

Choose recipient location or place of performance according to the question, and retain that distinction in the conclusion. Reuse the same award types and date range across geography, category, and time-series calls. Fiscal month 1 is October.

For a district-level comparison, carry the four-digit district code from the location lookup into the chosen location filter's `district` field. This selects records using current district boundaries. Geography's `shape_codes` selects which rows to show in a geographic breakdown.

For a named area absent from a ranked geography result, resolve its code and select it with usaspending_spending_by_geography rather than inferring zero spending. Returned county `shape_code` values can also be carried directly into award search's county location filter; award search normalizes the five-digit FIPS code and infers its state. Scope any of these tools to a place with `filters.place_of_performance_location` (award search also takes the flat `location_filter`) or to where the recipient is based with `filters.recipient_location`; they answer different questions. Resolve a state, county, or congressional district name to its code with usaspending_autocomplete_filters `type: "location"`. Cities, ZIP codes, and countries are not covered there, so resolve those outside this server.

### Reconcile emergency funding

Resolve the appropriation's title or public law to DEF codes with usaspending_autocomplete_filters, then keep those codes fixed across breakdowns. The reference lookup is independent of whether one agency reports spending under a code in a particular year. Use the agency breakdown's total-spending view when the question includes direct non-award spending. Recipient and program breakdowns do not gain that coverage by requesting total spending, and geography reports obligations; their sums cannot stand in for the agency total-spending view.

Check amount_coverage before interpreting any monetary value. Award breakdowns and geography aggregate only the provider's COVID DEF grouping; other codes can still add matching rows and award counts. Partial coverage means the amounts exclude unsupported codes; unavailable coverage means retained zeros cannot establish zero spending. Unknown coverage means the reference could not be verified. Overview and agency total cover all requested codes. General category/geography DEF filters offer whole matching award amounts, not the DEF-funded share.

Use the returned overall totals when present instead of summing one page. Breakdowns rank obligations descending before pagination; geography ranks its reported obligation amounts. Agency award breakdowns without award-type filters collect all provider pages before ranking, so reducing the page size does not reduce that upstream work. If the recipient response discloses a reachable ceiling, narrow the recipient query before treating its count as exact. Keep obligations, outlays, and budgetary resources separate in the answer.
