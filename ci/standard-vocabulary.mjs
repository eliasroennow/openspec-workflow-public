// Machine-readable vocabulary; GLOSSARY.md is derived, not a second registry.
const concepts = [
  { name: 'check', aliases: ['ci', 'test', 'tests', 'integration-check', 'quick-check', 'project-ci'], meaning: 'Required project verification; workflow/job check, command ./dev check.' },
  { name: 'nightly', aliases: ['nightly-tests', 'nightly-ci', 'extended-tests', 'integration-tests'], meaning: 'Scheduled and manually runnable verification; optional static group matrix.' },
  { name: 'pr-labels', aliases: ['PR label policy', 'pr-label-check', 'conformance'], meaning: 'Required lightweight live label and standard conformance verification.' },
  { name: 'labels', aliases: ['sync-labels', 'label-sync'], meaning: 'Trusted canonical label reconciliation.' },
  { name: 'lifecycle', aliases: ['native issue lifecycle', 'issue-lifecycle'], meaning: 'Trusted native issue reconciliation and verified phase handoff.' },
  { name: 'risk-floor', aliases: ['recorded issue risk', 'risk-check'], meaning: 'Trusted recorded risk verification.' },
  { name: 'main-health', aliases: ['main-status'], meaning: 'Single managed main is red incident until verified recovery.' },
  { name: 'fleet-drift', aliases: ['fleet-health'], meaning: 'Source-only daily audit of explicitly enrolled consumers.' },
  { name: 'verified-phase-handoff', aliases: [], meaning: 'Trusted native phase authorization check context.' },
  { name: 'verified-issue-risk-low', aliases: [], meaning: 'Trusted recorded low-risk check context.' },
  { name: 'verified-issue-risk-normal', aliases: [], meaning: 'Trusted recorded normal-risk check context.' },
  { name: 'verified-merge-gate', aliases: [], meaning: 'Trusted content-only check context: success when no merge-gate path changed or the PR is an exact release upgrade.' },
  { name: 'Mergify Merge Protections', aliases: [], meaning: 'Provider-owned required merge authorization check context.' },
  { name: 'scripts/project-check', aliases: [], meaning: 'Executable project-owned required verification hook.' },
  { name: 'scripts/project-nightly', aliases: [], meaning: 'Optional executable project-owned nightly hook.' },
  { name: 'standard-exceptions.json', aliases: [], meaning: 'Protected repo-owned exact specialized runner exceptions with reasons.' },
  { name: 'SHARED_CI_RUNNER', aliases: [], meaning: 'Optional JSON runner selection in private repositories. GitHub-hosted Ubuntu is the default.' },
  { name: 'LIFECYCLE_APP_CLIENT_ID', aliases: [], meaning: 'Optional repository variable: client ID of the repository\'s own GitHub App for read-only lifecycle reads.' },
  { name: 'LIFECYCLE_APP_PRIVATE_KEY', aliases: [], meaning: 'Optional repository secret: private key of that lifecycle App; writes stay on GITHUB_TOKEN.' },
  { name: 'workflow-ownership.json', aliases: [], meaning: 'Shared owned path manifest; exact bytes and executable modes.' },
  { name: '.openspec-workflow-lock.json', aliases: [], meaning: 'Installed release ownership hashes; same-release lock is immutable.' },
  { name: 'plan/issue-N', aliases: [], meaning: 'Native planning phase reservation.' },
  { name: 'implement/issue-N', aliases: [], meaning: 'Native implementation phase reservation.' },
  { name: 'task/issue-N', aliases: [], meaning: 'Standalone maintenance Task from verified intake; low and normal merge without owner approval.' },
  { name: './dev upgrade VERSION', aliases: [], meaning: 'Read-only upgrade preflight, verified local guarded installation and explicit post-merge ruleset reconciliation.' },
];
export const vocabulary = Object.freeze(concepts.map(c => Object.freeze({ ...c, aliases: Object.freeze(c.aliases) })));
export const workflowNames = Object.freeze(['check', 'nightly', 'pr-labels', 'labels', 'lifecycle', 'risk-floor', 'main-health']);
export const sourceOnlyWorkflow = 'fleet-drift';
export const requiredHooks = Object.freeze(['project-check']);
export const optionalHooks = Object.freeze(['project-nightly']);
export const managedHeadings = Object.freeze([
  '## Initial scoping and planning agent',
  '## Implementation agent',
  '## Claim, resume and dispatch',
  '## PRs and merge safety',
  '## Keep the workflow small',
]);
export const canonicalBranch = /^(plan|implement|task)\/issue-([1-9][0-9]*)$/;
export const upstreamRepository = 'eliasroennow/openspec-workflow-public';

export function normalizeInterfaceName(name) {
  return String(name).trim().toLowerCase().replace(/\.(?:ya?ml|mjs|js|sh)$/i, '').replace(/[ _]+/g, '-');
}

const reserved = new Set([
  ...workflowNames, sourceOnlyWorkflow,
  ...['verified-phase-handoff','verified-issue-risk-low','verified-issue-risk-normal','verified-merge-gate','Mergify Merge Protections'].map(normalizeInterfaceName),
  ...vocabulary.flatMap(c => c.aliases.map(normalizeInterfaceName)),
  ...requiredHooks, ...optionalHooks,
]);
export const isReservedName = name => reserved.has(normalizeInterfaceName(name));

export function renderGlossary() {
  const quote = value => String.fromCharCode(96) + value + String.fromCharCode(96);
  return '# openspec-workflow glossary\n\nGenerated from ci/standard-vocabulary.mjs; do not edit the table independently.\n\n' +
    '| Canonical name | Reserved aliases | Meaning |\n| --- | --- | --- |\n' +
    vocabulary.map(c => '| ' + quote(c.name) + ' | ' + (c.aliases.map(quote).join(', ') || '—') + ' | ' + c.meaning + ' |').join('\n') +
    '\n\nThe standard applies to workflow-facing interfaces, not arbitrary application source code or local instructions outside the managed AGENTS block.\n';
}
