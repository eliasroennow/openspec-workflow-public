# Design

## Context

See proposal.md for the motivation. The current standard and the measured evidence:

- **Where the policy comes from.** `.mergify.yml` is workflow-owned (`workflow-ownership.json`). Every adopter carries the release's bytes, fixed by `.openspec-workflow-lock.json` and checked by `pr-labels` through `verifySnapshotOwnership`. Changing the policy means a release followed by a `./dev upgrade` PR in each adopter.
- **What asks for Elias today.** `merge_protections_settings.auto_merge_conditions` queues only `^(plan|implement)/issue-N$` heads, or PRs with `approved-reviews-by = eliasroennow`. "Valid PR labels; high needs Elias" requires his approval for `risk:high`. "Meet the recorded issue risk or get Elias's review" accepts a verified issue floor only on phase branches, so a `task/` PR always needs him. "Changes to the merge gate need Elias" matches whole folders: `.github/`, `ci/`, `scripts/ci/`, `scripts/release/`, `ops/`, `.openhands/`, `contracts/`, `.agents/`, `.claude/`, `openspec/schemas/`, `openspec/config.yaml`, any `AGENTS.md`/`CLAUDE.md`, a list of script names and `supabase/config.toml`.
- **Measured on 2026-12-14** (merged PRs since 2026-12-07 in infrastructure-project, education-project, benchmark-project, member-project, business-project, the profile project and the release source): 217 merged, about 155 approved by Elias, about 58 `risk:high`. The causes were non-phase branches (task and upgrade PRs), the folder-wide gate regex (for example infrastructure `ci/fallback-policy.json` in PR #491, and education-project `ops/` and `contracts/` product code), and about 15 PRs where agents asked for approval no rule required. Measured by the read-only `approvals.py` in the infrastructure session scratchpad.
- **Trusted verification today.**
  - `pr-labels` runs on `pull_request`. It checks out the base SHA and reads candidate Git objects as data (`git-snapshot.mjs`), and is required by both the ruleset and Mergify.
  - `risk-floor` runs on `pull_request_target`, so its definition and code come from the default branch. It holds `checks: write` and publishes the API contexts `verified-issue-risk-low` and `verified-issue-risk-normal`. These are success only for the verified floor, red only when they apply, and neutral otherwise (#78).
- **An adopter cannot rewrite workflow-owned files.** The candidate lock must equal the hashes of the candidate's owned files, and `assertLockTransition` forbids changing the lock without a new tag. Nothing yet checks that a new tag is a real published release. Today the folder rule blocks a self-made "release" (edit an owned file, bump the tag, regenerate the lock).
- **All GitHub Actions contexts share one identity** (app 15368), and Mergify's `@github-actions/<name>` only pins the app. A workflow changed by the PR runs on `pull_request` and can produce any context name, through a job name or the checks API. Only a human approval, or a rule that no check can satisfy, holds against such a workflow.
- **Workflow permissions today.** All 56 workflow files in the 7 repositories declare top-level `permissions`. Only the owned `lifecycle.yml` and `risk-floor.yml` grant `checks: write`, and none grants `statuses: write` or `write-all` (scanned 2026-12-14).
- **The upstream is private.** The release source at the time of this change was private. An adopter's `GITHUB_TOKEN` cannot read it.
- **Release churn.** Three of the last four releases changed an owned workflow file: v0.3.1→v0.3.2 changed `risk-floor.yml`, v0.3.2→v0.3.3 changed `pr-labels.yml`, and v0.3.3→v0.3.4 changed `lifecycle.yml`.

## Goals / Non-Goals

**Goals:**

- The only Mergify condition that names Elias is reached only through `risk:high`.
- Deterministic software, not agent judgment, decides which content forces `risk:high`.
- Every existing technical protection keeps working: CI, `pr-labels`, the hold label, the verified issue floor, verified phase handoff, label-history no-downgrade and the native ruleset.

**Non-Goals:**

- No change to how issues get their risk, to the six canonical labels, or to the GitHub ruleset templates' required contexts.
- No new service, queue, App or state store. The optional repository App and its secret already exist in the standard (#82).
- No forgery-proof exemption for upgrades that change workflow files. See Decision 4.
- The rollout to the 7 repositories is not part of this change.

## Decisions

### 1. Owner approval only through `risk:high`

`.mergify.yml` changes as follows:

- `auto_merge_conditions` becomes `head ~= ^(plan|implement|task)/issue-[1-9][0-9]*$`. The `approved-reviews-by` alternative goes away. Queueing never waits for a person, and protections still decide whether a PR merges.
- "Valid PR labels; high needs Elias" stays as it is. It is the one place where approval is required.
- "Meet the recorded issue risk or get Elias's review" keeps its phase arm and its approval alternative. It gains a task arm: `-from-fork` and `head ~= ^task/issue-[1-9][0-9]*$`. A standalone Task carries no risk label (an intake rule), so the PR label is its classification. `pr-labels` already proves that the branch names a verified Task (`verifyLinkedWork`), and Decision 2 still forces High for gate content.
- "Changes to the merge gate need Elias" is replaced by three protections:

```yaml
  - name: Merge-gate content is verified or high
    if:
      - base = main
    success_conditions:
      - or:
          - check-success = @github-actions/verified-merge-gate
          - and:
              - label = risk:high
              - approved-reviews-by = eliasroennow

  - name: Workflow and Mergify changes need risk:high
    if:
      - base = main
      - or:
          - 'files ~= ^\.github/workflows/'
          - 'files ~= ^(\.mergify/|\.github/mergify\.ya?ml$)'
    success_conditions:
      - label = risk:high
      - approved-reviews-by = eliasroennow

  - name: Release upgrades are at least risk:normal
    if:
      - base = main
      - 'files ~= ^\.openspec-workflow-(version|lock\.json)$'
    success_conditions:
      - -label = risk:low
```

After this change, `approved-reviews-by = eliasroennow` appears only as an alternative inside an `or`, or next to `label = risk:high`. A structural test enforces that (task 1.4).

The alternative was to keep the folder rule and add exceptions per repository. It was rejected: `.mergify.yml` is byte-identical across adopters, so exceptions per repository are impossible, and folders do not tell gate files from project files.

### 2. `verified-merge-gate`: a content-only context from the trusted `risk-floor` run

The gate decision has to live in a context whose **success does not depend on labels**. `pr-labels` reads the current labels, and Mergify reacts to a label event before the `pr-labels` rerun starts. A `risk:high` PR without approval could be relabelled `risk:normal` and still match a cached `pr-labels` success computed under the high label. The existing policy avoids cached label results for the same reason.

The context is published by the existing `risk-floor` workflow. It already runs on `pull_request_target` (definition and code from the default branch, so a PR cannot change the verifier), already holds `checks: write` and already handles the red-only-when-it-applies rule. Its job `if:` is extended from phase heads to all three canonical heads. The issue-floor part still runs only for phases. A new trusted module (for example `ci/merge-gate.mjs`) makes the decision, and `risk-floor.mjs` publishes it:

- `success`: no merge-gate path changed, or the PR is a verified exact upgrade (Decision 3).
- `failure`: a gate path changed, the PR is not exempt, and the PR is not labelled `risk:high`.
- `neutral`: a gate path changed and the PR is labelled `risk:high`. Owner approval then authorizes it, and the PR shows no red.

Only `success` is content-dependent and accepted. The color is the only thing that depends on the label. The check is created `in_progress` before any read, keyed to the head SHA, and rerun on `opened`, `synchronize`, `reopened`, `edited`, `labeled`, `unlabeled` and `ready_for_review`.

The alternative of a new `pull_request` workflow with its own job was rejected. A job conclusion cannot be neutral, so every legitimate high gate PR would show red. It would also add a seventh standard workflow name.

**Gate paths.** The module reads base and head trees through `remoteSnapshots` (immutable Git objects through the API, never checked out or executed). Gate paths are the union of:

- the fixed names `.mergify.yml`, `.mergify/config.yml`, `.github/mergify.yml`, `workflow-ownership.json`, `.openspec-workflow-version`, `.openspec-workflow-lock.json`, `standard-exceptions.json`, `fleet-enrollment.json` and the `.claude/skills` alias entry;
- every `workflowOwned` path in the base manifest and in the candidate manifest (an unparsable candidate manifest counts as a gate change);
- every entry under `.github/workflows/` in either tree;
- the managed AGENTS.md block, compared by its normalized hash. A missing or malformed block counts as changed.

**Changed** means the head tree entry (presence, type, mode, blob SHA) differs from both the current base entry and the merge-base entry. The merge base comes from the compare API; if it cannot be read, any difference from the base counts. The ruleset requires up-to-date branches and the queue updates the branch before merging. When the branch is current, merge base and base are the same commit, so the rule is exact at merge time. While a branch is behind, a path that only main changed does not count against the PR.

### 3. Exact release upgrade

The exemption applies only in an adopter (not in the upstream repository) and only when every condition holds:

1. No `.github/workflows/` entry changed, and nothing changed outside the owned paths, the version, the lock and the managed block. A change to `standard-exceptions.json`, `fleet-enrollment.json`, an alternate Mergify path or the skills alias excludes the PR.
2. The head version and lock parse, `verifySnapshotOwnership(head, { base })` passes (the lock matches the head bytes, the transition is allowed, no downgrade, no owned path removed), and the head tag is strictly newer than the base tag.
3. On the upstream `eliasroennow/openspec-workflow-public`, whose name is a constant in trusted code:
   - `refs/tags/<tag>` dereferences to the recorded commit;
   - `GET /releases/tags/<tag>` returns a published release that is not a draft (a pre-release is allowed);
   - comparing the commit with `main` shows `ahead` or `identical`, so the commit is on upstream main.
4. `releaseContent` from the upstream snapshot at that commit gives `releaseLock`, and it is deep-equal to the head lock. `verifySnapshotOwnership(head, { expectedRelease })` passes. Together these prove that every owned file, its mode and the managed block equal the release byte for byte.
5. The upstream read uses a token minted in the trusted job with the optional repository App (`LIFECYCLE_APP_CLIENT_ID` and `LIFECYCLE_APP_PRIVATE_KEY`), scoped to `repositories: openspec-workflow` and `permission-contents: read`. If the App is missing, not installed on the upstream, or any read fails, the PR is not exempt. That fails closed to `risk:high`.

The first adoption (`--bootstrap`, no lock on the base) is never exempt.

**Why this is safe.** Every gate change in the upstream repository is forced to `risk:high` (no lock, no exemption), so Elias approves each change to the gate once, in the source. A published tag on upstream main carries only content that was approved there. The upgrade PR in each adopter proves byte equality with that content.

### 4. Workflow changes are never exempt

When a PR changes a workflow file, the changed workflow runs before merge and can publish `verified-merge-gate`, `pr-labels` or any other context. Checks therefore cannot vouch for such a PR, and the native rule "Workflow and Mergify changes need risk:high" requires the label and the approval directly. That includes exact upgrades that change owned workflows.

Alternatives considered:

- (a) An exemption based on a check. This can be forged, as explained above.
- (b) A dedicated App whose key sits in an environment limited to main, with app-scoped Mergify checks. This is sound, but it needs a new App, environment and secrets in 7 repositories, so it was rejected for now.
- (c) Making the upstream public. That does not address forgery.

The trade-off: releases that change a workflow still cost one approval per repository. Owned workflows should therefore stay thin wrappers that run `node ci/<name>.mjs`, with behavior living in `ci/*.mjs`. CHANGELOG states for each release whether its upgrade PRs are `risk:normal` or `risk:high`.

### 5. Unchanged workflows must not be able to publish contexts

`verified-merge-gate` is trustworthy only if no workflow that the PR leaves unchanged can run candidate code with a token that writes checks or statuses. For example, `check.yml` runs `./dev check`, and a push workflow on all branches would run the PR's scripts.

`assertStandardWorkflows`, run by `pr-labels` from trusted base code, therefore rejects any workflow outside the workflow-owned set with any of these:

- no top-level `permissions`;
- `checks: write`, `statuses: write` or `write-all` at the workflow or job level.

The owned workflows are already proven byte-equal to the release. `upgrade-preflight` reuses the same function, so an adopter that breaks the rule sees the finding before upgrading. It needs no new code.

### 6. Project-owned files are ordinary

`scripts/project-check` and `scripts/project-nightly`, `ops/`, `contracts/`, project files under `ci/` and `.agents/`, `openspec/config.yaml`, `supabase/config.toml` and project text in AGENTS.md or CLAUDE.md all leave the gate. Their risk is the label the agent applies, backed by the issue floor for phases. `pr-labels` still requires the project hook to exist and be executable.

### 7. Bypass attempts and where each is caught

| Attempt | What stops it | Test |
| --- | --- | --- |
| Gate edit (`ci/risk-floor.mjs`) labelled normal | `verified-merge-gate` failure; the only other arm needs high plus approval | 2.2 |
| Relabel high to normal after verification | The context was never success for that content; Mergify reads current labels | 2.2 |
| Agent edits the verifier code (`ci/merge-gate.mjs`, `ci/risk-floor.mjs`) | The verifier runs from the default branch (`pull_request_target`) and `pr-labels` from the base SHA. The edit is itself a gate change | 2.2 |
| Agent edits a verifier workflow (`risk-floor.yml`, `pr-labels.yml`) or adds a forging workflow | Native rule: any `.github/workflows/` change needs high plus approval, whatever any check says | 1.4 |
| Agent edits an owned file, bumps the tag and regenerates the lock | The tag is not a published upstream release, or the lock is not equal to the release lock | 2.3 |
| Lock names a real tag but altered hashes | The lock is not equal to the release lock | 2.3 |
| Tag pushed to an unmerged upstream commit, or draft release | The commit is not on upstream main, or the release is a draft | 2.3 |
| Tag moved after publication | The tag no longer equals the recorded commit | 2.3 |
| Downgrade to an older release | Strictly newer tag required, and the existing downgrade guard | 2.3 |
| Upgrade bundled with `standard-exceptions.json`, an alternate Mergify file or an alias change | Not exempt, because of a non-owned gate path | 2.3 |
| `.mergify.yml` edited outside an upgrade | Gate path, not exempt. Mergify evaluates protections with the base configuration | 2.2, rollout pilot |
| New config at `.github/mergify.yml` or `.mergify/config.yml` | Gate path, plus the native rule | 1.4, 2.2 |
| Rename, delete, re-mode or symlink a gate file, or remove it from the manifest | Per-path tree comparison over the union of both manifests; the snapshot reader rejects symlinks | 2.2 |
| Gate change hidden by being behind main | Head compared with both base and merge base; up to date at merge | 2.2 |
| Project workflow with `checks: write` runs candidate code | `pr-labels` conformance rejects the permission | 3.1 |
| Exact upgrade labelled low | Native rule: version or lock changes need at least normal | 1.4 |
| Missing upstream credential | Not exempt, so it fails closed to `risk:high` | 2.3 |

## Risks / Trade-offs

- [Mergify might evaluate a PR that changes `.mergify.yml` with that PR's own configuration] → Every Mergify-based protection, including today's, assumes the base configuration. The rollout pilot checks this live on a disposable pilot PR before the other repositories upgrade.
- [Upgrades that change workflows still need Elias] → This is accepted for safety (Decision 4). Keep workflows thin, and announce in CHANGELOG which releases are high.
- [The upstream App credential is missing in some adopters] → Those adopters fail closed: their upgrades need `risk:high`, as today. Installing the App on the upstream with Contents read is an owner setup step in the rollout.
- [A `pull_request_target` job holds `checks: write` while reading untrusted content] → It reads candidate objects only as data through the API and never checks out or runs them. This is the same pattern as the existing risk-floor job.
- [The label is the only classification for task PRs] → Gate content is still forced high, CI and `pr-labels` still apply, and a Task is created only through verified intake.
- [The red/neutral rule for the new context confuses agents] → Its summary names the changed gate paths and the two ways forward: a `risk:high` label with owner approval, or an exact `./dev upgrade`.

## Migration Plan

1. Implement in openspec-workflow (`implement/issue-M`). The PR changes gate paths in the source, so it is `risk:high` and Elias approves it once.
2. A separate rollout plan, not this change: publish a pre-release, then open `./dev upgrade <tag>` task PRs in the 6 adopters. They change `risk-floor.yml` and `.mergify.yml`, so they are `risk:high` and are the last approvals under the old rule. Before that, Elias installs each adopter's lifecycle App on `openspec-workflow` with Contents read.
3. Pilot in one repository first. Check that a `risk:normal` `.mergify.yml` edit is blocked, a normal project PR under `ci/` merges by itself, and a `task/` PR at `risk:low` queues without approval.
4. Rollback: `./dev upgrade` cannot downgrade. Revert the upgrade PR (which is `risk:high`) or publish a fixed release. The old policy fails toward requiring Elias, so it is a safe fallback.

## Open Questions

- Should each adopter's lifecycle App be installed on `openspec-workflow` with Contents read (recommended), or should another read credential be used? Until then the exemption is unavailable and upgrades stay `risk:high`. The code and the tests are the same either way.
