import assert from 'node:assert/strict';

// One registry for label names, provisioning and validation. Mergify's static
// live condition is checked against this registry by the regression suite.
export const labelRegistry = Object.freeze([
  { name: 'plan', color: '1d76db', description: 'Prepare an OpenSpec change' },
  { name: 'implement', color: '0e8a16', description: 'Implement an approved OpenSpec change' },
  { name: 'risk:low', color: 'c2e0c6', description: 'Limited impact and easy to undo' },
  { name: 'risk:normal', color: 'fbca04', description: 'Behavior change with bounded impact' },
  { name: 'risk:high', color: 'd93f0b', description: "Needs Elias's GitHub approval" },
  { name: 'do-not-merge', color: 'b60205', description: 'Hold this pull request' },
].map(Object.freeze));
export const labelNames = Object.freeze(labelRegistry.map(label => label.name));
export const riskLevels = Object.freeze(labelNames.filter(name => name.startsWith('risk:')));
const allowed = new Set(labelNames);

// This is only the name invariant, not a second phase/risk policy. Existing
// checks determine valid combinations, holds and the legacy metadata cutoff.
export function requireAllowedLabels(subject) {
  assert(Array.isArray(subject?.labels), 'Native labels unavailable.');
  const names = subject.labels.map(label => label?.name);
  assert(names.every(name => typeof name === 'string'), 'Malformed native label.');
  assert.equal(new Set(names).size, names.length, 'Duplicate native labels.');
  const invalid = names.filter(name => !allowed.has(name));
  assert(invalid.length === 0, 'Unknown or noncanonical labels: ' + JSON.stringify(invalid));
  return names;
}

export async function verifyCurrentPRLabels({ api, repo, pr }) {
  assert(Number.isSafeInteger(pr?.number) && pr.number > 0, 'Invalid PR number.');
  const current = await api('/repos/' + repo + '/pulls/' + pr.number);
  assert(current?.number === pr.number, 'Could not verify current PR identity.');
  // A base advance does not change the PR's applied labels. Technical CI
  // separately validates the immutable merge result against its original base.
  assert(/^[a-f0-9]{40}$/.test(pr.head?.sha ?? '') &&
    current.head?.sha === pr.head.sha && current.head?.ref === pr.head.ref &&
    current.base?.ref === pr.base?.ref && typeof pr.base?.ref === 'string',
    'PR #' + pr.number + ' was superseded or retargeted; this run cannot authorize its current revision.');
  if (current.state === 'closed') {
    throw Error('PR #' + pr.number + (current.merged === true ? ' has already merged' : ' is closed') +
      '; open-PR label authorization no longer applies. Project CI is independent.');
  }
  assert(current.state === 'open', 'Cannot verify open PR state.');
  requireAllowedLabels(current);
  return current;
}

// Never delete labels, or detach existing issue/PR associations. Archiving
// preserves history but API clients can still apply archived labels. Applied
// names, not archive status, are the enforcement boundary. A missing
// canonical label is provisioned, not guessed to be a differently named one.
export function planLabelReconciliation(inventory) {
  assert(Array.isArray(inventory), 'Repository label inventory unavailable.');
  const byName = new Map(), ids = new Set();
  for (const label of inventory) {
    assert(Number.isSafeInteger(label?.id) && label.id > 0 &&
      typeof label.name === 'string' && label.name.length > 0 &&
      typeof label.color === 'string' && /^[0-9a-f]{6}$/i.test(label.color) &&
      (label.description === null || typeof label.description === 'string') &&
      (label.archived_at === null || (typeof label.archived_at === 'string' &&
        Number.isFinite(Date.parse(label.archived_at)))),
      'Incomplete repository label inventory or archive state.');
    const key = label.name.toLowerCase();
    assert(!byName.has(key) && !ids.has(label.id), 'Duplicate repository label identity.');
    byName.set(key, label);
    ids.add(label.id);
  }

  const actions = [];
  for (const definition of labelRegistry) {
    const actual = byName.get(definition.name);
    if (!actual) {
      actions.push({ method: 'POST', name: null, body: { ...definition } });
      continue;
    }
    const body = {};
    if (actual.name !== definition.name) body.new_name = definition.name;
    if (actual.color.toLowerCase() !== definition.color) body.color = definition.color;
    if (actual.description !== definition.description) body.description = definition.description;
    if (actual.archived_at !== null) body.archived = false;
    if (Object.keys(body).length) actions.push({ method: 'PATCH', name: actual.name, body });
  }
  for (const label of inventory) {
    if (!allowed.has(label.name.toLowerCase()) && label.archived_at === null) {
      actions.push({ method: 'PATCH', name: label.name, body: { archived: true } });
    }
  }
  return actions;
}

export async function reconcileLabels({ api, list, repo }) {
  assert(typeof repo === 'string' && /^[^/]+\/[^/]+$/.test(repo), 'Set GITHUB_REPOSITORY=OWNER/REPO.');
  const path = '/repos/' + repo + '/labels';
  const actions = planLabelReconciliation(await list(path));
  for (const { method, name, body } of actions) {
    // No automatic mutation retry, including conflicts or ambiguous responses.
    await api(name === null ? path : path + '/' + encodeURIComponent(name), { method, body });
  }
  const remaining = planLabelReconciliation(await list(path));
  assert.equal(remaining.length, 0, 'Label reconciliation readback differs; investigate and rerun.');
  return { changed: actions.length, active: labelNames };
}
