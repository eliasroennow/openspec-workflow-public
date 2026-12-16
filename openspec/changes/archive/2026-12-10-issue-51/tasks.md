# Tasks

## 1. Delegated classification

- [x] 1.1 Remove actor/App restrictions from the trusted risk verifier; preserve exact labels, native phase linkage, history consistency, conservative historical risk floor and existing review/CI/hold gates.
- [x] 1.2 Update automated regression tests for any human/App/bot classification, history pagination and downgrades, malformed/held/invalid issues, API failures and both phase types; retain stable check contexts.
- [x] 1.3 Add and document a trusted default-branch manual refresh for a phase issue after migration; update the agent instructions, issue/PR guidance and policy descriptions without changing work-selection rules.

## 2. Versioned distribution

- [x] 2.1 Add the optional disabled owner-controlled ruleset import profile and tests; preserve the strict JSON and existing live settings.
- [x] 2.2 Document first-release versioning, exact revision tracking, installation and migration, risk trade-offs and manual publication procedure in existing documentation. Prepare release notes; do not publish an unmerged revision.

## 3. Verify and deliver

- [x] 3.1 Run full project and native validation, complete approved tasks and archive via pinned OpenSpec. Submit the High-risk finishing PR for independent review, with exact release publication steps and outstanding live rollout evidence.
