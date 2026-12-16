## Why

Two defects make healthy agent-opened PRs look broken or get stuck. First, `.github/workflows/pr-labels.yml` uses a per-PR concurrency group with `cancel-in-progress: true`. When an agent opens a PR and adds its risk label straight away, the `opened` and `labeled` runs start in the same second and GitHub cancels one of them. The commit then carries a cancelled `pr-labels` check, Mergify's `check-success = @github-actions/pr-labels` stays unmet, and nothing reruns it (#78; seen in member-project #46 and infrastructure-project #428). Second, `ci/risk-floor.mjs` publishes both `verified-issue-risk-low` and `verified-issue-risk-normal` on every phase PR and marks the one that does not match as `failure`. So every healthy risk:normal PR shows a red `verified-issue-risk-low` check (infrastructure-project #444 and #445), even though Mergify only evaluates the context that matches the PR's label.

## What Changes

- `pr-labels.yml` no longer declares a concurrency group, so GitHub never cancels a `pr-labels` run. The job is read-only and reads live PR state, so parallel runs are safe. Each event's run completes, and the latest one reflects the current labels.
- A test fails when a workflow whose job produces a check that `.mergify.yml` requires through `check-success` declares a concurrency group. A group can cancel an in-progress run or a replaced pending run. The test fails on v0.3.2's `pr-labels.yml`.
- `risk-floor` publishes a check that does not apply as `neutral` ("not applicable"), not `failure`. A context is `success` when the verified issue floor is at or below that level. It is `failure` when it applies but is not met, meaning the PR carries that risk label or the issue risk could not be verified. Otherwise it is `neutral`. A healthy risk:normal PR shows no red check, and a below-floor risk:low PR still shows a red `verified-issue-risk-low`.
- Mergify conditions are unchanged. `check-success` accepts only `success`, so a `neutral` context never authorizes a merge and the policy stays exactly as strict.
- A risk-floor test reproduces the red non-matching context: it expects `neutral` where v0.3.2 published `failure`.

## Capabilities

### New Capabilities

### Modified Capabilities

- `engineering-workflow`: adds requirements that required PR checks are never left cancelled by concurrent events, and that the recorded-risk contexts show a failure only when they apply.

## Impact

- `.github/workflows/pr-labels.yml`, `ci/risk-floor.mjs`, `ci/risk-floor.test.mjs` and `ci/label-policy.test.mjs`. All are workflow-owned and reach adopters with `./dev upgrade`.
- `CHANGELOG.md` gets an Unreleased entry; the owner publishes the release.
- No change to `.mergify.yml`, rulesets, permissions, triggers or runner selection.
