let filled = null, wide = false, S = null, T = null, draft = null, lastId, atEnd = true;
const cols = new Map(), opened = new Map(), WORD = { next: 'Waiting', ready: 'Needs your OK', work: 'Working', ask: 'Approval', done: 'Done', failed: 'Failed', stopped: 'Stopped', skipped: 'Skipped' };
const post = (type, o) => { $('error').textContent = ''; vs.postMessage({ type, thread: T?.id, ...o }); };
$('turbo').append(icon('bolt'), 'Turbo'); $('send').append(icon('up'));
const inline = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\([^)\s]*\)?/g;
// Bold, code and links. Links to files in the copies are long, so only their names are shown.
function rich(e, text) { let at = 0; for (const m of text.matchAll(inline)) { e.append(text.slice(at, m.index), m[1] ? el('code', '', m[1]) : m[2] ? el('strong', '', m[2]) : m[3].replace(/`/g, '')); at = m.index + m[0].length; } e.append(text.slice(at)); return e; }
function blocks(text) {
  const out = []; let code = null, para = null;
  for (const l of text.split('\n')) {
    if (/^\s*```/.test(l)) { if (code) code = null; else { out.push(code = el('pre')); } para = null; continue; }
    if (code) { code.append(l + '\n'); continue; }
    const b = l.match(/^(\s*)(?:[-*•]|(\d+[.)]))\s+(.*)/), h = l.match(/^#{1,6}\s+(.*)/);
    if (!l.trim()) para = null; else if (b) { const p = el('div', 'item'); p.dataset.mark = b[2] || '•'; out.push(rich(p, b[3])); para = null; } else if (h) { out.push(rich(el('div', 'heading'), h[1])); para = null; }
    else if (para) { para.append('\n'); rich(para, l.trim()); } else out.push(para = rich(el('div', 'para'), l));
  }
  return out;
}
const brief = text => text.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/^\s*(#{1,6}|[-*•])\s+/gm, '').replace(/\s+/g, ' ').trim();
const took = ms => { const s = Math.max(1, Math.round(ms / 1000)); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`; };
const busy = s => ['work', 'ask'].includes(s.state), routine = e => e.k === 'tool' || e.k === 'note' && /^(Allowed|Declined): /.test(e.t);
function counts(f) { const s = el('span', 'counts'); if (f.add === null) s.append(el('span', 'dim', 'file')); else { s.append(el('span', 'plus', `+${f.add}`)); if (f.del) s.append(' ', el('span', 'minus', `−${f.del}`)); } return s; }
function fileChip(f, step) { const b = button('', 'file', () => post('changes', { step, path: f.path })); b.title = `${f.path}: show changes`; b.append(el('span', 'grow', f.path.split('/').pop()), counts(f)); return b; }
function entry(e) { const d = el('div', 'entry ' + e.k); if (e.k === 'text') d.append(...blocks(e.t)); else d.textContent = e.t; return d; }
// One turn is a message and the work that followed it. While it runs, its newest line shows; afterwards, its result. The rest is folded away.
function turnsOf(s) {
  const all = [{ items: [] }]; for (const e of s.log) if (['you', 'back'].includes(e.k)) { all.at(-1).ms = e.took; all.push({ you: e.t, kind: e.k, clips: e.clips, items: [] }); } else all.at(-1).items.push(e);
  all.at(-1).ms = busy(s) ? null : s.took;
  all.forEach((t, i) => {
    const live = busy(s) && i === all.length - 1, last = t.items.findLastIndex(e => e.k === 'text');
    t.shown = live ? t.items.slice(-1) : t.items.filter((e, n) => n === last || !routine(e) && e.k !== 'text'); if (!t.shown.length) t.shown = t.items.slice(-1);
    t.steps = t.items.filter(e => !t.shown.includes(e));
  });
  return all.filter(t => t.you || t.items.length);
}
const clip = names => el('div', 'clip', `With your comment on ${names.join(' and ')}`);
function drawTurn(v, t) {
  if (t.you && !v.you) { v.you = el('div', 'entry ' + t.kind, t.you); if (t.clips?.length) v.you.append(clip(t.clips)); v.root.prepend(v.you); }
  v.fold.hidden = !t.steps.length; v.sum.textContent = `${t.ms ? `Worked for ${took(t.ms)} · ` : ''}${t.steps.length} ${t.steps.length === 1 ? 'step' : 'steps'}`;
  // Add only new lines, so reading and selecting text is not interrupted.
  const keys = t.steps.map(e => e.k + e.t); let same = 0; while (same < v.keys.length && v.keys[same] === keys[same]) same++;
  if (same < v.keys.length) { v.steps.replaceChildren(); same = 0; } v.steps.append(...t.steps.slice(same).map(entry)); v.keys = keys;
  const key = JSON.stringify(t.shown); if (key !== v.key) { v.key = key; v.out.replaceChildren(...t.shown.map(entry)); }
}
const isOpen = s => S.side || (opened.get(s.id) ?? T.steps.length === 1);
function column(s) {
  let c = cols.get(s.id);
  if (!c) {
    const root = el('section', 'col'), head = el('div', 'line cardHead'), main = button('', 'main line', () => { if (S.side) return; opened.set(s.id, !isOpen(s)); draw(true); }), task = el('span', 'taskName', s.task), time = el('span', 'time'), state = el('span', 'state'), arrow = el('span', 'arrow'), stop = button('', 'plain', () => post('stop', { step: s.id })), short = el('div', 'short'), log = el('div', 'log'), foot = el('div', 'foot');
    root.setAttribute('aria-label', AI[s.agent][1]); stop.append(icon('stop')); stop.title = 'Stop'; stop.setAttribute('aria-label', `Stop ${AI[s.agent][1]}`); arrow.append(icon('down')); main.title = s.task;
    c = { lead: el('span', 'tag', 'lead'), model: el('span', 'time') };
    main.append(badge(s.agent), el('strong', '', AI[s.agent][1]), c.lead, task, c.model, time, state, arrow); head.append(main, stop); root.append(head, short, log, foot);
    cols.set(s.id, c = { ...c, root, main, state, time, stop, short, log, foot, turns: [], key: '' });
  }
  const open = isOpen(s), end = c.log.scrollHeight - c.log.scrollTop - c.log.clientHeight < 40, turns = turnsOf(s);
  c.model.textContent = splitter.title(s.used, S.models[s.agent]); c.lead.hidden = !T.steps.some(x => x.boss === s.id); c.root.classList.toggle('isOpen', open); c.main.setAttribute('aria-expanded', String(open)); c.main.disabled = !!S.side;
  c.state.className = 'state ' + (s.state === 'ready' ? 'ask' : s.state); c.state.textContent = WORD[s.state]; c.stop.hidden = !busy(s); clock(s, c);
  c.log.hidden = !open || !turns.length; c.short.hidden = open || !turns.length;
  if (open) {
    if (c.turns.length > turns.length) { c.turns = []; c.log.replaceChildren(); }
    turns.forEach((t, i) => { let v = c.turns[i]; if (!v) { v = { root: el('div', 'turn'), fold: el('details'), sum: el('summary'), steps: el('div', 'steps'), out: el('div'), keys: [] }; v.fold.append(v.sum, v.steps); v.root.append(v.fold, v.out); c.turns.push(v); c.log.append(v.root); } drawTurn(v, t); });
    if (end) c.log.scrollTop = c.log.scrollHeight;
  } else if (turns.length) { const key = JSON.stringify(turns.at(-1).shown); if (key !== c.shortKey) { c.shortKey = key; c.short.replaceChildren(...turns.at(-1).shown.slice(-3).map(e => rich(el('div', 'brief ' + e.k), brief(e.t)))); } }
  const key = JSON.stringify([s.state, s.ask, s.files, s.session, open]);
  if (key !== c.key) {
    c.key = key; c.foot.replaceChildren();
    if (s.files.length) { const r = el('div', 'files'); r.append(...s.files.slice(0, 6).map(f => fileChip(f, s.id))); if (s.files.length > 6) r.append(el('span', 'dim', `and ${s.files.length - 6} more`)); c.foot.append(r); }
    const deps = T.steps.filter(d => s.after.includes(d.id)), bad = deps.filter(d => ['failed', 'stopped'].includes(d.state)).map(d => AI[d.agent][1]);
    const pair = (yes, no, go) => { const r = el('div', 'pair'); r.append(button(yes, 'yes', () => go(true)), button(no, 'no', () => go(false))); return r; };
    if (s.ask) { const b = el('div', 'askBox'); b.append(el('div', 'askTitle', s.ask.title)); if (s.ask.detail) b.append(el('pre', '', s.ask.detail)); const id = s.ask.id; b.append(pair('Allow', 'Decline', ok => { b.querySelectorAll('button').forEach(x => { x.disabled = true; }); post('answer', { step: s.id, ask: id, ok }); })); c.foot.append(b); }
    if (s.state === 'ready') { const b = el('div', 'askBox'); b.append(el('div', 'askTitle', bad.length ? `${bad.join(' and ')} did not finish. Start anyway?` : s.from ? `${AI[s.from][1]} asked for this. Pass the work on?` : 'Pass the finished work on?'), pair('Start', 'Skip', ok => post('handoff', { step: s.id, ok }))); c.foot.append(b); }
    if (open && s.session && ['done', 'failed', 'stopped'].includes(s.state)) { const b = button('Copy command to continue in a terminal', 'link', () => { post('chat', { step: s.id }); b.textContent = 'Copied'; }); c.foot.append(b); }
    c.foot.hidden = !c.foot.childNodes.length;
  }
  return c.root;
}
function clock(s, c) { const ms = busy(s) ? s.began && Date.now() - s.began : s.took; c.time.textContent = ms ? took(ms) : ''; }
setInterval(() => { for (const s of T?.steps || []) if (busy(s) && cols.has(s.id)) clock(s, cols.get(s.id)); }, 1000);
$('feed').onscroll = () => { atEnd = $('feed').scrollHeight - $('feed').scrollTop - $('feed').clientHeight < 40; };
function draw(clicked) {
  const { agents } = S; T = S.thread;
  if (lastId !== (T?.id ?? null)) { cols.clear(); opened.clear(); wide = false; atEnd = true; lastId = T?.id ?? null; $('to').replaceChildren(); $('error').textContent = ''; }
  if (draft !== null && S.draft !== draft) { $('text').value = ''; } draft = S.draft;
  $('head').replaceChildren(el('span', 'dim', (T ? T.project : S.project || 'No folder') + ' /'), el('span', 'grow name', T ? T.title : 'New thread'));
  if (T && !T.repo) $('head').append(el('span', 'dim', 'No Git: works in your folder, one AI at a time'));
  if (T && T.steps.length > 1) { const b = button('Side by side', 'view', () => post('side', { on: !S.side })); b.setAttribute('aria-pressed', String(!!S.side)); if (document.activeElement?.className === 'view') setTimeout(() => b.focus()); $('head').append(b); }
  document.body.classList.toggle('side', !!S.side && !!T); const you = T && button('', 'you' + (wide ? ' wide' : ''), () => { wide = !wide; draw(true); }); if (you) { you.append(el('span', 'request', T.text)); if (T.clips?.length) you.append(clip(T.clips)); you.setAttribute('aria-expanded', String(wide)); if (document.activeElement?.closest('#said')) setTimeout(() => you.focus()); }
  $('said').replaceChildren(T ? you : el('div', 'hello', 'What should the AIs do? Name one for each part, such as “make a menu with Claude and review it in Codex”.'));
  $('columns').hidden = !T;
  if (T) { const want = T.steps.map(column), at = $('columns').children; if (want.length !== at.length || want.some((w, i) => at[i] !== w)) $('columns').replaceChildren(...want); if (atEnd && !clicked && !S.side) $('feed').scrollTop = $('feed').scrollHeight; }
  const active = T?.steps.some(s => ['work', 'ask'].includes(s.state)); $('stop').hidden = !active;
  const r = $('result'), R = !active && T?.result; r.replaceChildren(); r.hidden = true;
  if (R) {
    if (R.conflicts) r.append(el('div', 'grow', `The AIs changed the same lines in ${R.conflicts.join(', ')}, so their work can't be combined yet.`), button(`Have ${AI[T.lead][1]} combine them`, 'yes', () => post('resolve')));
    else if (R.error) r.append(el('div', 'grow', `The changes could not be combined: ${R.error}`));
    else if (R.discarded) r.append(el('div', 'grow dim', 'Changes discarded.'));
    else if (R.files?.length) r.append(el('div', 'grow', `${R.files.length} changed ${R.files.length === 1 ? 'file' : 'files'}, not in your project yet`), button('View', '', () => post('changes', {})), button('Discard', '', () => post('discard')), button('Add to project', 'yes', () => post('apply')));
    else if (R.added) r.append(el('div', 'grow dim', 'Changes added to your project. Nothing is committed yet.'));
    r.hidden = !r.childNodes.length;
  }
  const to = $('to'), had = to.value, opts = T ? T.steps.filter(s => !['next', 'ready', 'skipped'].includes(s.state)).map(s => [s.id, AI[s.agent][1] + (T.steps.filter(x => x.agent === s.agent).length > 1 ? `: ${s.task.slice(0, 24)}` : '')]) : agents.filter(a => a.found).map(a => [a.id, a.name]);
  if ([...to.options].map(o => o.value).join() !== opts.map(o => o[0]).join()) { to.replaceChildren(...opts.map(([v, t]) => { const o = el('option', '', t); o.value = v; return o; })); if (opts.some(o => o[0] === had)) to.value = had; }
  $('clips').replaceChildren(...S.clips.map(c => { const r = el('span', 'chip'), x = button('×', 'plain', () => post('unclip', { id: c.id })); x.setAttribute('aria-label', `Remove the comment on ${c.name}`); r.append(icon('file'), el('span', 'grow', `Comment on ${c.name}${c.big ? '. The boxed picture is too large to send; draw a smaller box' : ''}`), x); return r; }));
  // A comment from Blend Viewer goes to the lead, unless it names other AIs.
  if (S.fill && S.fill.id !== filled) { filled = S.fill.id; const now = $('text').value.trim(); $('text').value = now ? `${now}\n${S.fill.text}` : S.fill.text; const s = T?.steps.find(s => s.agent === T.lead && !s.from); if (s && opts.some(o => o[0] === s.id)) to.value = s.id; $('text').focus(); }
  $('toLabel').textContent = T ? 'To' : 'Lead'; $('text').placeholder = T ? 'Send a follow-up, or name another AI' : 'Describe the job';
  const on = T ? T.turbo : S.turbo; $('turbo').setAttribute('aria-pressed', String(on)); $('turbo').title = S.mac ? '' : 'Turbo is only available on macOS for now';
  $('note').textContent = on ? 'Runs without asking' : 'Asks before commands and handoffs';
  const gone = agents.filter(a => !a.found).map(a => a.name); if (!T && gone.length) $('note').textContent += `. Not found: ${gone.join(', ')}`;
  $('live').textContent = T ? T.steps.map(s => `${AI[s.agent][1]}: ${WORD[s.state]}`).join('. ') : ''; plan();
}
const catalog = () => Object.fromEntries(S.agents.filter(a => S.models[a.id]).map(a => [a.id, S.models[a.id]]));
/** The model and effort menus for one AI. `step` is set when the AI already works in this thread. */
function menus(agent, step) {
  const r = el('span', 'menus'), has = S.models[agent], now = splitter.choose({}, step || S.picks[agent], has); if (!has) return r;
  const menu = (what, value, opts) => {
    const m = el('select'), all = step && value ? opts : [['', `Default ${what}`], ...opts];
    m.append(...all.map(([v, t]) => { const o = el('option', '', t); o.value = v; return o; })); m.value = value || ''; m.setAttribute('aria-label', `${AI[agent][1]} ${what}`); m.dataset.agent = agent; m.dataset.what = what;
    m.onchange = () => { const c = splitter.choose({}, { ...now, [what]: m.value || null }, has); post('pick', { agent, step: step?.id, model: c.model, effort: c.effort }); }; r.append(m);
  };
  const can = now.model ? has.models.find(m => m.id === now.model)?.efforts || [] : has.efforts;
  menu('model', now.model, has.models.map(m => [m.id, m.name])); if (can.length) menu('effort', now.effort, can.map(e => [e, splitter.label(e)]));
  return r;
}
let planKey = '';
function plan() {
  if (!S) return;
  const text = $('text').value, cat = catalog(), to = T?.steps.find(s => s.id === $('to').value), lead = T ? to?.agent || T.lead : $('to').value || 'claude', parts = text.trim() && (!T || splitter.named(text, cat)) ? splitter.split(text, lead, cat) : [];
  // Redrawn only when something changed, so an open menu stays open.
  const key = JSON.stringify([parts, lead, to?.id, to?.model, to?.effort, T?.id, T?.steps.map(s => [s.agent, s.model, s.effort, ['next', 'ready', 'skipped'].includes(s.state)]), S.picks, S.models]); if (key === planKey) return; planKey = key;
  const at = document.activeElement?.dataset, back = at?.what && [at.agent, at.what];
  $('plan').replaceChildren(...parts.map(p => {
    const l = el('div', 'line'), had = T && parts.length === 1 ? T.steps.findLast(s => s.agent === p.agent && !['next', 'ready', 'skipped'].includes(s.state)) : null, c = splitter.choose(p, had || S.picks[p.agent], cat[p.agent]);
    l.append(badge(p.agent), el('span', 'grow', p.task), c.problem ? el('span', 'problem', c.problem) : p.model || p.effort ? el('span', 'dim typed', splitter.title(c, cat[p.agent])) : menus(p.agent, had), el('span', 'dim', p.after.length ? 'after the earlier parts' : T ? 'next' : 'right away')); return l;
  }));
  $('pick').replaceChildren(...parts.length ? [] : [menus(lead, to)]);
  if (back) document.querySelector(`select[data-agent="${back[0]}"][data-what="${back[1]}"]`)?.focus();
}
function send() { const text = $('text').value.trim(); if (!text) { $('error').textContent = 'Type a task first.'; $('text').focus(); return; } if ($('send').disabled) return; $('send').disabled = true; setTimeout(() => { $('send').disabled = false; }, 1500); T ? post('message', { step: $('to').value, text }) : post('create', { lead: $('to').value, text }); }
$('text').oninput = () => { $('error').textContent = ''; plan(); };
$('text').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } };
$('to').onchange = plan; $('send').onclick = send; $('stop').onclick = () => post('stop');
$('turbo').onclick = () => post('turbo', { on: $('turbo').getAttribute('aria-pressed') !== 'true' });
addEventListener('message', ({ data: m }) => { if (m.type === 'state') { S = m; draw(); } else if (m.type === 'error') { $('error').textContent = m.message; $('send').disabled = false; document.querySelectorAll('.askBox button').forEach(b => { b.disabled = false; }); } });
vs.postMessage({ type: 'ready' });
