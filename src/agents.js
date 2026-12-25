// Runs one turn of Claude Code, Codex or Antigravity as a child process and reports what it does.
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const INFO = {
  claude: { name: 'Claude', bin: 'claude', signIn: 'Run claude in a terminal and sign in.' },
  codex: { name: 'Codex', bin: 'codex', signIn: 'Run codex in a terminal and sign in.' },
  antigravity: { name: 'Antigravity', bin: 'agy', signIn: 'Run agy in a terminal and sign in.' },
};
const EXTRA = ['.local/bin', '.claude/local', '.npm-global/bin', '.bun/bin'].map(p => path.join(os.homedir(), p)).concat('/opt/homebrew/bin', '/usr/local/bin');
function searchPath() { return [...new Set([...(process.env.PATH || '').split(path.delimiter), ...EXTRA])].filter(Boolean); }
function find(agent, custom) {
  if (custom) return fs.existsSync(custom) ? custom : null;
  for (const d of searchPath()) { const f = path.join(d, INFO[agent].bin); try { fs.accessSync(f, fs.constants.X_OK); if (fs.statSync(f).isFile()) return f; } catch { } }
  return null;
}
const running = new Set();
function killAll() { for (const t of running) t.kill(); }

/** opts: {agent, bin, cwd, session, turbo, model, effort, prompt, images: [paths of PNG files]}; on: {session, text, tool, ask, end}. on.ask gets (ask, answer). */
function runTurn(opts, on) {
  const { agent, cwd, turbo } = opts, me = INFO[agent];
  const args = {
    claude: ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--permission-prompt-tool', 'stdio', '--permission-mode', 'manual', '--disallowedTools', 'AskUserQuestion',
      ...(opts.session ? ['--resume', opts.session] : []), ...(opts.model ? ['--model', opts.model] : []), ...(opts.effort ? ['--effort', opts.effort] : []),
      ...(turbo ? ['--settings', JSON.stringify({ sandbox: { enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: false, allowUnsandboxedCommands: false } })] : [])],
    codex: ['app-server'],
    antigravity: ['acp', '--add-dir', cwd, ...(turbo ? ['--sandbox'] : [])],
  }[agent];
  const env = { ...process.env, PATH: searchPath().join(path.delimiter) };
  for (const k of Object.keys(env)) if (/^(CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|ELECTRON_|VSCODE_)/.test(k)) delete env[k];
  // Its own process group, so stopping also stops commands the AI started.
  const child = spawn(opts.bin, args, { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let over = false, sid = opts.session || null, turn = null, buf = '', err = '', n = 0, stopping = false, reply = '', partial = '';
  const waiting = new Map(), changes = new Map();
  const kill = () => { try { process.kill(-child.pid, 'SIGTERM'); } catch { } setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { } }, 1500).unref(); };
  const self = { kill, stop };
  running.add(self);
  function finish(status, error) {
    if (over) return; over = true; flush();
    try { child.stdin.end(); } catch { }
    // Give the program a moment to save the chat, then clear up anything it left running.
    setTimeout(kill, 2500);
    on.end({ status: stopping ? 'stopped' : status, error: stopping ? undefined : error, reply: reply.trim() });
  }
  function write(o) { if (child.stdin.writable) child.stdin.write(JSON.stringify(o) + '\n'); }
  function rpc(method, params) { const id = ++n; write({ jsonrpc: '2.0', id, method, params }); return new Promise((ok, no) => waiting.set(id, { ok, no })); }
  function session(id) { if (id && id !== sid) { sid = id; on.session(id); } }
  function say(t) { if (t && t.trim()) { reply = t; on.text(t.trim()); } }
  // Antigravity sends its reply in small pieces; show them as one growing message.
  function flush() { if (partial.trim()) { reply = partial; on.text(partial.trim(), true); } partial = ''; }
  function live() { if (!over && partial.trim()) on.text(partial.trim(), false, true); }
  function ask(a, answer) { let done = false; on.ask(a, ok => { if (!done && !over) { done = true; answer(ok); } }); }
  function stop() {
    if (over) return; stopping = true;
    if (agent === 'claude') write({ type: 'control_request', request_id: 'stop', request: { subtype: 'interrupt' } });
    else if (agent === 'codex' && turn) rpc('turn/interrupt', { threadId: sid, turnId: turn }).catch(() => { });
    else if (agent === 'antigravity' && sid) write({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: sid } });
    setTimeout(() => finish('stopped'), 2500);
  }
  child.on('error', e => finish('failed', `${me.name} could not start: ${e.message}`));
  child.on('exit', code => { running.delete(self); finish('failed', `${me.name} closed early${code ? ` (code ${code})` : ''}. ${err.trim().split('\n').slice(-3).join('\n').slice(-400) || me.signIn}`); });
  child.stdin.on('error', () => { });
  child.stderr.on('data', d => { err = (err + d).slice(-4000); });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(line); } catch { continue; } if (!over) try { (agent === 'claude' ? claude : json)(m); } catch (e) { finish('failed', `${me.name} sent something unexpected: ${e.message}`); } } });

  function claude(m) {
    if (m.parent_tool_use_id) return;
    if (m.type === 'system' && m.subtype === 'init') session(m.session_id);
    else if (m.type === 'assistant') for (const b of m.message.content || []) { if (b.type === 'text') say(b.text); else if (b.type === 'tool_use') on.tool(claudeTitle(b.name, b.input || {})); }
    else if (m.type === 'control_request') {
      const r = m.request || {}, respond = response => write({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
      if (r.subtype !== 'can_use_tool') return write({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: 'Not supported' } });
      const i = r.input || {}, edit = /^(Write|Edit|MultiEdit|NotebookEdit)$/.test(r.tool_name);
      ask({ kind: edit ? 'edit' : r.tool_name === 'Bash' ? 'command' : 'other', command: i.command, paths: edit ? [i.file_path || i.notebook_path].filter(Boolean) : [], escape: !!i.dangerouslyDisableSandbox, title: r.tool_name === 'Bash' ? 'Run a command' : claudeTitle(r.tool_name, i), detail: detail(edit ? i.content ?? i.new_string : i.command ?? i) },
        ok => respond(ok ? { behavior: 'allow', updatedInput: i } : { behavior: 'deny', message: 'The user declined this. Do not try another way to do it.' }));
    } else if (m.type === 'result') { if (m.is_error || m.subtype !== 'success') finish('failed', String(m.result || (m.errors || []).join('\n') || m.subtype).slice(0, 600)); else { reply = m.result || reply; finish('done'); } }
  }
  function json(m) {
    const p = m.params || {};
    if (m.id !== undefined && !m.method) { const w = waiting.get(m.id); waiting.delete(m.id); if (w) m.error ? w.no(new Error(m.error.message || 'Unknown error')) : w.ok(m.result || {}); return; }
    if (m.id !== undefined) return request(m, p);
    if (agent === 'codex') {
      if (p.threadId && sid && p.threadId !== sid) return;
      const it = p.item || {};
      if (m.method === 'turn/started') turn = p.turn?.id;
      else if (m.method === 'item/started' && it.type === 'commandExecution') on.tool('Run ' + require('./rules').bare(it.command));
      else if (m.method === 'item/started' && it.type === 'fileChange') { const f = (it.changes || []).map(c => c.path).filter(Boolean); changes.set(it.id, it.changes || []); on.tool('Edit ' + (f.map(x => path.basename(x)).join(', ') || 'files')); }
      else if (m.method === 'item/completed' && it.type === 'agentMessage') say(it.text);
      else if (m.method === 'turn/completed') p.turn?.status === 'completed' ? finish('done') : finish(p.turn?.status === 'interrupted' ? 'stopped' : 'failed', p.turn?.error?.message);
    } else if (m.method === 'session/update' && turn) {
      const u = p.update || {};
      if (u.sessionUpdate === 'agent_message_chunk') { partial += u.content?.text || ''; live(); }
      else if (u.sessionUpdate === 'tool_call') { flush(); on.tool(u.kind === 'execute' ? 'Run ' + (u.title || 'a command') : u.title || 'Use a tool'); }
    }
  }
  function request(m, p) {
    const respond = result => write({ jsonrpc: '2.0', id: m.id, result });
    if (m.method === 'item/commandExecution/requestApproval') {
      const c = Array.isArray(p.command) ? p.command.join(' ') : p.command || '';
      // Codex gives a reason when a command wants to leave its sandbox.
      return ask({ kind: 'command', command: c, paths: [], escape: !!(p.reason || p.networkApprovalContext || p.additionalPermissions), title: 'Run a command', detail: [p.reason, require('./rules').bare(c)].filter(Boolean).join('\n') }, ok => respond({ decision: ok ? 'accept' : 'decline' }));
    }
    if (m.method === 'item/fileChange/requestApproval') {
      const ch = changes.get(p.itemId) || [], f = ch.flatMap(c => [c.path, c.kind?.move_path]).filter(Boolean);
      return ask({ kind: 'edit', paths: f, escape: !!p.grantRoot, title: 'Edit ' + (f.map(x => path.basename(x)).join(', ') || 'files'), detail: detail([p.reason, ...ch.map(c => c.diff)].filter(Boolean).join('\n')) }, ok => respond({ decision: ok ? 'accept' : 'decline' }));
    }
    if (m.method === 'session/request_permission') {
      flush();
      const t = p.toolCall || {}, a = t.rawInput || t.args || {}, cmd = a.CommandLine || a.command, edit = t.kind === 'edit' || /^(write|edit|replace|create|multi_replace)\w*$/i.test(t.name || '');
      const paths = [...(t.locations || []).map(l => l.path), ...Object.entries(a).filter(([k, v]) => /path|file/i.test(k) && typeof v === 'string' && !/content|description|summary/i.test(k)).map(([, v]) => v)].filter(Boolean);
      return ask({ kind: cmd ? 'command' : edit ? 'edit' : 'other', command: cmd, paths, escape: a.BypassSandbox === true, title: cmd ? 'Run a command' : t.title || t.name || 'Use a tool', detail: detail(cmd || a) }, ok => {
        const o = (p.options || []).find(x => x.kind === (ok ? 'allow_once' : 'reject_once'));
        respond({ outcome: o ? { outcome: 'selected', optionId: o.optionId } : { outcome: 'cancelled' } });
      });
    }
    write({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Not supported' } });
  }
  async function start() {
    const pics = opts.images || [], data = f => fs.readFileSync(f).toString('base64');
    if (agent === 'claude') return write({ type: 'user', message: { role: 'user', content: pics.length ? [{ type: 'text', text: opts.prompt }, ...pics.map(f => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: data(f) } }))] : opts.prompt } });
    const clientInfo = { name: 'ai-threads', title: 'AI Threads', version: '0.2.0' };
    if (agent === 'codex') {
      await rpc('initialize', { clientInfo }); write({ jsonrpc: '2.0', method: 'initialized' });
      const base = { cwd, approvalPolicy: 'untrusted', sandbox: 'workspace-write' };
      const r = opts.session ? await rpc('thread/resume', { threadId: opts.session, excludeTurns: true, ...base }) : await rpc('thread/start', base);
      session(r.thread.id);
      const t = await rpc('turn/start', { threadId: sid, ...(opts.model && { model: opts.model }), ...(opts.effort && { effort: opts.effort }), input: [{ type: 'text', text: opts.prompt }, ...pics.map(f => ({ type: 'localImage', path: f }))] }); turn = t.turn?.id || turn;
    } else {
      await rpc('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo });
      const r = opts.session ? await rpc('session/resume', { sessionId: opts.session, cwd, mcpServers: [] }) : await rpc('session/new', { cwd, mcpServers: [] });
      session(r.sessionId || opts.session);
      // These count for this chat only.
      if (opts.model) await rpc('session/set_config_option', { sessionId: sid, configId: 'model', value: opts.model });
      if (opts.effort) await rpc('session/set_config_option', { sessionId: sid, configId: 'thought_level', value: opts.effort });
      turn = 'on';
      const e = await rpc('session/prompt', { sessionId: sid, prompt: [{ type: 'text', text: opts.prompt }, ...pics.map(f => ({ type: 'image', mimeType: 'image/png', data: data(f) }))] });
      // The last piece of the reply can arrive just after the turn ends.
      await new Promise(r => setTimeout(r, 150));
      flush(); e.stopReason === 'end_turn' ? finish('done') : finish(e.stopReason === 'cancelled' ? 'stopped' : 'failed', `Stopped early: ${e.stopReason}`);
    }
  }
  start().catch(e => finish('failed', /auth|login|sign/i.test(e.message) ? `${e.message}\n${me.signIn}` : e.message));
  return self;
}
function detail(v) { return (typeof v === 'string' ? v : JSON.stringify(v, null, 1) || '').slice(0, 4000); }
function claudeTitle(name, i) {
  const f = i.file_path || i.notebook_path;
  if (name === 'Bash') return 'Run ' + String(i.command || '').slice(0, 300);
  if (f) return `${{ Write: 'Write', Read: 'Read' }[name] || 'Edit'} ${path.basename(f)}`;
  return name.replace(/^mcp__(.+?)__/, '$1: ') + (i.pattern ? ' ' + i.pattern : '');
}
module.exports = { INFO, find, runTurn, killAll, searchPath };
