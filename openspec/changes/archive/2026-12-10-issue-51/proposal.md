# Proposal

## Why

Agent Canvas installation bots can classify work but their risk labels fail the current actor-specific verifier. In infrastructure-project, PRs #385 and #387 pass technical and handoff verification but remain blocked. The owner chooses to delegate risk classification to any authorized issue writer rather than require redundant human label application.

## What Changes

- Accept valid native issue risk labels regardless of whether a human or authorized agent applies them.
- Preserve the issue risk floor, reject silent downgrades, retain independent High/protected review and existing CI/handoff/hold policy.
- Clarify scoping, OpenSpec planning, work selection and the security trade-off.
- Prepare the first versioned release and documented migration from existing local copies.
- Add an optional owner-controlled importable ruleset profile, leaving the strict baseline intact.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `engineering-workflow`: delegated risk classification, deterministic risk floor, release adoption and optional ruleset profile.

## Impact

Risk verification and tests, its trusted workflow, Mergify wording, agent instructions, templates, portable setup and release documentation. No change to active repository settings, credentials, required status context names, native phase/claim rules or independent High/protected review.
