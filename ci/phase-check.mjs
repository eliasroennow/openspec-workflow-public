import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { assertPolicyTransition } from './issue-metadata.mjs';
import { assertLockTransition, verifyInstalled } from './upgrade.mjs';
import { phaseOf, verifyHandoff, createGitHubContext, githubClient } from './issue-handoff.mjs';
export { phaseOf, verifyHandoff } from './issue-handoff.mjs';

const regular = mode => mode === '100644' || mode === '100755';
const planDir = n => 'openspec/changes/issue-' + n;
const normalizeTasks = text => text.replace(/^([ \t]*(?:[-+*]|\d+[.)])[ \t]+)\[[ xX]\]/gm, '$1[ ]');

function shell(command, args, cwd, options = {}) {
  return execFileSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
}

function git(cwd, ...args) {
  return shell('git', args, cwd);
}

function entries(cwd, ref, prefix) {
  return new Map(git(cwd, 'ls-tree', '-r', '-z', ref, '--', prefix + '/')
    .split('\0').filter(Boolean).map(line => {
      const tab = line.indexOf('\t');
      const [mode, type, sha] = line.slice(0, tab).split(' ');
      assert(type === 'blob' && regular(mode), 'Non-regular file in OpenSpec artifacts: ' + line.slice(tab + 1));
      return [line.slice(tab + 1).slice(prefix.length + 1), { mode, sha }];
    }));
}

function taskCounts(cwd, id) {
  const list = JSON.parse(shell('openspec', ['list', '--json'], cwd));
  const matches = list.changes.filter(c => c.name === id);
  assert.equal(matches.length, 1, 'Expected exactly one active change: ' + id);
  const { totalTasks, completedTasks } = matches[0];
  assert(Number.isSafeInteger(totalTasks) && totalTasks > 0 &&
    Number.isSafeInteger(completedTasks) && completedTasks >= 0 &&
    completedTasks <= totalTasks, 'Expected native task counts and at least one task.');
  return { totalTasks, completedTasks };
}

function planningComplete(cwd, id) {
  const status = JSON.parse(shell('openspec', ['status', '--change', id, '--json'], cwd));
  assert(status.changeName === id && status.schemaName === 'spec-driven' &&
    status.isPlanningComplete === true, 'OpenSpec planning artifacts are incomplete or not spec-driven.');
}

export function verifyPlanFiles({ cwd, base, number }) {
  const dir = planDir(number);
  const changes = git(cwd, 'diff', '--name-only', '--no-renames', '-z', base, 'HEAD')
    .split('\0').filter(Boolean);
  assert(changes.length > 0 && changes.every(path => path.startsWith(dir + '/')),
    'Planning PR may change only ' + dir + '/. No source, live specs, or CI files.');
  const files = entries(cwd, 'HEAD', dir);
  assert(files.has('.openspec.yaml') && files.has('tasks.md'), 'Missing native change metadata or tasks.md.');
  const priorArchive = new RegExp('^\\d{4}-\\d{2}-\\d{2}-issue-' + number + '/');
  assert(![...entries(cwd, base, 'openspec/changes/archive').keys()].some(path => priorArchive.test(path)),
    'This planning issue has already been implemented; create a new issue.');
  planningComplete(cwd, 'issue-' + number);
  assert.equal(taskCounts(cwd, 'issue-' + number).completedTasks, 0,
    'Planning tasks must be unchecked.');
}

function diskFiles(root, prefix = '') {
  const result = new Map();
  if (!existsSync(root)) return result;
  for (const dirent of readdirSync(root, { withFileTypes: true })) {
    const path = prefix + dirent.name;
    const full = join(root, dirent.name);
    if (dirent.isDirectory()) {
      for (const [name, bytes] of diskFiles(full, path + '/')) result.set(name, bytes);
    } else {
      assert(dirent.isFile(), 'Unexpected non-regular baseline file: ' + path);
      result.set(path, readFileSync(full));
    }
  }
  return result;
}

export function verifyImplementationFiles({ cwd, base, planningNumber }) {
  const id = 'issue-' + planningNumber;
  const active = planDir(planningNumber);
  const approved = entries(cwd, base, active);
  assert(approved.has('tasks.md'), 'Approved plan is not present on the PR base.');
  assert.equal(entries(cwd, 'HEAD', active).size, 0, 'Completed change is still active.');
  const changed = git(cwd, 'diff', '--name-only', '--no-renames', '-z', base, 'HEAD')
    .split('\0').filter(Boolean);
  const archivePattern = new RegExp('^openspec/changes/archive/\\d{4}-\\d{2}-\\d{2}-' + id + '/');
  const archives = [...new Set(changed.filter(path => archivePattern.test(path))
    .map(path => path.split('/').slice(0, 4).join('/')))];
  assert.equal(archives.length, 1, 'Expected exactly one new archive of ' + id);
  const archive = archives[0];
  assert.equal(entries(cwd, base, archive).size, 0, 'Archive already existed on the base.');
  assert(changed.filter(path => path.startsWith('openspec/changes/'))
    .every(path => path.startsWith(active + '/') || path.startsWith(archive + '/')),
    'Implementation must not change another plan or archive.');
  const archived = entries(cwd, 'HEAD', archive);
  assert.deepEqual([...archived.keys()].sort(), [...approved.keys()].sort(),
    'Archived artifacts differ from approved plan.');
  for (const [file, blob] of approved) {
    const after = archived.get(file);
    assert.equal(after.mode, blob.mode, 'Artifact mode changed: ' + file);
    if (file === 'tasks.md') {
      const old = git(cwd, 'show', base + ':' + active + '/' + file);
      const current = git(cwd, 'show', 'HEAD:' + archive + '/' + file);
      assert.equal(normalizeTasks(current), normalizeTasks(old), 'Approved tasks changed beyond checkbox completion.');
    } else {
      assert.equal(after.sha, blob.sha, 'Approved artifact was changed: ' + file);
    }
  }

  // Re-run the pinned upstream CLI on the approved plan and completed tasks in an
  // isolated copy of the base's OpenSpec tree. Compare its baseline to the PR.
  // This avoids maintaining a second delta-spec parser or merge algorithm.
  const temp = mkdtempSync(join(tmpdir(), 'openspec-archive-check-'));
  try {
    const tar = shell('git', ['archive', base, 'openspec'], cwd, { encoding: 'buffer' });
    shell('tar', ['-xf', '-', '-C', temp], cwd, { input: tar });
    writeFileSync(join(temp, active, 'tasks.md'), git(cwd, 'show', 'HEAD:' + archive + '/tasks.md'));
    planningComplete(temp, id);
    const counts = taskCounts(temp, id);
    assert.equal(counts.completedTasks, counts.totalTasks, 'Complete all approved tasks before archiving.');
    shell('openspec', ['archive', id, '--yes'], temp);
    const expected = diskFiles(join(temp, 'openspec/specs'));
    const actual = entries(cwd, 'HEAD', 'openspec/specs');
    assert.deepEqual([...actual.keys()].sort(), [...expected.keys()].sort(),
      'Baseline spec files differ from native archive output.');
    for (const [path, bytes] of expected) {
      assert(bytes.equals(shell('git', ['show', 'HEAD:openspec/specs/' + path], cwd, { encoding: 'buffer' })),
        'Baseline spec differs from native archive output: ' + path);
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

// Check the committed policy on both sides of any PR, including reviewed
// maintenance upgrades. Keep the compatibility exception frozen.
export function verifyIntakePolicyTransition(cwd, base, repo) {
  const path = '.github/issue-intake.json';
  function policy(ref) {
    const line = git(cwd, 'ls-tree', ref, '--', path).trim();
    if (!line) return null;
    assert(/^100644 blob [a-f0-9]{40}\t\.github\/issue-intake\.json$/.test(line),
      'Intake policy must be a regular committed JSON file.');
    return JSON.parse(git(cwd, 'show', ref + ':' + path));
  }
  assertPolicyTransition(policy(base), policy('HEAD'), repo);
}

// The pre-merge phase contract remains strict. If a live issue read fails
// because a PR has already merged, explain the race without claiming fresh
// authorization or concealing the underlying error.
export async function verifyTechnicalHandoff(ctx, verify = verifyHandoff) {
  try {
    return await verify(ctx, { checkPRLabels: false });
  } catch (error) {
    let current;
    try { current = await ctx.api('/repos/' + ctx.repo + '/pulls/' + ctx.pr.number); }
    catch { throw error; }
    if (current?.number === ctx.pr.number && current.state === 'closed' &&
        current.merged === true && current.head?.sha === ctx.pr.head.sha &&
        current.base?.ref === ctx.pr.base.ref) {
      throw Error('PR #' + ctx.pr.number + ' already merged while phase verification was running. ' +
        'The pre-merge handoff is no longer applicable; verify the merged revision on the default branch. ' +
        'Original verification: ' + error.message, { cause: error });
    }
    throw error;
  }
}

async function main() {
  const env = process.env;
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  // Technical CI uses the immutable event revision; PR label changes are
  // handled by the separate pr-labels check and trusted live gates.
  const pr = event.pull_request;
  assert(pr, 'Run on a pull_request event.');
  const repo = env.GITHUB_REPOSITORY;
  const { phase, number } = phaseOf(pr.head.ref);
  const cwd = process.cwd();
  const base = pr.base.sha;
  verifyIntakePolicyTransition(cwd, base, repo);
  const lockPath = '.openspec-workflow-lock.json';
  function lock(ref) {
    const line = git(cwd, 'ls-tree', ref, '--', lockPath).trim();
    if (!line) return null;
    assert(/^100644 blob [a-f0-9]{40}\t\.openspec-workflow-lock\.json$/.test(line),
      'Workflow ownership lock must be a regular committed JSON file.');
    return JSON.parse(git(cwd, 'show', ref + ':' + lockPath));
  }
  assertLockTransition(lock(base), lock('HEAD'));
  verifyInstalled(cwd);
  if (phase !== 'maintenance') {
    git(cwd, 'merge-base', '--is-ancestor', base, 'HEAD');
    const client = githubClient();
    const ctx = await createGitHubContext({ ...client, repo, defaultBranch: pr.base.ref, baseSha: base, allowMissingIntakePolicy: true });
    const planningNumber = await verifyTechnicalHandoff({ ...ctx, phase, number, pr });
    if (phase === 'plan') verifyPlanFiles({ cwd, base, number });
    else verifyImplementationFiles({ cwd, base, planningNumber });
  }
  console.log('Verified PR phase: ' + phase);
  appendFileSync(env.GITHUB_OUTPUT, 'phase=' + phase + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
