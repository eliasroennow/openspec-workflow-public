## ADDED Requirements

### Requirement: Two-phase GitHub handoff

The workflow SHALL use a planning issue labeled plan and a separate implementation issue labeled implement. The planning agent SHALL reserve plan/issue-N and create OpenSpec change issue-N. It SHALL create exactly one open implementation issue blocked by the planning issue using GitHub native dependencies. The builder SHALL reserve implement/issue-M using the implementation issue number.

#### Scenario: Approved plan

- **WHEN** a planning PR with a complete plan merges and closes its planning issue as completed
- **THEN** the implementation issue becomes eligible only when all native dependencies are completed and the approved plan exists on the default branch

#### Scenario: Manual issue closure

- **WHEN** a planning issue is closed without a merged planning PR
- **THEN** the implementation phase is blocked

### Requirement: Phase-specific verification

The required check SHALL always run on pull requests to the default branch. A planning PR SHALL change only the active change directory for its planning issue, have complete native artifacts and unchecked tasks, and pass native validation and issue handoff verification. Implementation and maintenance PRs SHALL also run project checks.

#### Scenario: Mixed planning changes

- **WHEN** a planning PR includes a file outside its active change directory
- **THEN** the required check fails rather than skipping project checks

### Requirement: Deterministic completion

An implementation PR SHALL archive exactly its approved active change using the pinned native archive CLI and SHALL retain the approved artifacts unchanged except for task checkbox completion. Its live spec tree SHALL match a deterministic replay of native archive against the approved plan on the PR base.

#### Scenario: Missing archive or altered plan

- **WHEN** an implementation PR has an active or incomplete change, changes approved artifacts beyond task completion, or has a baseline different from native archive output
- **THEN** the required check fails

#### Scenario: Finished implementation

- **WHEN** the implementation PR passes all applicable checks and merges
- **THEN** its implementation issue closes and code, synchronized specs and completed archive are delivered together
