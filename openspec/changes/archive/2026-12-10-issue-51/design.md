# Design

## Context

The current verifier accepts an issue risk label only if a configured user applies it directly or through one specific user-authenticated App. Installation bots have a different actor type and fail. Actual Infrastructure PRs #385/#387 exhibit this behavior. The owner explicitly chose agent-independent classification: agents can reason with the human and label scoped work, or apply the risk explicitly directed by the human.

The current repository has an active native ruleset, admin PR-only override and Mergify Exempt. There are no published releases. The first release is pre-1.0 because the complete server worker enforcement pilot remains outstanding.

## Goals / Non-Goals

**Goals**

- Any native valid issue risk label applied by any GitHub-authorized writer can establish the classification; no actor/App allowlist or manual human relabeling.
- Keep the same check names and enforce current risk and a conservative historical floor. Preserve native handoff, holds, CI and independent High/protected-path review.
- Document natural-language scoping before OpenSpec, selection and handoff responsibilities, and precise trust trade-offs.
- Produce a versioned migration procedure and optional owner-controlled ruleset JSON for new adopters.

**Non-Goals**

- Claiming that an agent-selected risk label proves a human authorized it, or that a malicious writer cannot initially underclassify work.
- Automating selection of unselected Backlog planning work, creating a new approval database, custom skill or separate dispatch process.
- Changing active repository settings, bypassing the independent review gate, or automatically updating consuming repositories.

## Decisions

1. **Risk classification, not human signature.** Require the same valid, unambiguous risk label on the native issue and PR, with PR risk at least as high as the issue's recorded risk. No actor, token type, App ID or login is part of classification acceptance. Preserve GitHub native label history as evidence. Read all pages, reject inconsistent history, and use the highest previously applied canonical risk as a conservative floor. A lower current label cannot authorize unattended merge; restore the higher classification or obtain independent PR review for an exceptional correction. Record classification after scoping rather than applying tentative labels. Missing/unverifiable/invalid labels and history fail closed. Keep existing technical check names `verified-issue-risk-low` and `verified-issue-risk-normal`. A Normal floor cannot authorize a Low PR; a High floor authorizes neither unattended path. Independent human approval is still the explicit alternative in Mergify. Preserve exact phase issue identity, branch, unique head linkage and hold/legacy rejection.
2. **Trust boundary.** Any actor with issue write permission can initially underclassify a change; this is intentionally a delegated judgment model rather than independent human authorization. Protected-path and High-risk PR review remains enforced by Mergify. No ordinary worker ruleset bypass. No guarantee that the agent's initial risk judgment, scope or dependency declaration is correct. Native Todo remains owner selection for planning; implementation eligibility remains automatic only after verified dependencies.
3. **Portable refresh.** Remove approver/App environment variables from the risk-check job (human reviewer login in Mergify remains project-configured). Provide a manual default-branch dispatch for a specific phase issue to refresh open PR risk checks after upgrading, without relabeling or pushing dummy commits. Existing issue and PR events remain. Use the same per-phase concurrency group and read trusted default-branch code. Document the refresh command and existing asynchronous limitations.
4. **Agent guidance.** Initial discussion and issue creation can be ordinary natural-language scoping, optionally using native OpenSpec explore for architectural investigation; do not require a separate custom skill. Once the selected plan is claimed, use native OpenSpec propose to create artifacts. Planner labels both the plan and the eventual implementation issue according to each phase's actual risk; agent may classify from scoped judgment or explicit owner direction. Record rationale. Builders may raise risk, not lower the recorded floor. Update existing instructions, forms and adoption checklist.
5. **Versioned distribution.** First pre-1.0 release `v0.1.0` of the shared workflow, distinct from `.openspec-version` (upstream CLI). Consuming repos record tag and exact commit SHA in a small `.openspec-workflow-version` file, copy/merge shared files via reviewed PR preserving project-local code, specs, commands, credentials and settings. Existing copies upgrade the risk verifier, tests, workflow, guidance and matching Mergify config together. Use native release notes and GitHub release UI/CLI; no custom installer. Publish only after the actual protected implementation merge, not a feature-branch build. If publication is unavailable, provide the exact remaining owner action rather than claim release.
6. **Ruleset profiles.** Keep the disabled strict JSON baseline unchanged and add a disabled `main-protection-owner.json` with the same protections plus RepositoryRole 5, `pull_request` bypass. The guide and tests distinguish profiles; use the owner profile for personal repositories when explicitly selected. The role applies to all administrators and owner-authenticated agents may share it; no ordinary agent bypass. Do not edit actual imported rulesets.

## Risks / Trade-offs

Accepting agent classifications reduces independent oversight for initial Low/Normal risk assignments. The owner explicitly chooses this convenience. Historical risk checks prevent silent downclassification after it was recorded, not incorrect initial classification. The normal merge policy still requires CI, verified native phase handoff, no hold and independent review for High/protected changes. The implementation alters protected policy files and therefore requires independent review. The current chat connector acts as the owner; do not bypass the gate to publish a release.
