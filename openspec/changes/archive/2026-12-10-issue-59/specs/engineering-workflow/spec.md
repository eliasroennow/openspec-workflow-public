# Spec Delta

## ADDED Requirements

### Requirement: Deterministic onboarding and managed instruction updates

The workflow SHALL discover and validate native repository issue schema and generate the repository-local intake policy from actual native issue/PR history. Initial setup SHALL capture the migration cutoff once and subsequent setup SHALL preserve it. Managed shared instructions SHALL have stable boundaries and update only after exact comparison with a verified previous release or the identical target content. Project-local content and safety checks SHALL be preserved.

#### Scenario: Initial setup

- **WHEN** an authorized repository-scoped operator adopts the workflow
- **THEN** the setup operation discovers and validates native types and fields, captures the actual existing issue/PR cutoff, and produces the verified local policy without guessed IDs

#### Scenario: Repeated setup or upgrade

- **WHEN** a policy already exists or was staged during initial setup
- **THEN** setup preserves the original cutoff, verifies schema mapping and refuses conflicting or malformed configuration

#### Scenario: Managed instruction update

- **WHEN** an adopting repository upgrades an unchanged marked shared block
- **THEN** the update replaces only the exact managed block and preserves local instructions

#### Scenario: Conflicting local instructions

- **WHEN** markers are absent or ambiguous, or the managed block differs from the verified old and target release
- **THEN** the upgrade refuses unsafe replacement and requires explicit reviewed migration or conflict resolution

### Requirement: Durable planning checkpoint

Before implementation intake creates a handoff, the planner SHALL validate, commit and push its OpenSpec plan to the claimed remote branch. Intake SHALL verify committed native artifact evidence and a changed plan tree before writing the child. Existing merged active plans MAY support explicit recovery of an existing handoff. Full native plan CI and exclusive ownership remain required.

#### Scenario: Handoff creation fails

- **WHEN** a validated pushed plan exists and the subsequent native issue write fails
- **THEN** the plan remains recoverable from the claimed Git branch without duplicating or stealing the claim

#### Scenario: Missing remote plan

- **WHEN** the source ref is absent, only reserved at an unchanged plan tree, missing required regular artifacts or changes during verification
- **THEN** implementation intake fails before creating or modifying a handoff

#### Scenario: Existing approved plan recovery

- **WHEN** an existing exact handoff is explicitly resumed after the source plan actually merged and remains active on the default branch
- **THEN** intake can verify that durable approved plan without creating a duplicate child

## MODIFIED Requirements

### Requirement: Risk-based merge protection

With Mergify, PRs SHALL have passing checks and exactly one valid risk label. Low/Normal phase PRs need a verified issue-risk floor or human review; valid labels from any authorized issue writer count. Silent downgrades SHALL NOT authorize unattended merge. High-risk, protected-path and maintenance PRs SHALL require independent human approval. A merge hold SHALL block merging. Independently approved maintenance PRs SHALL automatically queue when all applicable protections pass.

#### Scenario: Agent-classified issue

- **WHEN** an authorized repository agent records a valid Low or Normal issue classification
- **THEN** the same risk-floor verification applies as for a human without requiring a specific actor or App identity

#### Scenario: Below-floor risk

- **WHEN** a Normal-classified issue has a Low-labeled PR without human PR approval
- **THEN** the PR cannot merge unattended

#### Scenario: Issue risk is lowered

- **WHEN** an issue's current risk is lower than a previously applied canonical risk
- **THEN** unattended authorization fails until the recorded floor is restored or an independent human approves the PR

#### Scenario: Missing issue approval

- **WHEN** a PR lacks a verified issue-risk record
- **THEN** human PR approval is required

#### Scenario: Protected configuration

- **WHEN** a PR modifies an agent instruction, CI entry point or protected workflow configuration
- **THEN** human PR approval is required regardless of risk label

#### Scenario: Approved maintenance PR

- **WHEN** a maintenance PR has current independent human approval and all applicable protections and queue conditions pass
- **THEN** it enters the same merge queue automatically without a separate bot queue command

#### Scenario: Maintenance PR lacks approval or required protection

- **WHEN** a maintenance PR is unapproved, held, failing CI or otherwise ineligible
- **THEN** automatic merge is not authorized


### Requirement: Deterministic native issue intake

The workflow SHALL provide a scoping skill and deterministic intake that validates and reads back native issue metadata and relationships. Classification remains delegated judgment. New phase issues SHALL have canonical metadata and valid risk history before claim or handoff. Unverifiable writes SHALL NOT select work or authorize a claim. Bounded read-only verification retries MAY follow successful relationship writes. Validation SHALL recognize valid non-executable organizational parents.

#### Scenario: Agent scopes new work

- **WHEN** an authorized agent classifies a scoped feature, bug, task or harness improvement
- **THEN** the intake command verifies native metadata and relationships before activating its phase or selecting the plan

#### Scenario: Missing or ignored metadata

- **WHEN** a new phase issue lacks valid native type, priority, effort or phase/risk classification, or a required write is ignored
- **THEN** the issue cannot be claimed or authorized for phase merge until corrected

#### Scenario: Upgrade from v0.1.0

- **WHEN** a repository adopts a reviewed legacy issue cutoff
- **THEN** existing issues retain bounded compatibility while new issues require complete native metadata

#### Scenario: Delayed native relationship propagation

- **WHEN** a successful relationship write is followed by temporarily inconsistent native readback
- **THEN** the intake retries bounded verification reads without repeating the mutation and activates only after the actual relationships are verified

#### Scenario: Organizational parent validation

- **WHEN** an open organizational parent has valid native metadata, no executable phase/risk and valid hierarchy without execution blockers
- **THEN** the read-only validation reports it as a valid non-dispatchable parent
