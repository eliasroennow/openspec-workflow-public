# openspec-workflow glossary

Generated from ci/standard-vocabulary.mjs; do not edit the table independently.

| Canonical name | Reserved aliases | Meaning |
| --- | --- | --- |
| `check` | `ci`, `test`, `tests`, `integration-check`, `quick-check`, `project-ci` | Required project verification; workflow/job check, command ./dev check. |
| `nightly` | `nightly-tests`, `nightly-ci`, `extended-tests`, `integration-tests` | Scheduled and manually runnable verification; optional static group matrix. |
| `pr-labels` | `PR label policy`, `pr-label-check`, `conformance` | Required lightweight live label and standard conformance verification. |
| `labels` | `sync-labels`, `label-sync` | Trusted canonical label reconciliation. |
| `lifecycle` | `native issue lifecycle`, `issue-lifecycle` | Trusted native issue reconciliation and verified phase handoff. |
| `risk-floor` | `recorded issue risk`, `risk-check` | Trusted recorded risk verification. |
| `main-health` | `main-status` | Single managed main is red incident until verified recovery. |
| `fleet-drift` | `fleet-health` | Source-only daily audit of explicitly enrolled consumers. |
| `verified-phase-handoff` | — | Trusted native phase authorization check context. |
| `verified-issue-risk-low` | — | Trusted recorded low-risk check context. |
| `verified-issue-risk-normal` | — | Trusted recorded normal-risk check context. |
| `verified-merge-gate` | — | Trusted content-only check context: success when no merge-gate path changed or the PR is an exact release upgrade. |
| `Mergify Merge Protections` | — | Provider-owned required merge authorization check context. |
| `scripts/project-check` | — | Executable project-owned required verification hook. |
| `scripts/project-nightly` | — | Optional executable project-owned nightly hook. |
| `standard-exceptions.json` | — | Protected repo-owned exact specialized runner exceptions with reasons. |
| `SHARED_CI_RUNNER` | — | Optional JSON runner selection in private repositories. GitHub-hosted Ubuntu is the default. |
| `LIFECYCLE_APP_CLIENT_ID` | — | Optional repository variable: client ID of the repository's own GitHub App for read-only lifecycle reads. |
| `LIFECYCLE_APP_PRIVATE_KEY` | — | Optional repository secret: private key of that lifecycle App; writes stay on GITHUB_TOKEN. |
| `workflow-ownership.json` | — | Shared owned path manifest; exact bytes and executable modes. |
| `.openspec-workflow-lock.json` | — | Installed release ownership hashes; same-release lock is immutable. |
| `plan/issue-N` | — | Native planning phase reservation. |
| `implement/issue-N` | — | Native implementation phase reservation. |
| `task/issue-N` | — | Standalone maintenance Task from verified intake; low and normal merge without owner approval. |
| `./dev upgrade VERSION` | — | Read-only upgrade preflight, verified local guarded installation and explicit post-merge ruleset reconciliation. |

The standard applies to workflow-facing interfaces, not arbitrary application source code or local instructions outside the managed AGENTS block.
