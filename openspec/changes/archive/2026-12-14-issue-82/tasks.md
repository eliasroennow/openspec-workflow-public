## 1. Preconditions

- [x] 1.1 Record the read-only task 1.1 evidence from 2026-12-14 in the implementation PR. Include the per-repository event-time versus `updated_at` table for status, type, label, close, `ready_for_review`, `issue_field_*` and head pushes, plus the education-project #580/#562/#597/#585 field examples and the benchmark-project PR #196 push. Verify that the PR description lists each event type with its result: moves, does not reliably move, or inconclusive.

## 2. Rate-limit-aware GitHub client

- [x] 2.1 In `ci/issue-handoff.mjs` `githubClient`, keep the response headers, and the message for 403 and 429. Throw a `RateLimitError` (kind primary, secondary or graphql, with `resetAt`) per design D5. Put status, method, path and `x-ratelimit-*` into every other error. Verify with new tests for: 403 with remaining 0, 429, 403 with `retry-after`, 403 with the secondary message, GraphQL `RATE_LIMITED`, and a plain 403 that stays a non-rate-limit error.
- [x] 2.2 Add an optional read token. GET and GraphQL use `GH_READ_TOKEN` when it is set, and POST and PATCH always use `GH_TOKEN`. Record the last rate values per token and count requests per token and kind (read, write, GraphQL). Verify with a test that asserts which token each method used and that writes never use the read token.
- [x] 2.3 Add the reserve guard: stop before the next item when a token's last `remaining` is below max(50, 5% of `limit`). Add logging of `GET /rate_limit` at the start and end of a run, plus a step-summary line. Verify with a test where the reserve is reached mid-run and the pass stops as rate-limited.

## 3. Cheaper reconciliation

- [x] 3.1 Serve commit, tree and blob reads by SHA from the local trusted checkout in `createGitHubContext` when the object exists locally, in the API's JSON shape, with an API fallback (design D3). Verify with a test that local and API context agree on active, archived and missing artifact states for one fixture tree, and that a missing local object falls back to the API.
- [x] 3.2 Add the run-local read memo for `reconcile` only. Every write clears it. Make the pre-write re-reads in `setOpenStatus` and `repairClosure`, the final re-reads in `relationships`, the fresh PR read in `verifyCurrentPR` and `assertCurrentBase` always fresh. Verify with tests that a change injected between memoized reads still blocks a status write and a gate `success`, and that claim and intake paths make no memoized reads.

## 4. Scoped event runs

- [x] 4.1 Implement the watermark: read the latest `success` lifecycle runs with GITHUB_TOKEN, W = max `run_started_at` minus 5 seconds, and fall back to a full sweep when there is no successful run or W is older than 24 hours. Verify with tests where predecessors are cancelled, skipped, failed, rate-limited still in progress (sleeping or retrying), retry limited again (`failure`), timed out (`cancelled`) and successful.
- [x] 4.2 Implement scope selection per design D2: since-list, the `issues/events` field and type list read back to W, the cancelled `pull_request_target` lifecycle runs since W mapped from `head_branch` (more than 3 pages, or an events list that does not reach W, means a full sweep), the event item, one-hop neighbours only when the dependency summary counts are non-zero, and in-scope gates marked `in_progress` before item work. Verify with tests showing that a plan's closure refreshes its blocked implementation, a child's change refreshes its plan's PR gate, a pending run replaced by a later run still reconciles its item, a field write that leaves `updated_at` unchanged is still reconciled, and a replaced `synchronize` run's PR gate is still refreshed.
- [x] 4.3 Keep full sweeps for `schedule`, `workflow_dispatch`, `label` and the in-job retry. Make item invariant failures (and 404 or 410 of a single item) fail closed on their own gate with an `::error` annotation and a summary entry while the job succeeds. Make pass-level failures fail the job with failed in-scope gates. Verify with updated existing `reconcileAll` tests and a new test where one invalid item does not stop the other gates.

## 5. Neutral finish and retry

- [x] 5.1 On `RateLimitError` or the reserve guard, stop the pass and finish every gate this run marked `in_progress` as `neutral` ("Rate limited, try later", with the reset time). Then sleep in-process until the reset plus 30 seconds (an injectable clock and sleep in tests) and run the full-sweep retry in the same process. Exit 0 when the retry completes. When the retry is rate-limited again, finish its gates neutral and exit non-zero. Verify with tests that the neutral finish happens before the sleep, that the retry refreshes the neutral gates, that a second limit exits non-zero, and that no gate is ever `success` or keeps an earlier green after a limit, that a plain 403 gives `failure` and a non-zero exit, and that a failed neutral PATCH leaves the gate `in_progress`.
- [x] 5.2 Update `.github/workflows/lifecycle.yml`:
  - remove `assigned` and `unassigned`;
  - add the phase-head filter for `pull_request_target`;
  - move the concurrency group to the `lifecycle` job;
  - change the cron to `37 */6 * * *`;
  - add `actions: read`;
  - add the optional `create-github-app-token` step (same pin as `fleet-drift.yml`, read-only permissions, this repository only, `continue-on-error`) feeding `GH_READ_TOKEN`;
  - set `timeout-minutes: 75` on the job;
  - keep exactly one job.

  `ci/workflow-standard.mjs` stays unchanged.

  Verify with `ci/label-policy.test.mjs` assertions for these shapes and with the existing Node-pin, runner, concurrency and one-job (`assertStandardWorkflows`) conformance tests passing.
- [x] 5.3 Add `LIFECYCLE_APP_CLIENT_ID` and `LIFECYCLE_APP_PRIVATE_KEY` to `ci/standard-vocabulary.mjs` and regenerate `GLOSSARY.md`. Verify that the glossary test and `./dev check` pass.

## 6. Request-count model

- [x] 6.1 Commit the anonymized benchmark-project peak-hour trace (170 runs, 2026-12-13 23:00–24:00Z: offsets, event kind, item index, has-PR) as a test fixture. Add a model test that replays it with one running and one pending run (pending replaced) at D = 20 s against a counting fake repository with P = 48, I = 26 and R = 18. Assert under 1,250 read-token requests and under 250 GITHUB_TOKEN requests, and assert the peak plus one full sweep under 2,000. Verify that the test fails when the memo or the local object reads are disabled.
- [x] 6.2 Add the invariance test: one event run on one changed item makes an identical request count for (P, I, R) = (5, 5, 2) and (200, 200, 40). Verify that it passes now and fails against a full-sweep event run.

## 7. Documentation and integration

- [x] 7.1 Update `.github/LIFECYCLE.md` (scoped runs, 6-hour backstop, neutral and retry semantics, item failures as annotations), `.github/ONBOARDING.md` (optional per-repository App: variable, secret, read-only token, own-repository installation, fallback) and add an Unreleased `CHANGELOG.md` entry. Verify that `./dev check` and `openspec validate --all --strict --no-interactive` pass.

## Workflow follow-up

- Archive with the pinned `openspec archive issue-82 --yes` in the implementation PR.
- Separate rollout after merge:
  - publish the release;
  - in infrastructure-project, education-project, benchmark-project, member-project, business-project and the profile project, run `./dev upgrade --check VERSION` and then `./dev upgrade VERSION`, and configure that repository's own App;
  - run one burst trial in benchmark-project that shows no red gate and logged usage under 25%.
