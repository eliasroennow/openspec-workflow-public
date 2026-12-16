# Tasks

## 1. Merge policy: only `risk:high` names Elias

- [x] 1.1 In `.mergify.yml`, set `auto_merge_conditions` to `head ~= ^(plan|implement|task)/issue-[1-9][0-9]*$` and drop the `approved-reviews-by` alternative. Update the comment. Verify with a `ci/ruleset-template.test.mjs` assertion on the exact condition.
- [x] 1.2 Add the task arm (`-from-fork`, `head ~= ^task/issue-[1-9][0-9]*$`) to "Meet the recorded issue risk or get Elias's review". Keep the phase arm and the approval alternative unchanged. Verify with `ci/risk-floor.test.mjs` assertions that both arms exist and that the phase arm still requires the matching `verified-issue-risk-<level>`.
- [x] 1.3 Replace "Changes to the merge gate need Elias" with the three protections from design Decision 1: "Merge-gate content is verified or high", "Workflow and Mergify changes need risk:high" and "Release upgrades are at least risk:normal". Remove the folder-wide regexes. Verify that `./dev test` passes.
- [x] 1.4 Add structural tests in `ci/ruleset-template.test.mjs`. They must check that every `approved-reviews-by = eliasroennow` sits in an `or` alternative or in the same `and`/list as `label = risk:high`. The workflow/Mergify rule must have no `check-success` arm. `check-success = @github-actions/verified-merge-gate` must be required. The upgrade rule must reject `risk:low`. No folder regex for `ci/`, `ops/`, `contracts/`, `.agents/` or `.claude/` may remain. Verify that the tests fail on the old `.mergify.yml` and pass on the new one.

## 2. Trusted `verified-merge-gate` verifier

- [x] 2.1 Add a trusted module (for example `ci/merge-gate.mjs`) that computes the gate path set and the changed gate paths from base, merge-base and head snapshots, as in design Decision 2. It reads `remoteSnapshots` only, never checks out or runs candidate files, and fails closed on unreadable or unparsable data. Verify with unit tests on in-memory snapshots.
- [x] 2.2 Add gate tests to the module's `*.test.mjs`. Cover these cases:
  - a `risk:normal` task PR with no gate change is success;
  - a `ci/risk-floor.mjs` edit labelled normal is failure, and the same edit labelled high is neutral;
  - a project file under `ci/` (`ci/fallback-policy.json`), `ops/`, `contracts/`, `.agents/` (non-owned) or `scripts/project-check` is success;
  - a `.mergify.yml` edit outside an upgrade is not success;
  - adding `.github/mergify.yml` or `.mergify/config.yml` is not success;
  - a rename, deletion, mode change or symlink of an owned path, and removing a path from the manifest, are not success;
  - a managed AGENTS block edit is not success, and an unmanaged AGENTS.md edit is success;
  - a branch behind main where only main changed a gate path is success;
  - an unreadable merge base falls back to comparing with the base;
  - relabelling an unapproved high gate PR to normal never yields success.

  Verify with `node --test`.
- [x] 2.3 Implement the exact release upgrade check from design Decision 3. Use the upstream constant, tag deref equal to the recorded commit, a published non-draft release (pre-release allowed), the commit on upstream main (compare `ahead` or `identical`), `releaseLock` equal to the head lock, `verifySnapshotOwnership` with `base` and `expectedRelease`, a strictly newer tag, only owned, record and managed-block paths changed, no workflow change, and adopter only (never the upstream or a bootstrap). Add tests with a fake upstream API:
  - an exact upgrade is success;
  - one changed byte with a regenerated lock is not;
  - an unpublished tag, a draft release, a moved tag, a commit not on main, a downgrade, a real tag with altered lock hashes, or an unreadable upstream is not;
  - an upgrade bundled with `standard-exceptions.json`, the skills alias or a workflow change is not;
  - the upstream repository itself is never exempt.

  Verify with `node --test`.
- [x] 2.4 Make `ci/risk-floor.mjs` publish `verified-merge-gate` with the following behavior:
  - it creates the check `in_progress` before any read and keys it to the head SHA;
  - success, failure and neutral follow design Decision 2, and the summary names the changed gate paths and the two ways forward;
  - the issue-floor contexts still apply to phases only.

  In `.github/workflows/risk-floor.yml`, extend the job `if:` to `task/issue-` heads. Add an optional token step that mints a token with `actions/create-github-app-token` (pinned SHA, the same as lifecycle), using `LIFECYCLE_APP_CLIENT_ID` and `LIFECYCLE_APP_PRIVATE_KEY`, `owner: eliasroennow`, `repositories: openspec-workflow`, `permission-contents: read`, and skipped when the variable is empty. Verify with `ci/risk-floor.test.mjs`: a task PR gets only `verified-merge-gate`; phase contexts are unchanged; a missing credential gives no exemption.
- [x] 2.5 Register `verified-merge-gate` in `ci/standard-vocabulary.mjs` (reserved, API context), regenerate `GLOSSARY.md`, and add the new module and its test to `workflow-ownership.json`. Update the `ci/label-policy.test.mjs` concurrency guard so that it skips the API context. Verify that `./dev test` passes, including the glossary and manifest tests.

## 3. Workflows cannot publish merge contexts

- [x] 3.1 In `ci/workflow-standard.mjs`, reject any workflow outside the workflow-owned set that has no top-level `permissions`, or that grants `checks: write`, `statuses: write` or `write-all` at the workflow or job level (design Decision 5). Add tests in `ci/standard-conformance.test.mjs` and `ci/upgrade-preflight.test.mjs` for these cases:
  - a project workflow with `checks: write` fails `pr-labels` conformance and appears as a preflight finding;
  - a missing `permissions` key fails;
  - the owned `risk-floor.yml` and `lifecycle.yml` with `checks: write` pass;
  - this repository's own workflows pass.

  Verify with `./dev test`.

## 4. Instructions and docs say: only `risk:high` needs Elias

- [x] 4.1 Rewrite the managed AGENTS.md "PRs and merge safety" text. Replace "High-risk, protected-path and maintenance PRs need human review regardless of label" and the task-queue sentence with the new rule:
  - Elias' approval is required only for `risk:high`;
  - `verified-merge-gate` forces High for merge-gate changes;
  - exact `./dev upgrade` PRs without workflow changes merge at `risk:normal`;
  - task PRs at low or normal merge by themselves;
  - agents never ask Elias to approve a low or normal PR.

  Update the risk table to match. Keep the managed headings unchanged. Verify that `assertManagedHeadings` and `./dev test` pass.
- [x] 4.2 Update the scope-work skill (both alias paths stay identical), README (risk table and the maintenance paragraph), `.github/ONBOARDING.md`, `.github/LIFECYCLE.md`, `.github/ISSUE_INTAKE.md`, `.github/rulesets/README.md`, `REPO_SETUP_CHECKLIST.md` (pilot items: a normal `.mergify.yml` edit is blocked, a normal project `ci/` file merges, a low task PR queues) and `.github/pull_request_template.md`. Verify with a grep: no remaining "protected-path", "independent human approval" or "independently approved maintenance" wording outside archives.
- [x] 4.3 Add a CHANGELOG entry for the next release. Describe the policy change and the new context, say that the upgrade PRs for this release change workflow files and are therefore `risk:high`, and add the owner setup step (install the lifecycle App on `openspec-workflow` with Contents read). Verify that the entry names every changed workflow-owned file.

## 5. Integration

- [x] 5.1 Run `./dev check` and `openspec validate --all --strict --no-interactive`, and verify that both pass. Run `./dev upgrade --check` for the new tag against a scratch clone of one adopter, using a local tag only (no push), and verify that it reports no `workflow-permissions` finding.

## Workflow follow-up

- Archive with `openspec archive issue-91 --yes` in the implementation PR (`risk:high`; Elias approves once).
- Separate rollout plan, not this change. Publish a pre-release from merged green main. Elias installs each adopter's lifecycle App on `openspec-workflow` with Contents read. Pilot `./dev upgrade` in one repository and check live that a `risk:normal` `.mergify.yml` edit is blocked, a normal project `ci/` PR merges by itself, and a `risk:low` task PR queues without approval. Then open the remaining upgrade task PRs (`risk:high`, the last approvals under the old rule).
