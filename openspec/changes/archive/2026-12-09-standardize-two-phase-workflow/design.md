## Context

The migrated repository uses the official OpenSpec CLI and a retained Mergify risk floor. It has no native phase handoff yet. Agent Canvas supplies dispatch outside this repository.

## Goals / Non-Goals

- Two work items, one change ID, native issue dependencies and PR closure.
- One always-running check; no code on planning branches.
- Native CLI archive replay rather than a custom specification parser.
- No new orchestration engine, status labels, risk authorization policy or state database.

## Decisions

Use plan/issue-N and implement/issue-M branches, with OpenSpec ID issue-N. A planning issue is closed by its PR and is the source dependency for the implementation issue. Check the actual planning PR merge in addition to issue completion. Use a fresh merge-result diff, read-only GitHub REST API, and upstream task counts. Replay the pinned native archive CLI against a temporary copy of the base OpenSpec tree and compare the baseline; do not reimplement delta parsing. Keep existing risk approval provenance and protected-path policy.

## Risks / Trade-offs

The GitHub issue create and dependency write are not atomic; reconciliation and readiness checks fail closed. Native archive CLI provides reproducibility but the agent-driven semantic sync skill can produce a different baseline, so this workflow deliberately uses the pinned CLI. Branch protection and review enforcement are repository settings and must be configured and proven separately. CI verifies structure and traceability, not correctness of arbitrary code. Changes to CI metadata after the check require revalidation.
