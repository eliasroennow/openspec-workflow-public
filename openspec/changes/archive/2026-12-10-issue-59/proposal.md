# Proposal

## Why

The infrastructure v0.2.0 adoption demonstrated unnecessary manual field-ID and legacy-cutoff setup, conflicts from renamed AGENTS headings and project-local skill tests. The owner requested deterministic onboarding improvements. The subsequent live intake run reproduced a transient dependency-count mismatch; exact resume recovered it. Infrastructure also reported parent validation and overly broad Canvas stop wording. The complete pilot report identified lost unpushed planning work after failed intake, missing credential injection, and approved maintenance PRs that never entered the queue. The owner explicitly authorized including the remaining corrections before publishing v0.2.1.

## What Changes

- Discover repository-native issue types and field definitions with ordinary repository-scoped credentials; generate the target policy deterministically and freeze the original migration cutoff.
- Introduce stable managed instruction boundaries and a guarded update/check command; preserve all project-local instructions.
- Retry only bounded, read-only verification of successfully submitted native relationship writes; no blind mutation retry.
- Validate organizational parent issues without requiring phase/risk, while retaining strict executable issue validation.
- Require a durable committed and pushed plan checkpoint before creating its implementation handoff; use existing Git refs, not a separate recovery store.
- Automatically queue independently approved maintenance PRs using native Mergify conditions, preserving every existing protection and full CI.
- Document project-local skill/format checks, precise failure handling and the one-time setup/credential prerequisites. Prepare v0.2.1 release notes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `engineering-workflow`: deterministic onboarding, managed instruction updates and robust native intake.

## Impact

Shared setup/intake code, tests, managed AGENTS guidance, adoption docs and version notes. No changes to consuming repositories, live account settings, current infrastructure pilot, existing risk/approval protections, canonical metadata, dependencies or atomic dispatch.
