let items = [], shown = null, count = 60, saved = vs.getState() || {};
$('lens').append(icon('search')); $('q').value = saved.q || '';
const LABEL = { ask: 'Approval', work: 'Working', failed: 'Failed', fresh: 'Done' };
function age(t) { const m = Math.max(0, (Date.now() - t) / 60000); return m < 1 ? 'now' : m < 60 ? `${Math.floor(m)}m` : m < 1440 ? `${Math.floor(m / 60)}h` : m < 10080 ? `${Math.floor(m / 1440)}d` : `${Math.floor(m / 10080)}w`; }
function row(i) {
  const r = el('div', 'row'), b = el('button', 'open'), top = el('span', 'line'), end = el('span', 'line'), s = i.fresh && i.state === 'done' ? 'fresh' : i.state;
  r.dataset.id = i.id; b.setAttribute('aria-current', String(i.id === shown)); b.title = i.cwd || '';
  top.append(el('span', 'dim grow', i.project), LABEL[s] ? el('span', 'state ' + s, LABEL[s]) : el('span', 'dim', age(i.time)));
  if (i.branch) { end.append(icon('branch'), el('span', 'dim grow', i.branch)); } else end.append(el('span', 'grow'));
  end.append(...i.agents.map(badge)); b.append(top, el('span', 'title', i.title), end);
  b.onclick = () => vs.postMessage({ type: 'open', kind: i.kind, id: i.id }); r.append(b);
  if (i.kind === 'thread') { const d = button('', 'del', () => vs.postMessage({ type: 'delete', id: i.id })); d.append(icon('trash')); d.title = 'Delete thread'; d.setAttribute('aria-label', `Delete ${i.title}`); r.append(d); }
  return r;
}
function draw() {
  const q = $('q').value.trim().toLowerCase(), here = !!saved.here, v = items.filter(i => (!here || i.here) && (!q || `${i.title} ${i.project} ${i.branch} ${i.agents.join(' ')}`.toLowerCase().includes(q)));
  const f = document.activeElement?.closest?.('.row')?.dataset.id, del = document.activeElement?.className === 'del';
  $('scope').setAttribute('aria-pressed', String(here));
  $('list').replaceChildren(...v.slice(0, count).map(row));
  if (!v.length) $('list').append(el('p', 'empty', items.length ? 'No threads match.' : 'No chats yet.'));
  $('more').hidden = v.length <= count;
  if (f) [...document.querySelectorAll('.row')].find(r => r.dataset.id === f)?.querySelector(del ? '.del' : '.open').focus();
}
$('q').oninput = () => { count = 60; saved.q = $('q').value; vs.setState(saved); draw(); };
$('scope').onclick = () => { count = 60; saved.here = !saved.here; vs.setState(saved); draw(); };
$('more').onclick = () => { count += 60; draw(); };
addEventListener('message', ({ data: m }) => { if (m.type !== 'list') return; items = m.items; shown = m.shown; $('scope').hidden = !m.folder; if (!m.folder) saved.here = false; $('problems').textContent = m.problems.join('\n'); draw(); });
vs.postMessage({ type: 'ready' });
