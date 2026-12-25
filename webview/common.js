const vs = acquireVsCodeApi(), $ = id => document.getElementById(id);
const AI = { claude: ['C', 'Claude'], codex: ['O', 'Codex'], antigravity: ['A', 'Antigravity'] };
const ICON = { search: 'M7 2a5 5 0 1 0 0 10A5 5 0 0 0 7 2zM11 11l3.5 3.5', branch: 'M5 5v6M5 5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM5 14a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM11 7a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM11 7c0 2-3 2-6 3.500', trash: 'M3 4h10M6 4V2.500h4V4M4.500 4l.5 9.500h6l.5-9.500', bolt: 'M9 1.500 3.500 9H8l-1 5.500L12.500 7H8z', up: 'M8 13V3M4 7l4-4 4 4', down: 'M4 6l4 4 4-4', stop: 'M4 4h8v8H4z', file: 'M4 1.500h5l3 3v10H4zM9 1.500v3h3' };
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function icon(name) { const N = 'http://www.w3.org/2000/svg', s = document.createElementNS(N, 'svg'), p = document.createElementNS(N, 'path'); s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('class', 'icon'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICON[name]); s.append(p); return s; }
function badge(agent) { const b = el('span', 'badge ' + agent, AI[agent][0]); b.title = AI[agent][1]; b.setAttribute('role', 'img'); b.setAttribute('aria-label', AI[agent][1]); return b; }
function button(text, cls, click) { const b = el('button', cls, text); b.onclick = click; return b; }
