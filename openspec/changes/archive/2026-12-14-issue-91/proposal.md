# Proposal

## Why

Elias decided (D594, confirmed 2026-12-14 on #91) that his approval is needed only for `risk:high` PRs. The shared standard asks for far more: of 217 PRs merged across the 7 repositories since 2026-12-07, about 155 carried his approval and only about 58 were `risk:high`. The standard causes this in three ways. Mergify auto-queues only `plan/` and `implement/` branches. "Changes to the merge gate need Elias" matches whole folders that hold ordinary project files in adopters. AGENTS.md tells agents that protected-path and maintenance PRs need human review. Approvals are a large part of time-to-merge (infrastructure-project #478).

## What Changes

- Elias' approval is required for exactly one reason: the PR carries `risk:high`. `risk:low` and `risk:normal` PRs on any canonical branch (`plan/`, `implement/`, `task/`) merge by themselves once every check and protection passes.
- A new trusted context, `verified-merge-gate`, is published by the existing trusted `risk-floor` workflow. It is success only when the PR changes no merge-gate path, or the PR is an exact upgrade to a verified published release that changes no workflow file. It depends on content only, never on the current label. Mergify accepts a PR when this context is success, or when the PR is `risk:high` and Elias approved it. So an agent cannot merge a real gate change as low or normal.
- The merge-gate path list is exact and derived from data, not whole folders. It covers the Mergify configuration files, every workflow-owned path in the base and candidate ownership manifests, the release records (version and lock), `workflow-ownership.json`, `standard-exceptions.json`, `fleet-enrollment.json`, the skills alias, the managed AGENTS.md block and every file under `.github/workflows/`. Project-owned files under `ci/`, `ops/`, `contracts/`, `scripts/`, `.agents/` or `.claude/` are ordinary files again.
- An exact `./dev upgrade` PR merges by itself at `risk:normal` when the trusted check proves that the recorded tag is a published, non-draft release of the upstream repository. The tag commit must equal the recorded commit and lie on upstream main. Every workflow-owned file and the managed block must equal that release byte for byte, and the change must be a forward move from the base release. Anything else that touches a gate path, including an upgrade with one changed byte, is forced to `risk:high`.
- Any change under `.github/workflows/`, or to a Mergify configuration file other than `.mergify.yml`, needs `risk:high` through a native Mergify rule. Upgrades that change workflow files also need it. No check result can satisfy this rule, because a changed workflow can publish any context name.
- A native Mergify rule requires a release upgrade (version or lock changed) to carry at least `risk:normal`.
- `task/issue-N` maintenance PRs at low or normal risk auto-queue. Mergify no longer needs Elias' approval to queue a PR.
- The trusted `pr-labels` conformance now rejects any workflow outside the byte-verified workflow-owned set that lacks explicit top-level permissions or grants `checks: write`, `statuses: write` or `write-all`. Without this, unchanged workflows running candidate code could publish `verified-merge-gate` themselves. All 56 workflows in the 7 repositories already meet this rule (measured 2026-12-14).
- AGENTS.md (managed block), the scope-work skill, README, ONBOARDING, LIFECYCLE, ISSUE_INTAKE, the ruleset README, REPO_SETUP_CHECKLIST, the PR template and CHANGELOG say plainly: Elias' approval is only for `risk:high`, and agents never ask him to approve a low or normal PR.
- **BREAKING** (merge policy): `.mergify.yml` changes. An adopter takes the new policy only through a release upgrade. That rollout's upgrade PRs change workflow files, so they are the last ones that need Elias under both the old and the new rule.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `engineering-workflow`: risk-based merge protection, native merge enforcement and versioned workflow adoption change. Owner approval is now tied only to `risk:high`. New requirements cover the content-based merge-gate floor, the exact release upgrade, the workflow-change rule and the workflow token permissions.

## Impact

- Shared release files: `.mergify.yml`, `.github/workflows/risk-floor.yml`, `ci/risk-floor.mjs`, a new trusted module for the merge-gate decision and its tests, `ci/workflow-standard.mjs` and its tests, `ci/standard-vocabulary.mjs` and `GLOSSARY.md` (new reserved context), `workflow-ownership.json`, `ci/ruleset-template.test.mjs`, `ci/label-policy.test.mjs` and `ci/risk-floor.test.mjs`.
- Docs: the managed AGENTS.md block, the scope-work skill (both aliases), README, `.github/ONBOARDING.md`, `.github/LIFECYCLE.md`, `.github/ISSUE_INTAKE.md`, `.github/rulesets/README.md`, `REPO_SETUP_CHECKLIST.md`, `.github/pull_request_template.md` and CHANGELOG.
- Credentials: reading the private upstream release from an adopter requires the optional repository App (`LIFECYCLE_APP_CLIENT_ID` and `LIFECYCLE_APP_PRIVATE_KEY`) installed on `eliasroennow/openspec-workflow-public` with Contents read. Without it, the exemption is unavailable and upgrades fall back to `risk:high`, which fails closed.
- Rollout is separate and is not part of this change: publish a pre-release, then run a `./dev upgrade` task PR in each of the 7 repositories.
