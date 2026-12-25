// Asks each AI's own tool which models and effort levels it offers. Starts no chat and uses no plan.
const { spawn } = require('child_process'), os = require('os'), { searchPath } = require('./agents'), path = require('path');
const EFFORT = /^(none|minimal|low|medium|high|xhigh|max)$/;

/** Returns {models: [{id, name, efforts}], efforts: those of the default model}, or null when the tool can't say. */
function list(agent, bin) {
  return new Promise(done => {
    const args = { claude: ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], codex: ['app-server'], antigravity: ['models'] }[agent];
    const env = { ...process.env, PATH: searchPath().join(path.delimiter) }; for (const k of Object.keys(env)) if (/^(CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|ELECTRON_|VSCODE_)/.test(k)) delete env[k];
    const child = spawn(bin, args, { cwd: os.tmpdir(), env, stdio: ['pipe', 'pipe', 'ignore'] }); let buf = '', over = false;
    const finish = r => { if (over) return; over = true; clearTimeout(timer); child.kill(); done(r?.models.length ? r : null); }, timer = setTimeout(() => finish(null), 15000);
    const write = o => child.stdin.write(JSON.stringify(o) + '\n');
    child.on('error', () => finish(null)); child.stdin.on('error', () => { }); child.stdout.setEncoding('utf8');
    child.stdout.on('data', d => {
      buf += d; if (agent === 'antigravity') return;
      let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch { continue; } try { read(m); } catch { finish(null); } }
    });
    child.on('close', () => finish(agent === 'antigravity' ? grouped(buf) : null));
    function read(m) {
      if (agent === 'claude') {
        if (m.type !== 'control_response') return;
        const all = m.response.response.models.map(x => ({ id: x.value, name: x.displayName, efforts: x.supportedEffortLevels || [] })), first = all.find(x => x.id === 'default');
        finish({ models: all.filter(x => x !== first), efforts: (first || all[0]).efforts });
      } else if (m.id === 1) { write({ jsonrpc: '2.0', method: 'initialized' }); write({ jsonrpc: '2.0', id: 2, method: 'model/list', params: {} }); }
      else if (m.id === 2) {
        const all = m.result.data.filter(x => !x.hidden), of = x => (x.supportedReasoningEfforts || []).map(e => e.reasoningEffort).filter(e => EFFORT.test(e));
        finish({ models: all.map(x => ({ id: x.model || x.id, name: x.displayName || x.model, efforts: of(x) })), efforts: of(all.find(x => x.isDefault) || all[0]) });
      }
    }
    if (agent === 'claude') write({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } });
    else if (agent === 'codex') write({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'ai-threads', title: 'AI Threads', version: '0.2.0' } } });
  });
}
// Antigravity prints one line for each model and effort together.
function grouped(text) {
  const models = [], order = ['low', 'medium', 'high', 'xhigh'];
  for (const l of text.split('\n')) {
    const m = l.match(/^([\w.-]+)\t(.+?)\s*$/); if (!m) continue;
    const e = m[1].match(/^(.+)-(low|medium|high|xhigh)$/), id = e ? e[1] : m[1], name = e ? m[2].replace(/\s*\([^)]*\)$/, '') : m[2];
    let g = models.find(x => x.id === id); if (!g) models.push(g = { id, name, efforts: [] }); if (e) g.efforts.push(e[2]);
  }
  for (const g of models) g.efforts.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return { models, efforts: models[0]?.efforts || [] };
}
module.exports = { list, grouped };
