# Design

## Context

The actual repository metadata confirms active ruleset 29149711 on the default branch, GitHub Actions `check` and Mergify `Mergify Merge Protections` bound to their respective apps, Mergify Exempt, and RepositoryRole 5 (administrator) with pull_request bypass. The repository setting `delete_branch_on_merge` is true. PRs #44 and #45 proved the Low-risk two-phase workflow including conversational risk recording, native status and dependency transitions, closure, cleanup and native archive before activation.

The strict imported ruleset template remains a disabled, Mergify-only baseline. The owner deliberately chose a repository-specific PR-only override after that design was implemented. The existing protected ruleset guide describes the strict profile; the root checklist will explicitly distinguish the opt-in profile and the default, without editing the protected guide or template.

## Goals / Non-Goals

**Goals**

- One clear root adoption checklist with the native repository settings, setup order, identity and risk authorization decisions, and verification steps.
- Prove normal workflow compatibility with an active ruleset and the existing queue, including a deliberate hold and its release.
- Distinguish Mergify policy behavior, observed GitHub configuration and actual non-exempt enforcement.

**Non-Goals**

- Changing executable policy, required checks, CI, ruleset JSON, credentials or live settings.
- Making administrator override an ordinary agent permission or adding a new workflow service.
- Claiming direct non-exempt enforcement, stale approval or High-risk independent review has been proved by a privileged or exempt identity.

## Decisions

Keep the native template strict by default, with only the documented Mergify Exempt integration. An administrator may deliberately opt into a repository-admin PR-only bypass in native settings to retain ultimate authority. The adoption checklist must identify this as an explicit deviation from the strict baseline, not a required setting. It does not grant ordinary worker identities a bypass. Never grant agents administration rights or direct-push bypass. A user-authenticated agent connection may inherit the owner's PR-only privilege; such a connection is not a suitable non-exempt worker for enforcement testing. Agents must not exercise the override. Record the human decision and rationale if the owner deliberately invokes it; an override does not become an ordinary approval or waive technical verification.

Document the portable setup in existing README and REPO_SETUP_CHECKLIST.md: native issues/statuses/dependencies, auto-close linked issues, automatic deletion of merged head branches, pinned upstream OpenSpec, existing Actions and Mergify checks, actual source IDs, actual default branch, ruleset import/review/activation, administrator optional bypass, independent server GitHub App credentials and manual recovery. Keep native status/relationship verification and atomic branch claiming as defined in the lifecycle guide. Verify actual configuration on each repository, not merely the presence of files.

Document human scoping and authorization once per change: discuss scope and phase risks, record the decision through an authorized trusted planner on both issue records, preserve provenance and apply a corresponding PR risk label. A builder cannot lower an approved floor, authorize its own work or waive independent approval. Agent-originated work stays in Backlog until an owner selects it; standing autonomous authorization is outside this pilot.

### Active-ruleset pilot

1. Use a valid plan-only PR with native child dependency. Apply a temporary `do-not-merge` label and leave risk authorization unrecorded until the technically green checks and blocked Mergify report have been observed. Confirm the PR remains open. Do not attempt a live forced merge or destructive ref operation.
2. Record Low planning and Normal implementation risk for the bounded user-authorized scope; remove the test hold only after the risk check passes. Observe automatic planning merge, native closure/Done, branch deletion and child Todo with the active ruleset unchanged.
3. Implement the root documentation and spec update, run full tests and archive via the pinned CLI. Normal risk is conservative because the documentation describes an operational security-policy exception; it does not change any executable safeguards. Verify Normal authorization, current phase-handoff check and technical CI, then let Mergify merge without manual override. Verify native closure, archive and branch cleanup.
4. Record results with real links and actual settings. The implementation can record prior observed evidence and the expected finishing verification; final post-merge observations belong in the PR or issue discussion. Mergify's exemption means a successful queue merge alone does not establish that a non-exempt worker cannot bypass. The live independent server App tests (missing required checks, attempted direct merge/push, High/protected approval and stale approval) must be conducted with benign fixtures in an authorized environment and are explicitly pending.

## Risks / Trade-offs

The optional admin role is deliberately more permissive than the strict baseline. Every identity using the owner account may share this authority; separate installation credentials for workers remain necessary. Documentation could be misapplied, so keep the exception narrow and the standard default strict. GitHub issue, PR and check transitions remain asynchronous. Record a blocked-policy observation as policy evidence, not proof of a rejected non-exempt merge. No rules or credentials are changed by this implementation.
