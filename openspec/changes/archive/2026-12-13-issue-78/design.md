## Context

See proposal.md for the two defects. `pr-labels.yml` runs on `pull_request` events and checks out base code. It needs read permissions only, and `ci/pr-label-check.mjs` reads the live PR, issue and labels, so its verdict does not depend on the event payload. `ci/risk-floor.mjs` creates both risk check runs as `in_progress` before it reads anything, then completes them. Mergify reads `check-success = @github-actions/verified-issue-risk-<level>` only inside the `and` branch for the matching `risk:<level>` label. GitHub evaluates a check context by its latest run for a commit.

## Goals / Non-Goals

**Goals:**
- No cancelled `pr-labels` run on any PR, whatever the event timing.
- No red risk context on a healthy PR, with merge authorization exactly as strict as before.
- A regression test for each defect that fails on v0.3.2.

**Non-Goals:**
- No `.mergify.yml` or ruleset change.
- No automatic rerun bot or new workflow.
- No change to `risk-floor.yml` concurrency. It is not a required context itself, and with `cancel-in-progress: false` the last event's run always executes and republishes the API contexts.

## Decisions

- **Remove `concurrency` from `pr-labels.yml`; do not switch it to `cancel-in-progress: false`.** With `cancel-in-progress: false` GitHub still cancels a pending run when a newer one joins the group, so three quick events can still leave a cancelled run. Without a group nothing is cancelled. The job is read-only, idempotent and short, so overlapping runs cost only runner time. Considered alternatives: a rerun-on-cancel workflow (adds tooling and needs Actions write) and a `workflow_run` wrapper (more moving parts). Both were rejected.
- **Residual ordering.** Two overlapping runs could finish out of order. Each reads live state seconds after it starts, so both see the label that was applied at creation. A later label change triggers a fresh run. Mergify separately checks live labels for risk and hold, so a stale `pr-labels` result cannot loosen the risk policy.
- **Concurrency guard in `ci/label-policy.test.mjs`.** The test reads the required contexts from the `check-success = @github-actions/<name>` lines in `.mergify.yml`. It maps each context to the workflow whose job `name:` produces it and fails if that workflow declares `concurrency` at the workflow or job level. It uses the same file scope as the #74 guard: every workflow in the source repository, and only the workflow-owned files in adopters. Contexts published through the API (`verified-*`) have no producing job and are skipped. Before the fix, `pr-labels.yml` makes the test fail.
- **Risk context conclusions.** For level L in [low, normal], with verified floor F (or none) and PR risk label P:
  - success if F is verified and F ≤ L;
  - else failure if F is unverified or P = risk:L;
  - else neutral.
  `neutral` is a valid completed conclusion that GitHub shows grey, and Mergify's `check-success` does not accept it. The output title says "Not applicable to this PR's risk label" and keeps the reason in the summary. Considered alternative: not creating the non-applicable run. Rejected because the run is created as `in_progress` before verification, which invalidates a stale earlier success when labels change. Keeping both contexts and completing the non-applicable one as neutral preserves that invalidation.
- **Tests.** Update the existing matrix in `ci/risk-floor.test.mjs` to the new conclusions, then add cases: risk:normal PR with normal floor gives [neutral, success]; risk:low PR with normal floor gives [failure, success]; risk:high gives [neutral, neutral]; unverifiable gives [failure, failure]. The first case fails on v0.3.2's `risk-floor.mjs`.

## Risks / Trade-offs

- [A neutral context could be read as "passed" by a person] → the title says it does not apply, and Mergify ignores it.
- [More parallel `pr-labels` runs per PR] → they are short and read-only. Agents also create PRs with the label in one call.
- [Adopters keep the old behaviour until upgrade] → patch release through `./dev upgrade`.

## Migration Plan

Merge, the owner releases the patch, and adopters upgrade. Rollback is a revert. Neither change alters authorization, so a rollback only brings back the red context and the cancellation race.
