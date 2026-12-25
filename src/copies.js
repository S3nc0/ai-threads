// Gives each AI its own copy of a Git project, so two AIs never write to the same files.
const { execFile } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const SAFE = ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=AI Threads', '-c', 'user.email=ai-threads@localhost', '-c', 'core.fsmonitor=false'];
function git(cwd, args, { env, input } = {}) {
  return new Promise((ok, no) => { const c = execFile('git', [...SAFE, ...args], { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env }, maxBuffer: 256e6, encoding: 'utf8' }, (e, out, err) => { if (e) { e.stdout = out; e.message = (err || e.message).trim(); no(e); } else ok(out); }); if (input !== undefined) c.stdin.end(input); });
}
async function repo(folder) {
  try { const top = (await git(folder, ['rev-parse', '--show-toplevel'])).trim(); await git(top, ['rev-parse', '--verify', 'HEAD']); return { top, prefix: path.relative(fs.realpathSync(top), fs.realpathSync(folder)) }; } catch { return null; }
}
// Records the project as it is now, unsaved commits included, without touching the user's own Git state.
async function snapshot(top) {
  const index = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ai-threads-')), 'index'), env = { GIT_INDEX_FILE: index };
  try { await git(top, ['read-tree', 'HEAD'], { env }); await git(top, ['add', '-A'], { env }); const tree = (await git(top, ['write-tree'], { env })).trim(); return (await git(top, ['commit-tree', tree, '-p', 'HEAD', '-m', 'Project before AI Threads'])).trim(); }
  finally { fs.rmSync(path.dirname(index), { recursive: true, force: true }); }
}
async function create(top, dir, commit) { fs.mkdirSync(path.dirname(dir), { recursive: true }); await git(top, ['worktree', 'add', '-q', '--detach', dir, commit]); }
async function save(dir, message) { await git(dir, ['add', '-A']); if ((await git(dir, ['status', '--porcelain'])).trim()) await git(dir, ['commit', '-q', '--no-verify', '-m', message]); return (await git(dir, ['rev-parse', 'HEAD'])).trim(); }
/** Combines finished work without needing a folder. Returns {commit} or {conflicts:[files]}. */
async function combine(top, commits) {
  // Leave out work that a later commit already contains, such as a conflict that was sorted out.
  const keep = []; for (const c of new Set(commits)) { let held = false; for (const d of new Set(commits)) if (d !== c && (await git(top, ['merge-base', c, d])).trim() === c) held = true; if (!held) keep.push(c); }
  commits = keep; let at = commits[0];
  for (const c of commits.slice(1)) {
    const base = (await git(top, ['merge-base', at, c])).trim();
    if (base === c) continue; if (base === at) { at = c; continue; }
    let tree;
    try { tree = (await git(top, ['merge-tree', '--write-tree', '--name-only', '--no-messages', at, c])).trim(); }
    catch (e) { if (e.code !== 1) throw e; return { conflicts: [...new Set(e.stdout.trim().split('\n').slice(1))].filter(Boolean) }; }
    at = (await git(top, ['commit-tree', tree, '-p', at, '-p', c, '-m', 'Combine AI work'])).trim();
  }
  return { commit: at };
}
/** Merges into a copy, leaving conflict marks in the files for an AI to sort out. Returns the files with marks. */
async function mergeWithMarks(dir, commits) {
  const marked = new Set();
  for (const c of commits) try { await git(dir, ['merge', '-q', '--no-edit', '--no-verify', c]); } catch (e) {
    const bad = (await git(dir, ['diff', '--name-only', '--diff-filter=U', '-z'])).split('\0').filter(Boolean); if (!bad.length) throw e;
    bad.forEach(f => marked.add(f)); await git(dir, ['add', '-A']); await git(dir, ['commit', '-q', '--no-verify', '-m', 'Combine AI work, with conflicts']);
  }
  return [...marked];
}
async function stillMarked(dir, list) { return list.length ? (await git(dir, ['grep', '-lE', '^(<<<<<<<|>>>>>>>) ', '--', ...list.map(f => ':(literal,top)' + f)]).catch(() => '')).split('\n').filter(Boolean) : []; }
async function files(top, from, to) { const out = await git(top, ['diff', '--numstat', '--no-renames', '-z', from, to]); return out.split('\0').filter(Boolean).map(l => { const [add, del, ...f] = l.split('\t'); return { path: f.join('\t'), add: add === '-' ? null : +add, del: del === '-' ? null : +del }; }); }
/** Puts the changes in the user's folder, uncommitted. Changes nothing if any part does not fit. */
async function apply(top, from, to) { const patch = await git(top, ['diff', '--binary', '--no-renames', '--no-ext-diff', '--no-textconv', from, to]); if (patch) { await git(top, ['apply', '--check', '--whitespace=nowarn', '-'], { input: patch }); await git(top, ['apply', '--whitespace=nowarn', '-'], { input: patch }); } }
async function remove(top, dir) { await git(top, ['worktree', 'remove', '--force', dir]).catch(() => { }); fs.rmSync(dir, { recursive: true, force: true }); await git(top, ['worktree', 'prune']).catch(() => { }); }
async function branch(folder) { try { return (await git(folder, ['branch', '--show-current'])).trim(); } catch { return ''; } }
module.exports = { git, repo, snapshot, create, save, combine, mergeWithMarks, stillMarked, files, apply, remove, branch };
