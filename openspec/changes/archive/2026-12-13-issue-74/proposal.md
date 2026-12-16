## Why

`.github/workflows/risk-floor.yml` runs `node ci/risk-floor.mjs` without setting up Node. Every standard job uses the shared runner expression, and those runners have no system Node, so the job exits 127 (`node: command not found`) on every PR and issue event. The `verified-issue-risk-*` result is never published, and every risk:low/risk:normal phase PR in the six adopting repositories blocks at Mergify's recorded-risk protection and needs a human review it should not need.

## What Changes

- `risk-floor.yml` gets the same pinned `actions/setup-node` step (same action SHA, same `node-version: '22'`) that `lifecycle.yml` already uses, placed before `node ci/risk-floor.mjs`.
- A workflow test, run by `./dev check`, fails when a shared workflow job runs `node`, `npm` or `npx` in a `run:` step without an earlier pinned `actions/setup-node` step in the same job, or when a setup-node step deviates from the shared pinned action SHA and Node version.
- All other shared workflows were checked (`check`, `nightly`, `labels`, `lifecycle`, `main-health`, `pr-labels`, `fleet-drift`): each already sets up Node before its first `node`/`npm` use, so `risk-floor.yml` is the only defective file. The test still covers all of them.
- Delivered as a patch release that adopters take with `./dev upgrade` (the release itself is the owner's step).

## Capabilities

### New Capabilities

### Modified Capabilities

- `engineering-workflow`: adds a requirement that every shared workflow job provisions the pinned Node runtime itself before running Node tooling, verified by the required check.

## Impact

- `.github/workflows/risk-floor.yml` (workflow-owned; reaches adopters on upgrade).
- `ci/label-policy.test.mjs` (workflow-owned test that already reads every workflow file), so the guard also runs in adopters' `./dev check` against their copies of the shared workflows.
- No change to `ci/risk-floor.mjs`, permissions, triggers, runner selection or Mergify policy. No new dependency.
