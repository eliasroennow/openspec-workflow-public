import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fixedGatePaths, mergifyPaths } from './merge-gate.mjs';

const load = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const ruleset = JSON.parse(load('../.github/rulesets/main-protection.json'));
const rules = Object.fromEntries(ruleset.rules.map(rule => [rule.type, rule]));
const mergify = load('../.mergify.yml');

test('native import baseline is disabled and targets only the default branch', () => {
  assert.equal(ruleset.enforcement, 'disabled');
  assert.equal(ruleset.target, 'branch');
  assert.deepEqual(ruleset.conditions.ref_name, { include: ['~DEFAULT_BRANCH'], exclude: [] });
});

test('only the Mergify integration is exempt; no owner or worker bypass', () => {
  assert.deepEqual(ruleset.bypass_actors, [
    { actor_id: 10562, actor_type: 'Integration', bypass_mode: 'exempt' },
  ]);
});

test('default-branch protections preserve the conditional review and merge policy', () => {
  assert.deepEqual(Object.keys(rules).sort(),
    ['deletion', 'non_fast_forward', 'pull_request', 'required_status_checks']);
  assert.equal(ruleset.rules.length, Object.keys(rules).length);
  const review = rules.pull_request.parameters;
  assert.equal(review.required_approving_review_count, 0);
  assert.equal(review.dismiss_stale_reviews_on_push, true);
  assert.equal(review.require_last_push_approval, false);
  assert.equal(review.require_code_owner_review, false);
  assert.ok(review.allowed_merge_methods.includes('merge'));
  assert.match(mergify, /merge_method: merge/);
});

test('required status checks use the observed GitHub Actions and Mergify app sources', () => {
  const params = rules.required_status_checks.parameters;
  assert.equal(params.strict_required_status_checks_policy, true);
  assert.equal(params.do_not_enforce_on_create, false);
  assert.deepEqual(params.required_status_checks, [
    { context: 'check', integration_id: 15368 },
    { context: 'pr-labels', integration_id: 15368 },
    { context: 'Mergify Merge Protections', integration_id: 10562 },
  ]);
  assert.match(mergify, /check-success = @github-actions\/check/);
  assert.match(mergify, /check-success = @github-actions\/pr-labels/);
});

test('optional owner-controlled import adds only administrator PR-only bypass', () => {
  const owner = JSON.parse(load('../.github/rulesets/main-protection-owner.json'));
  assert.deepEqual(owner, {
    ...ruleset,
    bypass_actors: [
      { actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'pull_request' },
      ...ruleset.bypass_actors,
    ],
  });
});


test('native auto-queue includes every canonical branch without removing existing safety gates', () => {
  // Check the shared configuration contract. Mergify itself validates/evaluates
  // the YAML; do not create a second merge-policy engine in tests.
  assert.deepEqual(parseMergify(mergify).merge_protections_settings.auto_merge_conditions,
    ['head ~= ^(plan|implement|task)/issue-[1-9][0-9]*$']);
  assert.match(mergify, /auto_merge_conditions:\n    - head ~= \^\(plan\|implement\|task\)\/issue-\[1-9\]\[0-9\]\*\$\n\n/);
  assert.match(mergify, /name: Meet the recorded issue risk or get Elias's review[\s\S]*?success_conditions:\n      - or:\n          - approved-reviews-by = eliasroennow\n          - and:\n              - -from-fork\n              - head ~= \^\(plan\|implement\)\/issue-/);
  assert.match(mergify, /- -label = do-not-merge/);
  assert.match(mergify, /check-success = @github-actions\/verified-phase-handoff/);
  assert.match(mergify, /check-success = @github-actions\/check/);
  assert.match(mergify, /check-success = @github-actions\/pr-labels/);
});


// The common policy uses a single, canonical block-style YAML merge_queue map.
// Test explicit unquoted nulls there; Mergify validates the complete YAML schema.
function assertQueueLabelsDisabled(config) {
  const starts = [...config.matchAll(/^merge_queue:[ \t]*$/gm)];
  assert.equal(starts.length, 1, 'Expected one block-style merge_queue section.');
  const block = config.slice(starts[0].index + starts[0][0].length).split(/\r?\n/);
  const end = block.findIndex(line => /^[^\s#]/.test(line));
  const options = (end < 0 ? block : block.slice(0, end)).join('\n');
  for (const key of ['queued_label', 'dequeued_label', 'checking_label']) {
    const matches = [...options.matchAll(new RegExp('^  ' + key + ':[ \\t]*(.*)$', 'gm'))];
    assert.equal(matches.length, 1, 'Require exactly one explicit merge_queue.' + key);
    assert.match(matches[0][1].trim(), /^null(?:[ \t]+#.*)?$/,
      'merge_queue.' + key + ' must be YAML null, not an enabled label or a quoted string.');
  }
}

test('common Mergify policy disables all queue-state labels without changing the queue', () => {
  assertQueueLabelsDisabled(mergify);
  assert.match(mergify, /^  mode: serial$/m);
  assert.match(mergify, /^  max_parallel_checks: 1$/m);
  assert.match(mergify, /^  reset_on_external_merge: always$/m);
});

test('queue label defaults, quoted nulls, enabled labels and duplicate options fail verification', () => {
  for (const key of ['queued_label', 'dequeued_label', 'checking_label']) {
    const line = '  ' + key + ': null';
    assert(mergify.includes(line), 'Missing fixture option: ' + key);
    for (const bad of ['', '  ' + key + ': "null"', '  ' + key + ': ' + key.replace('_label', ''),
      line + '\n  ' + key + ': queued']) {
      assert.throws(() => assertQueueLabelsDisabled(mergify.replace(line, bad)), /merge_queue\./);
    }
    const misplaced = mergify.replace(line, '') + '\n' + line + '\n';
    assert.throws(() => assertQueueLabelsDisabled(misplaced), /merge_queue\./);
  }
});


test('live Mergify branch allowlist is separate from review authorization and exceptions are protected',()=>{
  assert.match(mergify, /success_conditions:\n      - -draft\n      - head ~= \^\(plan\|implement\|task\)\/issue-\[1-9\]\[0-9\]\*\$\n      - -label = do-not-merge/);
  // Protected through the content-based verified-merge-gate, not a folder rule.
  for (const path of ['standard-exceptions.json', 'fleet-enrollment.json', '.mergify.yml', 'workflow-ownership.json'])
    assert(fixedGatePaths.includes(path), path);
});

// A deliberately small parser for the block-style YAML subset that the shared
// .mergify.yml uses (maps, lists, quoted scalars, full-line comments). It only
// reads the structure for the tests below; Mergify validates the real schema.
function parseMergify(text) {
  const lines = text.split(/\r?\n/).map(raw => ({ raw, indent: raw.match(/^ */)[0].length, body: raw.trim() }))
    .filter(line => line.body && !line.body.startsWith('#'));
  const key = /^([A-Za-z_][A-Za-z0-9_-]*):(?:[ \t]+(.*))?$/;
  const scalar = value => value.startsWith("'") ? value.slice(1, -1).replace(/''/g, "'") : value;
  let i = 0;
  const block = indent => lines[i].body.startsWith('- ') ? list(indent) : map(indent);
  function list(indent) {
    const out = [];
    while (i < lines.length && lines[i].indent === indent && lines[i].body.startsWith('- ')) {
      const rest = lines[i].body.slice(2);
      if (key.test(rest)) {
        lines[i] = { ...lines[i], indent: indent + 2, body: rest };
        out.push(map(indent + 2));
      } else { out.push(scalar(rest)); i++; }
    }
    return out;
  }
  function map(indent) {
    const out = {};
    while (i < lines.length && lines[i].indent === indent && !lines[i].body.startsWith('- ')) {
      const match = key.exec(lines[i].body);
      assert(match, 'Unsupported Mergify YAML: ' + lines[i].raw);
      assert(!Object.hasOwn(out, match[1]), 'Duplicate Mergify YAML key: ' + match[1]);
      i++;
      out[match[1]] = match[2] !== undefined ? scalar(match[2])
        : i < lines.length && lines[i].indent > indent ? block(lines[i].indent) : null;
    }
    return out;
  }
  const config = map(0);
  assert.equal(i, lines.length, 'Unparsed Mergify YAML: ' + lines[i]?.raw);
  return config;
}

const approval = 'approved-reviews-by = eliasroennow';
const flatten = conditions => conditions.flatMap(c => typeof c === 'string' ? [c] : flatten(Object.values(c)[0]));
const byIf = (config, condition) => config.merge_protections.filter(p => flatten(p.if ?? []).some(condition));

// Elias's approval is required only through risk:high: every approval condition
// is either one alternative of an `or`, or sits next to `label = risk:high`.
function assertOwnerOnlyForHigh(text) {
  const config = parseMergify(text);
  assert.deepEqual(config.merge_protections_settings.auto_merge_conditions,
    ['head ~= ^(plan|implement|task)/issue-[1-9][0-9]*$'], 'Queue every canonical branch without approval.');
  let seen = 0;
  function walk(conditions, kind) {
    for (const c of conditions) {
      if (typeof c === 'string') {
        if (!/^approved-reviews-by\b/.test(c)) continue;
        seen++;
        assert(kind === 'or' || conditions.includes('label = risk:high'),
          'Approval outside risk:high: ' + JSON.stringify(conditions));
      } else {
        const [name, ...extra] = Object.keys(c);
        assert(['or', 'and'].includes(name) && !extra.length, 'Unexpected condition: ' + JSON.stringify(c));
        walk(c[name], name);
      }
    }
  }
  for (const protection of config.merge_protections) {
    assert(!flatten(protection.if ?? []).some(c => /approved-reviews-by/.test(c)), 'Approval in an if: condition.');
    walk(protection.success_conditions, 'and');
  }
  assert.equal(seen, (text.match(/approved-reviews-by/g) ?? []).length, 'Every approval is in a checked protection.');

  const gate = config.merge_protections.filter(p => JSON.stringify(p.if) === '["base = main"]' &&
    p.success_conditions.length === 1 && p.success_conditions[0].or?.includes('check-success = @github-actions/verified-merge-gate'));
  assert.equal(gate.length, 1, 'verified-merge-gate must be required for every PR.');
  assert.deepEqual(gate[0].success_conditions[0].or.filter(c => typeof c !== 'string'),
    [{ and: ['label = risk:high', approval] }], 'The only alternative to verified-merge-gate is risk:high with approval.');

  const workflows = byIf(config, c => c === "files ~= ^\\.github/workflows/");
  assert.equal(workflows.length, 1, 'Require the workflow change rule.');
  assert.deepEqual(flatten(workflows[0].success_conditions).sort(), ['label = risk:high', approval].sort());
  assert(!flatten(workflows[0].success_conditions).some(c => /^check-/.test(c)), 'No check may satisfy the workflow rule.');
  assert(flatten(workflows[0].if).includes('files ~= ^(\\.mergify(\\.ya?ml)?$|\\.mergify/|\\.github/mergify\\.ya?ml$)'));

  const upgrades = byIf(config, c => c === 'files ~= ^\\.openspec-workflow-(version|lock\\.json)$');
  assert.equal(upgrades.length, 1, 'Require the release upgrade rule.');
  assert.deepEqual(upgrades[0].success_conditions, ['-label = risk:low'], 'A release upgrade is at least risk:normal.');

  for (const c of flatten(config.merge_protections.flatMap(p => [...(p.if ?? []), ...p.success_conditions]))) {
    if (!/^files ~=/.test(c)) continue;
    assert.doesNotMatch(c, /(?:^|[\^(|])(?:ci|ops|contracts|scripts|\\\.agents|\\\.claude)\//, 'Folder-wide gate regex: ' + c);
  }
}

test('only risk:high asks for Elias; content and workflow rules cannot be satisfied by a lower label', () => {
  assert.doesNotThrow(() => assertOwnerOnlyForHigh(mergify));
  const oldAuto = mergify.replace("    - head ~= ^(plan|implement|task)/issue-[1-9][0-9]*$\n",
    "    - or:\n        - head ~= ^(plan|implement)/issue-[1-9][0-9]*$\n        - approved-reviews-by = eliasroennow\n");
  const oldGate = mergify + [
    '', '  - name: Changes to the merge gate need Elias', '    if:', '      - base = main', '      - or:',
    '          - mergify-configuration-changed',
    "          - 'files ~= ^(\\.github/|ci/|scripts/ci/|ops/|contracts/|\\.agents/|\\.claude/)'",
    '    success_conditions:', '      - approved-reviews-by = eliasroennow', ''].join('\n');
  const checkArm = mergify.replace("    success_conditions:\n      - label = risk:high\n      - approved-reviews-by = eliasroennow\n\n  - name: Release",
    "    success_conditions:\n      - or:\n          - check-success = @github-actions/pr-labels\n          - and:\n              - label = risk:high\n              - approved-reviews-by = eliasroennow\n\n  - name: Release");
  const lowUpgrade = mergify.replace(/\n    success_conditions:\n      - -label = risk:low\n$/, '\n    success_conditions:\n      - -label = do-not-merge\n');
  const noGate = mergify.replace('          - check-success = @github-actions/verified-merge-gate\n', '          - check-success = @github-actions/pr-labels\n');
  const looseApproval = mergify.replace("          - and:\n              - label = risk:high\n              - approved-reviews-by = eliasroennow\n\n  # A changed",
    "          - approved-reviews-by = eliasroennow\n\n  # A changed");
  for (const [name, text] of Object.entries({ oldAuto, oldGate, checkArm, lowUpgrade, noGate, looseApproval })) {
    assert.notEqual(text, mergify, name);
    assert.throws(() => assertOwnerOnlyForHigh(text), assert.AssertionError, name);
  }
});

// Gate code: every repository module the trusted verifiers that publish merge
// contexts load, through relative static imports, `export ... from` or literal
// dynamic imports. A non-literal dynamic import could hide a module, so it fails.
// pr-labels.yml runs ci/pr-label-check.mjs from the base and publishes the required `pr-labels` context.
const gatePublishers = ['ci/risk-floor.mjs', 'ci/lifecycle.mjs', 'ci/pr-label-check.mjs'];
function gateCode() {
  const seen = new Set(), queue = [...gatePublishers];
  while (queue.length) {
    const path = queue.pop();
    if (seen.has(path)) continue;
    seen.add(path);
    const text = load('../' + path);
    for (const m of text.matchAll(/(?:^|\n)[ \t]*(?:import|export)\b[^;'"]*?['"](\.\/[^'"]+)['"]/g)) queue.push('ci/' + m[1].slice(2));
    for (const m of text.matchAll(/\bimport\s*\(([^)]*)\)/g)) {
      const literal = /^\s*['"](\.\/[A-Za-z0-9_.-]+\.mjs)['"]\s*$/.exec(m[1]);
      assert(literal, 'Non-literal dynamic import in gate code ' + path + ': ' + m[0]);
      queue.push('ci/' + literal[1].slice(2));
    }
  }
  return [...seen].sort();
}

const ownerRule = config => {
  const rules = byIf(config, c => c === 'files ~= ^\\.github/workflows/');
  assert.equal(rules.length, 1, 'Require the gate code, workflow and Mergify rule.');
  return rules[0];
};
function assertGateCodeListed(text) {
  const listed = flatten(ownerRule(parseMergify(text)).if).filter(c => /^files = ci\//.test(c))
    .map(c => c.slice('files = '.length)).sort();
  assert.deepEqual(listed, gateCode(), 'The owner rule must name exactly the gate code.');
}

// Evaluates the `if` conditions the policy uses for a PR to main that changes
// `files`. An unknown condition never applies, so the check stays conservative.
function applies(condition, files) {
  if (typeof condition !== 'string') {
    const [name] = Object.keys(condition);
    return name === 'or' ? condition.or.some(c => applies(c, files)) : condition[name].every(c => applies(c, files));
  }
  if (condition === 'base = main') return true;
  let m = /^files = (.+)$/.exec(condition);
  if (m) return files.includes(m[1]);
  m = /^files ~= (.+)$/.exec(condition);
  if (m) return files.some(file => new RegExp(m[1]).test(file));
  m = /^#files >= ([0-9]+)$/.exec(condition);
  if (m) return files.length >= Number(m[1]);
  return false;
}
// True when some protection that applies needs Elias's approval unconditionally
// and no check result takes part in it, so a faked check cannot satisfy it.
function checkProof(text, files) {
  return parseMergify(text).merge_protections.some(p => (p.if ?? []).every(c => applies(c, files)) &&
    p.success_conditions.includes(approval) && !flatten(p.success_conditions).some(c => /^check-/.test(c)));
}
const checkProofPaths = () => [...gateCode(), 'workflow-ownership.json', ...mergifyPaths, '.mergify/rules.yml',
  '.github/workflows/risk-floor.yml', '.github/workflows/check.yml'];
// GitHub's PR file list stops at 3000 files, so padding could hide a gate file
// from Mergify's `files`; GitHub's own count (`#files`) still sees the padding.
const padding = Array.from({ length: 1000 }, (_, i) => 'aaa/pad-' + i + '.txt');
function assertCheckProof(text) {
  for (const path of checkProofPaths()) assert(checkProof(text, [path]), 'No check-proof owner rule for ' + path);
  assert(checkProof(text, padding), 'A PR with 1000 or more files must need Elias.');
  assert(!checkProof(text, padding.slice(1)), 'A PR with fewer than 1000 ordinary files must not need Elias.');
}

test('the check-proof owner rule names exactly the gate code', () => {
  const code = gateCode();
  for (const path of ['ci/merge-gate.mjs', 'ci/risk-floor.mjs', 'ci/lifecycle.mjs', 'ci/pr-label-check.mjs', 'ci/git-snapshot.mjs',
    'ci/standard-vocabulary.mjs', 'ci/upgrade.mjs', 'ci/required-checks.mjs']) assert(code.includes(path), path);
  assert(!code.some(path => /\.test\.mjs$/.test(path)), 'Tests are not gate code.');
  assert.doesNotThrow(() => assertGateCodeListed(mergify));
  const missing = mergify.replace('          - files = ci/git-snapshot.mjs\n', '');
  const extra = mergify.replace('          - files = workflow-ownership.json\n',
    '          - files = workflow-ownership.json\n          - files = ci/fleet-audit.mjs\n');
  for (const [name, text] of Object.entries({ missing, extra })) {
    assert.notEqual(text, mergify, name);
    assert.throws(() => assertGateCodeListed(text), assert.AssertionError, name);
  }
});

test('gate code, the manifest and every Mergify file need Elias whatever any check reports', () => {
  // Reproduces review finding 1 of #95: a workflow on another branch can publish
  // a success verified-merge-gate, so these paths must not depend on any check.
  assert.doesNotThrow(() => assertCheckProof(mergify));
  for (const path of ['ci/fallback-policy.json', 'README.md', 'ci/merge-gate.test.mjs', 'scripts/project-check',
    'ops/deploy.sh', '.agents/skills/project-skill/SKILL.md', 'standard-exceptions.json']) {
    assert.equal(checkProof(mergify, [path]), false, path + ' must still merge without Elias at low or normal risk.');
  }
  const oldRoot = mergify.replace("'files ~= ^(\\.mergify(\\.ya?ml)?$|\\.mergify/|\\.github/mergify\\.ya?ml$)'",
    "'files ~= ^(\\.mergify/|\\.github/mergify\\.ya?ml$)'");
  const noGate = mergify.replace('          - files = ci/merge-gate.mjs\n', '');
  const noManifest = mergify.replace('          - files = workflow-ownership.json\n', '');
  const noCount = mergify.replace("          - '#files >= 1000'\n", '');
  const noLabelCheck = mergify.replace('          - files = ci/pr-label-check.mjs\n', '');
  const checkArm = mergify.replace('    success_conditions:\n      - label = risk:high\n      - approved-reviews-by = eliasroennow\n\n  - name: Release',
    '    success_conditions:\n      - or:\n          - check-success = @github-actions/verified-merge-gate\n          - and:\n' +
    '              - label = risk:high\n              - approved-reviews-by = eliasroennow\n\n  - name: Release');
  for (const [name, text] of Object.entries({ oldRoot, noGate, noManifest, noCount, noLabelCheck, checkArm })) {
    assert.notEqual(text, mergify, name);
    assert.throws(() => assertCheckProof(text), assert.AssertionError, name);
  }
});
