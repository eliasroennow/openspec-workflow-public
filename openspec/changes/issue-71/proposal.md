## Why

Consumer rollout exposes unnecessary coupling between project internals and the shared workflow, an old-policy upgrade deadlock, and incomplete fleet visibility. Agents reason and implement. Deterministic software enforces workflow invariants. Individual projects retain control over their legitimate operational requirements.

## What Changes

- Limit conformance to real shared interfaces and preserve exact runner declarations.
- Support scoped external operational dispatch without relaxing PR authorization.
- Add a read-only, actionable upgrade preflight and supervised bootstrap recovery.
- Enroll all six repositories, mint scoped App credentials, and distinguish migration from actual installed-release drift.
- Exercise representative consumer configurations and require live queue pilots before unattended adoption.

## Capabilities

### New Capabilities

### Modified Capabilities

- engineering-workflow: portability, migration diagnostics, and release-aware fleet reporting.

## Impact

Shared validation, upgrade interface, upstream-only fleet workflow, docs and tests. No new service, consumer mutation, worker Administration permission, or permanent queue-label exception.
