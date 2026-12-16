## ADDED Requirements

### Requirement: Project-owned operational compatibility

The workflow SHALL enforce canonical shared verification interfaces without requiring individual exceptions for unrelated internal scripts or operational workflow names. Specialized runners SHALL remain explicitly declared. Nonstandard workflows SHALL NOT impersonate reserved checks or create competing PR verification.

#### Scenario: Internal project scripts

- **WHEN** a project contains many local scripts and valid canonical verification hooks
- **THEN** conformance accepts their ordinary organization without per-file declarations

#### Scenario: Scoped external operation

- **WHEN** a project-owned operational workflow uses repository_dispatch with explicit event types
- **THEN** conformance accepts the trigger while retaining the shared gate and reviewed runner requirements

#### Scenario: Reserved context

- **WHEN** an operational workflow impersonates a reserved workflow or job context or adds a separate PR-triggered workflow
- **THEN** conformance rejects it

### Requirement: Read-only upgrade preflight

The upgrade interface SHALL provide a read-only report against the target release, installed ownership evidence, project verification interfaces and available current default-branch policy. Migration, blocker, owner action and unknown findings SHALL be distinguishable.

#### Scenario: Old queue labels

- **WHEN** a verified old default-branch policy can emit noncanonical queue-state labels
- **THEN** preflight identifies the bootstrap risk and the supervised owner transition without automatically bypassing protections

#### Scenario: Incompatible consumer interface

- **WHEN** a project lacks a mandatory hook or has a competing PR workflow
- **THEN** preflight reports actionable migration without editing project files

### Requirement: Release-aware fleet status

The source fleet audit SHALL derive the scope of its fresh read-only GitHub App token from explicit enrollment and verify installed published-release ownership and required-check contracts separately from the desired target version.

#### Scenario: Intact earlier release

- **WHEN** an enrolled repository has a verified intact earlier release
- **THEN** the audit reports upgrade needed rather than verified drift

#### Scenario: Incomplete adoption or unknown evidence

- **WHEN** an enrolled repository lacks a completed adoption or required evidence is inaccessible
- **THEN** it reports the applicable status without falsely declaring recovery or inventing drift

#### Scenario: Verified drift

- **WHEN** installed owned bytes, lock or applicable live protections violate a verified contract
- **THEN** the existing deduplicated upstream incident mechanism reports the verified drift
