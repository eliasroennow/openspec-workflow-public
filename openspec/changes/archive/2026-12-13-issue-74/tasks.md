## 1. Fix risk-floor

- [x] 1.1 Add the pinned `actions/setup-node` step (same SHA and `node-version: '22'` as `lifecycle.yml`) to `.github/workflows/risk-floor.yml` after checkout and before `node ci/risk-floor.mjs`; verify with `git diff` that only that step is added and that `./dev check` passes.

## 2. Regression guard

- [x] 2.1 Add a test to `ci/label-policy.test.mjs` that fails when a shared workflow job runs `node`, `npm` or `npx` in a `run:` step without an earlier `actions/setup-node` step in the same job, or uses a setup-node SHA or Node version different from `lifecycle.yml`; verify it passes on the fixed workflows and fails on the unfixed `risk-floor.yml` and on fixtures for a missing step, a step after first use and a divergent pin.
- [x] 2.2 Confirm by running the new test against every workflow file in this repository that no other shared workflow has the defect, and record the result in the finishing PR.

## 3. Release notes and verification

- [x] 3.1 Add an unreleased CHANGELOG entry describing the risk-floor fix and the new guard; verify `./dev check` and `openspec validate --all --strict --no-interactive` pass.
