## 1. pr-labels never cancelled

- [x] 1.1 Add a test to `ci/label-policy.test.mjs` that fails when a workflow producing a `.mergify.yml` `check-success` context declares a workflow- or job-level `concurrency`; verify it fails on the current `pr-labels.yml` and on a fixture adding concurrency to `check.yml`, and replace the existing `group: openspec-pr-labels-` assertion with an assertion that `pr-labels.yml` declares no concurrency.
- [x] 1.2 Remove the `concurrency` block from `.github/workflows/pr-labels.yml`; verify the new test passes and `./dev check` passes.

## 2. Risk contexts red only when they apply

- [x] 2.1 Update `ci/risk-floor.test.mjs`: the risk matrix expects neutral for non-applicable unmet contexts, and new cases cover risk:normal PR with normal floor [neutral, success], risk:low PR with normal floor [failure, success], risk:high [neutral, neutral] and unverifiable [failure, failure]; verify the risk:normal case fails against the current `ci/risk-floor.mjs`.
- [x] 2.2 Change `ci/risk-floor.mjs` to publish success / failure / neutral as designed, with a "not applicable" title for neutral; verify `node --test ci/risk-floor.test.mjs` passes and `.mergify.yml` is unchanged (`git diff --exit-code .mergify.yml`).

## 3. Release notes and verification

- [x] 3.1 Add an Unreleased CHANGELOG entry for both fixes; verify `./dev check` and `openspec validate --all --strict --no-interactive` pass.
