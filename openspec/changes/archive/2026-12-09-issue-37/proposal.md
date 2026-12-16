# Proposal

## Why

The first live OpenSpec cycle proved automatic PR merge, issue closure and native dependency resolution (#34, #35, PRs #36 and #38). Both issues reached Done when their respective PRs merged, but #34 stayed Backlog while a planner and PR existed, and #35 stayed Backlog after its prerequisite plan merged. A stale board status must never cause duplicate dispatch or strand eligible implementation work. Dependencies between features also need the same deterministic treatment as the two-phase handoff.

## What Changes

- Standardize native GitHub issue statuses for selection, claims, review, completion and recovery.
- Preserve atomic remote branch reservation, exact phase labels, native relationships and the official OpenSpec workflow.
- Promote a verified, unclaimed implementation handoff to Todo when all prerequisites have actually completed; stop stale, blocked or ambiguous work safely.
- Standardize dependencies between separate changes, including when a plan needs a prerequisite implementation and when only implementation needs it.
- Reuse native issue/PR transitions and add only a small trusted reconciliation/verification path where GitHub does not provide the transition or freshness guarantee. Keep the existing technical CI entry point and risk policy.
- Verify positive, negative, retry and missed-event behavior before broad adoption.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `engineering-workflow`: native lifecycle, deterministic work selection and claims, dependency enforcement and current-state reconciliation.

## Impact

Agent instructions, adoption documentation, shared native issue/PR validation, a minimal lifecycle check/action and tests. Existing risk authorization, archive replay and project checks remain intact. No second dispatcher, custom status labels, database, OpenSpec schema, or automatically granted risk approval. The implementation changes protected workflow paths and therefore needs independent review.
