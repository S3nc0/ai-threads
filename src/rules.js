// Decides whether a permission request can be answered without the user.
const fs = require('fs'), path = require('path');
const RISKY = /(^|[\s;&|("'`/])(rm|rmdir|unlink|shred|sudo|su|kill|killall|pkill|curl|wget|ssh|scp|rsync|gh|osascript|launchctl|crontab|docker|kubectl|terraform|eval)(\s|$)|\b(push|publish|deploy|upload)\b|git\s+(reset|clean|checkout|restore|config|remote|worktree)|-delete\b|unlinkSync|rmSync/i;
const READ_ONLY = /^(ls|pwd|cat|head|tail|wc)( +(-[\w]+|[\w][\w./-]*|\.))*$/;
const PRIVATE = /(^|\/)(\.git|\.vscode|\.claude|\.codex|\.gemini|\.agents|\.husky|\.github|\.env[^/]*|\.npmrc|\.envrc)(\/|$)/i;

// Follows links in the part of the path that exists, so a link cannot lead out of the folder.
function real(p) { let rest = ''; for (;;) { try { return path.join(fs.realpathSync(p), rest); } catch { const up = path.dirname(p); if (up === p) return path.join(p, rest); rest = path.join(path.basename(p), rest); p = up; } } }
function inside(dir, file) { const r = path.relative(real(dir), real(path.resolve(dir, file))); return r !== '' && r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r) && !PRIVATE.test(r); }
function bare(command) { const m = String(command).match(/^\S*\/(?:ba|z)?sh -l?c (.*)$/s); if (!m) return String(command).trim(); const q = m[1].trim(); return /^(['"]).*\1$/s.test(q) ? q.slice(1, -1) : q; }

/** ask: {kind:'command'|'edit'|'other', command, paths, escape}. Returns true to allow, false to ask the user. */
function autoAllow(ask, { dir, copy, turbo }) {
  if (ask.escape) return false;
  if (ask.kind === 'edit') return !!(copy || turbo) && ask.paths.length > 0 && ask.paths.every(p => inside(dir, p));
  if (ask.kind !== 'command' || !ask.command) return false;
  const c = bare(ask.command);
  if (READ_ONLY.test(c) && !c.includes('..') && !PRIVATE.test(c.replace(/ /g, '/'))) return true;
  return !!turbo && !RISKY.test(c);
}
module.exports = { autoAllow, inside, bare };
