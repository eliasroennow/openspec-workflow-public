# Design

## Context

See proposal.md - Why. Current state on main (`f1bec98`):

- `.mergify.yml` "Merge-gate content is verified or high" accepts `check-success = @github-actions/verified-merge-gate` or `risk:high` + approval. Mergify cannot tell which workflow or branch published the context, so the check alone protects every gate path (finding 1).
- `.mergify.yml` "Workflow and Mergify changes need risk:high" is the only rule no check can satisfy. Its `if` covers `^\.github/workflows/` and `^(\.mergify/|\.github/mergify\.ya?ml$)`, which misses `.mergify.yml` and `.mergify.yaml` (finding 3). The gate code and `workflow-ownership.json` are not in it (finding 1).
- `ci/merge-gate.mjs` `verifyExactUpgrade` (~144-150) checks that the tag differs from the base tag and that `compare/<commit>...main` is `ahead` or `identical`. Both a re-tagged older main commit and a side commit of a merged PR pass (finding 2). `ci/standard-conformance.mjs` ~63-66 compares version numbers only.
- The trusted verifiers run default-branch code. `ci/risk-floor.mjs` publishes `verified-merge-gate` and `verified-issue-risk-*`; `ci/lifecycle.mjs` publishes `verified-phase-handoff`. A PR that edits them does not change the decision on itself, but weakens every later PR once merged.
- `ci/ruleset-template.test.mjs` already parses `.mergify.yml` structurally (`parseMergify`, `assertOwnerOnlyForHigh`), and `ci/merge-gate.test.mjs` has an in-memory Git and a fake upstream API.

## Goals / Non-Goals

**Goals:**

- No check result, faked or real, lets a PR that changes gate code, the ownership manifest or any Mergify configuration merge without `risk:high` and Elias's approval.
- An exact upgrade only moves forward along reviewed upstream main history.
- Both bypasses are reproduced in tests.

**Non-Goals:**

- A dedicated App whose check source Mergify can pin (option B, #96).
- Protecting other gate paths (`standard-exceptions.json`, `fleet-enrollment.json`, the skills alias, the managed block, release records) with a check-proof rule. They stay protected by `verified-merge-gate` as today; #96 hardens that check for all of them.
- Changing `ci/standard-conformance.mjs`. Its version-number check stays as an extra guard; history is now checked by the gate itself.
- A release, rollout or any live change.

## Decisions

### 1. Extend the existing check-proof rule instead of adding a second one

The rule "Workflow and Mergify changes need risk:high" becomes "Gate code, workflow and Mergify changes need Elias". Its success conditions stay exactly `label = risk:high` and `approved-reviews-by = eliasroennow`, with no `check-*` condition. Its `if` becomes `base = main` plus an `or` of:

- `files ~= ^\.github/workflows/` (unchanged);
- `files ~= ^(\.mergify(\.ya?ml)?$|\.mergify/|\.github/mergify\.ya?ml$)`, which matches every name in `mergifyPaths` of `ci/merge-gate.mjs` (`.mergify.yml`, `.mergify.yaml`, `.mergify`, `.mergify/config.yml`, `.mergify/config.yaml`, `.github/mergify.yml`, `.github/mergify.yaml`);
- `files = workflow-ownership.json`;
- one `files = <path>` per gate code file (Decision 2), exact matches, no folder regex.

Requiring `risk:high` together with the approval keeps the invariant that Elias is asked only through `risk:high` (`assertOwnerOnlyForHigh`). Alternative: a separate rule with only `approved-reviews-by`. Rejected: two rules with overlapping conditions are harder to read, and an approval without `risk:high` would break the "only High asks Elias" rule.

### 2. Gate code is the static import closure of the trusted publishers

Gate code is every `ci/*.mjs` module reached from `ci/risk-floor.mjs` and `ci/lifecycle.mjs` through relative `import`/`export ... from` statements and literal dynamic `import('./x.mjs')` calls (`ci/upgrade.mjs` uses two). On main this is 16 files: `ci/git-snapshot.mjs`, `ci/issue-handoff.mjs`, `ci/issue-intake.mjs`, `ci/issue-metadata.mjs`, `ci/label-policy.mjs`, `ci/lifecycle.mjs`, `ci/merge-gate.mjs`, `ci/onboarding.mjs`, `ci/required-checks.mjs`, `ci/risk-floor.mjs`, `ci/risk-labels.mjs`, `ci/standard-conformance.mjs`, `ci/standard-exceptions.mjs`, `ci/standard-vocabulary.mjs`, `ci/upgrade.mjs`, `ci/workflow-standard.mjs`.

A test in `ci/ruleset-template.test.mjs` computes this closure from the files on disk and requires that the set of `files = ci/...` conditions in the rule equals it exactly. It also fails if a gate module calls `import(` with anything but a literal relative specifier, so the closure cannot be bypassed silently.

Alternatives:

- Only `ci/merge-gate.mjs` and `ci/risk-floor.mjs`. Rejected: a weakened helper (for example `upstreamRepository` in `ci/standard-vocabulary.mjs`, or `ci/git-snapshot.mjs` returning equal entries) changes the decision just as well.
- `files ~= ^ci/`. Rejected: #91 made project files under `ci/` ordinary in adopters, and the existing test forbids folder regexes.

### 3. The upgrade must be strictly ahead and on main's first-parent line

In `verifyExactUpgrade`, after the tag, release and lock checks:

- Read the base release commit from the base `.openspec-workflow-version` (already parsed as `previous`). Call `GET /repos/<upstream>/compare/<previous.commit>...<commit>?per_page=1` and require `status === 'ahead'`. `identical`, `behind` and `diverged` are refused, so a re-tag of the installed commit or of an older commit fails.
- Replace the `compare/<commit>...main` check with a first-parent walk. Read `GET /repos/<upstream>/commits?sha=main&per_page=100&page=N` for N = 1..10. The first listed commit is main's tip. Keep every listed commit's `parents` in a map and follow `parents[0]` from the tip as far as the map allows after each page. Accept when the walk reaches the release commit. Refuse when the walk reaches a commit without parents, when the pages run out, or after 10 pages (1,000 commits).
- Any read error throws, and the existing `catch` in `evaluateMergeGate` turns it into "not exempt" (fails closed).

The list API is not guaranteed to be in topological order, so the walk follows parent pointers rather than list positions. Upstream merges with `merge_method: merge`, so every reviewed PR adds one first-parent merge commit, and a release is tagged on such a commit. A side commit of a merged PR is reachable only through `parents[1]` and is never on the walk.

Alternatives: one `GET /commits/<sha>` per first-parent step (up to 1,000 calls; rejected for cost), GraphQL `history` (no first-parent option either).

### 4. Tests reproduce both bypasses

- `ci/ruleset-template.test.mjs`: a small evaluator for the `if` conditions the policy uses (`base = main`, `files = x`, `files ~= re`, `or`). For each gate code file, `workflow-ownership.json` and every name in `mergifyPaths`, a PR to `main` that changes only that file must hit at least one protection whose success conditions include `approved-reviews-by = eliasroennow` and contain no `check-*` condition. This is the structural form of "a fake check from another branch is irrelevant". The same evaluator shows that `ci/fallback-policy.json`, `README.md` and `ci/merge-gate.test.mjs` hit no such protection. Mutations of the live file (one gate path removed, `.mergify.yml` dropped from the regex, a `check-success` arm added) must fail.
- `ci/merge-gate.test.mjs`: the fake upstream serves the compare between the base and release commits and a paginated commit list with parents. New cases: an older main commit re-tagged as a higher version (`behind`), the installed commit re-tagged (`identical`), a diverged commit, a side commit of a merged PR (compare `ahead`, but only a second parent on main), a release commit beyond the page limit, and an unreadable commit list. All are not exempt. The existing exact-upgrade case stays success with the release commit on the first-parent line, including on page 2.

### 5. Wording

The gate's failure text (`mergeGateOutput`) and the docs that describe the exemption say "an exact `./dev upgrade` to a published release that changes no workflow file, no Mergify configuration and no gate code".

## Risks / Trade-offs

- [Most adopter upgrades now need Elias] Nearly every release changes at least one of the 16 gate modules, so most `./dev upgrade` PRs become `risk:high` until #96 lands. → This is Elias's choice for option A ("includes an upgrade that changes them"). The CHANGELOG says it plainly, and the set is exact, so upgrades that change only docs, skills, templates or tests still merge by themselves.
- [Other gate paths still depend on the check] `standard-exceptions.json`, `fleet-enrollment.json`, the skills alias, the managed block and release records stay behind `verified-merge-gate` only. → Out of scope here; #96 pins the check source for all of them.
- [A new gate module is forgotten] → The closure test fails CI until the Mergify rule names it.
- [A rename or delete of a gate file] Mergify's `files` lists the changed paths of the PR. A rename that removes a gate file also changes the importing gate module or leaves a broken import, and the manifest lists the path. → Covered by the importing module's entry and by `verified-merge-gate`.
- [Old release far behind main] A release more than 1,000 first-parent commits behind main is refused. → Fails closed to `risk:high`; adopters normally upgrade to a recent release.
- [Main moves during the walk] Pages can shift. → The walk follows parent pointers; at worst it refuses and the PR needs `risk:high`.

## Migration Plan

- The implementation PR changes `.mergify.yml` and the gate, so it is `risk:high` and Elias approves it once. Mergify evaluates it with the base configuration.
- Adopters receive the rule through the next release. That upgrade changes `.mergify.yml`, so it needs `risk:high` under both the old and the new rule.
- Rollback: revert the implementation PR (also `risk:high`).
