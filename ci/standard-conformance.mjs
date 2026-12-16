import assert from 'node:assert/strict';
import { parseManifest, parseVersion, releaseLock, assertLockTransition } from './upgrade.mjs';
import { utf8, sha } from './git-snapshot.mjs';
import { assertStandardWorkflows, assertScriptInterfaces, assertManagedHeadings } from './workflow-standard.mjs';
import { parseStandardExceptions } from './standard-exceptions.mjs';
import { canonicalBranch, upstreamRepository, workflowNames } from './standard-vocabulary.mjs';
import { createGitHubContext, readIssue, verifyClosingReference } from './issue-handoff.mjs';
import { validateIntakeIssue } from './issue-intake.mjs';
import { nativeStatuses } from './lifecycle.mjs';

export const manifestPath = 'workflow-ownership.json';
export const versionPath = '.openspec-workflow-version';
export const lockPath = '.openspec-workflow-lock.json';

export async function requiredFile(snapshot, path) {
  const value = await snapshot.file(path);
  assert(value, 'Missing committed file: ' + path);
  return value;
}
async function jsonFile(snapshot, path, optional = false) {
  const file = await snapshot.file(path);
  if (!file && optional) return null;
  assert(file?.mode === '100644', 'Expected regular committed JSON file: ' + path);
  return JSON.parse(utf8(file.bytes));
}

export async function releaseContent(snapshot) {
  const manifestFile = await requiredFile(snapshot, manifestPath);
  assert.equal(manifestFile.mode, '100644', 'Manifest must be a regular non-executable JSON file.');
  const manifest = parseManifest(manifestFile.bytes);
  const files = {};
  for (const path of manifest.workflowOwned) files[path] = await requiredFile(snapshot, path);
  const agents = utf8((await requiredFile(snapshot, 'AGENTS.md')).bytes);
  return { manifest, files, agents };
}

function requireStandardManifest(manifest) {
  const required = ['ci/standard-vocabulary.mjs', 'ci/workflow-standard.mjs',
    'ci/standard-conformance.mjs', 'ci/git-snapshot.mjs', 'ci/pr-label-check.mjs',
    ...workflowNames.filter(n => n !== 'check' && n !== 'nightly').map(n => '.github/workflows/' + n + '.yml')];
  for (const path of required) assert(manifest.workflowOwned.includes(path), 'Missing mandatory owned interface: ' + path);
}

export async function verifySnapshotOwnership(snapshot, { repo, base, expectedRelease } = {}) {
  const content = await releaseContent(snapshot);
  const source = repo === upstreamRepository;
  requireStandardManifest(content.manifest);
  const versionFile = await snapshot.file(versionPath);
  const lock = await jsonFile(snapshot, lockPath, true);
  if (source) {
    assert(!versionFile && !lock, 'The release source is not an adopter.');
    return { ...content, version: null, lock: null };
  }
  assert(versionFile?.mode === '100644' && lock, 'Missing recorded workflow release or ownership lock.');
  const version = parseVersion(versionFile.bytes);
  const computed = releaseLock({ ...content, version });
  assert.deepEqual(lock, computed, 'Workflow-owned bytes, mode, manifest or managed instructions differ from the lock.');
  if (base) {
    const before = await jsonFile(base, lockPath);
    const previousVersion = parseVersion((await requiredFile(base, versionPath)).bytes);
    assert.deepEqual(before.version, previousVersion, 'Base version and lock disagree.');
    assertLockTransition(before, lock);
    const parts = tag => tag.slice(1).split('.').map(Number);
    const a = parts(previousVersion.tag), b = parts(version.tag);
    const delta = b.findIndex((v, i) => v !== a[i]);
    assert(delta === -1 || b[delta] > a[delta], 'Workflow release downgrade is not allowed.');
    for (const path of Object.keys(before.files ?? {})) {
      assert(Object.hasOwn(lock.files, path), 'Cannot remove previously owned file from lock: ' + path);
    }
  }
  if (expectedRelease) {
    assert.deepEqual(version, expectedRelease.version, 'Recorded workflow release differs from expected published release.');
    assert.deepEqual(lock, expectedRelease.lock, 'Installed ownership lock differs from published release.');
  }
  return { ...content, version, lock };
}

export async function verifySnapshotStandard(snapshot, options) {
  const result = await verifySnapshotOwnership(snapshot, options);
  const exceptions = parseStandardExceptions((await jsonFile(snapshot, 'standard-exceptions.json', true)) ?? undefined);
  const workflows = {};
  for (const entry of await snapshot.directory('.github/workflows')) {
    if (!/\.ya?ml$/i.test(entry.path)) continue;
    assert(/^[A-Za-z0-9_-]+\.ya?ml$/.test(entry.path), 'Invalid workflow filename: ' + entry.path);
    workflows[entry.path] = utf8((await requiredFile(snapshot, '.github/workflows/' + entry.path)).bytes);
  }
  assertStandardWorkflows(workflows, exceptions, { source: options.repo === upstreamRepository });
  assertScriptInterfaces(await snapshot.directory('scripts'), exceptions);
  assertManagedHeadings(result.agents);
  return result;
}

export function parseStandardBranch(branch) {
  const match = typeof branch === 'string' && canonicalBranch.exec(branch);
  assert(match && Number.isSafeInteger(Number(match[2])), 'Use only plan/issue-N, implement/issue-N or task/issue-N.');
  return { kind: match[1], number: Number(match[2]) };
}

export function verifyPRIdentity(pr, repo) {
  assert(pr?.state === 'open' && Number.isSafeInteger(pr.number) && pr.number > 0 &&
    pr.head?.repo?.full_name?.toLowerCase() === repo.toLowerCase() &&
    pr.base?.repo?.full_name?.toLowerCase() === repo.toLowerCase() &&
    pr.base.ref === 'main' && sha(pr.head.sha) && sha(pr.base.sha),
    'PR must be open, same-repo and target main with verified revisions.');
  const identity = parseStandardBranch(pr.head.ref);
  assert.equal((pr.body ?? '').split(/\r?\n/, 1)[0], 'Closes #' + identity.number,
    'First PR body line must be the exact matching Closes #' + identity.number + ' reference.');
  return identity;
}

export async function verifyLinkedWork(ctx, pr, identity) {
  const issue = await readIssue(ctx, identity.number, identity.kind === 'task' ? undefined : identity.kind);
  assert.equal(issue.state, 'open', 'Linked issue must be open.');
  if (identity.kind === 'task') {
    const result = await validateIntakeIssue(ctx, identity.number, await nativeStatuses(ctx));
    assert(result.kind === 'task' && result.type === 'Task', 'task/issue-N requires verified standalone maintenance Task.');
  }
  await verifyClosingReference(ctx, pr, issue, identity.number);
  return issue;
}

// The existing label check performs live membership; this adds only read-only
// conformance. All candidate files are read through immutable Git objects.
export async function verifyPRConformance({ client, repo, pr, baseSha, snapshots }) {
  const identity = verifyPRIdentity(pr, repo);
  assert.equal(pr.base.sha, baseSha, 'PR base advanced; refresh conformance on its current base.');
  const ctx = await createGitHubContext({ ...client, repo, defaultBranch: 'main', baseSha });
  const issue = await verifyLinkedWork(ctx, pr, identity);
  const candidate = await snapshots(pr.head.sha);
  const base = await snapshots(baseSha);
  await verifySnapshotStandard(candidate, { repo, base });
  const latest = await client.api('/repos/' + repo + '/pulls/' + pr.number);
  assert.deepEqual(verifyPRIdentity(latest, repo), identity, 'PR identity changed during conformance.');
  assert(latest.number === pr.number && latest.head.sha === pr.head.sha && latest.base.sha === baseSha &&
    latest.body === pr.body && latest.title === pr.title &&
    JSON.stringify(latest.labels?.map(l => l.name).sort()) === JSON.stringify(pr.labels?.map(l => l.name).sort()),
    'PR changed during conformance; refresh verification.');
  const fresh = await readIssue(ctx, issue.number, identity.kind === 'task' ? undefined : identity.kind);
  assert(fresh.state === 'open' && fresh.id === issue.id && fresh.updated_at === issue.updated_at,
    'Linked issue changed during conformance.');
  return identity;
}
