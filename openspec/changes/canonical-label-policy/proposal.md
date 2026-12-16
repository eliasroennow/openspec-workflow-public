## Why

Agents should reason and implement, while deterministic software enforces workflow invariants. The current label synchronizer provisions six labels but permits arbitrary extra labels and only checks particular legacy or risk labels. Close that gap without a second workflow engine.

## What Changes

- Define one canonical registry for the six existing labels and archive extra repository labels, with verified readback.
- Enforce exact allowed names at existing intake, claim, handoff, risk and PR gates without changing valid combinations.
- Refresh the live gate on label events; retain periodic reconciliation and explicit migration guidance.

## Capabilities

### New Capabilities

### Modified Capabilities

- engineering-workflow: canonical label policy independent of agent compliance.

## Impact

Shared CI modules, existing GitHub Actions, Mergify, adoption documentation, and regression tests. No new service, separate state store or mandatory actor allowlist. This draft candidate requires normal independent planning/review before release.
