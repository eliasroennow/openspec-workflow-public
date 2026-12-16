# Spec Delta

## ADDED Requirements

### Requirement: Native merged branch cleanup

Adopting repositories SHALL enable GitHub's native automatic deletion of merged head branches. The workflow SHALL preserve unmerged claims and use verified PR merge and issue evidence rather than branch deletion as proof of completion.

#### Scenario: Completed phase branch

- **WHEN** a phase PR merges successfully and GitHub permits deletion of its head branch
- **THEN** native automatic cleanup removes the branch while preserving the merged PR and issue history

#### Scenario: Cleanup is blocked

- **WHEN** another protection or dependency prevents deletion of a merged head branch
- **THEN** the workflow reports the exception without deleting active or unmerged claims or weakening protections
