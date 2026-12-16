# Spec Delta

## MODIFIED Requirements

### Requirement: Ruleset compatibility and bypass

The active ruleset SHALL prevent ordinary worker bypass and destructive default-branch operations, retain the documented Mergify queue exemption, and preserve the existing conditional risk policy without a blanket approval count or a second merge queue. The strict baseline SHALL have no administrator bypass; an owner MAY explicitly opt into a documented administrator pull-request-only override.

#### Scenario: Ordinary agent attempts direct write

- **WHEN** an ordinary worker attempts to push directly to the default branch or bypass the ruleset
- **THEN** the operation is denied

#### Scenario: Deliberate administrator override

- **WHEN** the owner explicitly configures the optional administrator pull-request-only override
- **THEN** the setup documents its scope and audit procedure without granting ordinary workers bypass or treating an override as independent review

## ADDED Requirements

### Requirement: Portable adoption and human authorization

The adoption instructions SHALL document native repository settings, required checks and sources, the strict or opt-in ruleset profile, separate worker and approver identities, native cleanup, and the human scoping and authorization path. Pilot evidence SHALL distinguish observed settings, automatic queue behavior and independent non-exempt enforcement.

#### Scenario: Human-authorized change

- **WHEN** the owner authorizes the scoped work and corresponding risks
- **THEN** the trusted planner records the decisions on the phase issues without requiring redundant manual labeling

#### Scenario: New repository adoption

- **WHEN** a repository imports the common workflow
- **THEN** the administrator verifies actual native settings and actor permissions and records pilot results before unattended rollout
