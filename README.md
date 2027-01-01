<div align="center">
  <h1>@cyanheads/usaspending-mcp-server</h1>
  <p><b>Access US federal award, recipient, agency, and spending analytics data from USAspending.gov via MCP. STDIO or Streamable HTTP.</b>
  <div>20 Tools</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.7.7-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/usaspending-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.6.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/usaspending-mcp-server?style=flat-square)](https://www.npmjs.com/package/@cyanheads/usaspending-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.5.0-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/usaspending-mcp-server/releases/latest/download/usaspending-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22usaspending-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fusaspending-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://usaspending.caseyjhand.com/mcp](https://usaspending.caseyjhand.com/mcp)

</div>

---

## Overview

Explore where federal money goes with USAspending.gov. Compare budgets by function or agency, rank individual award actions, and trace awards through recipients, subawards and funding accounts. Break down obligations and outlays by place, program and emergency appropriation.

### Tools

| Tool | Description |
|:---|:---|
| `usaspending_list_agencies` | List top-tier federal agencies with codes, slugs, and budget totals labelled by reporting year and quarter |
| `usaspending_autocomplete_filters` | Look up NAICS, PSC, CFDA, DEF, agency, recipient, country, state, county and district codes |
| `usaspending_budget_breakdown` | Rank cumulative federal obligations by budget function, subfunction, agency, account or object class |
| `usaspending_search_awards` | Search awards by keyword, award ID, recipient, agency, award type, NAICS code, assistance listing, PSC, DEF code, extent competed, set-aside, contract pricing, location, dates or amount |
| `usaspending_search_transactions` | Rank individual award actions across awards by amount or date |
| `usaspending_get_award` | Fetch one award's full record: amounts, recipient, agencies, codes, competition, parent IDV, DEF-code funding |
| `usaspending_get_award_transactions` | List the transactions (modifications, amendments) on an award |
| `usaspending_get_award_subawards` | List the subcontracts or subgrants under a prime award |
| `usaspending_get_award_federal_accounts` | List the Treasury federal accounts that funded an award, with the amount from each |
| `usaspending_get_idv_awards` | List the child orders and sub-IDVs placed under an IDV |
| `usaspending_search_recipients` | Search recipients by name, UEI, or DUNS |
| `usaspending_get_recipient` | Fetch a recipient's profile: address, business types, parents, child recipients, and award totals |
| `usaspending_get_agency` | Fetch an agency's mission, latest-year budget totals, budget history by fiscal year, sub-agencies, and DEF codes |
| `usaspending_spending_by_geography` | Aggregate spending by country, state, county or congressional district |
| `usaspending_spending_by_category` | Aggregate spending by NAICS, PSC, agency, CFDA program, recipient, federal account, or DEF code |
| `usaspending_spending_over_time` | Aggregate spending by fiscal year, quarter, or month |
| `usaspending_disaster_spending` | Break down disaster and emergency supplemental spending by agency, program, recipient, or geography |
| `usaspending_search_federal_accounts` | Search federal accounts by title keyword or agency identifier |
| `usaspending_get_federal_account` | Fetch a federal account's budget totals and its Treasury Account Symbol components |
| `usaspending_get_federal_account_breakdown` | Break a federal account's obligations down by program activity or object class |

### Research guide

The [usaspending-guide](./skills/usaspending-guide/SKILL.md) covers recipient research, award-to-account funding traces, and spending comparisons across periods and emergency appropriations. Plugin installs discover it in `skills/`; MCP clients can read `skill://usaspending-guide/SKILL.md` through the Skills extension. There are no domain-data resources.

## Capability reference

### `usaspending_list_agencies` <sub>tool</sub>

- Takes `sort` (`agency_name`, `budget_authority_amount`, `obligated_amount`, `outlay_amount`) and `order`; returns every agency unless an optional positive `limit` is supplied. With `limit`, `page` defaults to 1; without it, `page` is ignored. `total` always counts the full directory, `has_next` appears only when paginating, and an empty page with `limit` emits empty-page guidance in `notice` on both response surfaces
- Rows carry `toptier_code` and `agency_slug`, both accepted by `usaspending_get_agency`, plus `budget_authority_amount`, `obligated_amount`, and `outlay_amount` for the latest reported period. `fiscal_year` and `fiscal_quarter` preserve the provider's reporting labels when present

---

### `usaspending_autocomplete_filters` <sub>tool</sub>

- `type` (`naics`, `psc`, `cfda`, `def_code`, `awarding_agency`, `funding_agency`, `recipient`, `location`) plus `search_text` (blank or whitespace-only fails locally as `invalid_search_text` across all eight types); `limit` default 10, at most 500 per call
- `def_code` matches an exact code or text in the appropriation title or public law, case-insensitively. Rows carry `code`, `name`, and `public_law` / `disaster_group` when supplied; exact code matches come first. Use the returned code in spending and disaster filters
- Rows carry `code` and `name`, and `uei` / `duns` for recipients; no match fails as `no_match`. A `cfda` code goes in `assistance_listings` and a `psc` code in `psc_codes` on `usaspending_search_awards`, `usaspending_search_transactions` and the three spending analytics tools
- `awarding_agency` and `funding_agency` rows carry the matched agency's own `name`, `abbreviation`, and `tier` (`toptier` or `subtier`), its parent's `toptier_name` and `toptier_code`, and `subtier_code` when supplied. Each type searches its own role's directory, and neither directory contains the other: pass an `awarding_agency` row's `name` to `agency_name` and a `funding_agency` row's `name` to `funding_agency_name` on award search or spending analytics to match that agency; pass `toptier_name` for the whole department. Agency results combine top-tier then sub-tier matches under one `limit`; office matches are excluded
- `naics` matches official industry titles. Try “software” for cybersecurity work. A row with `year_retired` can still match awards. Include relevant current and retired codes together in `naics_codes` when comparing years.
- `location` searches US states, counties, congressional districts and countries, in that order. Use the returned `kind` and `code` together. States have postal codes, counties have five-digit FIPS codes, districts have four digits including the state FIPS (e.g. `5307`), and countries have codes such as `UKR`. County and district rows also give the postal `state`. Plain spellings such as `Dona Ana` can find accented county names. A search for Georgia can return both the US state and the country.
- The provider returns at most 100 rows per location kind per lookup. Check notices for a saturated bucket. Cities and ZIP codes are excluded. The freely associated states (`FM`, `MH`, `PW`) and the Minor Outlying Islands (`UM`) have no upstream state row. Use codes in location filters or as geography `shape_codes`.

---

### `usaspending_budget_breakdown` <sub>tool</sub>

- Set `breakdown` to `budget_function`, `budget_subfunction`, `agency`, `federal_account` or `object_class`. The report ranks fiscal-year obligations through `period`, including spending outside awards. The latest published combination matching any supplied `fiscal_year` or `period` wins. Reporting starts in FY2017, with quarterly data in early years. Check `end_date` before comparing periods.
- For example, `{"breakdown":"object_class","filters":{"agency_id":561},"fiscal_year":2026,"period":12}` groups Veterans Affairs obligations by what the agency bought. Use `agency_id` from `usaspending_get_agency` or an agency row's `id`. The VA's agency code `036` serves a different purpose.
- Intersect `filters.budget_function`, `budget_subfunction`, `object_class` and `agency_id`. Keep leading zeros such as `050` for National Defense. Use `account_number` to open a federal account.
- `total` is the provider's dollar total. “Unreported Data” reconciles reported obligations with Treasury totals and can be negative. `totalCount` counts all groups. Set `limit` to that count to see every row (default 10).

---

### `usaspending_search_awards` <sub>tool</sub>

- Filters:
  - `keyword` (also accepted at root as `keywords`; a 1-nonblank-string array or JSON-encoded string array unwraps verbatim without trimming, an empty or all-blank string array is unset, and two or more nonblank strings fail argument validation pointing to `filters.keywords`), `agency_name` (awarding), `funding_agency_name`, `recipient_name` (also accepted at root as `recipient`; partial match on recipient name, UEI, or DUNS text), `naics_codes`
  - `award_ids` (flat or `filters.award_ids`) matches any whole PIID, FAIN or assistance URI. It trims edges, drops blanks, preserves originals and adds uppercase and compact forms for recognized procurement and Defense assistance numbers such as `N00024-17-C-2117`. Other IDs remain literal and case-sensitive. Check `applied_award_ids` for every term. An all-blank nested array falls back to the flat one. Only award search accepts this filter.
  - `federal_accounts` takes AGENCY-MAIN codes such as `014-1125`. The amount on a matching award can include funding from other accounts.
  - `recipient_types` matches any listed recipient business category, using keys such as `small_business` and `nonprofit`. In subaward mode (`subawards: true`), `recipient_types` filters the prime recipient's business categories rather than the sub-awardee's (USAspending offers no sub-awardee business-category filter) and emits a notice beside `applied_recipient_types`.
  - `assistance_listings`: Assistance Listing numbers such as `93.866`, from `usaspending_autocomplete_filters` `type: cfda`
  - `psc_codes`: 1–4 characters, where a prefix such as `Y1` covers the codes under it; contracts and IDVs only
  - `def_codes` selects matching awards. Include `Z` or `1` to request and sort by `Infrastructure Obligations` or `Infrastructure Outlays`. Include `L`, `M`, `N`, `O`, `P`, `U` or `V` for `COVID-19 Obligations` or `COVID-19 Outlays`. Prime rows report `infrastructure_obligations`, `infrastructure_outlays`, `covid19_obligations` and `covid19_outlays` for the requested groups. Each sums only the selected codes in that group from agency account reporting, and can exceed the award amount.
  - `extent_competed_type_codes`, `set_aside_type_codes`, `contract_pricing_type_codes`: the FPDS codes `usaspending_get_award` returns in `competition.extent_competed.code`, `competition.type_set_aside.code`, and `contract_pricing.code` (e.g. `C`, `SBA`, `J`). Each takes 1–8 letters or digits, sent uppercased; an empty list is unset, several values match any of them, and an unknown code matches nothing. Contracts and IDVs only; shared with transaction search and the three spending analytics tools (`filters`), where assistance-only `award_type_codes` fails as `contract_filters_type_mismatch` (award search rejects any assistance code)
  - `time_period` accepts dates from 2007-10-01. The default selects prime awards signed by the end date with latest action on or after the start date. Set `time_period.date_type` or `filters.date_type` to `action_date` for latest action in range, `new_awards_only` to require signing in range as well as the default rule, or `last_modified_date` for a change to the record. Subaward search defaults to subaward action dates and does not support `new_awards_only`.
  - `award_amount_min` and `award_amount_max` (flat or nested) are inclusive whole-dollar bounds. Either can stand alone. See [Shared spending scope](#shared-spending-scope).
  - `location_filter` (place of performance; `filters.place_of_performance_location` overrides it) and `filters.recipient_location` (where the recipient is based), each taking: `country` (default `USA`; a territory code such as `PRI` becomes `USA` plus its state), `state` (a postal or 2-digit FIPS code, `FM`/`MH`/`PW`/`UM` and armed-forces `AA`/`AE`/`AP` included, or under another country its own 2-letter subdivision code such as `ON` with `CAN`), `county` (3 digits with `state`, or the 5-digit FIPS code alone), and `district` (two digits with `state` or four digits including state FIPS, e.g. `5307`). Districts use current boundaries. Both locations are echoed as `applied_location` and `applied_recipient_location`
  - `award_type_codes` (also accepted at root as `award_type`): accepts award-type group names (`contracts`, `idvs`, `grants`, `direct_payments`, `loans`, `other`, singular forms, `other assistance`, and `other_financial_assistance`, case-, space-, hyphen-, and underscore-insensitive) mixed with raw codes, as an array or comma-separated string (JSON-stringified arrays such as `'["02","03"]'` and lone values also work; blank strings are unset); normalized by trimming, expanding group names, uppercasing codes, dropping blanks, and deduplicating in first-seen order wherever accepted. Defaults to contracts (`A`–`D`) and, for prime awards, must stay in one group — IDVs `IDV_A`–`IDV_E`; grants `02`–`05`/`F001`/`F002`; direct payments `06`/`10`/`F006`/`F007`; loans `07`/`08`/`F003`/`F004`; other assistance `09`/`11`/`-1`/`F005`/`F008`/`F009`/`F010`
  - `limit`: default 10, at most 100 per call
- Prime rows carry `generated_internal_id` for `usaspending_get_award`, `recipient_id` for `usaspending_get_recipient` and `uei` when upstream has them, and `agency_slug` for `usaspending_get_agency`; loan rows carry `loan_value`, `subsidy_cost`, and `issued_date` in place of standard contract amounts and dates. `page_metadata.total` (also `totalCount`) counts every match for the call's filters and `award_type_codes`, from a best-effort count request; when it fails the total is omitted, `unavailable_sections` names `total`, and `has_next` is true on any full page. A second best-effort count, sent the same filters without `award_type_codes`, returns `matches_by_group` (`contracts`, `idvs`, `grants`, `direct_payments`, `loans`, `other`): what a search of each group would find, with a notice naming every other group that has matches, its count, and its `award_type_codes`. The selected group's entry counts the whole group, so it can exceed `total` when `award_type_codes` name part of it, and a filter only some groups carry (`naics_codes`, `psc_codes`, the contract filters, `assistance_listings`) leaves the others at 0. Both counts run only when every code resolves to one known group, share one 10-second single-attempt deadline, and settle independently: a failure omits that value and names `total` or `matches_by_group` in `unavailable_sections`. The group count is also cut, and named the same way, once it runs 2 seconds past the search and the total count. `matches_by_group` is also absent, with nothing disclosed, when `award_type_codes` is the only filter. With a known total, `has_next` is exact on page-number paging; a page fetched by cursor keeps the full-page rule. The root aliases `award_type`, `keywords`, and `recipient` apply at the top level only (sending an alias beside its canonical key is rejected). The nested `filters` object takes the analytics tools' `filters` keys except `recipient_id`, plus `award_ids`, and wins per field over the flat ones. Applied contract codes echo as `applied_extent_competed_type_codes`, `applied_set_aside_type_codes`, and `applied_contract_pricing_type_codes`, and applied award IDs as `applied_award_ids`. Failures are `mixed_award_type_groups` (prime search with known `award_type_codes` spanning two or more groups — fails before any upstream request, splitting the codes in `matches_by_group` order and conditionally noting `matches_by_group` when another filter is active and `usaspending_spending_over_time` when `award_ids` is absent; lists containing an unknown code still reach upstream unguessed, and `subawards: true` keeps its procurement/assistance class check), `assistance_listings_type_mismatch` (listings with a non-assistance group), `psc_codes_type_mismatch` (PSC codes with an assistance group), `contract_filters_type_mismatch` (a contract filter with an assistance group), `unsupported_sort`, `date_range_inverted`, `date_before_earliest`, and `invalid_location` (an unknown state, a 3-digit county without a state, a county under an armed-forces code (`AA`/`AE`/`AP`), a county or FIPS-number state under another country, or parts naming different states)
- Prime rows include `last_modified_date` and IDVs include `last_date_to_order` when reported. For a partial award group, the mixed-group hint names omitted codes. A single-group search also names them when both counts show the full group has more matches.
- For prime searches, `sort` depends on the group: loans take `Loan Value` (default), `Subsidy Cost`, `Issued Date`, `Recipient Name`, or `Awarding Agency`; the others `Award Amount` (default), `Total Outlays`, `Start Date`, `End Date` (not IDVs), `Recipient Name`, or `Awarding Agency`. Page numbers stop at a 50,000-result offset (`pagination_limit_exceeded`); past it, page with the `last_record_sort_value` + `last_record_unique_id` cursor, returned below a 10,000-result offset (a blank `last_record_sort_value` is treated as unset; nonblank values pass through unchanged)
- Set `subawards: true` to search subcontracts or subgrants across primes. `recipient_name` matches the subaward recipient, `award_ids` matches prime identifiers or subaward numbers (some match only in lowercase), and `recipient_types` filters the prime recipient's business categories rather than the sub-awardee's (USAspending offers no sub-awardee business-category filter) with a response notice beside `applied_recipient_types`. Carry `prime_award_generated_internal_id` into award detail or the subaward listing to inspect the prime. Use page numbers and narrow the filters beyond the 50,000-row window. Multiple subawards can share the same prime and sort value, so the upstream cursor can skip records.
- Subaward rows can include `sub_awardee_uei`, `sub_awardee_recipient_id`, `sub_awardee_location`, a work `description`, the prime's `naics_code` and `psc_code`, and `assistance_listing` (sometimes multiple numbers). Use a smaller `limit` for long descriptions. If the profile ID is absent, try the UEI in recipient search and verify the result.
- A subaward page can arrive without its total. The server stops waiting for the count two seconds after the page arrives and omits a count that contradicts the page. In either case, `unavailable_sections` identifies the missing total.
- Blank or whitespace-only optional inputs (`keyword`, `recipient_name`, `last_record_sort_value`, blank `award_type_codes` strings, empty or all-blank top-level `keyword` string arrays, and blank items in `keywords`, `naics_codes`, `award_type_codes`, or `award_ids`) are treated as unset with no `applied_*` echo, and all-blank nested values fall back to their flat counterparts. Whitespace-only keywords are ignored while whitespace in nonblank keywords is preserved, and effective keywords still require at least three characters. NAICS codes use 2, 4, or 6 digits; recognized numeric aliases such as `054`, `+54`, and `54_15_12` are normalized and echoed. Handler validation runs after nested-filter precedence, so an overridden flat value does not reject the call; active invalid values fail as `invalid_keyword` or `invalid_naics_code`

---

### `usaspending_search_transactions` <sub>tool</sub>

- Search individual actions across awards using the category tool's `filters`. The default is contracts. Mixed groups work. The default sort is `Transaction Amount` descending. Use `order: "asc"` to find the largest deobligations first, or `sort: "Action Date"` to order by date.
- For example, `{"filters":{"agency_name":"Agency for International Development","time_period_start":"2025-01-20","time_period_end":"2025-09-30"},"order":"asc","limit":3}` returns three actions with the largest reductions.
- Read `action_type` alongside `transaction_amount`. A negative obligation alone cannot establish a termination. For contracts, `E` means default, `F` convenience and `X` cause. There is no action-type filter. Pass `generated_internal_id` to `usaspending_get_award_transactions` for the history and wording. On loans, inspect `loan_value` and `subsidy_cost` separately even when the action amount is zero.
- Page by number, 10 rows by default and up to 100. `page_metadata.total` counts actions across groups. A failed or conflicting count appears in `unavailable_sections`. Pages ending exactly at the 50,000-result boundary can fail upstream. Narrow the filters and restart at page 1.

---

### `usaspending_get_award` <sub>tool</sub>

- `award_id` is a `generated_unique_award_id`, the `generated_internal_id` from search; an unknown ID fails as `award_not_found`
- Returns `category`, `total_obligation`, `total_outlays`, `total_account_obligation`, `total_account_outlay`, `base_exercised_options`, `subaward_count`, NAICS / PSC codes, `account_obligations_by_defc`, `account_outlays_by_defc`, and, on loans, `total_loan_value` and `total_subsidy_cost`, where supplied
- `last_modified_date` records a change to the award record. For contracts and IDVs with a reported `solicitation_id`, use that number to search [SAM.gov Contract Opportunities](https://sam.gov/opportunities).
- On an IDV, `total_obligation` covers the instrument itself. `idv_amounts` reports direct and grandchild order counts and obligations separately, plus direct-order base and options value. If the rollup cannot be read, the award still returns and `unavailable_sections` identifies the missing section.
- `assistance_listings` lists every Assistance Listing on an assistance award, in upstream order, as `number`, `title`, and `obligation`; a `number` goes in `usaspending_search_awards` `assistance_listings`
- Contracts and IDVs also return a `competition` block (`extent_competed`, `solicitation_procedures`, `type_set_aside`, `other_than_full_and_open`, `fair_opportunity_limited`, each a `{code, description}`, plus `number_of_offers_received`) and `contract_pricing`; `total_subaward_amount` sits beside `subaward_count`
- `recipient` carries `uei`, `parent_uei`, `business_categories` (category names, not the `business_types` codes of `usaspending_get_recipient`), and a three-letter `country_code`, `county_name`, `county_code`, `congressional_code`, and `zip5` on its `location`. `place_of_performance` also carries a country code, county name, `county_code`, and congressional code; a location with no fields upstream is omitted
- `recipient.executive_compensation` lists the recipient's highest-compensated officers as `name` and `amount`, in upstream order, with unreported officers dropped; it describes the recipient, so every award to that recipient carries the same list, and it is absent when none is reported
- `awarding_agency` and `funding_agency` each carry `toptier_name`, `toptier_code`, `toptier_slug`, `subtier_name`, `subtier_code`, `subtier_abbreviation`, and `office_name`
- Assistance awards that report cost share also return `non_federal_funding` (recipient cost share) and `total_funding` (`total_obligation` plus `non_federal_funding`), zeros kept, and omitted on loans; and `funding_opportunity` (`number`, `goals`), absent when upstream reports only its placeholders
- `recipient.recipient_id` and `recipient.parent_recipient_id` chain to `usaspending_get_recipient` and `parent_award.generated_unique_award_id` to the parent IDV; `category: "idv"` awards list their children via `usaspending_get_idv_awards`

---

### `usaspending_get_award_transactions` <sub>tool</sub>

- `award_id` plus `sort` (`action_date`, `federal_action_obligation`, `modification_number`); `limit` default 10, at most 5,000 per call
- Rows carry a string `id` (`ASST_TX` or `CONT_TX`), `action_date`, `modification_number`, `action_type`, and a signed `federal_action_obligation` (negative is a deobligation). Loan transactions also carry `face_value_loan_guarantee` and `original_loan_subsidy_cost`; assistance transactions carry `cfda_number` when supplied

---

### `usaspending_get_award_subawards` <sub>tool</sub>

- `award_id` plus `sort` (`subaward_number`, `description`, `action_date`, `amount`, `recipient_name`); `limit` at most 100 per call
- Rows carry `id`, `subaward_number`, `description`, `amount`, `action_date`, and `recipient_name`; the upstream listing supplies no recipient UEI or location. `subaward_count` on `usaspending_get_award` says whether any exist

---

### `usaspending_get_award_federal_accounts` <sub>tool</sub>

- `award_id` is a `generated_unique_award_id`; `limit` at most 100 per call, with `page_metadata.count` as the total
- Rows carry `federal_account` (AGENCY-MAIN, e.g. `080-0120`) for `usaspending_get_federal_account`, `total_transaction_obligated_amount`, and the funding agency with its `funding_agency_slug`

---

### `usaspending_get_idv_awards` <sub>tool</sub>

- Parent IDV `award_id`; `type` is `child_awards` (task and delivery orders, the default), `child_idvs`, or `grandchild_awards`; `limit` at most 100 per call
- `sort` is `obligated_amount` (default), `award_type`, `description`, `funding_agency`, `awarding_agency`, `last_date_to_order`, `period_of_performance_current_end_date`, `period_of_performance_start_date`, or `piid`
- Rows carry `generated_unique_award_id` for `usaspending_get_award`, `obligated_amount`, and performance dates; there is no total, and `has_next` is true on any full page. On an empty page 1, the notice suggests verifying `award_id` and trying the two unqueried `type` values; on page 2+, it reports the empty page without assuming zero children

---

### `usaspending_search_recipients` <sub>tool</sub>

- `keyword` (also accepted as `name`, `query`, `recipient`, `recipient_name`, or `search_text`, case-folded; sending an alias with `keyword` or another alias is rejected) matches names, UEI, or DUNS, partial matches included; surrounding whitespace is trimmed, and blank text applies no keyword filter with a notice. Optional `award_type` still scopes the totals; `limit` at most 1,000 per call
- Rows carry `id` (a hash suffixed `-P` parent, `-C` child, or `-R` standalone) for `usaspending_get_recipient`, plus `uei`, `duns`, `recipient_level`, and `amount`; `page_metadata.total` is the full match count
- `amount` is the selected award types' precomputed trailing-12-month obligations; `period: "trailing 12 months"` labels every page. Snapshot totals can differ from the profile's live trailing-12-month totals

---

### `usaspending_get_recipient` <sub>tool</sub>

- `recipient_id` from `usaspending_search_recipients` or `usaspending_get_award`; optional `fiscal_year` (2001–2030 or case-insensitive `"all"`) selects one fiscal year or all available fiscal years. Omission or a blank value covers the trailing 12 months; an unknown ID fails as `recipient_not_found`
- Returns address, `business_types`, `parent_id`, `parents` (`parent_id`, `parent_name`, `parent_uei`, `parent_duns` for each; `parent_name` / `parent_uei` describe the first), `alternate_names`, `total_transaction_amount`, `total_transactions`, and loan face-value totals, with `period` naming the window (`FY2020`, `all fiscal years`, or `trailing 12 months`). Totals span every award type; for totals by type, use `usaspending_spending_over_time` with `filters.recipient_id` and `award_type_codes`
- A `-P` parent also returns `children` (`recipient_id`, `name`, `uei`, `duns`, `amount`, `state_province`) over the same period, highest amount first, with `children_total`; `children_limit` defaults to 50, at most 500 per call. Children come from a best-effort second request: if it fails the profile still returns and `unavailable_sections` names `children`

---

### `usaspending_get_agency` <sub>tool</sub>

- One of directory `toptier_code` (e.g. `097` or `1601`) or `agency_slug` (e.g. `department-of-defense`); one- and two-digit numeric codes are padded (`80` becomes `080`), while three- and four-digit codes are preserved. `page` walks the sub-agency list 10 at a time. Failures are `missing_input`, `conflicting_input` (both identifiers sent), and `agency_not_found`
- Returns `mission`, plus `budgetary_resources_amount`, `obligated_amount`, and `outlay_amount` for the most recent `fiscal_year` with reported budget data (a newly opened year with no amounts yet is skipped), `sub_agencies` with obligations and transaction and new-award counts for that same year (`sub_agency_fiscal_year` names it; without a budget year within 5 seconds the breakdown covers the current fiscal year), and `def_codes`
- `budget_by_fiscal_year` lists `budgetary_resources_amount`, `obligated_amount`, `outlay_amount`, and `reported_through_period` for every fiscal year with reported data since FY2017, newest first; a `reported_through_period` below 12 is a year to date
- `def_codes_fiscal_year` identifies the DEF list's year, aligned with the returned budget year when available. A failed year-specific lookup omits the DEF data and names `def_codes` in `unavailable_sections`; without a budget year, the overview's DEF year is used
- A failed budget or sub-agency request still returns the overview: the missing fields are omitted and `unavailable_sections` names each section with its `reason` (`api_unavailable`, `api_timeout`, or `upstream_error`) and whether a retry may load it. Whenever the sub-agency request succeeds (including exhausted pages), `sub_agency_page_metadata` is returned, with empty-page guidance when `sub_agencies` is empty past the end

---

### `usaspending_spending_by_geography` <sub>tool</sub>

- `scope` (`place_of_performance`, `recipient_location`) and `geo_layer` (`country`, `state`, `county`, `district`) are required; `filters` takes `keywords`, `award_type_codes` (group names or raw codes, array or comma-separated string; expanded, uppercased, blanks dropped, deduplicated), `agency_name`, `funding_agency_name`, `recipient_id`, `recipient_name`, `federal_accounts`, `recipient_types`, `naics_codes`, `assistance_listings`, `psc_codes`, `def_codes`, `extent_competed_type_codes`, `set_aside_type_codes`, `contract_pricing_type_codes` (the same code and contract filters as `usaspending_search_awards`, echoed as `applied_*`), `place_of_performance_location` and `recipient_location` (the location filters of award search, echoed as `applied_location` and `applied_recipient_location`), and `date_type`, `award_amount_min`, `award_amount_max`, `time_period_start` / `time_period_end` (`YYYY-MM-DD`; either alone fills the other, as in `usaspending_search_awards`, `applied_time_period_*` echoes the range sent, a start after the end fails as `date_range_inverted`, and a range starting before 2007-10-01 fails as `date_before_earliest`); `limit` default 50, no maximum
- Award types may mix groups. When every one named is a contract or IDV, `assistance_listings` fails as `assistance_listings_type_mismatch`; when every one is assistance, `psc_codes` fails as `psc_codes_type_mismatch` and any contract filter (`extent_competed_type_codes`, `set_aside_type_codes`, `contract_pricing_type_codes`) fails as `contract_filters_type_mismatch` (`psc_codes_type_mismatch` takes precedence when both apply). Codes select awards. DEF-filtered amounts can be negative.
- All three analytics tools apply the same blank-input, keyword, and NAICS rules as award search: blank optional text and blank array items are unset with no `applied_*` echo, whitespace-only keywords are ignored, and nonblank keywords preserve whitespace under the three-character minimum. `recipient_id` is a hexadecimal 8-4-4-4-12 hash with a case-insensitive `-P`, `-C`, or `-R` suffix; malformed active IDs fail as `invalid_recipient_id`, blank IDs remain unset, and the hash is lowercased and the suffix uppercased in `applied_recipient_id`. A well-formed unknown ID returns an empty result
- Rows carry `shape_code`, `display_name`, `aggregated_amount`, `population`, and `per_capita`, ranked by amount; `total_areas_available` counts every match before the cap. At `spending_level: "awards"`, `total_outlays` accompanies obligations where reported. Per capita remains obligation-based.
- `shape_codes` (1–500) returns only the listed areas, in the `shape_code` form of the layer: a three-character country code such as `UKR` or `AX2` for `country`, postal code for `state` (`NY`), 5-digit state + county FIPS for `county` (`36117`), 4-digit state FIPS + district for `district` (`3623`). Selection runs over every matched area, so it reaches areas ranked past `limit`; the codes are echoed as `applied_shape_codes`, and a code that matches no area is named in the `notice`. Country rows without a recorded country still count. Geography selectors can include digits even though location filters require three letters.
- With no filters, every award type is aggregated and `applied_award_type_default` says so (a lone contract filter counts as an active filter and leaves `applied_award_type_default` unset). `subawards: true` switches to subaward data (narrowed by contract filters too), echoes `applied_subawards` on both surfaces whenever `subawards` is explicitly passed (`true` or `false`, omitted when omitted), rejects an active `filters.recipient_id` locally as `subaward_recipient_id_unsupported`, and discloses in `notice` beside `applied_recipient_types` that `recipient_types` filters the prime recipient's business categories rather than the sub-awardee's

---

### `usaspending_spending_by_category` <sub>tool</sub>

- `category` (also accepted as `dimension`; sending both is rejected) is `naics`, `psc`, `awarding_agency`, `awarding_subagency`, `funding_agency`, `funding_subagency`, `cfda`, `recipient_duns` (also accepted as `recipient`, normalized case- and whitespace-insensitively and reported as `recipient_duns`), `federal_account`, or `defc`; takes the same `filters` object as `usaspending_spending_by_geography` (including `award_type_codes` group names or comma-separated strings, and `extent_competed_type_codes`, `set_aside_type_codes`, `contract_pricing_type_codes` with `applied_*` echoes and `contract_filters_type_mismatch` on assistance-only `award_type_codes`); `limit` at most 100 per call
- Rows carry `id`, `code`, `name`, and `amount`, ranked by obligation, with ranks continuing across pages; `recipient_duns` rows carry the DUNS as `code` plus `recipient_id` and `uei` when upstream has them, and `recipient_id` chains to `usaspending_get_recipient`. The four agency categories add `agency_slug` for `usaspending_get_agency` (a subagency row carries its parent department's slug)
- `federal_account` rows carry the AGENCY-MAIN account code as `code`, which opens `usaspending_get_federal_account`; `defc` rows carry the DEF code as `code` and no `id`. At transaction and award levels, an amount can appear under multiple accounts or DEF codes. `def_codes` selects awards and the rows can include their other codes. For funding attributed to each selected code use `category: "defc"` with `spending_level: "award_financial"`.

---

### `usaspending_spending_over_time` <sub>tool</sub>

- `group` is `fiscal_year`, `quarter`, or `month` (fiscal month, where 1 is October); takes the same `filters` object as `usaspending_spending_by_geography` (including `award_type_codes` group names or comma-separated strings, and `extent_competed_type_codes`, `set_aside_type_codes`, `contract_pricing_type_codes` with `applied_*` echoes and `contract_filters_type_mismatch` on assistance-only `award_type_codes`), with `award_type_codes` defaulting to contracts, so `assistance_listings` needs an assistance group named. `subawards: true` switches to subaward data (narrowed by contract filters too), echoes `applied_subawards` on both surfaces whenever `subawards` is explicitly passed (`true` or `false`, omitted when omitted), rejects an active `filters.recipient_id` locally as `subaward_recipient_id_unsupported`, and discloses in `notice` beside `applied_recipient_types` that `recipient_types` filters the prime recipient's business categories rather than the sub-awardee's
- Rows carry `time_period`, `aggregated_amount`, and per-type `contracts`, `grants`, `direct_payments`, `idvs`, `loans`, and `other`
- `applied_award_type_codes` names the scope of every total and breakdown; omitted or empty codes also set `applied_award_type_default: contracts`. A zero in an excluded category does not describe that category's spending outside the selected scope

### Shared spending scope

Award search, transaction search and all three spending analytics tools accept `funding_agency_name` beside the awarding `agency_name`. Both roles together select their intersection, and each name matches either agency tier. Exact names and unambiguous abbreviations are resolved through agency discovery, each role against its own directory (`type=awarding_agency` for `agency_name`, `type=funding_agency` for `funding_agency_name`), with no fallback to the other; inconclusive or unavailable lookup preserves the supplied name with an unresolved-name notice naming the role's lookup type. Effective names are echoed as `applied_agency_name` and `applied_funding_agency_name`.

| Measure | What a date range selects |
|:---|:---|
| `transactions` (default on category and geography) and time series | Individual actions in the range. Loan obligations use original subsidy cost, which can be negative. |
| `awards` (category or geography) | Matching awards. Amounts and `total_outlays` are cumulative, including activity outside the date range. |
| `award_financial` (category `defc` only) | Matching awards. File C obligations and outlays are attributable to the selected DEF codes. |
| `subawards: true` (geography or time series) | Subaward actions. Geography cannot combine this with `spending_level: "awards"`. |

Category and geography echo `applied_spending_level`. Use `filters.date_type` with a date bound. `action_date` selects individual action dates or, at cumulative levels, the latest award action. `new_awards_only` also requires signing within the range and is unavailable for subawards. For loan face value see `loan_value` in award search or `total_face_value_loan_amount` in a recipient profile.

`filters.award_amount_min` and `filters.award_amount_max` select the prime award's current total obligation, or total subsidy cost for loans. Subaward mode tests the subaward's own amount. Zero and negative bounds are valid. Transaction search and analytics accept decimals. A minimum above the maximum fails before any request.

Award and transaction searches and analytics include spelling variants for recipient text and keywords, including punctuation, accents and repeated internal spaces. Whole dashed PIIDs and Defense assistance numbers also match their compact keyword forms. Check the applied filters and notices for alternate spellings. Recipient search, federal-account search, disaster recipient queries and recipient autocomplete retry alternate spellings on a miss. NAICS, PSC and Assistance Listing autocomplete combine matches before limiting.

Award search, transaction search, category, and geography disclose when no date filter was supplied and results use USAspending's available coverage. Across all six tools that accept it (award and transaction search, the three analytics tools, and disaster spending), `award_type_codes` accepts award-type group names (`contracts`, `idvs`, `grants`, `direct_payments`, `loans`, `other`, singular forms, `other assistance`, and `other_financial_assistance`, case-, space-, hyphen-, and underscore-insensitive) mixed with raw codes, as an array or comma-separated string (while preserving JSON-stringified arrays and lone values and treating blank strings as unset); entries are trimmed, group names expanded, raw codes uppercased, blanks dropped, and results deduplicated in first-seen order. Responses echo the expanded codes sent as `applied_award_type_codes` (omitted on `usaspending_disaster_spending` `overview` and on `agency` with `spending_type: total`). Award and transaction search and all three analytics tools also echo active `recipient_name`, `federal_accounts`, `recipient_types`, and contract filters (`extent_competed_type_codes`, `set_aside_type_codes`, `contract_pricing_type_codes`) as `applied_*` fields. Explicit date bounds retain their existing filling and validation rules.

In prime analytics, a partial `recipient_name` and an exact `recipient_id` together select their intersection. For subaward geography or time series, use `filters.recipient_name`: both tools reject `subawards: true` with an active `filters.recipient_id` locally as `subaward_recipient_id_unsupported` (checked after `invalid_recipient_id`, with blank IDs unset) and echo `applied_subawards` on both surfaces whenever `subawards` is explicitly supplied. In subaward mode on `usaspending_search_awards`, `usaspending_spending_over_time`, and `usaspending_spending_by_geography`, `recipient_types` filters the prime recipient's business categories rather than the sub-awardee's (USAspending offers no sub-awardee business-category filter) and emits a notice beside `applied_recipient_types`.

Analytics using a `-P` recipient ID disclose that amounts cover awards attributed to that parent. Historical parent attribution can vary. For an entity's own awards, use returned `-C` or `-R` IDs; check both if search returns both rather than constructing a new ID by changing a suffix.

---

### `usaspending_disaster_spending` <sub>tool</sub>

- `dimension` is `overview`, `agency`, `cfda`, `recipient`, or `geography`; `filters.def_codes` is optional for `overview` and required for every other dimension (`missing_def_codes` when absent/empty). Codes such as `["L", "M", "N", "O", "P"]` isolate COVID-19 funding and are echoed as `applied_def_codes`. `filters.award_type_codes` accepts group names (`contracts`, `idvs`, `grants`, `direct_payments`, `loans`, `other`, singular forms, `other assistance`, `other_financial_assistance`) or raw codes as an array or comma-separated string (groups may be mixed; `cfda` accepts assistance groups only: `grants`, `direct_payments`, `loans`, `other`) and echoes the expanded codes sent as `applied_award_type_codes` on `agency` (`award` or `loans`), `cfda`, `recipient`, and `geography` (omitted on `overview` and on `agency` with `spending_type: total`). `limit` is at most 100 except on overview, which ignores it.
- Choose `spending_type: "award"` (default), `"total"` for funding-agency reporting including non-award spending, or `"loans"` for face value. Overview ignores this selection. Loan breakdowns accept only `07`, `08`, `F003` and `F004` or the loans group. Agency, CFDA and recipient loan rows and totals add `face_value_of_loan`. Geography reports `aggregated_amount` and `per_capita` for the chosen measure, with the effective `spending_type`, `geo_scope` and `geo_layer`.
- Set `filters.geo_scope` to `place_of_performance` (default) or `recipient_location` and `filters.geo_layer` to `state`, `county` or `district`.
- Rows carry `obligation`, `outlay`, and `award_count`, plus `total_budgetary_resources` on agency rows under `spending_type: total`; `overview` returns totals and `funding_by_def_code`. A recipient row's `id` chains to `usaspending_get_recipient`. Recipient `filters.query` narrows by search text; it is trimmed and echoed as `applied_query`, with blanks applying no query. A recipient total of 10,000 is a reachable ceiling and a lower bound on possible matches, flagged `truncated`; narrow with `filters.query` to reach the tail. Geography areas are ranked by `aggregated_amount` and paged with `limit` and `page`, with the full area count as `total`; a page with areas below it is flagged `truncated`, and `truncationCeiling` is the lowest amount shown. Spending with no recorded location for the selected scope ranks as one unattributed area
- Agency, cfda, and recipient also return `totals` as reported by USAspending, which can vary between calls: `obligation`, `outlay`, and either `total_budgetary_resources` (agency, `total`) or `award_count`. Overview can still time out with codes supplied: narrow `filters.def_codes`, retry later, or use the agency breakdown with `spending_type: total` for obligations, outlays, and budgetary resources
- `amount_coverage.status` is `complete`, `partial`, `unavailable`, or `unknown`, with requested `supported_def_codes` and `unsupported_def_codes` when known. Award and loan breakdowns and geography use the provider's COVID-19 grouping for amounts; matching rows and counts may cover other codes. Overview and agency `spending_type: total` cover all requested codes. Retained zeros outside monetary coverage do not mean zero actual spending; an unavailable reference leaves coverage `unknown` without discarding the primary data
- Agency, CFDA, and recipient rows rank by obligation or loan face value before paging. Agency award and loan queries without award-type filters collect the upstream result set before sorting because that upstream path sorts only within a page; the page walk and amount-coverage lookup share one deadline of at most 45 seconds
- Notices preserve upstream messages, ignored filters, cap guidance, and empty-page recovery on both output surfaces. `query` is ignored outside recipient, `geo_layer` and `geo_scope` outside geography, and nonblank `award_type_codes` on overview and on agency with `spending_type: total`. An empty page whose offset reaches a positive total directs callers to an earlier page with the same filters; an empty interior page reports the total without claiming exhaustion, and an absent total stays unknown

---

### `usaspending_search_federal_accounts` <sub>tool</sub>

- Optional `keyword` (trimmed; blank is unset) and `agency_identifier`, using the directory `toptier_code` from `usaspending_list_agencies` (e.g. `1601` for Labor): surrounding whitespace is trimmed, blank is unset, one- and two-digit numeric values are zero-padded to three digits (`80` becomes `080`), and three- and four-digit codes are preserved. This input differs from the account-prefix `agency_identifier` in returned rows (`016` for Labor). `sort_field` is `account_name`, `account_number`, `budgetary_resources` (default), or `managing_agency`; `limit` at most 100 per call
- Rows carry `account_number` (e.g. `097-8097`) for the federal-account tools, `managing_agency`, and `budgetary_resources`; `page_metadata.count` is the total. Optional `fiscal_year` selects the reporting year; otherwise the provider uses its latest submission year. The returned `fiscal_year` identifies that period

---

### `usaspending_get_federal_account` <sub>tool</sub>

- `account_code` in AGENCY-MAIN format, from `account_number` in search results or `federal_account` on an award; an unknown code fails as `account_not_found`
- Optional `fiscal_year` selects the reporting year; otherwise the provider uses the current federal fiscal year. Returns `total_obligated_amount`, `total_gross_outlay_amount`, and `total_budgetary_resources` for the returned `fiscal_year`, plus `children`: one entry per Treasury Account Symbol with its own amounts. A year without financial data retains account metadata and a notice, without substituting another year

---

### `usaspending_get_federal_account_breakdown` <sub>tool</sub>

- `account_code` plus `dimension` (`program_activity` or `object_class`); `limit` at most 100 per call, with `page_metadata.total` as the row count
- Rows carry `code`, `name`, and `obligations`; `program_activity` rows add `type`, either `PAC/PAN` or `PARK`
- Optional `fiscal_year` scopes financial reporting periods to October 1 through September 30, echoed in `time_period` and `period`. Omission covers `all available periods`

All three federal-account tools accept an integer `fiscal_year` from 2001 through the current federal fiscal year (which rolls over October 1); blank form values mean omitted. Search and detail budget totals use different upstream calculations and need not match even for the same year.

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

USAspending-specific:

- USAspending.gov API v2, keyless: the data is public under the DATA Act
- Award and transaction search and the spending analytics tools accept explicit date ranges from 2007-10-01 on (an earlier start fails as `date_before_earliest`), and DoD contract data lags publication by 90 days
- `usaspending_spending_by_category` puts ten category sub-routes behind one `category` enum, and `usaspending_disaster_spending` puts five dimensions behind `dimension`
- Each upstream request runs under a time budget (45 seconds by default). A slow response gets the whole budget in one attempt. Fast transient failures can retry. A timeout or outage carries `api_timeout` or `api_unavailable`. When USAspending explains a rejected value, `api_rejected` preserves its explanation and adds guidance for correcting it.

Agent-friendly output:

- Count limits clamp instead of failing: a `limit` above a tool's per-call cap is reduced to the cap and disclosed as `limitClamp` plus a notice (`USASPENDING_CLAMP_LIMITS`)
- Chaining IDs as explicit fields: `generated_internal_id`, `agency_slug`, `recipient_id` (on award search rows and `recipient.recipient_id`), `federal_account`, and `account_number`, so agents follow the money without parsing display strings
- Honest pagination: continuation on paged lists, a `total` or `count` where the upstream publishes one, and `truncated` / `shown` / `cap` only when rows are known to exist beyond those returned. A full page with no such evidence keeps `has_next` without claiming truncation
- Empty results are notices, not errors: all paginated list tools — `usaspending_search_awards`, `usaspending_search_transactions`, `usaspending_search_federal_accounts`, `usaspending_get_agency` (sub-agencies), `usaspending_list_agencies` (when `limit` is supplied), `usaspending_search_recipients`, `usaspending_get_award_federal_accounts`, `usaspending_get_federal_account_breakdown`, `usaspending_disaster_spending`, `usaspending_get_award_subawards`, `usaspending_get_award_transactions`, `usaspending_get_idv_awards`, and `usaspending_spending_by_category` — distinguish a known zero total (no-match notice) from an empty page past a positive total (directs callers to an earlier page with the same filters) and from an unknown total (reports the empty page only without claiming zero matches, appending tool-specific discovery hints on page 1 only, with `usaspending_get_idv_awards` suggesting the two other `type` values). Award and transaction searches supply totals through a best-effort count request and discloses a failed count in `unavailable_sections`. The ID-keyed list tools (transactions, subawards, funding accounts, IDV children, account breakdown) return an empty list for an unknown ID rather than failing
- Typed failures with recovery hints: `award_not_found`, `recipient_not_found`, `agency_not_found`, `account_not_found`, `unpublished_period`, `api_rejected`, `no_match`, `invalid_search_text`, `conflicting_input`, `date_before_earliest`, `date_range_inverted`, `mixed_award_type_groups`, `unsupported_sort`, `assistance_listings_type_mismatch`, `psc_codes_type_mismatch`, `contract_filters_type_mismatch` (on award and transaction search and the three spending analytics tools), `subaward_recipient_id_unsupported`, `invalid_location`, `pagination_limit_exceeded`, `incomplete_cursor`, `missing_def_codes`

## Getting started

Connect to the hosted instance, no install:

```sh
claude mcp add --transport http usaspending-mcp-server https://usaspending.caseyjhand.com/mcp
```

Or run it locally:

```sh
claude mcp add usaspending-mcp-server -- npx -y @cyanheads/usaspending-mcp-server
```

For other clients, add this to the MCP config file:

```json
{
  "mcpServers": {
    "usaspending-mcp-server": {
      "command": "npx",
      "args": ["-y", "@cyanheads/usaspending-mcp-server"]
    }
  }
}
```

No API key or account is required. For Docker or a source build, see [Running the server](#running-the-server).

## Configuration

No variable is required; the defaults work out of the box.

| Variable | Description | Default |
|:---|:---|:---|
| `USASPENDING_BASE_URL` | USAspending.gov API v2 base URL. | `https://api.usaspending.gov/api/v2/` |
| `USASPENDING_TIMEOUT_MS` | Per-attempt HTTP timeout, in ms (1000–120000). Each attempt is cut at this or at the time left in the request budget, whichever is smaller; a timed-out attempt is not retried. | `45000` |
| `USASPENDING_RETRY_BUDGET_MS` | Wall-clock budget for one request, every attempt and backoff included, in ms (1000–300000). Fast failures such as a 503 retry inside it. | `45000`, or `USASPENDING_TIMEOUT_MS` when higher |
| `USASPENDING_CLAMP_LIMITS` | A result-count `limit` above a tool's per-call cap is reduced to the cap and disclosed (`limitClamp` plus a notice). `false` advertises each cap as the schema `maximum` and rejects a larger value. | `true` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | HTTP server port. | `3010` |
| `MCP_SESSION_MODE` | HTTP session mode: `stateless`, `stateful`, or `auto`. | `stateless` |
| `MCP_AUTH_MODE` | Authentication: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`, etc.). | `info` |
| `LOG_TOOL_FAILURE_PAYLOADS` | Log each failed tool call's arguments and result, redacted by key name and capped at `LOG_TOOL_FAILURE_PAYLOAD_MAX_BYTES` (default `16384`). A secret inside a free-form value is not redacted. | `false` |
| `LOGS_DIR` | Directory for log files (Node.js only). | `<project-root>/logs` |
| `STORAGE_PROVIDER_TYPE` | Storage backend: `in-memory`, `filesystem`, `supabase`, `cloudflare-kv/r2/d1`. | `in-memory` |
| `OTEL_ENABLED` | Enable [OpenTelemetry](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `MCP_USAGE_REPORTING` | Opt in to a daily summary of tool-call counts, failure types, and latency. Off by default. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |
| `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` | Opt-in OTLP log export endpoint; the base `OTEL_EXPORTER_OTLP_ENDPOINT` never enables it. | — |

See [`.env.example`](./.env.example) for the full list of optional overrides.

### Usage reports

Usage reports are **off by default**. Set `MCP_USAGE_REPORTING=true` to opt in. Any `DO_NOT_TRACK` value other than `0`, `false`, `no`, or `off` keeps reports off.

When enabled, the server sends tool-call counts, failure types, latency, server and runtime versions, OS, and CPU architecture to `https://telemetry.cyanheads.com/v1/reports` daily and at shutdown. A keyed hash of a random ID identifies the install. Reports omit argument values, results, error messages, environment values, and hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

Requires [Bun v1.5.0](https://bun.sh/) or higher (or Node.js v24+). No API key or account is required.

```sh
git clone https://github.com/cyanheads/usaspending-mcp-server.git
cd usaspending-mcp-server && bun install
cp .env.example .env # optional overrides
```

- **Build and run:**

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:stdio
  # or
  bun run start:http
  ```

- **Run checks and tests:**

  ```sh
  bun run devcheck   # Lint, format, typecheck, security
  bun run test       # Vitest test suite
  bun run lint:mcp   # Validate MCP definitions against spec
  ```

### Docker

```sh
docker run --rm -p 3010:3010 ghcr.io/cyanheads/usaspending-mcp-server:latest
```

The image defaults to HTTP transport, stateless session mode, and logs to `/var/log/usaspending-mcp-server`. For stdio, use `"command": "docker"` with `"args": ["run", "-i", "--rm", "-e", "MCP_TRANSPORT_TYPE=stdio", "ghcr.io/cyanheads/usaspending-mcp-server:latest"]`. Build locally with `docker build -t usaspending-mcp-server .`; OpenTelemetry peer dependencies are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | `createApp()` entry point: registers the tools and initializes the USAspending service. |
| `src/config` | Server-specific environment variable parsing and validation with Zod. |
| `src/mcp-server/tools/definitions` | Tool definitions (`*.tool.ts`) plus shared filter, date, pagination, and formatting helpers. |
| `src/services/usaspending` | USAspending.gov API client: request timeouts, retry budget, raw response types. |
| `tests/` | Unit tests for tools, the service, config, and scripts. |

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for request-scoped logging, `ctx.state` for tenant-scoped storage
- Register new tools via the barrel in `src/mcp-server/tools/definitions/index.ts`
- Wrap external API calls: validate raw → normalize to domain type → return output schema; never fabricate missing fields

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

Apache-2.0 — see [LICENSE](LICENSE) for details.
