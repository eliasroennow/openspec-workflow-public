import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { requireAllowedLabels } from './label-policy.mjs';
import { parseIntakePolicy, isNewIssue, verifyPhaseMetadata, nativeParent, verifyPhasePair, isMaintenanceTask, isOperationalIssue } from './issue-metadata.mjs';

export const branchName = (phase, number) => phase + '/issue-' + number;
export const firstLine = body => (body ?? '').split(/\r?\n/, 1)[0];
export const issuePath = (repo, number) => '/repos/' + repo + '/issues/' + number;
export const completed = issue => issue.state === 'closed' && issue.state_reason === 'completed';
export const sameRepo = (issue, repo) => typeof issue.repository_url === 'string' &&
  new URL(issue.repository_url).pathname.toLowerCase() === '/repos/' + repo.toLowerCase();
export const isPhase = phase => phase === 'plan' || phase === 'implement';

export function phaseOf(branch) {
  const match = /^(plan|implement)\/issue-([1-9][0-9]*)$/.exec(branch);
  if (match) {
    const number = Number(match[2]);
    assert(Number.isSafeInteger(number), 'Invalid issue number.');
    return { phase: match[1], number };
  }
  assert(!/^(plan|implement)\//.test(branch), 'Use plan/issue-N or implement/issue-N.');
  return { phase: 'maintenance' };
}

export function issuePhase(issue) {
  assert(!issue.pull_request && Array.isArray(issue.labels), 'Expected a native issue.');
  const labels = issue.labels.map(label => label.name);
  const phases = labels.filter(label => /^(plan|implement)$/i.test(label));
  assert(phases.length <= 1 && phases.every(isPhase), 'Issue has conflicting or invalid phase labels.');
  return phases[0] ?? null;
}

export async function readIssue(ctx, number, phase) {
  const issue = await ctx.api(issuePath(ctx.repo, number));
  assert(sameRepo(issue, ctx.repo) && issue.number === number &&
    Number.isSafeInteger(issue.id) && issue.id > 0, 'Issue identity or repository could not be verified.');
  const kind = issuePhase(issue);
  // Closed history is never a membership violation, regardless of the cutoff.
  // Phase identity above and delivery evidence below remain enforced.
  assert(['open', 'closed'].includes(issue.state), 'Unknown native issue state.');
  if (issue.state === 'open') {
    requireAllowedLabels(issue);
    assert(!isMaintenanceTask(issue) || kind === null, 'Maintenance task cannot carry a phase label.');
    assert(!isOperationalIssue(issue) || kind === null, 'Managed operational incident cannot carry a phase label.');
  }
  if (phase) assert.equal(kind, phase, 'Issue phase does not match the branch.');
  return issue;
}

// Compare fully paginated results with native totals; a partial/hidden relationship
// is not proof of readiness. Refetch each related issue, using immutable IDs.
export async function relationships(ctx, issue, direction) {
  const key = direction === 'blocked_by' ? 'total_blocked_by' : 'total_blocking';
  const items = await ctx.list(issuePath(ctx.repo, issue.number) + '/dependencies/' + direction);
  const count = issue.issue_dependencies_summary?.[key];
  assert(Number.isSafeInteger(count) && count === items.length, 'Incomplete native dependency list for #' + issue.number);
  assert.equal(new Set(items.map(item => item.id)).size, items.length, 'Duplicate relationship result.');
  const related = [];
  for (const item of items) {
    assert(sameRepo(item, ctx.repo), 'Cross-repository dependency is not verified: ' + item.repository_url + '#' + item.number);
    assert(item.number !== issue.number && item.id !== issue.id, 'Self dependency.');
    const current = await readIssue(ctx, item.number);
    assert.equal(current.id, item.id, 'Dependency identity changed.');
    const reverse = direction === 'blocked_by' ? 'blocking' : 'blocked_by';
    const reverseKey = reverse === 'blocking' ? 'total_blocking' : 'total_blocked_by';
    const reciprocal = await ctx.list(issuePath(ctx.repo, current.number) + '/dependencies/' + reverse);
    assert(Number.isSafeInteger(current.issue_dependencies_summary?.[reverseKey]) &&
      reciprocal.length === current.issue_dependencies_summary[reverseKey] &&
      reciprocal.filter(link => sameRepo(link, ctx.repo) && link.id === issue.id &&
        link.number === issue.number).length === 1, 'Native dependency is not reciprocal.');
    related.push(current);
  }
  // The endpoint may change between pages. Re-read totals and identity afterwards,
  // always from the API (never from a run-local read memo).
  const current = await readIssue(ctx.fresh ?? ctx, issue.number);
  assert.equal(current.id, issue.id, 'Source issue changed.');
  assert.equal(current.issue_dependencies_summary?.[key], count, 'Dependency count changed during verification.');
  return related;
}

export function matchesPhasePR(pr, ctx, phase, number) {
  return pr.head?.repo?.full_name?.toLowerCase() === ctx.repo.toLowerCase() &&
    pr.base?.repo?.full_name?.toLowerCase() === ctx.repo.toLowerCase() &&
    pr.head.ref === branchName(phase, number) && pr.base.ref === ctx.defaultBranch &&
    firstLine(pr.body) === 'Closes #' + number;
}

export async function phasePRs(ctx, phase, number) {
  const params = new URLSearchParams({
    state: 'all', base: ctx.defaultBranch,
    head: ctx.repo.split('/')[0] + ':' + branchName(phase, number),
  });
  const prs = await ctx.list('/repos/' + ctx.repo + '/pulls?' + params);
  const own = prs.filter(pr => pr.head?.repo?.full_name?.toLowerCase() === ctx.repo.toLowerCase() &&
    pr.head.ref === branchName(phase, number) && pr.base?.ref === ctx.defaultBranch);
  const open = own.filter(pr => pr.state === 'open');
  assert(open.length <= 1, 'Multiple open phase PRs.');
  const merged = own.filter(pr => pr.merged_at && matchesPhasePR(pr, ctx, phase, number))
    .sort((a, b) => b.merged_at.localeCompare(a.merged_at) || b.number - a.number);
  assert(!own.some(pr => pr.merged_at && !matchesPhasePR(pr, ctx, phase, number)),
    'A merged phase PR does not link the matching issue.');
  return { open: open[0] ?? null, merged: merged[0] ?? null, closed: own.filter(pr => pr.state === 'closed' && !pr.merged_at) };
}

export async function reopenedAfter(ctx, issue, merged) {
  const events = await ctx.list(issuePath(ctx.repo, issue.number) + '/events');
  return events.some(event => event.event === 'reopened' &&
    (!event.created_at || event.created_at >= merged.merged_at));
}

export async function proveMerged(ctx, issue, phase) {
  const history = await phasePRs(ctx, phase, issue.number);
  assert(history.merged && !history.open, 'No unambiguous merged ' + phase + ' PR for #' + issue.number);
  assert(!await reopenedAfter(ctx, issue, history.merged), 'Issue #' + issue.number + ' was reopened after its last merged PR.');
  assert(issue.closed_at && issue.closed_at >= history.merged.merged_at, 'Issue closure does not follow its merged phase PR.');
  return history.merged;
}

export function sourcePlan(blockers) {
  const plans = blockers.filter(issue => issuePhase(issue) === 'plan');
  assert.equal(plans.length, 1, 'Implementation must have exactly one source planning issue.');
  return plans[0];
}

async function verifyBlocker(ctx, blocker, requireActive = false) {
  assert(completed(blocker), 'Unresolved or canceled dependency #' + blocker.number);
  const phase = issuePhase(blocker);
  if (phase === null) {
    // Removing a phase label must not turn a managed delivery into ordinary work.
    const events = await ctx.list(issuePath(ctx.repo, blocker.number) + '/events');
    assert(!events.some(event => ['labeled', 'unlabeled'].includes(event.event) &&
      /^(plan|implement)$/i.test(event.label?.name ?? '')), 'Managed dependency lost its phase label.');
    return;
  }
  await proveMerged(ctx, blocker, phase);
  let planningNumber = blocker.number;
  if (phase === 'implement') {
    const parents = await relationships(ctx, blocker, 'blocked_by');
    const parent = sourcePlan(parents);
    assert(completed(parent), 'Delivered prerequisite has no completed source plan.');
    await proveMerged(ctx, parent, 'plan');
    planningNumber = parent.number;
  }
  const state = await ctx.artifactState(planningNumber);
  if (phase === 'implement') assert.equal(state, 'archived', 'Prerequisite implementation is not delivered on the default branch.');
  else if (requireActive) assert.equal(state, 'active', 'Approved source plan is not active on the default branch.');
  else assert(['active', 'archived'].includes(state), 'Prerequisite plan artifacts missing on the default branch.');
}

export async function prerequisites(ctx, issue, phase) {
  const blockers = await relationships(ctx, issue, 'blocked_by');
  const parent = phase === 'implement' ? sourcePlan(blockers) : null;
  for (const blocker of blockers) await verifyBlocker(ctx, blocker, blocker.id === parent?.id);
  return parent?.number ?? issue.number;
}

export async function verifyPlanChild(ctx, issue) {
  const children = await relationships(ctx, issue, 'blocking');
  const implementations = children.filter(child => child.state === 'open' && issuePhase(child) === 'implement');
  assert.equal(implementations.length, 1, 'Link exactly one open implementation issue blocked by this plan.');
  const child = implementations[0];
  const blockers = await relationships(ctx, child, 'blocked_by');
  assert.equal(sourcePlan(blockers).id, issue.id, 'Implementation dependency is missing or ambiguous.');
  if (isNewIssue(ctx, child)) await verifyPhaseMetadata(ctx, child);
  await verifyPhasePair(ctx, issue, child);
  return child;
}

// Technical CI and the trusted live gate use the same relationship contract.
export async function verifyClosingReference(ctx, pr, issue, number) {
  // Native linked issues include manual Development-sidebar links. Require
  // exactly the intended closing reference, and forbid closing keywords in
  // other text/commits (GitHub can close issues from commit messages too).
  const linked = await ctx.closingRefs(pr.number);
  assert(linked.length === 1 && linked[0].number === number &&
    linked[0].id === issue.node_id &&
    linked[0].repository.nameWithOwner.toLowerCase() === ctx.repo.toLowerCase(),
    'PR must have exactly the intended native closing issue reference.');
  const closingKeyword = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s*(?:#\d+|[^\s/#]+\/[^\s/#]+#\d+|https:\/\/github\.com\/[^\s]+\/(?:issues|pull)\/\d+)/i;
  assert(!closingKeyword.test((pr.body ?? '').split(/\r?\n/).slice(1).join('\n')) &&
    !closingKeyword.test(pr.title ?? ''), 'Additional closing keyword in PR.');
  const commits = await ctx.list('/repos/' + ctx.repo + '/pulls/' + pr.number + '/commits');
  assert(commits.length > 0 && commits.length < 250 &&
    commits.every(commit => typeof commit.commit?.message === 'string' &&
      !closingKeyword.test(commit.commit.message)), 'PR commits contain closing keywords or cannot be fully verified.');
}

export async function verifyHandoff(ctx, { checkPRLabels = true } = {}) {
  const { phase, number, pr } = ctx;
  // The trusted live gate retains this check. Technical CI instead delegates
  // PR label membership to the dedicated required lightweight check.
  if (checkPRLabels) requireAllowedLabels(pr);
  assert(matchesPhasePR(pr, ctx, phase, number), 'PR must be same-repo, on the default branch, and start with Closes #' + number);
  const issue = await readIssue(ctx, number, phase);
  assert.equal(issue.state, 'open', 'Phase issue must be open.');
  if (isNewIssue(ctx, issue)) {
    await verifyPhaseMetadata(ctx, issue);
    await nativeParent(ctx, issue);
  }
  await verifyClosingReference(ctx, pr, issue, number);
  const planningNumber = await prerequisites(ctx, issue, phase);
  if (phase === 'plan') await verifyPlanChild(ctx, issue);
  else if (isNewIssue(ctx, issue)) {
    const plan = sourcePlan(await relationships(ctx, issue, 'blocked_by'));
    await verifyPhasePair(ctx, plan, issue);
  }
  return planningNumber;
}

// Git data API access by an immutable default-branch SHA, without running any
// code from an agent branch. Non-recursive tree reads avoid directory pagination.
export async function createGitHubContext({ repo, defaultBranch, api, list, closingRefs, graphql, baseSha, allowMissingIntakePolicy = false, localObjects = null }) {
  const prefix = '/repos/' + repo;
  if (!baseSha) baseSha = (await api(prefix + '/git/ref/heads/' + defaultBranch)).object.sha;
  assert(/^[a-f0-9]{40}$/.test(baseSha), 'Cannot resolve default branch SHA.');
  // Content-addressed objects are byte-identical locally; anything missing
  // from the trusted checkout (for example after main moved) comes from the API.
  const object = async (kind, sha) => (localObjects ? await localObjects(kind, sha) : null) ??
    api(prefix + '/git/' + kind + 's/' + sha);
  const cache = new Map();
  async function tree(sha) {
    if (!cache.has(sha)) {
      const result = await object('tree', sha);
      assert(result.truncated === false && Array.isArray(result.tree), 'Incomplete git tree.');
      cache.set(sha, result.tree);
    }
    return cache.get(sha);
  }
  async function dir(sha, name) {
    if (!sha) return null;
    const entries = (await tree(sha)).filter(item => item.path === name);
    if (!entries.length) return null;
    assert(entries.length === 1 && entries[0].type === 'tree' && entries[0].mode === '040000', 'Invalid artifact directory: ' + name);
    return entries[0].sha;
  }
  const root = (await object('commit', baseSha)).tree.sha;
  const github = await dir(root, '.github');
  const policies = github ? (await tree(github)).filter(file => file.path === 'issue-intake.json') : [];
  assert(policies.length <= 1, 'Ambiguous issue intake policy.');
  let intakePolicy = null;
  if (policies.length) {
    const file = policies[0];
    assert(file.type === 'blob' && file.mode === '100644', 'Intake policy must be a regular JSON file.');
    const blob = await object('blob', file.sha);
    assert(blob.encoding === 'base64' && typeof blob.content === 'string', 'Cannot read reviewed intake policy.');
    intakePolicy = parseIntakePolicy(JSON.parse(Buffer.from(blob.content, 'base64').toString('utf8')), repo);
  } else assert(allowMissingIntakePolicy, 'Reviewed .github/issue-intake.json is required on the default branch.');
  const changes = await dir(await dir(root, 'openspec'), 'changes');
  assert(changes, 'OpenSpec changes directory missing on default branch.');
  async function requiredFiles(sha) {
    const files = await tree(sha);
    for (const path of ['.openspec.yaml', 'proposal.md', 'design.md', 'tasks.md']) {
      assert(files.some(file => file.path === path && file.type === 'blob' &&
        ['100644', '100755'].includes(file.mode)), 'Missing regular native artifact: ' + path);
    }
  }
  const artifactState = async number => {
    const id = 'issue-' + number;
    const active = await dir(changes, id);
    const archive = await dir(changes, 'archive');
    const matches = archive ? (await tree(archive)).filter(item =>
      new RegExp('^\\d{4}-\\d{2}-\\d{2}-' + id + '$').test(item.path)) : [];
    assert(matches.length <= 1 && !(active && matches.length), 'Ambiguous active/archive state for ' + id);
    if (active) { await requiredFiles(active); return 'active'; }
    if (matches.length) {
      assert(matches[0].type === 'tree' && matches[0].mode === '040000', 'Invalid archive directory.');
      await requiredFiles(matches[0].sha); return 'archived';
    }
    return 'missing';
  };
  // A reserved ref alone is not a persisted plan. Verify the actual remote
  // commit/tree and require this change's artifacts to differ from the base.
  // Native OpenSpec and plan-only CI remain the content validators.
  const planCheckpoint = async number => {
    assert(Number.isSafeInteger(number) && number > 0, 'Invalid planning checkpoint number.');
    const ref = 'refs/heads/' + branchName('plan', number);
    const path = prefix + '/git/ref/heads/' + branchName('plan', number);
    async function readHead() {
      let result;
      try { result = await api(path); }
      catch (error) {
        if (error.status === 404) throw Error('Missing pushed planning checkpoint: ' + ref + '. Validate, commit and push the claimed plan first.');
        throw error;
      }
      assert(result.ref === ref && /^[a-f0-9]{40}$/.test(result.object?.sha ?? ''),
        'Invalid remote planning checkpoint ref.');
      return result.object.sha;
    }
    const head = await readHead();
    assert(head !== baseSha && await artifactState(number) !== 'archived',
      'Planning checkpoint is only a reservation or the change is already archived.');
    const commit = await object('commit', head);
    assert.equal(commit.sha, head, 'Remote planning checkpoint commit identity mismatch.');
    const remoteChanges = await dir(await dir(commit.tree?.sha, 'openspec'), 'changes');
    const remotePlan = await dir(remoteChanges, 'issue-' + number);
    const basePlan = await dir(changes, 'issue-' + number);
    assert(remotePlan && remotePlan !== basePlan,
      'Planning checkpoint has no committed change artifacts differing from the base.');
    await requiredFiles(remotePlan);
    assert.equal(await readHead(), head, 'Remote planning checkpoint changed during verification; inspect and retry.');
    return head;
  };
  return { repo, defaultBranch, api, list, closingRefs, graphql, baseSha, artifactState, intakePolicy, planCheckpoint };
}

// Serve commit, tree and blob reads by SHA from a local Git checkout in the
// GitHub API's JSON shape, or null when the object is not present locally.
export function gitObjects(cwd = process.cwd()) {
  const git = (args, encoding = 'utf8') => execFileSync('git', args,
    { cwd, encoding, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  return (kind, sha) => {
    if (!/^[a-f0-9]{40}$/.test(sha) || !['commit', 'tree', 'blob'].includes(kind)) return null;
    try { if (git(['cat-file', '-t', sha]).trim() !== kind) return null; }
    catch { return null; }
    if (kind === 'commit') return { sha, tree: { sha: git(['rev-parse', sha + '^{tree}']).trim() } };
    if (kind === 'blob') return { sha, encoding: 'base64', content: git(['cat-file', 'blob', sha], 'buffer').toString('base64') };
    const tree = git(['ls-tree', '-z', sha]).split('\0').filter(Boolean).map(line => {
      const tab = line.indexOf('\t');
      const [mode, type, id] = line.slice(0, tab).split(' ');
      return { path: line.slice(tab + 1), mode, type, sha: id };
    });
    return { sha, truncated: false, tree };
  };
}

// A GitHub rate limit is not a permission failure: callers end neutral and retry.
export class RateLimitError extends Error {
  constructor(message, { kind, resetAt, status = null }) {
    super(message);
    this.name = 'RateLimitError';
    Object.assign(this, { kind, resetAt, status });
  }
}

const rateHeaders = ['limit', 'used', 'remaining', 'reset', 'resource'];
export function rateOf(headers) {
  const get = name => headers?.get?.('x-ratelimit-' + name) ?? null;
  return Object.fromEntries(rateHeaders.map(name => [name, get(name)]));
}
const describeRate = rate => rateHeaders.filter(name => rate[name] !== null)
  .map(name => name + '=' + rate[name]).join(' ') || 'no rate headers';

// Classify one failed response (design D5). Primary: 403/429 with remaining 0.
// Secondary: 403/429 with retry-after or GitHub's secondary-limit message.
export function classifyFailure({ status, headers, message = '', method, path, now = Date.now() }) {
  const rate = rateOf(headers);
  const where = method + ' ' + path + ' failed: ' + status + ' (' + describeRate(rate) + ')';
  if (status === 403 || status === 429) {
    if (rate.remaining === '0') {
      const reset = Number(rate.reset);
      return new RateLimitError('GitHub primary rate limit: ' + where, { kind: 'primary', status,
        resetAt: Number.isFinite(reset) && reset > 0 ? reset * 1000 : now + 3600_000 });
    }
    const retryAfter = headers?.get?.('retry-after') ?? null;
    if (retryAfter !== null || /secondary rate limit/i.test(message)) {
      const seconds = Number(retryAfter);
      const wait = retryAfter !== null && Number.isFinite(seconds) ? Math.max(seconds, 60) : 60;
      return new RateLimitError('GitHub secondary rate limit: ' + where, { kind: 'secondary', status, resetAt: now + wait * 1000 });
    }
  }
  return Object.assign(Error('GitHub API ' + where + (message ? ': ' + message.slice(0, 200) : '')), { status, rate });
}

// Reads (GET and GraphQL) use the optional read-only token; every write and the
// Actions run reads use the workflow token, so the gate identity is unchanged.
export function githubClient({ url = process.env.GITHUB_API_URL || 'https://api.github.com',
  token = process.env.GH_TOKEN, readToken = null,
  graphqlUrl = process.env.GITHUB_GRAPHQL_URL || 'https://api.github.com/graphql',
  repo = process.env.GITHUB_REPOSITORY, apiVersion, fetch: request = globalThis.fetch } = {}) {
  assert(token, 'GH_TOKEN is required. Run through the repository-scoped credential provider; do not substitute a personal GitHub login.');
  const identities = { 'github-token': token, ...(readToken ? { app: readToken } : {}) };
  const readIdentity = readToken ? 'app' : 'github-token';
  const stats = Object.fromEntries(Object.keys(identities).map(name =>
    [name, { requests: { read: 0, write: 0, graphql: 0 }, rate: {} }]));
  function record(identity, kind, headers) {
    stats[identity].requests[kind]++;
    const rate = rateOf(headers);
    if (rate.limit !== null && rate.remaining !== null) stats[identity].rate[rate.resource ?? 'core'] = rate;
  }
  async function send(identity, kind, target, { method, body, headers = {} }) {
    const response = await request(target, { method, body,
      headers: { Authorization: 'Bearer ' + identities[identity], 'Content-Type': 'application/json', ...headers } });
    record(identity, kind, response.headers);
    return response;
  }
  async function failure(response, method, path) {
    let message = '';
    if ([403, 429].includes(response.status)) {
      try { message = (await response.json())?.message ?? ''; } catch { /* body is optional */ }
    }
    return classifyFailure({ status: response.status, headers: response.headers, message, method, path });
  }
  async function api(path, { method = 'GET', body, workflowToken = false } = {}) {
    assert(path.startsWith('/repos/'), 'Unexpected GitHub endpoint.');
    const read = method === 'GET';
    const identity = read && !workflowToken ? readIdentity : 'github-token';
    const response = await send(identity, read ? 'read' : 'write', url + path, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { Accept: 'application/vnd.github+json', ...(apiVersion ? { 'X-GitHub-Api-Version': apiVersion } : {}) } });
    if (!response.ok) throw await failure(response, method, path);
    return response.json();
  }
  async function list(path) {
    const items = [];
    for (let page = 1; ; page++) {
      const batch = await api(path + (path.includes('?') ? '&' : '?') + 'per_page=100&page=' + page);
      assert(Array.isArray(batch), 'Unexpected GitHub list response.');
      items.push(...batch);
      if (batch.length < 100) return items;
    }
  }
  async function query(text, variables, label) {
    const response = await send(readIdentity, 'graphql', graphqlUrl, { method: 'POST', body: JSON.stringify({ query: text, variables }) });
    if (!response.ok) throw await failure(response, 'POST', 'graphql');
    const result = await response.json();
    if (result.errors?.some(error => error?.type === 'RATE_LIMITED')) {
      const reset = Number(rateOf(response.headers).reset);
      throw new RateLimitError('GitHub GraphQL rate limit: ' + describeRate(rateOf(response.headers)), { kind: 'graphql',
        resetAt: Number.isFinite(reset) && reset > 0 ? reset * 1000 : Date.now() + 3600_000 });
    }
    assert(!result.errors?.length, label + ' returned errors.');
    return result.data;
  }
  async function graphql(text, variables) {
    const data = await query(text, variables, 'GitHub GraphQL read');
    assert(data, 'GitHub GraphQL read returned errors or incomplete data.');
    return data;
  }
  async function closingRefs(number) {
    assert(repo && Number.isSafeInteger(number), 'Missing closing reference query inputs.');
    const [owner, name] = repo.split('/');
    const text = 'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){closingIssuesReferences(first:100){nodes{id number repository{nameWithOwner}} pageInfo{hasNextPage}}}}}';
    const data = await query(text, { owner, name, number }, 'Native closing reference query');
    const connection = data?.repository?.pullRequest?.closingIssuesReferences;
    assert(connection && Array.isArray(connection.nodes) && !connection.pageInfo.hasNextPage,
      'Incomplete native closing references.');
    return connection.nodes;
  }
  // Reserve guard (D5): the first token/resource whose last seen remaining is
  // below max(50, 5% of its limit), or null.
  function reserve() {
    for (const [identity, { rate }] of Object.entries(stats)) {
      for (const [resource, value] of Object.entries(rate)) {
        const limit = Number(value.limit), remaining = Number(value.remaining);
        if (Number(value.reset) * 1000 <= Date.now()) continue; // that window has reset
        if (remaining < Math.max(50, Math.ceil(limit * 0.05))) {
          return { identity, resource, limit, remaining, resetAt: Number(value.reset) * 1000 };
        }
      }
    }
    return null;
  }
  // GET /rate_limit is free; it is logged at the start and end of a run.
  async function rateLimits() {
    const result = {};
    for (const identity of Object.keys(identities)) {
      try {
        const response = await request(url + '/rate_limit', { headers: { Accept: 'application/vnd.github+json',
          Authorization: 'Bearer ' + identities[identity] } });
        result[identity] = response.ok ? (await response.json()).resources : { error: 'status ' + response.status };
      } catch (error) { result[identity] = { error: error.message }; }
    }
    return result;
  }
  return { api, list, closingRefs, graphql, reserve, rateLimits, stats, readIdentity };
}
