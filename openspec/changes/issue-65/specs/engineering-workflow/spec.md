## ADDED Requirements

### Requirement: Independent lightweight PR label check

The workflow SHALL validate current PR label membership in a dedicated lightweight check. Label-only PR events SHALL NOT trigger the required project CI workflow. Mergify SHALL require the lightweight check and retain its live label allowlist, risk and independent review gates.

#### Scenario: Label-only mutation

- **WHEN** an applied label changes on an open PR
- **THEN** the lightweight check refreshes without triggering project CI and an unauthorized applied name blocks merge eligibility

#### Scenario: Code change

- **WHEN** a pull request is opened or synchronized
- **THEN** the existing technical check and lightweight label check run independently

### Requirement: Standard check entry points

Adopting repositories SHALL expose check.yml with workflow and job check executing ./dev check, and nightly.yml with workflow and job nightly executing ./dev nightly. Shared tests SHALL reject alternative names, duplicate required jobs and label-only project CI triggers.

#### Scenario: Noncanonical workflow names

- **WHEN** an adopting repository renames its required check workflow or job
- **THEN** shared verification fails until the canonical interface is restored

### Requirement: Explicit stale PR verification

A lightweight label check SHALL distinguish closed or merged PRs and superseded heads from active label violations. It SHALL NOT authorize stale PR state. Technical CI SHALL NOT depend on the mutable PR label verifier.

#### Scenario: Merge while CI runs

- **WHEN** the PR has merged before a live label read
- **THEN** the lightweight check reports the closed state explicitly and does not skip independent project verification

### Requirement: Historical applied labels

The workflow SHALL enforce canonical applied label names on open issues, including reopened issues, regardless of cutoff. Closed issues SHALL retain historical labels without failing solely on name membership. Existing phase identity, closure and delivery evidence SHALL remain required.

#### Scenario: Closed issue above cutoff

- **WHEN** a completed or canceled issue has a historical noncanonical label
- **THEN** lifecycle reads preserve that assignment without a membership failure

#### Scenario: Reopened work

- **WHEN** an issue with historical labels reopens
- **THEN** current membership validation rejects unauthorized labels before claim or phase authorization

### Requirement: Archive is not API authorization

The workflow SHALL document that archiving labels preserves history but does not prevent API application. Open-work and PR authorization SHALL reject unauthorized applied names regardless of archive state.

#### Scenario: Archived label applied by API

- **WHEN** an archived noncanonical label is applied to active work
- **THEN** deterministic validation still rejects the applied name

### Requirement: Native maintenance task intake

Intake SHALL accept an explicit non-phase maintenance task with native Task type and verified Priority and Effort. It SHALL remain non-dispatchable and distinct from an organizational parent, with no phase labels or execution relationships. Its reviewed maintenance PR MAY close it through native GitHub closing references.

#### Scenario: Upgrade task

- **WHEN** an owner explicitly scopes an ordinary workflow upgrade
- **THEN** intake creates and validates a native Task that a reviewed maintenance PR can close without a fake planning phase

#### Scenario: Invalid task conversion

- **WHEN** a task request conflicts with phase history, metadata, claims or hierarchy
- **THEN** intake refuses the conversion without weakening existing phase or review requirements

### Requirement: Shared runner selection

All standard jobs SHALL use GitHub-hosted Ubuntu unless a private repository configures `vars.SHARED_CI_RUNNER`. Public repositories SHALL always use GitHub-hosted Ubuntu for standard jobs.

#### Scenario: Runner drift

- **WHEN** a workflow hardcodes a different runner
- **THEN** shared verification rejects the configuration

### Requirement: Single project verification gate

All mandatory project tests SHALL execute through the required check job and the repository-owned project check hook. Mergify policy SHALL be workflow-owned and identical across adopting repositories. Independent label, risk, phase and review checks SHALL remain intact.

#### Scenario: Adoption with extra project checks

- **WHEN** a repository upgrades from separate required project checks
- **THEN** it preserves their verification within check before retiring old contexts through reviewed migration

### Requirement: Guarded versioned upgrades

The shared upgrade command SHALL verify the recorded old release against the trusted source, compare workflow-owned file contents and modes, refuse drift before writing, preserve repo-owned files, and record the target release and ownership hashes. Consumer verification SHALL reject ownership drift.

#### Scenario: Hand-edited workflow file

- **WHEN** an owned file differs from its recorded prior release
- **THEN** upgrade refuses to overwrite it and identifies the conflicting path

### Requirement: Standard main health issue

A trusted reporter SHALL reconcile latest completed default-branch check and nightly outcomes into at most one managed main is red issue. It SHALL preserve an incident until both relevant lanes report recovery and SHALL NOT use phase labels or create dispatchable work.

#### Scenario: Main or nightly failure

- **WHEN** a current completed default-branch check fails
- **THEN** the reporter creates or updates the single incident with run evidence

#### Scenario: Recovery

- **WHEN** both lanes report successful recovery
- **THEN** the reporter closes the managed incident without closing unrelated issues

### Requirement: Exclude native pinned issues from claims

Dispatch SHALL read complete native pinned issue identities and exclude them from automatic and explicit phase claims. It SHALL recheck pin eligibility around branch reservation and fail closed on unavailable pin state.

#### Scenario: Pinned candidate

- **WHEN** a Todo phase issue is pinned
- **THEN** it is not claimed even if it is the highest priority

#### Scenario: Pin changes during reservation

- **WHEN** an issue becomes pinned during the claim
- **THEN** the worker stops and preserves any reserved branch for explicit recovery
