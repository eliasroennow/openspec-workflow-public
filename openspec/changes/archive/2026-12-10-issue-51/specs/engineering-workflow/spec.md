# Spec Delta

## MODIFIED Requirements

### Requirement: Risk-based merge protection

When optional Mergify automation is adopted, Low and Normal PRs SHALL require passing checks, exactly one valid risk label, and either a verified issue-risk floor or human PR approval. Valid native issue risk classifications SHALL be accepted from any authorized issue writer. Silent risk downgrades SHALL NOT authorize unattended merge. High-risk PRs and protected-path changes SHALL require human approval. A merge hold SHALL block merging.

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

### Requirement: Portable adoption and human authorization

The adoption instructions SHALL document native settings, required checks and sources, strict or opt-in ruleset profiles, separate worker and reviewer identities, native cleanup, and human selection with delegated risk classification. Pilot evidence SHALL distinguish observed settings, automatic queue behavior and independent non-exempt enforcement.

#### Scenario: Human-authorized change

- **WHEN** the owner authorizes the scoped work, with risk reasoned by the agent or explicitly directed by the owner
- **THEN** the planner records valid phase risk labels without redundant human labeling or actor-specific restrictions

#### Scenario: New repository adoption

- **WHEN** a repository imports the common workflow
- **THEN** the administrator verifies actual native settings and actor permissions and records pilot results before unattended rollout

## ADDED Requirements

### Requirement: Versioned workflow adoption

The shared workflow SHALL publish identified releases from reviewed and verified default-branch revisions. Adopting repositories SHALL record the shared release tag and commit separately from the upstream OpenSpec version and upgrade through reviewed changes that preserve project-local configuration and specifications.

#### Scenario: Existing repository upgrades

- **WHEN** an adopting repository moves to a new workflow release
- **THEN** it updates the related shared files together, preserves local configuration, runs checks, and refreshes affected open phase PRs using the new trusted verifier

#### Scenario: Unmerged change

- **WHEN** a workflow implementation PR has not merged
- **THEN** its revision is not published as a stable shared release
