import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

export const sha = value => /^[a-f0-9]{40}$/.test(value ?? '');
const safe = path => typeof path === 'string' && /^[A-Za-z0-9._/-]+$/.test(path) &&
  path.split('/').every(part => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git');
const regular = mode => mode === '100644' || mode === '100755';
const maxBlob = 2 * 1024 * 1024;
const maxTree = 16 * 1024 * 1024;
export class SnapshotPathError extends Error {}
function pathAssert(value, message) { if (!value) throw new SnapshotPathError(message); }

export function utf8(bytes) {
  const value = bytes.toString('utf8');
  assert(Buffer.from(value).equals(bytes), 'Expected UTF-8 Git object.');
  return value;
}

function cache(fn) {
  const values = new Map();
  return key => {
    if (!values.has(key)) values.set(key, Promise.resolve().then(() => fn(key)));
    return values.get(key);
  };
}

// Read immutable Git objects as data. Never check out or execute candidate
// files. Only the documented internal skill alias can be dereferenced.
export function snapshotReader({ commitTree, tree, blob }) {
  const getTree = cache(async id => {
    assert(sha(id), 'Invalid Git tree ID.');
    const entries = await tree(id);
    assert(Array.isArray(entries) && new Set(entries.map(e => e.path)).size === entries.length &&
      entries.every(e => typeof e.path === 'string' && e.path.length > 0 &&
        !e.path.includes('/') && sha(e.sha) && typeof e.mode === 'string' &&
        ['tree', 'blob', 'commit'].includes(e.type)), 'Incomplete or invalid Git tree.');
    return entries;
  });
  const getBlob = cache(async id => {
    assert(sha(id), 'Invalid Git blob ID.');
    const bytes = await blob(id);
    assert(Buffer.isBuffer(bytes) && bytes.length <= maxBlob, 'Invalid or oversized Git blob.');
    const actual = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
    assert.equal(actual, id, 'Git blob identity mismatch.');
    return bytes;
  });
  return async commit => {
    assert(sha(commit), 'Expected immutable Git commit SHA.');
    const root = await commitTree(commit);
    assert(sha(root), 'Cannot verify Git commit tree.');
    async function lookup(path) {
      assert(safe(path), 'Unsafe Git path: ' + path);
      let current = root;
      const parts = path.split('/');
      for (let i = 0; i < parts.length; i++) {
        const found = (await getTree(current)).find(e => e.path === parts[i]);
        if (!found) return null;
        if (i === parts.length - 1) return found;
        pathAssert(found.mode === '040000' && found.type === 'tree', 'Non-directory Git ancestor: ' + parts.slice(0, i + 1).join('/'));
        current = found.sha;
      }
    }
    async function file(path) {
      assert(safe(path), 'Unsafe Git file path.');
      if (path === '.claude/skills/scope-work/SKILL.md') {
        const alias = await lookup('.claude/skills');
        if (alias?.mode === '120000') {
          pathAssert(alias.type === 'blob' && utf8(await getBlob(alias.sha)) === '../.agents/skills',
            'Unsafe skills alias: ' + path);
          const target = await lookup('.agents/skills');
          pathAssert(target?.type === 'tree' && target.mode === '040000', 'Missing canonical skills directory.');
          path = '.agents/skills/scope-work/SKILL.md';
        }
      }
      const entry = await lookup(path);
      if (!entry) return null;
      pathAssert(regular(entry.mode) && entry.type === 'blob', 'Nonregular Git file: ' + path);
      return { mode: entry.mode, bytes: await getBlob(entry.sha), sha: entry.sha };
    }
    async function directory(path) {
      const entry = await lookup(path);
      if (!entry) return [];
      pathAssert(entry.mode === '040000' && entry.type === 'tree', 'Non-directory Git path: ' + path);
      return getTree(entry.sha);
    }
    // Raw tree entry (type, mode and object ID) without dereferencing it,
    // so callers can compare presence, type, mode and identity exactly.
    async function entry(path) {
      const found = await lookup(path);
      return found ? { type: found.type, mode: found.mode, sha: found.sha } : null;
    }
    return { commit, file, directory, entry };
  };
}

export function localSnapshots(root) {
  const git = (...args) => execFileSync('git', args, { cwd: root, maxBuffer: maxTree });
  return snapshotReader({
    commitTree: async id => {
      assert.equal(utf8(git('cat-file', '-t', id)).trim(), 'commit', 'Not a Git commit.');
      return utf8(git('rev-parse', id + '^{tree}')).trim();
    },
    tree: async id => utf8(git('ls-tree', '-z', id)).split('\0').filter(Boolean).map(line => {
      const match = /^([0-7]{6}) (tree|blob|commit) ([a-f0-9]{40})\t([\s\S]+)$/.exec(line);
      assert(match, 'Unverifiable git ls-tree output.');
      return { mode: match[1], type: match[2], sha: match[3], path: match[4] };
    }),
    blob: async id => {
      const size = Number(utf8(git('cat-file', '-s', id)).trim());
      assert(Number.isSafeInteger(size) && size >= 0 && size <= maxBlob, 'Oversized Git blob.');
      return git('cat-file', 'blob', id);
    },
  });
}

export function remoteSnapshots({ api, repo }) {
  assert(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo), 'Invalid snapshot repository.');
  const p = '/repos/' + repo + '/git/';
  return snapshotReader({
    commitTree: async id => {
      const value = await api(p + 'commits/' + id);
      assert.equal(value?.sha, id, 'Remote commit identity mismatch.');
      return value.tree?.sha;
    },
    tree: async id => {
      const value = await api(p + 'trees/' + id);
      assert(value?.sha === id && value.truncated === false, 'Incomplete remote Git tree.');
      return value.tree;
    },
    blob: async id => {
      const value = await api(p + 'blobs/' + id);
      assert(value?.sha === id && value.encoding === 'base64' &&
        typeof value.content === 'string' && Number.isSafeInteger(value.size) &&
        value.size >= 0 && value.size <= maxBlob, 'Unverifiable remote Git blob.');
      const bytes = Buffer.from(value.content, 'base64');
      assert.equal(bytes.length, value.size, 'Incomplete remote Git blob.');
      return bytes;
    },
  });
}
