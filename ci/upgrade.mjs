import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, chmodSync, readlinkSync, realpathSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { managedRange, updateManaged, verifyManaged } from './onboarding.mjs';

export const source = 'https://github.com/eliasroennow/openspec-workflow-public.git';
const manifestPath = 'workflow-ownership.json';
const versionPath = '.openspec-workflow-version';
const lockPath = '.openspec-workflow-lock.json';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const tagPattern = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const shaPattern = /^[a-f0-9]{40}$/;
const modes = new Set(['100644', '100755']);
const git = (root, args) => execFileSync('git', args, { cwd: root, maxBuffer: 16 * 1024 * 1024 });
const gitText = (root, args) => git(root, args).toString('utf8').trim();
const safe = path => typeof path === 'string' && /^[A-Za-z0-9._/-]+$/.test(path) &&
  path.split('/').every(part => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git');
const equal = (a, b) => !!a && !!b && a.mode === b.mode && a.bytes.equals(b.bytes);
const info = file => ({ mode: file.mode, sha256: hash(file.bytes) });
const json = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const blockHash = value => hash(Buffer.from(managedRange(value, true).block.replace(/\r\n/g, '\n')));
const text = bytes => {
  const value = bytes.toString('utf8');
  assert(Buffer.from(value).equals(bytes), 'Expected UTF-8 release file.');
  return value;
};

function isOwnedPath(path) {
  return safe(path) && (
    ['.mergify.yml', '.openspec-version', 'dev', 'GLOSSARY.md', 'REPO_SETUP_CHECKLIST.md', manifestPath].includes(path) ||
    /^ci\/[A-Za-z0-9-]+(?:\.test)?\.mjs$/.test(path) ||
    /^\.(?:agents|claude)\/skills\/scope-work\/SKILL\.md$/.test(path) ||
    /^\.github\/(?:ISSUE_TEMPLATE\/(?:plan|implement)\.yml|(?:ISSUE_INTAKE|LIFECYCLE|ONBOARDING)\.md|pull_request_template\.md|rulesets\/(?:README\.md|main-protection(?:-owner)?\.json)|workflows\/(?:labels|lifecycle|risk-floor|pr-labels|main-health)\.yml)$/.test(path)
  );
}

export function parseManifest(bytes) {
  const manifest = JSON.parse(text(bytes));
  const owned = manifest.workflowOwned;
  assert(manifest.schema === 1 && Array.isArray(owned) && owned.every(isOwnedPath) &&
    new Set(owned).size === owned.length, 'Invalid or unsafe workflow-owned path list.');
  for (const required of [manifestPath, '.mergify.yml', '.openspec-version', 'dev', 'ci/upgrade.mjs']) {
    assert(owned.includes(required), 'Required workflow-owned path missing: ' + required);
  }
  assert.deepEqual(manifest.managedBlock, ['AGENTS.md']);
  assert(Array.isArray(manifest.repoOwned) && manifest.repoOwned.every(p => typeof p === 'string') &&
    manifest.repoOwned.includes('.github/workflows/check.yml') &&
    manifest.repoOwned.includes('.github/workflows/nightly.yml') &&
    manifest.repoOwned.includes('.github/issue-intake.json'), 'Missing repo-owned contract.');
  assert.deepEqual(manifest.generated, [versionPath, lockPath]);
  return manifest;
}

export function parseVersion(bytes) {
  const match = /^tag=(v\d+\.\d+\.\d+)\r?\ncommit=([a-f0-9]{40})\r?\n?$/.exec(text(bytes));
  assert(match && tagPattern.test(match[1]), 'Invalid recorded workflow release.');
  return { tag: match[1], commit: match[2] };
}

function versionBytes(v) { return Buffer.from('tag=' + v.tag + '\ncommit=' + v.commit + '\n'); }

// Permit exactly the documented internal skill alias, never arbitrary symlinks.
// Resolve to the canonical physical file before reading or writing it.
function localPath(root, path) {
  if (path !== '.claude/skills/scope-work/SKILL.md') return path;
  const parent = join(root, '.claude');
  const alias = join(parent, 'skills');
  let stat;
  try {
    assert(lstatSync(parent).isDirectory(), 'Not a real directory: .claude');
    stat = lstatSync(alias);
  } catch (error) { if (error.code === 'ENOENT') return path; throw error; }
  if (!stat.isSymbolicLink()) return path;
  const target = resolve(root, '.agents', 'skills');
  const link = readlinkSync(alias);
  assert(!link.startsWith('/') && resolve(parent, link) === target,
    'Unsafe skills alias: expected .claude/skills -> ../.agents/skills.');
  assert(lstatSync(join(root, '.agents')).isDirectory() && lstatSync(target).isDirectory() &&
    realpathSync(alias) === realpathSync(target), 'Unsafe or dangling skills alias.');
  return '.agents/skills/scope-work/SKILL.md';
}

// Refuse all other symlinks, special files and path escapes.
export function localFile(root, path) {
  assert(safe(path), 'Unsafe relative path: ' + path);
  path = localPath(root, path);
  const parts = path.split('/');
  let dir = root;
  for (const part of parts.slice(0, -1)) {
    dir = join(dir, part);
    try { assert(lstatSync(dir).isDirectory(), 'Not a real directory: ' + relative(root, dir)); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  try {
    const target = join(root, path), stat = lstatSync(target);
    assert(stat.isFile(), 'Not a regular file: ' + path);
    return { mode: stat.mode & 0o111 ? '100755' : '100644', bytes: readFileSync(target) };
  } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function requiredLocal(root, path) {
  const file = localFile(root, path);
  assert(file, 'Missing installed file: ' + path);
  return file;
}

function gitFile(root, commit, path) {
  assert(shaPattern.test(commit) && safe(path), 'Invalid release file request.');
  const entry = gitText(root, ['ls-tree', commit, '--', path]);
  const match = /^(100644|100755) blob [a-f0-9]{40}\t(.+)$/.exec(entry);
  assert(match && match[2] === path, 'Missing or nonregular release file: ' + path);
  return { mode: match[1], bytes: git(root, ['show', commit + ':' + path]) };
}

export function readRelease(root, tag) {
  assert(tagPattern.test(tag), 'Specify an exact version tag such as v0.2.3.');
  const commit = gitText(root, ['rev-parse', '--verify', 'refs/tags/' + tag + '^{commit}']);
  assert(shaPattern.test(commit), 'Could not resolve release commit.');
  const manifest = parseManifest(gitFile(root, commit, manifestPath).bytes);
  const files = Object.fromEntries(manifest.workflowOwned.map(path => [path, gitFile(root, commit, path)]));
  const agents = text(gitFile(root, commit, 'AGENTS.md').bytes);
  managedRange(agents, true);
  return { version: { tag, commit }, manifest, files, agents };
}

export function releaseLock(release) {
  return { schema: 1, version: release.version,
    files: Object.fromEntries(release.manifest.workflowOwned.map(path => [path, info(release.files[path])])),
    managedAgentsSha256: blockHash(release.agents) };
}

function exactInstall(root, release) {
  for (const path of release.manifest.workflowOwned) {
    assert(equal(localFile(root, path), release.files[path]), 'Workflow-owned file differs from release: ' + path);
  }
  const agents = text(requiredLocal(root, 'AGENTS.md').bytes);
  assert(verifyManaged(agents, release.agents), 'Managed AGENTS.md differs from release.');
}

export function verifyInstalled(root) {
  const version = localFile(root, versionPath), lockFile = localFile(root, lockPath);
  if (!version && !lockFile) {
    const origin = gitText(root, ['remote', 'get-url', 'origin']);
    assert(/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)eliasroennow\/openspec-workflow-public(?:\.git)?$/i.test(origin),
      'No installed workflow release; perform reviewed adoption.');
    const manifest = parseManifest(requiredLocal(root, manifestPath).bytes);
    for (const path of manifest.workflowOwned) requiredLocal(root, path);
    return null; // upstream itself is the release source, not a consumer
  }
  assert(version && lockFile, 'Missing workflow version or ownership lock; complete reviewed adoption.');
  const installed = parseVersion(version.bytes), lock = JSON.parse(text(lockFile.bytes));
  assert.equal(lock.schema, 1, 'Invalid ownership lock.');
  assert.deepEqual(lock.version, installed, 'Ownership lock and version disagree.');
  const manifest = parseManifest(requiredLocal(root, manifestPath).bytes);
  assert.deepEqual(Object.keys(lock.files ?? {}).sort(), [...manifest.workflowOwned].sort(),
    'Ownership lock paths differ from manifest.');
  for (const path of manifest.workflowOwned) {
    const expected = lock.files[path];
    assert(modes.has(expected?.mode) && /^[a-f0-9]{64}$/.test(expected?.sha256 ?? ''), 'Invalid lock entry: ' + path);
    assert.deepEqual(info(requiredLocal(root, path)), expected, 'Workflow-owned file drift: ' + path);
  }
  assert.equal(blockHash(text(requiredLocal(root, 'AGENTS.md').bytes)), lock.managedAgentsSha256,
    'Managed AGENTS.md drift.');
  return installed;
}

function put(root, path, file) {
  assert(safe(path) && modes.has(file.mode), 'Unsafe workflow write.');
  path = localPath(root, path);
  const parent = dirname(join(root, path));
  // Check existing ancestors before and after creating missing directories.
  localFile(root, path);
  mkdirSync(parent, { recursive: true });
  localFile(root, path);
  const staging = mkdtempSync(join(parent, '.workflow-upgrade-'));
  try {
    const temp = join(staging, 'file');
    writeFileSync(temp, file.bytes);
    chmodSync(temp, file.mode === '100755' ? 0o755 : 0o644);
    renameSync(temp, join(root, path));
  } finally { rmSync(staging, { recursive: true, force: true }); }
  assert(equal(requiredLocal(root, path), file), 'Could not verify workflow write: ' + path);
}

function writeReleaseRecords(root, release) {
  put(root, versionPath, { mode: '100644', bytes: versionBytes(release.version) });
  put(root, lockPath, { mode: '100644', bytes: json(releaseLock(release)) });
  assert.deepEqual(verifyInstalled(root), release.version);
}

// First adoption verifies exact release files and managed instructions.
// It does not repair or overwrite a divergent file or project-specific setup.
export function bootstrapInstall(root, release) {
  const version = localFile(root, versionPath), lock = localFile(root, lockPath);
  assert(!lock, 'Ownership lock already exists; use upgrade instead.');
  if (version) parseVersion(version.bytes);
  exactInstall(root, release);
  writeReleaseRecords(root, release);
  return release.version;
}

// Shared read-only validation for both preflight and installation.
export function planUpgrade(root, previous, next) {
  assert.deepEqual(verifyInstalled(root), previous.version, 'Previous release does not match the recorded version.');
  exactInstall(root, previous);
  assert.deepEqual(JSON.parse(text(requiredLocal(root, lockPath).bytes)), releaseLock(previous),
    'Ownership lock differs from the verified previous release.');
  if (previous.version.tag === next.version.tag) {
    assert.equal(previous.version.commit, next.version.commit, 'Recorded release tag moved.');
    return { sameVersion: true };
  }
  const oldPaths = new Set(previous.manifest.workflowOwned);
  for (const path of oldPaths) {
    assert(next.manifest.workflowOwned.includes(path), 'Ownership removal requires reviewed migration: ' + path);
  }
  for (const path of next.manifest.workflowOwned) {
    if (!oldPaths.has(path)) assert(!localFile(root, path), 'New workflow-owned path collides with local file: ' + path);
  }
  const agents = requiredLocal(root, 'AGENTS.md');
  const updated = updateManaged(text(agents.bytes), previous.agents, next.agents);
  verifyManaged(updated, next.agents);
  const targets = new Map();
  for (const path of next.manifest.workflowOwned) {
    const physical = localPath(root, path);
    if (targets.has(physical)) {
      assert(equal(next.files[path], next.files[targets.get(physical)]), 'Aliased release skills must be identical.');
    } else targets.set(physical, path);
  }
  return { sameVersion: false, oldPaths, agents, updated, targets };
}

export function upgradeInstall(root, previous, next) {
  const plan = planUpgrade(root, previous, next);
  if (plan.sameVersion) return next.version;
  const { oldPaths, agents, updated, targets } = plan;
  // Concurrent edits during the write pass are rejected rather than overwritten.
  for (const [physical, path] of targets) {
    assert.equal(localPath(root, path), physical, 'Skills alias changed during upgrade.');
    const before = localFile(root, path);
    assert(oldPaths.has(path) ? equal(before, previous.files[path]) : before === null,
      'Workflow-owned file changed during upgrade: ' + path);
    put(root, path, next.files[path]);
  }
  assert(equal(requiredLocal(root, 'AGENTS.md'), agents), 'AGENTS.md changed during upgrade.');
  put(root, 'AGENTS.md', { mode: agents.mode, bytes: Buffer.from(updated) });
  exactInstall(root, next);
  writeReleaseRecords(root, next);
  return next.version;
}

// Prevent rewriting the lock to legitimize drift at an unchanged release.
// A changed release or bootstrap still requires independent protected review.
export function assertLockTransition(before, after) {
  if (!before) return;
  assert(after, 'Cannot remove the workflow ownership lock.');
  if (before.version.tag === after.version.tag) {
    assert.deepEqual(after, before, 'Ownership lock changed without a new workflow version.');
  }
}

function withReleases(tags, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'openspec-release-'));
  try {
    git(dir, ['init', '-q']);
    for (const tag of new Set(tags)) {
      assert(tagPattern.test(tag), 'Specify an exact version tag such as v0.2.3.');
      git(dir, ['fetch', '--no-tags', '--no-recurse-submodules', '--depth=1', source,
        'refs/tags/' + tag + ':refs/tags/' + tag]);
    }
    return fn(dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

async function main() {
  const args = process.argv.slice(2), root = resolve(gitText(process.cwd(), ['rev-parse', '--show-toplevel']));
  assert.equal(root, resolve(process.cwd()), 'Run from the repository root.');
  if (args[0] === '--check') {
    assert(args.length === 2 && tagPattern.test(args[1]), 'Usage: ./dev upgrade --check VERSION');
    const tag = args[1];
    let installed = null;
    try {
      const file = localFile(root, versionPath);
      if (file && localFile(root, lockPath)) installed = parseVersion(file.bytes);
    } catch { /* The target preflight reports invalid local records. */ }
    try {
      withReleases([tag, ...(installed ? [installed.tag] : [])], dir => {
        const target = readRelease(dir, tag);
        assert(target.files['ci/upgrade-preflight.mjs'], 'Target does not provide the preflight interface.');
        // Only the trusted source repository's exact release is executed, in
        // a temporary checkout. No candidate or project scripts are executed.
        git(dir, ['checkout', '--detach', '--quiet', target.version.commit]);
        try {
          execFileSync(process.execPath, [join(dir, 'ci/upgrade-preflight.mjs'), root, tag],
            { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] });
        } catch (error) {
          if (error.status === 1) process.exitCode = 1;
          else throw error;
        }
      });
    } catch (error) {
      console.log(JSON.stringify({ schema: 1, target: tag, ready: false,
        findings: [{ code: 'release-unavailable', severity: 'unknown',
          message: 'Cannot verify published release or run its preflight. Verify source access and the exact tag.' }] }, null, 2));
      process.exitCode = 1;
    }
    return;
  }
  if (args[0] === '--reconcile-ruleset') {
    assert(args.length === 2 && /^[1-9][0-9]*$/.test(args[1]) && Number.isSafeInteger(Number(args[1])),
      'Usage: ./dev upgrade --reconcile-ruleset MERGED_PILOT_PR');
    assert(!process.env.GITHUB_ACTIONS, 'Run admin reconciliation only from the reviewed operator checkout, not a workflow.');
    const token = process.env.WORKFLOW_ADMIN_TOKEN;
    assert(token && token !== process.env.GH_TOKEN, 'A separate repository-scoped Administration credential is required.');
    const origin = gitText(root, ['remote', 'get-url', 'origin']);
    const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/i.exec(origin);
    assert(match && process.env.GITHUB_REPOSITORY?.toLowerCase() === match[1].toLowerCase(),
      'Repository environment must match the verified GitHub origin.');
    assert.equal(gitText(root, ['status', '--porcelain']), '', 'Admin reconciliation requires a clean reviewed checkout.');
    assert.equal(gitText(root, ['branch', '--show-current']), 'main', 'Use the reviewed main checkout.');
    const installed = verifyInstalled(root);
    assert(installed, 'The release source is not an adopter.');
    withReleases([installed.tag], dir => {
      const release = readRelease(dir, installed.tag);
      assert.deepEqual(release.version, installed, 'Recorded release differs from published tag.');
      exactInstall(root, release);
      assert.deepEqual(JSON.parse(text(requiredLocal(root, lockPath).bytes)), releaseLock(release),
        'Installed lock differs from the verified published release.');
    });
    const { githubClient } = await import('./issue-handoff.mjs');
    const { reconcileRequiredChecks } = await import('./required-checks.mjs');
    const repo = process.env.GITHUB_REPOSITORY;
    const client = githubClient({ token, repo });
    const mainSha = gitText(root, ['rev-parse', 'HEAD']);
    console.log(JSON.stringify(await reconcileRequiredChecks({ ...client, repo, mainSha, pilotPR: Number(args[1]) })));
    return;
  }
  const bootstrap = args[0] === '--bootstrap';
  const tag = bootstrap ? args[1] : args[0];
  assert(args.length === (bootstrap ? 2 : 1) && tagPattern.test(tag ?? ''),
    'Usage: ./dev upgrade VERSION (or ./dev upgrade --bootstrap VERSION for reviewed first adoption).');
  if (bootstrap) {
    console.log(JSON.stringify(withReleases([tag], dir => bootstrapInstall(root, readRelease(dir, tag)))));
  } else {
    const old = verifyInstalled(root);
    assert(old, 'Upstream source repository is not an adopter.');
    console.log(JSON.stringify(withReleases([old.tag, tag], dir => upgradeInstall(root, readRelease(dir, old.tag), readRelease(dir, tag)))));
  }
  console.log('Verified local release files. Review changes, run checks, and commit via a protected upgrade PR.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
