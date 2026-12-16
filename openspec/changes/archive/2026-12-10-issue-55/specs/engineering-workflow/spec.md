# Spec Delta

## ADDED Requirements

### Requirement: Deterministic native issue intake

The workflow SHALL provide one initial scoping skill and a deterministic intake command that validates and reads back native issue type, Priority, Effort, phase, risk, status, dependency and optional hierarchy metadata. Classification SHALL remain delegated judgment. New managed phase issues SHALL have complete canonical metadata and valid risk history before claim or phase handoff. Unverifiable writes SHALL NOT select work or authorize a claim.

#### Scenario: Agent scopes new work

- **WHEN** an authorized agent classifies a scoped feature, bug, task or harness improvement
- **THEN** the intake command verifies native metadata and relationships before activating its phase or selecting the plan

#### Scenario: Missing or ignored metadata

- **WHEN** a new phase issue lacks valid native type, priority, effort or phase/risk classification, or a required write is ignored
- **THEN** the issue cannot be claimed or authorized for phase merge until corrected

#### Scenario: Upgrade from v0.1.0

- **WHEN** a repository adopts a reviewed legacy issue cutoff
- **THEN** existing issues retain bounded compatibility while new issues require complete native metadata

### Requirement: Native organizational hierarchy

Large initiatives MAY use native organizational parent issues without executable phase labels. Phase pairs SHALL share their optional organizational parent; real delivery prerequisites SHALL remain native blocked-by relationships. OpenSpec tasks SHALL remain in the native change, and optional issue artifacts SHALL NOT replace authoritative version-controlled specifications.

#### Scenario: Multiple deliverable changes

- **WHEN** an initiative is decomposed into independent OpenSpec changes
- **THEN** its phase issues can be grouped under one parent while only actual prerequisites restrict eligibility

#### Scenario: Inconsistent hierarchy

- **WHEN** a new phase issue's parent relationship is missing, conflicting or not reciprocal with its declared handoff
- **THEN** the affected new phase handoff cannot be authorized until repaired

### Requirement: Deterministic priority dispatch

The workflow SHALL provide priority-aware selection of eligible native Todo phase issues, ordered Urgent, High, Medium, Low, then oldest creation time and issue number. Selection SHALL verify readiness, metadata, native prerequisites and claim history and reuse exclusive atomic branch creation. A failed or ambiguous reservation SHALL NOT trigger a second claim in the same invocation.

#### Scenario: Higher priority work is blocked

- **WHEN** an Urgent issue is blocked and a lower-priority issue is eligible
- **THEN** only the eligible issue may be selected

#### Scenario: No eligible work

- **WHEN** no candidate meets the verified dispatch contract
- **THEN** the command returns no claim and starts no work

#### Scenario: Concurrent dispatch

- **WHEN** two dispatchers choose the same issue
- **THEN** only the successful atomic reservation owner receives the claim and ambiguous writes require recovery
