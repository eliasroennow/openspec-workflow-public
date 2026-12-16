## ADDED Requirements

### Requirement: Self-provisioned workflow runtime

Every shared workflow job that runs Node tooling (`node`, `npm` or `npx`) SHALL first provision the pinned Node runtime itself, using the same pinned setup action and Node version as the other shared workflows, so that it works on any shared runner, including self-hosted runners without a system Node. The required check SHALL fail when a shared workflow job runs Node tooling without that earlier provisioning step or with a different pinned action or Node version.

#### Scenario: Recorded risk on a self-hosted runner

- **WHEN** the risk-floor job runs for a phase PR or issue event on a self-hosted shared runner without a system Node
- **THEN** it provisions the pinned Node runtime before verifying the recorded issue risk and publishes its result instead of failing with a missing `node` command

#### Scenario: Node tooling without provisioning

- **WHEN** a shared workflow job runs `node`, `npm` or `npx` in a step and no earlier step of the same job provisions the pinned Node runtime
- **THEN** the required check fails and names the workflow and job

#### Scenario: Provisioning after use

- **WHEN** a shared workflow job provisions Node only in a step after its first `node`, `npm` or `npx` use
- **THEN** the required check fails

#### Scenario: Divergent pin

- **WHEN** a shared workflow job provisions Node with a different setup action revision or Node version than the shared pin
- **THEN** the required check fails

#### Scenario: Conforming shared workflows

- **WHEN** every shared workflow job provisions the pinned Node runtime before its first Node tooling use
- **THEN** the check passes
