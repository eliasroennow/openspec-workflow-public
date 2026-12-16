## ADDED Requirements

### Requirement: Required checks survive concurrent events

A shared workflow whose job produces a check context that the merge policy requires SHALL NOT let one triggering event cancel another event's run for the same pull request. When several events arrive together, such as a PR opened with its labels, every resulting run SHALL complete, so the required context reaches a terminal success or failure that reflects the live PR state, without a manual rerun. The required check SHALL fail when such a workflow declares a concurrency group.

#### Scenario: PR opened with its risk label

- **WHEN** an agent opens a pull request and adds its risk label within the same second, starting two `pr-labels` runs
- **THEN** neither run is cancelled and the PR's `pr-labels` context ends as success when the labels are valid

#### Scenario: Cancellable required check

- **WHEN** a shared workflow that produces a context required by `check-success` in the merge policy declares a concurrency group
- **THEN** the required check fails and names the workflow

### Requirement: Risk contexts are red only when they apply

Each verified issue-risk context SHALL be success when the verified issue floor is at or below its level, failure when it applies but is unmet (the PR carries its risk label, or the issue risk is unverifiable), and neutral otherwise. The merge policy SHALL keep accepting only a matching successful context.

#### Scenario: Healthy normal-risk PR

- **WHEN** a risk:normal PR's issue has a verified risk:normal floor
- **THEN** `verified-issue-risk-normal` is success, `verified-issue-risk-low` is neutral, and the PR shows no failed risk check

#### Scenario: Healthy low-risk PR

- **WHEN** a risk:low PR's issue has a verified risk:low floor
- **THEN** both risk contexts are success

#### Scenario: Below-floor PR label

- **WHEN** a risk:low PR's issue has a verified risk:normal floor
- **THEN** `verified-issue-risk-low` is failure and the PR cannot merge unattended

#### Scenario: Unverifiable issue risk

- **WHEN** the issue risk record is missing, inconsistent or unreadable
- **THEN** every risk context that is not success is failure

#### Scenario: High-risk PR

- **WHEN** a risk:high PR's issue has a verified risk:high floor
- **THEN** both risk contexts are neutral and human approval remains required
