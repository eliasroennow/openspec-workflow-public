## ADDED Requirements

### Requirement: Coalesced lifecycle events

The trusted lifecycle SHALL run only for event types that can change lifecycle state. It SHALL execute at most one reconciliation at a time per repository, so that a burst of events is coalesced into a bounded number of runs. A coalesced or replaced event SHALL never cause its changed item to be skipped.

#### Scenario: Burst of events

- **WHEN** several issue and pull request events for different items arrive while a lifecycle run is executing
- **THEN** at most one further run waits, and that run reconciles every item changed since the last completed run, including the items whose own runs were replaced

#### Scenario: Unaffected event

- **WHEN** an issue is assigned or unassigned, or a pull request from a non-phase branch changes
- **THEN** no lifecycle reconciliation runs for that event

### Requirement: Scoped event reconciliation

An issue, pull request or default-branch push event SHALL reconcile only the following, and its number of GitHub requests SHALL NOT grow with the number of open phase issues or pull requests:
- the items changed since the start of the last lifecycle run that completed its whole scope, including native field or type writes and replaced pull request events that leave `updated_at` unchanged;
- the event's own item;
- the direct dependency neighbours of those items;
- the phase gates of those items.

#### Scenario: Event run on a busy repository

- **WHEN** one phase issue changes in a repository with 200 open plan issues, 200 open implementation issues and 40 open phase pull requests
- **THEN** the event run makes the same number of GitHub requests as in a repository with 5, 5 and 2, and refreshes only the changed issue, its dependency neighbours and their gates

#### Scenario: Dependency neighbour

- **WHEN** a planning issue closes as completed after its PR merges
- **THEN** the same event run re-evaluates the implementation issue it blocks

#### Scenario: Field write without an updated timestamp

- **WHEN** a native Priority or Effort field is written on a phase issue and its `updated_at` does not change, and the run for that event is replaced
- **THEN** the run that replaced it still reconciles that issue and refreshes its gate

#### Scenario: Replaced pull request push

- **WHEN** a head push to a phase pull request starts a lifecycle run that is replaced while pending
- **THEN** the run that replaced it still refreshes that pull request's gate for the new head

### Requirement: Full lifecycle sweeps are limited

A full sweep of every open phase issue and phase pull request SHALL run only on schedule, manual dispatch, repository label changes, a rate-limit retry, or when no recent completed run bounds an event run's scope.

#### Scenario: Unbounded scope

- **WHEN** no lifecycle run has completed its scope within the last 24 hours, or the changed-item list exceeds its bound
- **THEN** the event run performs a full sweep instead of a partial one

#### Scenario: Scheduled backstop

- **WHEN** the schedule or a manual dispatch starts the lifecycle
- **THEN** it reconciles every open phase issue and refreshes every open phase gate

### Requirement: Invalid items do not stall reconciliation

An item that fails an invariant SHALL fail closed on its own phase gate and be reported in the run. The run SHALL still reconcile the rest of its scope and count as complete. Only a failure that prevents the run from completing its scope SHALL fail the lifecycle job.

#### Scenario: One invalid item

- **WHEN** one changed item fails an invariant during an event run
- **THEN** that item's gate fails, the failure is reported in the run, and the other items in scope are still reconciled and their gates refreshed

### Requirement: Observable lifecycle API budget

The lifecycle SHALL record the rate-limit headers of every GitHub response. For each run and token it SHALL log the limit, used, remaining and reset values and the run's own request count. A request-count model in the required tests SHALL replay the busiest measured hour (170 lifecycle runs) and fail when the replay uses 25% or more of the read budget.

#### Scenario: Run log

- **WHEN** a lifecycle run finishes in any outcome
- **THEN** its log shows each token's limit, used, remaining and reset values and the run's request count per token

#### Scenario: Budget regression

- **WHEN** a change makes the replayed busiest measured hour use 25% or more of the read budget
- **THEN** the required check fails and reports the modelled request count

### Requirement: Repository App read token

When a repository configures its own GitHub App for the lifecycle, the lifecycle SHALL use a read-only installation token limited to that repository for reads. Every write, including the phase gate, SHALL stay on the built-in workflow token, so that the gate's publishing identity is unchanged and the lifecycle's own writes trigger no workflow runs. Without that App configuration, or when the token cannot be minted, the lifecycle SHALL read with the workflow token and log why.

#### Scenario: App configured

- **WHEN** a repository sets its lifecycle App client ID and private key
- **THEN** lifecycle reads use that App's read-only token for the repository, gate and status writes use the workflow token, and the run logs the read identity

#### Scenario: App not configured or mint fails

- **WHEN** no lifecycle App is configured or minting its token fails
- **THEN** the run continues with the workflow token for reads and logs that it fell back and why

### Requirement: Rate-limited lifecycle ends neutral

The lifecycle SHALL treat any of the following as a rate limit:
- a 403 or 429 response with `x-ratelimit-remaining: 0`, a `retry-after` header or GitHub's secondary rate limit message;
- a GraphQL `RATE_LIMITED` error;
- its own budget reserve being reached.

On a rate limit it SHALL stop the pass, mark its pending phase gates `neutral` with the reset time at once, and not fail the job for a first limit. A gate SHALL never be `success` without verification in the current pass.

#### Scenario: Primary rate limit during a run

- **WHEN** a GitHub request returns 403 with `x-ratelimit-remaining: 0` while gates are pending
- **THEN** those gates end `neutral` at once with a "rate limited, try later" title and the reset time, and the lifecycle job retries instead of failing

#### Scenario: Secondary rate limit

- **WHEN** a GitHub request returns 403 or 429 with a `retry-after` header
- **THEN** the run ends neutral as for a primary limit and its retry waits at least the indicated time

#### Scenario: Neutral never authorizes

- **WHEN** a phase pull request's gate is `neutral` after a rate limit
- **THEN** no earlier successful gate remains in effect and the pull request is not authorized to merge until a later pass publishes `success`

### Requirement: Non-rate-limit failures fail closed

Every 403 without rate-limit evidence, every other API failure and every invariant failure SHALL fail closed. The log SHALL show the response status and rate-limit headers.

#### Scenario: Permission error

- **WHEN** a GitHub request returns 403 without rate-limit evidence
- **THEN** the affected gates fail, the job fails, and the log shows the status and rate-limit headers

### Requirement: Rate-limit retry without the schedule

After a rate-limited pass, the same lifecycle job SHALL wait for the reset and reconcile again with a full sweep. It SHALL NOT depend on the schedule, a new event or an additional workflow job. The run SHALL count as having completed its scope, and end successfully, only when that retry completes.

#### Scenario: Retry after the reset

- **WHEN** a lifecycle run ends neutral because of a rate limit and no further event arrives
- **THEN** a full reconciliation runs after the reset time and refreshes the neutral gates

#### Scenario: Retry is limited again or interrupted

- **WHEN** the retry is itself rate limited, or the job times out or loses its runner before the retry completes
- **THEN** the run does not end successfully and never counts as having completed its scope, a second limit is visible as a failed job, and a later run still reconciles the items it did not finish
