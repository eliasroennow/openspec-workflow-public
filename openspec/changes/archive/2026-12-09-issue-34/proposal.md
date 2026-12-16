# Proposal

## Why

PR #33 passed the technical checks but was merged while Mergify Merge Protections was failing. GitHub did not require the protection check, so the existing merge policy was not enforced against direct merges. We need a repeatable, native GitHub configuration that can be adopted by every project without building another policy engine.

## What Changes

- Provide an importable native GitHub branch ruleset baseline and concise repository-administrator setup and verification instructions.
- Require the existing CI and Mergify checks from their actual app sources, while retaining the existing Mergify queue, risk rules, and protected-path approval policy.
- Reuse the server-side GitHub App identity for Agent Canvas PR authorship and verify independent owner review. Do not register another app unless the existing one is unsuitable.
- Keep ruleset activation a deliberate, manual administrator operation. Separate the reviewed repository artifacts from evidence that the actual settings and live enforcement have been verified.
- Establish a safe rollout and recovery procedure; do not add a custom ruleset installer, dispatcher, approval engine, or another merge queue.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `engineering-workflow`: native GitHub enforcement, independent agent identity, and repeatable administrative adoption.

## Impact

Shared ruleset template, repository adoption documentation, and verification instructions. No application changes, new credentials, or live GitHub settings changes in the planning PR. The implementation is high risk insofar as it defines safeguards; actual activation is a separate authorized administrative action.
