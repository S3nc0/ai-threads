#!/usr/bin/env node
// Speaks the same formats as claude, codex app-server and agy acp, and does what the task's [brackets] say:
// [write FILE TEXT] [run COMMAND] [escape COMMAND] [hang] [die] [passcodex TASK]
import fs from 'node:fs'; import path from 'node:path'; import readline from 'node:readline'; import { execSync } from 'node:child_process';
const a = process.argv.slice(2), who = a[0] === '-p' ? 'claude' : a[0] === 'app-server' ? 'codex' : 'agy', out = o => process.stdout.write(JSON.stringify(o) + '\n');
if (a[0] === 'models') { console.log('Fetching available models...\ngemini-helium-high\tGemini Helium (High)\ngemini-helium-low\tGemini Helium (Low)\ngemini-plain\tGemini Plain'); process.exit(); }
const flag = f => a.includes(f) ? a[a.indexOf(f) + 1] : null, L = ['low', 'high'], chosen = { model: flag('--model'), effort: flag('--effort') };
let id = 0, sid = a[a.indexOf('--resume') + 1 || 1e9] || `${who}-${process.pid}`, stop; const wait = new Map(), sleep = ms => new Promise(r => setTimeout(r, ms));
const ask = (method, params) => new Promise(r => { const i = `r${++id}`; wait.set(i, r); who === 'claude' ? out({ type: 'control_request', request_id: i, request: { subtype: 'can_use_tool', ...params } }) : out({ jsonrpc: '2.0', id: i, method, params }); });
const say = t => who === 'claude' ? out({ type: 'assistant', message: { content: [{ type: 'text', text: t }] } }) : who === 'codex' ? out({ method: 'item/completed', params: { threadId: sid, item: { type: 'agentMessage', text: t } } }) : [t.slice(0, 4), t.slice(4)].forEach(x => out({ method: 'session/update', params: { sessionId: sid, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: x } } } }));
async function edit(file, text) {
  const f = path.resolve(file);
  if (who === 'claude') { out({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: f } }] } }); if ((await ask('', { tool_name: 'Write', input: { file_path: f, content: text } })).behavior !== 'allow') return; }
  else if (who === 'codex') { out({ method: 'item/started', params: { threadId: sid, item: { id: 'e' + ++id, type: 'fileChange', changes: [{ path: f, diff: '+' + text, kind: { type: 'add' } }] } } }); if ((await ask('item/fileChange/requestApproval', { threadId: sid, itemId: 'e' + id })).decision !== 'accept') return; }
  else if ((await ask('session/request_permission', { sessionId: sid, toolCall: { name: 'write_file', title: 'Create ' + file, kind: 'edit', rawInput: { TargetFile: f, Content: text } }, options: [{ optionId: 'y', kind: 'allow_once' }, { optionId: 'n', kind: 'reject_once' }] })).outcome.optionId !== 'y') return;
  fs.writeFileSync(f, text + '\n');
}
async function run(c, escape) {
  let ok;
  if (who === 'claude') ok = (await ask('', { tool_name: 'Bash', input: { command: c, dangerouslyDisableSandbox: escape || undefined } })).behavior === 'allow';
  else if (who === 'codex') ok = (await ask('item/commandExecution/requestApproval', { threadId: sid, itemId: 'c', command: `/bin/zsh -lc '${c}'`, reason: escape ? 'Needs to leave the sandbox' : null })).decision === 'accept';
  else ok = (await ask('session/request_permission', { sessionId: sid, toolCall: { name: 'run_command', title: c, kind: 'execute', rawInput: { CommandLine: c, BypassSandbox: escape } }, options: [{ optionId: 'y', kind: 'allow_once' }, { optionId: 'n', kind: 'reject_once' }] })).outcome.optionId === 'y';
  say(ok ? 'Ran: ' + execSync(c, { encoding: 'utf8' }).trim() : 'Declined: ' + c);
}
async function work(prompt, images = 0) {
  fs.appendFileSync(process.env.FAKE_LOG || '/dev/null', JSON.stringify({ who, sid, cwd: process.cwd(), sandbox: a.some(x => /sandbox/.test(x)), start: Date.now(), prompt, images, ...chosen }) + '\n');
  if (/^\w+ (finished|could not finish) what you asked/.test(prompt)) { say(`${who} checked it`); return `${who} checked it`; }
  const now = prompt.split('The user now says: ').pop().split('\n')[0]; let end = `${who} finished`;
  for (const [, op, arg = ''] of now.matchAll(/\[(\w+) ?([^\]]*)\]/g)) {
    if (stop) break;
    if (op === 'write') await edit(arg.split(' ')[0], arg.split(' ').slice(1).join(' ')); else if (op === 'run' || op === 'escape') await run(arg, op === 'escape');
    else if (op === 'sleep') await sleep(+arg); else if (op === 'hang') { say('Hanging'); while (!stop) await sleep(30); } else if (op === 'die') { console.error('Not signed in'); process.exit(3); } else if (op === 'passcodex') end += `\nHANDOFF codex: ${arg}`;
  }
  // Told about conflict marks, it writes a clean file.
  const marks = prompt.match(/\(<<<<<<<.*?\): (\S+)\. Keep/); if (marks) { if (!/<<<<<<</.test(fs.readFileSync(marks[1], 'utf8'))) end += ' WITHOUT MARKS'; await edit(marks[1], 'both'); }
  say(end); return end;
}
readline.createInterface({ input: process.stdin }).on('close', () => process.exit()).on('line', async l => {
  const m = JSON.parse(l), ok = r => out({ jsonrpc: '2.0', id: m.id, result: r });
  if (who === 'claude') {
    if (m.type === 'control_response') return wait.get(m.response.request_id)(m.response.response);
    if (m.request?.subtype === 'initialize') return out({ type: 'control_response', response: { subtype: 'success', response: { models: [{ value: 'default', displayName: 'Default', supportedEffortLevels: L }, { value: 'opus', displayName: 'Opus 5.5', supportedEffortLevels: L }, { value: 'haiku', displayName: 'Haiku 4.5' }] } } });
    if (m.type === 'control_request') { stop = true; return; }
    out({ type: 'system', subtype: 'init', session_id: sid }); const c = m.message.content, r = await (Array.isArray(c) ? work(c[0].text, c.filter(x => x.source?.data).length) : work(c)); return out({ type: 'result', subtype: stop ? 'error_during_execution' : 'success', session_id: sid, result: r });
  }
  if (m.id !== undefined && !m.method) return wait.get(m.id)(m.result);
  if (m.method === 'initialize') ok({}); else if (m.method === 'model/list') ok({ data: ['GPT-6.2-Sol', 'GPT-6-Luna'].map((x, i) => ({ model: x.toLowerCase(), displayName: x, isDefault: !i, supportedReasoningEfforts: L.map(e => ({ reasoningEffort: e })) })) }); else if (m.method === 'session/set_config_option') { chosen[m.params.configId === 'model' ? 'model' : 'effort'] = m.params.value; ok({}); } else if (m.method === 'thread/start') ok({ thread: { id: sid } }); else if (m.method === 'thread/resume') { sid = m.params.threadId; ok({ thread: { id: sid } }); } else if (m.method === 'session/new') ok({ sessionId: sid }); else if (m.method === 'session/resume') { sid = m.params.sessionId; ok({}); }
  else if (m.method === 'turn/interrupt' || m.method === 'session/cancel') { stop = true; if (m.id !== undefined) ok({}); }
  else if (m.method === 'turn/start') { chosen.model = m.params.model; chosen.effort = m.params.effort; ok({ turn: { id: 'T' } }); await work(m.params.input[0].text, m.params.input.filter(x => x.type === 'localImage' && fs.existsSync(x.path)).length); out({ method: 'turn/completed', params: { threadId: sid, turn: { id: 'T', status: stop ? 'interrupted' : 'completed' } } }); }
  else if (m.method === 'session/prompt') { await work(m.params.prompt[0].text, m.params.prompt.filter(x => x.type === 'image' && x.data).length); ok({ stopReason: stop ? 'cancelled' : 'end_turn' }); }
});
