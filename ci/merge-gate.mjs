import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { remoteSnapshots, SnapshotPathError, utf8, sha } from './git-snapshot.mjs';
import { parseManifest, parseVersion, releaseLock } from './upgrade.mjs';
import { managedRange } from './onboarding.mjs';
// Imported functions only: issue-metadata -> risk-floor -> merge-gate ->
// standard-conformance -> issue-handoff -> issue-metadata is a module cycle,
// so no imported binding may be read while this module is being evaluated.
import { releaseContent, verifySnapshotOwnership } from './standard-conformance.mjs';
import { upstreamRepository } from './standard-vocabulary.mjs';

const manifestPath = 'workflow-ownership.json';
const versionPath = '.openspec-workflow-version';
const lockPath = '.openspec-workflow-lock.json';

// The trusted `verified-merge-gate` decision. It reads base, merge-base and
// head trees as immutable Git data, never checks out or runs candidate files,
// and its success depends on content only, never on the PR's labels.
export const mergeGateContext = 'verified-merge-gate';
export const managedBlockPath = 'AGENTS.md (managed block)';
const workflowsDir = '.github/workflows';
const skillsAlias = '.claude/skills';
const tagPattern = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const maxCompareFiles = 300;
const firstParentPages = 10;
export const mergifyPaths = Object.freeze(['.mergify.yml', '.mergify.yaml', '.mergify', '.mergify/config.yml',
  '.mergify/config.yaml', '.github/mergify.yml', '.github/mergify.yaml']);
export const fixedGatePaths = Object.freeze([...mergifyPaths, manifestPath, versionPath, lockPath,
  'standard-exceptions.json', 'fleet-enrollment.json', skillsAlias, workflowsDir]);
// Directories compared by kind only: their gate content is compared per path.
// Project skills next to the shared one stay ordinary files.
const shallow = new Set([skillsAlias, workflowsDir]);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const dataError = error => error instanceof SnapshotPathError || error instanceof assert.AssertionError ||
  error instanceof SyntaxError || error instanceof TypeError;

async function entryKey(snapshot, path) {
  try {
    const entry = await snapshot.entry(path);
    if (!entry) return 'absent';
    if (shallow.has(path) && entry.type === 'tree' && entry.mode === '040000') return 'tree';
    return entry.type + ':' + entry.mode + ':' + entry.sha;
  } catch (error) {
    if (error instanceof SnapshotPathError) return 'invalid:' + error.message;
    throw error;
  }
}

// The normalized managed AGENTS.md block, as recorded by the ownership lock.
async function managedKey(snapshot) {
  try {
    const file = await snapshot.file('AGENTS.md');
    if (!file) return null;
    return hash(Buffer.from(managedRange(utf8(file.bytes), true).block.replace(/\r\n/g, '\n')));
  } catch (error) {
    if (dataError(error)) return null;
    throw error;
  }
}

async function ownedPaths(snapshot) {
  const file = await snapshot.file(manifestPath);
  assert(file, 'Missing ' + manifestPath);
  return parseManifest(file.bytes).workflowOwned;
}

async function workflowEntries(snapshot) {
  const entry = await snapshot.entry(workflowsDir).catch(error => {
    if (error instanceof SnapshotPathError) return null;
    throw error;
  });
  if (entry?.type !== 'tree') return [];
  return (await snapshot.directory(workflowsDir)).map(child => workflowsDir + '/' + child.path);
}

// A gate path counts as changed when the head differs from both the current
// base and the merge base. Without a readable merge base any difference from
// the base counts. Base data that cannot be read or parsed throws (fail closed).
export async function changedGatePaths({ base, mergeBase = null, head }) {
  const owned = await ownedPaths(base);
  let headOwned = null;
  try { headOwned = await ownedPaths(head); }
  catch (error) { if (!dataError(error)) throw error; }
  const children = new Set();
  for (const snapshot of [base, mergeBase, head].filter(Boolean)) {
    for (const path of await workflowEntries(snapshot)) children.add(path);
  }
  const paths = [...new Set([...fixedGatePaths, ...owned, ...(headOwned ?? []), ...children])].sort();
  const changed = [];
  for (const path of paths) {
    const after = await entryKey(head, path);
    if (after === await entryKey(base, path)) continue;
    if (mergeBase && after === await entryKey(mergeBase, path)) continue;
    changed.push(path);
  }
  if (headOwned === null && !changed.includes(manifestPath)) changed.push(manifestPath);
  const block = await managedKey(head);
  if (block === null || (block !== await managedKey(base) &&
      (!mergeBase || block !== await managedKey(mergeBase)))) changed.push(managedBlockPath);
  return changed;
}

function outsideManaged(text) {
  const range = managedRange(text, true);
  return text.slice(0, range.start) + text.slice(range.finish);
}

async function derefTag(api, tag) {
  let object = (await api('/repos/' + upstreamRepository + '/git/ref/tags/' + tag))?.object;
  for (let depth = 0; object?.type === 'tag' && depth < 5; depth++) {
    object = (await api('/repos/' + upstreamRepository + '/git/tags/' + object.sha))?.object;
  }
  assert(object?.type === 'commit' && sha(object.sha), 'Release tag ' + tag + ' does not resolve to a commit.');
  return object.sha;
}

// True when `commit` is on upstream main's first-parent line within the newest
// `firstParentPages` pages of main history. The list API is not topological, so
// the walk follows recorded parent pointers from main's tip, never positions.
// A side commit of a merged PR is reachable only through a second parent.
async function onMainFirstParent(api, commit) {
  const parents = new Map();
  let current = null;
  for (let page = 1; page <= firstParentPages; page++) {
    const list = await api('/repos/' + upstreamRepository + '/commits?sha=main&per_page=100&page=' + page);
    assert(Array.isArray(list), 'Cannot read upstream main history.');
    if (!list.length) return false;
    for (const item of list) {
      assert(sha(item?.sha) && Array.isArray(item.parents), 'Malformed upstream main history.');
      parents.set(item.sha, item.parents.map(parent => parent?.sha));
    }
    current ??= list[0].sha;
    while (parents.has(current)) {
      if (current === commit) return true;
      current = parents.get(current)[0];
      if (!sha(current)) return false;
    }
  }
  return false;
}

// Decision 3: an adopter PR is an exact release upgrade only when every
// condition holds. Any failure throws, so the PR is not exempt (fails closed).
export async function verifyExactUpgrade({ repo, base, mergeBase, head, changed, changedFiles, upstream }) {
  assert(repo.toLowerCase() !== upstreamRepository, 'The release source repository is never exempt.');
  assert(upstream?.api && upstream?.snapshots, 'Upstream release credential is unavailable.');
  const owned = new Set([...await ownedPaths(base), ...await ownedPaths(head)]);
  const records = new Set([versionPath, lockPath]);
  for (const path of changed) {
    assert(path !== workflowsDir && !path.startsWith(workflowsDir + '/'), 'The PR changes a workflow file: ' + path);
    assert(owned.has(path) || records.has(path) || path === managedBlockPath,
      'The PR changes a merge-gate path outside the release: ' + path);
  }
  assert(Array.isArray(changedFiles) && changedFiles.length < maxCompareFiles && mergeBase,
    'The complete list of changed files is unavailable.');
  for (const file of changedFiles) {
    for (const path of [file.filename, file.previous_filename].filter(name => name !== undefined)) {
      assert(owned.has(path) || records.has(path) || path === 'AGENTS.md',
        'The PR changes a file outside the release: ' + path);
    }
  }
  if (changedFiles.some(file => file.filename === 'AGENTS.md')) {
    const before = await mergeBase.file('AGENTS.md'), after = await head.file('AGENTS.md');
    assert(before && after && outsideManaged(utf8(before.bytes)) === outsideManaged(utf8(after.bytes)),
      'The PR changes AGENTS.md outside the managed block.');
  }
  const installed = await verifySnapshotOwnership(head, { repo, base });
  const previous = parseVersion((await base.file(versionPath)).bytes);
  const { tag, commit } = installed.version;
  assert(tagPattern.test(tag) && tag !== previous.tag, 'The recorded release is not newer than the base release.');
  assert.equal(await derefTag(upstream.api, tag), commit, 'The release tag does not point to the recorded commit.');
  const release = await upstream.api('/repos/' + upstreamRepository + '/releases/tags/' + tag);
  assert(release?.tag_name === tag && release.draft === false && !!release.published_at,
    'The recorded tag is not a published release.');
  // issue-95: the release must move forward from the installed release along
  // reviewed main history: strictly ahead of it, and on main's first-parent line.
  assert(sha(previous.commit), 'The base release commit is unreadable.');
  const forward = await upstream.api('/repos/' + upstreamRepository + '/compare/' + previous.commit + '...' + commit + '?per_page=1');
  assert.equal(forward?.status, 'ahead', 'The release commit is not strictly ahead of the installed release commit.');
  assert(await onMainFirstParent(upstream.api, commit), "The release commit is not on upstream main's first-parent line.");
  const content = await releaseContent(await upstream.snapshots(commit));
  const lock = releaseLock({ ...content, version: { tag, commit } });
  await verifySnapshotOwnership(head, { repo, expectedRelease: { version: { tag, commit }, lock } });
  return { tag, commit };
}

// Read the current base tip, the merge base and the head, then decide.
// Returns the changed gate paths and whether a verified exact upgrade exempts them.
export async function evaluateMergeGate({ api, repo, pr, upstream = null }) {
  assert(sha(pr.head?.sha) && /^[A-Za-z0-9._/-]+$/.test(pr.base?.ref ?? ''), 'Unverifiable pull request revisions.');
  const prefix = '/repos/' + repo;
  const ref = await api(prefix + '/git/ref/heads/' + pr.base.ref);
  const baseSha = ref?.object?.sha;
  assert(ref?.ref === 'refs/heads/' + pr.base.ref && sha(baseSha), 'Cannot read the current base branch.');
  let compare = null;
  try { compare = await api(prefix + '/compare/' + baseSha + '...' + pr.head.sha + '?per_page=1'); }
  catch { /* Without a merge base any difference from the base counts. */ }
  const mergeBaseSha = compare?.merge_base_commit?.sha;
  const snapshots = remoteSnapshots({ api, repo });
  const base = await snapshots(baseSha);
  const head = await snapshots(pr.head.sha);
  const mergeBase = sha(mergeBaseSha) ? (mergeBaseSha === baseSha ? base : await snapshots(mergeBaseSha)) : null;
  const changed = await changedGatePaths({ base, mergeBase, head });
  if (!changed.length) return { changed, exempt: false, reason: 'No merge-gate path changed.' };
  try {
    const release = await verifyExactUpgrade({ repo, base, mergeBase, head, changed,
      changedFiles: Array.isArray(compare?.files) ? compare.files : null, upstream });
    return { changed, exempt: true, reason: 'Exact upgrade to the published release ' + release.tag + '.' };
  } catch (error) {
    // Any unverifiable condition, including an unreadable upstream, means no exemption.
    return { changed, exempt: false, reason: 'Not an exact release upgrade: ' + (error?.message ?? String(error)) };
  }
}

// Only success is accepted by the merge policy, and it depends on content only.
// The label decides just the colour of an unverified result: neutral for a
// risk:high PR (owner approval then authorizes it), failure otherwise.
export function mergeGateConclusion(result, labels) {
  if (result && (result.changed?.length === 0 || result.exempt === true)) return 'success';
  return labels.includes('risk:high') ? 'neutral' : 'failure';
}

export function mergeGateOutput(result, conclusion) {
  if (conclusion === 'success') {
    return { title: result.exempt ? 'Verified exact release upgrade' : 'No merge-gate content changed', summary: result.reason };
  }
  const paths = result?.changed ?? [];
  const list = paths.slice(0, 50).map(path => '- `' + path + '`').join('\n') +
    (paths.length > 50 ? '\n- … and ' + (paths.length - 50) + ' more' : '');
  const detail = result?.error ? 'Could not verify the merge-gate content: ' + result.error
    : 'Changed merge-gate paths:\n' + list + '\n\n' + result.reason;
  const ways = 'Two ways forward: label the PR `risk:high` and get Elias\'s approval, ' +
    'or make it an exact `./dev upgrade` to a published release that changes no workflow file, ' +
    'no Mergify configuration and no gate code.';
  return {
    title: conclusion === 'neutral' ? 'Merge-gate change: risk:high needs owner approval' : 'Merge-gate change needs risk:high',
    summary: detail + '\n\n' + ways,
  };
}
