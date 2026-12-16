## Context

See proposal.md for the motivation. The current state is as follows.

- `.github/workflows/lifecycle.yml` runs `node ci/lifecycle.mjs reconcile` on 9 PR event types, 15 issue event types, `label`, `push` to the default branch, `workflow_dispatch` and a cron at `7,22,37,52 * * * *`. A workflow-level group `native-issue-lifecycle-${{ github.repository }}` with `cancel-in-progress: false` lets one run execute while one pending run waits; a newer pending run replaces the older one. The job uses `vars.SHARED_CI_RUNNER`, and GH_TOKEN is GITHUB_TOKEN.
- `reconcileAll` (`ci/lifecycle.mjs`) always sweeps everything. It lists the open phase PRs and marks each head `in_progress`, builds the Git context, lists all open `plan` and `implement` issues, reconciles each of them and then verifies every gate. Any item error throws at the end, so the job fails.
- `githubClient().api()` (`ci/issue-handoff.mjs`) throws `GitHub API <method> <path> failed: <status>` and drops the headers and body, so a rate-limit 403 looks the same as a permission 403.
- Mergify requires `check-success = @github-actions/verified-phase-handoff`. Only a `success` conclusion published by the GitHub Actions app authorizes a phase PR.

### Measured load

The following was measured on 2026-12-14 with `gh api repos/OWNER/benchmark-project/actions/workflows/lifecycle.yml/runs?created=2026-12-13T23:00:00Z..2026-12-13T23:59:59Z`. In the peak hour 170 runs were created: 155 `issues`, 12 `pull_request_target` and 3 `push`. 164 of them were cancelled as replaced pending runs and 6 full sweeps executed, taking 119 to 227 seconds each. The issue events were mostly intake bursts of about 7 events per new issue within about 20 seconds (typed, two field values, two labels, status, opened), spread over 31 distinct items. benchmark-project currently has P = 48 open plan issues, I = 26 open implementation issues and R = 18 open phase PRs. infrastructure-project peaked at 96 runs per hour and education-project at 82.

The current cost model is about `12 + 3P + 8I + 28R` requests per sweep. For benchmark-project that is `12 + 144 + 208 + 504 = 868`. Six sweeps cost about 5,200 requests and fourteen cost about 12,000, while GITHUB_TOKEN allows 1,000 per hour. This explains the 403s.

## Goals / Non-Goals

**Goals:**
- The busiest measured hour, replayed, uses under 25% of the lifecycle's read budget, and the replay test enforces this.
- An event run costs a bounded number of requests that does not grow with P, I or R.
- When a rate limit is reached anyway, gates end neutral at once, the job does not fail on that account, and the same job retries after the reset without the cron.
- No dropped changes: an event coalesced into another run is still reconciled.

**Non-Goals:**
- ETag or conditional-request caching, GraphQL batching, and caching across runs.
- Changing what makes a gate succeed, the gate's name or app identity, Mergify or rulesets, and claim, claim-next or intake.
- Live rollout to the six repositories and the burst trial. Both are follow-up work after merge (see Migration Plan).

## Decisions

### D1 Event types and coalescing (fewer runs)

The decisions are as follows.

- Remove `assigned` and `unassigned` from the issue triggers, because assignment never affects lifecycle state.
- Add `startsWith(github.head_ref, 'plan/') || startsWith(github.head_ref, 'implement/')` to the `pull_request_target` branch of the job `if`. Task and other PRs never carry a phase gate.
- Keep every other type. Issue `edited` changes the risk rationale. `typed`, `field_*` and labels change metadata. `closed`, `reopened`, `deleted` and `transferred` on non-phase issues can block or unblock a phase dependent.
- Move the concurrency group from the workflow to the `lifecycle` job, with the same name and `cancel-in-progress: false`. At workflow level, a run whose job is later skipped would still enter the group and could replace a real pending run.

Coalescing then works as follows: one run executes and at most one waits. Replaying the measured trace with that rule gives these numbers of executed runs (E), item reconciliations (N) and gate verifications (G):

| Run duration D | E | N | G |
| --- | --- | --- | --- |
| 20 s | 45 | 66 | 21 |
| 30 s | 35 | 61 | 19 |
| 45 s | 28 | 53 | 16 |

Executed runs rise from 6 to at most 45, but each run is short. Runner time at the peak is about 45 × 20 s = 15 minutes per hour, compared with 16 to 63 minutes per hour for today's sweeps.

Alternatives:
- Per-item concurrency groups. With them there is no coalescing across items, each run pays the fixed cost, and parallel runs race on shared items (plan and child).
- A debounce sleep. It holds a runner just to wait.

### D2 Scoped event runs with a native watermark (cheaper runs)

An `issues`, `pull_request_target` or `push` run determines its scope as follows.

1. **Watermark W.** The run reads `GET /repos/R/actions/workflows/lifecycle.yml/runs?status=success&per_page=20` with GITHUB_TOKEN (`actions: read`). W is the latest `run_started_at` minus a 5-second margin. Both timestamps are GitHub server time. The task 1.1 evidence shows event times and `updated_at` differing by at most 2 to 3 seconds, and a run reads its lists only after at least 10 seconds of setup. A wider margin makes every short run re-cover and re-verify the previous runs' items: the model test measured 51.6% of the read budget at 2 minutes (see Measured below). The rules below make only a pass that completed its whole scope conclude `success`. Cancelled, skipped and failed runs never count, and neither does a run that is still sleeping or retrying after a rate limit. When no successful run exists, or W is older than 24 hours, the run does a full sweep.
2. **Changed items.** The run collects changed items from four sources:
   - `GET /repos/R/issues?state=all&since=W&sort=updated&direction=asc&per_page=100`, which returns issues and PRs;
   - the event's own issue or PR number;
   - native field and type writes. These do not reliably move `updated_at` (evidence below), so the run also reads `GET /repos/R/issues/events?per_page=100`, newest first, until an event is older than W. It adds every issue with an `issue_field_added`, `issue_field_removed` or `issue_type_*` event since W.
   - coalesced PR pushes. `updated_at` on a head push is unproven, so the run reads `GET /repos/R/actions/workflows/lifecycle.yml/runs?event=pull_request_target&status=cancelled&created=>=W&per_page=100` with GITHUB_TOKEN. It adds the phase number of each `head_branch` (`plan/issue-N` or `implement/issue-N`). That cancelled run is exactly the PR event that was replaced. This costs one request and works whatever `updated_at` does, while comparing head SHAs with the last gate would cost one request per open PR.

   When either list exceeds 3 pages, or the events list does not reach back to W within 3 pages, the run does a full sweep.
3. **Neighbours.** For each changed issue whose `issue_dependencies_summary` shows `total_blocking > 0`, the run adds the open phase issues it blocks: a completion or reopening changes their eligibility. For each changed phase issue with `total_blocked_by > 0`, it adds its open phase blockers: a plan's gate verifies its child. This is one list request per non-zero direction and stays one hop deep.
4. **Gates.** The run reads the open phase PR list once. In-scope gates are the open phase PRs that are changed items, or whose `plan/issue-N` or `implement/issue-N` number is a changed or neighbour issue. They are marked `in_progress` before any item work, as today. Gates outside scope are untouched, because nothing they depend on changed since W.

`schedule`, `workflow_dispatch`, `label` and the in-job rate-limit retry run a full sweep: today's `reconcileAll` scope, made cheaper by D3. Label events stay full sweeps because a repository label edit changes every issue that carries the label without changing their `updated_at`. In the peak hour this happened 0 times. The cron becomes `37 */6 * * *`. It is now a backstop for missed webhooks and for dependency edits, which are not triggers. `.github/LIFECYCLE.md` keeps its instruction to dispatch manually after such edits.

Why nothing is lost: runs in the group execute one at a time. Every executed run with conclusion `success` covered `[W, its start)`. A replaced pending run's item was updated after the start of the run that was then executing, and the run that replaced it starts later. That later run reads from a W that is at or before the item's update.

Evidence from task 1.1 (read-only, all six repositories, 2026-12-14) shows which changes the since-list catches by itself:
- `updated_at` moves on status, type, label, close and `ready_for_review` changes.
- `updated_at` does not reliably move on native field writes. For example, education-project #580 was typed at 22:38:19 and got two `issue_field_added` events at 22:38:21, but `updated_at` stayed at 22:38:19; #562, #597 and #585 show the same.
- On a head push it is inconclusive. benchmark-project PR #196 was pushed at about 12:32:25 and has `updated_at` 12:32:44.
- Dependency edits do not move it, and stay with the sweep and manual dispatch.

The field and type events list and the cancelled-runs list cover the gaps.

Alternatives:
- A fixed look-back window. It needs `max run duration` of look-back and re-reconciles many items in every run.
- A state file or label to store W. That would be a separate state store, which AGENTS.md forbids.

### D3 Read cost cuts justified by the arithmetic

The two cuts are as follows.

- **Immutable Git objects from the trusted checkout.** `createGitHubContext` reads commits, trees and blobs by SHA. When the run's checkout (`github.workflow_sha`) has the object, the run serves it locally with `git cat-file`, in the same JSON shape as the API. This is content-addressed and therefore byte-identical, and the base SHA is still read live once from `git/ref/heads/<default>`. If main moved since the event, the missing objects come from the API. This saves about 6 requests per run.
- **Run-local read memo for `reconcile` only.** A GET for the same path is answered from memory until the next write in the run, and every write clears the memo. The following reads always go to the API: the re-read immediately before a write in `setOpenStatus` and `repairClosure`, the post-write readbacks, the final consistency re-reads in `relationships`, the fresh PR read in `verifyCurrentPR`, and `assertCurrentBase`. Claim, claim-next and intake do not use it. An item's reconciliation and its gate then share the issue, phase-PR, ref and relationship reads, which brings a gate to about 18 reads instead of about 27.

Alternative: ETag conditional requests, which the issue defers until measurement after this change shows a need. These two cuts are cheaper and do not need cross-run storage.

### D4 Read token from the repository's own App (more headroom)

When `vars.LIFECYCLE_APP_CLIENT_ID` is set, a step runs `actions/create-github-app-token` at the same pinned SHA as `fleet-drift.yml` (v3.3.0) with `client-id`, `secrets.LIFECYCLE_APP_PRIVATE_KEY`, `owner` and `repositories: <this repo>`, and with `permission-contents: read`, `permission-issues: read` and `permission-pull-requests: read`. The step has `continue-on-error: true`. Its token becomes `GH_READ_TOKEN`. `githubClient` sends GET and GraphQL through `GH_READ_TOKEN` when it is set, and through `GH_TOKEN` otherwise. POST and PATCH (check runs, status, closure) and the Actions runs read always use `GH_TOKEN`, which is GITHUB_TOKEN. The run logs which read identity it used and why: `app`, or `github-token (not configured)` or `github-token (mint failed)`. The mint failing does not stop the run, because a run that fails toward running is better than one that waits on a broken key.

The reasons for this split are as follows.
- Mergify requires `@github-actions/verified-phase-handoff`, so check runs must be written by GitHub Actions.
- Writes made by an App token trigger workflows. The lifecycle's own status writes would then start lifecycle runs, while GITHUB_TOKEN writes start none.
- Reads are about 90% of the requests.

The App should be installed only on its own repository, as the per-repository Canvas Apps already are (benchmark-project's events come from `benchmark-project[bot]`). Its 5,000 per hour are then not shared with other repositories. The logged `used` value shows any sharing with that repository's agents.

The two new names `LIFECYCLE_APP_CLIENT_ID` and `LIFECYCLE_APP_PRIVATE_KEY` are added to `ci/standard-vocabulary.mjs`, so the glossary and the conformance checks know them.

Alternative: run everything on the App token. This is rejected because of the Mergify identity and the self-triggering.

### D5 Rate-limit classification, neutral finish and retry (safety net)

`api()`, `list()` and the GraphQL calls keep the response headers and, for 403 and 429, the response message. They throw a `RateLimitError` in these cases:

- **Primary:** status 403 or 429 with `x-ratelimit-remaining: 0`. The reset time is `x-ratelimit-reset`.
- **Secondary:** status 403 or 429 with `retry-after`, or with GitHub's documented "secondary rate limit" message. The reset time is now plus `retry-after`, or at least 60 seconds.
- **GraphQL:** an `errors[].type` of `RATE_LIMITED`, using the reset time from the headers.
- **Reserve guard:** before starting another item, the run stops when either token's last seen `remaining` is below max(50, 5% of `limit`). The reserved budget lets it still finish its gates.

Every other non-OK response is a plain error with status, method, path and rate headers in the message, which today's code drops.

The outcomes of a pass are:

| Outcome | Gates in scope | Job | Counts as W? |
| --- | --- | --- | --- |
| Completed, all items valid | `success` or `failure` as verified | success | yes |
| Completed, some items fail invariants | that item's gate `failure`, `::error` annotation and job summary | success | yes |
| Rate limited | every gate this run marked `in_progress` becomes `neutral` at once, titled "Rate limited, try later", with the reset time | sleeps, then retries in the same job; success only if the retry completes | only after its retry pass succeeds |
| Incomplete (other 403, 5xx, network, context or enumeration failure; 404 or 410 of a single item counts as an item failure) | `failure` | failure | no |

A gate is never `success` unless verified in this pass. Gates the run had invalidated never keep an earlier green. If even the neutral PATCH fails, the gate stays `in_progress`, which never authorizes a merge.

The retry runs inside the single `lifecycle` job. The workflow standard (`assertStandardWorkflows` in `ci/workflow-standard.mjs`, enforced by pr-labels from the trusted base in all six repositories) requires exactly one job per standard workflow, so a separate `wait` or `retry` job cannot merge. The retry works as follows:
- After finishing its pending gates `neutral`, `ci/lifecycle.mjs` sleeps in-process until the reset plus 30 seconds. The longest wait is the 60-minute primary window, and the job's `timeout-minutes` is 75.
- It then runs the full-sweep retry in the same job and finishes the gates that pass verifies.
- While it sleeps or retries, the run is `in_progress`, so it never counts as the watermark.
- The run ends `success`, and becomes a watermark candidate, only if the retry completes.
- If the retry pass is rate-limited again, it finishes its gates neutral and fails the job. Two limits across one reset mean the budget model is wrong, and that must be visible.
- If the timeout or a runner loss ends the job, the run is failed or cancelled and never counts, so later runs re-cover the window.

Alternatives:
- Rely on the cron. It is unreliable, as measured.
- Dispatch `workflow_dispatch` immediately. It would hit the same budget, and its pending run can be replaced, which loses the window.
- An environment wait timer. It needs per-repository setup and is not available on every plan.
- Separate `wait` and `retry` jobs, the plan before this revision. They break the one-job workflow standard, so neither the implementation PR nor any upgrade PR could merge.

Accepted trade-off: after a limit, the sleeping job holds one shared runner and the lifecycle concurrency group for up to an hour. During that hour event runs wait as one pending run, and a newer pending run replaces it. This is rare by design. Any run in that window would hit the same limit anyway, and the watermark ensures the pending run still covers every change once it runs.

### D6 Watch it

Each run logs `GET /rate_limit` (free) at start and end for each token, with resource, limit, used, remaining and reset (ISO). It also logs its own count of requests per token and kind (read, write, GraphQL) and writes the same to `$GITHUB_STEP_SUMMARY`. The request-count model is a test harness. It wraps the fake GitHub in `ci/lifecycle.test.mjs` with a counter, builds a repository with P, I and R open items, and replays a recorded trace through the one-running/one-pending rule.

The trace is committed as anonymized JSON: offsets in seconds, event kind, item index and whether the item has a PR, with no titles. It is regenerated by the `gh api` query under Measured load.

### Arithmetic at the measured peak (D = 20 s, worst case of the table)

The first two tables are the planning estimate. The Measured subsection below gives the #83 model test's counts on the real code, which supersede them.

Per-unit costs (reads go to the read token):

| Unit | Read token | GITHUB_TOKEN |
| --- | --- | --- |
| Event run fixed: since-list, field/type events list, open phase PR list, base ref, statuses (no context reads, D3) | 5 | 2 (watermark, cancelled PR runs) |
| Item reconciliation with memo, incl. neighbour list, × 1.3 for re-reading own writes next run | 6.5 | about 0.6 status writes |
| Gate verification with memo; GraphQL closing references are a separate budget | 18 | 2 check-run writes |

Totals per hour (budgets: App 5,000/h, GITHUB_TOKEN 1,000/h):

| Case | Read token | GITHUB_TOKEN |
| --- | --- | --- |
| Peak hour, D = 20 s | 45×5 + 66×6.5 + 21×18 = 225 + 429 + 378 = **1,032 = 20.6% of 5,000** | 90 + 42 + ~40 = **172 = 17.2% of 1,000** |
| Peak hour, D = 30 s | 175 + 397 + 342 = **914 = 18.3%** | |
| Without D3 (fixed 11 with API context reads; item 7.8 and gate 27 without memo) | 495 + 515 + 567 = 1,577 = 32% | |
| Full sweep, benchmark-project, with D3: 6 + 3·48 + 7·26 + 18·18 | **656 = 13%** | ~40 |
| Schedule cost: every 15 minutes before, every 6 hours now | 4 sweeps/h = 2,600 before; 656 / 6 ≈ 110 per hour now | |
| Worst coincidence: peak hour plus one full sweep (no sweep ran in the measured hour) | 1,688 = 34% | |
| GITHUB_TOKEN-only fallback, benchmark-project peak | 1,032 + 172 = 1,204 = **120% of 1,000** | |

Without D3 the peak misses the target, so D3 is required. The worst coincidence is still 3× below the limit, and the model test reports it separately. The GITHUB_TOKEN-only fallback would hit the limit at the benchmark-project peak. The fallback meets 25% only up to about 35 created events per hour. infrastructure-project (96, about 68%) and education-project (82, about 58%) stay under the limit but miss the target. All six repositories therefore configure their own App in the rollout, and the fallback serves new and quiet adopters.

### Measured by the model test (#83 builder, real code, 170-run peak replay, D = 20 s)

| Watermark margin | Read token (of 5,000) | GITHUB_TOKEN (of 1,000) |
| --- | --- | --- |
| 2 minutes (before this revision) | 51.6% | 22.0% |
| 60 seconds | 40.5% | |
| 30 seconds | 33.2% | |
| 10 seconds | 25.5% | |
| **5 seconds (chosen)** | **23.4% (about 1,170)** | **14.6% (about 146)** |
| 0 seconds | 21.8% | |

With a 0-second margin the model matches the estimate above, and a full sweep measures 667 reads against the estimated 656. With the chosen 5-second margin:
- the peak plus one full sweep is 1,835 reads, or 37%;
- the GITHUB_TOKEN-only fallback is about 1,170 + 146 = 1,316, or 132% of 1,000;
- the fallback meets 25% only up to about 32 created events per hour;
- infrastructure-project (96 events per hour) lands at about 74% and education-project (82) at about 63%.

The App rollout therefore stays required.

The model test asserts:
- the replayed peak (D = 20 s) uses under 1,250 read-token requests (25% of 5,000) and under 250 GITHUB_TOKEN requests;
- the peak plus one full sweep uses under 2,000 (40%);
- one event run on one item costs the same number of requests for (P, I, R) = (5, 5, 2) and (200, 200, 40).

## Risks / Trade-offs

- [A wrong watermark could skip an item, leaving a stale gate] → Only `success` runs count, and only completed passes succeed. There is a 5-second overlap (measured timestamp skew is at most 2 to 3 seconds), a 24-hour and 3-page fallback to a full sweep, the event item is always included, the `updated_at` behaviour is verified first, the 6-hour sweep remains, and tests cover replaced, cancelled, skipped, failed and rate-limited predecessors.
- [The job-level `if` and concurrency could behave differently from the documentation for skipped jobs] → The burst trial in the rollout checks it. If a skipped run still replaced a pending run, the watermark keeps the item, so the only effect is a delay until the next run.
- [Item failures no longer make the job red] → The gate still fails closed. The error appears as an annotation and in the job summary. Pass-level failures are still red. This is required so that one invalid issue cannot stall scoped runs or force full sweeps.
- [The read memo could weaken a freshness check] → Pre-write, post-write and final consistency reads are always fresh, and a test asserts that a stale memo entry cannot authorize a write or a gate.
- [The App private key is readable by same-repository branch workflows] → It is the repository's own App, which that repository's agents already hold. The minted token is read-only and limited to the repository. A default-branch-only environment is optional hardening and is documented, not required.
- [After a limit, the `lifecycle` job holds a shared runner and the concurrency group while it sleeps, for up to an hour] → This only happens after a limit, which is designed to be rare. Runs in that window would be limited too. The job has a 75-minute timeout, and the watermark keeps every change for the pending run.

## Migration Plan

1. Implement and release through the normal implementation PR. All touched files are workflow-owned, so adopters get them with `./dev upgrade VERSION`. The protected-path human review applies.
2. Rollout is follow-up work, scoped separately after merge. Publish the release. In each of infrastructure-project, education-project, benchmark-project, member-project, business-project and the profile project:
   - run `./dev upgrade --check VERSION` and then `./dev upgrade VERSION`;
   - set `LIFECYCLE_APP_CLIENT_ID` and `LIFECYCLE_APP_PRIVATE_KEY` for that repository's own App;
   - confirm a run logs `read identity: app`.
3. Burst trial in benchmark-project: one intake burst plus a PR open with labels. It must show no red gate, a watermark-scoped log, and peak-hour usage under 25% in the logged rate headers.
4. Rollback: `./dev upgrade` back to the previous release. Removing the App variable alone falls back to GITHUB_TOKEN.
