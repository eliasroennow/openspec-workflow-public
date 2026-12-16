import assert from 'node:assert/strict';
import { sha } from './git-snapshot.mjs';

export const requiredChecks = Object.freeze([
  Object.freeze({ context: 'check', integration_id: 15368 }),
  Object.freeze({ context: 'pr-labels', integration_id: 15368 }),
  Object.freeze({ context: 'Mergify Merge Protections', integration_id: 10562 }),
]);
const positive = n => Number.isSafeInteger(n) && n > 0;
const repoName = value => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value ?? '');
const same = (value, repo) => typeof value === 'string' && value.toLowerCase() === repo.toLowerCase();

export function requiredCheckDrift(rules, expectedChecks = requiredChecks) {
  assert(Array.isArray(expectedChecks) && expectedChecks.length > 0 &&
    expectedChecks.every(c => typeof c?.context === 'string' && positive(c.integration_id)) &&
    new Set(expectedChecks.map(c => c.context)).size === expectedChecks.length,
    'Unverifiable published required-check contract.');
  assert(Array.isArray(rules) && rules.every(r => typeof r?.type === 'string'), 'Unverifiable effective rules.');
  const status = rules.filter(r => r.type === 'required_status_checks');
  const current = [];
  for (const r of status) {
    const params = r.parameters;
    assert(Array.isArray(params?.required_status_checks) &&
      typeof params.strict_required_status_checks_policy === 'boolean' &&
      params.required_status_checks.every(c => typeof c?.context === 'string' &&
        (c.integration_id === undefined || c.integration_id === null || Number.isSafeInteger(c.integration_id))),
      'Unverifiable required status checks.');
    current.push(...params.required_status_checks);
  }
  const drift = [];
  for (const expected of expectedChecks) {
    const found = current.filter(c => c.context === expected.context);
    if (!found.length) drift.push('Missing required context: ' + expected.context);
    else if (found.some(c => c.integration_id !== expected.integration_id))
      drift.push('Wrong or unpinned check source: ' + expected.context);
  }
  if (!status.some(r => r.parameters.strict_required_status_checks_policy)) drift.push('Current-base check requirement is not active.');
  for (const name of ['pull_request', 'deletion', 'non_fast_forward']) {
    if (!rules.some(r => r.type === name)) drift.push('Missing active rule: ' + name);
  }
  return drift;
}

export async function effectiveRules(api, repo) {
  assert(repoName(repo), 'Invalid ruleset repository.');
  return api('/repos/' + repo + '/rules/branches/main');
}

function writable(rule) {
  const { name, target, enforcement, bypass_actors, conditions, rules } = rule;
  assert(typeof name === 'string' && target === 'branch' && enforcement === 'active' &&
    Array.isArray(bypass_actors) && bypass_actors.every(a => typeof a?.actor_type === 'string' &&
      typeof a.bypass_mode === 'string' && (a.actor_id === null || positive(a.actor_id))) &&
    conditions && Array.isArray(rules), 'Incomplete admin ruleset snapshot; do not write.');
  return { name, target, enforcement, bypass_actors, conditions, rules };
}

export function planRequiredChecks(rule, repo) {
  assert(repoName(repo) && rule?.name === 'main-protection' && positive(rule.id) &&
    rule.source_type === 'Repository' && same(rule.source, repo),
    'Select exactly the repository-owned main-protection ruleset.');
  const body = writable(rule);
  const ref = body.conditions.ref_name;
  assert(Object.keys(body.conditions).length === 1 && Array.isArray(ref?.include) &&
    ref.include.length === 1 && ['~DEFAULT_BRANCH','refs/heads/main'].includes(ref.include[0]) &&
    Array.isArray(ref.exclude) && ref.exclude.length === 0, 'Ruleset target is not exactly main.');
  assert(body.rules.every(r => typeof r?.type === 'string') &&
    ['pull_request','deletion','non_fast_forward'].every(name => body.rules.some(r => r.type === name)),
    'Required existing native protections are missing; review the ruleset manually.');
  const statuses = body.rules.filter(r => r.type === 'required_status_checks');
  assert.equal(statuses.length, 1, 'Expected exactly one existing required-status-check rule.');
  const params = statuses[0].parameters;
  assert(params?.strict_required_status_checks_policy === true && params.do_not_enforce_on_create === false &&
    Array.isArray(params.required_status_checks) &&
    params.required_status_checks.every(c => typeof c?.context === 'string' && c.context.length > 0) &&
    new Set(params.required_status_checks.map(c => c.context)).size === params.required_status_checks.length,
    'Unverifiable or nonstandard existing check rule; do not overwrite.');
  const mergify = params.required_status_checks.find(c => c.context === requiredChecks[2].context);
  assert(mergify?.integration_id === requiredChecks[2].integration_id, 'Preserve the verified existing Mergify protection.');
  const add = [];
  for (const expected of requiredChecks.slice(0, 2)) {
    const current = params.required_status_checks.find(c => c.context === expected.context);
    if (!current) add.push(expected);
    else assert.equal(current.integration_id, expected.integration_id,
      'Conflicting or unpinned source for ' + expected.context + '; review manually.');
  }
  const desired = structuredClone(body);
  desired.rules.find(r => r.type === 'required_status_checks').parameters.required_status_checks.push(...add);
  return { before: body, desired, added: add.map(c => c.context) };
}

// Verify a real, merged, same-repo PR at the current main revision. Check runs
// may be on its head or merge revision; never accept an arbitrary context name
// with an unverified App source.
export async function verifyCheckEvidence({ api, repo, number, mainSha }) {
  assert(repoName(repo) && positive(number) && sha(mainSha), 'Invalid check evidence request.');
  const pr = await api('/repos/' + repo + '/pulls/' + number);
  assert(pr?.number === number && pr.merged === true && pr.state === 'closed' &&
    pr.merge_commit_sha === mainSha && sha(pr.head?.sha) && same(pr.head.repo?.full_name, repo) &&
    same(pr.base?.repo?.full_name, repo) && pr.base.ref === 'main',
    'Use a merged same-repository pilot PR whose merge commit is current main.');
  const runs = [];
  for (const ref of new Set([pr.head.sha, mainSha])) {
    const result = await api('/repos/' + repo + '/commits/' + ref + '/check-runs?filter=latest&per_page=100');
    assert(Array.isArray(result?.check_runs) && result.total_count === result.check_runs.length,
      'Incomplete check-run evidence.');
    runs.push(...result.check_runs.filter(r => r.head_sha === ref));
  }
  for (const expected of requiredChecks.slice(0, 2)) {
    const matching = runs.filter(r => r.name === expected.context && r.app?.id === expected.integration_id &&
      r.app?.slug === 'github-actions');
    assert(matching.some(r => r.status === 'completed' && r.conclusion === 'success'),
      'No successful observed GitHub Actions source for ' + expected.context);
  }
}

export async function reconcileRequiredChecks({ api, list, repo, mainSha, pilotPR }) {
  assert(repoName(repo) && sha(mainSha) && positive(pilotPR), 'Invalid reconciliation request.');
  const p = '/repos/' + repo;
  const meta = await api(p);
  assert(same(meta?.full_name, repo) && meta.default_branch === 'main', 'Unexpected repository or default branch.');
  const refPath = p + '/git/ref/heads/main';
  const verifyMain = async () => {
    const ref = await api(refPath);
    assert(ref?.ref === 'refs/heads/main' && ref.object?.sha === mainSha, 'Main changed; reverify the reviewed release.');
  };
  await verifyMain();
  const candidates = (await list(p + '/rulesets?includes_parents=false'))
    .filter(r => r.name === 'main-protection' && r.target === 'branch' &&
      r.enforcement === 'active' && r.source_type === 'Repository' && same(r.source, repo));
  assert.equal(candidates.length, 1, 'Expected one active repository main-protection ruleset.');
  const path = p + '/rulesets/' + candidates[0].id;
  const initial = await api(path + '?includes_parents=false');
  assert.equal(initial?.id, candidates[0].id, 'Ruleset identity changed.');
  const plan = planRequiredChecks(initial, repo);
  await verifyCheckEvidence({ api, repo, number: pilotPR, mainSha });
  const conflicts = (await effectiveRules(api, repo));
  const existingDrift = requiredCheckDrift(conflicts);
  assert(existingDrift.every(message => plan.added.some(name => message === 'Missing required context: ' + name)),
    'Other effective protection drift must be reviewed before reconciliation.');
  await verifyMain();
  const fresh = await api(path + '?includes_parents=false');
  assert.deepEqual(writable(fresh), plan.before, 'Ruleset changed concurrently; do not overwrite.');
  if (plan.added.length) {
    // PUT is a single explicit admin mutation. Include the verified current
    // rule list and every mutable property, never an old template.
    await api(path, { method: 'PUT', body: plan.desired });
  }
  const verified = await api(path + '?includes_parents=false');
  assert.deepEqual(writable(verified), plan.desired, 'Ruleset readback changed or omitted existing protections.');
  await verifyMain();
  assert.deepEqual(requiredCheckDrift(await effectiveRules(api, repo)), [], 'Effective required checks do not match.');
  return { rulesetId: initial.id, added: plan.added, verified: true };
}
