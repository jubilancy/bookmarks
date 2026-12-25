/* glosse.me admin — a tiny git-backed CMS.
 * Talks straight to the GitHub REST API from the browser with a fine-grained
 * token kept in localStorage. Every save is a commit; pushing to the deploy
 * branch triggers the normal Pages workflow. No server, no build step.
 */
(() => {
'use strict';

/* ------------------------------------------------------------------ utils */
const CFG_KEY = 'glosse-cms-v1';
const DRAFT_KEY = 'glosse-cms-draft:';
const UPLOAD_DIR = 'assets/uploads';
const DEFAULTS = { repo: 'jubilancy/glosse.me', branch: 'main', token: '', theme: '' };
const NOT_SECTIONS = ['content', 'docs', 'assets', 'scripts', 'vendor', 'node_modules', 'admin', 'pretty-feed'];
const IMG_RE = /\.(png|jpe?g|gif|webp|avif|svg)$/i;
const MD_RE = /\.(md|markdown)$/i;

const $ = (s, r = document) => r.querySelector(s);

function el(tag, props, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(n.dataset, v);
    else if (k in n && k !== 'list' && k !== 'form') n[k] = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  const add = (k) => {
    if (k == null || k === false) return;
    if (Array.isArray(k)) return k.forEach(add);
    n.append(k.nodeType ? k : document.createTextNode(String(k)));
  };
  kids.forEach(add);
  return n;
}

const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const slugify = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const base = (p) => p.split('/').pop();
const ext = (p) => (base(p).match(/\.([^.]+)$/) || [, ''])[1].toLowerCase();
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

function bytesToB64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
const utf8ToB64 = (s) => bytesToB64(new TextEncoder().encode(s));
const b64ToUtf8 = (b) => new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\s/g, '')), (c) => c.charCodeAt(0)));

function toast(msg, kind, link) {
  const t = el('div', { class: 'toast' + (kind === 'err' ? ' err' : '') }, msg, link ? [' ', el('a', { href: link.href, target: '_blank', rel: 'noopener', text: link.text })] : null);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), kind === 'err' ? 9000 : 4500);
}

/* ---------------------------------------------------------------- dialogs */
function modal(title, content, buttons) {
  return new Promise((resolve) => {
    const d = el('dialog');
    const actions = el('div', { class: 'actions' });
    let result = null;
    const finish = (v) => { result = v; d.close(); };
    buttons.forEach((b) => actions.append(b.value === 'submit'
      ? el('button', { type: 'submit', class: b.class || '', text: b.label })
      : el('button', { type: 'button', class: b.class || '', text: b.label, onclick: () => finish(b.value) })));
    const form = el('form', { onsubmit: (e) => { e.preventDefault(); finish('submit'); } }, el('h2', { text: title }), content, actions);
    d.append(form);
    d.addEventListener('close', () => { d.remove(); resolve({ result, d }); });
    document.body.append(d);
    d.showModal();
    const first = d.querySelector('input:not([type=checkbox]),select,textarea');
    if (first) first.focus();
  });
}

async function askForm(title, fields, okLabel = 'OK') {
  const inputs = {};
  const body = el('div');
  for (const f of fields) {
    let ctl;
    if (f.type === 'select') ctl = el('select', null, f.options.map((o) => el('option', { value: o.value, text: o.label, selected: o.value === f.value })));
    else if (f.type === 'checkbox') ctl = el('input', { type: 'checkbox', checked: !!f.value });
    else ctl = el('input', { type: f.type || 'text', value: f.value ?? '', placeholder: f.placeholder || '', required: !!f.required });
    inputs[f.name] = ctl;
    const lbl = f.type === 'checkbox'
      ? el('label', { class: 'check', style: 'padding-top:0' }, ctl, f.label)
      : el('label', null, el('span', { class: 'lbl', text: f.label }), ctl);
    body.append(el('div', { class: 'row' }, lbl, f.hint ? el('div', { class: 'small muted', text: f.hint }) : null));
    if (f.onchange) ctl.addEventListener('input', () => f.onchange(inputs));
  }
  const { result } = await modal(title, body, [
    { label: 'Cancel', value: 'cancel' },
    { label: okLabel, value: 'submit', class: 'primary' },
  ]);
  if (result !== 'submit') return null;
  const out = {};
  for (const f of fields) out[f.name] = f.type === 'checkbox' ? inputs[f.name].checked : inputs[f.name].value.trim();
  return out;
}

async function confirmBox(title, text, ok = 'OK', danger = false) {
  const { result } = await modal(title, el('p', { text }), [
    { label: 'Cancel', value: 'cancel' },
    { label: ok, value: 'submit', class: danger ? 'primary danger' : 'primary' },
  ]);
  return result === 'submit';
}

/* ------------------------------------------------------------------ state */
const S = {
  cfg: { ...DEFAULTS },
  user: null,
  tree: [],
  groups: null,
  ignore: [],
  view: 'side',
  group: 'sec:' ,
  filter: '',
  doc: null,
  deploy: null,
  deployTimer: null,
  hash: '',
};

function loadCfg() {
  try { S.cfg = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(CFG_KEY) || '{}') }; } catch { S.cfg = { ...DEFAULTS }; }
  applyTheme();
}
const saveCfg = () => localStorage.setItem(CFG_KEY, JSON.stringify(S.cfg));
function applyTheme() {
  const t = S.cfg.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = t;
}

/* -------------------------------------------------------------------- api */
const rp = () => `/repos/${S.cfg.repo}`;
async function api(path, opts = {}) {
  const r = await fetch('https://api.github.com' + path, {
    method: opts.method || 'GET',
    headers: {
      Accept: opts.raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      Authorization: 'Bearer ' + S.cfg.token,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!r.ok) {
    let m = '';
    try { m = (await r.json()).message; } catch { /* no body */ }
    const e = new Error(m || r.statusText);
    e.status = r.status;
    throw e;
  }
  if (opts.raw) return r;
  return r.status === 204 ? null : r.json();
}

async function readFile(path) {
  const j = await api(`${rp()}/contents/${enc(path)}?ref=${encodeURIComponent(S.cfg.branch)}`);
  let text;
  if (j.encoding === 'base64' && j.content) text = b64ToUtf8(j.content);
  else text = await (await api(`${rp()}/contents/${enc(path)}?ref=${encodeURIComponent(S.cfg.branch)}`, { raw: true })).text();
  return { text, sha: j.sha };
}

const putFile = (path, b64, sha, message) =>
  api(`${rp()}/contents/${enc(path)}`, { method: 'PUT', body: { message, content: b64, branch: S.cfg.branch, ...(sha ? { sha } : {}) } });
const delFile = (path, sha, message) =>
  api(`${rp()}/contents/${enc(path)}`, { method: 'DELETE', body: { message, sha, branch: S.cfg.branch } });

const hasPath = (p) => S.tree.some((f) => f.path === p);
function treeSet(path, sha) {
  const f = S.tree.find((x) => x.path === path);
  if (f) f.sha = sha; else S.tree.push({ path, sha, type: 'blob' });
  buildGroups();
}
function treeDel(path) { S.tree = S.tree.filter((f) => f.path !== path); buildGroups(); }

async function loadTree() {
  const j = await api(`${rp()}/git/trees/${encodeURIComponent(S.cfg.branch)}?recursive=1`);
  S.tree = j.tree.filter((n) => n.type === 'blob');
  if (j.truncated) toast('Repo is large: file list was truncated.', 'err');
  buildGroups();
}

/* ----------------------------------------------------------------- groups */
function buildGroups() {
  const skip = new Set([...NOT_SECTIONS, ...S.ignore]);
  const secs = {};
  const pages = [], data = [], site = [], media = [];
  for (const f of S.tree) {
    const p = f.path, parts = p.split('/'), top = parts[0];
    if (parts.length === 1) {
      if (p === 'index.html') pages.push(f);
      else if (['_config.yml', 'README.md', 'ideas.md', 'robots.txt'].includes(p)) site.push(f);
      continue;
    }
    if (top === 'content' && /\.(md|markdown|html)$/i.test(p)) pages.push(f);
    else if (top === '_data' && /\.(ya?ml|json)$/i.test(p)) data.push(f);
    else if (top === 'docs' && MD_RE.test(p)) site.push(f);
    else if (p.startsWith(UPLOAD_DIR + '/') && IMG_RE.test(p)) media.push(f);
    else if (!top.startsWith('_') && !top.startsWith('.') && !skip.has(top) && MD_RE.test(p) && !/^readme\.(md|markdown)$/i.test(base(p))) (secs[top] ||= []).push(f);
  }
  const byName = (a, b) => a.path.localeCompare(b.path);
  const byNew = (a, b) => (base(a.path) === 'index.md' ? -1 : base(b.path) === 'index.md' ? 1 : base(b.path).localeCompare(base(a.path)));
  S.groups = {
    sections: Object.keys(secs).sort().map((n) => ({ id: 'sec:' + n, name: n, files: secs[n].sort(byNew) })),
    pages: pages.sort(byName), data: data.sort(byName), site: site.sort(byName), media: media.sort(byName),
  };
}

function groupInfo(id) {
  const g = S.groups;
  if (id.startsWith('sec:')) { const s = g.sections.find((x) => x.id === id); return s ? { id, title: s.name, files: s.files, kind: 'section', section: s.name } : null; }
  const map = { pages: ['pages', g.pages], data: ['data files', g.data], site: ['site files', g.site], media: ['media', g.media] };
  return map[id] ? { id, title: map[id][0], files: map[id][1], kind: id } : null;
}

function fileKind(path) {
  const e = ext(path), top = path.split('/')[0];
  const sec = S.groups.sections.find((s) => s.name === top && path.includes('/'));
  if (sec && MD_RE.test(path)) return { kind: 'doc', spec: 'post', section: top };
  if (path === 'index.html' || (top === 'content' && /^(md|markdown|html)$/.test(e))) return { kind: 'doc', spec: 'page', html: e === 'html' };
  if (/^(ya?ml|json)$/.test(e)) return { kind: 'code', lang: e === 'json' ? 'json' : 'yaml' };
  return { kind: 'code', lang: 'text' };
}

function liveUrl(path) {
  const top = path.split('/')[0];
  if (path === 'index.html') return '/';
  if (top === 'content') { const r = path.replace(/^content\//, '').replace(/\.(md|markdown|html)$/i, '').replace(/\/index$/, ''); return `/${r}/`; }
  const sec = S.groups.sections.find((s) => s.name === top);
  if (!sec) return null;
  let b = base(path).replace(/\.(md|markdown)$/i, '');
  if (b.toLowerCase() === 'index') return `/${top}/`;
  b = b.replace(/^\d{4}-\d{2}-\d{2}-/, '');
  return `/${top}/${slugify(b)}/`;
}

/* ------------------------------------------------------------ front matter */
const POST_FIELDS = [
  { key: 'title', label: 'Title', type: 'text', ph: '(first # heading, else filename)', wide: true },
  { key: 'description', label: 'Description', type: 'textarea', ph: '(first paragraph)', wide: true },
  { key: 'date', label: 'Date', type: 'date', keys: ['date', 'created'], hint: 'blank = filename date, else first commit. Future = scheduled' },
  { key: 'updated', label: 'Updated', type: 'date' },
  { key: 'tags', label: 'Tags', type: 'tags', wide: true },
  { key: 'category', label: 'Category', type: 'text', ph: '(the folder)' },
  { key: 'author', label: 'Author', type: 'text' },
  { key: 'source', label: 'Source URL', type: 'url' },
  { key: 'published', label: 'Originally published', type: 'text', ph: 'YYYY-MM-DD' },
  { key: 'draft', label: 'Draft (not published)', type: 'bool' },
];
const PAGE_FIELDS = [
  { key: 'layout', label: 'Layout', type: 'select', options: ['', 'page', 'prose', 'art', 'reading', 'collection', 'default'] },
  { key: 'title', label: 'Title', type: 'text' },
  { key: 'lede', label: 'Lede', type: 'textarea', wide: true },
  { key: 'description', label: 'Description', type: 'textarea', wide: true },
  { key: 'permalink', label: 'Permalink', type: 'text', ph: '(from filename)' },
  { key: 'scripts', label: 'Scripts (one per line)', type: 'lines', wide: true },
];

function parseDoc(text) {
  const m = text.match(/^﻿?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)([\s\S]*)$/);
  if (!m) return { fm: {}, body: text };
  let fm;
  try { fm = jsyaml.load(m[1] || '', { schema: jsyaml.JSON_SCHEMA }) || {}; } catch (e) { return { error: e.message }; }
  if (typeof fm !== 'object' || Array.isArray(fm)) return { error: 'Front matter is not a key/value map.' };
  return { fm, body: m[2] };
}

const toList = (v) => (Array.isArray(v) ? v.map(String) : v == null || v === '' ? [] : String(v).split(',').map((s) => s.trim()).filter(Boolean));
const dumpYaml = (o) => jsyaml.dump(o, { lineWidth: -1, noRefs: true, schema: jsyaml.JSON_SCHEMA });

function makeDoc(path, f, meta) {
  const crlf = /\r\n/.test(f.text);
  const text = f.text.replace(/\r\n/g, '\n');
  const d = { path, orig: path, sha: f.sha, meta, isNew: !f.sha, crlf, msg: '', preview: false, dateKey: 'date' };
  if (meta.kind !== 'doc') { d.body = text; return finishDoc(d); }
  const p = parseDoc(text);
  if (p.error) { d.meta = { kind: 'code', lang: 'text' }; d.body = text; d.parseError = p.error; return finishDoc(d); }
  const spec = meta.spec === 'post' ? POST_FIELDS : PAGE_FIELDS;
  const fm = { ...p.fm };
  d.order = Object.keys(fm);
  d.vals = {};
  for (const f2 of spec) {
    const keys = f2.keys || [f2.key];
    let v;
    for (const k of keys) if (k in fm) { if (v === undefined) { v = fm[k]; if (f2.key === 'date') d.dateKey = k; } delete fm[k]; }
    if (f2.key === 'published' && typeof v === 'boolean') { fm.published = v; v = undefined; }
    if (f2.type === 'tags') v = toList(v);
    else if (f2.type === 'lines') v = toList(v).join('\n');
    else if (f2.type === 'bool') v = v === true;
    else v = v == null ? '' : String(v);
    d.vals[f2.key] = v;
  }
  d.extra = Object.keys(fm).length ? dumpYaml(fm).trimEnd() : '';
  d.body = p.body;
  d.dateOrig = d.vals.date || '';
  return finishDoc(d);
}
function finishDoc(d) { d.snap = snapshot(d); return d; }
const snapshot = (d) => JSON.stringify([d.path, d.vals || null, d.extra || '', d.body, d.dateKey]);
const isDirty = (d) => snapshot(d) !== d.snap;

function serialize(d) {
  let text;
  if (d.meta.kind !== 'doc') text = d.body;
  else {
    const spec = d.meta.spec === 'post' ? POST_FIELDS : PAGE_FIELDS;
    const out = {};
    for (const f of spec) {
      let v = d.vals[f.key];
      if (f.type === 'bool') { if (v) out[f.key] = true; continue; }
      if (f.type === 'lines') v = toList(v.split('\n'));
      if (f.type === 'tags') v = toList(v);
      if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
      if (f.key === 'date' && d.dateOrig && String(v) === d.dateOrig.slice(0, 10)) v = d.dateOrig;
      out[f.key === 'date' ? d.dateKey : f.key] = v;
    }
    let extra = {};
    if (d.extra.trim()) {
      extra = jsyaml.load(d.extra, { schema: jsyaml.JSON_SCHEMA });
      if (!extra || typeof extra !== 'object' || Array.isArray(extra)) throw new Error('"Other keys" must be YAML key: value lines.');
    }
    Object.assign(out, extra);
    const ordered = {};
    for (const k of d.order || []) if (k in out) ordered[k] = out[k];
    for (const k of Object.keys(out)) if (!(k in ordered)) ordered[k] = out[k];
    const fm = Object.keys(ordered).length ? dumpYaml(ordered) : '';
    text = (fm ? `---\n${fm}---\n` : '') + d.body;
  }
  return d.crlf ? text.replace(/\n/g, '\r\n') : text;
}

/* ------------------------------------------------------------------ login */
function renderLogin(err) {
  const tok = el('input', { type: 'password', placeholder: 'github_pat_…', autocomplete: 'off', spellcheck: false });
  const repo = el('input', { type: 'text', value: S.cfg.repo });
  const branch = el('input', { type: 'text', value: S.cfg.branch });
  const msg = el('div', { class: 'err', text: err || '' });
  const submit = async () => {
    S.cfg.token = tok.value.trim(); S.cfg.repo = repo.value.trim(); S.cfg.branch = branch.value.trim() || 'main';
    if (!S.cfg.token) { msg.textContent = 'Paste a token first.'; return; }
    msg.textContent = 'Connecting…';
    saveCfg();
    await connect();
  };
  $('#app').replaceChildren(el('div', { class: 'login' },
    el('h1', { text: 'glosse.me / admin' }),
    el('p', { class: 'muted', text: 'Edits this site’s repository directly. Every save is a commit, and the normal deploy publishes it.' }),
    el('ol', null,
      el('li', null, 'Create a fine-grained personal access token on GitHub limited to this one repository, with ', el('b', { text: 'Contents: Read and write' }), '. (Optional: ', el('b', { text: 'Actions: Read' }), ' to show deploy status.)'),
      el('li', null, 'Paste it below. It stays in this browser’s local storage and is only ever sent to api.github.com.')),
    el('p', { class: 'small muted' }, 'Which permissions each call needs: ', el('a', { href: 'https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens', target: '_blank', rel: 'noopener', text: 'GitHub docs' }), '.'),
    el('label', null, el('span', { class: 'lbl', text: 'Token' }), tok),
    el('details', null, el('summary', { class: 'muted', text: 'Repository & branch' }),
      el('div', { class: 'row', style: 'margin-top:8px' }, el('label', { style: 'flex:2' }, el('span', { class: 'lbl', text: 'Repository' }), repo), el('label', { style: 'flex:1' }, el('span', { class: 'lbl', text: 'Branch' }), branch))),
    el('div', { class: 'row' }, el('button', { class: 'primary', text: 'Sign in', onclick: submit })),
    msg));
  tok.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  tok.focus();
}

async function connect() {
  try {
    S.user = await api('/user');
    const r = await api(rp());
    if (!r.permissions || !r.permissions.push) throw new Error('This token can read the repo but not write to it. It needs Contents: Read and write.');
    await loadTree();
    try {
      const cfg = await readFile('_config.yml');
      const y = jsyaml.load(cfg.text) || {};
      S.ignore = Array.isArray(y.sections_ignore) ? y.sections_ignore.map(String) : [];
      buildGroups();
    } catch { /* optional */ }
  } catch (e) {
    S.cfg.token = '';
    saveCfg();
    renderLogin(e.status === 401 ? 'GitHub rejected that token.' : e.status === 404 ? 'Repository or branch not found (or the token can’t see it).' : e.message);
    return;
  }
  renderShell();
  route();
  checkDeploy();
}

/* ------------------------------------------------------------------ shell */
function renderShell() {
  const shell = el('div', { class: 'shell', dataset: { view: S.view } },
    el('div', { class: 'topbar' },
      el('button', { class: 'ghost icon only-mobile', id: 'backBtn', text: '←', title: 'Back', onclick: back }),
      el('a', { class: 'brand', href: '#', text: 'glosse.me / admin' }),
      el('span', { class: 'pill hide-mobile', title: 'Repository and branch' }, `${S.cfg.repo}@${S.cfg.branch}`),
      el('a', { class: 'pill', id: 'deploy', hidden: true, target: '_blank', rel: 'noopener' }),
      el('span', { class: 'spacer' }),
      el('a', { class: 'pill hide-mobile', href: '/', target: '_blank', rel: 'noopener', text: 'view site ↗' }),
      el('button', { class: 'ghost', title: 'Toggle light/dark', text: 'theme', onclick: () => { S.cfg.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'; saveCfg(); applyTheme(); } }),
      el('button', { class: 'ghost', text: 'settings', onclick: settings })),
    el('nav', { class: 'side', id: 'side' }),
    el('section', { class: 'list', id: 'list' }),
    el('main', { class: 'main', id: 'main' }));
  $('#app').replaceChildren(shell);
  renderSide(); renderList(); renderMain();
}

function setView(v) { S.view = v; const sh = $('.shell'); if (sh) sh.dataset.view = v; }
function back() {
  if (S.view === 'main') { go('#' + groupHash(S.group)); setView('list'); }
  else if (S.view === 'list') setView('side');
}

async function settings() {
  if (!discardOk()) return;
  const repo = el('input', { type: 'text', value: S.cfg.repo });
  const branch = el('input', { type: 'text', value: S.cfg.branch });
  const body = el('div', null,
    el('div', { class: 'row' }, el('label', null, el('span', { class: 'lbl', text: 'Repository' }), repo)),
    el('div', { class: 'row' }, el('label', null, el('span', { class: 'lbl', text: 'Branch' }), branch),
      el('div', { class: 'small muted', text: 'Saves commit here. The deploy workflow publishes pushes to main; use another branch to stage changes.' })),
    el('div', { class: 'small muted', text: 'Signed in as ' + (S.user ? S.user.login : '?') + '.' }));
  const { result } = await modal('Settings', body, [
    { label: 'Cancel', value: 'cancel' },
    { label: 'Sign out', value: 'signout', class: 'danger' },
    { label: 'Save', value: 'submit', class: 'primary' },
  ]);
  if (result === 'signout') { S.cfg.token = ''; saveCfg(); S.doc = null; renderLogin(); return; }
  if (result !== 'submit') return;
  const changed = repo.value.trim() !== S.cfg.repo || branch.value.trim() !== S.cfg.branch;
  S.cfg.repo = repo.value.trim() || S.cfg.repo; S.cfg.branch = branch.value.trim() || S.cfg.branch; saveCfg();
  if (changed) { S.doc = null; await connect(); }
}

function renderSide() {
  const side = $('#side'); if (!side) return;
  const item = (id, label, count) => el('button', { 'aria-current': S.group === id ? 'true' : 'false', onclick: () => { go('#' + groupHash(id)); setView('list'); } }, el('span', { text: label }), count != null ? el('span', { class: 'count', text: count }) : null);
  side.replaceChildren(
    el('h3', { text: 'Writing' }),
    ...S.groups.sections.map((s) => item(s.id, s.name, s.files.length)),
    el('h3', { text: 'Site' }),
    item('pages', 'pages', S.groups.pages.length),
    item('data', 'data files', S.groups.data.length),
    item('media', 'media', S.groups.media.length),
    item('site', 'site files', S.groups.site.length),
    el('h3', { text: 'New' }),
    el('button', { onclick: () => newItem('sec:'), text: '+ new post' }),
    el('button', { onclick: () => newItem('pages'), text: '+ new page' }));
}

const groupHash = (id) => (id.startsWith('sec:') ? 'sec/' + id.slice(4) : id);
const hashGroup = (h) => (h.startsWith('sec/') ? 'sec:' + h.slice(4) : h);

function renderList() {
  const list = $('#list'); if (!list) return;
  const info = groupInfo(S.group) || groupInfo(S.groups.sections[0] ? S.groups.sections[0].id : 'pages');
  if (!info) { list.replaceChildren(el('div', { class: 'empty', text: 'Nothing here yet.' })); return; }
  if (info.id !== S.group) S.group = info.id;
  if (info.kind === 'media') { list.replaceChildren(el('header', null, el('h2', { text: 'media' })), el('div', { class: 'empty', text: 'Uploads live in ' + UPLOAD_DIR + '/.' })); return; }
  const q = S.filter.toLowerCase();
  const files = info.files.filter((f) => !q || f.path.toLowerCase().includes(q));
  const search = el('input', { type: 'search', placeholder: 'filter…', value: S.filter, 'aria-label': 'Filter files', oninput: (e) => { S.filter = e.target.value; renderList(); const i = $('#list input[type=search]'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); } });
  const canNew = info.kind === 'section' || info.kind === 'pages';
  list.replaceChildren(
    el('header', null, el('h2', { text: info.title }), canNew ? el('button', { class: 'primary', text: '+ new', onclick: () => newItem(info.id) }) : null),
    el('div', { class: 'filter' }, search),
    files.length
      ? el('ul', null, files.map((f) => {
        const b = base(f.path);
        const m = b.match(/^(\d{4}-\d{2}-\d{2})-(.*)$/);
        const meta = b.startsWith('_') ? 'hidden (leading _)' : m ? m[1] : info.kind === 'section' ? (/^index\./i.test(b) ? 'section intro' : '') : '';
        const label = info.kind === 'pages' || info.kind === 'site' ? f.path : (m ? m[2] : b);
        return el('li', null, el('button', { 'aria-current': S.doc && S.doc.orig === f.path ? 'true' : 'false', onclick: () => { go('#edit/' + f.path); } },
          el('span', { class: 'name', text: label }), meta ? el('span', { class: 'meta', text: meta }) : null));
      }))
      : el('div', { class: 'empty', text: q ? 'No matches.' : 'Nothing here yet.' }));
}

function renderMain() {
  const main = $('#main'); if (!main) return;
  if (S.group === 'media' && !S.doc) { renderMedia(main); return; }
  if (!S.doc) { main.replaceChildren(el('div', { class: 'placeholder' }, el('p', { text: 'Pick something to edit, or start something new.' }), el('p', { class: 'small' }, el('span', { class: 'kbd', text: '⌘/Ctrl S' }), ' saves'))); return; }
  renderEditor(main);
}

/* ----------------------------------------------------------------- router */
function go(h) { if (location.hash === h) route(); else location.hash = h; }

function discardOk() { return !S.doc || !isDirty(S.doc) || confirm('You have unsaved changes. Discard them?'); }

async function route() {
  if (!S.cfg.token || !S.groups) return;
  const h = decodeURIComponent(location.hash.slice(1));
  if (S.doc && isDirty(S.doc) && S.hash !== h && S.hash && !h.startsWith('edit/' + S.doc.orig)) {
    if (!confirm('You have unsaved changes. Discard them?')) { history.replaceState(null, '', '#' + encodeURI(S.hash)); return; }
  }
  S.hash = h;
  if (h.startsWith('edit/')) {
    const path = h.slice(5);
    if (S.doc && S.doc.orig === path) { setView('main'); return; }
    await openFile(path);
    return;
  }
  S.doc = null;
  S.group = h ? hashGroup(h) : (S.groups.sections[0] ? S.groups.sections[0].id : 'pages');
  if (!groupInfo(S.group)) S.group = 'pages';
  renderSide(); renderList(); renderMain();
  setView(h ? 'list' : S.view === 'main' ? 'list' : S.view);
}
window.addEventListener('hashchange', route);
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && S.doc && !document.querySelector('dialog[open]')) { e.preventDefault(); save(); }
});
window.addEventListener('beforeunload', (e) => { if (S.doc && isDirty(S.doc)) { e.preventDefault(); e.returnValue = ''; } });

/* -------------------------------------------------------------- open file */
async function openFile(path) {
  let f;
  try { f = await readFile(path); } catch (e) { toast(`Couldn’t open ${path}: ${e.message}`, 'err'); go('#'); return; }
  const meta = fileKind(path);
  S.doc = makeDoc(path, f, meta);
  const grp = path.startsWith('content/') || path === 'index.html' ? 'pages' : path.startsWith('_data/') ? 'data' : meta.section ? 'sec:' + meta.section : 'site';
  S.group = grp;
  const draft = localStorage.getItem(DRAFT_KEY + path);
  if (draft) {
    try {
      const d = JSON.parse(draft), s = d.state;
      const saved = JSON.stringify([s.path, s.vals || null, s.extra || '', s.body, s.dateKey]);
      if (d.base === S.doc.sha && saved !== S.doc.snap) S.doc.restore = d;
    } catch { /* ignore */ }
  }
  renderSide(); renderList(); renderMain(); setView('main');
}

/* ----------------------------------------------------------------- editor */
function renderEditor(main) {
  const d = S.doc, isDoc = d.meta.kind === 'doc';
  const mdBody = isDoc && !d.meta.html;
  const stateEl = el('span', { class: 'state' });
  const saveBtn = el('button', { class: 'primary', onclick: save });
  const validEl = el('div', { class: 'valid' });
  const countEl = el('span', { class: 'small muted' });
  const url = !d.isNew ? liveUrl(d.orig) : null;

  const pathInput = el('input', { type: 'text', value: d.path, 'aria-label': 'File path', spellcheck: false, oninput: (e) => { d.path = e.target.value.trim(); touched(); } });

  let ta, previewEl, panes;
  const body = el('div', { class: 'ed-body' });

  if (d.parseError) body.append(el('div', { class: 'banner err', text: 'Front matter couldn’t be parsed (' + d.parseError + '). Opened as plain text; fix it here.' }));
  if (d.restore) {
    body.append(el('div', { class: 'banner' }, `Unsaved edits from ${new Date(d.restore.at).toLocaleString()} were found on this browser.`,
      el('button', { text: 'Restore', onclick: () => { Object.assign(d, d.restore.state); d.restore = null; renderEditor(main); } }),
      el('button', { text: 'Discard', onclick: (e) => { localStorage.removeItem(DRAFT_KEY + d.orig); d.restore = null; e.target.closest('.banner').remove(); } })));
  }

  if (isDoc) {
    const spec = d.meta.spec === 'post' ? POST_FIELDS : PAGE_FIELDS;
    const grid = el('div', { class: 'grid' });
    for (const f of spec) grid.append(fieldControl(f, d, touched));
    const extra = el('textarea', { class: 'mono', rows: 3, spellcheck: false, value: d.extra, placeholder: 'key: value', oninput: (e) => { d.extra = e.target.value; touched(); } });
    grid.append(el('label', { class: 'wide' }, el('span', { class: 'lbl', text: 'Other keys (YAML, kept as-is)' }), extra));
    body.append(el('details', { class: 'fields' }, el('summary', { text: 'Front matter' + (d.vals.title ? ' · ' + d.vals.title : '') }), grid));
  }

  ta = el('textarea', {
    class: mdBody ? '' : 'code-area', value: d.body, spellcheck: isDoc, 'aria-label': 'Content',
    oninput: (e) => { d.body = e.target.value; touched(); },
    onkeydown: (e) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && mdBody && e.key === 'b') { e.preventDefault(); wrap('**', '**', 'bold'); }
      else if (mod && mdBody && e.key === 'i') { e.preventDefault(); wrap('*', '*', 'italic'); }
      else if (mod && mdBody && e.key === 'k') { e.preventDefault(); link(); }
      else if (e.key === 'Tab' && !mdBody) { e.preventDefault(); ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); }
    },
    onpaste: (e) => { const imgs = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/')); if (imgs.length && mdBody) { e.preventDefault(); uploadInto(imgs); } },
  });

  const wrap = (a, b = a, ph = '') => {
    const s = ta.selectionStart, e = ta.selectionEnd, sel = ta.value.slice(s, e) || ph;
    ta.setRangeText(a + sel + b, s, e, 'end');
    ta.setSelectionRange(s + a.length, s + a.length + sel.length);
    ta.focus(); ta.dispatchEvent(new Event('input'));
  };
  const prefix = (fn) => {
    const v = ta.value; let s = v.lastIndexOf('\n', ta.selectionStart - 1) + 1; let e = v.indexOf('\n', ta.selectionEnd); if (e < 0) e = v.length;
    const lines = v.slice(s, e).split('\n').map(fn).join('\n');
    ta.setRangeText(lines, s, e, 'select'); ta.focus(); ta.dispatchEvent(new Event('input'));
  };
  const link = () => {
    const s = ta.selectionStart, e = ta.selectionEnd, sel = ta.value.slice(s, e);
    if (/^https?:\/\//.test(sel)) { ta.setRangeText(`[link](${sel})`, s, e, 'end'); }
    else { const t = sel || 'text'; ta.setRangeText(`[${t}](https://)`, s, e, 'end'); ta.setSelectionRange(s + t.length + 3, s + t.length + 11); }
    ta.focus(); ta.dispatchEvent(new Event('input'));
  };
  const footnote = () => {
    const nums = [...ta.value.matchAll(/\[\^(\d+)\]/g)].map((m) => +m[1]); const n = (nums.length ? Math.max(...nums) : 0) + 1;
    const s = ta.selectionStart; ta.setRangeText(`[^${n}]`, s, ta.selectionEnd, 'end');
    const end = ta.value.length; const add = (ta.value.endsWith('\n') ? '\n' : '\n\n') + `[^${n}]: `;
    ta.setRangeText(add, end, end, 'end'); ta.focus(); ta.dispatchEvent(new Event('input'));
  };
  const detailsBlock = () => {
    const s = ta.selectionStart, e = ta.selectionEnd, sel = ta.value.slice(s, e) || 'contents';
    ta.setRangeText(`\n<details>\n<summary>title</summary>\n\n${sel}\n\n</details>\n`, s, e, 'end'); ta.focus(); ta.dispatchEvent(new Event('input'));
  };
  const fileInput = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: (e) => { uploadInto([...e.target.files]); e.target.value = ''; } });
  async function uploadInto(files) {
    for (const f of files) {
      try {
        const p = await uploadImage(f);
        const alt = f.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');
        const s = ta.selectionStart; ta.setRangeText(`![${alt}](/${p})\n`, s, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input'));
      } catch (e) { toast('Upload failed: ' + e.message, 'err'); }
    }
  }

  const tbBtn = (label, title, fn, extra) => el('button', { type: 'button', class: 'ghost icon', title, text: label, onclick: fn, ...extra });
  const toolbar = mdBody
    ? el('div', { class: 'toolbar' },
      tbBtn('H', 'Heading', () => prefix((l) => (/^#{1,5} /.test(l) ? l.replace(/^(#{1,5}) /, '$1# ') : '## ' + l.replace(/^#+ /, '')))),
      tbBtn('B', 'Bold (⌘B)', () => wrap('**', '**', 'bold'), { style: 'font-weight:700' }),
      tbBtn('I', 'Italic (⌘I)', () => wrap('*', '*', 'italic'), { style: 'font-style:italic' }),
      tbBtn('🔗', 'Link (⌘K)', link),
      tbBtn('❝', 'Quote', () => prefix((l) => '> ' + l)),
      tbBtn('<>', 'Code', () => (ta.value.slice(ta.selectionStart, ta.selectionEnd).includes('\n') ? wrap('```\n', '\n```', 'code') : wrap('`', '`', 'code'))),
      tbBtn('•', 'Bulleted list', () => prefix((l) => '- ' + l)),
      tbBtn('1.', 'Numbered list', () => { let i = 0; prefix((l) => `${++i}. ${l}`); }),
      el('span', { class: 'sep' }),
      tbBtn('fn', 'Footnote', footnote),
      tbBtn('▸', 'Collapsible <details>', detailsBlock),
      tbBtn('🖼', 'Upload image', () => fileInput.click()),
      fileInput,
      el('span', { class: 'grow' }),
      el('button', { type: 'button', class: 'ghost', text: d.preview ? 'hide preview' : 'preview', onclick: () => { d.preview = !d.preview; renderEditor(main); } }))
    : null;

  panes = el('div', { class: 'panes' + (d.preview && mdBody ? ' split' : '') }, ta);
  previewEl = el('div', { class: 'preview' });
  if (d.preview && mdBody) panes.append(previewEl);
  if (mdBody) {
    ['dragover', 'dragenter'].forEach((ev) => panes.addEventListener(ev, (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); panes.classList.add('dropping'); } }));
    ['dragleave', 'drop'].forEach((ev) => panes.addEventListener(ev, () => panes.classList.remove('dropping')));
    panes.addEventListener('drop', (e) => { const imgs = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/')); if (imgs.length) { e.preventDefault(); uploadInto(imgs); } });
  }
  if (toolbar) body.append(toolbar);
  body.append(panes, validEl);

  /* data-file helper: add an entry to a list */
  const headExtra = [];
  if (d.meta.kind === 'code' && d.meta.lang === 'yaml') {
    const tpl = listTemplate(d.body);
    if (tpl) headExtra.push(el('button', { text: '+ add entry', onclick: () => addEntry(tpl) }));
  }

  async function addEntry(tpl) {
    const fields = tpl.keys.map((k) => ({ name: k, label: k === '_' ? 'value' : k, value: '' }));
    const v = await askForm('Add entry', fields, 'Add');
    if (!v) return;
    const q = (k, x) => (tpl.nums.has(k) && x !== '' && !isNaN(+x) ? String(+x) : JSON.stringify(x));
    const line = tpl.scalar ? `${tpl.indent}- ${/^https?:\/\/[^\s#]+$/.test(v._) ? v._ : JSON.stringify(v._)}`
      : `${tpl.indent}- { ${tpl.keys.filter((k) => v[k] !== '').map((k) => `${k}: ${q(k, v[k])}`).join(', ')} }`;
    const lines = d.body.split('\n');
    lines.splice(tpl.after + 1, 0, line);
    d.body = lines.join('\n'); ta.value = d.body; touched();
    ta.focus(); ta.scrollTop = ta.scrollHeight;
  }

  const head = el('div', { class: 'ed-head' },
    el('button', { class: 'ghost icon only-mobile', text: '←', onclick: back }),
    el('div', { class: 'path' }, pathInput),
    stateEl,
    ...headExtra,
    url ? el('a', { class: 'pill', href: url, target: '_blank', rel: 'noopener', text: 'view ↗' }) : null,
    !d.isNew ? el('button', { class: 'danger', text: 'delete', onclick: remove }) : null);

  const foot = el('div', { class: 'ed-foot' },
    el('label', { class: 'msg' }, el('input', { type: 'text', placeholder: 'commit message (optional)', value: d.msg, 'aria-label': 'Commit message', oninput: (e) => { d.msg = e.target.value; } })),
    countEl, saveBtn);

  main.replaceChildren(head, body, foot);

  const renderPreview = debounce(() => {
    if (!d.preview || !mdBody) return;
    previewEl.innerHTML = DOMPurify.sanitize(marked.parse(d.body || '', { gfm: true }), { USE_PROFILES: { html: true } });
  }, 150);

  const persist = debounce(() => {
    if (d.restore) return; // keep the stored draft until the banner is answered
    if (!isDirty(d)) { localStorage.removeItem(DRAFT_KEY + d.orig); return; }
    try { localStorage.setItem(DRAFT_KEY + d.orig, JSON.stringify({ base: d.sha, snap: d.snap, at: Date.now(), state: { path: d.path, vals: d.vals, extra: d.extra, body: d.body, dateKey: d.dateKey } })); } catch { /* quota */ }
  }, 800);

  function touched() {
    const dirty = isDirty(d);
    stateEl.textContent = d.isNew && !dirty ? 'new' : dirty ? '● unsaved' : 'saved';
    stateEl.className = 'state' + (dirty ? ' dirty' : '');
    const v = d.vals || {};
    const future = v.date && v.date > today();
    saveBtn.textContent = v.draft ? 'Save draft' : future ? 'Schedule' : d.isNew ? 'Publish' : 'Save';
    if (!isDoc) saveBtn.textContent = d.isNew ? 'Create' : 'Save';
    const words = (d.body.trim().match(/\S+/g) || []).length;
    countEl.textContent = `${words} words · ${d.body.length} chars`;
    validate();
    renderPreview(); persist();
  }
  function validate() {
    if (d.meta.kind !== 'code' || d.meta.lang === 'text') { validEl.textContent = ''; return; }
    try {
      if (d.meta.lang === 'json') JSON.parse(d.body); else jsyaml.loadAll(d.body);
      validEl.textContent = '✓ valid ' + d.meta.lang; validEl.className = 'valid good';
    } catch (e) { validEl.textContent = '✗ ' + e.message.split('\n')[0]; validEl.className = 'valid bad'; }
  }
  touched();
}

function fieldControl(f, d, touched) {
  const set = (v) => { d.vals[f.key] = v; touched(); };
  const wide = f.wide ? 'wide' : '';
  const v = d.vals[f.key];
  if (f.type === 'bool') return el('label', { class: 'check ' + wide }, el('input', { type: 'checkbox', checked: v, onchange: (e) => set(e.target.checked) }), f.label);
  let ctl;
  if (f.type === 'textarea' || f.type === 'lines') ctl = el('textarea', { rows: f.type === 'lines' ? 2 : 2, value: v, placeholder: f.ph || '', oninput: (e) => set(e.target.value) });
  else if (f.type === 'select') ctl = el('select', { onchange: (e) => set(e.target.value) }, f.options.map((o) => el('option', { value: o, text: o || '(default)', selected: o === v })));
  else if (f.type === 'tags') return el('div', { class: wide }, el('span', { class: 'lbl', text: f.label }), tagsInput(v, set));
  else {
    ctl = el('input', { type: f.type === 'date' ? 'date' : f.type === 'url' ? 'url' : 'text', value: f.type === 'date' ? String(v).slice(0, 10) : v, placeholder: f.ph || '', oninput: (e) => set(e.target.value) });
  }
  return el('label', { class: wide }, el('span', { class: 'lbl', text: f.label }), ctl, f.hint ? el('span', { class: 'small muted', text: f.hint }) : null);
}

function tagsInput(values, onChange) {
  let tags = [...values];
  const box = el('div', { class: 'chips' });
  const input = el('input', { type: 'text', placeholder: 'add tag…', 'aria-label': 'Add tag' });
  const render = () => {
    box.replaceChildren(...tags.map((t, i) => el('span', { class: 'chip' }, t, el('button', { type: 'button', title: 'Remove', text: '×', onclick: () => { tags.splice(i, 1); render(); onChange([...tags]); } }))), input);
  };
  const commit = () => { const parts = input.value.split(',').map((s) => s.trim()).filter(Boolean); if (parts.length) { parts.forEach((p) => { if (!tags.includes(p)) tags.push(p); }); input.value = ''; render(); onChange([...tags]); input.focus(); } };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commit(); }
    else if (e.key === 'Backspace' && !input.value && tags.length) { tags.pop(); render(); onChange([...tags]); input.focus(); }
  });
  input.addEventListener('blur', commit);
  render();
  return box;
}

/* last single-line list item in a YAML data file → a template for "add entry" */
function listTemplate(text) {
  const lines = text.split('\n');
  let i = lines.length - 1;
  while (i >= 0 && (!lines[i].trim() || /^\s*#/.test(lines[i]))) i--;
  if (i < 0) return null;
  const m = lines[i].match(/^(\s*)-\s+(.*)$/);
  if (!m) return null;
  let item;
  try { item = jsyaml.load(m[2]); } catch { return null; }
  if (item && typeof item === 'object' && !Array.isArray(item) && /^\{.*\}$/.test(m[2].trim())) {
    return { indent: m[1], after: i, keys: Object.keys(item), nums: new Set(Object.keys(item).filter((k) => typeof item[k] === 'number')), scalar: false };
  }
  if (typeof item === 'string' && !/^[{[]/.test(m[2])) return { indent: m[1], after: i, keys: ['_'], nums: new Set(), scalar: true, label: 'value' };
  return null;
}

/* ------------------------------------------------------------------- save */
async function save() {
  const d = S.doc; if (!d) return;
  const btns = document.querySelectorAll('.ed-foot button'); btns.forEach((b) => (b.disabled = true));
  try {
    d.path = d.path.replace(/^\/+/, '');
    if (!d.path) throw new Error('Give the file a path.');
    if (d.path !== d.orig && hasPath(d.path)) throw new Error(`${d.path} already exists.`);
    if (d.meta.kind === 'code' && d.meta.lang !== 'text') {
      try { if (d.meta.lang === 'json') JSON.parse(d.body); else jsyaml.loadAll(d.body); } catch (e) { throw new Error('Fix the syntax first: ' + e.message.split('\n')[0]); }
    }
    const text = serialize(d);
    const moved = !d.isNew && d.path !== d.orig;
    const verb = d.isNew ? 'Add' : moved ? 'Move' : 'Update';
    const message = d.msg.trim() || `${verb} ${d.path} (cms)`;
    const res = await putFile(d.path, utf8ToB64(text), moved || d.isNew ? undefined : d.sha, message);
    if (moved) await delFile(d.orig, d.sha, `Remove ${d.orig} (moved to ${d.path}, cms)`).then(() => treeDel(d.orig));
    localStorage.removeItem(DRAFT_KEY + d.orig);
    d.sha = res.content.sha; d.orig = d.path; d.isNew = false; d.msg = '';
    d.snap = snapshot(d); d.restore = null;
    treeSet(d.path, d.sha);
    history.replaceState(null, '', '#edit/' + encodeURI(d.path)); S.hash = 'edit/' + d.path;
    const ta0 = $('.panes textarea'); const keep = ta0 && [ta0.selectionStart, ta0.selectionEnd, ta0.scrollTop];
    renderSide(); renderList(); renderMain();
    const ta1 = $('.panes textarea'); if (keep && ta1) { ta1.setSelectionRange(keep[0], keep[1]); ta1.scrollTop = keep[2]; }
    toast(S.cfg.branch === 'main' ? 'Saved. Deploying…' : `Saved to ${S.cfg.branch}.`, 'ok', res.commit && { href: res.commit.html_url, text: 'commit ↗' });
    checkDeploy(true);
  } catch (e) {
    const stale = e.status === 409 || e.status === 422;
    toast(stale ? 'That file changed on GitHub since you opened it. Copy your edits, then reload the file.' : e.message, 'err');
  } finally {
    document.querySelectorAll('.ed-foot button').forEach((b) => (b.disabled = false));
  }
}

async function remove() {
  const d = S.doc; if (!d || d.isNew) return;
  if (!(await confirmBox('Delete file?', `${d.orig} will be removed in a new commit. Git history keeps it.`, 'Delete', true))) return;
  try {
    const res = await delFile(d.orig, d.sha, `Delete ${d.orig} (cms)`);
    localStorage.removeItem(DRAFT_KEY + d.orig);
    treeDel(d.orig); S.doc = null;
    toast('Deleted.', 'ok', res.commit && { href: res.commit.html_url, text: 'commit ↗' });
    go('#' + groupHash(S.group)); checkDeploy(true);
  } catch (e) { toast(e.message, 'err'); }
}

/* -------------------------------------------------------------------- new */
const TYPES = [
  { key: 'text', label: 'Text', color: '#111', glyph: 'Aa' },
  { key: 'photo', label: 'Photo', color: '#ff492f', glyph: '◉', hint: 'upload' },
  { key: 'quote', label: 'Quote', color: '#ff8a00', glyph: '“' },
  { key: 'link', label: 'Link', color: '#00cf35', glyph: '↗' },
  { key: 'chat', label: 'Chat', color: '#00b8ff', glyph: '“”' , glyphText: 'hi!' },
  { key: 'audio', label: 'Audio', color: '#7c5cff', glyph: '♪' },
  { key: 'video', label: 'Video', color: '#ff62ce', glyph: '▶' },
];

function pickType() {
  return new Promise((resolve) => {
    let chosen = null;
    const d = el('dialog', { class: 'picker', 'aria-label': 'Choose a post type' });
    d.append(el('div', { class: 'types' }, TYPES.map((t) => el('button', { type: 'button', onclick: () => { chosen = t.key; d.close(); } },
      el('span', { class: 'dot', style: 'background:' + t.color, text: t.glyphText || t.glyph }), el('span', { text: t.label })))),
      el('button', { type: 'button', class: 'close ghost', text: 'cancel', onclick: () => d.close() }));
    d.addEventListener('close', () => { d.remove(); resolve(chosen); });
    document.body.append(d); d.showModal();
  });
}

async function newItem(id) {
  if (!discardOk()) return;
  if (id.startsWith('sec:')) {
    const type = await pickType();
    if (!type) return;
    const secs = S.groups.sections.map((s) => s.name);
    const cur = id.slice(4) || secs[0] || 'thoughts';
    const needUrl = ['link', 'audio', 'video'].includes(type);
    const v = await askForm('New ' + type + ' post', [
      { name: 'section', label: 'Section (folder)', type: 'select', value: cur, options: [...secs.map((s) => ({ value: s, label: s })), { value: '__new', label: '+ new section…' }] },
      { name: 'newsec', label: 'New section name', placeholder: 'e.g. recipes' },
      ...(needUrl ? [{ name: 'url', label: type === 'link' ? 'Link URL' : type + ' URL', type: 'url', required: true, placeholder: 'https://' }] : []),
      { name: 'title', label: type === 'text' ? 'Title' : 'Title (optional)', required: type === 'text' },
      { name: 'dated', label: 'Date the filename (YYYY-MM-DD-slug.md)', type: 'checkbox', value: true },
      { name: 'draft', label: 'Start as a draft', type: 'checkbox', value: true },
    ], 'Create');
    if (!v) return;
    const sec = v.section === '__new' ? slugify(v.newsec) : v.section;
    if (!sec) { toast('Name the new section.', 'err'); return; }
    const slug = slugify(v.title) || `${type}-${Date.now().toString(36)}`;
    const path = `${sec}/${v.dated ? today() + '-' : ''}${slug}.md`;
    if (hasPath(path)) { toast(path + ' already exists.', 'err'); return; }
    const fm = {
      ...(v.title ? { title: v.title } : {}),
      ...(type === 'link' ? { source: v.url } : {}),
      ...(type !== 'text' ? { tags: [type] } : {}),
      ...(v.draft ? { draft: true } : {}),
    };
    const bodies = {
      text: '\n', photo: '\n', link: '\n',
      quote: '> \n\n— ',
      chat: '**me:** \n\n**them:** \n',
      audio: `\n${v.url}\n`, video: `\n${v.url}\n`,
    };
    stage(path, `---\n${Object.keys(fm).length ? dumpYaml(fm) : ''}---\n${bodies[type]}`, { kind: 'doc', spec: 'post', section: sec });
    if (type === 'photo') { const b = $('.toolbar button[title="Upload image"]'); if (b) b.click(); }
    if (type === 'quote') { const ta = $('.panes textarea'); if (ta) { ta.focus(); ta.setSelectionRange(2, 2); } }
  } else {
    const v = await askForm('New page', [
      { name: 'name', label: 'URL name', placeholder: 'e.g. uses → /uses/', required: true },
      { name: 'title', label: 'Title' },
      { name: 'layout', label: 'Layout', type: 'select', value: 'page', options: ['page', 'prose'].map((x) => ({ value: x, label: x })) },
    ], 'Create');
    if (!v || !v.name) return;
    const slug = slugify(v.name);
    const path = `content/${slug}.md`;
    if (hasPath(path)) { toast(path + ' already exists.', 'err'); return; }
    stage(path, `---\n${dumpYaml({ layout: v.layout, title: v.title || slug })}---\n\n`, { kind: 'doc', spec: 'page', html: false });
  }
}

function stage(path, text, meta) {
  S.doc = makeDoc(path, { text, sha: null }, meta);
  S.doc.snap = JSON.stringify([null]); // new files are always "dirty" until first save
  S.group = meta.section ? 'sec:' + meta.section : 'pages';
  S.hash = 'edit/' + path;
  history.replaceState(null, '', '#edit/' + encodeURI(path));
  renderSide(); renderList(); renderMain(); setView('main');
  const ta = $('.panes textarea'); if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
}

/* ------------------------------------------------------------------ media */
async function uploadImage(file) {
  if (file.size > 25 * 1024 * 1024) throw new Error(`${file.name} is over 25 MB.`);
  const m = file.name.toLowerCase().match(/^(.*?)(\.[a-z0-9]+)?$/);
  let name = (slugify(m[1]) || 'image') + (m[2] || '.png');
  let path = `${UPLOAD_DIR}/${name}`;
  if (hasPath(path)) path = `${UPLOAD_DIR}/${slugify(m[1]) || 'image'}-${Date.now().toString(36)}${m[2] || '.png'}`;
  const buf = new Uint8Array(await file.arrayBuffer());
  const res = await putFile(path, bytesToB64(buf), null, `Upload ${path} (cms)`);
  treeSet(path, res.content.sha);
  renderSide();
  if (S.group === 'media') renderMain();
  return path;
}

function renderMedia(main) {
  const files = S.groups.media;
  const input = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: async (e) => { for (const f of e.target.files) { try { await uploadImage(f); toast('Uploaded ' + f.name); } catch (err) { toast(err.message, 'err'); } } e.target.value = ''; renderMedia(main); } });
  const copy = (t) => navigator.clipboard.writeText(t).then(() => toast('Copied'), () => toast('Copy failed', 'err'));
  const tiles = files.map((f) => el('div', { class: 'tile' },
    el('div', { class: 'thumb' }, el('img', { loading: 'lazy', alt: base(f.path), src: `https://raw.githubusercontent.com/${S.cfg.repo}/${S.cfg.branch}/${enc(f.path)}` })),
    el('div', { class: 'info', title: f.path, text: base(f.path) }),
    el('div', { class: 'acts' },
      el('button', { text: 'md', title: 'Copy markdown', onclick: () => copy(`![](/${f.path})`) }),
      el('button', { text: 'url', title: 'Copy path', onclick: () => copy('/' + f.path) }),
      el('button', { class: 'danger', text: '×', title: 'Delete', onclick: async () => { if (!(await confirmBox('Delete image?', f.path, 'Delete', true))) return; try { await delFile(f.path, f.sha, `Delete ${f.path} (cms)`); treeDel(f.path); renderSide(); renderMedia(main); } catch (err) { toast(err.message, 'err'); } } }))));
  main.replaceChildren(el('div', { class: 'ed-head' }, el('button', { class: 'ghost icon only-mobile', text: '←', onclick: back }), el('strong', { text: 'media' }), el('span', { class: 'state', text: `${files.length} in ${UPLOAD_DIR}/` })),
    el('div', { class: 'media' }, el('div', { class: 'bar' }, el('button', { class: 'primary', text: 'upload images', onclick: () => input.click() }), input, el('span', { class: 'small muted', text: 'You can also paste or drop images straight into a post.' })),
      files.length ? el('div', { class: 'grid' }, tiles) : el('p', { class: 'muted', text: 'No uploads yet.' })));
}

/* ----------------------------------------------------------------- deploy */
async function checkDeploy(poll) {
  clearTimeout(S.deployTimer);
  try {
    const j = await api(`${rp()}/actions/runs?branch=${encodeURIComponent(S.cfg.branch)}&per_page=1`);
    const r = j.workflow_runs && j.workflow_runs[0];
    S.deploy = r ? { status: r.status, conclusion: r.conclusion, url: r.html_url } : null;
  } catch { S.deploy = null; }
  const a = $('#deploy'); if (!a) return;
  if (!S.deploy) { a.hidden = true; return; }
  const run = S.deploy.status !== 'completed';
  const ok = S.deploy.conclusion === 'success';
  a.hidden = false; a.href = S.deploy.url;
  a.className = 'pill ' + (run ? 'run' : ok ? 'ok' : 'fail');
  a.replaceChildren(el('i'), run ? 'deploying…' : ok ? 'live' : 'deploy failed');
  if (run || poll) S.deployTimer = setTimeout(() => checkDeploy(run), run ? 12000 : 6000);
}

/* ------------------------------------------------------------------- boot */
loadCfg();
if (S.cfg.token) connect(); else renderLogin();
})();
