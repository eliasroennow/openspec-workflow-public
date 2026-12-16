## Decisions

Protect the shared interfaces, not arbitrary local script names or deployment workflow names. Existing runner exceptions remain exact and reasoned. Legacy workflow/script declarations remain readable during upgrade so the previous verifier can authorize the transition; they cease to be required. Nonstandard workflow contexts may not impersonate reserved checks or introduce separate PR workflows. repository_dispatch must declare literal event types.

Upgrade preflight reads the installed ownership records, target release, projected workflow interfaces and verified default-branch policy. It emits diagnostic categories, does not mutate consumer files or live settings, and reports uncertain evidence honestly. A change to the gate itself can need a supervised one-time transition; the old default-branch policy is authoritative until merge. Do not grant the worker an override, change the six labels, or disable rulesets.

Fleet enrollment is the single source of repository scope. Mint a fresh scoped read-only installation token in the trusted source workflow using the official action; keep the issue writer separate. Compare each verified installed release against its published manifest and required-check template, not the desired version. Missing legacy adoption records, outdated but intact installations, drift, and unavailable evidence are distinct. A pre-lock release is not a verified lock installation. Preserve incidents on unknown or incomplete adoption.

## Risks / Trade-offs

The previous verifier still runs on upgrade PRs; retain existing declarations through the transition and verify the actual old and target checks. Owner-only recovery is exceptional and requires explicit approval of exact tested revision and evidence. GitHub App credentials and live queue/ruleset tests must be completed by the authorized operator; fixtures do not prove live behavior.
