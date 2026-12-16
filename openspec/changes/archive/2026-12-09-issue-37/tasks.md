# Tasks

## 1. Native lifecycle and work selection

- [x] 1.1 Verify the current native issue status, dependency and PR-link APIs and the repository's actual status/permission behavior; document supported states and API/preview limits.
- [x] 1.2 Implement and document the deterministic selection, branch claim, status transition, correct PR closure and recovery contract using native GitHub state.

## 2. Native dependencies and trusted reconciliation

- [x] 2.1 Extend the shared phase/handoff verification for all native blockers, actual managed prerequisite merges, multiple blockers, repository-qualified identity, canceled/reopened/manual closure and unsupported dependencies; preserve the unique source plan.
- [x] 2.2 Implement the minimal trusted idempotent reconciliation entry point, native event/manual/recovery triggers and verified status transitions; use current state, safe permissions and visible failures.
- [x] 2.3 Enforce current phase eligibility at merge authorization and refresh it when dependencies change, preserving the stable technical check, risk-floor, protected-path approval and Mergify policy. Document asynchronous event limits and the native ruleset prerequisite.

## 3. Verification and delivery

- [x] 3.1 Add focused tests for normal lifecycle, multiple dependencies, invalid/manual/canceled blockers, duplicate claims, reopened prerequisites, stale status, repeated/out-of-order/missed events, API failures, and status/merge-gate recovery.
- [x] 3.2 Update the shared templates, agent guidance and adoption checklist with native dependency examples, lifecycle and recovery instructions, and an actual-pilot checklist. Run available native API/pilot verification in an authorized environment and record any remaining external prerequisites without claiming unverified guarantees.
- [x] 3.3 Run all repository and native OpenSpec checks, complete the approved tasks with evidence, archive via the pinned official CLI, and submit the finishing implementation PR for independent review.
