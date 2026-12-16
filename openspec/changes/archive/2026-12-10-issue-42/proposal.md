# Proposal

## Why

GitHub's native automatic head-branch deletion is now enabled in this repository. Adopting repositories should use the same setting to avoid accumulating completed phase branches. This small, useful change also provides a live pilot of the merged native lifecycle and current handoff check.

## What Changes

- Document native automatic deletion of merged phase branches in the repository adoption checklist and README.
- Verify that the normal planning-to-implementation handoff, issue closure and GitHub branch cleanup work with no separate cleanup workflow.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `engineering-workflow`: native cleanup of successfully merged phase branches.

## Impact

Adoption documentation and baseline specification only. No changes to CI, Mergify, ruleset settings, credentials or deletion behavior for unmerged branches.
