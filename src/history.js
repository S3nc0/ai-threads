// Reads the lists of chats that Claude Code, Codex and Antigravity keep on this computer. Never writes to them.
const fs = require('fs'), os = require('os'), path = require('path'), { fileURLToPath } = require('url');
const home = os.homedir(), LIMIT = 300, cache = new Map();
const tidy = s => String(s || '').replace(/<(\w[\w-]*)[^>]*>[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
async function piece(h, start, size) { const b = Buffer.alloc(size), { bytesRead } = await h.read(b, 0, size, start); return b.toString('utf8', 0, bytesRead); }
async function claudeChat(file, st) {
  const key = `${st.mtimeMs}:${st.size}`, hit = cache.get(file); if (hit?.key === key) return hit.chat;
  const h = await fs.promises.open(file, 'r'); let chat = null;
  try {
    const N = 65536, head = await piece(h, 0, N), tail = st.size > N ? await piece(h, Math.max(N, st.size - N), N) : '';
    let cwd, branch, first, ai, custom;
    for (const l of (head + '\n' + tail).split('\n')) {
      if (!l.startsWith('{')) continue; let d; try { d = JSON.parse(l); } catch { continue; }
      if (d.isSidechain) return null;
      cwd = cwd || d.cwd; branch = d.gitBranch || branch; if (d.aiTitle) ai = d.aiTitle; if (d.customTitle) custom = d.customTitle;
      if (!first && d.type === 'user' && !d.isMeta) { const c = d.message?.content; first = tidy(typeof c === 'string' ? c : (c || []).filter(x => x.type === 'text').map(x => x.text).join(' ')); }
    }
    if (cwd && (custom || ai || first)) chat = { agent: 'claude', id: path.basename(file, '.jsonl'), title: tidy(custom || ai || first), cwd, branch: branch === 'HEAD' ? '' : branch || '', time: st.mtimeMs };
  } finally { await h.close(); cache.set(file, { key, chat }); }
  return chat;
}
async function claude() {
  const root = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'projects'), files = [];
  for (const d of await fs.promises.readdir(root).catch(() => [])) for (const f of await fs.promises.readdir(path.join(root, d)).catch(() => [])) if (f.endsWith('.jsonl')) { const p = path.join(root, d, f), st = await fs.promises.stat(p).catch(() => null); if (st) files.push([p, st]); }
  files.sort((a, b) => b[1].mtimeMs - a[1].mtimeMs); const out = [], list = files.slice(0, LIMIT);
  for (let i = 0; i < list.length; i += 20) out.push(...await Promise.all(list.slice(i, i + 20).map(([p, st]) => claudeChat(p, st).catch(() => null))));
  return out.filter(Boolean);
}
function query(file, sql) { if (!fs.existsSync(file)) return []; const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(file, { readOnly: true }); try { return db.prepare(sql).all(); } finally { db.close(); } }
function codex() {
  const root = process.env.CODEX_HOME || path.join(home, '.codex'), f = fs.existsSync(root) && fs.readdirSync(root).filter(x => /^state_\d+\.sqlite$/.test(x)).sort((a, b) => parseInt(b.slice(6)) - parseInt(a.slice(6)))[0];
  if (!f) return [];
  return query(path.join(root, f), `select * from threads where archived=0 and source not like '{%' order by updated_at desc limit ${LIMIT}`).map(r => ({ agent: 'codex', id: r.id, title: tidy(r.name || r.title || r.first_user_message), cwd: r.cwd, branch: r.git_branch || '', time: r.updated_at_ms || r.updated_at * 1000 }));
}
function antigravity() {
  const seen = new Map();
  for (const d of ['antigravity', 'antigravity-cli']) for (const r of query(path.join(home, '.gemini', d, 'conversation_summaries.db'), `select * from conversation_summaries where non_top_level=0 and parent_conversation_id='' order by last_modified_time desc limit ${LIMIT}`)) {
    let cwd = ''; try { cwd = fileURLToPath(JSON.parse(r.workspace_uris)[0]); } catch { }
    const time = Date.parse(r.last_modified_time.replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1')) || 0, old = seen.get(r.conversation_id);
    if (!old || old.time < time) seen.set(r.conversation_id, { agent: 'antigravity', id: r.conversation_id, title: tidy(r.title || r.preview), cwd, branch: '', time, state: r.has_waiting_steps && Date.now() - time < 36e5 ? 'ask' : undefined });
  }
  return [...seen.values()];
}
/** Returns {chats, problems}. One unreadable list does not hide the others. */
async function list() {
  const chats = [], problems = [];
  for (const [name, read] of [['Claude', claude], ['Codex', codex], ['Antigravity', antigravity]]) try { chats.push(...(await read()).filter(c => c.title)); } catch (e) { problems.push(`${name} chats could not be read: ${e.message}`); }
  for (const c of chats) if (!c.state && Date.now() - c.time < 15000) c.state = 'work';
  return { chats: chats.sort((a, b) => b.time - a.time), problems };
}
module.exports = { list, tidy };
