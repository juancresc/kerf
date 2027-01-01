// Welcome page: every project as a card (picture, name, size). It lies over the editor, which keeps
// running underneath, so Claude can still edit and take screenshots while it's showing.
// Address: / = this page, /?open=<file> = that project, /?tab=<id> = a document without a file yet.

import { app, on, emit, setTabView } from './state.js';
import { api } from './api.js';
import { esc, icons, toast, modal, confirmDialog } from './ui.js';
import * as actions from './actions.js';
import { connectDialog } from './connect.js';
import { capture } from './preview3d.js';

const home = document.getElementById('home');
const grid = document.getElementById('home-grid');
const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
let listing = null, shown = '';
app.home = !home.hidden;

// ── Cards ──────────────────────────────────────────────────

const key = (p) => p.file ? `file=${encodeURIComponent(p.file)}` : `tab=${encodeURIComponent(p.tab)}`;
const href = (p) => p.file ? `/?open=${p.file.split('/').map(encodeURIComponent).join('/')}` : `/?tab=${encodeURIComponent(p.tab)}`;

function card(p, i, all) {
  const twin = p.file && all.some(q => q !== p && q.name === p.name);      // same name: say which file
  const count = p.parts ? `${p.parts} ${p.parts === 1 ? 'part' : 'parts'}` : `${p.elements} ${p.elements === 1 ? 'shape' : 'shapes'}`;
  const note = p.damaged ? '<span class="warn">Can’t be read</span>'
    : p.tab ? '<span class="warn">Not saved yet</span>'
    : p.conflict ? '<span class="warn">Changes not saved</span>'
    : `<time datetime="${new Date(p.modified * 1000).toISOString()}">${dateFormat.format(p.modified * 1000)}</time>`;
  return `<li class="card" data-i="${i}">
    <a href="${esc(href(p))}" title="${esc(p.file || 'Not saved yet')}">
      <div class="card-pic">${p.damaged ? '' : `<img alt="" loading="lazy" src="/api/thumbnail?${esc(key(p))}&v=${p.thumb}">`}</div>
      <h2>${esc(p.name)}</h2><p>${p.damaged ? '' : count + ' · '}${note}</p>${twin ? `<p class="card-file">${esc(p.file)}</p>` : ''}</a>
    <button class="card-more" aria-label="Actions for ${esc(p.name)}" aria-haspopup="menu" aria-expanded="false">⋯</button>
    <div class="card-menu" role="menu" hidden>
      ${p.damaged ? '' : '<button role="menuitem" data-act="rename">Rename</button>'}
      <button role="menuitem" data-act="delete" class="danger">${p.file ? 'Delete' : 'Discard'}</button></div></li>`;
}

const items = () => [...listing.drafts, ...listing.projects];

async function refresh() {
  if (!app.home) return;
  try { listing = await api.projects(); } catch (_) { return; }      // offline: the next change tries again
  const all = items();
  const html = all.length ? all.map(card).join('') : '';
  if (html === shown && grid.innerHTML) return;
  if (grid.querySelector('.card-menu:not([hidden])')) return;        // don't pull an open menu away
  shown = html;
  document.getElementById('home-empty').hidden = all.length > 0;
  document.getElementById('home-title').hidden = !all.length;
  grid.innerHTML = html;
}

let timer = null;
const refreshSoon = () => { clearTimeout(timer); if (app.home) timer = setTimeout(refresh, 400); };

// ── Show / leave ───────────────────────────────────────────

function setHome(on) {
  app.home = on;
  home.hidden = !on;
  for (const el of document.body.children) {       // keyboard focus stays on the page that's showing
    if (!['home', 'dialog', 'toasts', 'file-input'].includes(el.id) && el.tagName !== 'SCRIPT') el.inert = on;
  }
}

function projectUrl() {
  const s = app.server;
  return href({ file: s.file, tab: s.active }) + (app.view === '3d' ? '&view=3d' : '');
}

function syncUrl(push = false) {
  if (app.home || !app.server) return;
  const url = projectUrl();
  if (url !== location.pathname + location.search) history[push ? 'pushState' : 'replaceState'](null, '', url);
}

export async function showHome({ push = true } = {}) {
  if (!app.home) {
    setHome(true);
    if (push) history.pushState(null, '', '/');
    document.title = 'Kerf';
    refresh();
    await saveThumbnail();
  }
  refresh();
}

function leaveHome({ push = true } = {}) {
  if (!app.home) return;
  setHome(false);
  syncUrl(push);
  emit('left-home');
}

/** Go where the address says. */
async function route() {
  const q = new URLSearchParams(location.search);
  const view = q.get('view');
  if (q.get('open')) {
    if (await actions.openShared(q.get('open'), view)) return leaveHome({ push: false });
  } else if (q.get('tab')) {
    const s = await api.activate(q.get('tab'));
    if (s) {
      if (view) { setTabView(s.active, view); app.view = view; emit('view-mode'); }
      return leaveHome({ push: false });
    }
  }
  history.replaceState(null, '', '/');
  showHome({ push: false });
}

export function startHome() {
  setHome(!/[?&](open|tab)=/.test(location.search));
  if (app.home) refresh(); else route();
}

window.addEventListener('popstate', route);
on('go-home', () => showHome());
on('enter-editor', () => leaveHome());
on('doc', () => { refreshSoon(); syncUrl(); thumbnailSoon(); });
on('view-mode', () => syncUrl());

// ── Pictures ───────────────────────────────────────────────

// The 3D model, for projects with a file and parts placed in 3D (the server draws the others in 2D).
// Taken when leaving a project for this page, and a while after the last change.
let pictured = null, picTimer = null;
const picKey = () => `${app.server.instance}:${app.server.active}:${app.server.version}`;
function thumbnailSoon() {
  clearTimeout(picTimer);
  picTimer = setTimeout(() => { if (!document.hidden) saveThumbnail(); }, 8000);
}

async function saveThumbnail() {
  const s = app.server;
  if (!s?.file || !s.doc?.groups?.some(g => g.assembly) || pictured === picKey()) return;
  const mark = picKey(), tab = s.active;
  try {
    const data = await capture(1280, 800, 0);
    if (!data || picKey() !== mark) return;        // no WebGL, or another document or version by now
    const src = Object.assign(new Image(), { src: data });
    await src.decode();
    const c = Object.assign(document.createElement('canvas'), { width: 640, height: 400 });
    const k = Math.max(640 / src.width, 400 / src.height);
    c.getContext('2d').drawImage(src, (640 - src.width * k) / 2, (400 - src.height * k) / 2, src.width * k, src.height * k);
    await api.thumbnail(tab, c.toDataURL('image/jpeg', 0.85).split(',')[1]);
    pictured = mark;
  } catch (e) { console.warn('thumbnail failed', e); }
}

// ── Clicks ─────────────────────────────────────────────────

function closeMenus() {
  grid.querySelectorAll('.card-menu').forEach(m => { m.hidden = true; });
  grid.querySelectorAll('.card-more').forEach(b => b.setAttribute('aria-expanded', 'false'));
}
document.addEventListener('pointerdown', (e) => { if (app.home && !e.target.closest('.card-menu, .card-more')) closeMenus(); });
document.addEventListener('keydown', (e) => { if (app.home && e.key === 'Escape') closeMenus(); });

grid.addEventListener('click', async (e) => {
  const li = e.target.closest('.card');
  if (!li) return;
  const p = items()[+li.dataset.i];
  if (e.target.closest('.card-more')) {
    const menu = li.querySelector('.card-menu'), open = menu.hidden;
    closeMenus();
    menu.hidden = !open;
    li.querySelector('.card-more').setAttribute('aria-expanded', String(open));
    return;
  }
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act) { closeMenus(); await (act === 'rename' ? rename(p) : remove(p)); return refresh(); }
  if (!e.target.closest('a') || e.metaKey || e.ctrlKey || e.shiftKey) return;     // new tab: the link does it
  e.preventDefault();
  if (p.file) await actions.openProject(p.file);
  else if (await api.activate(p.tab)) leaveHome();
});
// A picture that can't load leaves the card's empty background
grid.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.remove(); }, true);

async function rename(p) {
  let title = '';
  const ok = await modal({
    title: 'Rename project',
    html: `<div class="kv"><label>Name</label><input name="title" class="field" maxlength="120" value="${esc(p.name)}"></div>`,
    buttons: [{ label: 'Cancel', value: false }, { label: 'Rename', value: true, kind: 'primary' }],
    onSubmit: (form) => { title = form.title.value.trim(); return !!title; },
  });
  if (ok && title !== p.name) await api.renameProject({ file: p.file, tab: p.tab, title });
}

async function remove(p) {
  if (!p.file) {
    if (await confirmDialog('Discard it?', `“${p.name}” was never saved, so this can’t be undone.`, 'Discard', true)) await api.close(p.tab, true);
    return;
  }
  if (!await confirmDialog('Delete project?', `“${p.name}” will be removed from your projects. The file is kept in data/.trash in case you need it back.`, 'Delete', true)) return;
  if (await api.deleteFile(p.file)) toast(`Deleted ${p.name}`, 'ok');
}

const newProject = () => {
  const taken = (listing ? items() : []).map(p => +(/^Project (\d+)$/.exec(p.name)?.[1] || 0));
  return actions.newDocument(`Project ${Math.max(0, ...taken) + 1}`);
};
home.querySelectorAll('[data-new]').forEach(b => { b.innerHTML = `${icons.plus} New project`; b.addEventListener('click', newProject); });
document.getElementById('home-open').addEventListener('click', () => actions.openFromComputer());
document.getElementById('home-connect').addEventListener('click', () => connectDialog());
document.getElementById('app-home').addEventListener('click', () => showHome());
