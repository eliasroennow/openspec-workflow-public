## MODIFIED Requirements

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

### Requirement: Versioned workflow adoption

The shared workflow SHALL publish identified releases from reviewed and verified default-branch revisions. Adopting repositories SHALL record the shared release tag and commit separately from the upstream OpenSpec version. They SHALL upgrade through guarded changes that preserve project-local configuration and specifications.

#### Scenario: Existing repository upgrades

- **WHEN** an adopting repository moves to a new workflow release
- **THEN** it updates the related shared files together, preserves local configuration, runs checks, and refreshes affected open phase PRs using the new trusted verifier

#### Scenario: Unmerged change

- **WHEN** a workflow implementation PR has not merged
- **THEN** its revision is not published as a stable shared release

## ADDED Requirements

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

An adopter PR SHALL count as an exact release upgrade only when all of these hold. The recorded tag is a published, non-draft upstream release. Its commit equals the recorded commit and is on upstream main. It is newer than the base release. Every workflow-owned file and the managed block equal that release byte for byte. The lock equals the release lock. Only owned paths, release records or the managed block changed, and no workflow file changed.

#### Scenario: Exact upgrade

- **WHEN** a `task/issue-N` PR produced by `./dev upgrade` to a published release changes no workflow file and is labelled `risk:normal`
- **THEN** `verified-merge-gate` is success and the PR merges by itself after all checks pass

#### Scenario: Upgrade with one changed byte

- **WHEN** an upgrade PR changes one byte of a workflow-owned file and regenerates the lock
- **THEN** the lock differs from the published release, and the PR is forced to `risk:high`

#### Scenario: Fake release record

- **WHEN** the recorded tag is unpublished, a draft, points to another commit, or names a commit that is not on upstream main
- **THEN** the PR is not an exact upgrade

#### Scenario: Upstream unreadable

- **WHEN** the verifier cannot read the upstream release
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

The merge policy SHALL require `risk:high` with owner approval for any PR that changes a file under `.github/workflows/` or an alternate Mergify configuration path. No check result SHALL satisfy this rule, because a changed workflow can publish any context name.

#### Scenario: Edited verifier workflow

- **WHEN** a PR edits `.github/workflows/pr-labels.yml` or `risk-floor.yml` so that a check always passes
- **THEN** it cannot merge without `risk:high` and owner approval

#### Scenario: Upgrade that changes workflows

- **WHEN** an exact release upgrade changes a workflow-owned workflow file
- **THEN** it needs `risk:high` and owner approval

### Requirement: Workflows cannot publish merge contexts

Trusted conformance SHALL reject any workflow outside the byte-verified workflow-owned set that lacks explicit top-level permissions, or that grants `checks: write`, `statuses: write` or `write-all` at the workflow or job level.

#### Scenario: Project workflow with check write

- **WHEN** a project workflow grants `checks: write`
- **THEN** `pr-labels` fails and the upgrade preflight reports the finding

#### Scenario: Missing permissions

- **WHEN** a project workflow has no top-level `permissions` key
- **THEN** `pr-labels` fails
