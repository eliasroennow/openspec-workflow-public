# Proposal

## Why

Initial GitHub issue intake is currently agent prose rather than a reusable skill with mechanical validation. The owner has configured native Feature, Bug, Task and Harness issue types, Priority and Effort, and requested deterministic work selection and organization.

## What Changes

- Add one portable `scope-work` skill for initial scoping, classification, dependency and optional sub-issue/artifact organization, plus the same deterministic intake operation for implementation handoff.
- Validate canonical native metadata, verify writes, and reject malformed new work at claim and phase merge boundaries.
- Add deterministic priority-aware `claim-next` to the existing native lifecycle; preserve atomic branch reservation and dependency proof.
- Document one-time account/repository preflight, bounded v0.1.0 migration, and versioned v0.2.0 adoption. Preserve existing OpenSpec skills, risk floor, merge policy and native lifecycle.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `engineering-workflow`: native intake metadata, hierarchy, deterministic dispatch and migration.

## Impact

Shared agent instructions, one skill in both supported tool discovery locations, issue intake/metadata and existing lifecycle/phase verification code and tests, project-local setup policy and adoption docs. No new custom database, GitHub Projects, dispatcher service, account configuration changes or active ruleset changes.
