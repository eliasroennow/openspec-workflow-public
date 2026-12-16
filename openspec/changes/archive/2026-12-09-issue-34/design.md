# Design

## Context

The repository already has an always-present GitHub Actions `check`, Mergify Merge Protections, and a serial Mergify merge queue. It currently has no active branch ruleset. PR #33 confirms the check sources on this repository: GitHub Actions (`github-actions`, app ID 15368) and Mergify (`mergify`, app ID 10562). The GitHub connection used in this chat acts as `eliasroennow`; the user reports that the servers already use a dedicated GitHub App. That server identity must be verified, not assumed from commit authorship.

GitHub rulesets are native repository settings; a committed JSON file alone has no effect. Private repository eligibility depends on the repository owner's GitHub plan. The owner must confirm eligibility and administration access.

## Goals / Non-Goals

**Goals**

- A reviewable, reusable ruleset configuration that a repository administrator can import through the native GitHub UI.
- Preserve verified Low/Normal unattended merging and independent High-risk/protected-path review.
- Deny ordinary agent bypass, require genuine CI and Mergify status checks, and prevent routine direct writes to the default branch.
- Document and validate a rollout that does not strand review-gated PRs.

**Non-Goals**

- Automatic ruleset installation or a second rules engine.
- Changing the current risk-floor algorithm or removing approval safeguards.
- A second merge queue, additional status labels, or a new GitHub App when the existing server App works.
- Activating production settings during the planning PR, committing credentials, or declaring a live pilot passed without evidence.

## Decisions

### Native ruleset baseline

Add a native GitHub importable JSON example, preferably initially disabled for review, plus an adoption guide linked from the existing setup checklist. Target the default branch (GitHub's native default-branch selector where supported); allow PR merge commits to remain compatible with the existing Mergify merge method. Set the following intended active configuration:

| Setting | Intended value |
| --- | --- |
| Require pull request | Enabled |
| Required CI status | `check`, expected source GitHub Actions |
| Required policy status | `Mergify Merge Protections`, expected source Mergify |
| Required blanket approving reviews | Zero |
| Dismiss stale approvals | Enabled where supported; verify effect in practice |
| Require most recent push approval | Disabled as a blanket requirement |
| Block branch deletion and force pushes | Enabled |
| Native GitHub merge queue | Disabled |
| Bypass | Mergify App in documented Exempt mode only |
| Ordinary builders or reviewers bypass | None |

Use the official GitHub import/export format, not a bespoke configuration schema. Resolve and verify the actual installed app identities and required-check names on each consuming repository before activation. Do not use any-source status checks or substitute a workflow-generated imitation of the Mergify check. Keep Mergify's documented compatible ruleset configuration; verify up-to-date behavior and absence of a circular check/queue dependency using actual PRs. Prefer current-base validation for direct merges, and the Mergify queue's revalidation against the latest base. Protect the actual CI entry points and agent instructions through the existing protected-path policy.

Mergify's documentation explains that some GitHub review requirements have limitations when blanket approvals are zero. Do not turn on a blanket one-review rule just to resolve this; that would defeat unattended Low/Normal work. Verify stale high-risk approval invalidation on a new head. If that cannot be enforced reliably, leave unattended merge rollout unverified and bring the specific gap back for a separate approved fix.

### Identity and administrative boundary

Use the existing server GitHub App's installation-token authentication for Git operations and opening PRs through GitHub CLI/API. Verify that a real agent-authored PR reports a distinct bot account; commit metadata and a user access token are not sufficient. Grant only the repository permissions needed for contents, issues and pull requests, with checks/actions read if needed and workflow writes only for specifically authorized maintenance. Normal workers have no Administration write permission or ruleset bypass.

The owner remains the reviewer and explicitly authorizes risk on the corresponding issue under the existing policy; a bot's self-assigned risk is not approval. Keep the App private key in the server credential store, mint short-lived installation tokens, and never commit or paste secrets. No new identity or credential storage is needed if the existing setup satisfies these conditions.

### Rollout and evidence

1. Confirm GitHub plan eligibility, installed apps, existing policy settings, actual status-check sources, and the existing server App's identity. Demonstrate a distinct bot-authored PR and owner review before enabling strict enforcement.
2. Produce an importable template and concise manual steps. Validate the JSON against the official GitHub ruleset import/API format and review it against the current Mergify guidance. Test import and settings in a suitable disposable repository if available; keep external actions restricted to authorized test environments.
3. Complete the reviewed implementation PR and native OpenSpec archive. Only after the artifacts are on main, have the repository administrator import/review the baseline, select the real sources and Mergify bypass, and activate it. Do not grant the builder administrative access to perform this.
4. Record live pilot evidence separately in the adoption checklist or issue discussion: blocked direct merges without required checks or approval, allowed verified Low/Normal merge, blocked High/protected change until independent owner approval, stale approval invalidation, and no agent bypass. Check that the normal queue and protected paths work. A production activation and live pilot are operational acceptance steps; if not yet performed, explicitly mark them pending. Do not present an importable file or successful unit tests as live enforcement.
5. For recovery the owner may deliberately disable or correct the ruleset through settings, document the reason, then restore and reverify it. Do not maintain a broad permanent bypass or give ordinary workers recovery authority.

## Risks / Trade-offs

The Mergify Exempt bypass is intentional for the queue; Mergify must itself enforce the existing merge policy because GitHub's ruleset does not gate exempt actions. Zero blanket approvals preserves automated Low/Normal merging but makes verifying stale approval handling important. A user-authenticated PR cannot be independently approved by that same user. Ruleset activation can block all merges if the check source or queue configuration is wrong. Review the template and prove the identity first; keep a clear owner recovery procedure. No repository setting or agent credential is changed by this plan.

## References

- https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository
- https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/managing-rulesets-for-a-repository
- https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets
- https://docs.mergify.com/merge-queue/github-rulesets/
- https://docs.mergify.com/merge-protections/setup/
- https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation
