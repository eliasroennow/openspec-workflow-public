# Spec Delta

## ADDED Requirements

### Requirement: Native issue lifecycle

The workflow SHALL use native GitHub issue statuses for selection, active work, review and completion without custom status labels. A claimed open phase issue SHALL be In progress until its matching ready PR moves it to In review. Done SHALL require the matching merged finishing PR and issue closure as completed.

#### Scenario: Worker claims a selected issue

- **WHEN** a worker verifies eligibility and atomically reserves the phase branch
- **THEN** the native status becomes In progress and the worker verifies the transition before proceeding

#### Scenario: Review readiness

- **WHEN** the matching linked PR is ready for review
- **THEN** the open phase issue is In review

#### Scenario: Finished phase

- **WHEN** the matching finishing PR merges into the default branch
- **THEN** GitHub closes only its linked phase issue as completed and its native status is Done

#### Scenario: Canceled work

- **WHEN** a phase issue is canceled or marked duplicate
- **THEN** it is not treated as delivered or automatically advanced to Done

### Requirement: Verified work selection and handoff

The workflow SHALL dispatch only owner-selected planning work or eligible implementation work. An unclaimed implementation issue SHALL advance to native Todo only when its source planning PR merged, its approved change exists on the default branch and every blocker is verified complete. Risk authorization remains independent.

#### Scenario: All prerequisites complete

- **WHEN** the planning handoff and all native prerequisites are verified complete
- **THEN** the unclaimed implementation issue becomes Todo without a manual transition

#### Scenario: A prerequisite reopens

- **WHEN** a required blocker reopens or loses verified completion
- **THEN** unclaimed implementation becomes ineligible and claimed work cannot advance on the invalidated dependency

### Requirement: Exclusive phase claims

The workflow SHALL verify the native issue type, readiness, existing branch and PR evidence before reserving the unique phase branch atomically. An existing claim or phase PR SHALL be reconciled or explicitly resumed, never recreated solely because an issue status is stale.

#### Scenario: Concurrent workers

- **WHEN** two workers attempt to reserve the same phase branch
- **THEN** only the successful reservation owner may proceed

#### Scenario: Interrupted work

- **WHEN** an issue has an existing branch or PR but a stale status
- **THEN** no new claim is made and recovery uses the existing work with verified ownership

### Requirement: Native delivery dependencies

The workflow SHALL represent inter-change prerequisites using native GitHub issue dependencies. A builder SHALL have exactly one same-repository source planning dependency and may have additional delivery blockers. Every managed prerequisite SHALL have verified completed state and matching merged phase evidence; a prerequisite implementation SHALL be delivered on the default branch.

#### Scenario: Multiple prerequisites

- **WHEN** an implementation requires two independent prerequisite implementations
- **THEN** it remains ineligible until both prerequisites and its own planning handoff are verified complete

#### Scenario: A prerequisite is manually closed

- **WHEN** a managed dependency is closed without the required merged PR or is canceled
- **THEN** the dependent work remains blocked

#### Scenario: Dependency evidence unavailable

- **WHEN** a dependency is inaccessible, ambiguous or outside the verified repository scope
- **THEN** unattended progression is blocked and the unresolved prerequisite is reported

### Requirement: Current-state reconciliation

The workflow SHALL prefer GitHub's native issue/PR transitions and use a minimal trusted idempotent reconciliation path to verify and repair missing transitions. It SHALL read current state before status changes, verify the result and retain visible failures for missing or inconsistent evidence. It SHALL NOT manufacture completion or create parallel lifecycle state.

#### Scenario: Repeated or missed events

- **WHEN** an event is delivered twice, out of order or missed
- **THEN** reconciliation converges on verified native state without duplicate issues, branches or PRs

#### Scenario: Missing automatic transition

- **WHEN** GitHub has not applied a verified native lifecycle transition
- **THEN** the trusted actor repairs only the warranted transition or reports a blocking error

### Requirement: Fresh phase authorization

Phase eligibility SHALL be revalidated against current native dependencies and PR evidence before claim and merge authorization. A trusted merge gate SHALL block known invalid, missing or unverifiable phase evidence independently of risk approval. The workflow SHALL retain the existing technical check and risk policy.

#### Scenario: Dependency changes after CI

- **WHEN** a blocker changes after a technical check passed
- **THEN** the phase authorization is refreshed and cannot succeed on the known invalid handoff

#### Scenario: Failed verification

- **WHEN** a required current-state read or verification fails
- **THEN** the affected phase is not authorized by the failed verification and the failure is visible

#### Scenario: Protected configuration

- **WHEN** the lifecycle changes affect protected workflow paths
- **THEN** the existing independent review and merge policy remains required
