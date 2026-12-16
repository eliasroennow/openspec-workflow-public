import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { requireAllowedLabels } from './label-policy.mjs';
import { isRiskLabel, issueRisk, requireRiskRecord, riskLevels } from './risk-labels.mjs';
import { evaluateMergeGate, mergeGateConclusion, mergeGateContext, mergeGateOutput } from './merge-gate.mjs';
import { remoteSnapshots } from './git-snapshot.mjs';
import { canonicalBranch, upstreamRepository } from './standard-vocabulary.mjs';

const issueBranch = /^(?:plan|implement)\/issue-([1-9][0-9]*)$/;
const checks = ['verified-issue-risk-low', 'verified-issue-risk-normal'];

// Risk is delegated classification, not a human signature. Native label
// history protects against quietly lowering a previously recorded risk.
export function verifiedRiskFloor(issue, events) {
  if (issue.state !== 'open' || issue.pull_request || !Array.isArray(events)) return null;
  const risk = issueRisk(issue);
  if (risk === null) return null;
  const changes = events.filter(event =>
    (event.event === 'labeled' || event.event === 'unlabeled') &&
    typeof event.label?.name === 'string' && isRiskLabel(event.label.name));
  if (changes.some(event => !Number.isSafeInteger(event.id) ||
      !Number.isFinite(Date.parse(event.created_at)))) return null;
  changes.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id);
  const active = new Set();
  let highest = -1;
  for (const event of changes) {
    const name = event.label.name;
    if (event.event === 'labeled') {
      active.add(name);
      highest = Math.max(highest, riskLevels.indexOf(name));
    } else {
      active.delete(name);
    }
  }
  if (active.size !== 1 || !active.has(risk) || highest !== riskLevels.indexOf(risk)) return null;
  return risk;
}

export function refreshTarget(event, ref) {
  const phase = event.inputs?.phase;
  const raw = String(event.inputs?.issue_number ?? '');
  if (ref !== 'refs/heads/' + event.repository.default_branch ||
      !['plan', 'implement'].includes(phase) || !/^[1-9][0-9]*$/.test(raw) ||
      !Number.isSafeInteger(Number(raw))) {
    throw new Error('Refresh requires the default branch and a valid phase/issue number.');
  }
  return { phase, number: Number(raw) };
}

function isClaimedPR(pr, repository, defaultBranch) {
  return pr.state === 'open' && pr.head.repo?.full_name === repository &&
    pr.base.ref === defaultBranch && issueBranch.test(pr.head.ref);
}

function isCanonicalPR(pr, repository, defaultBranch) {
  return pr.state === 'open' && pr.head.repo?.full_name === repository &&
    pr.base.ref === defaultBranch && canonicalBranch.test(pr.head.ref);
}

// Publish the content-only `verified-merge-gate` context for any canonical PR
// (plan, implement or task). The check is created before any content read and
// is keyed to the head SHA, so a stale result never covers a new head.
export async function publishMergeGate({ api, pr, prefix, repo, upstream = null }) {
  const run = await api(`${prefix}/check-runs`, {
    method: 'POST',
    body: { name: mergeGateContext, head_sha: pr.head.sha, external_id: `pr:${pr.number}`, status: 'in_progress' },
  });
  let result;
  try {
    result = await evaluateMergeGate({ api, repo, pr, upstream });
  } catch (error) {
    result = { changed: null, exempt: false, error: error?.message ?? String(error) };
  }
  const labels = (pr.labels ?? []).map(label => label?.name);
  const conclusion = mergeGateConclusion(result, labels);
  await api(`${prefix}/check-runs/${run.id}`, {
    method: 'PATCH',
    body: { status: 'completed', conclusion, output: mergeGateOutput(result, conclusion) },
  });
  return conclusion;
}

// One pull_request_target event: the content gate for every canonical PR, and
// the recorded issue-risk floor for phase PRs only.
export async function evaluatePullRequest({ api, pr, prefix, repository, defaultBranch, upstream = null }) {
  if (isCanonicalPR(pr, repository, defaultBranch)) {
    await publishMergeGate({ api, pr, prefix, repo: repository, upstream });
  }
  if (isClaimedPR(pr, repository, defaultBranch)) {
    await evaluatePR({ api, pr, prefix });
  }
}

function hasIssueReference(pr, issueNumber) {
  const firstLine = (pr.body ?? '').split(/\r?\n/, 1)[0];
  return firstLine === `Closes #${issueNumber}` || firstLine === `Refs #${issueNumber}`;
}

export async function evaluatePR({ api, pr, prefix }) {
  const [, issueNumber] = issueBranch.exec(pr.head.ref);
  const externalId = `issue:${issueNumber};pr:${pr.number}`;
  const runs = await Promise.all(checks.map(name => api(`${prefix}/check-runs`, {
    method: 'POST',
    body: { name, head_sha: pr.head.sha, external_id: externalId, status: 'in_progress' },
  })));

  let floor = null;
  let reason;
  try {
    requireAllowedLabels(pr);
    if (!hasIssueReference(pr, issueNumber)) {
      throw new Error(`The first line must link issue #${issueNumber}.`);
    }

    const associated = await api(`${prefix}/commits/${pr.head.sha}/pulls?per_page=100`);
    const open = associated.filter(candidate => candidate.state === 'open' &&
      candidate.head.sha === pr.head.sha);
    if (associated.length === 100 || open.length !== 1 || open[0].number !== pr.number) {
      throw new Error('The commit could not be tied to exactly one open pull request.');
    }

    const endpoint = `${prefix}/issues/${issueNumber}`;
    const issue = await api(endpoint);
    if (String(issue.number) !== issueNumber || issue.state !== 'open' || issue.pull_request) {
      throw new Error('The reference must identify an open issue.');
    }
    requireRiskRecord(issue);
    const kind = pr.head.ref.startsWith('plan/') ? 'plan' : 'implement';
    const labels = issue.labels.map(label => label.name);
    if (!labels.includes(kind) || labels.includes(kind === 'plan' ? 'implement' : 'plan')) {
      throw new Error('Issue phase label does not match the reserved branch.');
    }

    const events = await listAll(api, `${endpoint}/events`);
    floor = verifiedRiskFloor(issue, events);
    if (!floor) throw new Error('Risk history is missing, inconsistent, or downgraded. Restore the recorded risk floor or obtain independent PR review.');
    reason = `Issue #${issueNumber} has a verified ${floor} classification (actor-independent).`;
  } catch (error) {
    reason = `Could not verify issue #${issueNumber}. ${error.message}`;
  }

  // A context fails only when it applies: the issue risk is unverifiable or the
  // PR carries this context's risk label. Otherwise an unmet context is neutral,
  // which Mergify's check-success never accepts, so a healthy PR shows no red (#78).
  const prRisk = (pr.labels ?? []).map(label => label?.name);
  await Promise.all(runs.map((run, level) => {
    const passes = floor !== null && riskLevels.indexOf(floor) <= level;
    const applies = floor === null || prRisk.includes(riskLevels[level]);
    const conclusion = passes ? 'success' : applies ? 'failure' : 'neutral';
    return api(`${prefix}/check-runs/${run.id}`, {
      method: 'PATCH',
      body: {
        status: 'completed',
        conclusion,
        output: {
          title: passes ? 'Recorded issue risk is satisfied'
            : applies ? 'Higher PR risk required'
              : `Not applicable to this PR's risk label`,
          summary: passes || !applies ? reason : `${reason} Raise the PR risk to at least the recorded issue risk; only risk:high asks for Elias's approval.`,
        },
      },
    });
  }));
}

async function listAll(api, path) {
  const items = [];
  for (let page = 1; ; page++) {
    const batch = await api(`${path}?per_page=100&page=${page}`);
    if (!Array.isArray(batch)) throw new Error('Unexpected paginated GitHub API response.');
    items.push(...batch);
    if (batch.length < 100) return items;
  }
}

// The private upstream release is read only with the optional repository App
// token minted in the trusted job (Contents: read on openspec-workflow). Without
// it no upgrade is exempt, which fails closed to risk:high.
export function upstreamReader(env) {
  const token = env.GH_UPSTREAM_TOKEN;
  if (!token) return null;
  async function api(path) {
    const response = await fetch(`${env.GITHUB_API_URL}${path}`, {
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error(`Upstream GitHub API GET failed (HTTP ${response.status}).`);
    return response.json();
  }
  return { api, snapshots: remoteSnapshots({ api, repo: upstreamRepository }) };
}

async function main() {
  const env = process.env;
  const event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8'));
  const repository = env.GITHUB_REPOSITORY;
  const defaultBranch = event.repository.default_branch;
  const prefix = `/repos/${repository}`;

  async function api(path, { method = 'GET', body } = {}) {
    const response = await fetch(`${env.GITHUB_API_URL}${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${env.GH_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`GitHub API ${method} failed (HTTP ${response.status}).`);
    return response.json();
  }

  if (event.pull_request) {
    const pr = await api(`${prefix}/pulls/${event.pull_request.number}`);
    await evaluatePullRequest({ api, pr, prefix, repository, defaultBranch, upstream: upstreamReader(env) });
    return;
  }
  // Issue events and manual refreshes change only the recorded issue risk.
  const prs = [];
  const target = env.GITHUB_EVENT_NAME === 'workflow_dispatch' ? refreshTarget(event, env.GITHUB_REF) : null;
  for (const phase of target ? [target.phase] : ['plan', 'implement']) {
    const params = new URLSearchParams({
      state: 'open', base: defaultBranch,
      head: `${event.repository.owner.login}:${phase}/issue-${target?.number ?? event.issue.number}`,
    });
    prs.push(...await api(`${prefix}/pulls?${params}`));
  }

  for (const pr of prs) {
    if (isClaimedPR(pr, repository, defaultBranch)) {
      await evaluatePR({ api, pr, prefix });
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
