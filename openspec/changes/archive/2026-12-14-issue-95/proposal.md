# Proposal

## Why

An independent review of #94 found two ways around the new merge gate (#95). First, `check-success = @github-actions/verified-merge-gate` only proves the context came from GitHub Actions. A workflow pushed on any other branch can publish a fake success on another PR's head. The gate's own code, its manifest and `.mergify.yml` are then protected by that one check alone, so a `risk:normal` PR can weaken them without Elias. Second, the exact-upgrade exemption accepts any published tag whose commit is reachable from upstream main. An older, weaker main commit re-tagged as a higher version, or an unreviewed side commit of a merged PR, both pass. Releases are held until this is fixed. Elias chose option A on 2026-12-14; a dedicated App (option B, #96) follows separately.

## What Changes

- The existing native Mergify rule that no check can satisfy ("Workflow and Mergify changes need risk:high") also covers the gate's own code, `workflow-ownership.json` and every Mergify configuration file name, including `.mergify.yml` and `.mergify.yaml`. These PRs need `risk:high` and `approved-reviews-by = eliasroennow`, whatever checks report, and an exact release upgrade that changes them needs it too.
- Gate code is defined from data: every module the trusted verifiers that publish merge contexts (`ci/risk-floor.mjs` and `ci/lifecycle.mjs`) load, directly or indirectly. A test computes that set and fails when the Mergify rule names a different set.
- The exact-upgrade exemption requires the release commit to be strictly ahead of the adopter's installed release commit (the compare API reports `ahead`) and to lie on upstream main's first-parent line. A re-tagged older or identical commit and a side commit of a merged PR are not exempt.
- Tests reproduce both bypasses and show they are refused. Low and normal PRs that change no gate file still merge by themselves.
- The managed AGENTS.md block, README, ONBOARDING, the rulesets README, the gate's failure text and CHANGELOG say that an exact upgrade merges at `risk:normal` only when it changes no workflow file, no Mergify configuration and no gate code.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `engineering-workflow`: the owner-only rule now covers every Mergify configuration file name; a new requirement makes gate code and the ownership manifest always need the owner; the exact release upgrade must move forward on upstream main's first-parent line.

## Impact

- Shared release files: `.mergify.yml`, `ci/merge-gate.mjs`, `ci/merge-gate.test.mjs`, `ci/ruleset-template.test.mjs`, the managed AGENTS.md block, `.github/ONBOARDING.md`, `.github/rulesets/README.md`.
- Repo-owned files: `README.md`, `CHANGELOG.md`.
- Adopters: after the next release most `./dev upgrade` PRs change gate code, so they need `risk:high` and Elias's approval until option B (#96) lands. The upgrade that brings this release changes `.mergify.yml` and is `risk:high` in any case.
- No new credential, workflow or check context. The implementation PR edits `.mergify.yml` and the gate, so it is `risk:high`.
