import test, { after } from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), { split } = require('../src/split.js'), { autoAllow } = require('../src/rules.js'), { Threads } = require('../src/threads.js'), { tidy } = require('../src/history.js'), notes = require('../src/notes.js');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ait-'))), fake = path.resolve('test/fake-ai.mjs'); process.env.FAKE_LOG = path.join(root, 'log');
after(() => fs.rmSync(root, { recursive: true, force: true }));
const sh = (d, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: d, encoding: 'utf8' }).trim(); let n = 0;
function project(git = true) { const d = path.join(root, 'p' + ++n); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'a.txt'), 'one\n'); if (git) { sh(d, 'init', '-q', '-b', 'main'); sh(d, 'add', '.'); sh(d, 'commit', '-qm', 'x'); } return d; }
const make = () => new Threads({ dir: path.join(root, 's' + ++n), bin: () => fake });
async function until(f, what = 'state', ms = 9000) { const e = Date.now() + ms; for (;;) { const v = f(); if (v) return v; if (Date.now() > e) throw new Error('Timed out: ' + what); await new Promise(r => setTimeout(r, 20)); } }
const states = t => t.steps.map(s => s.state).join(), logs = who => fs.readFileSync(process.env.FAKE_LOG, 'utf8').trim().split('\n').map(JSON.parse).filter(x => x.cwd.includes(who));
const settled = t => until(() => !t.steps.some(s => ['next', 'work', 'ask'].includes(s.state)) && (!t.repo || t.result), 'settled ' + states(t));
const read = (d, f) => fs.readFileSync(path.join(d, f), 'utf8');

test('splits a message between AIs', () => {
  const s = (t, l = 'claude') => split(t, l).map(x => `${x.agent}|${x.task}|${x.after}`);
  assert.deepEqual(s('make a 3D file with claude and review it in codex'), ['claude|Make a 3D file|', 'codex|Review it|0']);
  assert.deepEqual(s('make a robot with claude and write the controls with codex, then test it in antigravity'), ['claude|Make a robot|', 'codex|Write the controls|', 'antigravity|Test it|0,1']);
  assert.deepEqual(s('add bread and butter, and jam', 'codex'), ['codex|Add bread and butter, and jam|']);
  assert.deepEqual(s('update claude.md and .codex/config'), ['claude|Update claude.md and .codex/config|']);
  assert.deepEqual(s('ask @codex to fix the bug'), ['codex|Fix the bug|']);
  assert.deepEqual(s('  '), []);
});
test('permission rules', () => {
  const d = project(), out = project(); fs.symlinkSync(out, path.join(d, 'link'));
  const c = (command, o = {}, x = {}) => autoAllow({ kind: 'command', command, paths: [], ...x }, { dir: d, copy: true, turbo: true, ...o }), e = (p, o = {}) => autoAllow({ kind: 'edit', paths: [].concat(p) }, { dir: d, copy: true, turbo: false, ...o });
  for (const x of ['npm test', 'node check.js', `/bin/zsh -lc 'ls -a'`]) assert.equal(c(x), true, x);
  for (const x of ['rm a', 'ls; rm -rf b', 'git push', 'npm publish', 'curl x.com', 'sudo ls', 'find . -delete', '/bin/rm a', `/bin/zsh -lc 'rm a'`, 'x=$(curl y)', 'git reset --hard']) assert.equal(c(x), false, x);
  assert.equal(c('npm test', { turbo: false }), false); assert.equal(c('ls src', { turbo: false }), true); assert.equal(c('cat ../x', { turbo: false }), false); assert.equal(c('cat .env', { turbo: false }), false); assert.equal(c('ls; id', { turbo: false }), false);
  assert.equal(c('npm test', {}, { escape: true }), false); assert.equal(autoAllow({ kind: 'other', paths: [] }, { dir: d, copy: true, turbo: true }), false);
  assert.equal(e('new/x.js'), true); assert.equal(e(path.join(d, 'a.txt')), true); assert.equal(e('x', { copy: false }), false); assert.equal(e([]), false);
  for (const x of ['../x', '/etc/hosts', 'link/a.txt', '.git/config', '.vscode/tasks.json', '.env', d]) assert.equal(e(x), false, x);
});
for (const [ai, word] of [['claude', 'claude'], ['codex', 'codex'], ['antigravity', 'antigravity']]) test(`${ai}: edits, Allow, Decline, follow-up and stop`, async () => {
  const p = project(), T = make(), t = await T.create({ text: `[write b.txt hi] [run node -e 1] [run echo two]`, lead: ai, project: p }), s = t.steps[0];
  await until(() => s.ask); assert.match(s.ask.detail, /node -e 1/); T.answer(t.id, s.id, s.ask.id, false);
  await until(() => /echo two/.test(s.ask?.detail)); T.answer(t.id, s.id, s.ask.id, true); await settled(t);
  const text = s.log.map(l => l.t).join('\n'); assert.match(text, /Declined: node -e 1/); assert.match(text, /Ran: two/); assert.match(text, new RegExp(`(${word}|agy) finished`));
  assert.deepEqual(s.files.map(({ path, add, del }) => ({ path, add, del })), [{ path: 'b.txt', add: 1, del: 0 }]); assert.ok(!fs.existsSync(path.join(p, 'b.txt')), 'project untouched');
  const first = s.session; await T.message(t.id, s.id, '[write c.txt yo]'); await settled(t); await until(() => t.result.files?.length === 2, 'both files'); assert.equal(s.session, first);
  await T.apply(t.id); assert.equal(read(p, 'b.txt'), 'hi\n'); assert.equal(read(p, 'c.txt'), 'yo\n'); assert.equal(sh(p, 'log', '--oneline').split('\n').length, 1);
  await T.message(t.id, s.id, '[hang]'); await until(() => s.log.at(-1).t === 'Hanging'); T.stop(t.id); await until(() => s.state === 'stopped'); T.close();
});
test('Turbo: two AIs at once, then a handoff, in copies', async () => {
  const p = project(); fs.writeFileSync(path.join(p, 'a.txt'), 'one\nunsaved\n'); fs.writeFileSync(path.join(p, 'new.txt'), 'n\n'); const before = sh(p, 'status', '--porcelain');
  const T = make(), t = await T.create({ text: 'with claude [write r.js 1] [sleep 400] [run cat new.txt] and with codex [write c.js 2] [sleep 400] [run cat a.txt], then with antigravity [run cat r.js c.js]', lead: 'claude', turbo: true, project: p });
  await until(() => states(t) === 'work,work,next'); await settled(t); assert.equal(states(t), 'done,done,done');
  const text = t.steps.map(s => s.log.map(l => l.t).join('\n')); assert.match(text[0], /Ran: n/); assert.match(text[1], /unsaved/); assert.match(text[2], /Ran: 1\n2/);
  assert.equal(sh(p, 'status', '--porcelain'), before); const l = logs(t.id.slice(0, 8)); assert.ok(l.every(x => x.sandbox || x.who === 'codex')); assert.equal(new Set(l.map(x => x.cwd)).size, 3); assert.match(l.find(x => x.who === 'agy').prompt, /codex finished/);
  await T.apply(t.id); assert.equal(read(p, 'r.js'), '1\n'); const dirs = t.steps.map(s => s.dir); await T.remove(t.id); assert.ok(dirs.every(d => !fs.existsSync(d))); assert.equal(sh(p, 'worktree', 'list').split('\n').length, 1); T.close();
});
test('Turbo still asks before deleting or leaving the sandbox', async () => {
  const T = make(), t = await T.create({ text: '[run rm a.txt] [escape echo out]', lead: 'claude', turbo: true, project: project() }), s = t.steps[0];
  await until(() => s.ask); assert.match(s.ask.detail, /rm a/); T.answer(t.id, s.id, s.ask.id, false); await until(() => /echo out/.test(s.ask?.detail)); T.answer(t.id, s.id, s.ask.id, false); await settled(t); assert.deepEqual(s.files, []); T.close();
});
test('without Turbo a handoff waits for the user', async () => {
  const T = make(), t = await T.create({ text: 'with claude [sleep 1] then with codex [sleep 1]', lead: 'claude', project: project() });
  await settled(t); assert.equal(states(t), 'done,ready'); T.handoff(t.id, t.steps[1].id, true); await settled(t); assert.equal(states(t), 'done,done');
  await T.message(t.id, t.steps[0].id, 'ask antigravity to [sleep 1]'); assert.equal(t.steps.length, 3); await settled(t); assert.equal(states(t), 'done,done,done'); T.close();
});
test('an AI can ask another AI', async () => {
  const T = make(), t = await T.create({ text: '[passcodex Check it]', lead: 'claude', project: project() }); await settled(t);
  assert.equal(states(t), 'done,ready'); assert.equal(t.steps[1].from, 'claude'); assert.ok(!t.steps[0].log.some(l => /HANDOFF/.test(l.t))); T.handoff(t.id, t.steps[1].id, false); await settled(t); assert.equal(states(t), 'done,skipped'); T.close();
});
test('AIs with a planned part cannot pass work around', async () => {
  const T = make(), t = await T.create({ text: 'with claude [passcodex More] and with codex [sleep 1]', lead: 'claude', turbo: true, project: project() }); await settled(t); assert.equal(t.steps.length, 2); assert.match(t.steps[0].log.at(-1).t, /Not passed on/);
  const u = await T.create({ text: '[passcodex Do this [passcodex x]]', lead: 'claude', turbo: true, project: project() }); await settled(u); await until(() => u.steps.length === 2 && u.steps[1].state === 'done'); assert.equal(u.steps.length, 2); T.close();
});
test('a part that waits on conflicting work gets both versions', async () => {
  const T = make(), t = await T.create({ text: 'with claude [write a.txt x] and with codex [write a.txt y] then with antigravity [sleep 1]', lead: 'claude', turbo: true, project: project() }); await until(() => states(t) === 'done,done,done' && t.result?.files); assert.deepEqual(t.steps[2].marks, ['a.txt']); assert.ok(!t.result.conflicts); T.close();
});
test('the same line changed twice is reported, not lost', async () => {
  const p = project(), T = make(), t = await T.create({ text: 'with claude [write a.txt x] and with codex [write a.txt y]', lead: 'claude', turbo: true, project: p }); await settled(t);
  assert.deepEqual(t.result.conflicts, ['a.txt']); await assert.rejects(T.apply(t.id), /no finished changes/);
  T.resolve(t.id); await until(() => t.steps[2]?.state === 'done' && t.result.files); assert.ok(!/WITHOUT/.test(t.steps[2].reply)); await T.apply(t.id); assert.equal(read(p, 'a.txt'), 'both\n'); T.close();
});
test('adding changes never overwrites newer edits', async () => {
  const p = project(), T = make(), t = await T.create({ text: '[write a.txt ai] [write z.txt z]', lead: 'claude', project: p }); await settled(t); fs.writeFileSync(path.join(p, 'a.txt'), 'mine\n');
  await assert.rejects(T.apply(t.id), /Nothing was changed/); assert.equal(read(p, 'a.txt'), 'mine\n'); assert.ok(!fs.existsSync(path.join(p, 'z.txt'))); await T.discard(t.id); assert.equal(read(p, 'a.txt'), 'mine\n');
  await T.message(t.id, t.steps[0].id, '[write q.txt q]'); await until(() => t.steps[0].state === 'done' && t.result.files); assert.deepEqual(t.result.files.map(f => f.path), ['q.txt']); T.close();
});
test('no Git: one at a time, edits ask first', async () => {
  const p = project(false), T = make(), t = await T.create({ text: 'with claude [write b.txt b] and with codex [sleep 1]', lead: 'claude', project: p }); await until(() => t.steps[0].ask); assert.equal(states(t), 'ask,next');
  T.answer(t.id, t.steps[0].id, t.steps[0].ask.id, true); await settled(t); assert.equal(read(p, 'b.txt'), 'b\n'); assert.equal(states(t), 'done,ready'); T.close();
});
test('a subfolder of a repository works', async () => {
  const p = project(), d = path.join(p, 'sub'); fs.mkdirSync(d); const T = make(), t = await T.create({ text: '[write b.txt b]', lead: 'claude', project: d }); await settled(t); await T.apply(t.id); assert.equal(read(d, 'b.txt'), 'b\n'); T.close();
});
test('failures are explained and threads survive a restart', async () => {
  const p = project(), T = make(), t = await T.create({ text: 'with claude [die] then with codex [sleep 1]', lead: 'claude', turbo: true, project: p }); await settled(t); assert.equal(states(t), 'failed,ready'); assert.match(t.steps[0].log.at(-1).t, /Not signed in/);
  await T.message(t.id, t.steps[0].id, '[hang]'); await until(() => t.steps[0].log.at(-1).t === 'Hanging'); T.close(); const T2 = new Threads({ dir: T.dir, bin: () => fake }), u = T2.get(t.id); assert.equal(u.steps[0].state, 'stopped'); assert.equal(u.title, t.title); T2.close();
  await assert.rejects(new Threads({ dir: T.dir, bin: () => null }).create({ text: 'x', lead: 'claude', project: p }), /not found/);
});
test('titles are cleaned', () => assert.equal(tidy('<ide_opened_file>x</ide_opened_file> Fix <b> it\n now'), 'Fix it now'));
function comment(p, words) {
  const d = path.join(p, '.blend-comments'), note = path.join(d, 'c.md'), image = path.join(d, 'c.png'); fs.mkdirSync(d); fs.writeFileSync(path.join(d, '.gitignore'), '*\n'); fs.writeFileSync(image, 'png');
  fs.writeFileSync(note, `# Comment on a Blender model\n\n${words}\n\n## Where\n\n- File: ${p}/art/robot.blend\n- Mesh shown: base mesh\n- Screenshot of the boxed area: ${image}\n`); return notes.read(note, image);
}
test('a Blend Viewer comment is read, and its paths fit the copy', () => {
  const p = project(), n = comment(p, 'Fix this.\nMake it red'); assert.equal(n.comment, 'Fix this.\nMake it red'); assert.equal(n.name, 'robot.blend');
  const d = notes.describe([n], p); assert.match(d, /- File: art\/robot\.blend/); assert.match(d, /picture of the boxed area is attached/); assert.ok(!d.includes(p)); fs.rmSync(n.image); assert.match(notes.describe([n], p), /not available/); assert.deepEqual(notes.pictures([n]), []);
});
test('an Image Comment note is read, and a picture that is too large is left out', () => {
  const p = project(), n = comment(p, 'x'), png = (w, h) => { const b = Buffer.alloc(40); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); fs.writeFileSync(n.image, b); };
  fs.writeFileSync(n.note, `# Comment on an image\n\nWrong red\n\n## Where\n\n- Image: ${p}/ui/page.png\n- Image size: 800 × 600 pixels\n- Picture of the boxed area: ${n.image}\n`);
  const m = notes.read(n.note, n.image); assert.equal(m.comment, 'Wrong red'); assert.equal(m.name, 'page.png'); png(800, 600); assert.equal(notes.pictures([m]).length, 1); assert.match(notes.describe([m], p), /- Image: ui\/page\.png/); assert.match(notes.describe([m], p), /is attached/);
  png(9000, 10); assert.match(notes.describe([m], p), /not available/); fs.writeFileSync(n.image, Buffer.alloc(4e6)); assert.equal(notes.pictures([m]).length, 0);
});
test('every AI gets the comment and its picture, once', async () => {
  const p = project(), n = comment(p, 'x'), T = make(), t = await T.create({ text: 'with claude [sleep 1] and with codex [sleep 1] and with antigravity [sleep 1]', lead: 'claude', turbo: true, project: p, attach: [n] }); await settled(t);
  let l = logs(t.id.slice(0, 8)); assert.deepEqual(l.map(x => x.images), [1, 1, 1]); assert.ok(l.every(x => /art\/robot\.blend/.test(x.prompt) && !x.prompt.includes(p))); assert.deepEqual(t.clips, ['robot.blend']);
  await T.message(t.id, t.steps[0].id, 'thanks'); await settled(t); l = logs(t.id.slice(0, 8)); assert.equal(l.at(-1).images, 0);
  await T.message(t.id, t.steps[0].id, 'and this', [n]); await settled(t); l = logs(t.id.slice(0, 8)); assert.equal(l.at(-1).images, 1); assert.equal(l.at(-1).who, 'claude'); T.close();
});
for (const git of [true, false]) test(`a helper reports back to the AI that asked${git ? '' : ', without Git'}`, async () => {
  const p = project(git), T = make(), t = await T.create({ text: '[write mine.txt x] [passcodex write its.txt]', lead: 'claude', turbo: true, project: p });
  await until(() => t.steps[0].log.at(-1)?.t === 'claude checked it' && t.steps[0].state === 'done'); await settled(t); assert.equal(states(t), 'done,done');
  assert.ok(t.steps[0].log.some(e => e.k === 'back' && e.t === 'Codex reported back')); if (git) { assert.deepEqual(t.steps[0].files.map(f => f.path), ['mine.txt']); assert.ok(t.result.commit); } T.close();
});
test('without Turbo the helper needs an OK, and skipping it does not call the lead again', async () => {
  const T = make(), t = await T.create({ text: '[passcodex Check it]', lead: 'claude', project: project() }); await settled(t); assert.equal(states(t), 'done,ready'); T.handoff(t.id, t.steps[1].id, true);
  await until(() => t.steps[0].log.at(-1).t === 'claude checked it'); await settled(t); const u = await T.create({ text: '[passcodex Check it]', lead: 'claude', project: project() }); await settled(u); T.handoff(u.id, u.steps[1].id, false); await settled(u); assert.ok(!u.steps[0].log.some(e => e.k === 'back')); T.close();
});
test('a helper that fails is reported too', async () => {
  const T = make(); const run = T.runTurn; T.runTurn = (o, on) => run(o.agent === 'codex' ? { ...o, prompt: '[die]' } : o, on);
  const t = await T.create({ text: '[passcodex Check it]', lead: 'claude', turbo: true, project: project() }); await until(() => t.steps[0].log.some(e => e.k === 'back')); await settled(t); assert.equal(states(t), 'done,failed'); assert.ok(t.steps[0].log.some(e => e.t === 'Codex could not finish')); T.close();
});

const lists = require('../src/models.js'), S = require('../src/split.js'); let cat; const cats = async () => cat ||= Object.fromEntries(await Promise.all(['claude', 'codex', 'antigravity'].map(async a => [a, await lists.list(a, fake)])));
test('each AI tells which models it has', async () => {
  const c = await cats(); assert.deepEqual(c.claude.models.map(m => m.id), ['opus', 'haiku']); assert.deepEqual(c.claude.models[1].efforts, []); assert.deepEqual(c.codex.efforts, ['low', 'high']); assert.deepEqual(c.antigravity.models, [{ id: 'gemini-helium', name: 'Gemini Helium', efforts: ['low', 'high'] }, { id: 'gemini-plain', name: 'Gemini Plain', efforts: [] }]);
  assert.equal(await lists.list('claude', '/usr/bin/true'), null); assert.equal(await lists.list('codex', '/nope'), null);
});
test('models and effort can be typed', async () => {
  const c = await cats(), s = t => S.split(t, 'claude', c).map(p => [p.agent, p.task, p.model, p.effort].map(x => x || '').join('|'));
  assert.deepEqual(s('make a menu with Claude Opus high and review it in Codex low'), ['claude|Make a menu|opus|high', 'codex|Review it||low']); assert.deepEqual(s('make a menu with opus high'), ['claude|Make a menu|opus|high']);
  assert.deepEqual(s('with claude low poly trees'), ['claude|Low poly trees||']); assert.deepEqual(s('ask codex 6-luna at high effort to fix it'), ['codex|Fix it|gpt-6-luna|high']); assert.deepEqual(s('make it with antigravity (helium low)'), ['antigravity|Make it|gemini-helium|low']);
  assert.deepEqual(s('use claude opus high make a menu'), ['claude|Make a menu|opus|high']); assert.deepEqual(s('with claude opus high quality trees'), ['claude|High quality trees|opus|']);
  assert.deepEqual(s('a poem with haiku feelings'), ['claude|A poem with haiku feelings||']); assert.deepEqual(s('with codex sol, then with claude opus 5.5'), ['codex|Help with this request|gpt-6.2-sol|', 'claude|Help with this request|opus|']); assert.equal(S.split('use claude opus high to x', 'claude')[0].model, undefined);
  assert.match(S.choose({ model: 'haiku', effort: 'high' }, null, c.claude).problem, /no high effort/); assert.deepEqual(S.choose({}, { model: 'gone', effort: 'low' }, c.claude), { model: null, effort: 'low' }); assert.deepEqual(S.choose({}, { model: 'haiku', effort: 'low' }, c.claude), { model: 'haiku', effort: null });
});
test('the chosen model reaches each AI, and stays for follow-ups', async () => {
  const p = project(), T = new Threads({ dir: path.join(root, 's' + ++n), bin: () => fake, models: cats }), picks = { codex: { model: 'gpt-6-luna', effort: 'low' }, antigravity: { model: 'gemini-helium', effort: 'high' } }, go = (text, o) => T.create({ text, lead: 'claude', turbo: true, project: p, picks, ...o });
  const seen = t => logs(t.id.slice(0, 8)).map(x => [x.who, x.model || null, x.effort || null].join()), t = await go('with claude opus high [sleep 1] and with codex [sleep 1] and with antigravity [sleep 1]'); await settled(t); assert.deepEqual(seen(t).sort(), ['agy,gemini-helium,high', 'claude,opus,high', 'codex,gpt-6-luna,low']);
  await T.message(t.id, t.steps[0].id, 'more'); await settled(t); assert.equal(seen(t).at(-1), 'claude,opus,high'); await T.message(t.id, t.steps[0].id, 'ask codex sol to go on'); await settled(t); assert.equal(seen(t).at(-1), 'codex,gpt-6.2-sol,low'); assert.equal(logs(t.id.slice(0, 8)).at(-1).prompt, 'Go on'); assert.ok(t.steps[1].log.some(e => e.k === 'you' && e.t === 'ask codex sol to go on'));
  T.pick(t.id, t.steps[0].id, { model: 'haiku' }); await T.message(t.id, t.steps[0].id, 'again'); await settled(t); assert.equal(seen(t).at(-1), 'claude,haiku,'); await assert.rejects(go('with claude haiku high'), /no high effort/);
  const u = await go('[passcodex Check it]'); await until(() => u.steps[0].log.some(e => e.k === 'back')); await settled(u); assert.deepEqual(seen(u), ['claude,,', 'codex,gpt-6-luna,low', 'claude,,']); T.close();
});
