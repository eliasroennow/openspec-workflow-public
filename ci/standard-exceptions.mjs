import assert from 'node:assert/strict';
import { readFileSync, lstatSync } from 'node:fs';
import { workflowNames, sourceOnlyWorkflow, isReservedName } from './standard-vocabulary.mjs';

export const exceptionPath = 'standard-exceptions.json';
const standard = new Set([...workflowNames, sourceOnlyWorkflow].map(name => name + '.yml'));
const key = (workflow, job) => workflow + ':' + job;
const token = s => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(s);
export const operationalEvents = Object.freeze(['workflow_dispatch','schedule','push','release','deployment','deployment_status','workflow_run','repository_dispatch']);

// A repo-owned, independently reviewed exception authorizes one exact
// non-PR job's self-hosted runner labels. No wildcard, expression or
// permission to skip checks, change ownership or weaken merge protections.
export function parseExceptions(value) {
  assert(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).sort().join(',') === 'runners,schema' &&
    value.schema === 1 && Array.isArray(value.runners), 'Invalid standard-exceptions.json schema.');
  const result = new Map();
  for (const e of value.runners) {
    assert(e && typeof e === 'object' && Object.keys(e).sort().join(',') === 'job,labels,reason,workflow',
      'Invalid runner exception fields.');
    assert(typeof e.workflow === 'string' && /^[A-Za-z0-9_-]+\.ya?ml$/.test(e.workflow) &&
      !standard.has(e.workflow), 'Cannot except a standard workflow.');
    assert(token(e.job), 'Invalid exception job ID.');
    assert(Array.isArray(e.labels) && e.labels.length >= 2 && e.labels.every(token) &&
      new Set(e.labels).size === e.labels.length && e.labels.includes('self-hosted'),
      'Exception requires exact unique self-hosted runner labels.');
    assert(typeof e.reason === 'string' && e.reason.trim().length > 0, 'Runner exception requires a reason.');
    const k = key(e.workflow, e.job);
    assert(!result.has(k), 'Duplicate runner exception: ' + k);
    result.set(k, { ...e, labels: [...e.labels].sort() });
  }
  return result;
}

export function readExceptions(root) {
  const path = new URL(exceptionPath, root);
  try {
    assert(lstatSync(path).isFile(), 'standard-exceptions.json must be a regular file.');
    return parseStandardExceptions(JSON.parse(readFileSync(path, 'utf8'))).runners;
  } catch (e) {
    if (e.code === 'ENOENT') return new Map();
    throw e;
  }
}

export function verifyRunnerException({ exceptions, used, workflow, job, labels, events }) {
  const k = key(workflow, job), e = exceptions.get(k);
  assert(e && !standard.has(workflow), 'Nonstandard runner in ' + workflow + ': ' + job);
  assert(events.length > 0 && events.every(event => operationalEvents.includes(event)),
    'Runner exceptions cannot authorize PR or unverified trigger events: ' + k);
  assert(Array.isArray(labels) && labels.every(token), 'Unverifiable runner labels: ' + k);
  assert.deepEqual([...labels].sort(), e.labels, 'Runner labels do not match reviewed exception: ' + k);
  used.add(k);
}

export function verifyUsedExceptions(exceptions, used) {
  assert.deepEqual([...used].sort(), [...exceptions.keys()].sort(), 'Unused or stale runner exceptions.');
}


const shape = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) &&
  Object.keys(v).sort().join(',') === [...keys].sort().join(',');
const reason = value => typeof value === 'string' && value.trim().length > 0;
const display = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9 _.-]*$/.test(value) && !isReservedName(value);

export function parseStandardExceptions(value = { schema: 1, runners: [] }) {
  assert(value && typeof value === 'object' && !Array.isArray(value) &&
    value.schema === 1 && Array.isArray(value.runners) &&
    Object.keys(value).every(k => ['schema', 'runners', 'workflows', 'scripts'].includes(k)),
    'Invalid standard-exceptions.json schema.');
  const runners = parseExceptions({ schema: 1, runners: value.runners });
  // Legacy v0.3.0 name declarations remain structurally readable during
  // upgrade; only runner exceptions authorize any deviation in v0.3.1.
  const workflows = new Map(), scripts = new Map();
  assert(value.workflows === undefined || Array.isArray(value.workflows), 'Invalid workflow exceptions.');
  assert(value.scripts === undefined || Array.isArray(value.scripts), 'Invalid script exceptions.');
  for (const e of value.workflows ?? []) {
    assert(shape(e, ['workflow', 'name', 'jobs', 'reason']) &&
      typeof e.workflow === 'string' && /^[A-Za-z0-9_-]+\.ya?ml$/.test(e.workflow) &&
      !standard.has(e.workflow) && !isReservedName(e.workflow) && display(e.name) && reason(e.reason) &&
      Array.isArray(e.jobs) && e.jobs.length > 0, 'Invalid operational workflow exception.');
    assert(!workflows.has(e.workflow), 'Duplicate workflow exception: ' + e.workflow);
    const jobs = new Map();
    for (const job of e.jobs) {
      assert(shape(job, ['id', 'name']) && token(job.id) && !isReservedName(job.id) && display(job.name) &&
        !jobs.has(job.id), 'Invalid or duplicate operational job exception.');
      jobs.set(job.id, job.name);
    }
    workflows.set(e.workflow, { name: e.name, jobs, reason: e.reason });
  }
  for (const e of value.scripts ?? []) {
    assert(shape(e, ['path', 'reason']) && typeof e.path === 'string' &&
      /^scripts\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(e.path) &&
      !isReservedName(e.path.slice('scripts/'.length)) && reason(e.reason) && !scripts.has(e.path),
      'Invalid or duplicate project script exception.');
    scripts.set(e.path, e.reason);
  }
  return { runners, workflows, scripts };
}

export function readStandardExceptions(root) {
  const path = new URL(exceptionPath, root);
  try {
    assert(lstatSync(path).isFile(), 'standard-exceptions.json must be a regular file.');
    return parseStandardExceptions(JSON.parse(readFileSync(path, 'utf8')));
  } catch (e) {
    if (e.code === 'ENOENT') return parseStandardExceptions();
    throw e;
  }
}
