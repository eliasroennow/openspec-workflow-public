# Design

## Context

The current workflow has two issues per change, deterministic `plan/issue-N` and `implement/issue-M` branches, native issue dependencies, the stable `check` job, and optional Mergify risk protections. PR #36 automatically merged, #34 closed as completed and became Done, and #35's dependency resolved. PR #38 merged and #35 likewise closed as completed/Done. The intermediate issue statuses stayed Backlog. The native ruleset baseline now exists but is not active. The shared workflow must not mistake a valid committed configuration for enforcement.

GitHub's native issue status API supports Backlog, Todo, In progress, In review and Done, including automatic transitions for properly linked PRs and closure. GitHub provides native issue dependency read/write endpoints and current CLI dependency flags. The planning/implementation agents may use the existing server App installation identity; this chat connection does not itself expose status/dependency writes.

## Goals / Non-Goals

**Goals**

- Native issue statuses and relationships are the only persisted lifecycle and dependency state.
- A claim has one owner; a retry resumes existing work rather than creating duplicate artifacts.
- A merged planning PR, actual completed blockers, and an active approved plan jointly determine implementation eligibility.
- Correct status transitions are observable, repeatable and repairable; neither a stale status nor a stale check is sufficient authorization to dispatch or merge.
- Keep one technical CI entry point, official OpenSpec, native closure, the established risk policy and native ruleset enforcement.

**Non-Goals**

- Building a new orchestration service, project board synchronization database, dependency scheduler or risk approval system.
- Replacing Agent Canvas. A small GitHub-side action should work before Agent Canvas is configured.
- Broadening credentials, silently changing live ruleset settings, automatically approving risk, or claiming guarantees GitHub's asynchronous APIs cannot provide.

## Decisions

### Native lifecycle

| State | Meaning and transition |
| --- | --- |
| Backlog | Unselected plan or an unclaimed implementation whose handoff is not yet eligible |
| Todo | Owner-selected planning candidate or eligible implementation with all verified prerequisites; still subject to claim-time checks |
| In progress | The exact remote phase branch has been reserved, and the worker has verified its claim |
| In review | The matching PR is ready for review, not a draft |
| Done | The matching finishing PR actually merged to the default branch and GitHub closed the issue as completed |

An explicit owner instruction to pick up a planning issue can authorize its Todo transition; the dispatcher never sweeps arbitrary Backlog plans. Creation of an implementation issue leaves it blocked by its own planning issue. On a verified completed planning handoff, the unclaimed implementation advances to Todo without another manual status change. Do not copy planning risk approval to implementation.

Prefer native PR-link/status and closing-keyword automation. Verify both issue state and native status after the transition. When GitHub does not advance an open issue automatically, use its native issue status API (`PATCH` with `status`) from an authorized trusted actor, then read the result. Inspect the actual PR linkage and API behavior on the pilot; do not assume why a native transition was missed. Resolve status names through the native API; do not hardcode numeric status IDs or create equivalent labels. A canceled or duplicate issue is not Done. Never close an issue merely to move a board card.

Use exact matching `Closes #N` on finishing PRs. Verify actual same-repository/default-branch merge evidence and correct closing relationship. Prefer GitHub's automatic closure; if it is missing, a trusted reconciliation may repair the matching still-open issue only after proving the intended merge and artifacts. Never repair by closing on an unmerged PR, silently overriding a cancellation/reopening decision, or closing unrelated issues. Surface ambiguous/conflicting state for review.

### Claims and retries

Native Todo is an eligibility signal, not a lock. Read the issue and all paginated blockers, confirm exactly one phase label, inspect the existing phase branch and open/merged PRs, and atomically create the unique remote ref from the current default branch. Re-read state after reservation; do not proceed unless the claim and In progress transition can be verified. On error, preserve existing work, report the failure and resume only with explicit worker ownership. Never steal/delete a branch to make a task look available. Reconcile a claim against PR state; draft/closed-unmerged PRs do not imply completion. Do not dispatch a second worker because a status is stale.

### Dependencies between changes

GitHub's native blocked-by relationships are authoritative. Use one edge per actual prerequisite, not a copied list in an issue body or a custom label. A feature's own implementation issue has exactly one source planning issue in the same repository. Additional delivery prerequisites are implementation issues or explicitly external/non-managed work items, not extra source planning issues.

If B's planning needs the delivered code of A, mark B's planning issue blocked by A's implementation issue. If B can be planned independently and only its implementation needs A, mark B's implementation issue blocked by A's implementation issue in addition to its own planning dependency. A merged A plan does not mean A has been delivered. If several features are prerequisites, attach all of the required native blockers; independent work may proceed in parallel.

Use GitHub's native relationship APIs with the issue's repository and immutable ID, not issue number alone; read all pages and verify relationships in both directions. Use the existing GitHub App with Issues write for adding/removing dependencies. Re-read every blocker and require closed as completed, not merely closed or visually unblocked. For a managed prerequisite, also verify the matching merged phase PR to the default branch; for implementation, verify its approved change is archived/delivered on the default branch. A manual closure without the corresponding merge is not a satisfied managed dependency. For a planning source, the required active plan must exist for its builder. Do not treat canceled, duplicate, inaccessible or ambiguous blockers as complete. Detect invalid self/cyclic dependency requests through native validation and safe verification; do not build a parallel dependency graph or topological scheduler.

If a prerequisite reopens or changes, stop new dispatch and invalidate an unclaimed implementation's Todo readiness; keep selected planning items visible as selected but blocked, and pause claimed work rather than deleting it. Re-check before PR readiness and merge authorization. Do not undo a change already merged or close another issue in response; raise a new remediation issue if needed.

Initial automated enforcement covers same-repository managed dependencies. Cross-repository native relationships are valuable but only support automated progression once the trusted installation has read access and can verify the repository-qualified prerequisite and actual merge evidence. Do not expose cross-repo credentials to PR jobs or silently accept a blocker that cannot be checked; surface it as blocked. Document this boundary and how a later supported cross-repo rollout would be verified.

### Minimal trusted reconciliation

Reuse the existing phase guard's native GitHub reads and OpenSpec checks; share the verification logic rather than implementing a second interpretation of readiness. Use native automatic transitions first and a single small, idempotent trusted GitHub-side reconciliation entry point for missing status/handoff updates and current dependency checks. Use supported repository events for branch creation, PR changes/merges, issue close/reopen/label/status changes as appropriate, plus manual dispatch and a modest scheduled fallback for missed events. The native issue-dependencies webhook is available to GitHub Apps; do not assume it is a supported GitHub Actions trigger. Document how Agent Canvas can invoke the same reconciliation when it observes a dependency change. Read fresh state rather than treating event payloads as authoritative. Serialize overlapping updates, re-read before writes and read back the result. Do not execute code from a PR head in a privileged workflow or give ordinary PR CI write tokens.

Keep `check` as the always-running technical check. Mutable issue/dependency metadata can change after a commit's CI passed. Use a single refreshed trusted phase-handoff check if needed to invalidate stale phase eligibility, enforced by the existing Mergify protections for both planning and implementation even when a human review exists; do not rely on a passing risk-floor check or an old commit CI result alone. Publish pending/failure when the relevant metadata cannot be verified and never publish success for a stale PR head. Preserve source-specific required checks and independent approval. If any new check is necessary, document the reason and test that it does not introduce a circular or skipped required-check problem. Keep maintenance PRs running full CI. The active native ruleset still must be configured by the administrator for direct-merge enforcement.

GitHub events and REST writes are asynchronous, not a transaction spanning issues, refs and merges. Recheck at claim and before readiness; refresh/invalidate the trusted handoff gate on relevant events and during recovery. Document remaining event-delivery/race limits and hold affected PRs before manually changing their prerequisites during review/merge. Do not claim instant atomic enforcement of every metadata change. Missing/failed API reads, unknown status, stale checks or unsupported native status capability must stop unattended progression or be surfaced for explicit manual recovery, not silently permit merging.

### Adoption and verification

Keep the existing `plan`, `implement`, risk and hold labels; no state labels. Update the issue/PR templates, agent instructions and adoption checklist with native dependency examples, the worker claim contract, the manual owner-selection step and safe fallbacks. Use the native API with Issues write for the trusted lifecycle actor; the technical PR job remains read-only. Verify native status and dependency capability with the actual installation. Record real pilot results separately from unit/fixture tests; repository statuses are a preview and permissions/capability can vary. Preserve the existing ruleset/merge-identity setup prerequisites and require an independently reviewed implementation PR.

## Risks / Trade-offs

Native issue status and closure are coupled, so a status repair must not manufacture completion. GitHub events may be delayed or suppressed for some token-originated writes; the reconciliation path must be safe to repeat and visible on failure. Cross-repo access and mutable dependencies cannot be inferred from labels or a GitHub summary counter. A branch reservation prevents duplicate workers, while independent merge authorization and ruleset activation remain necessary. Favor the smallest tested native API action; no new state store.

## References

- https://docs.github.com/en/issues/tracking-your-work-with-issues/learning-about-issues/about-issue-statuses
- https://docs.github.com/en/rest/issues/issues?apiVersion=latest#update-an-issue
- https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/issue-status-webhooks-and-workflows
- https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-issue-dependencies
- https://docs.github.com/en/rest/issues/issue-dependencies
- https://docs.github.com/en/webhooks/webhook-events-and-payloads#issue_dependencies
