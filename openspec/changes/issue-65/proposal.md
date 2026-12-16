## Why

Issue #65 records six actual v0.2.2 adoption regressions in the member project, the education project, infrastructure-project, the business project and the benchmark project. Fix the demonstrated problems without adding a queue, service, custom labels or redundant classification state.

## What Changes

- Separate mutable PR-label verification from the expensive project CI; keep the six-name allowlist and live merge protections.
- Standardize required and nightly workflow, job and command names across adopters.
- Correct the archive API contract and preserve historical labels on every closed issue.
- Handle merged and superseded PRs explicitly; avoid the mutable label check aborting project tests.
- Provide deterministic intake for explicitly scoped, non-dispatchable native maintenance Tasks that can be closed by reviewed maintenance PRs.

## Capabilities

### New Capabilities

### Modified Capabilities

- engineering-workflow: independent lightweight label gate, portable adoption, maintenance task intake and historical label compatibility.

## Impact

Shared CI, existing GitHub Actions/Mergify, ruleset templates, intake, OpenSpec requirements, tests and adoption instructions. Preserve consumers' project CI, runners, native fields, review policy and legacy cutoff. No live consumer mutations. This plan is staged on a review branch because the connected owner identity cannot execute native worker intake and independent review.

## Additional standardization

- Shared runner selection via `vars.SHARED_CI_RUNNER` for private repositories, with GitHub-hosted Ubuntu as the default.
- Consolidate required project tests into one check; use a byte-identical workflow-owned merge policy and retain separate lightweight authorization gates.
- Add explicit file ownership and guarded versioned upgrades, a single main-health incident and native pin exclusion from dispatch.
