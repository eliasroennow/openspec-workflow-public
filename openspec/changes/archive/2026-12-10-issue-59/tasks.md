# Tasks

## 1. Deterministic setup and managed upgrades

- [x] 1.1 Implement repository-scoped schema discovery, verified automatic initial cutoff and idempotent local policy generation with preserved existing cutoff/mapping and negative tests.
- [x] 1.2 Add stable managed AGENTS boundaries and guarded deterministic local block check/update with exact old/new comparison, byte preservation, and conflict/idempotency tests.

## 2. Intake reliability

- [x] 2.1 Implement bounded read-only retries for observed relationship propagation after successful writes; test delayed consistency, exhaustion, conflicts and uncertain writes without repeated mutations.
- [x] 2.2 Extend read-only validation to organizational parents while preserving strict phase validation and negative cases.

## 3. Durable handoff and native queue

- [x] 3.1 Require validated committed/pushed planning checkpoint before implementation intake, verify actual remote immutable Git evidence, and test missing, unchanged, incomplete, drifted and recovered source plans without mutation retry.
- [x] 3.2 Extend native Mergify auto-merge conditions to independently approved maintenance PRs without changing existing protections; validate native configuration and document positive/negative live pilot.

## 4. Adoption and delivery

- [x] 4.1 Update adoption and release guidance, skill/project-local tests, precise dispatch failure wording, and v0.2.1 notes; preserve existing protections and source cutoff, record live schema/readback evidence, explicit setup prerequisites, safe credential injection and durable plan recovery.
- [x] 4.2 Run full regression tests and native validation, complete approved tasks and archive using pinned OpenSpec, submit protected implementation PR for review.
