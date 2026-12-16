import assert from 'node:assert/strict';
import { requireAllowedLabels } from './label-policy.mjs';
import { issueRisk, isRiskLabel, requireRiskRecord, riskLevels } from './risk-labels.mjs';
import { verifiedRiskFloor } from './risk-floor.mjs';

export const types = Object.freeze(['Feature', 'Bug', 'Task', 'Harness']);
export const priorities = Object.freeze(['Urgent', 'High', 'Medium', 'Low']);
export const efforts = Object.freeze(['High', 'Medium', 'Low']);
export const fieldOptions = Object.freeze({ Priority: priorities, Effort: efforts });
export const mainHealthMarker = '<!-- openspec-workflow:main-health -->';
export const isMainHealthIssue = issue => typeof issue?.body === 'string' && issue.body.startsWith(mainHealthMarker + '\n');
export const fleetDriftPrefix = '<!-- openspec-workflow:fleet-drift:';
export const isFleetDriftIssue = issue => typeof issue?.body === 'string' && issue.body.startsWith(fleetDriftPrefix);
export const isOperationalIssue = issue => isMainHealthIssue(issue) || isFleetDriftIssue(issue);
export const maintenanceTaskMarker = '### Maintenance task\n\n';
export const isMaintenanceTask = issue => typeof issue?.body === 'string' &&
  issue.body.startsWith(maintenanceTaskMarker);
const positive = n => Number.isSafeInteger(n) && n > 0;
const record = v => v && typeof v === 'object' && !Array.isArray(v);
const pathFor = (ctx, n) => '/repos/' + ctx.repo + '/issues/' + n;

export function parseIntakePolicy(value, repo = null) {
  assert(record(value) && Object.keys(value).every(k => ['legacyThroughIssue', 'fieldIds', 'repository'].includes(k)),
    'Invalid issue intake policy.');
  assert(Number.isSafeInteger(value.legacyThroughIssue) && value.legacyThroughIssue >= 0,
    'Set a reviewed legacyThroughIssue cutoff (zero for a new repository).');
  if (value.repository !== undefined) {
    assert(typeof value.repository === 'string' && /^[^/]+\/[^/]+$/.test(value.repository),
      'Invalid intake policy repository identity.');
    if (repo !== null) assert.equal(value.repository.toLowerCase(), repo.toLowerCase(),
      'Intake policy belongs to another repository.');
  }
  if (value.fieldIds !== undefined) {
    const ids = value.fieldIds;
    assert(record(ids) && Object.keys(ids).length === 2 &&
      positive(ids.Priority) && positive(ids.Effort) && ids.Priority !== ids.Effort,
    'Field mapping must identify distinct native Priority and Effort IDs.');
  }
  return value;
}

// The existing migration boundary is immutable across ordinary upgrades.
export function assertPolicyTransition(previous, next, repo) {
  if (previous !== null) {
    parseIntakePolicy(previous, repo);
    assert(next !== null, 'Cannot remove the reviewed intake policy.');
    assert.equal(parseIntakePolicy(next, repo).legacyThroughIssue, previous.legacyThroughIssue,
      'Cannot change the reviewed legacy cutoff during an upgrade.');
    if (previous.repository) assert(next.repository, 'Cannot remove the policy repository binding.');
    if (previous.fieldIds) assert(next.fieldIds, 'Cannot remove verified native field mapping.');
  } else if (next !== null) parseIntakePolicy(next, repo);
}

export function policyFromDefinitions(definitions, legacyThroughIssue) {
  assert(Array.isArray(definitions), 'Expected account-native issue field definitions.');
  const fieldIds = {};
  for (const [name, values] of Object.entries(fieldOptions)) {
    const matches = definitions.filter(f => f.name === name);
    assert.equal(matches.length, 1, 'Required field missing or ambiguous: ' + name);
    const field = matches[0];
    assert(positive(field.id) && field.data_type === 'single_select' && Array.isArray(field.options),
      'Invalid native single-select field: ' + name);
    assert(field.options.every(option => positive(option.id) && typeof option.name === 'string') &&
      new Set(field.options.map(option => option.id)).size === field.options.length,
      'Invalid or duplicate native field options: ' + name);
    assert.deepEqual(field.options.map(o => o.name).sort(), [...values].sort(),
      'Configure canonical native options for ' + name);
    fieldIds[name] = field.id;
  }
  return parseIntakePolicy({ legacyThroughIssue, fieldIds });
}

export function isNewIssue(ctx, issue) {
  // Technical CI for the initial adoption may read an older immutable base.
  // Trusted lifecycle/claim commands require the policy on the default branch.
  return ctx.intakePolicy != null && issue.number > ctx.intakePolicy.legacyThroughIssue;
}

export function fieldSelection(values, name, policy, strict = true) {
  assert(Array.isArray(values), 'Native issue field values could not be read.');
  const allowed = fieldOptions[name];
  assert(allowed, 'Unknown field ' + name);
  const expectedId = policy?.fieldIds?.[name];
  const matches = values.filter(v => v.issue_field_name === name ||
    (expectedId !== undefined && v.issue_field_id === expectedId));
  if (matches.length === 0 && !strict) return null;
  assert.equal(matches.length, 1, 'Required native ' + name + ' missing or ambiguous.');
  const value = matches[0];
  assert(positive(value.issue_field_id) && value.issue_field_name === name &&
    (expectedId === undefined || value.issue_field_id === expectedId) &&
    value.data_type === 'single_select' &&
    positive(value.single_select_option?.id) && value.value === value.single_select_option.id &&
    allowed.includes(value.single_select_option.name),
    'Invalid native ' + name + ' field/option.');
  return value.single_select_option.name;
}

export async function nativeFields(ctx, issue) {
  return ctx.list(pathFor(ctx, issue.number) + '/issue-field-values');
}

export function nativeType(issue, strict = true) {
  if (issue.type == null && !strict) return null;
  assert(types.includes(issue.type?.name) && positive(issue.type.id) && issue.type.is_enabled !== false,
    'Missing or invalid native issue type.');
  return issue.type.name;
}

export function requireRiskRationale(body) {
  const match = /(?:^|\n)### Risk rationale[ \t]*\r?\n([\s\S]*?)(?=\r?\n#{1,6}\s|$)/.exec(body ?? '');
  assert(match && match[1].trim().length > 0, 'Issue requires a nonempty Risk rationale section.');
}

export async function verifyRisk(ctx, issue, strict) {
  const labels = requireAllowedLabels(issue);
  assert(!labels.some(l => l.toLowerCase() === 'do-not-merge'), 'Issue is on hold.');
  const any = labels.some(isRiskLabel);
  if (!strict && !any) return null;
  try { requireRiskRecord(issue); }
  catch (error) { assert.fail(error.message); }
  const risk = issueRisk(issue);
  const events = await ctx.list(pathFor(ctx, issue.number) + '/events');
  assert.equal(verifiedRiskFloor(issue, events), risk,
    'Risk history is missing, inconsistent, or downgraded. Restore the recorded floor.');
  return risk;
}

// Authoritative values are native fields; no duplicate classification state.
export async function verifyPhaseMetadata(ctx, issue, { strict = isNewIssue(ctx, issue) } = {}) {
  assert(issue.state === 'open' && !issue.pull_request, 'Expected open native phase issue.');
  assert(!isMaintenanceTask(issue) && !isOperationalIssue(issue), 'Maintenance task or health incident cannot become executable phase work.');
  requireAllowedLabels(issue);
  const type = nativeType(issue, strict);
  const values = await nativeFields(ctx, issue);
  const priority = fieldSelection(values, 'Priority', ctx.intakePolicy, strict) ?? 'Medium';
  const effort = fieldSelection(values, 'Effort', ctx.intakePolicy, strict);
  const risk = await verifyRisk(ctx, issue, strict);
  if (strict) {
    assert(typeof issue.title === 'string' && issue.title.trim() && typeof issue.body === 'string' &&
      issue.body.trim(), 'Missing scoped issue title or body.');
    requireRiskRationale(issue.body);
  }
  return { type, priority, effort, risk };
}

function ownIssue(ctx, value, number) {
  assert(value && !value.pull_request && positive(value.id) && positive(value.number) &&
    (number === undefined || value.number === number) &&
    typeof value.repository_url === 'string' &&
    new URL(value.repository_url).pathname.toLowerCase() === '/repos/' + ctx.repo.toLowerCase(),
    'Native hierarchy issue identity or repository could not be verified.');
  return value;
}

export async function nativeParent(ctx, issue) {
  let link;
  try { link = await ctx.api(pathFor(ctx, issue.number) + '/parent'); }
  catch (error) {
    if (error.status !== 404) throw error;
    assert(!issue.parent_issue_url, 'Native parent reference is inaccessible.');
    return null;
  }
  ownIssue(ctx, link);
  const parent = ownIssue(ctx, await ctx.api(pathFor(ctx, link.number)), link.number);
  assert(['open', 'closed'].includes(parent.state), 'Unknown native parent state.');
  if (parent.state === 'open') requireAllowedLabels(parent);
  assert(!isMaintenanceTask(parent) && !isOperationalIssue(parent), 'A maintenance task or health incident cannot be an organizational parent.');
  assert(parent.id === link.id && parent.id !== issue.id &&
    Array.isArray(parent.labels) && !parent.labels.some(l => /^(plan|implement)$/i.test(l.name)),
    'Organizational parent must be a same-repo issue without phase labels.');
  const children = await ctx.list(pathFor(ctx, parent.number) + '/sub_issues');
  assert(Array.isArray(children) && Number.isSafeInteger(parent.sub_issues_summary?.total) &&
    children.length === parent.sub_issues_summary.total &&
    new Set(children.map(c => c.id)).size === children.length &&
    children.filter(c => {
      ownIssue(ctx, c);
      return c.id === issue.id && c.number === issue.number;
    }).length === 1,
    'Native parent/sub-issue relationship is incomplete or not reciprocal.');
  return parent;
}

export async function verifyPhasePair(ctx, plan, child) {
  if (!isNewIssue(ctx, plan) && !isNewIssue(ctx, child)) return;
  const [a, b] = await Promise.all([nativeParent(ctx, plan), nativeParent(ctx, child)]);
  assert.equal(a?.id ?? null, b?.id ?? null, 'Plan and implementation must share their organizational parent.');
  const planType = nativeType(plan, isNewIssue(ctx, plan));
  const childType = nativeType(child, isNewIssue(ctx, child));
  if (planType && childType) assert.equal(childType, planType, 'Plan and implementation native types differ.');
}
