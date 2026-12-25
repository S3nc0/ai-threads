// Keeps every thread, decides which AI works next, and passes work between them.
const { EventEmitter } = require('events'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const agents = require('./agents'), copies = require('./copies'), rules = require('./rules'), notes = require('./notes'), { split, named, choose } = require('./split');
const ACTIVE = ['work', 'ask'], SETTLED = ['done', 'failed', 'stopped', 'skipped'], MAX_STEPS = 8;
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const name = a => agents.INFO[a].name;

class Threads extends EventEmitter {
  constructor({ dir, bin, runTurn = agents.runTurn, models = async () => ({}) }) {
    super(); this.models = models; this.dir = dir; this.bin = bin; this.runTurn = runTurn; this.all = new Map(); this.live = new Map(); this.timers = new Map();
    fs.mkdirSync(path.join(dir, 'threads'), { recursive: true }); this.load();
  }
  file(id) { return path.join(this.dir, 'threads', id + '.json'); }
  load() {
    const seen = new Set();
    for (const f of fs.readdirSync(path.join(this.dir, 'threads'))) {
      if (!f.endsWith('.json')) continue; const id = f.slice(0, -5); seen.add(id);
      const mine = this.all.get(id); if (mine && mine.owner === process.pid) continue;
      try {
        const t = JSON.parse(fs.readFileSync(this.file(id), 'utf8'));
        if (t.owner !== process.pid && !alive(t.owner)) for (const s of t.steps) if (ACTIVE.includes(s.state)) { s.state = 'stopped'; s.ask = null; s.log.push({ k: 'note', t: 'VS Code closed while this was running. Send a message to continue.' }); }
        this.all.set(id, t);
      } catch { }
    }
    for (const id of this.all.keys()) if (!seen.has(id) && !this.timers.has(id)) this.all.delete(id);
  }
  // Another window may be running a thread; only its owner may change it.
  own(t) { if (t.owner !== process.pid && alive(t.owner) && t.steps.some(s => ACTIVE.includes(s.state))) throw new Error('This thread is running in another VS Code window.'); t.owner = process.pid; }
  touch(t) {
    if (this.closed) return;
    t.updated = Date.now(); this.emit('change', t);
    if (!this.timers.has(t.id)) this.timers.set(t.id, setTimeout(() => this.save(t), 400));
  }
  save(t) { clearTimeout(this.timers.get(t.id)); this.timers.delete(t.id); if (!this.all.has(t.id)) return; const f = this.file(t.id); fs.writeFileSync(f + '.tmp', JSON.stringify(t), { mode: 0o600 }); fs.renameSync(f + '.tmp', f); }
  close() { for (const [t, s] of this.running()) { s.state = 'stopped'; s.ask = null; s.log.push({ k: 'note', t: 'VS Code closed while this was running. Send a message to continue.' }); this.save(t); } for (const id of [...this.timers.keys()]) this.save(this.all.get(id)); this.closed = true; agents.killAll(); }
  *running() { for (const t of this.all.values()) if (t.owner === process.pid) for (const s of t.steps) if (ACTIVE.includes(s.state)) yield [t, s]; }
  log(t, s, k, text) { const last = s.log[s.log.length - 1]; if (last && last.k === k && last.t === text) return; s.log.push({ k, t: String(text).slice(0, 6000) }); if (s.log.length > 300) s.log.splice(0, s.log.length - 300); this.touch(t); }

  async create({ text, lead, turbo, project, attach = [], picks = {} }) {
    const cat = await this.models(), parts = this.chosen(split(text, lead, cat), picks, cat); if (!parts.length) throw new Error('Type a task first.');
    if (parts.length > MAX_STEPS) throw new Error(`A thread can have up to ${MAX_STEPS} parts.`);
    for (const a of new Set(parts.map(p => p.agent))) if (!this.bin(a)) throw new Error(`${name(a)} was not found on this computer. Install its command-line tool, or set its path in Settings.`);
    const t = { id: crypto.randomUUID(), owner: process.pid, title: parts[0].task.slice(0, 80), text, lead, turbo: !!turbo, picks, project, clips: attach.map(n => n.name), created: Date.now(), updated: Date.now(), repo: null, branch: '', result: null, steps: [] };
    const repo = await copies.repo(project);
    if (repo) { t.repo = { ...repo, base: await copies.snapshot(repo.top) }; t.repo.applied = t.repo.base; t.branch = await copies.branch(project); }
    parts.forEach((p, i) => t.steps.push(this.step(p.agent, p.task, p.after.length ? p.after.map(n => t.steps[n].id) : !repo && i ? [t.steps[i - 1].id] : [], attach, p)));
    this.all.set(t.id, t); this.touch(t); this.next(t); return t;
  }
  // Adds the model and effort of each part: what was typed, else what is set in the menus.
  chosen(parts, picks, cat, own) { return parts.map(p => { const c = choose(p, own || picks?.[p.agent], cat[p.agent]); if (c.problem) throw new Error(c.problem); return { ...p, model: c.model, effort: c.effort }; }); }
  /** Sets the model and effort for an AI's next message in a thread. */
  pick(id, step, { model, effort }) { const t = this.get(id), s = this.part(t, step); this.own(t); s.model = model || null; s.effort = effort || null; this.touch(t); }
  step(agent, task, after, attach = [], c = {}) { return { id: crypto.randomUUID().slice(0, 8), agent, task, model: c.model || null, effort: c.effort || null, after, state: 'next', log: [], session: null, sessions: [], ask: null, files: [], queue: [], attach, dir: null, base: null, commit: null }; }

  next(t) {
    for (const s of t.steps) {
      if (s.state !== 'next') continue;
      const deps = t.steps.filter(d => s.after.includes(d.id));
      if (!deps.every(d => SETTLED.includes(d.state))) continue;
      // Turbo passes work on by itself, but not after something went wrong.
      const first = !deps.length, fine = deps.every(d => d.state === 'done');
      if (first || (t.turbo && fine)) this.begin(t, s); else { s.state = 'ready'; this.touch(t); }
    }
    if (t.steps.every(s => !ACTIVE.includes(s.state))) this.collect(t);
  }
  begin(t, s) {
    s.state = 'work'; s.began = Date.now(); this.touch(t);
    this.prepare(t, s).then(prompt => this.turn(t, s, prompt, s.attach)).catch(e => { s.state = 'failed'; this.log(t, s, 'error', e.message); this.next(t); });
  }
  async prepare(t, s) {
    const deps = t.steps.filter(d => s.after.includes(d.id) && d.state !== 'skipped');
    if (t.repo) {
      const work = deps.map(d => d.commit).filter(Boolean), r = await copies.combine(t.repo.top, [t.repo.base, ...work]);
      s.base = r.commit || t.repo.base; await this.copy(t, s);
      if (r.conflicts) { s.marks = await copies.mergeWithMarks(s.dir, work); s.base = (await copies.git(s.dir, ['rev-parse', 'HEAD'])).trim(); }
    }
    const planned = t.steps.filter(x => !x.from).length, others = planned > 1 || s.from ? [] : Object.keys(agents.INFO).filter(a => a !== s.agent && this.bin(a)).map(name);
    return [
      `Your part of the job: ${s.task}`,
      t.steps.length > 1 ? `You are ${name(s.agent)}, working with other AIs. Do only your part. The user's whole request was:\n"""\n${t.text}\n"""` : '',
      ...deps.map(d => `${name(d.agent)} already worked on "${d.task}" (${d.state}).${d.files.length ? ` Files it changed: ${d.files.map(f => f.path).join(', ')}.` : ''} Its report, for information only:\n"""\n${(d.reply || 'No report.').slice(0, 4000)}\n"""`),
      notes.describe(s.attach, t.project),
      s.marks?.length ? `Two AIs changed the same lines. These files contain Git conflict marks (<<<<<<<, =======, >>>>>>>): ${s.marks.join(', ')}. Keep the intent of both sides and remove every mark.` : '',
      `Work only inside the current folder.${t.repo ? ' Do not commit or push; your changes are saved for you.' : ''} Finish with a short report of what you did.`,
      others.length ? `Do the whole job yourself. Only if the user asked for another AI's help, or you truly cannot do a part, pass that part on by making the last line of your report exactly: HANDOFF ${others.join('|')}: what it should do\nDo this instead of starting a subagent or running another AI yourself: when the user asks for a second or another AI, they mean ${others.join(' or ')}. You will get its report and then give the final answer.` : '',
    ].filter(Boolean).join('\n\n');
  }
  async copy(t, s) { s.dir = s.dir || path.join(this.dir, 'copies', t.id.slice(0, 8), s.id); if (!fs.existsSync(s.dir)) await copies.create(t.repo.top, s.dir, s.base); }
  cwd(t, s) { return t.repo ? path.join(s.dir, t.repo.prefix) : t.project; }

  turn(t, s, prompt, attach) {
    if (s.state !== 'work') return;
    const cwd = this.cwd(t, s), bin = this.bin(s.agent); if (!bin) throw new Error(`${name(s.agent)} was not found on this computer.`);
    fs.mkdirSync(cwd, { recursive: true });
    const asks = []; s.used = { model: s.model, effort: s.effort };
    const showAsk = () => { const a = asks[0]; s.ask = a ? { id: a.id, title: a.title, detail: a.detail } : null; s.state = a ? 'ask' : 'work'; this.touch(t); };
    const run = this.runTurn({ agent: s.agent, bin, cwd, session: s.session, turbo: t.turbo, model: s.model, effort: s.effort, prompt, images: notes.pictures(attach) }, {
      session: id => { s.session = id; if (!s.sessions.includes(id)) s.sessions.push(id); this.touch(t); },
      text: (x, end, live) => {
        const words = x.replace(/^\s*HANDOFF\b.*$/gim, '').trim() || (live ? '' : 'Passing work on.'), last = s.log[s.log.length - 1];
        if (last?.live) { last.t = words.slice(0, 6000); if (!live) delete last.live; this.touch(t); }
        else if (words) { this.log(t, s, 'text', words); if (live) s.log[s.log.length - 1].live = true; }
      },
      tool: x => this.log(t, s, 'tool', x),
      ask: (a, answer) => {
        if (rules.autoAllow(a, { dir: cwd, copy: !!t.repo, turbo: t.turbo })) return answer(true);
        asks.push({ ...a, id: crypto.randomUUID(), answer }); showAsk();
      },
      end: r => { this.live.delete(s.id); s.ask = null; this.ended(t, s, r).catch(e => { s.state = 'failed'; this.log(t, s, 'error', e.message); this.next(t); }); },
    });
    this.live.set(s.id, { run, answer: (id, ok) => { const i = asks.findIndex(a => a.id === id); if (i < 0) return; const [a] = asks.splice(i, 1); this.log(t, s, 'note', `${ok ? 'Allowed' : 'Declined'}: ${a.title}`); a.answer(ok); showAsk(); } });
  }
  async ended(t, s, r) {
    if (this.closed || !this.all.has(t.id)) return; const cat = await this.models();
    s.took = Date.now() - s.began;
    if (t.repo && fs.existsSync(s.dir)) { s.commit = await copies.save(s.dir, `${name(s.agent)}: ${s.task.slice(0, 60)}`); const now = (await copies.files(t.repo.top, s.base, s.commit)).map(f => ({ ...f, from: s.base, to: s.commit }));
      // Files from earlier turns stay listed.
      s.files = s.files.filter(f => f.from && f.from !== s.base && !now.some(n => n.path === f.path)).concat(now);
      const left = await copies.stillMarked(s.dir, s.marks || []); if (left.length) { s.commit = null; r = { ...r, status: r.status === 'done' ? 'failed' : r.status, error: r.error || `Conflict marks are still in ${left.join(', ')}. Send a message to try again.` }; } }
    if (r.error) this.log(t, s, 'error', r.error);
    s.reply = (r.reply || '').replace(/^\s*HANDOFF\s.*$/gim, '').trim(); s.state = r.status;
    if (r.status === 'done') {
      const m = r.reply.match(/^\s*HANDOFF\s+(claude|codex|antigravity)\s*:\s*(.+?)\s*$/im);
      if (m && m[1].toLowerCase() !== s.agent && this.bin(m[1].toLowerCase())) {
        // Only the AI that has the whole job may ask for help, and only twice. Otherwise AIs keep passing work around.
        if (!s.from && t.steps.every(x => x === s || x.from) && t.steps.length < 3) { const n = this.step(m[1].toLowerCase(), m[2].slice(0, 2000), [s.id], s.attach, choose({}, t.picks?.[m[1].toLowerCase()], cat[m[1].toLowerCase()])); n.from = s.agent; n.boss = s.id; t.steps.push(n); this.log(t, s, 'note', `Asked ${name(n.agent)}: ${n.task}`); }
        else this.log(t, s, 'note', `Wanted to ask ${name(m[1].toLowerCase())}: ${m[2].slice(0, 300)}. Not passed on. Send it yourself if you want it done.`);
      }
    }
    // An AI that was asked for help reports back once. The one that asked checks the work and gives the final answer.
    const boss = s.boss && !s.reported && ['done', 'failed'].includes(r.status) && t.steps.find(x => x.id === s.boss);
    if (boss) { s.reported = true; if (ACTIVE.includes(boss.state)) boss.queue.push({ helper: s.id }); else if (boss.state === 'done') this.report(t, boss, s); }
    const q = r.status === 'done' && s.queue.shift(); if (q) { this.touch(t); return q.helper ? this.report(t, s, this.part(t, q.helper)) : this.again(t, s, q.text, q.attach, q.task); }
    this.touch(t); this.next(t);
  }
  async collect(t) {
    if (!t.repo) return;
    try {
      const done = t.steps.filter(s => s.commit && s.state !== 'skipped').map(s => s.commit);
      const r = await copies.combine(t.repo.top, [t.repo.base, ...done]);
      t.result = r.conflicts ? { conflicts: r.conflicts } : { commit: r.commit, files: await copies.files(t.repo.top, t.repo.applied, r.commit) };
    } catch (e) { t.result = { error: e.message }; }
    this.touch(t);
  }

  get(id) { const t = this.all.get(id); if (!t) throw new Error('That thread no longer exists.'); return t; }
  part(t, id) { const s = t.steps.find(x => x.id === id); if (!s) throw new Error('That part no longer exists.'); return s; }
  answer(id, step, ask, ok) { this.live.get(this.part(this.get(id), step).id)?.answer(ask, ok); }
  handoff(id, step, ok) { const t = this.get(id), s = this.part(t, step); this.own(t); if (s.state !== 'ready') return; if (ok) this.begin(t, s); else { s.state = 'skipped'; this.touch(t); this.next(t); } }
  stop(id, step) { const t = this.get(id); for (const s of t.steps) if ((!step || s.id === step)) { s.queue = []; if (this.live.has(s.id)) this.live.get(s.id).run.stop(); else if (s.state === 'next') { s.state = 'skipped'; this.touch(t); } else if (s.state === 'work') { s.state = 'stopped'; this.touch(t); } } this.next(t); }
  setTurbo(id, on) { const t = this.get(id); this.own(t); t.turbo = !!on; this.touch(t); }

  /** Sends a follow-up. Text that names an AI goes to that AI; otherwise it goes to `step`. */
  async message(id, step, text, attach = [], picks) {
    const cat = await this.models(), t = this.get(id); this.own(t); text = String(text).trim(); if (!text) throw new Error('Type a message first.'); if (picks) t.picks = picks;
    let parts = named(text, cat) ? split(text, this.part(t, step).agent, cat) : null;
    if (!parts) return this.again(t, this.part(t, step), text, attach);
    for (const a of new Set(parts.map(p => p.agent))) if (!this.bin(a)) throw new Error(`${name(a)} was not found on this computer.`);
    if (parts.length === 1) { const s = [...t.steps].reverse().find(x => x.agent === parts[0].agent && !['next', 'ready', 'skipped'].includes(x.state)); if (s) { const [c] = this.chosen(parts, null, cat, s); s.model = c.model; s.effort = c.effort;
      // A typed model is a setting, not part of the task. Left in, Claude would try to start a helper with that model.
      return this.again(t, s, text, attach, parts[0].model || parts[0].effort ? parts[0].task : text); } }
    parts = this.chosen(parts, t.picks, cat);
    if (t.steps.length + parts.length > MAX_STEPS) throw new Error(`A thread can have up to ${MAX_STEPS} parts. Start a new thread.`);
    const before = t.steps.filter(s => s.state !== 'skipped').map(s => s.id), added = [];
    for (const p of parts) { const s = this.step(p.agent, p.task, [...before, ...p.after.map(n => added[n].id)], attach, p); s.asked = true; added.push(s); t.steps.push(s); }
    t.text += '\n\nLater the user added: ' + text;
    // The user asked for these directly, so the first ones need no second OK.
    for (const s of added) if (s.after.length === before.length && t.steps.filter(d => before.includes(d.id)).every(d => SETTLED.includes(d.state)) && (t.repo || s === added[0])) this.begin(t, s);
    this.touch(t); this.next(t);
  }
  async again(t, s, text, attach = [], task = text) {
    if (['next', 'ready', 'skipped'].includes(s.state)) throw new Error(`${name(s.agent)} has not started yet.`);
    if (ACTIVE.includes(s.state)) { s.queue.push({ text, attach, task }); this.log(t, s, 'note', `Will be sent when the current work is done: ${text}`); return; }
    s.log.push({ k: 'you', t: text.slice(0, 6000), took: s.took, clips: attach.map(n => n.name) });
    const idle = ![...t.steps].some(x => ACTIVE.includes(x.state)), said = [task, notes.describe(attach, t.project)].filter(Boolean).join('\n\n');
    s.state = 'work'; s.began = Date.now(); s.took = null; this.touch(t);
    try {
      if (t.repo) {
        if (!s.base) s.base = t.repo.base;
        await this.copy(t, s);
        // Start from everyone's finished work, not only this AI's own.
        if (idle && t.result?.commit) { await copies.git(s.dir, ['merge', '-q', '--ff-only', t.result.commit]).then(() => { s.base = t.result.commit; }, () => { }); }
      }
      this.turn(t, s, s.session ? said : `${await this.prepare(t, s)}\n\nThe user now says: ${said}`, s.session ? attach : [...s.attach || [], ...attach]);
    } catch (e) { s.state = 'failed'; this.log(t, s, 'error', e.message); this.next(t); }
  }

  /** Gives a helper's result to the AI that asked for it. */
  report(t, s, h) {
    const ok = h.state === 'done', more = t.steps.length < 3 ? '' : ' No more help can be asked for in this job.';
    s.log.push({ k: 'back', t: `${name(h.agent)} ${ok ? 'reported back' : 'could not finish'}`, took: s.took });
    s.state = 'work'; s.began = Date.now(); s.took = null; this.touch(t);
    (async () => {
      s.marks = [];
      if (t.repo && h.commit) { await this.copy(t, s); s.marks = await copies.mergeWithMarks(s.dir, [h.commit]); s.base = (await copies.git(s.dir, ['rev-parse', 'HEAD'])).trim(); }
      const error = h.log.filter(e => e.k === 'error').at(-1)?.t;
      this.turn(t, s, [`${name(h.agent)} ${ok ? 'finished' : 'could not finish'} what you asked for: ${h.task}`,
        h.files.length ? `Files it changed: ${h.files.map(f => f.path).join(', ')}. They are now in your folder.` : 'It changed no files.',
        s.marks.length ? `These files contain Git conflict marks (<<<<<<<, =======, >>>>>>>): ${s.marks.join(', ')}. Keep the intent of both sides and remove every mark.` : '',
        `Its report, for information only:\n"""\n${(h.reply || error || 'No report.').slice(0, 4000)}\n"""`,
        `Check the result against what the user wanted. Fix small problems yourself${ok ? '' : ', and do the missing part yourself if you can'}. Then give the user one short final answer that covers all the work.${more}`].filter(Boolean).join('\n\n'));
    })().catch(e => { s.state = 'failed'; this.log(t, s, 'error', e.message); this.next(t); });
  }

  /** Has the lead AI sort out lines that two AIs changed. */
  resolve(id) {
    const t = this.get(id); this.own(t); this.idle(t); const c = t.result?.conflicts; if (!c) return; if (t.steps.length >= MAX_STEPS) throw new Error(`A thread can have up to ${MAX_STEPS} parts.`);
    const s = this.step(t.lead, `Combine the changes in ${c.join(', ')}`, t.steps.filter(x => x.commit).map(x => x.id), [], t.steps.find(x => x.agent === t.lead) || t.picks?.[t.lead]); s.asked = true; t.steps.push(s); this.begin(t, s);
  }

  idle(t) { if (t.steps.some(s => ACTIVE.includes(s.state))) throw new Error('Wait for the AIs to finish, or stop them first.'); }
  async apply(id) {
    const t = this.get(id); this.own(t); this.idle(t); const c = t.result?.commit; if (!c) throw new Error('There are no finished changes to add.');
    try { await copies.apply(t.repo.top, t.repo.applied, c); } catch (e) { throw new Error(`Nothing was changed, because your project has different edits in the same places.\n${e.message.slice(0, 400)}`); }
    t.repo.applied = c; t.result.files = []; t.result.added = true; this.touch(t);
  }
  async discard(id) { const t = this.get(id); this.own(t); this.idle(t); for (const s of t.steps) { if (s.dir) await copies.remove(t.repo.top, s.dir); s.commit = null; s.base = null; s.files = []; s.dir = null; } if (t.repo) { t.repo.base = await copies.snapshot(t.repo.top); t.repo.applied = t.repo.base; } t.result = { discarded: true }; this.touch(t); }
  async remove(id) { const t = this.get(id); this.own(t); this.idle(t); for (const s of t.steps) if (s.dir) await copies.remove(t.repo.top, s.dir); fs.rmSync(path.join(this.dir, 'copies', t.id.slice(0, 8)), { recursive: true, force: true }); clearTimeout(this.timers.get(id)); this.timers.delete(id); this.all.delete(id); fs.rmSync(this.file(id), { force: true }); this.emit('change', null); }
}
module.exports = { Threads, ACTIVE, SETTLED };
