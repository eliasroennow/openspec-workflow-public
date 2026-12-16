# Proposal

## Why

The owner enabled the native branch ruleset after the successful Low-risk pilot (PRs #44 and #45). GitHub now reports that the default branch is protected. The repository has an explicitly selected administrator pull-request-only override, and automatic branch deletion is enabled. The reusable adoption instructions should capture the complete setup and the limits of the demonstrated enforcement, not merely the original import procedure.

## What Changes

- Consolidate the portable human-initiated workflow setup and verification checklist in the existing root README and adoption checklist.
- Document the owner's optional PR-only override as a deliberate exception to the strict Mergify-only baseline, without granting ordinary workers a bypass.
- Exercise the active ruleset with a held planning PR and an authorized automatic merge, then a Normal-risk documentation implementation and native cleanup.
- Record configuration, observed test results and outstanding independent-identity and negative enforcement tests separately.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `engineering-workflow`: ruleset compatibility, opt-in administrator recovery, human authorization and complete repository adoption.

## Impact

Root adoption documentation and native specification only. No changes to executable safeguards, the strict import JSON, protected workflow/configuration files, repository settings, or credentials.
