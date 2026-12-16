# Engineering workflow

## Purpose

Define the behavior of the shared OpenSpec-based development and optional GitHub merge workflow.

## Requirements

### Requirement: Native OpenSpec planning

The workflow SHALL use the official OpenSpec spec-driven schema and native skills for change planning, implementation and archiving. It SHALL NOT require a second planning format or custom issue queue.

#### Scenario: New work

- **WHEN** a user requests a new change
- **THEN** the agent uses OpenSpec to propose or explore the work and obtains approval before implementation

#### Scenario: Resuming work

- **WHEN** an existing OpenSpec change is selected
- **THEN** the agent resumes its artifacts and tasks rather than creating a duplicate issue plan

### Requirement: Project-local specifications

Each adopting project SHALL keep its own current specifications and changes version-controlled with its code. A completed change SHALL update the affected baseline specifications and archive the change in the finishing PR.

#### Scenario: Completed change

- **WHEN** an approved change has been implemented and verified
- **THEN** native OpenSpec archiving updates the baseline and preserves the completed change alongside the implementation

### Requirement: Verification

The shared repository SHALL run native strict OpenSpec validation and its risk-floor tests in the required CI check. Adopting projects SHALL also run their own relevant verification.

#### Scenario: Invalid specification

- **WHEN** strict OpenSpec validation fails
- **THEN** the required check fails

### Requirement: Risk-based merge protection

With Mergify, PRs SHALL have passing checks and exactly one valid risk label. Low/Normal phase PRs need a verified issue-risk floor or human review; valid labels from any authorized issue writer count. Silent downgrades SHALL NOT authorize unattended merge. Owner approval SHALL be required only for `risk:high` PRs; content rules force High for gate changes. A merge hold SHALL block merging. Low/Normal PRs on canonical branches SHALL queue automatically when all protections pass.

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

- **WHEN** a phase PR lacks a verified issue-risk record
- **THEN** human PR approval is required

#### Scenario: Protected configuration

- **WHEN** a PR changes a merge-gate path and is not a verified exact release upgrade
- **THEN** it can merge only as `risk:high` with owner approval, whatever label an agent applied

#### Scenario: Project file in a former protected folder

- **WHEN** a Low or Normal PR changes only project-owned files such as `ci/fallback-policy.json`, `ops/` or `contracts/` files and passes every check
- **THEN** it merges without owner approval

#### Scenario: Approved maintenance PR

- **WHEN** a `task/issue-N` PR for a verified standalone Task is labeled `risk:low` or `risk:normal`, so its approval comes from the verified Task, the label and the checks, and all applicable protections and queue conditions pass
- **THEN** it enters the same merge queue automatically without owner approval or a separate bot queue command

#### Scenario: Maintenance PR lacks approval or required protection

- **WHEN** a maintenance PR is held, failing CI, `risk:high` without owner approval, or otherwise ineligible
- **THEN** automatic merge is not authorized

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

### Requirement: Native merge enforcement

The shared workflow SHALL provide a reusable native GitHub branch ruleset configuration and manual adoption instructions for repositories using the existing Mergify merge policy. The ruleset SHALL target the default branch and require pull requests and the project's required CI and Mergify Merge Protections checks from their verified app sources.

#### Scenario: Direct merge with unsatisfied policy

- **WHEN** a non-exempt actor attempts to merge while a required technical or Mergify protection check is absent or failing
- **THEN** native GitHub enforcement blocks the merge

#### Scenario: Verified unattended merge

- **WHEN** a Low or Normal PR on a canonical branch passes its applicable CI and satisfies all existing merge protections
- **THEN** the configured Mergify queue remains eligible to merge it without an additional blanket human PR approval

#### Scenario: Protected or high-risk work

- **WHEN** a PR is classified High risk, including every PR that content rules force to High
- **THEN** independent owner approval remains required and a stale approval does not authorize an unreviewed new head

### Requirement: Ruleset compatibility and bypass

The active ruleset SHALL prevent ordinary worker bypass and destructive default-branch operations, retain the documented Mergify queue exemption, and preserve the existing conditional risk policy without a blanket approval count or a second merge queue. The strict baseline SHALL have no administrator bypass; an owner MAY explicitly opt into a documented administrator pull-request-only override.

#### Scenario: Ordinary agent attempts direct write

- **WHEN** an ordinary worker attempts to push directly to the default branch or bypass the ruleset
- **THEN** the operation is denied

#### Scenario: Deliberate administrator override

- **WHEN** the owner explicitly configures the optional administrator pull-request-only override
- **THEN** the setup documents its scope and audit procedure without granting ordinary workers bypass or treating an override as independent review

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

### Requirement: Native issue lifecycle

The workflow SHALL use native GitHub issue statuses for selection, active work, review and completion without custom status labels. A claimed open phase issue SHALL be In progress until its matching ready PR moves it to In review. Done SHALL require the matching merged finishing PR and issue closure as completed.

#### Scenario: Worker claims a selected issue

- **WHEN** a worker verifies eligibility and atomically reserves the phase branch
- **THEN** the native status becomes In progress and the worker verifies the transition before proceeding

#### Scenario: Review readiness

- **WHEN** the matching linked PR is ready for review
- **THEN** the open phase issue is In review

#### Scenario: Finished phase

- **WHEN** the matching finishing PR merges into the default branch
- **THEN** GitHub closes only its linked phase issue as completed and its native status is Done

#### Scenario: Canceled work

- **WHEN** a phase issue is canceled or marked duplicate
- **THEN** it is not treated as delivered or automatically advanced to Done

### Requirement: Verified work selection and handoff

The workflow SHALL dispatch only owner-selected planning work or eligible implementation work. An unclaimed implementation issue SHALL advance to native Todo only when its source planning PR merged, its approved change exists on the default branch and every blocker is verified complete. Risk authorization remains independent.

#### Scenario: All prerequisites complete

- **WHEN** the planning handoff and all native prerequisites are verified complete
- **THEN** the unclaimed implementation issue becomes Todo without a manual transition

#### Scenario: A prerequisite reopens

- **WHEN** a required blocker reopens or loses verified completion
- **THEN** unclaimed implementation becomes ineligible and claimed work cannot advance on the invalidated dependency

### Requirement: Exclusive phase claims

The workflow SHALL verify the native issue type, readiness, existing branch and PR evidence before reserving the unique phase branch atomically. An existing claim or phase PR SHALL be reconciled or explicitly resumed, never recreated solely because an issue status is stale.

#### Scenario: Concurrent workers

- **WHEN** two workers attempt to reserve the same phase branch
- **THEN** only the successful reservation owner may proceed

#### Scenario: Interrupted work

- **WHEN** an issue has an existing branch or PR but a stale status
- **THEN** no new claim is made and recovery uses the existing work with verified ownership

### Requirement: Native delivery dependencies

The workflow SHALL represent inter-change prerequisites using native GitHub issue dependencies. A builder SHALL have exactly one same-repository source planning dependency and may have additional delivery blockers. Every managed prerequisite SHALL have verified completed state and matching merged phase evidence; a prerequisite implementation SHALL be delivered on the default branch.

#### Scenario: Multiple prerequisites

- **WHEN** an implementation requires two independent prerequisite implementations
- **THEN** it remains ineligible until both prerequisites and its own planning handoff are verified complete

#### Scenario: A prerequisite is manually closed

- **WHEN** a managed dependency is closed without the required merged PR or is canceled
- **THEN** the dependent work remains blocked

#### Scenario: Dependency evidence unavailable

- **WHEN** a dependency is inaccessible, ambiguous or outside the verified repository scope
- **THEN** unattended progression is blocked and the unresolved prerequisite is reported

### Requirement: Current-state reconciliation

The workflow SHALL prefer GitHub's native issue/PR transitions and use a minimal trusted idempotent reconciliation path to verify and repair missing transitions. It SHALL read current state before status changes, verify the result and retain visible failures for missing or inconsistent evidence. It SHALL NOT manufacture completion or create parallel lifecycle state.

#### Scenario: Repeated or missed events

- **WHEN** an event is delivered twice, out of order or missed
- **THEN** reconciliation converges on verified native state without duplicate issues, branches or PRs

#### Scenario: Missing automatic transition

- **WHEN** GitHub has not applied a verified native lifecycle transition
- **THEN** the trusted actor repairs only the warranted transition or reports a blocking error

### Requirement: Fresh phase authorization

Phase eligibility SHALL be revalidated against current native dependencies and PR evidence before claim and merge authorization. A trusted merge gate SHALL block known invalid, missing or unverifiable phase evidence independently of risk approval. The workflow SHALL retain the existing technical check and risk policy.

#### Scenario: Dependency changes after CI

- **WHEN** a blocker changes after a technical check passed
- **THEN** the phase authorization is refreshed and cannot succeed on the known invalid handoff

#### Scenario: Failed verification

- **WHEN** a required current-state read or verification fails
- **THEN** the affected phase is not authorized by the failed verification and the failure is visible

#### Scenario: Protected configuration

- **WHEN** the lifecycle changes affect protected workflow paths
- **THEN** the existing independent review and merge policy remains required

### Requirement: Native merged branch cleanup

Adopting repositories SHALL enable GitHub's native automatic deletion of merged head branches. The workflow SHALL preserve unmerged claims and use verified PR merge and issue evidence rather than branch deletion as proof of completion.

#### Scenario: Completed phase branch

- **WHEN** a phase PR merges successfully and GitHub permits deletion of its head branch
- **THEN** native automatic cleanup removes the branch while preserving the merged PR and issue history

#### Scenario: Cleanup is blocked

- **WHEN** another protection or dependency prevents deletion of a merged head branch
- **THEN** the workflow reports the exception without deleting active or unmerged claims or weakening protections

### Requirement: Portable adoption and human authorization

The adoption instructions SHALL document native settings, required checks and sources, strict or opt-in ruleset profiles, separate worker and reviewer identities, native cleanup, and human selection with delegated risk classification. Pilot evidence SHALL distinguish observed settings, automatic queue behavior and independent non-exempt enforcement.

#### Scenario: Human-authorized change

- **WHEN** the owner authorizes the scoped work, with risk reasoned by the agent or explicitly directed by the owner
- **THEN** the planner records valid phase risk labels without redundant human labeling or actor-specific restrictions

#### Scenario: New repository adoption

- **WHEN** a repository imports the common workflow
- **THEN** the administrator verifies actual native settings and actor permissions and records pilot results before unattended rollout

### Requirement: Versioned workflow adoption

The shared workflow SHALL publish identified releases from reviewed and verified default-branch revisions. Adopting repositories SHALL record the shared release tag and commit separately from the upstream OpenSpec version. They SHALL upgrade through guarded changes that preserve project-local configuration and specifications.

#### Scenario: Existing repository upgrades

- **WHEN** an adopting repository moves to a new workflow release
- **THEN** it updates the related shared files together, preserves local configuration, runs checks, and refreshes affected open phase PRs using the new trusted verifier

#### Scenario: Unmerged change

- **WHEN** a workflow implementation PR has not merged
- **THEN** its revision is not published as a stable shared release

### Requirement: Deterministic native issue intake

The workflow SHALL provide a scoping skill and deterministic intake that validates and reads back native issue metadata and relationships. Classification remains delegated judgment. New phase issues SHALL have canonical metadata and valid risk history before claim or handoff. Unverifiable writes SHALL NOT select work or authorize a claim. Bounded read-only verification retries MAY follow successful relationship writes. Validation SHALL recognize valid non-executable organizational parents.

#### Scenario: Agent scopes new work

- **WHEN** an authorized agent classifies a scoped feature, bug, task or harness improvement
- **THEN** the intake command verifies native metadata and relationships before activating its phase or selecting the plan

#### Scenario: Missing or ignored metadata

- **WHEN** a new phase issue lacks valid native type, priority, effort or phase/risk classification, or a required write is ignored
- **THEN** the issue cannot be claimed or authorized for phase merge until corrected

#### Scenario: Upgrade from v0.1.0

- **WHEN** a repository adopts a reviewed legacy issue cutoff
- **THEN** existing issues retain bounded compatibility while new issues require complete native metadata

#### Scenario: Delayed native relationship propagation

- **WHEN** a successful relationship write is followed by temporarily inconsistent native readback
- **THEN** the intake retries bounded verification reads without repeating the mutation and activates only after the actual relationships are verified

#### Scenario: Organizational parent validation

- **WHEN** an open organizational parent has valid native metadata, no executable phase/risk and valid hierarchy without execution blockers
- **THEN** the read-only validation reports it as a valid non-dispatchable parent

### Requirement: Native organizational hierarchy

Large initiatives MAY use native organizational parent issues without executable phase labels. Phase pairs SHALL share their optional organizational parent; real delivery prerequisites SHALL remain native blocked-by relationships. OpenSpec tasks SHALL remain in the native change, and optional issue artifacts SHALL NOT replace authoritative version-controlled specifications.

#### Scenario: Multiple deliverable changes

- **WHEN** an initiative is decomposed into independent OpenSpec changes
- **THEN** its phase issues can be grouped under one parent while only actual prerequisites restrict eligibility

#### Scenario: Inconsistent hierarchy

- **WHEN** a new phase issue's parent relationship is missing, conflicting or not reciprocal with its declared handoff
- **THEN** the affected new phase handoff cannot be authorized until repaired

### Requirement: Deterministic priority dispatch

The workflow SHALL provide priority-aware selection of eligible native Todo phase issues, ordered Urgent, High, Medium, Low, then oldest creation time and issue number. Selection SHALL verify readiness, metadata, native prerequisites and claim history and reuse exclusive atomic branch creation. A failed or ambiguous reservation SHALL NOT trigger a second claim in the same invocation.

#### Scenario: Higher priority work is blocked

- **WHEN** an Urgent issue is blocked and a lower-priority issue is eligible
- **THEN** only the eligible issue may be selected

#### Scenario: No eligible work

- **WHEN** no candidate meets the verified dispatch contract
- **THEN** the command returns no claim and starts no work

#### Scenario: Concurrent dispatch

- **WHEN** two dispatchers choose the same issue
- **THEN** only the successful atomic reservation owner receives the claim and ambiguous writes require recovery

### Requirement: Deterministic onboarding and managed instruction updates

The workflow SHALL discover and validate native repository issue schema and generate the repository-local intake policy from actual native issue/PR history. Initial setup SHALL capture the migration cutoff once and subsequent setup SHALL preserve it. Managed shared instructions SHALL have stable boundaries and update only after exact comparison with a verified previous release or the identical target content. Project-local content and safety checks SHALL be preserved.

#### Scenario: Initial setup

- **WHEN** an authorized repository-scoped operator adopts the workflow
- **THEN** the setup operation discovers and validates native types and fields, captures the actual existing issue/PR cutoff, and produces the verified local policy without guessed IDs

#### Scenario: Repeated setup or upgrade

- **WHEN** a policy already exists or was staged during initial setup
- **THEN** setup preserves the original cutoff, verifies schema mapping and refuses conflicting or malformed configuration

#### Scenario: Managed instruction update

- **WHEN** an adopting repository upgrades an unchanged marked shared block
- **THEN** the update replaces only the exact managed block and preserves local instructions

#### Scenario: Conflicting local instructions

- **WHEN** markers are absent or ambiguous, or the managed block differs from the verified old and target release
- **THEN** the upgrade refuses unsafe replacement and requires explicit reviewed migration or conflict resolution

### Requirement: Durable planning checkpoint

Before implementation intake creates a handoff, the planner SHALL validate, commit and push its OpenSpec plan to the claimed remote branch. Intake SHALL verify committed native artifact evidence and a changed plan tree before writing the child. Existing merged active plans MAY support explicit recovery of an existing handoff. Full native plan CI and exclusive ownership remain required.

#### Scenario: Handoff creation fails

- **WHEN** a validated pushed plan exists and the subsequent native issue write fails
- **THEN** the plan remains recoverable from the claimed Git branch without duplicating or stealing the claim

#### Scenario: Missing remote plan

- **WHEN** the source ref is absent, only reserved at an unchanged plan tree, missing required regular artifacts or changes during verification
- **THEN** implementation intake fails before creating or modifying a handoff

#### Scenario: Existing approved plan recovery

- **WHEN** an existing exact handoff is explicitly resumed after the source plan actually merged and remains active on the default branch
- **THEN** intake can verify that durable approved plan without creating a duplicate child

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

### Requirement: Content-based merge-gate floor

A trusted verifier, running from the default-branch workflow definition and reading candidate Git objects as data, SHALL publish the context `verified-merge-gate`. The context SHALL be success only when no merge-gate path changed or the PR is a verified exact release upgrade. Its success SHALL NOT depend on PR labels. The merge policy SHALL accept a PR only when this context is success, or when the PR is `risk:high` with owner approval.

#### Scenario: Gate edit labelled normal

- **WHEN** a PR changes `ci/risk-floor.mjs` and is labelled `risk:normal`
- **THEN** `verified-merge-gate` is failure and the PR cannot merge until it is `risk:high` and the owner approves

#### Scenario: Gate edit labelled high

- **WHEN** a PR changes a merge-gate path and is labelled `risk:high`
- **THEN** `verified-merge-gate` is neutral rather than red, and owner approval is required

#### Scenario: Label changed after verification

- **WHEN** a `risk:high` gate PR without approval is relabelled `risk:normal`
- **THEN** no earlier result authorizes it, because `verified-merge-gate` was never success for that content

#### Scenario: Ordinary PR

- **WHEN** a PR changes no merge-gate path
- **THEN** `verified-merge-gate` is success

### Requirement: Exact merge-gate path list

Merge-gate paths SHALL be an exact list derived from data, not whole folders. The list covers Mergify configuration files, workflow-owned paths in the base and candidate manifests, release records, `workflow-ownership.json`, `standard-exceptions.json`, `fleet-enrollment.json`, the skills alias, the managed AGENTS.md block and every workflow file. A path counts as changed when the head differs from both the base and the merge base.

#### Scenario: Renamed or removed gate file

- **WHEN** a PR renames, deletes, re-modes or replaces with a symlink any merge-gate path, or removes it from the ownership manifest
- **THEN** the path counts as changed

#### Scenario: Unmanaged instructions

- **WHEN** a PR changes only project text outside the managed AGENTS.md block
- **THEN** the managed block is unchanged and no merge-gate path changed

#### Scenario: Branch behind base

- **WHEN** main changed a gate path after the PR branched and the PR did not touch it
- **THEN** that path does not count as changed for the PR

### Requirement: Exact release upgrades merge without owner review

An adopter PR SHALL count as an exact release upgrade only when all of these hold. The recorded tag is a published, non-draft upstream release. Its commit equals the recorded commit, lies on upstream main's first-parent line and is strictly ahead of the base release commit. Every workflow-owned file and the managed block equal that release byte for byte. The lock equals the release lock. Only owned paths, release records or the managed block changed, and no workflow file changed.

#### Scenario: Exact upgrade

- **WHEN** a `task/issue-N` PR produced by `./dev upgrade` to a published release changes no workflow file, no Mergify configuration and no gate code, and is labelled `risk:normal`
- **THEN** `verified-merge-gate` is success and the PR merges by itself after all checks pass

#### Scenario: Upgrade with one changed byte

- **WHEN** an upgrade PR changes one byte of a workflow-owned file and regenerates the lock
- **THEN** the lock differs from the published release, and the PR is forced to `risk:high`

#### Scenario: Fake release record

- **WHEN** the recorded tag is unpublished, a draft, points to another commit, or names a commit that is not on upstream main
- **THEN** the PR is not an exact upgrade

#### Scenario: Older commit re-tagged as a newer release

- **WHEN** the recorded tag is a higher version but its commit is behind, identical to or diverged from the base release commit
- **THEN** the PR is not an exact upgrade

#### Scenario: Side commit of a merged PR

- **WHEN** the release commit is reachable from upstream main only through a merged PR's branch and not on main's first-parent line
- **THEN** the PR is not an exact upgrade

#### Scenario: Upstream unreadable

- **WHEN** the verifier cannot read the upstream release, the comparison with the base release commit or main's first-parent line
- **THEN** the PR is not an exact upgrade and needs `risk:high`

#### Scenario: Upgrade bundled with other gate edits

- **WHEN** an otherwise exact upgrade also changes `standard-exceptions.json`, an alternate Mergify configuration path or the skills alias
- **THEN** the PR is not an exact upgrade

#### Scenario: Upgrade labelled low

- **WHEN** a PR changes the recorded release version or lock and is labelled `risk:low`
- **THEN** the merge policy rejects it until it is at least `risk:normal`

#### Scenario: Release source

- **WHEN** a PR in the upstream release repository changes a merge-gate path
- **THEN** no upgrade exemption applies and the owner approves it as `risk:high`

### Requirement: Workflow changes always need the owner

The merge policy SHALL require `risk:high` with owner approval for any PR that changes a file under `.github/workflows/` or any Mergify configuration file: `.mergify.yml`, `.mergify.yaml`, anything under `.mergify/`, `.github/mergify.yml` or `.github/mergify.yaml`. No check result SHALL satisfy this rule, because a workflow on any branch can publish any context name.

#### Scenario: Edited verifier workflow

- **WHEN** a PR edits `.github/workflows/pr-labels.yml` or `risk-floor.yml` so that a check always passes
- **THEN** it cannot merge without `risk:high` and owner approval

#### Scenario: Upgrade that changes workflows

- **WHEN** an exact release upgrade changes a workflow-owned workflow file
- **THEN** it needs `risk:high` and owner approval

#### Scenario: Root Mergify configuration

- **WHEN** a `risk:normal` PR, including an exact release upgrade, changes `.mergify.yml` and every check, including `verified-merge-gate`, reports success
- **THEN** it cannot merge without `risk:high` and owner approval

### Requirement: Workflows cannot publish merge contexts

Trusted conformance SHALL reject any workflow outside the byte-verified workflow-owned set that lacks explicit top-level permissions, or that grants `checks: write`, `statuses: write` or `write-all` at the workflow or job level.

#### Scenario: Project workflow with check write

- **WHEN** a project workflow grants `checks: write`
- **THEN** `pr-labels` fails and the upgrade preflight reports the finding

#### Scenario: Missing permissions

- **WHEN** a project workflow has no top-level `permissions` key
- **THEN** `pr-labels` fails

### Requirement: Gate code always needs the owner

The merge policy SHALL require `risk:high` with owner approval for any PR that changes `workflow-ownership.json` or gate code. Gate code is every repository module that the trusted verifiers publishing merge contexts load, directly or indirectly. No check result SHALL satisfy this rule, and it SHALL apply to exact release upgrades too. Repository tests SHALL fail when the rule's file list differs from that module set.

#### Scenario: Faked gate check

- **WHEN** a `risk:normal` PR changes `ci/merge-gate.mjs` or `ci/risk-floor.mjs` and a success `verified-merge-gate` context published by a workflow on another branch is present
- **THEN** it cannot merge without `risk:high` and owner approval

#### Scenario: Weakened helper module

- **WHEN** a PR changes a module that the merge-gate verifier only imports indirectly, such as the snapshot reader or the shared vocabulary
- **THEN** it cannot merge without `risk:high` and owner approval

#### Scenario: Ownership manifest edit

- **WHEN** a PR changes `workflow-ownership.json`
- **THEN** it cannot merge without `risk:high` and owner approval

#### Scenario: Upgrade that changes gate code

- **WHEN** an exact release upgrade changes a gate code file
- **THEN** `verified-merge-gate` may be success, but the PR still needs `risk:high` and owner approval

#### Scenario: New gate module

- **WHEN** a trusted verifier starts to load a module that the rule does not name, or the rule names a module it no longer loads
- **THEN** the repository tests fail

#### Scenario: Ordinary project file

- **WHEN** a `risk:low` or `risk:normal` PR changes only project files, such as `ci/fallback-policy.json` or `README.md`, and no gate code, manifest, Mergify configuration or workflow file
- **THEN** no owner-only rule applies and the PR merges by itself once every check passes
