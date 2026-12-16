import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { githubClient, sameRepo } from './issue-handoff.mjs';
import { fleetDriftPrefix } from './issue-metadata.mjs';
import { planLabelReconciliation } from './label-policy.mjs';
import { remoteSnapshots, SnapshotPathError, sha, utf8 } from './git-snapshot.mjs';
import { releaseContent, versionPath, lockPath } from './standard-conformance.mjs';
import { releaseLock, parseVersion } from './upgrade.mjs';
import { managedRange } from './onboarding.mjs';
import { effectiveRules, requiredCheckDrift, requiredChecks } from './required-checks.mjs';
import { upstreamRepository } from './standard-vocabulary.mjs';

const validRepo = name => typeof name === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(name);
const validTag = tag => typeof tag === 'string' && /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(tag);
const positive = n => Number.isSafeInteger(n) && n > 0;
const digest = value => createHash('sha256').update(value).digest('hex');

export function parseEnrollment(value) {
  assert(value && Object.keys(value).sort().join(',') === 'repositories,schema' &&
    value.schema === 1 && Array.isArray(value.repositories), 'Invalid fleet enrollment schema.');
  const seen = new Set();
  for (const entry of value.repositories) {
    assert(entry && Object.keys(entry).sort().join(',') === 'repo,tag' && validRepo(entry.repo) &&
      validTag(entry.tag) && entry.repo.toLowerCase() !== upstreamRepository &&
      !seen.has(entry.repo.toLowerCase()), 'Invalid or duplicate enrolled repository.');
    seen.add(entry.repo.toLowerCase());
  }
  return value.repositories.map(e => ({ repo: e.repo.toLowerCase(), tag: e.tag }));
}

// Resolve only explicitly configured published tags. Missing or inaccessible
// release evidence is unknown, never a reason to report a consumer as drifting.
export async function publishedRelease({ api, tag }) {
  assert(validTag(tag), 'Invalid expected release tag.');
  const p = '/repos/' + upstreamRepository + '/git/';
  const ref = await api(p + 'ref/tags/' + tag);
  assert(ref?.ref === 'refs/tags/' + tag, 'Unverified published tag ref.');
  let object = ref.object;
  const seen = new Set();
  while (object?.type === 'tag') {
    assert(sha(object.sha) && !seen.has(object.sha) && seen.size < 4, 'Invalid annotated tag chain.');
    seen.add(object.sha);
    const target = await api(p + 'tags/' + object.sha);
    assert.equal(target?.sha, object.sha, 'Annotated tag identity mismatch.');
    object = target.object;
  }
  assert(object?.type === 'commit' && sha(object.sha), 'Published tag does not resolve to a commit.');
  const version = { tag, commit: object.sha };
  const snapshot = await remoteSnapshots({ api, repo: upstreamRepository })(version.commit);
  const template = await snapshot.file('.github/rulesets/main-protection.json');
  assert(template?.mode === '100644', 'Published ruleset template unavailable.');
  const rules = JSON.parse(utf8(template.bytes)).rules;
  assert(Array.isArray(rules), 'Invalid published ruleset contract.');
  const statuses = rules.filter(rule => rule.type === 'required_status_checks');
  assert.equal(statuses.length, 1, 'Expected one published status-check rule.');
  const checks = statuses[0].parameters?.required_status_checks;
  assert.deepEqual(requiredCheckDrift(rules, checks), [], 'Invalid published required-check contract.');
  // A verified old pre-lock release is incomplete adoption under the modern
  // ownership contract, not a drifted copy of the newer target.
  if (!await snapshot.file('workflow-ownership.json')) return { version, lock: null, checks };
  const content = await releaseContent(snapshot);
  return { version, lock: releaseLock({ ...content, version }), checks };
}

async function ownedFile(snapshot, path, drift) {
  try {
    const file = await snapshot.file(path);
    if (!file) drift.push('Missing committed file: ' + path);
    return file;
  } catch (e) {
    if (!(e instanceof SnapshotPathError)) throw e;
    drift.push('Nonregular or unsafe owned path: ' + path);
    return null;
  }
}

export async function auditOwnership(snapshot, expected) {
  const drift = [];
  let installed = null;
  const version = await ownedFile(snapshot, versionPath, drift);
  if (version) {
    try {
      assert.equal(version.mode, '100644');
      installed = parseVersion(version.bytes);
      if (!isDeepStrictEqual(installed, expected.version)) drift.push('Recorded release does not match its published tag.');
    } catch { drift.push('Malformed recorded workflow version.'); }
  }
  const lock = await ownedFile(snapshot, lockPath, drift);
  if (lock) {
    try {
      assert.equal(lock.mode, '100644');
      const recorded = JSON.parse(utf8(lock.bytes));
      if (!isDeepStrictEqual(recorded, expected.lock)) drift.push('Ownership lock differs from the published release.');
    } catch { drift.push('Malformed ownership lock.'); }
  }
  for (const [path, info] of Object.entries(expected.lock.files)) {
    const file = await ownedFile(snapshot, path, drift);
    if (file && (file.mode !== info.mode || digest(file.bytes) !== info.sha256))
      drift.push('Owned file differs: ' + path);
  }
  const agents = await ownedFile(snapshot, 'AGENTS.md', drift);
  if (agents) {
    try {
      const block = managedRange(utf8(agents.bytes), true).block.replace(/\r\n/g, '\n');
      if (digest(Buffer.from(block)) !== expected.lock.managedAgentsSha256)
        drift.push('Managed AGENTS.md differs from the published release.');
    } catch { drift.push('Malformed managed AGENTS.md block.'); }
  }
  return { installed, drift };
}

function compareTags(a,b) {
  const x = a.slice(1).split('.').map(BigInt), y = b.slice(1).split('.').map(BigInt);
  for (let i=0;i<3;i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

// Resolve and verify the installed published contract independently from the
// desired release. Never compare an intact old installation to new hashes.
export async function inspectInstallation(snapshot, target, resolveRelease) {
  let versionFile, lockFile;
  try {
    versionFile = await snapshot.file(versionPath);
    lockFile = await snapshot.file(lockPath);
  } catch (error) {
    if (!(error instanceof SnapshotPathError)) throw error;
    return { installed: null, contract: null, adopted: false, drift: ['Unsafe installation record path.'] };
  }
  if (!versionFile) return {
    installed: null, contract: null, adopted: false,
    drift: lockFile ? ['Ownership lock exists without a recorded release.'] : [],
  };
  let installed;
  try {
    assert.equal(versionFile.mode,'100644');
    installed = parseVersion(versionFile.bytes);
  } catch {
    return { installed: null, contract: null, adopted: false, drift: ['Malformed recorded workflow version.'] };
  }
  const contract = installed.tag === target.version.tag ? target : await resolveRelease(installed.tag);
  assert(contract?.version?.tag === installed.tag && sha(contract.version.commit), 'Installed published release unavailable.');
  if (!isDeepStrictEqual(installed, contract.version)) return {
    installed, contract, adopted: false, drift: ['Recorded release does not match its published tag.'],
  };
  if (!contract.lock) return {
    installed, contract, adopted: false,
    drift: lockFile ? ['Unexpected ownership lock for a pre-lock release.'] : [],
  };
  const ownership = await auditOwnership(snapshot, contract);
  return { ...ownership, contract, adopted: true };
}

export async function auditRepository({ api, list, repo, expected, resolveRelease = async () => {
  throw Error('Installed published release lookup unavailable.');
} }) {
  assert(validRepo(repo), 'Invalid consumer repository.');
  const p = '/repos/' + repo;
  const meta = await api(p);
  assert(meta?.full_name?.toLowerCase() === repo.toLowerCase() && meta.default_branch === 'main',
    'Unexpected enrolled repository or default branch.');
  const path = p + '/git/ref/heads/main';
  const ref = await api(path);
  const main = ref?.object?.sha;
  assert(ref?.ref === 'refs/heads/main' && sha(main), 'Unverifiable consumer main ref.');
  const rules = await effectiveRules(api, repo);
  const inventory = await list(p + '/labels');
  const labelActions = planLabelReconciliation(inventory);
  const snapshot = await remoteSnapshots({ api, repo })(main);
  const ownership = await inspectInstallation(snapshot, expected, resolveRelease);
  const drift = [...ownership.drift];
  const checks = ownership.contract?.checks ?? requiredChecks;
  // Validate live response shape even during incomplete adoption; only an
  // applicable published lock contract can establish modern fleet drift.
  const checkFindings = requiredCheckDrift(rules, checks);
  if (ownership.adopted) {
    drift.push(...checkFindings);
    if (labelActions.length) drift.push('Canonical repository labels differ (' + labelActions.length + ' reconciliation actions).');
  }
  const again = await api(path);
  assert(again?.ref === 'refs/heads/main' && again.object?.sha === main, 'Consumer main changed during audit.');
  let decision;
  if (drift.length) decision = 'drift';
  else if (!ownership.adopted) decision = 'not-adopted';
  else {
    const order = compareTags(ownership.installed.tag, expected.version.tag);
    decision = order < 0 ? 'upgrade-needed' : order > 0 ? 'ahead-of-target' : 'conforming';
  }
  return { repo, main, target: expected.version, installed: ownership.installed, decision,
    drift: [...new Set(drift)].sort(), observations: ownership.adopted ? [] : [
      ...checkFindings, ...(labelActions.length ? ['Canonical label reconciliation needed (' + labelActions.length + ' actions).'] : []),
    ] };
}

const marker = repo => fleetDriftPrefix + repo + ' -->';
const title = repo => 'Fleet drift: ' + repo;
const firstLine = body => typeof body === 'string' ? body.split(/\r?\n/, 1)[0] : '';

function verifyIncident(issue, repo) {
  assert(sameRepo(issue, upstreamRepository) && positive(issue.id) && positive(issue.number) &&
    ['open','closed'].includes(issue.state) && !issue.pull_request &&
    issue.title === title(repo) && firstLine(issue.body) === marker(repo) &&
    issue.user?.login === 'github-actions[bot]' && issue.user?.type === 'Bot' &&
    Array.isArray(issue.labels) && issue.labels.length === 0,
    'Conflicting fleet incident; inspect rather than overwrite.');
}

function render(result) {
  return marker(result.repo) + '\n\nVerified workflow drift in [' + result.repo + '](https://github.com/' + result.repo + ').\n\n' +
    'Current main: ' + result.main + '\n\nExpected: ' + result.target.tag + ' (' + result.target.commit + ')\n\n' +
    'Installed: ' + (result.installed ? result.installed.tag + ' (' + result.installed.commit + ')' : 'missing or malformed') +
    '\n\n' + result.drift.map(d => '- ' + d).join('\n') +
    '\n\nManaged by the daily read-only fleet audit. Repair through normal reviewed consumer upgrades; do not dispatch or relabel this incident.\n';
}

// Reuse the same bot-authored incident even if it was previously closed.
// Serialize the workflow at source; never retry a mutation of unknown outcome.
export async function reconcileFleetIncident({ api, list, result }) {
  assert(validRepo(result?.repo) && sha(result.main) && validTag(result.target?.tag) &&
    sha(result.target.commit) && Array.isArray(result.drift), 'Unverified fleet audit result.');
  const repo = result.repo;
  const p = '/repos/' + upstreamRepository + '/issues';
  const all = await list(p + '?state=all');
  assert(Array.isArray(all), 'Cannot enumerate source incidents.');
  const matches = all.filter(i => !i.pull_request &&
    (i.title === title(repo) || firstLine(i.body) === marker(repo)));
  assert(matches.length <= 1, 'Multiple fleet incidents; reconcile explicitly.');
  let issue = matches[0] ?? null;
  if (issue) {
    verifyIncident(issue, repo);
    const current = await api(p + '/' + issue.number);
    verifyIncident(current, repo);
    assert(current.id === issue.id && current.updated_at === issue.updated_at, 'Fleet incident changed before reconciliation.');
    issue = current;
  }
  if (!result.drift.length) {
    if (!issue || issue.state === 'closed') return { action: 'none', issue: issue?.number ?? null };
    await api(p + '/' + issue.number, { method: 'PATCH', body: { state: 'closed', state_reason: 'completed' } });
    const verified = await api(p + '/' + issue.number);
    verifyIncident(verified, repo);
    assert(verified.id === issue.id && verified.state === 'closed' && verified.state_reason === 'completed',
      'Fleet incident closure was not verified.');
    return { action: 'closed', issue: verified.number };
  }
  const body = render(result);
  let action = 'none';
  if (!issue) {
    const created = await api(p, { method: 'POST', body: { title: title(repo), body, labels: [] } });
    assert(positive(created?.number) && positive(created?.id), 'Fleet issue creation was not verified; inspect before retrying.');
    issue = created;
    action = 'created';
  } else if (issue.state !== 'open' || issue.body !== body) {
    action = issue.state === 'closed' ? 'reopened' : 'updated';
    await api(p + '/' + issue.number, { method: 'PATCH', body: { state: 'open', body } });
  }
  const verified = await api(p + '/' + issue.number);
  verifyIncident(verified, repo);
  assert(verified.id === issue.id && verified.state === 'open' && verified.body === body,
    'Fleet incident write/readback was not verified.');
  return { action, issue: verified.number };
}

export async function runFleetAudit({ reader, writer, enrollment }) {
  const results = [];
  const releases = new Map();
  const resolveRelease = tag => {
    if (!releases.has(tag)) releases.set(tag, publishedRelease({ ...reader, tag }));
    return releases.get(tag);
  };
  for (const entry of enrollment) {
    try {
      const expected = await resolveRelease(entry.tag);
      assert(expected.lock, 'Enrolled target must have a published ownership contract.');
      const result = await auditRepository({ ...reader, repo: entry.repo, expected, resolveRelease });
      // Incomplete adoption is not verified recovery. Older but intact
      // installations are verified against their own applicable contract.
      const incident = result.decision === 'not-adopted' ? { action: 'preserved', issue: null } :
        await reconcileFleetIncident({ ...writer, result });
      results.push({ ...result, incident });
    } catch (e) {
      // No new issue or recovery on an inaccessible/malformed read. Preserve
      // any existing incident; surface a failed audit run instead.
      results.push({ repo: entry.repo, decision: 'unknown', error: String(e.message).slice(0, 400) });
    }
  }
  return results;
}

export function fleetScope(enrollment) {
  const [owner, source] = upstreamRepository.split('/');
  const repos = [source];
  for (const e of enrollment) {
    const [account, name] = e.repo.split('/');
    assert(account === owner && name && !repos.includes(name), 'Fleet App scope requires distinct repositories under the source owner.');
    repos.push(name);
  }
  assert(repos.length > 1, 'Fleet enrollment must not be empty.');
  return { owner, repositories: repos.sort().join(',') };
}

function configuredEnrollment() {
  const raw = process.env.WORKFLOW_FLEET_ENROLLMENT;
  assert(raw, 'WORKFLOW_FLEET_ENROLLMENT must contain the fleet enrollment JSON.');
  let config;
  try {
    config = JSON.parse(raw);
  } catch {
    throw new Error('WORKFLOW_FLEET_ENROLLMENT contains invalid JSON.');
  }
  return parseEnrollment(config);
}

async function main() {
  assert(process.env.GITHUB_REPOSITORY === upstreamRepository &&
    process.env.GITHUB_REF === 'refs/heads/main', 'Fleet reporter runs only on reviewed upstream main.');
  const enrollment = configuredEnrollment();
  const scope = fleetScope(enrollment);
  if (process.argv[2] === '--scope') {
    console.log('owner=' + scope.owner + '\nrepositories=' + scope.repositories);
    return;
  }
  assert(process.argv.length === 2, 'Unexpected fleet audit command.');
  const token = process.env.WORKFLOW_FLEET_READ_TOKEN;
  assert(token && token !== process.env.GH_TOKEN, 'A separate scoped fleet read credential is required.');
  const reader = githubClient({ token, apiVersion: '2026-03-10' });
  const writer = githubClient();
  const results = await runFleetAudit({ reader, writer, enrollment });
  for (const result of results) console.log(JSON.stringify(result));
  if (results.some(r => r.decision === 'unknown')) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
