import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { localFile, parseVersion, readRelease, releaseLock, planUpgrade } from './upgrade.mjs';
import { localSnapshots } from './git-snapshot.mjs';
import { verifySnapshotOwnership } from './standard-conformance.mjs';
import { assertStandardWorkflows, assertScriptInterfaces, assertWorkflowPermissions } from './workflow-standard.mjs';
import { parseStandardExceptions } from './standard-exceptions.mjs';
import { githubClient } from './issue-handoff.mjs';
import { discoverDefinitions, resolvePolicy } from './onboarding.mjs';
import { parseIntakePolicy } from './issue-metadata.mjs';
import { planLabelReconciliation } from './label-policy.mjs';
import { effectiveRules, requiredCheckDrift } from './required-checks.mjs';

const versionPath = '.openspec-workflow-version';
const lockPath = '.openspec-workflow-lock.json';
const git = (root, args) => execFileSync('git', args, { cwd: root, encoding: 'utf8',
  timeout: 15000, maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sha = value => /^[a-f0-9]{40}$/.test(value ?? '');

// This diagnostic only recognizes the canonical block form used by releases.
// Ambiguous third-party configuration is unknown, never authorization.
export function queuePolicy(text) {
  if (text === null) return { state: 'absent', labels: [] };
  if (typeof text !== 'string') return { state: 'unknown', labels: [] };
  if (!/^queue_rules:[ \t]*(?:#.*)?$/m.test(text)) return { state: 'unknown', labels: [] };
  const maps = [...text.matchAll(/^merge_queue:[ \t]*(?:#.*)?$/gm)];
  if (maps.length > 1 || (!maps.length && /^merge_queue:/m.test(text))) return { state: 'unknown', labels: [] };
  let block = '';
  if (maps.length) {
    const rest = text.slice(maps[0].index + maps[0][0].length).split(/\r?\n/);
    const end = rest.findIndex(line => /^[^\s#]/.test(line));
    block = (end < 0 ? rest : rest.slice(0, end)).join('\n');
    if (/^\s*<<:/m.test(block)) return { state: 'unknown', labels: [] };
  }
  const labels = [];
  for (const [key, fallback] of [['queued_label','queued'],['dequeued_label','dequeued'],['checking_label',null]]) {
    const matches = [...block.matchAll(new RegExp('^  ' + key + ':[ \\t]*(.*)$', 'gm'))];
    if (matches.length > 1) return { state: 'unknown', labels: [] };
    const value = matches.length ? matches[0][1].replace(/\s+#.*$/, '').trim() : fallback;
    if (value === null || value === 'null' || value === '~') continue;
    if (!/^[A-Za-z0-9_-]+$/.test(value)) return { state: 'unknown', labels: [] };
    labels.push(value);
  }
  return { state: labels.length ? 'emits-labels' : 'disabled', labels };
}

function listDir(root, path) {
  // Reject symlinked interface directories; do not inspect arbitrary scripts.
  let dir = root;
  for (const part of path.split('/')) {
    dir = join(dir, part);
    try { assert(lstatSync(dir).isDirectory(), 'Expected real directory: ' + path); }
    catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  }
  return readdirSync(dir).map(name => {
    const s = lstatSync(join(dir, name));
    return { path: name, type: s.isDirectory() ? 'tree' : 'blob',
      mode: s.isSymbolicLink() ? '120000' : s.isDirectory() ? '040000' :
        s.isFile() ? (s.mode & 0o111 ? '100755' : '100644') : 'special' };
  });
}

// Read the candidate interface projection, overlaying only target-owned files.
// The real upgrade remains a separate explicit reviewed operation.
export function projectedInterfaces(root, target) {
  const workflows = {};
  for (const entry of listDir(root, '.github/workflows')) {
    if (!/\.ya?ml$/i.test(entry.path)) continue;
    assert(/^[A-Za-z0-9_-]+\.ya?ml$/.test(entry.path), 'Invalid workflow filename: ' + entry.path);
    const path = '.github/workflows/' + entry.path;
    if (Object.hasOwn(target.files, path)) continue;
    const file = localFile(root, path);
    assert(file, 'Workflow disappeared: ' + path);
    workflows[entry.path] = file.bytes.toString('utf8');
  }
  for (const [path, file] of Object.entries(target.files)) {
    if (/^\.github\/workflows\/[A-Za-z0-9_-]+\.yml$/.test(path))
      workflows[path.split('/').at(-1)] = file.bytes.toString('utf8');
  }
  const raw = localFile(root, 'standard-exceptions.json');
  const exceptions = raw ? JSON.parse(raw.bytes.toString('utf8')) : undefined;
  return { workflows, scripts: listDir(root, 'scripts'), exceptions };
}

export function inspectDefaultBranch(root) {
  const origin = git(root, ['remote', 'get-url', 'origin']);
  const remote = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/i.exec(origin);
  assert(remote, 'Cannot verify GitHub origin.');
  const ref = git(root, ['ls-remote', '--exit-code', 'origin', 'refs/heads/main']);
  const match = /^([a-f0-9]{40})\s+refs\/heads\/main$/.exec(ref);
  assert(match, 'Cannot verify current origin main.');
  const commit = match[1];
  // Never fetch or change consumer refs. A stale local checkout is unknown.
  assert.equal(git(root, ['cat-file', '-t', commit]), 'commit', 'Fetch origin main before preflight.');
  function file(path) {
    const result = git(root, ['ls-tree', commit, '--', path]);
    if (!result) return null;
    assert(/^100(?:644|755) blob [a-f0-9]{40}\t/.test(result), 'Nonregular base interface: ' + path);
    return git(root, ['show', commit + ':' + path]);
  }
  const raw = file(versionPath);
  let installed = null;
  if (raw !== null) installed = parseVersion(Buffer.from(raw));
  return { repo: remote[1].toLowerCase(), sha: commit, installed, mergify: file('.mergify.yml'), verifier: file('ci/workflow-standard.mjs') };
}

// Read-only live integration checks. Keep unavailable reads distinct from
// verified migration findings and preserve the reviewed intake cutoff.
export async function inspectNativePreflight({ root, base, client }) {
  const findings = [];
  const add = (code, severity, message) => findings.push({ code, severity, message });
  const repo = base?.repo;
  if (!repo || !client) return [{ code: 'native-unverified', severity: 'unknown',
    message: 'Supply the repository-scoped read credential and matching GITHUB_REPOSITORY to verify native labels, intake and rules.' }];
  const prefix = '/repos/' + repo, ref = prefix + '/git/ref/heads/main';
  async function current() {
    const meta = await client.api(prefix);
    assert(meta.full_name?.toLowerCase() === repo && meta.default_branch === 'main', 'Unexpected repository or default branch.');
    const value = await client.api(ref);
    assert(value.ref === 'refs/heads/main' && value.object?.sha === base.sha, 'Current main changed; rerun preflight.');
  }
  try { await current(); }
  catch { return [{ code: 'native-unverified', severity: 'unknown', message: 'Cannot verify the current native repository and main revision.' }]; }
  try {
    const actions = planLabelReconciliation(await client.list(prefix+'/labels'));
    if (actions.length) add('native-labels', 'migration', 'Canonical label inventory requires '+actions.length+' reconciliation actions. Review activation and preserve historical assignments.');
    else add('native-labels', 'info', 'Canonical label inventory conforms.');
  } catch { add('native-labels', 'unknown', 'Cannot verify complete native label inventory.'); }
  try {
    const definitions = await discoverDefinitions(client,repo);
    const staged = localFile(root,'.github/issue-intake.json');
    const baseFile = await (await localSnapshots(root)(base.sha)).file('.github/issue-intake.json');
    const committed = baseFile ? parseIntakePolicy(JSON.parse(baseFile.bytes.toString('utf8')),repo) : null;
    const local = staged ? parseIntakePolicy(JSON.parse(staged.bytes.toString('utf8')),repo) : null;
    if (!committed && !local) {
      // Validate schema without establishing a new cutoff. Actual setup
      // captures its compatibility boundary separately through native reads.
      resolvePolicy({repo,definitions,cutoff:0});
      add('native-intake','migration','Native issue types and fields are available; perform reviewed repository-bound intake setup before adoption.');
    } else {
      const expected = resolvePolicy({repo,definitions,committed,staged:local});
      if (!local || !local.repository || local.repository.toLowerCase()!==expected.repository.toLowerCase())
        add('native-intake','migration','Complete reviewed repository-bound intake setup; retain the existing cutoff.');
      else add('native-intake','info','Native type and field mapping match the local policy and preserve the reviewed cutoff.');
    }
  } catch { add('native-intake','unknown','Cannot verify native issue schema or existing intake policy. Inspect authorized setup diagnostics; do not reset the cutoff.'); }
  try {
    const findingsForRules = requiredCheckDrift(await effectiveRules(client.api,repo));
    if (findingsForRules.length) add('native-rules','migration',findingsForRules.join('; ') + '. Preserve existing checks; reconcile only after reviewed activation.');
    else add('native-rules','info','Required active context sources and main rules conform.');
  } catch { add('native-rules','unknown','Cannot verify effective native main rules.'); }
  try { await current(); }
  catch { return [{code:'native-unverified',severity:'unknown',message:'Native main changed or became unavailable during preflight; discard the live findings and retry.'}]; }
  return findings;
}

export function upgradePreflight({ root, target, previous = null, base = null, baseValidator = null, baseError = null, nativeFindings = [] }) {
  const findings = [];
  const add = (code, severity, message) => findings.push({ code, severity, message });
  let installed = null;
  try {
    const version = localFile(root, versionPath), lock = localFile(root, lockPath);
    if (version) installed = parseVersion(version.bytes);
    if (!lock) {
      add('bootstrap-required', 'migration', 'No installed ownership lock. Perform a reviewed first adoption of the target files and bootstrap; do not invent a lock.');
    } else {
      assert(installed && previous, 'Installed lock requires its verified published previous release.');
      planUpgrade(root, previous, target);
      add('ownership-verified', 'info', 'Installed bytes, modes, managed instructions and lock match the verified previous release; target owned paths are compatible.');
    }
  } catch (error) {
    add('ownership-blocked', 'blocker', error.message);
  }

  let projection;
  try {
    projection = projectedInterfaces(root, target);
    // Reported as its own finding; the interface check below skips it.
    try { assertWorkflowPermissions(projection.workflows); }
    catch (error) {
      add('workflow-permissions', 'migration', error.message + ' Give every project workflow explicit top-level permissions ' +
        'and never checks: write, statuses: write or write-all, so no workflow running candidate code can publish a merge context.');
    }
    const exceptions = parseStandardExceptions(projection.exceptions);
    assertStandardWorkflows(projection.workflows, exceptions, { permissions: false });
    assertScriptInterfaces(projection.scripts);
    add('target-interfaces', 'info', 'Projected target workflow interfaces and project hooks conform.');
  } catch (error) {
    add('project-migration', 'migration', error.message + ' Preserve project tests, deployment and operational behavior while migrating the shared interface.');
  }
  if (!base || !sha(base.sha)) {
    add('base-unverified', 'unknown', 'Cannot verify current origin/main policy. Fetch the actual main revision and rerun. ' + (baseError ?? ''));
  } else {
    const active = queuePolicy(base.mergify);
    const proposed = queuePolicy(target.files['.mergify.yml']?.bytes.toString('utf8'));
    if (active.state === 'unknown' || proposed.state === 'unknown') {
      add('queue-policy-unverified', 'unknown', 'Queue label configuration is not in the supported form. Inspect the active policy before adoption.');
    } else if (active.state === 'emits-labels' && proposed.state === 'disabled') {
      add('queue-bootstrap', 'owner', 'Active main may emit ' + active.labels.join(', ') +
        ' until the upgrade merges. Try normal reviewed merge; if the old policy rejects its own queue labels, use the documented one-time owner procedure only after verifying all other gates.');
    } else {
      add('queue-policy', 'info', 'No detected transition from emitted queue-state labels to disabled labels.');
    }
    if (projection && base.verifier !== null) {
      if (baseValidator) {
        try {
          baseValidator(projection);
          add('active-interface-validator', 'info', 'Projected interface also conforms to the verified active release validator.');
        } catch (error) {
          add('active-interface-conflict', 'migration', 'Active verifier still rejects the projection: ' + error.message +
            '. Keep prior declarations through activation, split unrelated operations into a later PR, and follow supervised transition only if needed.');
        }
      } else {
        add('active-verifier-unverified', 'unknown', 'Active verifier exists but its published identity could not be verified. Do not treat target conformance as active authorization.');
      }
    } else if (base.verifier === null) {
      add('legacy-base', 'info', 'No active exported standard-interface verifier; check all existing live protections separately.');
    }
  }
  findings.push(...nativeFindings);
  return { schema: 1, target: target.version, installed, base: base?.sha ?? null,
    ready: findings.every(f => f.severity === 'info'), findings };
}

async function main() {
  const [rootArg, tag] = process.argv.slice(2);
  assert(rootArg && tag, 'Use ./dev upgrade --check VERSION.');
  const root = resolve(rootArg), releaseRoot = dirname(dirname(fileURLToPath(import.meta.url)));
  const target = readRelease(releaseRoot, tag);
  let previous = null, base = null, baseValidator = null, baseError = null;
  try {
    const marker = localFile(root, versionPath);
    if (marker && localFile(root, lockPath)) previous = readRelease(releaseRoot, parseVersion(marker.bytes).tag);
  } catch { /* Ownership validation reports the missing previous release. */ }
  try {
    base = inspectDefaultBranch(root);
    // Compare the actual active verifier to the exact published previous
    // release, then load that trusted code in another temporary worktree.
    if (previous && base.installed?.tag === previous.version.tag &&
        base.installed.commit === previous.version.commit && base.verifier !== null &&
        previous.files['ci/workflow-standard.mjs']?.bytes.toString('utf8').trim() === base.verifier) {
      const snapshot = await localSnapshots(root)(base.sha);
      await verifySnapshotOwnership(snapshot, { repo: base.repo,
        expectedRelease: { version: previous.version, lock: releaseLock(previous) } });
      const old = join(releaseRoot, 'preflight-previous');
      git(releaseRoot, ['worktree', 'add', '--detach', '--quiet', old, previous.version.commit]);
      const validator = await import(pathToFileURL(join(old,'ci/workflow-standard.mjs')).href);
      const exceptions = await import(pathToFileURL(join(old,'ci/standard-exceptions.mjs')).href);
      baseValidator = projection => {
        const policy = exceptions.parseStandardExceptions(projection.exceptions);
        validator.assertStandardWorkflows(projection.workflows, policy);
        validator.assertScriptInterfaces(projection.scripts, policy);
      };
    }
  } catch { baseError = 'Default branch or its active release verifier is unavailable.'; }
  const client = base && process.env.GH_TOKEN && process.env.GITHUB_REPOSITORY?.toLowerCase() === base.repo ?
    githubClient({repo:base.repo,apiVersion:'2026-03-10'}) : null;
  const nativeFindings = await inspectNativePreflight({root,base,client});
  const report = upgradePreflight({ root, target, previous, base, baseValidator, baseError, nativeFindings });
  console.log(JSON.stringify(report, null, 2));
  if (!report.ready) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
