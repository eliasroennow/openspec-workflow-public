## ADDED Requirements

### Requirement: Queue state does not create labels

The shared Mergify merge queue configuration SHALL explicitly disable queued_label, dequeued_label and checking_label using YAML null values. Existing canonical label membership, risk, hold and review gates SHALL remain unchanged.

#### Scenario: Queue entry and exit

- **WHEN** Mergify queues, checks or dequeues a pull request using the activated common configuration
- **THEN** it does not apply queue-state labels to the pull request

#### Scenario: Unauthorized label still applied

- **WHEN** a pull request carries a noncanonical queue-state label
- **THEN** the canonical label verification still rejects that label, regardless of its source or archive state

#### Scenario: Configuration drift

- **WHEN** a queue-label setting is missing or is not YAML null
- **THEN** deterministic configuration verification fails

### Requirement: Scoped project runner exceptions

The workflow SHALL accept only exact, reasoned, repo-owned runner exceptions for non-PR project jobs. Exceptions SHALL NOT authorize standard verification jobs, missing checks, or unverified trigger events.

#### Scenario: Isolated release job

- **WHEN** a non-PR production job matches its reviewed workflow, job ID and literal self-hosted runner labels
- **THEN** conformance accepts the runner without changing other safeguards

#### Scenario: Invalid exception

- **WHEN** an exception is missing, unused, duplicated, wildcarded or applies to a standard job
- **THEN** conformance rejects it

### Requirement: Canonical shared skills alias

The upgrader SHALL support the exact internal Claude-to-Codex skills directory alias, verify matching owned bytes and modes, and preserve the alias while installing the shared skill once. Other symlinks and escapes SHALL remain invalid.

#### Scenario: Existing internal alias

- **WHEN** the two owned skill paths refer to the verified canonical internal directory
- **THEN** bootstrap, upgrade and verification accept the identical files and preserve the alias

#### Scenario: Unsafe or divergent alias

- **WHEN** the alias escapes, targets another directory or would install differing release bytes
- **THEN** the upgrader refuses the change

### Requirement: Optional nightly parallelism

The nightly workflow MAY use a static group matrix with failure propagation and explicit group arguments. Required PR verification SHALL retain the existing single check lane, and serial nightly behavior SHALL remain available.

#### Scenario: Independent nightly groups

- **WHEN** a repository opts into the reviewed static nightly matrix
- **THEN** each declared group receives its exact argument and any group failure makes the nightly workflow fail
