## ADDED Requirements

### Requirement: Canonical label membership

The workflow SHALL define one version-controlled registry of the exact allowed phase, risk and hold label names. Executable validation SHALL enforce name membership independently of agent instructions and SHALL preserve existing phase, risk and hold combination rules.

#### Scenario: Canonical combination

- **WHEN** an issue or PR uses only canonical labels
- **THEN** the name validator accepts it and existing phase, risk, hold and metadata checks determine eligibility

### Requirement: Label membership at workflow gates

The workflow SHALL validate applied label names on current open work and newly managed dependencies before intake, claim and phase handoff. Technical PR checks and the trusted Mergify merge policy SHALL verify PR label membership without an independent-review exception.

#### Scenario: Unsupported label

- **WHEN** open work carries an unauthorized label, including an archived historical label
- **THEN** the affected work is not claimed or authorized by a refreshed merge gate even if an agent ignores instructions or a human approves the PR

#### Scenario: Verification failure

- **WHEN** required current label data is malformed, unavailable or changes during verification
- **THEN** the affected verification fails closed and does not report successful authorization

#### Scenario: Historical compatibility

- **WHEN** a completed legacy issue contains historical noncanonical labels
- **THEN** the existing verified delivery rules remain applicable

### Requirement: Native label reconciliation

Trusted reconciliation SHALL provision canonical labels, archive noncanonical labels without deleting existing assignments, and verify current native readback. The workflow SHALL document explicit recovery for deleted canonical labels and require supervised adoption.

#### Scenario: Repository drift

- **WHEN** a repository label is created, edited, deleted or unarchived contrary to the registry and reconciliation runs
- **THEN** it restores canonical definitions or reports a failure, archives extra labels and verifies readback without destructive deletion

#### Scenario: Historical labels

- **WHEN** noncanonical labels are archived
- **THEN** the workflow preserves their existing issue and PR associations

### Requirement: Refresh label authorization

Repository and PR label changes SHALL trigger the existing trusted verification as supported by GitHub events. Periodic reconciliation SHALL provide a fallback for missed events. The workflow SHALL document that external label edits and verification are asynchronous and do not provide an atomic permission boundary.

#### Scenario: Changed labels

- **WHEN** an applied label changes after technical CI succeeds
- **THEN** supported label events refresh the existing gate and the Mergify policy independently evaluates current PR label membership

#### Scenario: Missed event

- **WHEN** an event is missed or suppressed
- **THEN** the periodic reconciliation and current-state validation paths provide a fallback
