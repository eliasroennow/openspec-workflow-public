## Why

Give independent planning and implementation agents explicit, native GitHub work items with a reproducible handoff and a single required CI check.

## What Changes

- Adopt two issue forms, deterministic branch conventions and native dependency handoff.
- Validate plan-only PRs separately from implementation and maintenance PRs.
- Verify completion and native archive output without reimplementing OpenSpec.
- Preserve the existing optional merge risk policy, adjusting only the phase branches and issue type compatibility.

## Capabilities

### New Capabilities

### Modified Capabilities

- engineering-workflow: add two-phase issue handoff and deterministic phase validation.

## Impact

Issue forms, labels, agent guidance, CI, existing optional risk workflow and adoption documentation. This is a bootstrap maintenance change because the phase gates are not yet installed on main.
