# Native GitHub branch ruleset

Choose one disabled native GitHub ruleset import profile for repositories using the Mergify queue: [strict](main-protection.json), with Mergify Exempt only, or [owner-controlled](main-protection-owner.json), with the identical rules plus optional repository-admin PR-only bypass. The owner-controlled profile is appropriate for explicitly selected personal repositories; the strict profile remains available. These are native GitHub payloads, not an installer.

**Both files are disabled by design. Committing or importing it does not
activate or verify branch protection.** The owner must review and activate
it through GitHub Settings after the implementation PR merges.

## Prerequisites

- GitHub Pro, Team or Enterprise Cloud is needed for rulesets on private
  repositories. Public repositories support branch rulesets on GitHub Free.
  Confirm the actual account/repository entitlement; do not make a private
  repo public just to enable a rule.
- An authorized repository administrator (or a role with Edit repository
  rules permission) performs import, activation and recovery. Worker GitHub
  Apps do not receive Administration write access.
- The repo has working Mergify Merge Protections and Merge Queue, its existing
  risk-floor checks, and an always-running project CI check. The baseline
  expects the job/check names `check` and `pr-labels` (independent lightweight PR label verification) and the Mergify check named
  `Mergify Merge Protections`. Consolidate existing mandatory project tests inside `check` before retiring any redundant native check context.
- Confirm that the planner/builder can create a PR using the existing server
  GitHub App installation identity and that the owner can independently review
  that PR. Do this before strict enforcement; see the identity section below.

## 1. Review the template

| Native GitHub setting | Baseline |
| --- | --- |
| Ruleset name / target | main-protection / default branch (`~DEFAULT_BRANCH`) |
| Initial enforcement | Disabled |
| Require pull request | Yes |
| Required CI status | `check`, GitHub Actions App |
| Required label status | `pr-labels`, GitHub Actions App |
| Required authorization status | `Mergify Merge Protections`, Mergify App |
| Require branches up to date | Yes for non-exempt merges |
| Required approving review count | 0 |
| Dismiss stale approvals on push | Yes; verify behavior even with count 0 |
| Require most recent push approval / CODEOWNERS blanket requirement | Off |
| Merge methods | Preserve merge, squash and rebase; Mergify uses merge |
| Block branch deletion and force pushes | Yes |
| Native GitHub merge queue | Not enabled |
| Bypass | Strict: Mergify Exempt only. Owner-controlled: Mergify Exempt + Repository admin, PR-only |

App IDs in the example are the actual app IDs observed on this repository's
PR #33 checks: `github-actions` 15368 and `mergify` 10562. These are app
IDs, not installation IDs. Verify the app/check names and IDs again on the
target repository, rather than assuming a different CI setup uses these
values. Use the actual required check contexts, not the workflow display name.
Do not select Any source or trust a similarly named check from another app.

For example, from a read-authorized GitHub CLI session, set `repo=OWNER/REPO`
and `pr=PR_NUMBER` to an existing representative PR:

```bash
sha=$(gh api "repos/$repo/pulls/$pr" --jq .head.sha)
gh api --paginate "repos/$repo/commits/$sha/check-runs?per_page=100" \
  --jq '.check_runs[] | {name, app: .app.slug, app_id: .app.id, conclusion}'
gh api "repos/$repo/rulesets?includes_parents=true"
```

Check any existing branch protections, inherited rulesets and allowed merge
methods in Settings. Rules can layer; a pre-existing blanket approval or
native merge queue may interfere with the intended behavior. Never remove
unrelated protections without approval. Use the actual project check names in
both GitHub and the Mergify policy.

### Why these settings are necessary

GitHub requires all three checks for non-exempt merges; a green Mergify check
is not itself a GitHub enforcement rule until made required. Mergify
documents the Exempt mode for its queue. Exempt rules are not applied by
GitHub to that actor and are not injected into its queue, so the existing
Mergify rules must independently enforce technical CI, `pr-labels`, live label membership, valid risk, verified
authorization, the content-based `verified-merge-gate` and the hold label. This repository's
`.mergify.yml` already requires its CI and `pr-labels` checks and these conditions. For an existing active ruleset, first observe the new context and its app source on a representative PR, then add it without removing existing protections. Do not rely on committing the template to change live settings. Do not locally extend the shared Mergify policy. Move previously mandatory project tests into the single `check` job and verify them before a reviewed removal of redundant required contexts:
do not rely on an exempt ruleset to inject them.

Maintenance PRs on `task/issue-N` at `risk:low` or `risk:normal` use the same Mergify queue by themselves after all applicable protections pass; full CI, canonical risk, hold and `verified-merge-gate` protections remain, and only `risk:high` needs Elias's approval. The trusted lifecycle workflow also posts `verified-phase-handoff` on phase PRs, which Mergify requires independently of risk approval. The native ruleset's required Mergify check enforces this for non-exempt merges; do not make a phase-only check a blanket GitHub required context for maintenance PRs. See [native lifecycle](../LIFECYCLE.md).

The zero blanket review count preserves unattended verified Low/Normal
PRs. Mergify asks for Elias's approval only for `risk:high`; the trusted
`verified-merge-gate` context forces High for merge-gate content and a
native rule that no check can satisfy forces it for any workflow, Mergify configuration,
`workflow-ownership.json` or gate code change. Dismiss stale approvals on push is explicitly requested;
its behavior with zero required reviews must be proved on a review-gated
PR before unattended rollout. If the setting is unavailable, reset, or
ineffective, stop rollout and address the gap in a separately reviewed
change. Do not silently add a blanket approval count or relax risk gates.

The baseline requires current-base CI for ordinary direct merges. Mergify's
Exempt mode avoids its documented strict-check compatibility conflict; the
serial queue still validates against the current base. Verify the actual
queue with the pilot below. Never enable both native and Mergify queues.

## 2. Verify the existing server agent identity

Use the already registered GitHub App on the server if it has appropriate
access to the target repository. Distinguish the credentials and roles:

| Actor | Authorization |
| --- | --- |
| Human owner/reviewer | Own GitHub identity; selects work and independently approves required PR reviews |
| Agent App installation | Contents write, Issues write, Pull requests write; Actions/Checks read when needed; Metadata read |
| Authorized workflow maintenance | Workflows write only when necessary and explicitly authorized |
| Ruleset administrator | Administration write or UI administration role; separate from ordinary worker |
| Mergify App | Its installed queue permissions and documented Exempt mode |

The ordinary worker must not have Administration write or bypass. Any authorized issue writer may classify risk; this is delegated judgment, not verified human approval. Preserve Elias's review of `risk:high` PRs (including every merge-gate change) and the historical issue risk floor. A user-authenticated agent may inherit the owner's PR-only privilege; use distinct installation credentials for ordinary workers.

Keep the App private key in the server credential store. Mint short-lived,
repository-scoped installation access tokens using the official GitHub App
authentication flow (typically valid for one hour). Inject only the necessary
token into the worker's environment; do not put keys or tokens in prompts,
repo files, Git remote URLs stored on disk, or logs. Refresh short-lived
tokens before expiration. Use a secure Git credential helper for Git
operations; use installation-token authentication for PR creation too.

With the server credential provider supplying `GH_TOKEN` to GitHub CLI,
the worker can create a normal PR from its claimed branch, then the owner
can inspect its author:

```bash
gh api "repos/$repo/pulls/$pr" --jq '{author: .user.login, type: .user.type}'
```

Confirm the author is the server App's bot account, not the owner, and
test that the owner can submit an independent review. An App acting on
behalf of a user may still create a PR with that user's identity. Changing
`git config user.name` changes commit metadata, not the PR author. The
present ChatGPT connection is user-authenticated; it is not evidence that
the existing server installation identity is correctly configured.

## 3. Import and activate (administrator only)

Do this after the reviewed implementation artifacts are on the default
branch and the distinct author/reviewer pilot has succeeded.

1. Download the reviewed JSON file from the default branch. Go to repository
   **Settings → Rules → Rulesets → New ruleset → Import a ruleset**. Import
   `main-protection.json` (strict) or `main-protection-owner.json` (owner-controlled), not both. If import is unavailable, configure the same
   native fields manually. Check feature eligibility first.
2. Keep enforcement **Disabled** while reviewing. Confirm the default branch
   target, allowed merge methods, required check names and sources, zero
   blanket approving reviews, stale approval setting, and force-push/deletion
   restrictions. Add any additional project CI checks to both the ruleset and
   the Mergify policy.
3. In Bypass list, confirm the installed **Mergify** App is **Exempt**. In the strict profile it is the only bypass. In the owner-controlled profile also confirm **Repository admin → For pull requests only**, never Always or Exempt for that role. The role applies to all administrators and user-authenticated agents may inherit it. No worker App, broad team or deploy-key bypass. Only the human owner may deliberately use the override and record the rationale and unsatisfied checks in the PR. Review separately applicable queue-branch rules and confirm native GitHub merge queue is off.
4. Save the disabled ruleset. Review its settings in the UI and optionally
   export the native JSON for comparison. Confirm all prerequisite checks and
   the server identity before changing enforcement to **Active** and saving.
5. Read back the live ruleset and effective default-branch rules. In a
   read-authorized terminal:

   ```bash
   gh api "repos/$repo/rulesets?includes_parents=true" \
     --jq '.[] | {id, name, target, enforcement}'
   gh api "repos/$repo/rules/branches/main"
   # Replace main with the actual default branch if different.
   ```

   Review the full ruleset details with an administrator: the bypass list
   may be omitted for callers without administrative access. Confirm the
   active rule and genuine App sources in Settings. Export the actual
   JSON if useful for evidence; do not assume the committed disabled
   template is the active configuration.

## 4. Prove the live policy

Test in a disposable, authorized repository with comparable settings first
if available. Use benign fixtures and distinct worker/owner identities;
do not attempt destructive live pushes or merge unverified product code
to prove a point. Use a native issue and PR for each workflow phase.

- [ ] An otherwise mergeable PR lacking the genuine CI check is blocked by
  GitHub; a PR with red CI stays blocked.
- [ ] A technically green PR missing verified issue-risk classification or
  required human approval has a red Mergify check and cannot be merged
  directly by a non-exempt actor.
- [ ] A correctly authorized Low phase PR merges through Mergify without an
  extra human PR approval; repeat with Normal. Observe both phases, current
  base validation, correct issue closure and implementation handoff.
- [ ] A Normal-classified issue cannot merge a Low PR without the required
  review or corrected PR risk.
- [ ] A High-risk PR and a merge-gate change (for example a `risk:normal`
  `.mergify.yml` edit or a workflow edit) both require the owner's approval;
  a `risk:normal` PR that changes only a project file under `ci/` merges by
  itself, and a `risk:low` `task/issue-N` PR queues without approval. Test
  with the real server App author.
- [ ] A new reviewable commit after a High-risk approval invalidates that
  approval and blocks automatic and direct merging until fresh approval.
  Keep a benign test PR on hold until this condition is observed.
- [ ] A hold label, unresolved native dependency, missing archive or
  failed project check prevents the corresponding merge.
- [ ] A non-exempt worker cannot push directly to, force-push or delete the
  default branch or change rulesets. Use a disposable repo for any live
  negative ref-operation tests; verify permission settings on real repos.
- [ ] Mergify remains able to use its queue with the required Mergify check
  and current-base CI; there is no circular requirement. Verify source
  binding, no unexpected bypass actors and the actual ruleset status.

Record repo, verification date, ruleset ID/settings, agent PR author,
PR/check links, queue results and observed denied operations. A committed
template, successful config test or pilot from another repo is not proof of
enforcement on this repo. Do not enable unattended rollout until the live
pilot is actually successful.

## Recovery

If a wrong check source or incompatible rule prevents valid merges,
the repository administrator should record the failure, correct the settings
or temporarily disable the specific ruleset through Settings, and rerun the
pilot before restoring Active. While disabled, suspend unattended merging
and do not bypass CI or the Mergify policy. Never maintain a standing broad
bypass or give ordinary workers recovery authority.

## Evidence at implementation

Record pilot evidence from the target repository before enabling enforcement.

## References

- [GitHub ruleset import, editing and availability](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/managing-rulesets-for-a-repository)
- [Native GitHub ruleset API schema](https://docs.github.com/en/rest/repos/rules#create-a-repository-ruleset)
- [Available GitHub rules](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)
- [Mergify ruleset compatibility](https://docs.mergify.com/merge-queue/github-rulesets/)
- [Requiring Mergify Merge Protections](https://docs.mergify.com/merge-protections/setup/)
- [Authenticating as an existing GitHub App installation](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation)
