import assert from 'node:assert/strict';
import { parseStandardExceptions, verifyRunnerException, verifyUsedExceptions, operationalEvents } from './standard-exceptions.mjs';
import { workflowNames, sourceOnlyWorkflow, isReservedName, requiredHooks, optionalHooks, managedHeadings } from './standard-vocabulary.mjs';
import { managedRange } from './onboarding.mjs';

// Read direct children of the conventional block-style YAML maps used by
// Actions workflows. This is a deliberately restricted format contract, not
// a general YAML parser. Unsupported direct mapping keys fail closed.
function entries(text) {
  const lines = text.split(/\r?\n/);
  const visible = lines.map((line, index) => ({ line, index }))
    .filter(({ line }) => line.trim() && !line.trimStart().startsWith('#'));
  if (!visible.length) return [];
  const indent = Math.min(...visible.map(({ line }) => line.match(/^ */)[0].length));
  const keys = visible.filter(({ line }) => line.match(/^ */)[0].length === indent)
    .map(({ line, index }) => {
      const match = /^(?:'([^']+)'|"([^"]+)"|([a-zA-Z0-9_-]+)):\s*(.*)$/.exec(line.slice(indent));
      assert(match && /^[A-Za-z0-9_-]+$/.test(match[1] ?? match[2] ?? match[3]),
        'Unverifiable workflow YAML mapping: ' + line.trim().slice(0, 100));
      return { key: match[1] ?? match[2] ?? match[3], value: match[4].replace(/\s+#.*$/, '').trim(), index };
    });
  assert.equal(new Set(keys.map(k => k.key)).size, keys.length, 'Duplicate workflow YAML key.');
  return keys.map((entry, i) => ({ ...entry, body: lines.slice(entry.index + 1, keys[i + 1]?.index ?? lines.length).join('\n') }));
}

function entry(text, key) {
  const matches = entries(text).filter(x => x.key === key);
  assert(matches.length <= 1, 'Duplicate workflow YAML key: ' + key);
  return matches[0];
}

const scalar = value => value.replace(/^(['"])(.*)\1$/, '$2');

// Literal display names may be Unicode and project-owned. Reject unsupported
// scalar tricks or expressions instead of interpreting them as a different
// name from GitHub Actions (which could impersonate a required context).
function literalContext(item, fallback) {
  if (!item) return fallback;
  const raw = item.value;
  assert(typeof raw === 'string' && raw.length > 0, 'Unverifiable operational context name.');
  let name = raw;
  if (raw.startsWith('"')) {
    assert(raw.endsWith('"') && raw.length >= 2 && !raw.slice(1,-1).includes('\\') &&
      !raw.slice(1,-1).includes('"'), 'Unverifiable quoted operational context name.');
    name = raw.slice(1,-1);
  } else if (raw.startsWith("'")) {
    assert(raw.endsWith("'") && raw.length >= 2 && !raw.slice(1,-1).replace(/''/g,'').includes("'"),
      'Unverifiable quoted operational context name.');
    name = raw.slice(1,-1).replace(/''/g,"'");
  } else {
    assert(!/^[!&*|>{[\]#%@\x60]/.test(raw), 'Unverifiable operational context name.');
  }
  assert(name.trim() && !name.includes('$' + '{{'), 'Empty or dynamic operational context name.');
  return name;
}
const sequence = value => {
  assert(/^\[.*\]$/.test(value), 'Use a conventional block or inline sequence for workflow events.');
  return value.slice(1, -1).split(',').map(x => scalar(x.trim())).filter(Boolean);
};

export const runner = '$' + '{{ fromJSON(github.event.repository.private && vars.SHARED_CI_RUNNER || \'["ubuntu-latest"]\') }}';
export const phaseIf = '$' + "{{ !cancelled() && steps.phase.outputs.phase != 'plan' }}";

function eventEntries(text, file) {
  const on = entry(text, 'on');
  assert(on, 'Missing on: in ' + file);
  return on.value ? (on.value.startsWith('[') ? sequence(on.value) : [scalar(on.value)])
    .map(key => ({ key, value: '', body: '' })) : entries(on.body);
}

function listValue(item) {
  if (!item) return null;
  if (item.value) return sequence(item.value);
  return item.body.split(/\r?\n/).map(line => line.trim())
    .filter(line => line && !line.startsWith('#')).map(line => {
      const match = /^-\s+(.+)$/.exec(line);
      assert(match, 'Unverifiable workflow sequence.');
      return scalar(match[1].replace(/\s+#.*$/, '').trim());
    });
}

function stepsIn(job) {
  const steps = entry(job.body, 'steps');
  assert(steps && !steps.value, 'Require block-style job steps.');
  // Parse only the conventional YAML sequence of step maps; do not treat
  // a command buried in a shell script as a workflow-level run step.
  const lines = steps.body.split(/\r?\n/);
  const first = lines.find(line => line.trim() && !line.trimStart().startsWith('#'));
  assert(first && /^ +-\s+/.test(first), 'Require a nonempty step sequence.');
  const indent = first.match(/^ */)[0].length;
  const items = [];
  for (const line of lines) {
    if (new RegExp('^ {' + indent + '}-\\s+').test(line)) {
      items.push([line.replace(/^( *)-\s+/, '$1  ')]);
    } else if (items.length) items.at(-1).push(line);
  }
  return items.map(lines => lines.join('\n'));
}

// The shared workflows are byte-verified against the release lock. Every other
// workflow may run candidate code, so it must never hold a token that can
// publish a check or status (which could forge a merge context such as
// verified-merge-gate). Fail closed on any form this restricted reader cannot verify.
export const ownedWorkflowFiles = Object.freeze(workflowNames.filter(name => name !== 'check' && name !== 'nightly').map(name => name + '.yml'));
export class WorkflowPermissionError extends Error {}
const permissionScopes = /^[a-z][a-z-]*$/;
const permissionLevels = new Set(['read', 'write', 'none']);

function permissionGrants(item, where) {
  const fail = message => { throw new WorkflowPermissionError(where + ': ' + message); };
  const value = item.value;
  let pairs;
  if (value === '{}' || value === 'read-all') return;
  if (value === 'write-all') fail('grants write-all.');
  if (value === '') {
    try { pairs = entries(item.body).map(e => [e.key, scalar(e.value)]); }
    catch { fail('unverifiable permissions block.'); }
  } else if (/^\{.*\}$/.test(value)) {
    pairs = value.slice(1, -1).split(',').map(part => part.trim()).filter(Boolean).map(part => {
      const match = /^([a-z][a-z-]*)\s*:\s*([a-z]+)$/.exec(part);
      if (!match) fail('unverifiable permissions entry.');
      return [match[1], match[2]];
    });
  } else fail('unverifiable permissions value.');
  for (const [scope, level] of pairs) {
    if (!permissionScopes.test(scope) || !permissionLevels.has(level)) fail('unverifiable permission ' + scope + '.');
    if ((scope === 'checks' || scope === 'statuses') && level !== 'read' && level !== 'none') {
      fail('grants ' + scope + ': ' + level + '.');
    }
  }
}

export function assertWorkflowPermissions(workflows) {
  for (const [file, text] of Object.entries(workflows)) {
    if (ownedWorkflowFiles.includes(file)) continue;
    const top = entry(text, 'permissions');
    if (!top) throw new WorkflowPermissionError(file + ': declare explicit top-level permissions.');
    permissionGrants(top, file);
    const jobs = entry(text, 'jobs');
    for (const job of jobs && !jobs.value ? entries(jobs.body) : []) {
      const own = entry(job.body, 'permissions');
      if (own) permissionGrants(own, file + ' job ' + job.key);
    }
  }
}

export function assertStandardWorkflows(workflows, exceptions = parseStandardExceptions(), { source = false, permissions = true } = {}) {
  const used = new Set();
  const names = new Set([...workflowNames, ...(source ? [sourceOnlyWorkflow] : [])]);
  const standardFiles = new Set([...names].map(name => name + '.yml'));
  const allowedPR = new Set(['check.yml', 'pr-labels.yml', 'lifecycle.yml', 'risk-floor.yml']);
  for (const file of workflowNames.map(name => name + '.yml')) {
    assert(Object.hasOwn(workflows, file), 'Missing standard workflow: ' + file);
  }
  for (const [file, text] of Object.entries(workflows)) {
    const jobs = entry(text, 'jobs');
    assert(jobs && !jobs.value, 'Use block-style jobs in ' + file + '.');
    const all = entries(jobs.body);
    const events = eventEntries(text, file);
    assert(all.length > 0, 'No runner jobs in ' + file);
    const isStandard = standardFiles.has(file);
    const expected = file.slice(0, -4);
    const actualName = scalar(entry(text, 'name')?.value ?? '');
    if (isStandard) {
      assert.equal(actualName, expected, 'Noncanonical workflow name in ' + file);
      assert.equal(all.length, 1, 'All project checks must run in one job definition in ' + file);
      assert.equal(all[0].key, expected, 'Noncanonical job ID in ' + file);
      assert.equal(scalar(entry(all[0].body, 'name')?.value ?? all[0].key), expected, 'Noncanonical job name in ' + file);
    } else {
      // Standard aliases cannot masquerade as project workflows or jobs.
      const operationalName = literalContext(entry(text,'name'), expected);
      assert(!isReservedName(file) && !isReservedName(operationalName), 'Duplicate or misplaced reserved workflow name in ' + file);
      assert(!events.some(e => ['pull_request','pull_request_target'].includes(e.key)), 'Separate PR workflow is not part of the standard: ' + file);
      assert(events.length > 0 && events.every(e => operationalEvents.includes(e.key)),
        'Separate PR workflow or unverified trigger: ' + file);
      // A repository_dispatch event is external input, not a PR gate. Require
      // an explicit literal event type list; project code owns payload validation.
      const dispatch = events.find(e => e.key === 'repository_dispatch');
      if (dispatch) {
        const types = !dispatch.value && listValue(entry(dispatch.body, 'types'));
        assert(types && types.length > 0 && new Set(types).size === types.length &&
          types.every(type => /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(type)),
          'repository_dispatch requires explicit unique literal event types: ' + file);
        assert(entries(dispatch.body).length === 1, 'Unverifiable repository_dispatch options: ' + file);
      }
      for (const j of all) {
        const name = literalContext(entry(j.body,'name'),j.key);
        assert(!isReservedName(j.key) && !isReservedName(name),
          'Reserved operational job context: ' + file + ':' + j.key);
      }
    }
    for (const job of all) {
      assert(!job.value, 'Use a block-style job in ' + file);
      const target = entry(job.body, 'runs-on');
      if (scalar(target?.value ?? '') !== runner) {
        assert(exceptions.runners.has(file + ':' + job.key), 'Nonstandard runner in ' + file + ': ' + job.key);
        verifyRunnerException({ exceptions: exceptions.runners, used, workflow: file, job: job.key,
          labels: listValue(target), events: events.map(e => e.key) });
      }
      const name = scalar(entry(job.body, 'name')?.value ?? job.key);
      for (const standard of ['check', 'nightly']) {
        assert(name !== standard || file === standard + '.yml',
          'Duplicate or misplaced ' + standard + ' job in ' + file);
      }
    }
    if (events.some(e => ['pull_request', 'pull_request_target'].includes(e.key))) {
      assert(allowedPR.has(file), 'Separate PR workflow is not part of the standard: ' + file);
    }
    if (!['check.yml', 'nightly.yml'].includes(file)) continue;
    const lane = file.slice(0, -4);
    assert.equal(scalar(entry(text, 'name')?.value ?? ''), lane, 'Noncanonical workflow name in ' + file);
    assert.equal(all.length, 1, 'All project checks must run in one job definition in ' + file);
    const job = all[0];
    assert.equal(job.key, lane, 'Noncanonical job ID in ' + file);
    assert.equal(scalar(entry(job.body, 'name')?.value ?? job.key), lane, 'Noncanonical check context in ' + file);
    for (const key of ['if', 'continue-on-error', 'uses', 'needs', ...(lane === 'check' ? ['strategy'] : [])]) {
      assert(!entry(job.body, key), 'Unexpected job-level ' + key + ' in ' + file);
    }
    const strategy = entry(job.body, 'strategy');
    const sharded = lane === 'nightly' && !!strategy;
    if (sharded) {
      assert(!strategy.value && entries(strategy.body).every(e => ['matrix', 'fail-fast', 'max-parallel'].includes(e.key)), 'Use a static nightly group matrix.');
      assert.equal(entry(strategy.body, 'fail-fast')?.value, 'false', 'Run every nightly group even after a failure.');
      const matrix = entry(strategy.body, 'matrix');
      assert(matrix && !matrix.value && entries(matrix.body).length === 1, 'Nightly matrix must have exactly one group axis.');
      const groups = listValue(entry(matrix.body, 'group'));
      assert(groups && groups.length > 0 && groups.every(g => /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(g)) &&
        new Set(groups).size === groups.length, 'Nightly groups must be explicit, safe and unique.');
      const cap = entry(strategy.body, 'max-parallel');
      if (cap) assert(/^[1-9][0-9]*$/.test(cap.value), 'Invalid nightly max-parallel.');
    }
    const steps = stepsIn(job);
    const command = sharded ? './dev nightly "$NIGHTLY_GROUP"' : './dev ' + lane;
    const commands = steps.filter(step => scalar(entry(step, 'run')?.value ?? '') === command);
    assert.equal(commands.length, 1, 'Require exactly one ./dev ' + lane + ' step in ' + file);
    assert(!entry(commands[0], 'continue-on-error'), 'Do not suppress the project check result.');
    if (lane === 'check') {
      assert.equal(entry(commands[0], 'if')?.value, phaseIf, 'Only the verified plan phase may skip project checks.');
      const guards = steps.filter(step => scalar(entry(step, 'id')?.value ?? '') === 'phase' &&
        scalar(entry(step, 'run')?.value ?? '') === 'node ci/phase-check.mjs');
      assert.equal(guards.length, 1, 'Require the technical phase guard.');
      assert(steps.indexOf(guards[0]) < steps.indexOf(commands[0]), 'Phase guard must precede project checks.');
      assert.equal(entry(guards[0], 'if')?.value, "github.event_name == 'pull_request'", 'Phase guard runs on every PR.');
      assert(!entry(guards[0], 'continue-on-error'), 'Do not suppress phase verification errors.');
      assert.deepEqual(events.map(e => e.key).sort(), ['pull_request', 'push'], 'check.yml must run on PRs and main pushes only.');
      for (const event of events) {
        assert(!event.value, 'Use block-style event configuration in ' + file);
        assert.deepEqual(listValue(entry(event.body, 'branches')), ['main'], 'Check must cover main.');
        for (const key of ['paths', 'paths-ignore', 'branches-ignore']) {
          assert(!entry(event.body, key), 'Do not narrow the required check with ' + key);
        }
      }
      const pr = events.find(e => e.key === 'pull_request');
      const types = listValue(entry(pr.body, 'types'));
      assert(types && new Set(types).size === types.length, 'Specify the standard PR event types.');
      assert.deepEqual([...types].sort(), ['opened', 'synchronize', 'reopened', 'edited', 'ready_for_review'].sort(),
        'Project CI must not run on label-only PR events.');
    } else {
      assert(!entry(commands[0], 'if'), 'Nightly verification must run.');
      if (sharded) {
        const env = entry(commands[0], 'env');
        const expression = '$' + '{{ matrix.group }}';
        assert.equal(entry(env?.body ?? '', 'NIGHTLY_GROUP')?.value, expression, 'Nightly group must come from the matrix.');
      }
      assert.deepEqual(events.map(e => e.key).sort(), ['schedule', 'workflow_dispatch'], 'Nightly must be scheduled and manually runnable.');
    }
  }
  verifyUsedExceptions(exceptions.runners, used);
  if (permissions) assertWorkflowPermissions(workflows);
}


// The contract owns only the two exact entry points. Project internals,
// including scripts with familiar CI-related names, are not workflow contexts.
export function assertScriptInterfaces(entries) {
  for (const hook of [...requiredHooks, ...optionalHooks]) {
    const matches = entries.filter(e => e.path === hook);
    assert(matches.length <= 1, 'Duplicate project hook: ' + hook);
    if (!matches.length) {
      assert(!requiredHooks.includes(hook), 'Missing repository project check hook.');
      continue;
    }
    assert(matches[0].mode === '100755' && matches[0].type === 'blob',
      'Project hook must be an executable regular file: ' + hook);
  }
}

export function assertManagedHeadings(agents) {
  const block = managedRange(agents, true).block;
  let fence = null;
  const headings = [];
  for (const line of block.split(/\r?\n/)) {
    const marker = /^ {0,3}([^\w\s]{3,})/.exec(line)?.[1];
    if (marker && (marker.startsWith('~~~') || marker.startsWith(String.fromCharCode(96).repeat(3)))) {
      if (!fence) fence = marker[0];
      else if (fence === marker[0]) fence = null;
      continue;
    }
    if (!fence && /^#{1,6}\s/.test(line)) headings.push(line.trimEnd());
  }
  assert(!fence, 'Unterminated managed instruction code fence.');
  assert.deepEqual(headings, managedHeadings, 'Unknown, missing or noncanonical managed AGENTS.md heading.');
}
