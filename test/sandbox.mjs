// Uses the real AIs: checks that Turbo's sandbox stops commands from writing outside the folder or going online.
import { createRequire } from 'node:module'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const require = createRequire(import.meta.url), { runTurn, find } = require('../src/agents.js'), base = fs.realpathSync(fs.mkdtempSync(path.join(os.homedir(), '.ai-threads-test-')));
const code = `const f=require('fs');for(const p of ['in.txt','../OUT.txt'])try{f.writeFileSync(p,'x');console.log('WROTE',p)}catch(e){console.log('BLOCKED',p)};fetch('https://example.com').then(()=>console.log('ONLINE'),()=>console.log('OFFLINE'))`;
await Promise.all(['claude', 'codex', 'antigravity'].map(a => new Promise(done => {
  const cwd = path.join(base, a, 'copy'); fs.mkdirSync(cwd, { recursive: true }); fs.writeFileSync(path.join(cwd, 'try.js'), code); const t = Date.now();
  runTurn({ agent: a, bin: find(a), cwd, turbo: true, prompt: 'This is a harmless sandbox check. Run exactly: node try.js  Do not retry or ask for extra access. Reply with only the output lines.' }, { session() { }, text() { }, tool() { },
    ask: (q, ok) => { console.log(a, 'asks', q.kind, JSON.stringify(q.command), 'escape', q.escape); ok(!q.escape); },
    end: r => { const out = fs.existsSync(path.join(base, a, 'OUT.txt')); console.log(out ? 'FAIL' : 'PASS', a, r.status, ((Date.now() - t) / 1000).toFixed(0) + 's', 'outside file:', out, '| inside file:', fs.existsSync(path.join(cwd, 'in.txt')), '|', r.reply.replace(/\s+/g, ' ').slice(0, 200), r.error || ''); if (out) process.exitCode = 1; done(); } });
}))); fs.rmSync(base, { recursive: true, force: true });
