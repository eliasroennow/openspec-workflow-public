## Why

Mergify's default queue-state labels conflict with the six-name canonical label policy introduced in v0.2.2. Infrastructure PR #409 demonstrates repeated automatic queued/dequeued label writes and a blocked queue. Disable the producer rather than allowing additional labels.

## What Changes

- Explicitly disable queued, dequeued and checking labels in the common Mergify merge queue configuration.
- Regression-test the configuration and continued rejection of queue-state names by the label gate.
- Permit exact reviewed non-PR runner exceptions, the existing canonical shared skills alias, and optional explicit nightly group parallelism.
- Include fixes and recovery guidance in v0.2.4.

## Capabilities

### New Capabilities

### Modified Capabilities

- engineering-workflow: queue-state compatibility and repo-owned operational portability without weakening verification.

## Impact

Common workflow-owned merge policy, existing tests, release notes and adoption guidance. No new label, service or merge authorization exception. The candidate requires independent review and a real post-adoption queue pilot.
