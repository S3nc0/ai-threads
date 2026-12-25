// Splits one message into a task for each AI it names. Also loaded by the webview for its live preview.
(function (root) {
  const NAMES = { claude: 'claude', codex: 'codex', antigravity: 'antigravity', agy: 'antigravity' };
  const NAME = /(^|[^\w./\\-])@?(claude|codex|antigravity|agy)\b(?![/\\-]|\.\w)/i;
  function split(text, lead) {
    const parts = String(text).trim().split(/(\s*[,;.]?\s*\b(?:and\s+then|then|after\s+that)\b[,\s]*|\s*[,;]\s*(?:and\s+)?|\s+and\s+|\.\s+|\s*\n\s*)/i);
    const steps = [];
    for (let i = 0; i < parts.length; i += 2) {
      const raw = parts[i] || '', sep = parts[i - 1] || '';
      if (!raw.trim()) continue;
      const m = raw.match(NAME), last = steps[steps.length - 1];
      if (!m && last) { last.task += sep + raw; continue; }
      const agent = m ? NAMES[m[2].toLowerCase()] : lead;
      const task = clean(m ? raw.replace(/(^|\s)(?:(?:with|in|by|using|let|ask|have|on|to|use|tell)\s+)?@?(?:claude|codex|antigravity|agy)\b(?:\s+to\b)?[:,]?/i, ' ') : raw);
      // "then", or words such as "it" that point back at earlier work, make this part wait.
      const waits = steps.length > 0 && (/then|after/i.test(sep) || /\b(it|them|review|result)\b/i.test(task) || steps.some(s => s.agent === agent));
      steps.push({ agent, task, after: waits ? steps.map((_, n) => n) : [] });
    }
    for (const s of steps) s.task = clean(s.task) || 'Help with this request';
    return steps;
  }
  function clean(s) { s = s.replace(/[ \t]+/g, ' ').trim(); return s && s[0].toUpperCase() + s.slice(1); }
  const api = { split };
  if (typeof module !== 'undefined') module.exports = api; else root.splitTask = split;
})(this);
