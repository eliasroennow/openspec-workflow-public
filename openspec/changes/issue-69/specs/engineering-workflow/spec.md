## ADDED Requirements

### Requirement: Machine-readable standard vocabulary

The workflow SHALL define canonical names and reserved aliases for shared workflow interfaces. A generated or validated human glossary SHALL reflect that vocabulary. Exact reasoned project-owned operational exceptions MAY extend the names without weakening standard verification.

#### Scenario: Noncanonical interface

- **WHEN** a managed interface uses an unknown or reserved alias
- **THEN** conformance fails unless an allowed exact operational exception applies

#### Scenario: Local code

- **WHEN** project-local code or instructions outside the managed interface use local names
- **THEN** the shared vocabulary does not rename or restrict that code

### Requirement: Canonical pull request identity

Pull requests SHALL use exactly plan/issue-N, implement/issue-N or task/issue-N and start with the matching native closing reference. Maintenance PRs SHALL identify a verified standalone Task without executable phase history.

#### Scenario: Incorrect branch or closing issue

- **WHEN** the branch, issue kind or native closing reference does not match
- **THEN** the required conformance check fails

#### Scenario: Valid phase branch

- **WHEN** a canonical phase PR is opened
- **THEN** the existing native phase handoff, risk and technical checks remain required

### Requirement: Read-only PR conformance

The existing required pr-labels job SHALL check current PR identity and candidate standard interfaces using trusted base code and immutable Git objects as data. It SHALL NOT execute candidate code. Candidate owned bytes, modes, managed block and lock transition SHALL be checked.

#### Scenario: Changed owned file

- **WHEN** candidate owned content differs from its lock or a lock changes at the same release
- **THEN** conformance fails independently of agent instructions

#### Scenario: Unavailable current evidence

- **WHEN** current issue, PR or Git object evidence cannot be verified
- **THEN** conformance fails without authorizing the PR

### Requirement: Explicit fleet drift reporting

The source workflow SHALL audit explicitly enrolled repositories daily and compare current effective required checks, labels, recorded release and ownership against the expected published release. It SHALL report one non-dispatchable incident per drifting repository and preserve unresolved incidents on unknown reads.

#### Scenario: Repeated drift

- **WHEN** a repository remains in verified drift on successive audits
- **THEN** the reporter updates the same incident rather than creating duplicate work

#### Scenario: Recovery or unavailable evidence

- **WHEN** an enrolled repository is verified conforming
- **THEN** its managed incident may close
- **WHEN** its required evidence is unavailable
- **THEN** the audit fails visibly without treating unknown state as recovery or creating an invented drift report

### Requirement: Guarded required-check reconciliation

An explicit administrator-only upgrade operation SHALL add missing required check and pr-labels contexts using verified GitHub Actions source identity after the reviewed release is installed. It SHALL preserve other contexts, rules and bypass settings, and verify readback.

#### Scenario: Missing required check

- **WHEN** the authorized operator verifies current release and check evidence
- **THEN** only missing canonical required contexts are added

#### Scenario: Unsafe or unavailable configuration

- **WHEN** the ruleset, source, release, permission or readback cannot be verified
- **THEN** the operation fails without claiming successful protection or weakening other settings
