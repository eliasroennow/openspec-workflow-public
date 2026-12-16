## Context

The existing workflow already provides deterministic native issue intake, phase claims, verified dependencies and merge policy. Extend the same boundaries; use native GitHub label archiving rather than deleting labels or issue associations.

## Goals / Non-Goals

- Enforce six exact canonical names independently of agent instructions, preserving valid combinations and the existing legacy metadata cutoff.
- Keep closed legacy history intact; require explicit repair of active violations.
- Do not claim GitHub writer permissions can prevent all label mutations atomically.
- Do not add a queue, service or additional database.

## Decisions

1. Shared immutable registry and membership validator; compare Mergify's static current-label condition to the registry in tests.
2. Trusted default-branch reconciliation uses the versioned native label API and verifies complete inventory and readback. No destructive deletes or mutation retries.
3. Validate current issue data on native reads and current PR data in technical and live phase verification. Existing risk and phase checks retain combination semantics.
4. Trigger the existing trusted lifecycle verifier on PR and repository label changes. Retain periodic fallback and the live Mergify label condition independently of cached CI.

## Risks / Trade-offs

GitHub events and REST operations are asynchronous, including suppressed Actions-token events. Mergify and CI are not atomic with external label edits. Recreating a deleted canonical label does not recover its old associations; use explicit owner-supervised recovery. Adoption must pause active work, review incompatible automation, migrate open items, and verify archive API and positive/negative live queue behavior. No release without independent approval.
