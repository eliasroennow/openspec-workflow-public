# Spec Delta

## ADDED Requirements

### Requirement: Native merge enforcement

The shared workflow SHALL provide a reusable native GitHub branch ruleset configuration and manual adoption instructions for repositories using the existing Mergify merge policy. The ruleset SHALL target the default branch and require pull requests and the project's required CI and Mergify Merge Protections checks from their verified app sources.

#### Scenario: Direct merge with unsatisfied policy

- **WHEN** a non-exempt actor attempts to merge while a required technical or Mergify protection check is absent or failing
- **THEN** native GitHub enforcement blocks the merge

#### Scenario: Verified unattended merge

- **WHEN** a Low or Normal phase PR has verified risk authorization, passes its applicable CI, and satisfies all existing merge protections
- **THEN** the configured Mergify queue remains eligible to merge it without an additional blanket human PR approval

#### Scenario: Protected or high-risk work

- **WHEN** a PR changes protected paths or is classified High risk
- **THEN** independent owner approval remains required and a stale approval does not authorize an unreviewed new head

### Requirement: Ruleset compatibility and bypass

The active ruleset SHALL prevent ordinary worker bypass and destructive default-branch operations, retain only the documented Mergify queue exemption, and preserve the existing conditional risk policy without a blanket approval count or a second merge queue.

#### Scenario: Ordinary agent attempts direct write

- **WHEN** an ordinary worker attempts to push directly to the default branch or bypass the ruleset
- **THEN** the operation is denied

### Requirement: Independent agent authorship

The adoption instructions SHALL require planners and builders to use a verified GitHub App installation-token identity distinct from the human approver for PR creation. Existing suitable server Apps SHALL be reused. Ordinary worker credentials SHALL have no ruleset-administration permission or ruleset bypass, and secrets SHALL remain outside the repository. The existing trusted risk authorization mechanism SHALL remain separate from agent PR authorship.

#### Scenario: Agent-authored review-gated PR

- **WHEN** a worker opens a review-gated PR using the configured installation identity
- **THEN** GitHub records a PR author distinct from the owner, allowing the owner to submit an independent review

#### Scenario: Unverified identity

- **WHEN** an agent opens a PR through the owner's user-authenticated connection
- **THEN** the adoption instructions identify the identity conflict and require resolution before strict unattended rollout

### Requirement: Manual ruleset adoption and evidence

The workflow SHALL distinguish version-controlled ruleset artifacts from active GitHub repository settings. Adoption SHALL require an authorized administrator to review, import or configure, and activate the native ruleset after confirming feature eligibility, check sources, and agent identity. The adoption checklist SHALL require recorded positive and negative live pilot evidence and provide an explicit owner recovery procedure without granting routine agent bypass.

#### Scenario: Template merged but settings not activated

- **WHEN** the ruleset template and instructions merge without an administrator activating and verifying the native settings
- **THEN** the repository is not described as having verified native merge enforcement

#### Scenario: Enforcement verification fails

- **WHEN** the live pilot reveals missing checks, bypass, stale approval, or queue incompatibility
- **THEN** unattended adoption remains unverified until the issue is resolved and the pilot passes
