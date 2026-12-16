# Design

## Context

The repository API confirms `delete_branch_on_merge=true`. The current shared workflow reserves a deterministic native branch for each phase, preserves unmerged claims and verifies actual PR merge evidence. GitHub already supports automatic deletion of merged head branches; no cleanup script is needed.

## Goals / Non-Goals

**Goals**

- Make enabling native automatic deletion of merged head branches an explicit adoption prerequisite.
- Preserve safe recovery and prove the lifecycle using this small change.

**Non-Goals**

- Automatically deleting abandoned or unmerged claims.
- Changing the current lifecycle code, merge authorization, imported ruleset or agent credentials.
- Claiming active ruleset enforcement or a real server App identity pilot from this run.

## Decisions

Use repository Settings → General → Pull Requests → Automatically delete head branches. Keep the setting enabled for each repository adopting the workflow. Verify through the GitHub repository API and observe actual branch removal after the planning and implementation PR merges.

The branch target is a phase head, not the default branch. The current ruleset targets the default branch; other protections or consumers of a head branch may prevent automatic cleanup. If native cleanup is unavailable, report the exception rather than delete unmerged or shared work. Retain the issue, PR and merge evidence; branch deletion does not establish completion.

Add one clear adoption checklist entry and a short README note. Add a native requirement for merged branch cleanup. Test the live phase handoff with this change. Use the existing claim, native dependency, current phase-handoff check and Mergify conditions; no risk authorization is inferred from dispatch. The current ChatGPT connector can reserve a branch but cannot directly write native status or dependency metadata. Record any temporary API execution bridge and resulting limitations separately; no helper is part of the final change.

## Risks / Trade-offs

GitHub can retain a merged head branch when another rule protects it or other work depends on it. Do not remove protections or force branch deletion to satisfy cleanup. The lifecycle derives completion from actual merged PRs and completed issues, not the presence or absence of a branch. The imported ruleset remains Disabled during this pilot.
