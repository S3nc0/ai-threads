// Splits one message into a task for each AI it names, with the model and effort if given. Also loaded by the webview for its live preview.
(function (root) {
  const NAMES = { claude: 'claude', codex: 'codex', antigravity: 'antigravity', agy: 'antigravity' };
  const NAME = /(^|[^\w./\\-])@?(claude|codex|antigravity|agy)\b(?![/\\-]|\.\w)/i;
  const LABEL = { xhigh: 'Extra high' }, label = e => LABEL[e] || e[0].toUpperCase() + e.slice(1);
  // Words such as "low" or "sonnet" count only where the AI's name ends, so "with Claude low poly trees" stays a task.
  const END = '(?=\\s*(?:$|[,;:.!?)]|to\\b))', LEVEL = '(extra[ -]?high|x-?high|high|medium|med|low|minimal|none|maximum|max)', EFFORT = new RegExp(`^\\s*(?:(?:on|at)\\s+)?${LEVEL}(?:\\s+(?:effort|thinking|reasoning)\\b|${END})`, 'i');
  // Right after a model's name it nearly always means effort, except in phrases such as "high quality".
  const AFTER = new RegExp(`^\\s*(?:(?:on|at)\\s+)?${LEVEL}(?:\\s+(?:effort|thinking|reasoning)\\b|(?![\\w-])(?!\\s+(?:quality|poly|res|resolution|contrast|detail|level|end|performance|priority|risk)\\b))`, 'i');
  const level = w => { w = w.toLowerCase(); return /^(extra|x)/.test(w) ? 'xhigh' : w === 'med' ? 'medium' : w === 'maximum' ? 'max' : w; };
  const plain = s => s.toLowerCase().replace(/[\s-]+/g, ' ').trim(), quote = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '[\\s-]+');
  // "Opus 5.5" can also be called "opus", and "Gemini Helium" "helium". The first model in the list with that name wins.
  function aliases(m) {
    const out = new Set(); for (const n of [plain(m.name), plain(m.id)]) for (const x of [n, n.replace(/^(gemini|claude|gpt) /, '')]) { out.add(x); out.add(x.replace(/(^| )\d[\d.]*(?= |$)/g, ' ').replace(/ +/g, ' ').trim()); }
    return [...out].filter(a => /[a-z]{3}/.test(a) && !/^(gpt|gemini|claude)$/.test(a) || /^\d[\d.]* [a-z]/.test(a));
  }
  /** Reads a model and effort from the words after an AI's name. */
  function read(rest, has) {
    if (!has) return null;
    const open = rest.match(/^\s*\(/)?.[0].length || 0, s = rest.slice(open); let best = null;
    for (const m of has.models) for (const a of aliases(m)) {
      const sure = /\d/.test(a) || a === 'opus', hit = s.match(new RegExp(`^\\s*${quote(a)}(?![\\w-]|\\.\\d)`, 'i')); if (!hit || best && hit[0].length <= best.length) continue;
      const after = s.slice(hit[0].length); if (sure || new RegExp('^' + END).test(after) || AFTER.test(after)) best = { model: m.id, length: hit[0].length };
    }
    const e = s.slice(best?.length || 0).match(best ? AFTER : EFFORT); if (!best && !e) return null;
    let used = open + (best?.length || 0) + (e?.[0].length || 0); used += rest.slice(used).match(open ? /^\s*\)?/ : /^(?:\s+model\b)?/)[0].length;
    return { model: best?.model, effort: e && level(e[1]), used };
  }
  /** Finds the AI that a piece of text names. */
  function find(raw, cat) {
    let m = raw.match(NAME), said = null;
    if (!m && cat?.claude) { const t = raw.replace(/\b(with|using|use|ask|by)\s+(?=(?:opus|sonnet|haiku|fable)\b)/i, '$1 Claude '), n = t !== raw && t.match(NAME); if (n && read(t.slice(n.index + n[0].length), cat.claude)?.model) { raw = t; m = n; } }
    if (!m) return null;
    const agent = NAMES[m[2].toLowerCase()], end = m.index + m[0].length; said = read(raw.slice(end), cat?.[agent]);
    if (said) raw = raw.slice(0, end) + ' ' + raw.slice(end + said.used).trimStart();
    return { agent, raw: raw.replace(/ (?=[,;:.!?]|$)/, ''), model: said?.model, effort: said?.effort };
  }
  const pieces = text => String(text).trim().split(/(\s*[,;.]?\s*\b(?:and\s+then|then|after\s+that)\b[,\s]*|\s*[,;]\s*(?:and\s+)?|\s+and\s+|\.\s+|\s*\n\s*)/i);
  function split(text, lead, cat) {
    const parts = pieces(text), steps = [];
    for (let i = 0; i < parts.length; i += 2) {
      const raw = parts[i] || '', sep = parts[i - 1] || '';
      if (!raw.trim()) continue;
      const m = find(raw, cat), last = steps[steps.length - 1];
      if (!m && last) { last.task += sep + raw; continue; }
      const agent = m ? m.agent : lead;
      const task = clean(m ? m.raw.replace(/(^|\s)(?:(?:with|in|by|using|let|ask|have|on|to|use|tell)\s+)?@?(?:claude|codex|antigravity|agy)\b(?:\s+to\b)?[:,]?/i, ' ') : raw);
      // "then", or words such as "it" that point back at earlier work, make this part wait.
      const waits = steps.length > 0 && (/then|after/i.test(sep) || /\b(it|them|review|result)\b/i.test(task) || steps.some(s => s.agent === agent));
      const s = { agent, task, after: waits ? steps.map((_, n) => n) : [] }; if (m?.model) s.model = m.model; if (m?.effort) s.effort = m.effort; steps.push(s);
    }
    for (const s of steps) s.task = clean(s.task) || 'Help with this request';
    return steps;
  }
  const named = (text, cat) => pieces(text).some((p, i) => i % 2 === 0 && find(p, cat));
  /** Joins what was typed with the choice in the menus. Returns {model, effort, problem}; null means the AI's own default. */
  function choose(typed, pick, has) {
    const models = has?.models || [], of = id => models.find(m => m.id === id), known = id => id && (of(id) || !models.length) ? id : null;
    const model = known(typed.model) || known(pick?.model), can = model ? of(model)?.efforts : has?.efforts;
    if (typed.effort) { if (can && !can.includes(typed.effort)) return { model, effort: null, problem: `${of(model)?.name || 'The default model'} has no ${label(typed.effort).toLowerCase()} effort${can.length ? `. Use ${can.map(e => label(e).toLowerCase()).join(', ')}` : ' setting'}.` }; return { model, effort: typed.effort }; }
    return { model, effort: pick?.effort && (!can || can.includes(pick.effort)) ? pick.effort : null };
  }
  /** For people: "Opus 5.5 · High". Empty when everything is left at the default. */
  const title = (c, has) => [c?.model && (has?.models.find(m => m.id === c.model)?.name || c.model), c?.effort && label(c.effort) + (c.model ? '' : ' effort')].filter(Boolean).join(' · ');
  function clean(s) { s = s.replace(/[ \t]+/g, ' ').trim(); return s && s[0].toUpperCase() + s.slice(1); }
  const api = { split, named, choose, title, label };
  if (typeof module !== 'undefined') module.exports = api; else root.splitter = api;
})(this);
