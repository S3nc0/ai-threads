const vscode = require('vscode'), path = require('path'), fs = require('fs'), crypto = require('crypto');
const { Threads, ACTIVE } = require('./threads'), agents = require('./agents'), history = require('./history'), copies = require('./copies'), notes = require('./notes'), models = require('./models');
let threads;

const status = t => t.steps.some(s => s.state === 'ask' || s.state === 'ready') ? 'ask' : t.steps.some(s => s.state === 'work') ? 'work' : t.steps.some(s => s.state === 'failed') ? 'failed' : 'done';
const inFolder = (dir, f) => { const r = path.relative(f, dir); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

function activate(context) {
  const store = context.globalStorageUri.fsPath, web = vscode.Uri.joinPath(context.extensionUri, 'webview');
  fs.mkdirSync(store, { recursive: true });
  const bin = a => agents.find(a, vscode.workspace.getConfiguration('aiThreads').get(a + 'Path'));
  // The models each AI offers. The last known list is used until the new one is in.
  let catalog = context.globalState.get('models') || {}, loading; const picks = () => context.globalState.get('picks') || {};
  function loadModels() {
    return loading ||= Promise.all(Object.keys(agents.INFO).map(async a => { const b = bin(a), r = b && await models.list(a, b).catch(() => null); if (r) { catalog = { ...catalog, [a]: r }; sendThread(); } })).then(() => context.globalState.update('models', catalog));
  }
  const known = async () => { if (Object.keys(agents.INFO).some(a => bin(a) && !catalog[a])) await loadModels(); return catalog; };
  threads = new Threads({ dir: fs.realpathSync(store), bin, models: known });
  let view, panel, shown = null, chats = [], problems = [], turbo = false, busy, draft = 0, attach = [], fill = null;
  const folders = () => (vscode.workspace.workspaceFolders || []).filter(f => f.uri.scheme === 'file').map(f => f.uri.fsPath);
  const fail = e => { vscode.window.showErrorMessage(`AI Threads: ${e.message}`); };

  function html(webview, script, body) {
    const nonce = crypto.randomBytes(16).toString('base64'), at = f => webview.asWebviewUri(vscode.Uri.joinPath(web, f)), split = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, 'src', 'split.js'));
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'"><link rel="stylesheet" href="${at('style.css')}"></head><body>${body}<script nonce="${nonce}" src="${split}"></script><script nonce="${nonce}" src="${at('common.js')}"></script><script nonce="${nonce}" src="${at(script)}"></script></body></html>`;
  }
  const options = { enableScripts: true, localResourceRoots: [web, vscode.Uri.joinPath(context.extensionUri, 'src')] };

  // The list
  async function refresh() {
    if (busy) return busy;
    busy = (async () => { threads.load(); const r = await history.list(); chats = r.chats; problems = r.problems; sendList(); })().catch(fail).finally(() => { busy = null; });
    return busy;
  }
  function sendList() {
    const all = [...threads.all.values()], mine = new Set(all.flatMap(t => t.steps.flatMap(s => s.sessions))), own = path.join(threads.dir, 'copies'), here = folders();
    const items = all.map(t => ({ kind: 'thread', id: t.id, title: t.title, project: path.basename(t.project), cwd: t.project, branch: t.branch, time: t.updated, state: status(t), fresh: !!t.unseen, agents: [...new Set(t.steps.map(s => s.agent))] }))
      .concat(chats.filter(c => !mine.has(c.id) && !inFolder(c.cwd || '/', own) && !c.cwd.includes('/s3nc0.ai-threads/copies/')).map(c => ({ kind: 'chat', id: c.id, title: c.title, project: path.basename(c.cwd) || 'No folder', cwd: c.cwd, branch: c.branch, time: c.time, state: c.state || 'done', agents: [c.agent] })))
      .sort((a, b) => b.time - a.time);
    for (const i of items) i.here = !!i.cwd && here.some(f => inFolder(i.cwd, f));
    const waiting = all.filter(t => t.owner === process.pid && status(t) === 'ask').length;
    if (view) { view.badge = waiting ? { value: waiting, tooltip: `${waiting} waiting for your OK` } : undefined; view.webview.postMessage({ type: 'list', items, problems, shown, folder: here.length > 0 }); }
  }
  context.subscriptions.push(vscode.window.registerWebviewViewProvider('aiThreads.list', { resolveWebviewView(v) {
    view = v; v.webview.options = options;
    v.webview.onDidReceiveMessage(m => list(m).catch(fail));
    v.onDidChangeVisibility(() => v.visible && refresh()); v.onDidDispose(() => { view = undefined; });
    v.webview.html = html(v.webview, 'list.js', '<div id="top"><label id="find"><span id="lens"></span><input id="q" type="text" placeholder="Search" aria-label="Search threads"></label><button id="scope" aria-pressed="false">This folder</button></div><div id="problems" role="status"></div><div id="list"></div><button id="more" hidden>Show more</button>');
  } }, { webviewOptions: { retainContextWhenHidden: true } }));
  const timer = setInterval(() => view?.visible && refresh(), 15000);
  context.subscriptions.push({ dispose: () => clearInterval(timer) });
  async function list(m) {
    if (m.type === 'ready') { sendList(); await refresh(); }
    else if (m.type === 'open' && m.kind === 'thread') show(m.id);
    else if (m.type === 'open') { const c = chats.find(x => x.id === m.id); if (c) await openChat(c); }
    else if (m.type === 'new') show(null);
    else if (m.type === 'delete') {
      const t = threads.get(m.id), left = t.result?.files?.length ? ' Its changes have not been added to your project and will be lost.' : '';
      if (await vscode.window.showWarningMessage(`Delete "${t.title}"?`, { modal: true, detail: `This removes the thread and its project copies.${left} The AIs' own chats stay in their apps. This can't be undone.` }, 'Delete') !== 'Delete') return;
      await threads.remove(m.id); if (shown === m.id) show(null);
    }
  }

  // Old chats open in the app that made them.
  async function openChat(c) {
    const [id, name] = { claude: ['anthropic.claude-code', 'Claude Code'], codex: ['openai.chatgpt', 'Codex'], antigravity: ['google.google-antigravity', 'Antigravity'] }[c.agent];
    const ext = vscode.extensions.getExtension(id); if (!ext) throw new Error(`Install the ${name} extension to open this chat.`);
    // Claude Code only finds chats that were made in exactly the open folder.
    if (c.cwd && !folders().some(f => c.agent === 'claude' ? path.relative(f, c.cwd) === '' : inFolder(c.cwd, f))) {
      if (!fs.existsSync(c.cwd)) throw new Error(`This chat's folder no longer exists: ${c.cwd}`);
      if (await vscode.window.showInformationMessage(`This chat belongs to ${path.basename(c.cwd)}.`, { modal: true, detail: `${c.cwd}\n\nOpen that folder in a new window to continue the chat?` }, 'Open Folder') !== 'Open Folder') return;
      await context.globalState.update('open', { ...c, at: Date.now() });
      return vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(c.cwd), { forceNewWindow: true });
    }
    await ext.activate();
    if (c.agent === 'claude') await vscode.commands.executeCommand('claude-vscode.editor.open', c.id);
    else if (c.agent === 'codex') await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.from({ scheme: 'openai-codex', authority: 'route', path: `/local/${c.id}` }), 'chatgpt.conversationEditor', { preview: false });
    else await vscode.commands.executeCommand('antigravity.openConversation', c.id);
  }
  const later = context.globalState.get('open');
  if (later && Date.now() - later.at < 60000 && folders().includes(later.cwd)) context.globalState.update('open', undefined).then(() => openChat(later)).catch(fail);

  // The thread screen
  function show(id, beside) {
    loadModels(); shown = id; const t = id && threads.get(id); if (t?.unseen) { t.unseen = false; threads.touch(t); }
    if (!panel) {
      panel = vscode.window.createWebviewPanel('aiThreads.thread', 'AI Threads', beside ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active, { ...options, retainContextWhenHidden: true });
      panel.iconPath = vscode.Uri.joinPath(context.extensionUri, 'icon.png');
      panel.webview.onDidReceiveMessage(m => act(m).catch(e => panel?.webview.postMessage({ type: 'error', message: e.message })));
      panel.onDidDispose(() => { panel = undefined; shown = null; attach = []; fill = null; sendList(); });
      panel.webview.html = html(panel.webview, 'thread.js', '<div id="head"></div><div id="feed"><div id="said"></div><div id="columns"></div></div><div id="result"></div><div id="box"><div id="clips"></div><textarea id="text" rows="1" aria-label="Task" aria-describedby="error"></textarea><div id="plan"></div><div id="error" role="alert"></div><div id="bar"><label id="toLabel" for="to">Lead</label><select id="to"></select><span id="pick"></span><button id="turbo" aria-pressed="false"></button><span id="note"></span><button id="stop" hidden>Stop all</button><button id="send" aria-label="Send"></button></div></div><div id="live" class="sr" aria-live="polite"></div>');
    } else { panel.reveal(undefined, false); sendThread(); }
    panel.title = t ? t.title : 'New thread'; sendList();
  }
  function sendThread() {
    if (!panel) return; const t = shown && threads.all.get(shown), f = folders();
    panel.webview.postMessage({ type: 'state', draft, fill, clips: attach.map(n => ({ id: n.note, name: n.name, big: !!n.image && !notes.pictures([n]).length })), side: !!context.globalState.get('side'), thread: t ? { ...t, project: path.basename(t.project), repo: !!t.repo, steps: t.steps.map(({ dir, sessions, ...s }) => s) } : null, project: f[0] ? path.basename(f[0]) : '', turbo, mac: process.platform === 'darwin', agents: Object.keys(agents.INFO).map(a => ({ id: a, name: agents.INFO[a].name, found: !!bin(a) })), models: catalog, picks: picks() });
  }
  let queued; const told = new Set();
  threads.on('change', t => {
    clearTimeout(queued); queued = setTimeout(() => { sendThread(); sendList(); }, 60);
    if (!t || t.owner !== process.pid) return;
    const watching = panel?.visible && shown === t.id, s = status(t);
    if (!t.steps.some(x => ACTIVE.includes(x.state)) && !watching && !t.unseen && s !== 'ask' && t.was && t.was !== s) t.unseen = true;
    t.was = s;
    const key = t.id + t.steps.map(x => x.ask?.id || (x.state === 'ready' ? x.id : '')).join();
    if (s === 'ask' && !watching && !told.has(key)) { told.add(key); vscode.window.showInformationMessage(`"${t.title}" needs your OK.`, 'Open').then(a => a && threads.all.has(t.id) && show(t.id)); }
  });
  async function turboOk() {
    if (process.platform !== 'darwin') throw new Error('Turbo is only available on macOS for now.');
    if (context.globalState.get('turboOk')) return true;
    const a = await vscode.window.showWarningMessage('Turn on Turbo?', { modal: true, detail: 'The AIs will run commands and pass work on without asking. Their commands are kept inside the thread\'s folder, and deleting, publishing or going online still needs your OK.\n\nIn a folder without Git there is no separate copy, so your own files are changed directly.' }, 'Turn On');
    if (a !== 'Turn On') return false; await context.globalState.update('turboOk', true); return true;
  }
  function sent() { draft++; attach = []; fill = null; }
  // Blend Viewer and Image Comment add their comments here. Nothing is sent until the user presses Send.
  async function addToChat(note, files) {
    const list = Array.isArray(files) ? files : [note], md = list.find(u => /\.md$/i.test(u.fsPath)), png = list.find(u => /\.png$/i.test(u.fsPath));
    if (!md) throw new Error('There is no comment to add.');
    const n = notes.read(md.fsPath, png?.fsPath), t = shown && threads.all.get(shown);
    if (attach.length >= 4 && !attach.some(x => x.note === n.note)) throw new Error('A message can have up to four comments. Send these first.');
    if (!attach.some(x => x.note === n.note)) { attach.push(n); if (n.comment) fill = { id: n.note, text: n.comment }; }
    show(panel && t && inFolder(md.fsPath, t.project) ? t.id : null, true);
  }
  context.subscriptions.push(vscode.commands.registerCommand('aiThreads.addToChat', addToChat));
  async function act(m) {
    const t = m.thread && threads.get(m.thread);
    switch (m.type) {
      case 'ready': return sendThread();
      case 'turbo': if (m.on && !await turboOk()) return sendThread(); if (t) threads.setTurbo(t.id, m.on); else turbo = m.on; return sendThread();
      case 'pick': await context.globalState.update('picks', { ...picks(), [m.agent]: { model: m.model || null, effort: m.effort || null } }); if (t && m.step) threads.pick(t.id, m.step, m); return sendThread();
      case 'unclip': attach = attach.filter(n => n.note !== m.id); return sendThread();
      case 'side': await context.globalState.update('side', !!m.on); return sendThread();
      case 'create': {
        if (!folders().length) throw new Error('Open a folder first, so the AIs have a place to work.');
        const project = folders().length > 1 ? (await vscode.window.showWorkspaceFolderPick())?.uri.fsPath : folders()[0]; if (!project) return;
        const n = await threads.create({ text: m.text, lead: m.lead, turbo, project, attach, picks: picks() }); sent(); turbo = false; return show(n.id);
      }
      case 'message': await threads.message(t.id, m.step, m.text, attach, picks()); sent(); return sendThread();
      case 'answer': return threads.answer(t.id, m.step, m.ask, m.ok);
      case 'handoff': return threads.handoff(t.id, m.step, m.ok);
      case 'stop': return threads.stop(t.id, m.step);
      case 'apply': await vscode.workspace.saveAll(false); await threads.apply(t.id); return;
      case 'resolve': return threads.resolve(t.id);
      case 'discard': if (await vscode.window.showWarningMessage('Discard these changes?', { modal: true, detail: "The AIs' changes in this thread will be deleted. Your project is not affected. This can't be undone." }, 'Discard') === 'Discard') await threads.discard(t.id); return;
      case 'changes': { const s = m.step && threads.part(t, m.step), f = s && s.files.find(x => x.path === m.path); return f?.from ? changes(t, f.from, f.to, s.files, m.path) : s ? changes(t, s.base, s.commit, s.files, m.path) : changes(t, t.repo.applied, t.result.commit, t.result.files, m.path); }
      case 'chat': { const s = threads.part(t, m.step); if (s.session) await vscode.env.clipboard.writeText({ claude: `claude --resume ${s.session}`, codex: `codex resume ${s.session}`, antigravity: `agy --conversation ${s.session}` }[s.agent]); return; }
    }
  }
  // Shows before and after from Git, without touching any files.
  context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('ai-threads', { provideTextDocumentContent: u => { const q = new URLSearchParams(u.query); return copies.git(q.get('top'), ['show', `${q.get('at')}:${q.get('file')}`]).catch(() => ''); } }));
  async function changes(t, from, to, files, only) {
    const list = files.filter(f => (!only || f.path === only) && f.add !== null);
    if (!list.length) throw new Error('This file is not text, so its changes can\'t be shown. Add the changes to your project to open it.');
    const side = (f, at) => vscode.Uri.from({ scheme: 'ai-threads', path: '/' + f.path, query: new URLSearchParams({ top: t.repo.top, at, file: f.path }).toString() });
    if (list.length === 1) return vscode.commands.executeCommand('vscode.diff', side(list[0], from), side(list[0], to), `${path.basename(list[0].path)} (changes)`, { viewColumn: vscode.ViewColumn.Beside });
    return vscode.commands.executeCommand('vscode.changes', t.title, list.map(f => [side(f, to), side(f, from), side(f, to)]));
  }
  context.subscriptions.push(vscode.commands.registerCommand('aiThreads.new', () => { if (shown) sent(); show(null); }), vscode.commands.registerCommand('aiThreads.refresh', refresh), vscode.workspace.onDidChangeWorkspaceFolders(() => { sendList(); sendThread(); }));
}
function deactivate() { threads?.close(); }
module.exports = { activate, deactivate };
