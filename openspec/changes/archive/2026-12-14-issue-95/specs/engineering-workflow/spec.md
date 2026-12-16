## MODIFIED Requirements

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

## ADDED Requirements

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
