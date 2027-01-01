# usaspending-mcp-server - Directory Structure

Generated on: 2027-01-01 03:57:27

```text
usaspending-mcp-server/
├── .claude-plugin/
│   └── plugin.json
├── .codex-plugin/
│   ├── mcp.json
│   └── plugin.json
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.yml
│   │   ├── config.yml
│   │   └── feature_request.yml
│   ├── workflows/
│   │   └── codeql.yml
│   ├── CODE_OF_CONDUCT.md
│   ├── CONTRIBUTING.md
│   ├── FUNDING.yml
│   └── SECURITY.md
├── .vscode/
│   ├── extensions.json
│   └── settings.json
├── changelog/
│   ├── 0.1.x/
│   ├── 0.2.x/
│   ├── 0.3.x/
│   ├── 0.4.x/
│   ├── 0.5.x/
│   ├── 0.6.x/
│   ├── 0.7.x/
│   ├── 0.8.x/
│   └── template.md
├── docs/
│   ├── design.md
│   └── idea.md
├── framework-skills/
│   ├── add-app-tool/
│   │   └── SKILL.md
│   ├── add-prompt/
│   │   └── SKILL.md
│   ├── add-resource/
│   │   └── SKILL.md
│   ├── add-service/
│   │   └── SKILL.md
│   ├── add-skill/
│   │   └── SKILL.md
│   ├── add-test/
│   │   └── SKILL.md
│   ├── add-tool/
│   │   └── SKILL.md
│   ├── api-auth/
│   │   └── SKILL.md
│   ├── api-canvas/
│   │   └── SKILL.md
│   ├── api-config/
│   │   └── SKILL.md
│   ├── api-context/
│   │   └── SKILL.md
│   ├── api-errors/
│   │   └── SKILL.md
│   ├── api-linter/
│   │   └── SKILL.md
│   ├── api-mirror/
│   │   └── SKILL.md
│   ├── api-services/
│   │   ├── references/
│   │   │   ├── graph.md
│   │   │   ├── llm.md
│   │   │   └── speech.md
│   │   └── SKILL.md
│   ├── api-telemetry/
│   │   └── SKILL.md
│   ├── api-testing/
│   │   └── SKILL.md
│   ├── api-utils/
│   │   ├── references/
│   │   │   ├── formatting.md
│   │   │   ├── parsing.md
│   │   │   └── security.md
│   │   └── SKILL.md
│   ├── api-workers/
│   │   └── SKILL.md
│   ├── code-simplifier/
│   │   └── SKILL.md
│   ├── design-mcp-server/
│   │   └── SKILL.md
│   ├── field-test/
│   │   └── SKILL.md
│   ├── git-wrapup/
│   │   └── SKILL.md
│   ├── maintenance/
│   │   └── SKILL.md
│   ├── orchestrations/
│   │   ├── workflows/
│   │   │   ├── field-test-fix.md
│   │   │   ├── fix-wrapup-release.md
│   │   │   ├── greenfield-build.md
│   │   │   └── maintenance-release.md
│   │   └── SKILL.md
│   ├── polish-docs-meta/
│   │   ├── references/
│   │   │   ├── agent-protocol.md
│   │   │   ├── package-meta.md
│   │   │   ├── readme.md
│   │   │   └── server-json.md
│   │   └── SKILL.md
│   ├── release-and-publish/
│   │   └── SKILL.md
│   ├── release-pr-review/
│   │   └── SKILL.md
│   ├── report-issue-framework/
│   │   └── SKILL.md
│   ├── report-issue-local/
│   │   └── SKILL.md
│   ├── security-pass/
│   │   └── SKILL.md
│   ├── setup/
│   │   └── SKILL.md
│   ├── techniques/
│   │   ├── references/
│   │   │   └── outline-on-overflow.md
│   │   └── SKILL.md
│   └── tool-defs-analysis/
│       └── SKILL.md
├── scripts/
│   ├── build-changelog.ts
│   ├── build.ts
│   ├── check-dependency-specifiers.ts
│   ├── check-docs-sync.ts
│   ├── check-framework-antipatterns.ts
│   ├── check-skill-versions.ts
│   ├── check-skills-sync.ts
│   ├── clean-mcpb.ts
│   ├── clean.ts
│   ├── devcheck.ts
│   ├── install-otel.ts
│   ├── lint-mcp.ts
│   ├── lint-packaging.ts
│   ├── list-skills.ts
│   ├── release-github.ts
│   └── tree.ts
├── skills/
│   └── usaspending-guide/
│       └── SKILL.md
├── src/
│   ├── config/
│   │   └── server-config.ts
│   ├── mcp-server/
│   │   └── tools/
│   │       └── definitions/
│   │           ├── agency-filters.ts
│   │           ├── autocomplete-filters.tool.ts
│   │           ├── award-identifiers.ts
│   │           ├── award-scope-filters.ts
│   │           ├── budget-breakdown.tool.ts
│   │           ├── count-limit.ts
│   │           ├── dates.ts
│   │           ├── disaster-spending.tool.ts
│   │           ├── filters.ts
│   │           ├── fiscal-year.ts
│   │           ├── formatting.ts
│   │           ├── get-agency.tool.ts
│   │           ├── get-award-federal-accounts.tool.ts
│   │           ├── get-award-subawards.tool.ts
│   │           ├── get-award-transactions.tool.ts
│   │           ├── get-award.tool.ts
│   │           ├── get-federal-account-breakdown.tool.ts
│   │           ├── get-federal-account.tool.ts
│   │           ├── get-idv-awards.tool.ts
│   │           ├── get-recipient.tool.ts
│   │           ├── index.ts
│   │           ├── list-agencies.tool.ts
│   │           ├── locations.ts
│   │           ├── pagination.ts
│   │           ├── prime-search-filters.ts
│   │           ├── search-awards.tool.ts
│   │           ├── search-federal-accounts.tool.ts
│   │           ├── search-recipients.tool.ts
│   │           ├── search-transactions.tool.ts
│   │           ├── spending-by-category.tool.ts
│   │           ├── spending-by-geography.tool.ts
│   │           ├── spending-measures.ts
│   │           ├── spending-over-time.tool.ts
│   │           ├── subaward-search.ts
│   │           ├── text-variants.ts
│   │           ├── transaction-page.ts
│   │           └── unavailable-sections.ts
│   ├── services/
│   │   └── usaspending/
│   │       ├── idv-amounts.ts
│   │       ├── spending-explorer.ts
│   │       ├── transaction-search.ts
│   │       ├── types.ts
│   │       └── usaspending-service.ts
│   └── index.ts
├── tests/
│   ├── config/
│   │   └── session-mode.test.ts
│   ├── fixtures/
│   │   └── award-detail/
│   │       ├── ASST_NON_P268K155150_091.json
│   │       ├── ASST_NON_R24AP00702_014.json
│   │       ├── ASST_NON_UM1AI068636_075.json
│   │       ├── ASST_NON_WA-2024-060_069.json
│   │       ├── CONT_AWD_36C10B22F0089_3600_47QTCA22D003G_4732.json
│   │       ├── CONT_IDV_47QTCA22D003G_4732.json
│   │       ├── subawards.json
│   │       ├── transactions-contract.json
│   │       └── transactions-loan.json
│   ├── helpers/
│   │   ├── advertised-schema.ts
│   │   ├── clamp-mode.ts
│   │   ├── markdown-text.ts
│   │   └── tool-result.ts
│   ├── scripts/
│   │   ├── build-changelog.test.ts
│   │   └── clean-mcpb.test.ts
│   ├── security/
│   │   └── input-validation.test.ts
│   ├── services/
│   │   └── usaspending-service.test.ts
│   ├── tools/
│   │   ├── autocomplete-filters.tool.test.ts
│   │   ├── award-identifiers.test.ts
│   │   ├── budget-breakdown.tool.test.ts
│   │   ├── count-limit.test.ts
│   │   ├── date-filters.test.ts
│   │   ├── description-repeats.test.ts
│   │   ├── disaster-contract.test.ts
│   │   ├── disaster-spending.tool.test.ts
│   │   ├── effective-filters.test.ts
│   │   ├── federal-account-periods.tool.test.ts
│   │   ├── fiscal-year.test.ts
│   │   ├── formatting.test.ts
│   │   ├── get-agency-upstream.test.ts
│   │   ├── get-agency.tool.test.ts
│   │   ├── get-award-federal-accounts.tool.test.ts
│   │   ├── get-award-subawards.tool.test.ts
│   │   ├── get-award-transactions.tool.test.ts
│   │   ├── get-award-upstream.test.ts
│   │   ├── get-award.tool.test.ts
│   │   ├── get-federal-account-breakdown.tool.test.ts
│   │   ├── get-federal-account.tool.test.ts
│   │   ├── get-idv-awards.tool.test.ts
│   │   ├── get-recipient.tool.test.ts
│   │   ├── list-agencies.tool.test.ts
│   │   ├── markdown-output.test.ts
│   │   ├── nested-input-strict.test.ts
│   │   ├── pagination.test.ts
│   │   ├── search-account-contract.test.ts
│   │   ├── search-awards-award-types.test.ts
│   │   ├── search-awards.tool.test.ts
│   │   ├── search-federal-accounts.tool.test.ts
│   │   ├── search-recipients.tool.test.ts
│   │   ├── search-subawards.test.ts
│   │   ├── search-transactions.tool.test.ts
│   │   ├── spending-by-category.tool.test.ts
│   │   ├── spending-by-geography.tool.test.ts
│   │   ├── spending-code-filters.test.ts
│   │   ├── spending-location-filters.test.ts
│   │   ├── spending-measures.test.ts
│   │   ├── spending-over-time.tool.test.ts
│   │   ├── text-variants.test.ts
│   │   └── tool-contract.test.ts
│   └── utils/
│       ├── dates.test.ts
│       └── filters.test.ts
├── .dockerignore
├── .env.example
├── .gitattributes
├── .gitignore
├── .mcpbignore
├── AGENTS.md
├── biome.json
├── bun.lock
├── bunfig.toml
├── CHANGELOG.md
├── CITATION.cff
├── CLAUDE.md
├── devcheck.config.json
├── Dockerfile
├── LICENSE
├── manifest.json
├── mcp.json
├── package.json
├── plugin.json
├── README.md
├── server.json
├── tsconfig.build.json
├── tsconfig.json
├── tsconfig.scripts.json
└── vitest.config.ts
```

_Note: This tree excludes files and directories matched by .gitignore and default patterns._
