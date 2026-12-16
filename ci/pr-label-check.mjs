import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { localSnapshots } from './git-snapshot.mjs';
import { verifyPRConformance } from './standard-conformance.mjs';
import { pathToFileURL } from 'node:url';
import { verifyCurrentPRLabels } from './label-policy.mjs';

export async function checkPRLabels({ api, repo, event }) {
  assert(/^[^/]+\/[^/]+$/.test(repo ?? ''), 'Set GITHUB_REPOSITORY=OWNER/REPO.');
  assert(event?.pull_request, 'Run on a pull_request event.');
  return verifyCurrentPRLabels({ api, repo, pr: event.pull_request });
}

async function main() {
  const { githubClient } = await import('./issue-handoff.mjs');
  const client = githubClient();
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const repo = process.env.GITHUB_REPOSITORY;
  const baseSha = event.pull_request?.base?.sha;
  const checkedOut = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  assert.equal(checkedOut, baseSha, 'Conformance code must be checked out from the trusted PR base.');
  const current = await checkPRLabels({ api: client.api, repo, event });
  const identity = await verifyPRConformance({ client, repo, pr: current, baseSha, snapshots: localSnapshots(process.cwd()) });
  console.log('Verified PR #' + current.number + ' labels and standard conformance: ' + identity.kind + '/issue-' + identity.number);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
