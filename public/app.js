import { marked } from '/vendor/marked.js';

// =====================================================================================
// Small helpers
// =====================================================================================
const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view');

// Styled boxes in the preview: "> [!INFO]" blockquotes, same as the site's render-blockquote.html
const CALLOUT_KINDS = { info: 'info', note: 'note', important: 'important', warning: 'warning', warn: 'warning',
  ok: 'ok', success: 'ok', tip: 'ok', done: 'ok', error: 'error', danger: 'error', caution: 'error', fail: 'error' };
const CALLOUT_LABELS = { info: 'Info', note: 'Note', important: 'Important', warning: 'Warning', ok: 'OK', error: 'Error' };
const CALLOUT_ICONS = { info: 'M12 11v6M12 7.5h.01', note: 'M5.5 18.5l1-4 8.5-8.5a2 2 0 012.8 2.8l-8.5 8.5-3.8 1.2zM13.5 7.5l3 3', important: 'M7.5 19V5.5M7.5 5.5h9l-2.2 3.25 2.2 3.25h-9', warning: 'M12 6.5v7M12 17.5h.01', ok: 'M6.5 12.5l3.5 3.5 7.5-8', error: 'M7.5 7.5l9 9M16.5 7.5l-9 9' };
function renderCallouts(root) {
  root.querySelectorAll('blockquote').forEach(bq => {
    const p = bq.firstElementChild;
    if (!p || p.tagName !== 'P') return;
    const m = p.innerHTML.match(/^\s*\[!(\w+)\]([^\n<]*)(?:\n|<br>)?/i);
    if (!m) return;
    const kind = CALLOUT_KINDS[m[1].toLowerCase()] || 'info';
    p.innerHTML = p.innerHTML.slice(m[0].length);
    if (!p.innerHTML.trim()) p.remove();
    const title = h('p', { class: 'callout-title' });
    title.innerHTML = m[2].trim() || CALLOUT_LABELS[kind];
    const icon = h('span', { class: 'callout-icon', html: `<svg viewBox="0 0 24 24"><path d="${CALLOUT_ICONS[kind]}"/></svg>` });
    bq.replaceWith(h('div', { class: `callout callout-${kind}` }, icon, h('div', { class: 'callout-body' }, title, ...bq.childNodes)));
  });
}

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'value' || k === 'checked') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

async function api(method, url, body, { raw = false } = {}) {
  const opts = { method, headers: { 'X-CMS': '1' } };
  if (body !== undefined) {
    if (raw) opts.body = body;
    else { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
  }
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data;
}

function toast(msg, type = '') {
  const t = h('div', { class: 'toast ' + type }, msg);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), type === 'error' ? 7000 : 3000);
}
const fail = e => { console.error(e); toast(e.message || String(e), 'error'); };

const clone = o => JSON.parse(JSON.stringify(o));
const fmtDate = s => { const d = new Date(s); return isNaN(d) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };
const fmtSize = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB';

function pad(n) { return String(Math.abs(Math.trunc(n))).padStart(2, '0'); }
/** '2026-11-17T16:14:44+01:00' -> '2026-11-17T16:14' (in local time) for <input type=datetime-local> */
function toLocalInput(s) {
  const d = new Date(s); if (!s || isNaN(d)) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fromLocalInput(v) {
  if (!v) return '';
  const d = new Date(v), off = -d.getTimezoneOffset();
  return `${v}:00${off >= 0 ? '+' : '-'}${pad(off / 60)}:${pad(off % 60)}`;
}

/** Map a site URL ('/images/x.png') or bundle file ('cover.png') to something the CMS can show. */
function previewUrl(src, bundleDir) {
  if (!src) return '';
  if (/^(https?:|data:)/.test(src)) return src;
  if (src.startsWith('/')) return '/site-static' + src;
  if (bundleDir) return `/site-content/${bundleDir}/${src}`;
  return '';
}

// =====================================================================================
// App state, dirty tracking and routing
// =====================================================================================
const state = { dirty: false, save: null, hash: location.hash, content: null, hugo: { running: false } };

/** What the server says about this site and the HugoDesk settings (GET /api/hugodesk), loaded before the first screen. */
let HD = { preset: 'generic', features: {}, postSections: ['posts'], mediaFolder: 'images', menuKey: 'menus', configFile: 'hugo.toml', configFormat: 'toml', analyticsKey: 'services.googleAnalytics.id', tagManagerKey: 'params.hugodesk.tagManager', frontMatter: 'toml' };
const isBeacon = () => !!HD.features.beacon;
const feature = name => HD.features[name] !== false;
const postSection = () => HD.postSections[0] || 'posts';
const isPostPath = p => HD.postSections.some(sec => String(p).startsWith(sec + '/'));
const cfgCode = () => `<code>${HD.configFile}</code>`;

function setDirty(v = true) {
  state.dirty = v;
  document.body.classList.toggle('dirty', v);
  if (v) state.onDirty?.(); // e.g. the post editor's autosave
}
window.addEventListener('beforeunload', e => { if (state.dirty) { e.preventDefault(); e.returnValue = ''; } });
window.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); state.save?.(); }
});

const routes = {};
window.addEventListener('hashchange', () => {
  if (state.dirty && state.flush?.()) { /* autosave saves the last changes on the way out */ }
  else if (state.dirty && !confirm('You have unsaved changes. Leave this page and discard them?')) {
    history.replaceState(null, '', state.hash);
    return;
  }
  route();
});

async function route() {
  if (HD.needsSite) return showWelcome();
  state.onDirty = null; state.flush = null;
  setDirty(false);
  state.save = null;
  state.hash = location.hash || '#/dashboard';
  const [p, q = ''] = state.hash.slice(2).split('?');
  const name = p || 'dashboard';
  document.querySelectorAll('#nav a').forEach(a => {
    const v = a.dataset.view;
    a.classList.toggle('active', v === name || (name === 'edit' && v === (new URLSearchParams(q).get('kind') === 'post' ? 'posts' : 'pages')));
  });
  view.replaceChildren(h('div', { class: 'page' }, h('p', { class: 'muted', style: 'padding:30px 0' }, 'Loading…')));
  try { await (routes[name] || routes.dashboard)(new URLSearchParams(q)); }
  catch (e) { fail(e); view.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'card' }, h('h2', {}, 'Something went wrong'), h('p', {}, e.message)))); }
  view.focus();
}

function pageShell({ title, intro, actions = [], wide = false, saveLabel = 'Save changes', onSave }) {
  const saveBtn = onSave && h('button', { class: 'btn primary', onclick: () => state.save() }, h('span', { class: 'dirty-dot' }), saveLabel);
  if (onSave) {
    state.save = async () => {
      saveBtn.disabled = true;
      // onSave may return false: it showed its own messages (or was cancelled) and handles the unsaved-changes dot itself
      try { if (await onSave() !== false) { setDirty(false); toast('Saved'); } }
      catch (e) { fail(e); }
      finally { saveBtn.disabled = false; }
    };
  }
  const body = h('div');
  const page = h('div', { class: 'page' + (wide ? ' wide' : '') },
    h('div', { class: 'topbar' }, h('h1', {}, title), h('div', { class: 'spacer' }), actions, saveBtn),
    intro && h('p', { class: 'intro', html: intro }),
    body);
  view.replaceChildren(page);
  return body;
}

async function contentList(force = false) {
  if (!state.content || force) state.content = (await api('GET', '/api/content')).items;
  return state.content;
}

// =====================================================================================
// Form engine: renders fields from a small schema and writes straight into an object
// =====================================================================================
function getPath(obj, key) { return key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj); }
function parentOf(obj, key, create = true) {
  const parts = key.split('.'); const last = parts.pop();
  let o = obj;
  for (const p of parts) { if (o[p] == null || typeof o[p] !== 'object') { if (!create) return [null, last]; o[p] = {}; } o = o[p]; }
  return [o, last];
}
function setPath(obj, key, v) {
  const [o, k] = parentOf(obj, key);
  if (v === '' || v === undefined || v === null || (Array.isArray(v) && !v.length)) delete o[k]; else o[k] = v;
  setDirty();
}

/** ctx: { bundleDir, uploadPath, onUpload } — used by image fields inside post editors */
function renderFields(fields, obj, ctx = {}) {
  return h('div', { class: 'fields' }, fields.map(f => renderField(f, obj, ctx)));
}

function renderField(f, obj, ctx) {
  const val = getPath(obj, f.key);
  const id = 'f' + Math.random().toString(36).slice(2);
  const label = h('label', { for: id, title: f.tip }, f.label || f.key); // tip: the raw setting name, for the theme's docs
  const help = f.help && h('div', { class: 'help', html: f.help });
  const wrap = (control, wide = f.wide) => h('div', { class: 'field' + (wide ? ' wide' : '') }, label, control, help);
  const set = v => setPath(obj, f.key, v);

  switch (f.type) {
    case 'bool': {
      // falseFlag: ticking writes `key = false`, unticking removes the key (e.g. "Hide sidebar" -> sidebar = false)
      // defaultOn: on when the key is missing (e.g. "Share buttons" -> showShare); writes true or false
      const checked = f.falseFlag ? val === false : f.defaultOn ? val !== false : f.invert ? !val : !!val;
      const onchange = e => {
        const [o, k] = parentOf(obj, f.key), c = e.target.checked;
        if (f.falseFlag) { if (c) o[k] = false; else delete o[k]; }
        else o[k] = f.invert ? !c : c;
        setDirty();
        f.onChange?.(c, obj);
      };
      return h('div', { class: 'field' + (f.wide ? ' wide' : '') },
        h('label', { class: 'switch', title: f.tip }, h('input', { type: 'checkbox', checked, onchange }), f.label), help);
    }
    case 'textarea':
      return wrap(h('textarea', { id, rows: f.rows || 4, placeholder: f.placeholder, value: val ?? '', oninput: e => set(e.target.value) }), f.wide ?? true);
    case 'number':
      return wrap(h('input', { id, type: 'number', placeholder: f.placeholder, value: val ?? '', oninput: e => set(e.target.value === '' ? '' : Number(e.target.value)) }));
    case 'date':
      return wrap(h('input', { id, type: 'date', value: val ? String(val).slice(0, 10) : '', oninput: e => set(e.target.value) }));
    case 'datetime': {
      const input = h('input', { id, type: 'datetime-local', value: toLocalInput(val), oninput: e => set(fromLocalInput(e.target.value)) });
      if (!f.today) return wrap(input);
      // Today: the current date and time, e.g. for a draft you finish weeks after you started it
      const today = () => { input.value = toLocalInput(new Date().toISOString()); set(fromLocalInput(input.value)); input.dispatchEvent(new Event('change', { bubbles: true })); };
      return wrap(h('div', { class: 'inline' }, input, h('button', { type: 'button', class: 'btn small', title: 'Set to the current date and time', onclick: today }, 'Today')));
    }
    case 'select': {
      // options(obj) may depend on the item being edited; onChange(value, obj) runs after the value is stored
      const opts = (typeof f.options === 'function' ? f.options(obj) : f.options).map(o => Array.isArray(o) ? o : [o, o || '(none)']);
      if (val && !opts.some(([v]) => v === val)) opts.push([val, val + ' (not found)']);
      return wrap(h('select', { id, onchange: e => { set(e.target.value); f.onChange?.(e.target.value, obj); } }, opts.map(([v, l]) => h('option', { value: v, selected: v === (val ?? '') }, l))));
    }
    case 'suggest': {
      const listId = id + 'l';
      const opts = typeof f.options === 'function' ? f.options() : f.options;
      return wrap(h('div', {}, h('input', { id, list: listId, placeholder: f.placeholder, value: val ?? '', oninput: e => set(e.target.value) }),
        h('datalist', { id: listId }, opts.map(o => Array.isArray(o) ? h('option', { value: o[0] }, o[1]) : h('option', { value: o })))));
    }
    case 'color': {
      const text = h('input', { id, value: val ?? '', placeholder: '#2563eb', oninput: e => { set(e.target.value); if (/^#[0-9a-f]{6}$/i.test(e.target.value)) picker.value = e.target.value; } });
      const picker = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(val) ? val : '#2563eb', oninput: e => { text.value = e.target.value; set(e.target.value); } });
      return wrap(h('div', { class: 'inline' }, picker, text));
    }
    case 'image': return wrap(imageInput(id, val, set, ctx, f.folder));
    case 'siteurl': {
      const input = h('input', { id, type: 'url', placeholder: f.placeholder, value: val ?? '', oninput: e => set(e.target.value.trim()) });
      const btn = h('button', { type: 'button', class: 'btn small', onclick: () => fetchInfo(false) }, 'Fetch title & icon');
      const status = h('div', { class: 'help' }, 'Paste a link: the title and icon are filled in automatically. Edit them afterwards if you like.');
      async function fetchInfo(auto) {
        const url = input.value.trim();
        if (!url) { status.textContent = 'Enter a link first.'; return; }
        btn.disabled = true; btn.textContent = 'Fetching…';
        try {
          const r = await api('POST', '/api/site-info', { url, folder: f.folder || 'images/recommendations' });
          // Automatic (after pasting): only fills empty fields. The button: replaces them.
          for (const k of ['title', 'site', 'icon', 'description']) if (r[k] && (!auto || !obj[k])) obj[k] = r[k];
          if (!r.site && !auto) delete obj.site;
          setDirty();
          toast(r.icon ? `Found "${r.title}" with its icon` : `Found "${r.title}" (no icon: ${r.iconError})`);
          input.dispatchEvent(new CustomEvent('item-redraw', { bubbles: true }));
        } catch (e) { status.textContent = e.message; }
        finally { btn.disabled = false; btn.textContent = 'Fetch title & icon'; }
      }
      input.addEventListener('change', () => { if (input.value.trim() && !obj.title && !obj.icon) fetchInfo(true); });
      return h('div', { class: 'field wide' }, label, h('div', { class: 'inline' }, input, btn), status, help);
    }
    case 'tags': return wrap(tagInput(id, val || [], set, typeof f.options === 'function' ? f.options() : (f.options || [])), f.wide ?? true);
    case 'lines':
      return wrap(h('textarea', { id, rows: f.rows || 4, value: (val || []).join('\n'), oninput: e => set(e.target.value.split('\n').map(s => s.trim()).filter(Boolean)) }), true);
    case 'group': {
      const [o, k] = parentOf(obj, f.key); o[k] ??= {};
      return h('div', { class: 'field wide' }, h('div', { class: 'group' }, h('h3', { title: f.tip }, f.label), help, renderFields(f.fields, o[k], ctx)));
    }
    case 'list': return h('div', { class: 'field wide' }, f.label && h('label', { title: f.tip }, f.label), help, listEditor(f, obj, ctx));
    case 'map': return h('div', { class: 'field wide' }, label, help, mapEditor(f, obj));
    case 'tagcolors': return h('div', { class: 'field wide' }, label, help, tagColorsEditor(f, obj));
    default:
      return wrap(h('input', { id, type: f.type === 'url' ? 'url' : 'text', placeholder: f.placeholder, value: val ?? '', oninput: e => set(e.target.value) }));
  }
}

function tagInput(id, initial, set, suggestions) {
  let tags = [...initial];
  const listId = id + 'l';
  const box = h('div', { class: 'tags' });
  const input = h('input', { id, list: listId, placeholder: 'Add a tag and press Enter' });
  const commit = (focus = true) => {
    const v = input.value.trim().replace(/,$/, '');
    if (v && !tags.some(t => t.toLowerCase() === v.toLowerCase())) { tags.push(v); set([...tags]); }
    input.value = ''; draw(focus);
  };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commit(); }
    else if (e.key === 'Backspace' && !input.value && tags.length) { tags.pop(); set([...tags]); draw(); }
  });
  input.addEventListener('change', () => { if (suggestions.includes(input.value)) commit(); });
  input.addEventListener('blur', () => input.value.trim() && commit(false));
  function draw(focus = true) {
    box.replaceChildren(...tags.map((t, i) => h('span', { class: 'chip' }, t,
      h('button', { type: 'button', title: 'Remove', onclick: () => { tags.splice(i, 1); set([...tags]); draw(); } }, '×'))), input);
    if (focus) input.focus({ preventScroll: true });
  }
  draw(false);
  return h('div', {}, box, h('datalist', { id: listId }, suggestions.map(s => h('option', { value: s }))));
}

// ctx is passed by reference on purpose: its uploadPath/bundleDir getters change when a post becomes a folder
function imageInput(id, val, set, ctx, folder) {
  const thumb = h('img', { class: 'thumb', alt: '' });
  const show = v => { const u = previewUrl(v, ctx.bundleDir); thumb.style.visibility = u ? '' : 'hidden'; if (u) thumb.src = u; };
  show(val);
  const input = h('input', { id, value: val ?? '', placeholder: '/images/…', oninput: e => { set(e.target.value); show(e.target.value); } });
  const browse = h('button', { type: 'button', class: 'btn small', onclick: async () => {
    const picked = await pickImage({ folder, bundle: ctx.uploadPath ? ctx : null });
    if (picked != null) { input.value = picked; set(picked); show(picked); }
  } }, 'Browse…');
  return h('div', { class: 'inline' }, thumb, input, browse);
}

function listEditor(f, obj, ctx) {
  const [o, k] = parentOf(obj, f.key);
  if (!Array.isArray(o[k])) o[k] = [];
  const arr = o[k];
  if (f.sortKey) arr.sort((a, b) => (Number(a[f.sortKey]) || 0) - (Number(b[f.sortKey]) || 0));
  if (f.sortBy) arr.sort(f.sortBy);
  const open = new Set();
  let filter = '';
  const container = h('div', { class: 'list' });
  const titleOf = item => (f.itemTitle ? f.itemTitle(item) : item.name || item.title || item.text) || '(untitled)';

  const renumber = () => { if (f.sortKey) arr.forEach((it, i) => (it[f.sortKey] = (i + 1) * 10)); };
  const move = (i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; renumber(); setDirty(); draw(); };

  function draw() {
    container.replaceChildren(...arr.map((item, i) => {
      if (filter && !JSON.stringify(item).toLowerCase().includes(filter)) return null;
      const titleEl = h('span', { class: 'title' }, titleOf(item));
      const card = h('div', { class: 'item' + (open.has(item) ? ' open' : '') });
      const head = h('div', { class: 'item-head', onclick: e => {
        if (e.target.closest('button')) return;
        open.has(item) ? open.delete(item) : open.add(item);
        card.classList.toggle('open');
      } },
        h('span', { class: 'caret' }, '▶'), titleEl,
        f.itemMeta && h('span', { class: 'muted small' }, f.itemMeta(item)),
        !f.sortBy && h('button', { type: 'button', class: 'btn icon small ghost', title: 'Move up', disabled: i === 0, onclick: () => move(i, -1) }, '↑'),
        !f.sortBy && h('button', { type: 'button', class: 'btn icon small ghost', title: 'Move down', disabled: i === arr.length - 1, onclick: () => move(i, 1) }, '↓'),
        h('button', { type: 'button', class: 'btn icon small ghost', title: 'Duplicate', onclick: () => { const c = clone(item); arr.splice(i + 1, 0, c); open.add(c); renumber(); setDirty(); draw(); } }, '⧉'),
        h('button', { type: 'button', class: 'btn icon small danger ghost', title: 'Remove', onclick: () => {
          if (!confirm(`Remove "${titleOf(item)}"?`)) return;
          arr.splice(i, 1); renumber(); setDirty(); draw();
        } }, '✕'));
      const body = h('div', { class: 'item-body', oninput: () => (titleEl.textContent = titleOf(item)), onchange: () => (titleEl.textContent = titleOf(item)) },
        renderFields(f.fields, item, ctx));
      body.addEventListener('item-redraw', () => { body.replaceChildren(renderFields(f.fields, item, ctx)); titleEl.textContent = titleOf(item); });
      card.append(head, body);
      return card;
    }).filter(Boolean));
    if (!arr.length) container.append(h('p', { class: 'muted' }, 'Nothing here yet.'));
  }

  const add = () => {
    const item = f.newItem ? f.newItem(arr) : {};
    if (f.addTop) arr.unshift(item); else arr.push(item);
    if (f.sortKey && item[f.sortKey] == null) item[f.sortKey] = arr.reduce((m, x) => Math.max(m, Number(x[f.sortKey]) || 0), 0) + 10;
    open.add(item); setDirty(); draw();
  };
  const tools = h('div', { class: 'list-tools' },
    h('button', { type: 'button', class: 'btn small', onclick: add }, '+ ' + (f.addLabel || 'Add item')),
    f.searchable && h('input', { type: 'search', placeholder: 'Filter…', oninput: e => { filter = e.target.value.toLowerCase(); draw(); } }));
  draw();
  return h('div', {}, tools, container);
}

function mapEditor(f, obj) {
  const [o, k] = parentOf(obj, f.key);
  // `exclude`: keys edited by another field; they are hidden here and left untouched on write
  const exclude = f.exclude || [];
  let entries = Object.entries(o[k] || {}).filter(([key]) => !exclude.includes(key));
  const box = h('div', { class: 'list' });
  const write = () => {
    const kept = Object.fromEntries(Object.entries(o[k] || {}).filter(([key]) => exclude.includes(key)));
    o[k] = { ...kept, ...Object.fromEntries(entries.filter(([key]) => key.trim() && !exclude.includes(key.trim()))) };
    setDirty();
  };
  function draw() {
    box.replaceChildren(...entries.map((e, i) => {
      const color = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(e[1]) ? e[1] : '#2563eb', oninput: ev => { e[1] = ev.target.value; text.value = ev.target.value; write(); } });
      const text = h('input', { value: e[1], oninput: ev => { e[1] = ev.target.value; write(); }, style: 'max-width:120px' });
      return h('div', { class: 'inline' },
        h('input', { value: e[0], placeholder: f.keyPlaceholder || 'key', oninput: ev => { e[0] = ev.target.value; write(); } }),
        f.valueType === 'color' ? [color, text] : h('input', { value: e[1], oninput: ev => { e[1] = ev.target.value; write(); } }),
        h('button', { type: 'button', class: 'btn icon small danger ghost', onclick: () => { entries.splice(i, 1); write(); draw(); } }, '✕'));
    }));
  }
  draw();
  return h('div', {}, box, h('button', { type: 'button', class: 'btn small', style: 'margin-top:8px', onclick: () => { entries.push(['', f.valueType === 'color' ? '#2563eb' : '']); draw(); } }, '+ Add'));
}

/**
 * Tag colours: every tag used in a post (imported ones too), with the colour it has on the site.
 * Picking a colour stores it in [params.tagColors]; Reset removes it so the theme picks the automatic colour again.
 */
function tagColorsEditor(f, obj) {
  const [o, k] = parentOf(obj, f.key);
  const box = h('div', { class: 'tagc' }, h('p', { class: 'muted' }, 'Loading tags…'));
  const HEX = /^#[0-9a-f]{6}$/i;
  // Same rule as Hugo's `lower | urlize` (and tagKey() on the server)
  const keyOf = name => [...String(name).trim().toLowerCase()].map(ch => /\s/.test(ch) ? '-' : /[\p{L}\p{N}\p{M}]/u.test(ch) || '._/\\-#+~%'.includes(ch) ? ch : '').join('')
    .replace(/[^\x00-\x7f]/g, c => encodeURIComponent(c));
  let rows = [], automatic = true, query = '', show = 'all';
  const write = () => {
    // Keep keys this screen doesn't show (shouldn't happen, but never drop a setting)
    const out = Object.fromEntries(Object.entries(o[k] || {}).filter(([key]) => !rows.some(r => r.key === key)));
    for (const r of rows) if (r.custom != null && r.custom !== '') out[r.key] = r.custom;
    o[k] = out;
    setDirty();
  };
  const summary = h('span', { class: 'muted small' });
  const list = h('div', { class: 'tagc-list' });
  const usage = r => r.posts || r.drafts ? [r.posts && `${r.posts} post${r.posts === 1 ? '' : 's'}`, r.drafts && `${r.drafts} draft${r.drafts === 1 ? '' : 's'}`].filter(Boolean).join(' · ') : 'not used yet';
  const rowEl = r => {
    const shown = () => r.custom || r.auto || '#94a3b8';
    const chip = h('span', { class: 'tagc-chip', style: `--tag-color:${shown()}` }, r.name);
    const text = h('input', { class: 'tagc-hex', value: r.custom || '', placeholder: r.auto || 'automatic', 'aria-label': `Colour code for ${r.name}`,
      oninput: e => { const v = e.target.value.trim(); r.custom = v || null; if (HEX.test(v)) picker.value = v; refresh(); write(); } });
    const picker = h('input', { type: 'color', value: HEX.test(shown()) ? shown() : '#2563eb', 'aria-label': `Colour for ${r.name}`, title: 'Choose a colour',
      oninput: e => { r.custom = e.target.value; text.value = e.target.value; refresh(); write(); } });
    const status = h('span', { class: 'tagc-status' });
    const reset = h('button', { type: 'button', class: 'btn small ghost', title: automatic ? 'Go back to the automatic colour' : 'Remove the colour',
      onclick: () => { r.custom = null; text.value = ''; picker.value = HEX.test(shown()) ? shown() : '#2563eb'; refresh(); write(); } }, automatic ? 'Reset' : 'Remove');
    const el = h('div', { class: 'tagc-row' }, picker, chip, h('code', { class: 'tagc-key', title: 'The tag in its URL and in hugo.toml' }, r.key),
      h('span', { class: 'tagc-use muted small' }, usage(r)), text, status, reset);
    function refresh() {
      chip.style.setProperty('--tag-color', shown());
      el.classList.toggle('custom', !!r.custom);
      status.textContent = r.custom ? 'Custom' : automatic ? 'Automatic' : 'No colour';
      reset.hidden = !r.custom;
      updateSummary();
    }
    r.el = el; r.refresh = refresh;
    refresh();
    return el;
  };
  const updateSummary = () => {
    const n = rows.length, c = rows.filter(r => r.custom).length;
    summary.textContent = `${n} tag${n === 1 ? '' : 's'} · ${c} with a custom colour`;
  };
  const filter = () => {
    const q = query.trim().toLowerCase();
    let visible = 0;
    for (const r of rows) {
      const ok = (!q || r.name.toLowerCase().includes(q) || r.key.includes(q)) && (show === 'all' || (show === 'custom') === !!r.custom);
      r.el.hidden = !ok; if (ok) visible++;
    }
    empty.hidden = visible > 0;
  };
  const empty = h('p', { class: 'muted', hidden: true }, 'No tags match.');
  const newName = h('input', { placeholder: 'New tag, e.g. Windows Autopatch', style: 'max-width:280px',
    onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } } });
  function addTag() {
    const name = newName.value.trim(), key = keyOf(name);
    if (!key) return;
    const existing = rows.find(r => r.key === key);
    if (existing) { query = ''; search.value = ''; show = 'all'; showSel.value = 'all'; filter(); existing.el.scrollIntoView({ block: 'center' }); existing.el.classList.add('flash'); setTimeout(() => existing.el.classList.remove('flash'), 1200); return; }
    const r = { key, name, posts: 0, drafts: 0, auto: null, custom: '#2563eb' };
    rows.push(r);
    rows.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    list.replaceChildren(...rows.map(x => x.el || rowEl(x)));
    newName.value = '';
    write(); filter();
    r.el.scrollIntoView({ block: 'center' });
  }
  const search = h('input', { type: 'search', placeholder: 'Search tags…', style: 'max-width:240px', 'aria-label': 'Search tags', oninput: e => { query = e.target.value; filter(); } });
  const showSel = h('select', { style: 'width:auto', 'aria-label': 'Which tags to show', onchange: e => { show = e.target.value; filter(); } },
    h('option', { value: 'all' }, 'All tags'), h('option', { value: 'custom' }, 'Custom colours'), h('option', { value: 'auto' }, 'Automatic colours'));

  api('GET', '/api/tag-colors').then(data => {
    automatic = data.automatic;
    const saved = o[k] || {};
    // The form may already hold unsaved edits: those win over what the server read from hugo.toml
    rows = data.tags.map(t => ({ ...t, custom: t.key in saved ? saved[t.key] : null }));
    for (const key of Object.keys(saved)) if (!rows.some(r => r.key === key)) rows.push({ key, name: key, posts: 0, drafts: 0, auto: null, custom: saved[key] });
    list.replaceChildren(...rows.map(rowEl));
    box.replaceChildren(
      h('div', { class: 'row tagc-tools' }, search, showSel, h('span', { style: 'flex:1' }), summary),
      ...(automatic ? [] : [h('p', { class: 'muted small' }, 'The active theme has no automatic tag colours, so only tags with a colour here are coloured on the site.')]),
      list, empty,
      h('div', { class: 'row', style: 'margin-top:10px' }, newName, h('button', { type: 'button', class: 'btn small', onclick: addTag }, '+ Add tag')));
    updateSummary(); filter();
  }).catch(e => box.replaceChildren(h('p', { class: 'note-warn' }, 'Could not load the tags: ' + e.message), mapEditor(f, obj)));
  return box;
}

/** Build a schema for front-matter keys the CMS doesn't know about, so nothing is hidden. */
function inferFields(obj, known) {
  return Object.keys(obj).filter(k => !known.includes(k)).map(k => inferField(k, obj[k]));
}

// Readable names for settings found in the config (Hugo's own, Beacon, PaperMod, HugoDesk's add-ons…), instead of the
// raw key. [label, help]. Keys not listed here are written out as words ("cookieConsent" → "Cookie consent").
// The raw key stays visible as the label's tooltip, for the theme's documentation.
const SETTING_NAMES = {
  author: ['Author', 'Your name, shown on posts and in the page information for search engines.'],
  tagline: ['Tagline', 'A short line under the site name in the header.'],
  subtitle: ['Subtitle'],
  description: ['Site description', 'One or two sentences about the site: used by search engines and when the site is shared.'],
  mainSections: ['Sections with posts', 'The content folders that hold blog posts (usually "posts").'],
  toc: ['Table of contents on posts', 'Show a table of contents at the top of each post.'],
  tocSidebar: ['Table of contents in the sidebar on posts', 'Blog posts show only their table of contents in the sidebar. A post can switch it off (tocSidebar = false).'],
  favicon: ['Favicon', 'The small icon in the browser tab.'],
  logo: ['Logo'], imageDark: ['Image for dark mode', 'Used instead of the normal image when the site is shown in dark mode.'],
  height: ['Height (pixels)'], width: ['Width (pixels)'],
  sidebar: ['Sidebar'], about: ['About me box'], communities: ['Communities box'], coffee: ['"Buy me a coffee" box'],
  recommendations: ['Recommendations box'], latest: ['Latest posts box'],
  topbar: ['Top bar'], header: ['Header'], footer: ['Footer'], social: ['Social links'], socialIcons: ['Social icons'],
  analytics: ['Analytics'], cookieConsent: ['Cookie consent banner'], speaking: ['Speaking page'], events: ['Events page'], tools: ['Tools page'],
  tagColors: ['Tag colours'], palette: ['Colour palette'], hugodesk: ['HugoDesk add-ons'],
  title: ['Title'], name: ['Name'], role: ['Role or job title'], image: ['Image'], photo: ['Photo'], icon: ['Icon'],
  link: ['Link'], links: ['Links'], text: ['Text'], url: ['Link (URL)', 'A page on this site (e.g. /about/) or a full address (https://…).'],
  href: ['Link (URL)'], button: ['Button text'], username: ['Username'], email: ['E-mail address'], label: ['Label'],
  interval: ['Rotation speed (milliseconds)', 'How long each item is shown before the next one: 4000 = 4 seconds.'],
  count: ['Number of items'], limit: ['Maximum number'], max: ['Maximum'], min: ['Minimum'],
  enable: ['Show it'], enabled: ['Show it'], show: ['Show it'], disable: ['Hide it'], hidden: ['Hidden'],
  items: ['Items'], color: ['Colour'], colour: ['Colour'], background: ['Background colour'],
  date: ['Date'], language: ['Language'], locale: ['Language and region'], id: ['ID'], policyPage: ['Privacy policy page'],
  // PaperMod and other common themes
  defaultTheme: ['Light / dark mode', '"auto" follows the visitor\'s system; "light" or "dark" fixes it.'],
  ShowReadingTime: ['Show reading time'], ShowShareButtons: ['Show share buttons'], ShowPostNavLinks: ['Show previous / next post links'],
  ShowBreadCrumbs: ['Show breadcrumbs'], ShowCodeCopyButtons: ['Show copy buttons on code'], ShowWordCount: ['Show word count'],
  ShowRssButtonInSectionTermList: ['Show RSS button on lists'], ShowToc: ['Show table of contents'], TocOpen: ['Table of contents open by default'],
  disableThemeToggle: ['Hide the light / dark switch'], disableSpecial1stPost: ['No highlighted first post'], comments: ['Comments'],
  homeInfoParams: ['Home page introduction'], profileMode: ['Profile mode (home page)'],
  assets: ['Icons and assets'], editPost: ['"Suggest changes" link'], fuseOpts: ['Search options'],
  env: ['Environment'], images: ['Images for sharing', 'Shown when a page is shared on social media and has no image of its own.'],
  keywords: ['Keywords'], DateFormat: ['Date format'],
};
const WORDS = { url: 'URL', id: 'ID', rss: 'RSS', toc: 'table of contents', seo: 'SEO', api: 'API', css: 'CSS', ga: 'Google Analytics' };
/** "cookieConsent" / "show_reading_time" / "ShowReadingTime" → "Cookie consent" / "Show reading time" */
const humanize = key => {
  const words = String(key).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().split(/\s+/)
    .map(w => WORDS[w.toLowerCase()] || w.toLowerCase());
  const s = words.join(' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};
/** A readable label (and help) for a setting; parent = the label of the group it is in ("Show the sidebar"). */
function settingName(key, parent) {
  const known = SETTING_NAMES[key] && Object.hasOwn(SETTING_NAMES, key) ? SETTING_NAMES[key] : null;
  let [label, help] = known || [humanize(key)];
  if (parent && /^(enable|enabled|show)$/i.test(key)) label = `Show the ${parent.replace(/ box$/i, ' box').toLowerCase()}`;
  if (parent && /^(disable|hidden)$/i.test(key)) label = `Hide the ${parent.toLowerCase()}`;
  if (parent && key === 'items') label = parent.replace(/ box$/i, '');
  return { label, help };
}
function inferField(key, v, parent = '', path = key) {
  const { label, help } = settingName(key, parent);
  const base = { key, label, help, tip: `Setting: ${path}` };
  if (typeof v === 'boolean') return { ...base, type: 'bool' };
  if (typeof v === 'number') return { ...base, type: 'number' };
  if (Array.isArray(v)) {
    if (v.every(x => typeof x !== 'object')) return { ...base, type: 'tags' };
    const keys = [...new Set(v.flatMap(x => Object.keys(x || {})))];
    return { ...base, type: 'list', fields: keys.map(kk => inferField(kk, v.find(x => x?.[kk] != null)?.[kk] ?? '', label, `${path}[].${kk}`)) };
  }
  if (v && typeof v === 'object') return { ...base, type: 'group', fields: Object.keys(v).map(kk => inferField(kk, v[kk], label, `${path}.${kk}`)) };
  if (/image|logo|photo|favicon|icon$/i.test(key) && /\.(png|jpe?g|webp|gif|svg|avif|ico)$/i.test(String(v)) || /image|logo|photo/i.test(key)) return { ...base, type: 'image' };
  return { ...base, type: String(v).length > 80 ? 'textarea' : 'text' };
}

// =====================================================================================
// Media picker (modal)
// =====================================================================================
async function uploadFiles(files, { folder = HD.mediaFolder, bundlePath, optimize } = {}) {
  const results = [];
  for (const file of files) {
    const q = bundlePath
      ? `dest=content&path=${encodeURIComponent(bundlePath)}&name=${encodeURIComponent(file.name)}&optimize=${optimize || (imagePrefs.webp ? 'webp' : 'basic')}`
      : `dest=static&dir=${encodeURIComponent(folder)}&name=${encodeURIComponent(file.name)}`;
    results.push(await api('POST', '/api/media/upload?' + q, file, { raw: true }));
  }
  const saved = results.filter(r => r.optimized);
  if (saved.length) {
    const b = saved.reduce((s, r) => s + r.optimized.before, 0), a = saved.reduce((s, r) => s + r.optimized.after, 0);
    toast(`${saved.some(r => r.optimized.webp) ? 'Saved as WebP' : 'Image made smaller'}: ${fmtSize(b)} → ${fmtSize(a)}`);
  }
  return results;
}

/** "Save new images as WebP" for images added to a post (remembered in this browser; on by default). */
const imagePrefs = {
  get webp() { try { return localStorage.getItem('cms-image-webp') !== '0'; } catch { return true; } },
  set webp(v) { try { localStorage.setItem('cms-image-webp', v ? '1' : '0'); } catch { /* not remembered */ } },
};
function webpToggle() {
  const box = h('input', { type: 'checkbox', checked: imagePrefs.webp, onchange: e => { imagePrefs.webp = e.target.checked; document.querySelectorAll('.webp-toggle input').forEach(i => (i.checked = e.target.checked)); } });
  return h('label', { class: 'switch webp-toggle', title: 'New images in this post are stored as WebP quality 90: they look the same but take about 60–85% less space, ' +
    'so commits and pushes are smaller. Always: images wider than 2400px are made smaller and camera data (EXIF, GPS) is removed.' }, box, 'Save new images as WebP');
}

function dropzone(onFiles, text = 'Drop images here or click to upload') {
  const input = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: () => { onFiles([...input.files]); input.value = ''; } });
  const z = h('div', { class: 'dropzone', role: 'button', tabindex: 0, onclick: () => input.click(), onkeydown: e => e.key === 'Enter' && input.click() }, text, input);
  z.addEventListener('dragover', e => { e.preventDefault(); z.classList.add('over'); });
  z.addEventListener('dragleave', () => z.classList.remove('over'));
  z.addEventListener('drop', e => { e.preventDefault(); z.classList.remove('over'); onFiles([...e.dataTransfer.files]); });
  return z;
}

/** Resolves with the chosen path ('/images/x.png' or 'x.png' for a post's own folder), or null. */
function pickImage({ folder = HD.mediaFolder, bundle = null, title = 'Choose an image' } = {}) {
  return new Promise(async resolve => {
    const close = v => { backdrop.remove(); resolve(v); };
    const body = h('div');
    const backdrop = h('div', { class: 'modal-backdrop', onclick: e => e.target === backdrop && close(null) },
      h('div', { class: 'modal' }, h('div', { class: 'topbar' }, h('h1', {}, title), h('div', { class: 'spacer' }), h('button', { class: 'btn', onclick: () => close(null) }, 'Cancel')), body));
    document.body.append(backdrop);
    const esc = e => { if (e.key === 'Escape') { close(null); window.removeEventListener('keydown', esc); } };
    window.addEventListener('keydown', esc);

    async function draw() {
      body.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
      const parts = [];
      if (bundle) {
        const file = await api('GET', '/api/content/file?path=' + encodeURIComponent(bundle.uploadPath));
        const dir = bundle.uploadPath.replace(/\/index\.md$/, '');
        parts.push(h('h2', {}, "This post's own images"),
          h('p', { class: 'muted' }, 'Stored next to the post (recommended for screenshots). Uploading here turns a single-file post into a folder automatically.'),
          h('div', { style: 'margin:-4px 0 10px' }, webpToggle()),
          dropzone(async files => {
            try { const r = await uploadFiles(files, { bundlePath: bundle.uploadPath }); bundle.onUpload?.(r.at(-1).path); draw(); } catch (e) { fail(e); }
          }),
          h('div', { class: 'media-grid', style: 'margin:12px 0 24px' }, (file.bundle ? file.resources : []).map(n =>
            h('div', { class: 'media-tile pick', onclick: () => close(n) }, h('img', { src: `/site-content/${dir}/${n}`, alt: '' }), h('div', { class: 'meta' }, n)))));
      }
      const media = await api('GET', '/api/media');
      // A suggested folder that doesn't exist yet is offered anyway: the first upload creates it
      if (/^images\/[\w\-/]+$/.test(folder) && !media.folders.includes(folder)) media.folders.push(folder);
      let current = media.folders.includes(folder) ? folder : HD.mediaFolder;
      const grid = h('div', { class: 'media-grid' });
      const drawGrid = () => grid.replaceChildren(...media.files.filter(m => m.url.startsWith('/' + current + '/') || current === HD.mediaFolder).map(m =>
        h('div', { class: 'media-tile pick', onclick: () => close(m.url) }, h('img', { src: '/site-static' + m.url, alt: '', loading: 'lazy' }), h('div', { class: 'meta' }, m.url))));
      const sel = h('select', { style: 'max-width:260px', onchange: e => { current = e.target.value; drawGrid(); } }, media.folders.map(f => h('option', { value: f, selected: f === current }, 'static/' + f)));
      // Inside a post, new uploads always go to the post's own folder (above); shared images can only be picked
      parts.push(h('h2', {}, bundle ? `Shared site images (static/${HD.mediaFolder})` : `Site images (static/${HD.mediaFolder})`),
        bundle && h('p', { class: 'muted' }, 'For images used on many pages, like logos. To add a new image to this post, upload it in the section above.'),
        h('div', { class: 'row', style: 'margin-bottom:10px' }, sel),
        !bundle && dropzone(async files => { try { await uploadFiles(files, { folder: current }); folder = current; draw(); } catch (e) { fail(e); } }, 'Drop images here or click to upload into the selected folder'),
        h('div', { style: 'height:12px' }), grid);
      drawGrid();
      body.replaceChildren(...parts);
    }
    draw().catch(fail);
  });
}

/**
 * Asks for a link: address, text and (with the Links in a new tab add-on) whether it opens in a new tab.
 * Resolves to { url, text, newTab }, or null on cancel. selected: the text selected in the editor.
 */
function linkDetails(selected = '') {
  return new Promise(resolve => {
    const close = v => { backdrop.remove(); window.removeEventListener('keydown', esc); resolve(v); };
    const esc = e => { if (e.key === 'Escape') close(null); };
    const field = (label, control, help) => h('div', { class: 'field wide' }, h('label', { for: control.id }, label), control, help && h('div', { class: 'help', html: help }));
    const looksLikeUrl = /^(https?:\/\/|mailto:|\/)\S+$/i.test(selected.trim());
    const url = h('input', { id: 'link-url', type: 'url', value: looksLikeUrl ? selected.trim() : 'https://', placeholder: 'https://… or /about/' });
    const text = h('input', { id: 'link-text', value: looksLikeUrl ? '' : selected, placeholder: 'link text' });
    const can = editorHas('newTabLinks');
    const newTab = h('input', { type: 'checkbox', disabled: !can, checked: false });
    const error = h('div', { class: 'help', style: 'color:var(--danger)' });
    const form = h('form', { class: 'fields', onsubmit: e => {
      e.preventDefault();
      const u = url.value.trim();
      if (!u || u === 'https://') { error.textContent = 'Please fill in the link address.'; url.focus(); return; }
      close({ url: u, text: text.value.replace(/\s+/g, ' ').trim(), newTab: can && newTab.checked });
    } },
      field('Link address *', url, 'A full address (https://…) or a page on this site (e.g. /about/).'),
      field('Link text', text, 'The words that are clicked. Leave empty to use the selected text, or "link text".'),
      h('div', { class: 'field wide' }, h('label', { class: 'switch' }, newTab, 'Open in a new tab'),
        h('div', { class: 'help', html: can ? 'Visitors keep your page open; handy for links to other websites.'
          : 'Activate the <a href="#/addons">Links in a new tab</a> add-on under Plugins to use this.' })),
      error,
      h('div', { class: 'row field wide', style: 'flex-direction:row;justify-content:flex-end;gap:8px' },
        h('button', { type: 'button', class: 'btn', onclick: () => close(null) }, 'Cancel'),
        h('button', { type: 'submit', class: 'btn primary' }, 'Insert link')));
    const backdrop = h('div', { class: 'modal-backdrop', onclick: e => e.target === backdrop && close(null) },
      h('div', { class: 'modal img-details' }, h('div', { class: 'topbar' }, h('h1', {}, 'Link')), form));
    document.body.append(backdrop);
    window.addEventListener('keydown', esc);
    url.focus(); url.select();
  });
}

/** Asks for the details of an image being inserted into a post. Resolves to the Markdown, or null on cancel. */
/** Frames the Images & captions add-on can draw around an image: {frame="…"} on the line under it. */
const IMAGE_FRAMES = [['', 'None'], ['phone', 'Phone'], ['tablet', 'Tablet'], ['browser', 'Browser window'], ['border', 'Border and shadow']];

/** Markdown for an image: ![alt](src "title") and an optional {caption="…" frame="…"} line under it. */
function imageMarkdown(src, { alt, title, caption, frame }) {
  const one = s => String(s || '').replace(/\s+/g, ' ').trim();
  const attr = s => one(s).replace(/"/g, "'");
  let md = `![${one(alt).replace(/([[\]])/g, '\\$1')}](${src}${one(title) ? ` "${attr(title)}"` : ''})`;
  // No description: the site doesn't show image descriptions, so the CMS no longer asks for one
  const attrs = [one(caption) && `caption="${attr(caption)}"`, IMAGE_FRAMES.some(([v]) => v && v === frame) && `frame="${frame}"`].filter(Boolean);
  if (attrs.length) md += `\n{${attrs.join(' ')}}`;
  return md;
}

/**
 * The Image details dialog. Resolves to the Markdown to insert, or null (Cancel).
 * askName (pasted and dropped images, not saved yet): also asks for the file name, and resolves to
 * { name, alt, title, caption, frame } so the image can be saved under that name first.
 */
function imageDetails(src, previewSrc, { askName = false, ext = 'webp', suggest = '' } = {}) {
  return new Promise(resolve => {
    const close = v => { backdrop.remove(); window.removeEventListener('keydown', esc); resolve(v); };
    const esc = e => { if (e.key === 'Escape') close(null); };
    const field = (label, control, help, wide = true) =>
      h('div', { class: 'field' + (wide ? ' wide' : '') }, h('label', { for: control.id }, label), control, help && h('div', { class: 'help', html: help }));
    const alt = h('input', { id: 'img-alt', placeholder: 'e.g. The Devices page in the Intune admin center' });
    const title = h('input', { id: 'img-title', placeholder: 'e.g. Device overview' });
    const caption = h('input', { id: 'img-caption', placeholder: 'e.g. Figure 1: All enrolled devices' });
    const frame = h('select', { id: 'img-frame' }, ...IMAGE_FRAMES.map(([v, label]) => h('option', { value: v }, label)));
    const frameHelp = h('span', {}, 'Optional. Draws a device or window around the image on the site.');
    const error = h('div', { class: 'help', style: 'color:var(--danger)' });
    // File name: follows the title until you type your own
    let nameTouched = !!suggest;
    const name = askName && h('input', { id: 'img-name', value: suggest, placeholder: 'e.g. intune-device-overview', spellcheck: false,
      oninput: () => { nameTouched = !!name.value; } });
    if (askName) title.addEventListener('input', () => { if (!nameTouched) name.value = slugifyText(title.value); });

    const one = s => s.replace(/\s+/g, ' ').trim();
    const insert = () => {
      const stem = askName && slugifyText(name.value);
      if (askName && !stem) { error.textContent = 'Please give the image a file name.'; name.focus(); return; }
      if (!one(alt.value)) { error.textContent = 'Please describe the image in the Alternative text field.'; alt.focus(); return; }
      const v = { alt: alt.value, title: title.value, caption: caption.value, frame: frame.value };
      close(askName ? { name: stem, ...v } : imageMarkdown(src, v));
    };
    const form = h('form', { class: 'fields', onsubmit: e => { e.preventDefault(); insert(); } },
      previewSrc && h('div', { class: 'field wide' }, h('img', { src: previewSrc, alt: '', class: 'img-details-preview',
        // A tall screenshot is probably from a phone: say so next to Frame
        onload: e => { const i = e.target; if (i.naturalHeight > i.naturalWidth * 1.6) frameHelp.textContent = 'This looks like a phone screenshot: try Phone.'; } }),
        !askName && h('div', { class: 'help mono' }, src)),
      askName && field('File name *', name, `Saved in the post's folder as <code>name.${ext}</code>. Lowercase letters, numbers and dashes; filled in from the title until you change it.`),
      field('Title', title, 'Optional. Shown as a tooltip and as the heading when the image is enlarged.', false),
      field('Caption (optional)', caption, 'Shown in small text under the image.', false),
      h('div', { class: 'field' }, h('label', { for: 'img-frame' }, 'Frame'), frame, h('div', { class: 'help' }, frameHelp)),
      field('Alternative text *', alt, 'Required. Describes the image for screen readers and search engines, and is shown if the image can\'t load.'),
      error,
      h('div', { class: 'row field wide', style: 'flex-direction:row;justify-content:flex-end;gap:8px' },
        h('button', { type: 'button', class: 'btn', onclick: () => close(null) }, 'Cancel'),
        h('button', { type: 'submit', class: 'btn primary' }, askName ? 'Save and insert' : 'Insert image')));
    const backdrop = h('div', { class: 'modal-backdrop', onclick: e => e.target === backdrop && close(null) },
      h('div', { class: 'modal img-details' }, h('div', { class: 'topbar' }, h('h1', {}, 'Image details')), form));
    document.body.append(backdrop);
    window.addEventListener('keydown', esc);
    (askName ? name : alt).focus();
  });
}

// =====================================================================================
// Code blocks: languages for the toolbar, and editor-style colours + line numbers in the preview.
// The site colours code with Hugo (Chroma, style github-dark). This small highlighter uses the same
// colours, so the preview looks close to the site without loading a library.
// =====================================================================================
/** [Hugo language name, label in the menu, placeholder code] */
const CODE_LANGS = [
  ['powershell', 'PowerShell', '# Your PowerShell code\nGet-Service | Where-Object { $_.Status -eq "Running" }'],
  ['json', 'JSON', '{\n  "name": "value"\n}'],
  ['bash', 'Bash / shell', '# Your shell commands\necho "Hello"'],
  ['batch', 'Batch (cmd)', 'REM Your batch commands\necho Hello'],
  ['yaml', 'YAML', 'name: value'],
  ['xml', 'XML', '<settings>\n  <setting name="value" />\n</settings>'],
  ['html', 'HTML', '<p>Hello</p>'],
  ['css', 'CSS', '.example { color: red; }'],
  ['javascript', 'JavaScript', 'console.log("Hello");'],
  ['python', 'Python', 'print("Hello")'],
  ['csharp', 'C#', 'Console.WriteLine("Hello");'],
  ['sql', 'SQL', 'SELECT * FROM Devices;'],
  ['kusto', 'KQL (Kusto)', 'IntuneDevices\n| take 10'],
  ['text', 'Plain text (no colours)', 'text'],
];
const CODE_ALIASES = { ps: 'powershell', ps1: 'powershell', pwsh: 'powershell', sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash',
  bat: 'batch', cmd: 'batch', batchfile: 'batch', yml: 'yaml', js: 'javascript', ts: 'javascript', typescript: 'javascript',
  py: 'python', cs: 'csharp', 'c#': 'csharp', kql: 'kusto', svg: 'xml', markup: 'xml', html: 'xml', jsonc: 'json' };
const RX_STR = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/.source;
const RX_NUM = /\b\d+(?:\.\d+)?\b/.source;
/** Per language: [token type, regex] in priority order (earlier wins). No capturing groups inside. */
const CODE_RULES = {
  powershell: [
    ['comment', /<#[\s\S]*?#>|#.*/], ['string', /@"[\s\S]*?"@|@'[\s\S]*?'@|"(?:`.|[^"`])*"|'(?:''|[^'])*'/],
    ['variable', /\$(?:\{[^}]*\}|[\w:?]+)/],
    ['keyword', /\b(?:if|else|elseif|foreach|for|while|do|until|switch|function|filter|param|return|try|catch|finally|throw|begin|process|end|in|break|continue|exit|trap)\b/],
    ['operator', /-(?:eq|ne|gt|ge|lt|le|like|notlike|match|notmatch|contains|notcontains|in|notin|and|or|not|xor|replace|split|join|is|isnot|as|f)\b/],
    ['function', /\b[A-Za-z]+-[A-Za-z]+\b/], ['param', /(?<=\s)-[A-Za-z]\w*/], ['type', /\[[\w.[\]]+\]/], ['number', RX_NUM]],
  json: [['property', /"(?:\\.|[^"\\])*"(?=\s*:)/], ['string', /"(?:\\.|[^"\\])*"/], ['keyword', /\b(?:true|false|null)\b/], ['number', /-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/]],
  bash: [['comment', /(?<![\w$])#.*/], ['string', RX_STR], ['variable', /\$(?:\{[^}]*\}|[\w@#?*!-]+)/],
    ['keyword', /\b(?:if|then|else|elif|fi|for|while|until|do|done|case|esac|in|function|return|export|local|sudo|echo|exit)\b/],
    ['param', /(?<=\s)--?[A-Za-z][\w-]*/], ['number', RX_NUM]],
  batch: [['comment', /^\s*(?:rem\b.*|::.*)/], ['string', /"[^"\n]*"/], ['variable', /%[\w~:]+%|%%?~?\w|!\w+!/],
    ['keyword', /\b(?:echo|set|setlocal|endlocal|if|else|goto|call|exit|for|in|do|not|exist|errorlevel|defined|start|pushd|popd)\b/], ['number', RX_NUM]],
  yaml: [['comment', /#.*/], ['property', /^[ \t-]*[\w.$/-]+(?=\s*:)/], ['string', RX_STR], ['keyword', /\b(?:true|false|null|yes|no)\b/], ['number', RX_NUM]],
  xml: [['comment', /<!--[\s\S]*?-->/], ['tag', /<\/?[\w:.-]+|\/?>/], ['property', /\b[\w:.-]+(?==)/], ['string', RX_STR]],
  css: [['comment', /\/\*[\s\S]*?\*\//], ['string', RX_STR], ['keyword', /@[\w-]+|!important/], ['property', /[\w-]+(?=\s*:[^{}]*;)/],
    ['number', /#[0-9a-fA-F]{3,8}\b|-?\b\d*\.?\d+(?:px|em|rem|%|s|ms|vh|vw|deg|fr)?\b/]],
  javascript: [['comment', /\/\/.*|\/\*[\s\S]*?\*\//], ['string', /`(?:\\.|[^`\\])*`/.source + '|' + RX_STR],
    ['keyword', /\b(?:const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|class|extends|import|from|export|default|async|await|try|catch|finally|throw|typeof|instanceof|in|of|true|false|null|undefined|this)\b/],
    ['function', /\b[A-Za-z_$][\w$]*(?=\s*\()/], ['number', RX_NUM]],
  python: [['comment', /#.*/], ['string', /"""[\s\S]*?"""|'''[\s\S]*?'''/.source + '|[rfb]?(?:' + RX_STR + ')'],
    ['keyword', /\b(?:def|class|return|if|elif|else|for|while|in|not|and|or|is|import|from|as|with|try|except|finally|raise|pass|break|continue|lambda|yield|None|True|False|async|await)\b/],
    ['function', /\b[A-Za-z_]\w*(?=\s*\()/], ['number', RX_NUM]],
  csharp: [['comment', /\/\/.*|\/\*[\s\S]*?\*\//], ['string', /@"(?:""|[^"])*"/.source + '|\\$?(?:' + RX_STR + ')'],
    ['keyword', /\b(?:using|namespace|class|public|private|protected|internal|static|void|var|new|return|if|else|for|foreach|while|in|switch|case|break|try|catch|finally|throw|async|await|string|int|bool|true|false|null|this)\b/],
    ['function', /\b[A-Za-z_]\w*(?=\s*\()/], ['number', RX_NUM]],
  sql: [['comment', /--.*|\/\*[\s\S]*?\*\//], ['string', /'(?:''|[^'])*'/],
    ['keyword', /\b(?:select|from|where|and|or|not|in|is|null|join|inner|left|right|outer|on|group|by|order|having|insert|into|values|update|set|delete|create|table|alter|drop|as|distinct|top|limit|union|case|when|then|else|end|exists|like|between|asc|desc|count|sum|avg|min|max)\b/],
    ['number', RX_NUM]],
  kusto: [['comment', /\/\/.*/], ['string', RX_STR],
    ['keyword', /\b(?:where|project|extend|summarize|by|take|limit|top|sort|order|asc|desc|join|kind|on|union|let|count|distinct|render|ago|now|between|and|or|not|contains|has|in|startswith|endswith|isnotempty|isempty|bin|datetime|timespan)\b/],
    ['operator', /\|/], ['number', RX_NUM]],
};
const CODE_RE = {};
/** The code as HTML, with <span class="tok-…"> around comments, strings, keywords and so on. */
function highlightCode(src, lang) {
  const esc = t => t.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  lang = CODE_ALIASES[lang] || lang;
  const rules = CODE_RULES[lang];
  if (!rules) return esc(src);
  const re = CODE_RE[lang] ||= new RegExp(rules.map(([, r]) => `(${typeof r === 'string' ? r : r.source})`).join('|'), 'gim');
  let out = '', last = 0;
  for (const m of src.matchAll(re)) {
    if (!m[0]) continue;
    const i = m.slice(1).findIndex(g => g !== undefined);
    out += esc(src.slice(last, m.index)) + `<span class="tok-${rules[i][0]}">${esc(m[0])}</span>`;
    last = m.index + m[0].length;
  }
  return out + esc(src.slice(last));
}
/** Preview: colour every code block that names its language, and add line numbers (like the site). */
function highlightPreview(root) {
  root.querySelectorAll('pre > code').forEach(code => {
    const pre = code.parentElement;
    const lang = ([...code.classList].find(c => c.startsWith('language-')) || '').slice(9).toLowerCase();
    const src = code.textContent.replace(/\n$/, '');
    code.innerHTML = highlightCode(src, lang);
    const n = src.split('\n').length;
    pre.classList.add('code-block');
    pre.prepend(h('span', { class: 'code-ln', 'aria-hidden': 'true' }, Array.from({ length: n }, (_, i) => i + 1).join('\n')));
    // Bar above the code, like on the site: the kind of code as a label + a Copy button
    const known = CODE_LANGS.find(([v]) => v === (CODE_ALIASES[lang] || lang));
    const name = !lang || lang.startsWith('wp-block') ? 'Text' : known ? known[1].replace(/ \(.*/, '').replace('Bash / shell', 'Bash') : lang.toUpperCase();
    const copy = h('button', { type: 'button', class: 'code-copy', onclick: async () => {
      try { await navigator.clipboard.writeText(src); copy.textContent = 'Copied!'; } catch { copy.textContent = 'Copy failed'; }
      setTimeout(() => (copy.textContent = 'Copy'), 1500);
    } }, 'Copy');
    const box = h('div', { class: 'code-box' }, h('div', { class: 'code-head' }, h('span', { class: 'code-lang' }, name), copy));
    pre.replaceWith(box);
    box.append(pre);
  });
}

/** Preview HTML for {{< link-card url="…" title="…" description="…" image="…" site="…" >}} (the image src is mapped by the caller). */
function linkCardPreview(attrText) {
  const a = Object.fromEntries([...attrText.matchAll(/(\w+)="([^"]*)"/g)].map(([, k, v]) => [k, v]));
  const esc = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  let host = ''; try { host = new URL(a.url).hostname.replace(/^www\./, ''); } catch { /* not a full URL */ }
  // One line inside a <div>, so Markdown keeps it as a block of HTML
  return `<div class="md-link-card"><a href="${esc(a.url)}" target="_blank" rel="noopener">` +
    (a.image ? `<span class="md-link-card-image"><img src="${esc(a.image)}" alt=""></span>` : '') +
    `<span class="md-link-card-body"><strong>${esc(a.title || host || a.url)}</strong>` +
    (a.description ? `<span class="md-link-card-desc">${esc(a.description)}</span>` : '') +
    `<span class="md-link-card-site">${esc(a.site || host)}</span></span></a></div>\n\n`;
}

/** Preview: turn an image followed by {caption="…" frame="…"} into a figure, like the site does. A description="…" in older posts is ignored, as on the site. */
function renderImageFigures(root) {
  root.querySelectorAll('p').forEach(p => {
    const img = p.firstElementChild;
    if (!img || img.tagName !== 'IMG' || p.children.length !== 1) return;
    const rest = [...p.childNodes].filter(n => n !== img).map(n => n.textContent).join('');
    const m = rest.match(/^\s*\{([^}]*)\}\s*$/);
    if (!m) return;
    const attrs = Object.fromEntries([...m[1].matchAll(/(\w+)="([^"]*)"/g)].map(([, k, v]) => [k, v]));
    const frame = IMAGE_FRAMES.some(([v]) => v && v === attrs.frame) ? attrs.frame : '';
    const body = frame ? h('div', { class: `hd-frame hd-frame-${frame}` },
      frame === 'browser' && h('span', { class: 'hd-frame-bar', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), img) : img;
    const fig = h('figure', { class: 'md-figure' + (frame ? ` hd-figure-${frame}` : '') }, body, attrs.caption && h('figcaption', {}, attrs.caption));
    p.replaceWith(fig);
  });
}

// =====================================================================================
// Hugo preview server (sidebar button)
// =====================================================================================
// ---------- Hugo preview bar (footer): Start / Stop preview and Open preview, with the status
let previewStarting = false;
function drawPreviewBar() {
  const run = !!state.hugo.running, bar = $('#preview-bar'), btn = $('#hugo-toggle'), link = $('#hugo-link');
  if (!bar) return;
  bar.classList.toggle('is-running', run);
  bar.classList.toggle('is-starting', previewStarting && !run);
  $('#preview-status').textContent = run ? `Preview running at ${state.hugo.url.replace(/\/$/, '')} · drafts visible, updates as you save`
    : previewStarting ? 'Starting the preview… (a few seconds)' : 'The preview is not running';
  btn.textContent = run ? '■ Stop preview' : previewStarting ? 'Starting…' : '▶ Start preview';
  btn.className = 'btn ' + (run ? '' : 'primary');
  btn.disabled = previewStarting && !run;
  // Open preview: only while the preview runs (greyed out otherwise)
  link.classList.toggle('is-disabled', !run);
  link.setAttribute('aria-disabled', String(!run));
  link.title = run ? 'Open the preview in your browser' : 'Start the preview first';
  if (run) link.href = state.hugo.url; else link.removeAttribute('href');
  drawLivePreview();
}

// ---------- Live preview on the Dashboard: the running Hugo preview, scaled down to fit the card.
// Hugo's own live reload refreshes it whenever a file is saved, so it follows your edits in real time.
const LIVE_SIZES = { desktop: [1280, 800], mobile: [390, 780] }; // the page is laid out at this size, then scaled
let liveDevice = 'desktop';
try { liveDevice = localStorage.getItem('hugodesk-live-device') === 'mobile' ? 'mobile' : 'desktop'; } catch { /* storage off */ }
function drawLivePreview(box = $('#live-preview')) {
  if (!box) return;
  const run = !!state.hugo.running, url = state.hugo.url;
  // Nothing changed (the status is checked every 10 s): keep the frame as it is, without reloading it
  const key = run ? `${url}|${liveDevice}` : `off|${previewStarting}`;
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box._resize?.disconnect();
  if (!run) {
    box.replaceChildren(h('div', { class: 'live-preview-off' },
      h('div', { class: 'muted' }, previewStarting ? 'Starting the preview… (a few seconds)' : 'Start the preview to see your site here, updated live as you save.'),
      !previewStarting && h('button', { type: 'button', class: 'btn small primary', onclick: () => $('#hugo-toggle').click() }, '▶ Start preview')));
    return;
  }
  const [w, ht] = LIVE_SIZES[liveDevice];
  // Sandboxed: the site's scripts run (live reload, menus…), but it cannot navigate HugoDesk or open pop-ups.
  // Not clickable: a click anywhere opens the full preview in the browser.
  const frame = h('iframe', { src: url, title: 'Live preview of your site', tabindex: '-1', sandbox: 'allow-scripts allow-same-origin', style: `width:${w}px;height:${ht}px` });
  const screen = h('div', { class: 'live-preview-screen' }, frame,
    h('a', { class: 'live-preview-open', href: url, target: '_blank', title: 'Open the preview in your browser', 'aria-label': 'Open the preview in your browser' }));
  const device = (d, label) => h('button', { type: 'button', class: 'seg-btn' + (d === liveDevice ? ' active' : ''), onclick: () => {
    liveDevice = d;
    try { localStorage.setItem('hugodesk-live-device', d); } catch { /* storage off */ }
    drawLivePreview(box);
  } }, label);
  box.replaceChildren(
    h('div', { class: 'live-preview-bar' },
      h('span', { class: 'live-dot', 'aria-hidden': 'true' }), h('span', { class: 'small muted' }, 'Live · updates as you save'),
      h('span', { style: 'flex:1' }),
      h('div', { class: 'seg' }, device('desktop', 'Desktop'), device('mobile', 'Mobile')),
      h('button', { type: 'button', class: 'btn small ghost', title: 'Reload the preview', onclick: () => { frame.src = url; } }, '↻')),
    screen);
  // Scale the full-size page down to the card's width (mobile: to the same height, centred)
  const fit = () => {
    const full = box.clientWidth;
    if (!full) return;
    const height = full * LIVE_SIZES.desktop[1] / LIVE_SIZES.desktop[0];
    const scale = liveDevice === 'desktop' ? full / w : height / ht;
    frame.style.transform = `scale(${scale})`;
    screen.style.width = `${w * scale}px`;
    screen.style.height = `${ht * scale}px`;
  };
  box._resize = new ResizeObserver(fit);
  box._resize.observe(box);
  fit();
}
async function refreshHugo() {
  try {
    state.hugo = await api('GET', '/api/hugo/status');
    if (state.hugo.running) previewStarting = false;
    drawPreviewBar();
  } catch { /* server not reachable */ }
}
$('#hugo-toggle').addEventListener('click', async () => {
  try {
    const stopping = state.hugo.running;
    await api('POST', stopping ? '/api/hugo/stop' : '/api/hugo/start');
    previewStarting = !stopping;
    drawPreviewBar();
    if (stopping) toast('Preview stopped');
    // Check a few times until it runs (Hugo needs a moment to build the site)
    for (const ms of [300, 1500, 3000, 5000, 8000, 12000]) setTimeout(refreshHugo, ms);
    setTimeout(() => { if (previewStarting) { previewStarting = false; refreshHugo(); toast('The preview did not start. Dashboard → Show preview log shows why.', 'error'); } }, 20000);
  } catch (e) { previewStarting = false; drawPreviewBar(); fail(e); }
});
$('#hugo-link').addEventListener('click', e => { if (!state.hugo.running) e.preventDefault(); });
const viewOnSite = url => state.hugo.running ? h('a', { class: 'btn small ghost', href: state.hugo.url.replace(/\/$/, '') + url, target: '_blank' }, 'View ↗') : null;

// =====================================================================================
// Views
// =====================================================================================

// ---------- Dashboard
routes.dashboard = async () => {
  const body = pageShell({ title: 'Dashboard' });
  // Sessions and events only exist with the beacon preset
  const none = { data: {} };
  const [items, sessions, events] = await Promise.all([
    contentList(true),
    isBeacon() ? api('GET', '/api/data?name=sessions.toml').catch(() => none) : none,
    isBeacon() ? api('GET', '/api/data?name=events.toml').catch(() => none) : none]);
  const posts = items.filter(i => i.kind === 'post');
  const today = new Date().toISOString().slice(0, 10);
  const upcoming = arr => (arr || []).filter(s => String(s.endDate || s.date) >= today).length;

  const buildOut = h('pre', { class: 'log', hidden: true });
  const logOut = h('pre', { class: 'log', hidden: true });
  const livePreview = h('div', { class: 'live-preview', id: 'live-preview' });
  const viewsCard = feature('analytics') ? statCard('Views (30 days)', '…', '#/analytics') : null;
  if (viewsCard) {
    const { start, end } = analyticsRange('30d');
    api('GET', `/api/analytics/report?start=${start}&end=${end}`)
      .then(r => { viewsCard.querySelector('.stat').textContent = r.ga.connected || r.importsTotal ? fmtNum(r.totals.views) : '–'; })
      .catch(() => { viewsCard.querySelector('.stat').textContent = '–'; });
  }

  body.append(
    h('div', { class: 'grid cols-4' },
      viewsCard,
      statCard('Published posts', posts.filter(p => !p.draft).length, '#/posts?tab=live'),
      statCard('Drafts', posts.filter(p => p.draft).length, '#/posts?tab=draft'),
      statCard('Pages', items.filter(i => i.kind === 'page').length, '#/pages'),
      isBeacon() && statCard('Upcoming talks', upcoming(sessions.data.sessions), '#/sessions'),
      isBeacon() && statCard('Upcoming events', upcoming(events.data.events), '#/events')),
    h('div', { style: 'height:16px' }),
    h('div', { class: 'grid cols-2' },
      h('div', { class: 'card' },
        h('h2', {}, 'Quick actions'),
        h('div', { class: 'row' },
          h('button', { class: 'btn primary', onclick: () => newContent('post') }, '+ New post'),
          h('button', { class: 'btn', onclick: () => newContent('page') }, '+ New page'),
          isBeacon() && h('a', { class: 'btn', href: '#/sessions' }, '+ Speaking session'),
          isBeacon() && h('a', { class: 'btn', href: '#/events' }, '+ Event')),
        h('h2', { style: 'margin-top:20px' }, 'Recent posts'),
        h('table', {}, h('tbody', {}, posts.slice(0, 6).map(p => h('tr', {},
          h('td', {}, h('a', { class: 'title-link', href: editHref(p) }, p.title)),
          h('td', {}, statusPill(p)), h('td', { class: 'muted' }, fmtDate(p.date))))))),
      h('div', { class: 'card' },
        h('h2', {}, 'Preview & build'),
        h('p', { class: 'muted' }, 'Start and open the preview with the bar at the bottom of the window: it runs ', h('code', {}, 'hugo server -D'), ' (drafts visible) and reloads as you save. Build regenerates the ', h('code', {}, 'public/'), ' folder.'),
        livePreview,
        h('div', { class: 'row' },
          h('button', { class: 'btn', onclick: async () => { const s = await api('GET', '/api/hugo/status'); logOut.hidden = false; logOut.textContent = s.log.join('\n') || '(no output yet)'; } }, 'Show preview log'),
          h('button', { class: 'btn primary', onclick: async e => {
            e.target.disabled = true; buildOut.hidden = false; buildOut.textContent = 'Building…';
            try { const r = await api('POST', '/api/hugo/build'); buildOut.textContent = r.out; toast(r.code === 0 ? 'Build finished' : 'Build failed', r.code === 0 ? '' : 'error'); }
            catch (err) { fail(err); } finally { e.target.disabled = false; }
          } }, 'Build site'),
          h('a', { class: 'btn', href: '#/publish', title: 'Commit your changes with Git and push them to your host' }, 'Publish…')),
        logOut, buildOut)));
  drawLivePreview(livePreview);
};
const statCard = (label, n, href) => h('a', { class: 'card', href, style: 'text-decoration:none;color:inherit;margin:0' }, h('div', { class: 'muted' }, label), h('div', { class: 'stat' }, n));

/** 'draft' | 'scheduled' | 'live' */
const postStatus = p => p.draft ? 'draft' : p.date && new Date(p.date) > new Date() ? 'scheduled' : 'live';
function statusPill(p) {
  const s = postStatus(p);
  if (s === 'draft') return h('span', { class: 'pill draft' }, 'Draft');
  if (s === 'scheduled') return h('span', { class: 'pill scheduled', title: 'Published automatically after this date (on the next build)' }, 'Scheduled');
  return h('span', { class: 'pill live' }, 'Published');
}
const editHref = p => `#/edit?path=${encodeURIComponent(p.path)}&kind=${p.kind}`;

async function newContent(kind) {
  const title = prompt(kind === 'post' ? 'Title of the new post:' : 'Title of the new page:');
  if (!title) return;
  let addToMenu = null;
  if (kind === 'page') addToMenu = confirm('Add this page to the main navigation menu?') ? 'main' : null;
  try {
    const r = await api('POST', '/api/content/new', { kind, title, addToMenu });
    state.content = null;
    location.hash = `#/edit?path=${encodeURIComponent(r.path)}&kind=${kind}`;
  } catch (e) { fail(e); }
}

// ---------- Posts & pages lists
function contentListView(kind) {
  return async (params = new URLSearchParams()) => {
    const content = await contentList(true);
    const all = content.filter(i => i.kind === kind), others = content.filter(i => i.kind !== kind); // others: counts for the other tab(s)
    const body = pageShell({
      title: kind === 'post' ? 'Posts' : 'Pages',
      intro: kind === 'post'
        ? `Blog posts live in ${HD.postSections.map(sec => `<code>content/${sec}/</code>`).join(', ')}. Drafts are only visible in the preview, not on the built site.`
        : 'Everything else in <code>content/</code> (About, Contact, section pages…). Add a page to a menu under <a href="#/navigation">Navigation menus</a>.',
      actions: [h('button', { class: 'btn primary', onclick: () => newContent(kind) }, kind === 'post' ? '+ New post' : '+ New page')],
    });
    // Tabs: post status tabs plus a Pages tab. Post tabs come from the address (#/posts?tab=draft), else the last
    // post tab used while the CMS is open, else Published. The Pages tab is the #/pages view.
    const TABS = [['live', 'Published'], ['draft', 'Drafts'], ['scheduled', 'Scheduled'], ['all', 'All posts'], ['pages', 'Pages']];
    const validTab = v => TABS.some(([id]) => id === v && id !== 'pages') ? v : null;
    let q = '', status = kind === 'post' ? (validTab(params.get('tab')) || validTab(state.postFilter) || 'live') : 'pages';
    const tbody = h('tbody');
    const isPost = kind === 'post';
    const noun = n => isPost ? `post${n === 1 ? '' : 's'}` : `page${n === 1 ? '' : 's'}`;
    // ---- view counts (sites with the view counter): same number as the eye on the live post. Loaded after the
    // list is shown, for published posts only; the column is in the Published and All posts tabs.
    let views = null; // null: not loaded (yet) or no view counter on this site
    const showViews = () => isPost && views && (status === 'live' || status === 'all');
    const EYE = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
    const viewsCell = p => {
      const n = postStatus(p) === 'live' ? views.views[p.url] : undefined;
      if (n == null) return h('td', { class: 'num muted' }, postStatus(p) === 'live' ? '–' : '');
      return h('td', { class: 'num post-views', title: `Viewed ${n.toLocaleString('en-US')} ${n === 1 ? 'time' : 'times'}` },
        h('span', { class: 'post-views-icon', html: EYE }), n.toLocaleString('en-US'));
    };
    if (isPost) {
      const urls = all.filter(p => postStatus(p) === 'live' && p.url).map(p => p.url);
      if (urls.length) api('POST', '/api/content/views', { urls }).then(r => {
        // Only with a working connection to the site's view counter; otherwise there is no Views column
        if (!r.available || !r.live) return;
        views = r;
        if (body.isConnected) draw();
      }).catch(() => { /* no view counts: the column stays away */ });
    }
    // ---- sorting: click Title, Date or Views; again to reverse. Default: the list's own order (newest first).
    // Kept while the CMS is open. Posts without a number sort last either way.
    let sort = state.contentSort?.[kind] || null; // { key: 'title' | 'date' | 'views', dir: 1 | -1 }
    const sortValue = (p, key) => key === 'title' ? p.title.toLowerCase()
      : key === 'date' ? (p.date ? new Date(p.date).getTime() : null)
      : (views && postStatus(p) === 'live' ? views.views[p.url] ?? null : null);
    const sorted = list => {
      if (!sort || (sort.key === 'views' && !showViews())) return list;
      const { key, dir } = sort;
      return list.map((p, i) => ({ p, i, v: sortValue(p, key) })).sort((a, b) =>
        a.v == null || b.v == null ? (a.v == null) - (b.v == null) || a.i - b.i
          : (typeof a.v === 'string' ? a.v.localeCompare(b.v) : a.v - b.v) * dir || a.i - b.i).map(x => x.p);
    };
    const setSort = key => {
      // First click: Views and Date high to low, Title A to Z
      const first = key === 'title' ? 1 : -1;
      sort = sort?.key === key ? { key, dir: -sort.dir } : { key, dir: first };
      (state.contentSort ||= {})[kind] = sort;
      draw();
      headRow.querySelector(`[data-sort="${key}"]`)?.focus();
    };
    const sortTh = (key, label, attrs = {}) => {
      const on = sort?.key === key && (key !== 'views' || showViews());
      return h('th', { ...attrs, 'aria-sort': on ? (sort.dir > 0 ? 'ascending' : 'descending') : null },
        h('button', { type: 'button', class: 'th-sort' + (on ? ' active' : ''), 'data-sort': key, onclick: () => setSort(key) },
          label, h('span', { class: 'th-sort-arrow', 'aria-hidden': 'true' }, on ? (sort.dir > 0 ? '▲' : '▼') : '↕')));
    };
    const visible = () => sorted(all.filter(p =>
      (!isPost || status === 'all' || postStatus(p) === status) &&
      (!q || (p.title + ' ' + p.tags.join(' ') + ' ' + p.path).toLowerCase().includes(q))));

    // ---- selection + bulk actions (publish / unpublish for posts, delete for both)
    const selected = new Set();
    const selectAll = h('input', { type: 'checkbox', title: 'Select all shown', onchange: e => {
      visible().forEach(p => e.target.checked ? selected.add(p.path) : selected.delete(p.path)); draw();
    } });
    const publishBtn = isPost && h('button', { class: 'btn small primary', onclick: () => bulkDraft(false) });
    const unpublishBtn = isPost && h('button', { class: 'btn small', onclick: () => bulkDraft(true) });
    const clearBtn = h('button', { class: 'btn small ghost', onclick: () => { selected.clear(); draw(); } }, 'Clear selection');
    const bulkBar = h('div', { class: 'row bulk-bar', hidden: true }, h('span', { class: 'bulk-count' }), publishBtn, unpublishBtn, clearBtn);
    // Always visible; turns red once something is selected
    const deleteBtn = h('button', { class: 'btn small bulk-delete', disabled: true, onclick: () => bulkDelete() });
    const updateBulk = () => {
      const sel = all.filter(p => selected.has(p.path));
      bulkBar.hidden = !sel.length;
      bulkBar.querySelector('.bulk-count').textContent = `${sel.length} selected`;
      if (isPost) {
        const drafts = sel.filter(p => p.draft).length, live = sel.length - drafts;
        publishBtn.textContent = `Publish${drafts ? ` ${drafts} draft${drafts === 1 ? '' : 's'}` : ''}`;
        publishBtn.disabled = !drafts;
        unpublishBtn.textContent = `Back to draft${live ? ` (${live})` : ''}`;
        unpublishBtn.disabled = !live;
      }
      deleteBtn.disabled = !sel.length;
      deleteBtn.classList.toggle('danger-solid', sel.length > 0);
      deleteBtn.textContent = sel.length ? `Delete ${sel.length} ${noun(sel.length)}` : 'Delete selected';
      const vis = visible();
      selectAll.checked = vis.length > 0 && vis.every(p => selected.has(p.path));
      selectAll.indeterminate = !selectAll.checked && vis.some(p => selected.has(p.path));
    };
    async function bulkDelete() {
      const targets = all.filter(p => selected.has(p.path));
      if (!targets.length) return;
      const names = targets.slice(0, 10).map(p => '• ' + p.title).join('\n') + (targets.length > 10 ? `\n…and ${targets.length - 10} more` : '');
      if (!confirm(`Delete ${targets.length} ${noun(targets.length)}?\n\n${names}\n\nThey are moved to cms/trash/, so you can still get them back.`)) return;
      deleteBtn.disabled = true;
      try {
        const { results } = await api('POST', '/api/content/delete-many', { paths: targets.map(p => p.path) });
        const failed = results.filter(r => !r.ok);
        const gone = new Set(results.filter(r => r.ok).map(r => r.path));
        for (let i = all.length - 1; i >= 0; i--) if (gone.has(all[i].path)) all.splice(i, 1);
        state.content = null;
        selected.clear();
        if (failed.length) toast(`${failed.length} could not be deleted: ` + failed.map(f => `${f.path} (${f.error})`).join(', '), 'error');
        if (gone.size) toast(`${gone.size} ${noun(gone.size)} moved to cms/trash/`);
      } catch (e) { fail(e); }
      draw();
    }
    async function bulkDraft(draft) {
      const targets = all.filter(p => selected.has(p.path) && p.draft !== draft);
      if (!targets.length) return;
      const future = targets.filter(p => p.date && new Date(p.date) > new Date()).length;
      const msg = draft
        ? `Turn ${targets.length} post(s) back into drafts? They disappear from the live site on the next build.`
        : `Publish ${targets.length} draft(s)? They appear on the live site after the next build and commit.` +
          (future ? `\n\n${future} of them have a future date and will show as Scheduled until that date.` : '');
      if (!confirm(msg)) return;
      publishBtn.disabled = unpublishBtn.disabled = true;
      try {
        const { results } = await api('POST', '/api/content/draft', { paths: targets.map(p => p.path), draft });
        const failed = results.filter(r => !r.ok);
        for (const r of results) if (r.ok) { const p = all.find(x => x.path === r.path); if (p) p.draft = draft; }
        state.content = null;
        selected.clear();
        if (failed.length) toast(`${failed.length} could not be changed: ` + failed.map(f => `${f.path} (${f.error})`).join(', '), 'error');
        const ok = results.length - failed.length;
        if (ok) toast(draft ? `${ok} post(s) turned back into drafts` : `${ok} post(s) published`);
      } catch (e) { fail(e); }
      draw();
    }

    // ---- status tabs (with counts). Switching tabs clears the selection, so bulk actions never touch hidden posts.
    const tabBar = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Posts by status, and pages' });
    const selectTab = v => {
      if (v === status) return;
      // Moving between posts and pages opens the other list (own title, columns and New button)
      if (v === 'pages') { location.hash = '#/pages'; return; }
      if (!isPost) { state.postFilter = v; location.hash = '#/posts?tab=' + v; return; }
      status = v; state.postFilter = v; selected.clear();
      history.replaceState(null, '', '#/posts?tab=' + v); state.hash = location.hash;
      draw();
      tabBar.querySelector('[aria-selected="true"]')?.focus();
    };
    const drawTabs = () => tabBar.replaceChildren(...TABS.map(([v, label], i) => {
      const posts = isPost ? all : others.filter(p => p.kind === 'post'), pages = isPost ? others.filter(p => p.kind === 'page') : all;
      const n = v === 'pages' ? pages.length : v === 'all' ? posts.length : posts.filter(p => postStatus(p) === v).length;
      return h('button', { type: 'button', role: 'tab', class: 'tab' + (status === v ? ' active' : ''), 'aria-selected': String(status === v), tabindex: status === v ? '0' : '-1',
        onclick: () => selectTab(v),
        onkeydown: e => { // arrow keys move between tabs
          const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
          if (step) { e.preventDefault(); selectTab(TABS[(i + step + TABS.length) % TABS.length][0]); }
        } }, label, h('span', { class: 'seg-count' }, n));
    }));

    const draw = () => { drawTabs(); tbody.replaceChildren(...visible().map(p => h('tr', { class: selected.has(p.path) ? 'selected' : '' },
      h('td', { class: 'check-cell' }, h('input', { type: 'checkbox', checked: selected.has(p.path), 'aria-label': 'Select ' + p.title, onchange: e => {
        e.target.checked ? selected.add(p.path) : selected.delete(p.path);
        e.target.closest('tr').classList.toggle('selected', e.target.checked);
        updateBulk();
      } })),
      h('td', {}, h('a', { class: 'title-link', href: editHref(p) }, p.title), h('div', { class: 'muted small' }, p.error ? '⚠ ' + p.error : 'content/' + p.path)),
      kind === 'post' && h('td', {}, statusPill(p)),
      kind === 'post' && h('td', { class: 'muted' }, fmtDate(p.date)),
      showViews() && viewsCell(p),
      h('td', {}, kind === 'post' ? p.tags.map(t => h('span', { class: 'minitag' }, '#' + t)) : h('span', { class: 'muted' }, p.layout || 'default')),
      h('td', { style: 'text-align:right;white-space:nowrap' },
        viewOnSite(p.url),
        h('a', { class: 'btn small', href: editHref(p) }, 'Edit'), ' ',
        h('button', { class: 'btn small danger', onclick: () => deleteContent(p, () => routes[kind === 'post' ? 'posts' : 'pages']()) }, 'Delete')))));
      headRow.replaceChildren(...[h('th', { class: 'check-cell' }, selectAll), sortTh('title', 'Title'), isPost && [h('th', {}, 'Status'), sortTh('date', 'Date')],
        showViews() && sortTh('views', 'Views', { class: 'num', title: 'Views on the live site: the same number as the eye on the post (starting number plus the live counter)' }),
        h('th', {}, isPost ? 'Tags' : 'Layout'), h('th')].flat().filter(Boolean));
      updateBulk();
    };
    const headRow = h('tr');
    body.append(h('div', { class: 'card' },
      tabBar,
      h('div', { class: 'list-tools' },
        h('input', { type: 'search', placeholder: 'Search…', oninput: e => { q = e.target.value.toLowerCase(); draw(); } }),
        deleteBtn),
      bulkBar,
      h('table', {}, h('thead', {}, headRow), tbody)));
    draw();
  };
}
routes.posts = contentListView('post');
routes.pages = contentListView('page');

async function deleteContent(p, after) {
  if (!confirm(`Delete "${p.title}"?\n\nIt is moved to the trash folder in the HugoDesk folder, so you can still get it back.`)) return;
  try { const r = await api('POST', '/api/content/delete', { path: p.path }); state.content = null; toast('Moved to ' + r.movedTo); after?.(); }
  catch (e) { fail(e); }
}

// ---------- Post / page editor
const SEO_FIELDS = ['description', 'keyphrase', 'seoTitle', 'ogImage', 'canonical', 'noindex', 'sitemap', 'lastmod'];
// beacon preset: the fields its theme reads. Generic: only Hugo's own fields get a special editor; the rest shows under "Other front matter".
const BEACON_POST_FIELDS = ['title', 'date', 'draft', 'slug', 'tags', 'description', 'image', 'imageAlt', 'imageCaption', 'toc', 'tocSidebar', 'author', 'sidebar', 'searchExclude', 'aliases', ...SEO_FIELDS];
// Share buttons & author card add-on (detected in the theme or website): a switch for each in the post's Options
const POST_EXTRA_FIELDS = () => [
  editorHas('showShare') && { key: 'showShare', label: 'Share buttons under the post', type: 'bool', defaultOn: true },
  editorHas('showAuthorCard') && { key: 'showAuthorCard', label: 'Author card under the post', type: 'bool', defaultOn: true },
].filter(Boolean);
const postFields = () => [...(isBeacon() ? BEACON_POST_FIELDS : ['title', 'date', 'draft', 'slug', 'tags', 'categories', 'description', 'aliases', ...(feature('seo') ? SEO_FIELDS : []),
  ...(editorHas('tocSidebar') ? ['tocSidebar', 'sidebar'] : [])]), ...POST_EXTRA_FIELDS().map(f => f.key)];

// =====================================================================================
// SEO panel for posts: keyphrase, SEO title, meta description, Google preview and a live checklist
// =====================================================================================
const slugifyText = s => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** The post's URL, following [permalinks.page.<section>] like the server does. */
function postUrl(config, fm, bundleDir) {
  const section = (bundleDir && bundleDir.split('/')[0]) || postSection();
  const old = typeof config.permalinks?.[section] === 'string' ? config.permalinks[section] : null;
  const pattern = config.permalinks?.page?.[section] || old;
  const slug = fm.slug || slugifyText(fm.title);
  const folder = bundleDir ? bundleDir.split('/').pop() : slug;
  if (!pattern) return `/${section}/${folder}/`;
  const m = String(fm.date || '').match(/^(\d{4})-(\d{2})-(\d{2})/) || [];
  const t = { year: m[1] || 'yyyy', month: m[2] || 'mm', day: m[3] || 'dd', slug, title: slugifyText(fm.title), contentbasename: folder, filename: folder, section };
  return pattern.replace(/:(contentbasename|filename|section|year|month|day|slug|title)/g, (_, k) => t[k]).replace(/\/{2,}/g, '/');
}

/** Pull what the checks need out of the Markdown: plain text, headings, first paragraph, images, links. */
function analyseMarkdown(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const headings = [], textLines = [];
  let inCode = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) { inCode = !inCode; continue; }
    if (inCode) continue;
    const hm = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (hm) { headings.push({ level: hm[1].length, text: hm[2] }); continue; }
    textLines.push(line);
  }
  const prose = textLines.join('\n')
    .replace(/\{\{[<%][\s\S]*?[>%]\}\}/g, ' ')        // shortcodes
    .replace(/^\s*\{[^}\n]*\}\s*$/gm, ' ')            // {caption="…"} lines
    .replace(/^\s*>\s*\[![A-Z]+\][^\n]*/gim, ' ');    // callout markers
  const images = [...prose.matchAll(/!\[([^\]]*)\]\(([^)\s]+)/g)].map(m => ({ alt: m[1].trim(), src: m[2] }));
  const links = [...prose.matchAll(/(?<!!)\[[^\]]*\]\(([^)\s]+)/g)].map(m => m[1]);
  // Link cards ({{< link-card url="…" >}}) are links too; the shortcodes are stripped from prose, so read them from the text
  for (const m of textLines.join('\n').matchAll(/\{\{<\s*link-card\b(?:(?!>\}\})[\s\S])*?\burl\s*=\s*(["'])(.*?)\1/g)) if (m[2].trim()) links.push(m[2].trim());
  const plain = prose
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`[^`]*`/g, ' ')
    .replace(/[*_~>#|-]+/g, ' ')
    .replace(/\s+/g, ' ').trim();
  const words = plain ? plain.split(' ').filter(w => /[\p{L}\p{N}]/u.test(w)) : [];
  // First paragraph = first block of real text (not an image, quote, list or table)
  const blocks = textLines.join('\n').split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
  const first = blocks.find(b => !/^(!\[|\{\{|\{|>|[-*+] |\d+\. |\|)/.test(b)) || '';
  return { headings, images, links, plain, words, firstParagraph: first.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') };
}

const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
function countPhrase(text, phrase) {
  if (!phrase) return 0;
  const esc = norm(phrase).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
  return (norm(text).match(new RegExp(`(^|[^\\p{L}\\p{N}])${esc}(?=$|[^\\p{L}\\p{N}])`, 'gu')) || []).length;
}

/**
 * Builds the SEO card. ctx: { fm, getBody, config, bundleDir, others (other posts) }.
 * Returns { el, update } — call update() whenever the post changes.
 */
function seoCard(ctx) {
  const { fm, config } = ctx;
  const siteTitle = config.title || '';
  const host = (() => { try { return new URL(config.baseURL).host; } catch { return 'your-site'; } })();
  const counter = () => h('span', { class: 'seo-counter' });
  const bar = () => h('div', { class: 'seo-bar' }, h('span'));

  const kp = h('input', { value: fm.keyphrase || '', placeholder: 'e.g. hugo dark mode', oninput: e => { setPath(fm, 'keyphrase', e.target.value.trim()); update(); } });
  const kpWarn = h('div', { class: 'help' });
  const titleCount = counter(), titleBar = bar();
  const seoTitle = h('input', { value: fm.seoTitle || '', oninput: e => { setPath(fm, 'seoTitle', e.target.value); update(); } });
  const descCount = counter(), descBar = bar();
  const desc = h('textarea', { rows: 3, value: fm.description || '', placeholder: 'One or two sentences that make people want to click: what will they learn or solve?',
    oninput: e => { setPath(fm, 'description', e.target.value); update(); } });
  const snippet = h('div', { class: 'serp' });
  const social = h('div', { class: 'social-card' });
  // Checklist in three collapsible cards: "Needs attention" (red), "To improve" (orange) and "Done" (green). Rebuilt on
  // every update, so a check moves to another card as soon as its status changes; the open/closed state is kept.
  const seoGroup = (cls, title, open, empty) => {
    const list = h('ul', { class: 'seo-checks' }), count = h('span', { class: 'seo-group-count' });
    const card = h('details', { class: 'seo-group ' + cls, open }, h('summary', {}, title, count), list);
    return { card, fill: items => { list.replaceChildren(...(items.length ? items : [h('li', { class: 'muted small' }, empty)])); count.textContent = items.length; } };
  };
  const badGroup = seoGroup('seo-group-bad', 'Needs attention', true, 'Nothing needs attention.');
  const okGroup = seoGroup('seo-group-ok', 'To improve', true, 'Nothing left to improve.');
  const doneGroup = seoGroup('seo-group-done', 'Done', false, 'No checks passed yet.');
  const checklist = h('div', { class: 'seo-groups' }, badGroup.card, okGroup.card, doneGroup.card);
  const score = h('span', { class: 'pill' });

  // Advanced: social image, canonical, noindex, last updated
  const noindex = h('input', { type: 'checkbox', checked: !!fm.noindex, onchange: e => {
    if (e.target.checked) { fm.noindex = true; fm.sitemap = { ...(fm.sitemap || {}), disable: true }; }
    else { delete fm.noindex; if (fm.sitemap) { delete fm.sitemap.disable; if (!Object.keys(fm.sitemap).length) delete fm.sitemap; } }
    setDirty(); update();
  } });
  const lastmod = h('input', { type: 'datetime-local', 'data-fm': 'lastmod', value: toLocalInput(fm.lastmod), oninput: e => { setPath(fm, 'lastmod', fromLocalInput(e.target.value)); update(); } });
  const advanced = h('details', { class: 'seo-advanced' }, h('summary', {}, 'Social image, canonical URL, hide from Google, last updated'),
    renderFields([
      { key: 'ogImage', label: 'Social media image (optional)', type: 'image', wide: true, help: 'Shown when the post is shared on LinkedIn, X, Teams… Leave empty to use the featured image. Cropped to 1200 × 630.' },
      { key: 'canonical', label: 'Canonical URL (optional)', type: 'url', wide: true, placeholder: 'https://…', help: 'Only when this post was first published somewhere else (e.g. a company blog): the full URL of the original, so Google does not see duplicate content.' },
    ], fm, ctx.fieldCtx),
    h('div', { class: 'fields' },
      h('div', { class: 'field wide' }, h('label', {}, 'Last updated'), h('div', { class: 'inline' }, lastmod,
        h('button', { type: 'button', class: 'btn small', onclick: () => { const v = toLocalInput(new Date().toISOString()); lastmod.value = v; setPath(fm, 'lastmod', fromLocalInput(v)); update(); } }, 'Now'),
        h('button', { type: 'button', class: 'btn small ghost', onclick: () => { lastmod.value = ''; setPath(fm, 'lastmod', ''); update(); } }, 'Clear')),
        h('div', { class: 'help' }, 'Set this when you update an older post with new information. Google shows it as the date of the post and treats it as fresh content.')),
      h('div', { class: 'field wide' }, h('label', { class: 'switch' }, noindex, 'Hide this post from Google (noindex)'),
        h('div', { class: 'help' }, 'Adds a noindex tag and leaves the post out of the sitemap. Visitors can still open it.'))));

  const el = h('div', { class: 'card seo-card' },
    h('div', { class: 'row', style: 'align-items:center' }, h('h2', { style: 'margin:0' }, 'SEO'), h('span', { style: 'flex:1' }), score),
    h('div', { class: 'fields' },
      h('div', { class: 'field wide' }, h('label', {}, 'Focus keyphrase'), kp, kpWarn,
        h('div', { class: 'help' }, 'The search words you most want this post to be found for. Only used for the checks below; not shown on the site.')),
      h('div', { class: 'field wide' }, h('label', {}, 'SEO title ', titleCount), seoTitle, titleBar,
        h('div', { class: 'help' }, `Title in Google and on social media; " | ${siteTitle}" is added. Leave empty to use the post title.`)),
      h('div', { class: 'field wide' }, h('label', {}, 'Meta description ', descCount), desc, descBar,
        h('div', { class: 'help' }, 'Shown under the title in Google, on social media and as the summary in your post lists. Aim for 120–160 characters.'))),
    h('div', { class: 'help', style: 'margin:14px 0 6px;font-weight:600' }, 'Google preview'), snippet,
    h('div', { class: 'help', style: 'margin:14px 0 6px;font-weight:600' }, 'Social media preview (LinkedIn, Teams, X…)'), social,
    h('div', { class: 'help row', style: 'margin:16px 0 6px;font-weight:600;justify-content:space-between;align-items:center' }, 'Checklist',
      // The checks run live on every change; this re-reads the post and the fields in case something was missed
      h('button', { type: 'button', class: 'btn small ghost', title: 'Run all checks again', onclick: () => { update(); toast('Checklist refreshed'); } }, '↻ Refresh')),
    checklist,
    advanced);

  function meter(countEl, barEl, len, [okMin, goodMin, goodMax, okMax]) {
    const st = len === 0 ? 'bad' : len >= goodMin && len <= goodMax ? 'good' : len >= okMin && len <= okMax ? 'ok' : 'bad';
    countEl.textContent = `${len} characters`;
    countEl.className = 'seo-counter ' + st;
    barEl.className = 'seo-bar ' + st;
    barEl.firstChild.style.width = Math.min(100, (len / goodMax) * 100) + '%';
  }

  function update() {
    const body = ctx.getBody();
    const a = analyseMarkdown(body);
    const phrase = (fm.keyphrase || '').trim();
    const title = fm.title || '';
    const pageTitle = (fm.seoTitle || '').trim() || title;
    const fullTitle = `${pageTitle} | ${siteTitle}`;
    const description = (fm.description || '').trim();
    const slug = fm.slug || slugifyText(title);
    const url = postUrl(config, fm, ctx.bundleDir);

    seoTitle.placeholder = title || 'Post title';
    meter(titleCount, titleBar, fullTitle.length, [30, 40, 60, 70]);
    meter(descCount, descBar, description.length, [70, 120, 160, 200]);

    // Google-style snippet
    const shownDesc = description || a.plain.slice(0, 160);
    const cut = (s, n) => s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + ' …' : s;
    // Same image the site uses for Google / social media: ogImage, else the featured image,
    // else a feature* / featured* / cover* file in the post folder (see seo.html + featured-image.html)
    const bundleImg = (ctx.resources?.() || []).find(n => /^(feature|featured|cover)/i.test(n));
    const imgSrc = fm.ogImage || fm.image || bundleImg || '';
    const imgUrl = previewUrl(imgSrc, ctx.bundleDir);
    const favicon = previewUrl(config.params?.favicon, null);
    const crumbs = `https://${host}${url.replace(/\/$/, '').split('/').join(' › ').replace(/^ › /, ' › ')}`;
    snippet.replaceChildren(
      h('div', { class: 'serp-site' },
        favicon ? h('img', { class: 'serp-icon', src: favicon, alt: '' }) : h('span', { class: 'serp-icon' }, (siteTitle[0] || 'S').toUpperCase()),
        h('div', {}, h('div', { class: 'serp-name' }, siteTitle), h('div', { class: 'serp-url' }, crumbs))),
      h('div', { class: 'serp-body' },
        h('div', {},
          h('div', { class: 'serp-title' }, cut(fullTitle, 62)),
          h('div', { class: 'serp-desc' },
            fm.date && h('span', { class: 'serp-date' }, fmtDate(fm.lastmod || fm.date) + ' — '),
            cut(shownDesc, 160) || h('i', {}, 'No description yet: Google picks text from the post itself.'))),
        imgUrl && h('img', { class: 'serp-thumb', src: imgUrl, alt: '' })));

    // Social media card (LinkedIn, Teams, X…): the image is cropped to 1.91 : 1 (1200 × 630) by the site
    social.replaceChildren(
      imgUrl ? h('img', { class: 'social-img', src: imgUrl, alt: '' }) : h('div', { class: 'social-img social-noimg' }, 'No image: add a featured image to get a large preview when shared'),
      h('div', { class: 'social-text' },
        h('div', { class: 'social-host' }, host.toUpperCase()),
        h('div', { class: 'social-title' }, cut(fullTitle, 90)),
        h('div', { class: 'social-desc' }, cut(shownDesc, 120))));

    // Keyphrase used in another post?
    const dupes = phrase ? ctx.others.filter(o => o.keyphrase && norm(o.keyphrase) === norm(phrase)) : [];
    kpWarn.replaceChildren(...(dupes.length ? ['⚠ Also the focus keyphrase of: ', ...dupes.map((d, i) => [i ? ', ' : '', h('a', { href: editHref(d), target: '_blank' }, d.title)])] : []));
    kpWarn.style.color = dupes.length ? 'var(--warn)' : '';

    const checks = [];
    // tip: how to improve (shown on red/orange checks); done: why it is good (shown on green checks)
    const add = (status, text, tip, done) => checks.push({ status, text, tip, done });
    const internal = a.links.filter(l => l.startsWith('/') || l.startsWith('#') || !/^[a-z]+:/i.test(l) || l.includes(host));
    const external = a.links.filter(l => /^https?:/i.test(l) && !l.includes(host));
    const wordCount = a.words.length;

    if (!phrase) add('bad', 'No focus keyphrase yet', 'Enter the search words you want this post to rank for to see the keyphrase checks.');
    else {
      const inTitle = countPhrase(pageTitle, phrase) > 0;
      add(inTitle ? (norm(pageTitle).startsWith(norm(phrase)) ? 'good' : 'good') : 'bad', inTitle ? 'Keyphrase in the SEO title' : 'Keyphrase not in the SEO title', 'Put it near the start of the title.', 'Google and searchers see straight away that the post matches what they looked for.');
      add(countPhrase(description, phrase) ? 'good' : 'bad', countPhrase(description, phrase) ? 'Keyphrase in the meta description' : 'Keyphrase not in the meta description', 'Use the keyphrase in the description: Google shows the matching words in bold.', 'Google shows the matching words in bold in the search results, which draws the eye.');
      const slugHas = slug.includes(slugifyText(phrase)) || slugifyText(phrase).split('-').filter(w => w.length > 2).every(w => slug.includes(w));
      add(slugHas ? 'good' : 'ok', slugHas ? 'Keyphrase in the URL' : 'Keyphrase not in the URL slug', 'Only change the slug of a post that is not live yet: it changes the address.', 'A URL with the search words in it tells people what to expect before they click.');
      add(countPhrase(a.firstParagraph, phrase) ? 'good' : 'bad', countPhrase(a.firstParagraph, phrase) ? 'Keyphrase in the first paragraph' : 'Keyphrase not in the first paragraph', 'Tell readers (and Google) straight away what the post is about.', 'Readers and Google know from the first lines what the post is about.');
      const inSub = a.headings.some(hh => hh.level >= 2 && countPhrase(hh.text, phrase));
      add(inSub ? 'good' : 'ok', inSub ? 'Keyphrase in a subheading' : 'Keyphrase not in any subheading (H2/H3)', 'Use the keyphrase (or a variation) in at least one H2 or H3.', 'Subheadings show Google the structure of the post; the keyphrase in one confirms the topic.');
      const n = countPhrase(a.plain, phrase), density = wordCount ? (n * phrase.split(/\s+/).length / wordCount) * 100 : 0;
      add(n === 0 ? 'bad' : density > 3 ? 'ok' : density >= 0.5 ? 'good' : 'ok',
        `Keyphrase used ${n}× in the text (${density.toFixed(1)}%)`, density > 3 ? 'That is a lot; it can read as keyword stuffing.' : 'Aim for roughly 0.5–3%, naturally spread over the text.', 'Used often enough to show the topic, without reading as keyword stuffing.');
      add(dupes.length ? 'bad' : 'good', dupes.length ? 'Keyphrase already used for another post' : 'Keyphrase not used for another post', dupes.length ? 'Two posts competing for the same search hurt each other. Pick a more specific keyphrase.' : '', 'This post does not compete with your other posts for the same search.');
    }
    const tl = fullTitle.length;
    add(tl > 70 || tl < 30 ? 'bad' : tl > 60 || tl < 40 ? 'ok' : 'good', `SEO title length: ${tl} characters`, 'Google shows about 50–60 characters; the rest is cut off.', 'The whole title fits in the search results without being cut off.');
    const dl = description.length;
    add(!dl ? 'bad' : dl >= 120 && dl <= 160 ? 'good' : 'ok', dl ? `Meta description length: ${dl} characters` : 'No meta description', 'Between 120 and 160 characters shows completely in Google.', 'The whole description shows in Google, with enough room to make people click.');
    add(wordCount >= 600 ? 'good' : wordCount >= 300 ? 'ok' : 'bad', `${wordCount} words`, 'Posts of 600+ words tend to rank better; 300 is the minimum for a good result.', 'Enough text to cover the topic well; longer posts tend to rank better.');
    const h2 = a.headings.filter(hh => hh.level === 2).length;
    add(h2 ? 'good' : wordCount > 300 ? 'bad' : 'ok', h2 ? `${h2} subheading${h2 === 1 ? '' : 's'} (H2)` : 'No subheadings (H2)', 'Use the H2 button to split the text into sections; it helps readers and Google.', 'The text is split into sections, easy to scan for readers and Google.');
    const h1 = a.headings.filter(hh => hh.level === 1).length;
    if (h1) add('bad', `${h1} H1 heading${h1 === 1 ? '' : 's'} in the text`, 'The post title is already the H1. Use H2 and H3 in the text.');
    let skipped = false;
    a.headings.reduce((prev, hh) => { if (hh.level > prev + 1 && prev >= 1) skipped = true; return hh.level; }, 1);
    if (skipped) add('ok', 'Heading levels are skipped (e.g. H2 → H4)', 'Go one level deeper at a time: H2, then H3.');
    const noAlt = a.images.filter(i => !i.alt).length;
    if (a.images.length) add(noAlt ? 'bad' : 'good', noAlt ? `${noAlt} of ${a.images.length} images without alt text` : `All ${a.images.length} images have alt text`, 'Describe every image in its alt text: it helps screen readers and image search.', 'Screen readers can describe the images, and they can show up in Google Images.');
    add(fm.image ? (fm.imageAlt ? 'good' : 'ok') : 'ok', fm.image ? (fm.imageAlt ? 'Featured image with alt text' : 'Featured image has no alt text') : 'No featured image', 'Used in post lists and as the image when the post is shared.', 'Shown in post lists and when shared, and described for screen readers.');
    add(internal.length ? 'good' : 'ok', internal.length ? `${internal.length} link${internal.length === 1 ? '' : 's'} to your own site` : 'No links to other posts on your site', 'Link to related posts: it keeps readers on your site and helps Google find them.', 'Readers find more of your posts, and Google discovers them through these links.');
    add(external.length ? 'good' : 'ok', external.length ? `${external.length} link${external.length === 1 ? '' : 's'} to other websites` : 'No links to other websites', 'Linking to sources such as Microsoft Learn adds trust.', 'Linking to sources adds trust for readers and Google.');
    const tags = (fm.tags || []).length;
    add(tags >= 1 && tags <= 5 ? 'good' : tags ? 'ok' : 'bad', tags ? `${tags} tag${tags === 1 ? '' : 's'}` : 'No tags', '1 to 5 tags works best.', 'A focused set of tags groups the post with related posts.');
    add(slug.length <= 75 && slug.split('-').length <= 10 ? 'good' : 'ok', `URL slug: ${slug.length} characters`, 'Short, readable slugs work best.', 'A short, readable address that is easy to share.');
    if (fm.noindex) add('bad', 'Hidden from Google (noindex is on)', 'Turn it off under the advanced options to let Google show this post.');

    const order = { bad: 0, ok: 1, good: 2 };
    checks.sort((x, y) => order[x.status] - order[y.status]);
    const item = c => h('li', { class: 'seo-' + c.status }, h('span', { class: 'seo-dot' }), h('div', {}, c.text, (c.status === 'good' ? c.done : c.tip) && h('div', { class: 'muted small' }, c.status === 'good' ? c.done : c.tip)));
    badGroup.fill(checks.filter(c => c.status === 'bad').map(item));
    okGroup.fill(checks.filter(c => c.status === 'ok').map(item));
    doneGroup.fill(checks.filter(c => c.status === 'good').map(item));
    const pts = checks.reduce((s, c) => s + (c.status === 'good' ? 2 : c.status === 'ok' ? 1 : 0), 0);
    const pct = Math.round((pts / (checks.length * 2)) * 100);
    score.textContent = `SEO score ${pct}%`;
    score.className = 'pill ' + (pct >= 75 ? 'live' : pct >= 50 ? 'draft' : 'seo-poor');
  }
  return { el, update };
}
const PAGE_FIELDS = ['title', 'description', 'layout', 'draft', 'toc', 'sidebar', 'searchExclude', 'aliases'];
const ABOUT_FIELDS = ['name', 'role', 'image', 'skills', 'certifications', 'links', 'timeline'];

/** Line icons for the editor toolbar (24 × 24, drawn with the text colour, so they follow light / dark mode) */
const TOOL_ICONS = {
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  bullets: '<path d="M9 6h11M9 12h11M9 18h11"/><circle class="fill" cx="4.5" cy="6" r="1.3"/><circle class="fill" cx="4.5" cy="12" r="1.3"/><circle class="fill" cx="4.5" cy="18" r="1.3"/>',
  numbers: '<path d="M10 6h10M10 12h10M10 18h10"/><path d="M4 4.5 5.5 4v4.5"/><path d="M3.8 13.2a1.3 1.3 0 0 1 2.5.4c0 .8-2.4 2-2.4 2.4h2.6"/><path d="M3.8 19.6h2.5"/>',
  quote: '<path class="fill" d="M7 6.5a3.5 3.5 0 1 0 1.9 6.4c-.3 1.8-1.5 3.1-3.4 3.7l.5 1.4C9.2 17.1 10.5 14.4 10.5 11V10A3.5 3.5 0 0 0 7 6.5z"/><path class="fill" d="M16.5 6.5a3.5 3.5 0 1 0 1.9 6.4c-.3 1.8-1.5 3.1-3.4 3.7l.5 1.4c3.2-.9 4.5-3.6 4.5-7V10a3.5 3.5 0 0 0-3.5-3.5z"/>',
  code: '<path d="m8 7-5 5 5 5"/><path d="m16 7 5 5-5 5"/>',
  link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>',
  linkCard: '<rect x="3" y="4" width="18" height="16" rx="2"/><rect x="6" y="7.5" width="5" height="5" rx="1"/><path d="M14 8.5h4M14 11.5h3M6 16.5h12"/>',
  ad: '<path d="M3 10v4h3l9 5V5L6 10H3z"/><path d="m6 14 1.2 5H10l-1-4.3"/><path d="M18.5 9.5a3.5 3.5 0 0 1 0 5"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-9 9"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9.5 4v16"/>',
  find: '<circle cx="10.5" cy="10.5" r="6"/><path d="m20 20-5.2-5.2"/>',
  write: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/><path d="m13.5 6.5 4 4"/>',
  split: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
  preview: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
};
const toolIcon = name => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${TOOL_ICONS[name]}</svg>`;

routes.edit = async params => {
  const ctx = { path: params.get('path') };
  const file = await api('GET', '/api/content/file?path=' + encodeURIComponent(ctx.path));
  const kind = params.get('kind') || (isPostPath(ctx.path) ? 'post' : 'page');
  const fm = file.frontMatter;
  let body = file.body;
  const tagOptions = (await api('GET', '/api/tags')).tags;
  const items = await contentList();
  const me = items.find(i => i.path === ctx.path);

  const fieldCtx = {
    get uploadPath() { return ctx.path; },
    get bundleDir() { return /\/index\.md$/.test(ctx.path) ? ctx.path.replace(/\/index\.md$/, '') : null; },
    onUpload(newPath) {
      if (newPath && newPath !== ctx.path) {
        ctx.path = newPath; state.content = null;
        history.replaceState(null, '', `#/edit?path=${encodeURIComponent(newPath)}&kind=${kind}`); state.hash = location.hash;
        toast('The post was turned into a folder so it can hold images');
      }
    },
  };

  // ---- saving: the Save button / Ctrl+S, and autosave 1.5 s after the last change (text, title or any setting)
  let autosaveOn = true;
  try { autosaveOn = localStorage.getItem('cms-autosave') !== 'off'; } catch { /* storage off: keep it on */ }
  let changeNo = 0, savedNo = 0, saving = null, autoTimer = null, autoFailed = false;
  const saveStatus = h('span', { class: 'save-status', 'aria-live': 'polite' });
  const showStatus = (text, cls = '') => { saveStatus.textContent = text; saveStatus.className = 'save-status' + (cls ? ' ' + cls : ''); };
  const onThisPage = () => state.onDirty === scheduleAutosave; // false once you have moved to another screen
  async function writeFile(autosave) {
    clearTimeout(autoTimer); autoTimer = null;
    while (saving) await saving.catch(() => {}); // one save at a time, in order
    const no = changeNo;
    if (onThisPage()) showStatus('Saving…');
    saving = api('PUT', '/api/content/file', { path: ctx.path, frontMatter: fm, body: textarea.value, autosave });
    try {
      const r = await saving;
      // Publishing set "Last updated" to the post's date (server): keep it, or the next save would put the old one back
      if (r?.lastmod !== undefined && fm.lastmod !== r.lastmod) {
        fm.lastmod = r.lastmod;
        document.querySelectorAll('input[data-fm="lastmod"]').forEach(i => { i.value = toLocalInput(r.lastmod); });
        if (onThisPage()) toast('Last updated set to the publish date');
      }
    }
    catch (e) { autoFailed = autosave; if (onThisPage()) showStatus(autosave ? 'Autosave failed: press Save' : 'Not saved', 'error'); throw e; }
    finally { saving = null; }
    savedNo = Math.max(savedNo, no); autoFailed = false; state.content = null;
    if (!onThisPage()) return;
    const t = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    if (changeNo === no) { setDirty(false); showStatus(`${autosave ? 'Autosaved' : 'Saved'} at ${t}`, 'ok'); }
    else showStatus('Unsaved changes…'); // you kept typing while it saved: the next autosave picks that up
  }
  function scheduleAutosave() {
    changeNo++;
    clearTimeout(autoTimer); autoTimer = null;
    if (!autosaveOn) { showStatus('Unsaved changes'); return; }
    if (!autoFailed) showStatus('Unsaved changes…');
    autoTimer = setTimeout(async () => {
      if (changeNo === savedNo) return;
      const failedBefore = autoFailed;
      try { await writeFile(true); }
      catch (e) { if (!failedBefore) fail(e); } // one error message, not one every few seconds
    }, 1500);
  }
  // Leaving the editor with an autosave still waiting: save right away instead of asking
  state.flush = () => {
    if (!autosaveOn || autoFailed || changeNo === savedNo) return false;
    writeFile(true).catch(fail);
    return true;
  };
  const autosaveToggle = h('label', { class: 'switch autosave-toggle', title: 'Save automatically 1.5 seconds after every change' },
    h('input', { type: 'checkbox', checked: autosaveOn, onchange: e => {
      autosaveOn = e.target.checked;
      try { localStorage.setItem('cms-autosave', autosaveOn ? 'on' : 'off'); } catch { /* not remembered */ }
      if (autosaveOn && changeNo !== savedNo) { changeNo--; scheduleAutosave(); } // save what is waiting
      else if (!autosaveOn) { clearTimeout(autoTimer); autoTimer = null; showStatus(changeNo !== savedNo ? 'Unsaved changes' : 'Autosave off'); }
    } }), 'Autosave');

  const page = pageShell({
    title: kind === 'post' ? 'Edit post' : 'Edit page', wide: true,
    actions: [h('a', { class: 'btn ghost', href: kind === 'post' ? '#/posts' : '#/pages' }, '← Back'), me && viewOnSite(me.url),
      kind === 'post' && feature('social') && h('a', { class: 'btn ghost', href: `#/social?tab=compose&from=${encodeURIComponent(ctx.path)}`, title: 'Schedule a post about this article on X, Bluesky and LinkedIn (preview feature)' }, 'Share on social (Preview)'),
      saveStatus, autosaveToggle],
    onSave: () => writeFile(false),
  });

  // ---- markdown editor
  const textarea = h('textarea', { value: body, spellcheck: true, oninput: () => { setDirty(); schedulePreview(); typed(); } });

  // ---- undo / redo for the text. The browser's own undo misses the toolbar buttons, pasted images and boxes,
  // so the editor keeps its own history: a step per burst of typing (0.7 s pause) and per toolbar action.
  const hist = { stack: [{ v: body, s: 0, e: 0 }], i: 0, timer: null };
  const commitHist = () => {
    clearTimeout(hist.timer); hist.timer = null;
    const cur = { v: textarea.value, s: textarea.selectionStart, e: textarea.selectionEnd }, top = hist.stack[hist.i];
    if (top.v === cur.v) { top.s = cur.s; top.e = cur.e; drawUndo(); return; }
    hist.stack.splice(hist.i + 1, Infinity, cur); // a new change drops the steps you could still redo
    if (hist.stack.length > 300) hist.stack.shift();
    hist.i = hist.stack.length - 1;
    drawUndo();
  };
  function typed() { clearTimeout(hist.timer); hist.timer = setTimeout(commitHist, 700); drawUndo(); }
  const applyHist = () => {
    const st = hist.stack[hist.i];
    textarea.value = st.v; textarea.focus(); textarea.setSelectionRange(st.s, st.e);
    setDirty(); schedulePreview(); drawUndo();
  };
  const undo = () => { commitHist(); if (hist.i > 0) { hist.i--; applyHist(); } };
  const redo = () => { commitHist(); if (hist.i < hist.stack.length - 1) { hist.i++; applyHist(); } };
  // After a toolbar change: one undo step, then save and refresh the preview
  const edited = () => { commitHist(); setDirty(); schedulePreview(); };
  const undoBtn = h('button', { type: 'button', class: 'btn small ghost md-icon-btn', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', onclick: undo, html: toolIcon('undo') });
  const redoBtn = h('button', { type: 'button', class: 'btn small ghost md-icon-btn', title: 'Redo (Ctrl+Y or Ctrl+Shift+Z)', 'aria-label': 'Redo', onclick: redo, html: toolIcon('redo') });
  function drawUndo() {
    undoBtn.disabled = !(hist.i > 0 || textarea.value !== hist.stack[hist.i].v);
    redoBtn.disabled = !(hist.i < hist.stack.length - 1 && textarea.value === hist.stack[hist.i].v);
  }
  // Ctrl+Z / Ctrl+Y and the right-click menu's Undo / Redo use this history too
  textarea.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redo(); }
  });
  textarea.addEventListener('beforeinput', e => {
    if (e.inputType === 'historyUndo') { e.preventDefault(); undo(); }
    else if (e.inputType === 'historyRedo') { e.preventDefault(); redo(); }
  });
  const preview = h('div', { class: 'md-preview' });
  const wrap = h('div', { class: 'md-wrap split' }, textarea, preview);
  let pt;
  const renderPreview = () => {
    preview.innerHTML = marked.parse(textarea.value
      .replace(/\{\{<\s*link-card\s+([\s\S]*?)\s*>\}\}/g, (m, a) => linkCardPreview(a)) // shown as a card, like on the site
      // Google AdSense add-on: a dashed box where the ad will be (the real ad only shows on the published site)
      .replace(/\{\{<\s*adsense\b[^>]*>\}\}/g, () => editorHas('adsense')
        ? '\n\n<div class="md-ad-preview">ADVERTISEMENT<small>Google AdSense ad, shown on the published site</small></div>\n\n'
        : '`{{< adsense >}}`')
      .replace(/\{\{[<%][\s\S]*?[>%]\}\}/g, m => '`' + m + '`'));
    preview.querySelectorAll('img').forEach(img => { img.src = previewUrl(img.getAttribute('src'), fieldCtx.bundleDir) || img.src; });
    // Links in a new tab add-on: [text](url "_blank") opens in a new tab, as on the site
    preview.querySelectorAll('a[title="_blank"]').forEach(a => { a.removeAttribute('title'); a.target = '_blank'; a.rel = 'noopener noreferrer'; a.classList.add('md-newtab'); });
    renderCallouts(preview);
    renderImageFigures(preview);
    highlightPreview(preview);
  };
  const schedulePreview = () => { clearTimeout(pt); pt = setTimeout(renderPreview, 150); };
  renderPreview();

  // Each toolbar change first closes the typing step before it (commitHist), so it can be undone on its own
  const wrapSel = (before, after = before, placeholder = 'text') => {
    commitHist();
    const { selectionStart: s, selectionEnd: e, value } = textarea;
    const sel = value.slice(s, e) || placeholder;
    textarea.setRangeText(before + sel + after, s, e, 'end');
    textarea.focus(); textarea.selectionStart = s + before.length; textarea.selectionEnd = s + before.length + sel.length;
    edited();
  };
  const linePrefix = prefix => {
    commitHist();
    const { selectionStart: s, value } = textarea;
    const ls = value.lastIndexOf('\n', s - 1) + 1;
    textarea.setRangeText(prefix, ls, ls, 'end'); textarea.focus(); edited();
  };
  // Heading… menu: give the line the cursor is on heading level 1–5, or 0 = normal text. A line that already is a
  // heading gets the new level (not a second "##"). The cursor stays where it was in the text.
  const heading = level => {
    commitHist();
    const { selectionStart: s, selectionEnd: e, value } = textarea;
    const ls = value.lastIndexOf('\n', s - 1) + 1;
    const old = /^(#{1,6})(?:[ \t]+|$)/.exec(value.slice(ls, value.indexOf('\n', ls) < 0 ? value.length : value.indexOf('\n', ls)));
    const prefix = level ? '#'.repeat(level) + ' ' : '';
    const cut = old ? old[0].length : 0, shift = prefix.length - cut;
    textarea.setRangeText(prefix, ls, ls + cut, 'preserve');
    textarea.focus();
    textarea.setSelectionRange(Math.max(ls + prefix.length, s + shift), Math.max(ls + prefix.length, e + shift));
    edited();
  };
  const insert = text => { commitHist(); textarea.setRangeText(text, textarea.selectionStart, textarea.selectionEnd, 'end'); textarea.focus(); edited(); };
  textarea.addEventListener('keydown', e => {
    if (e.key === 'Tab') { e.preventDefault(); insert('    '); }
    if ((e.ctrlKey || e.metaKey) && e.key === 'b') { e.preventDefault(); wrapSel('**'); }
    if ((e.ctrlKey || e.metaKey) && e.key === 'i') { e.preventDefault(); wrapSel('*'); }
  });

  // ---- Find & Replace (Ctrl+F / Ctrl+H, or the Find button). A text field only shows its selection while it has the
  // focus, so the matches are drawn in a layer behind the (then transparent) text field, at exactly the same place:
  // same font, padding and line wrapping, scrolled along with it. The current match is also the field's selection.
  const fr = { open: false, matches: [], cur: -1, error: '' };
  const findInput = h('input', { type: 'search', placeholder: 'Find', 'aria-label': 'Find', spellcheck: false });
  const replInput = h('input', { type: 'text', placeholder: 'Replace with', 'aria-label': 'Replace with', spellcheck: false });
  const frOpt = (label, title) => {
    const b = h('button', { type: 'button', class: 'btn small ghost md-find-opt', title, 'aria-pressed': 'false', onclick: () => {
      b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') === 'true' ? 'false' : 'true'); findAll(true); findInput.focus();
    } }, label);
    return b;
  };
  const optCase = frOpt('Aa', 'Match case'), optWord = frOpt('W', 'Whole words only'), optRe = frOpt('.*', 'Regular expression (replace can use $1, $2…)');
  const frCount = h('span', { class: 'md-find-count', 'aria-live': 'polite' });
  const backdrop = h('div', { class: 'md-find-backdrop', 'aria-hidden': 'true' });
  const textPane = h('div', { class: 'md-text' }, backdrop, textarea);
  wrap.prepend(textPane); // the text field moved into textPane: put that where the text field was
  const on = b => b.getAttribute('aria-pressed') === 'true';
  const frRegex = () => {
    const q = findInput.value;
    if (!q) return null;
    let src = on(optRe) ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (on(optWord)) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
    return new RegExp(src, 'gmu' + (on(optCase) ? '' : 'i'));
  };
  const escHtmlText = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  function drawMatches() {
    if (!fr.open) return;
    const v = textarea.value;
    let html = '', at = 0;
    fr.matches.forEach((m, i) => { html += escHtmlText(v.slice(at, m.s)) + `<mark${i === fr.cur ? ' class="cur"' : ''}>` + escHtmlText(v.slice(m.s, m.e)) + '</mark>'; at = m.e; });
    backdrop.innerHTML = html + escHtmlText(v.slice(at)) + '\n ';
    backdrop.style.right = (textarea.offsetWidth - textarea.clientWidth) + 'px'; // not under the scroll bar
    backdrop.scrollTop = textarea.scrollTop;
    frCount.textContent = fr.error || (!findInput.value ? '' : fr.matches.length ? `${fr.cur + 1} of ${fr.matches.length}` : 'No results');
    frCount.classList.toggle('none', !!fr.error || (!!findInput.value && !fr.matches.length));
  }
  /** Find every match. keepPlace: the current match becomes the first one at or after the cursor. */
  function findAll(keepPlace) {
    fr.matches = []; fr.error = '';
    let re = null;
    try { re = frRegex(); } catch { fr.error = 'Invalid pattern'; }
    if (re) for (const m of textarea.value.matchAll(re)) { if (m[0].length) fr.matches.push({ s: m.index, e: m.index + m[0].length }); if (fr.matches.length >= 5000) break; }
    if (keepPlace) {
      const from = textarea.selectionStart;
      fr.cur = fr.matches.length ? Math.max(0, fr.matches.findIndex(m => m.s >= from)) : -1;
    } else if (fr.cur >= fr.matches.length) fr.cur = fr.matches.length - 1;
    drawMatches();
  }
  /** Select the current match in the text and scroll it into view (the focus stays where it is) */
  function showCurrent() {
    const m = fr.matches[fr.cur];
    drawMatches();
    if (!m) return;
    textarea.setSelectionRange(m.s, m.e);
    const mark = backdrop.querySelector('mark.cur');
    if (mark && (mark.offsetTop < textarea.scrollTop || mark.offsetTop + mark.offsetHeight > textarea.scrollTop + textarea.clientHeight)) {
      textarea.scrollTop = Math.max(0, mark.offsetTop - textarea.clientHeight / 3);
      backdrop.scrollTop = textarea.scrollTop;
    }
  }
  const step = dir => {
    if (!fr.matches.length) return;
    fr.cur = (fr.cur + dir + fr.matches.length) % fr.matches.length;
    showCurrent();
  };
  /** The replacement for one match: $1, $2, $& … with a regular expression, else the text as it is */
  const replacementFor = (matchText) => on(optRe) ? matchText.replace(new RegExp(frRegex().source, frRegex().flags.replace('g', '')), replInput.value) : replInput.value;
  function replaceOne() {
    const m = fr.matches[fr.cur];
    if (!m) return;
    let rep;
    try { rep = replacementFor(textarea.value.slice(m.s, m.e)); } catch { return; }
    commitHist();
    textarea.setRangeText(rep, m.s, m.e, 'end');
    edited();
    findAll(false);
    // On to the next match after the replaced text
    const next = fr.matches.findIndex(x => x.s >= m.s + rep.length);
    fr.cur = fr.matches.length ? (next < 0 ? 0 : next) : -1;
    showCurrent();
  }
  function replaceAll() {
    let re;
    try { re = frRegex(); } catch { return; }
    if (!re || !fr.matches.length) return;
    const n = fr.matches.length, top = textarea.scrollTop;
    commitHist();
    textarea.value = textarea.value.replace(re, m => m.length ? replacementFor(m) : m);
    textarea.scrollTop = top;
    edited();
    findAll(true);
    toast(`Replaced ${n} ${n === 1 ? 'match' : 'matches'}`);
  }
  function openFind(focusReplace = false) {
    const { selectionStart: s, selectionEnd: e, value } = textarea;
    const sel = value.slice(s, e);
    if (sel && !sel.includes('\n') && sel.length < 200) findInput.value = sel; // the selected word becomes the search
    fr.open = true; findBar.hidden = false; textPane.classList.add('finding');
    findAll(true);
    if (fr.matches.length) showCurrent();
    const target = focusReplace && findInput.value ? replInput : findInput;
    target.focus(); target.select();
  }
  function closeFind() {
    fr.open = false; findBar.hidden = true; textPane.classList.remove('finding'); backdrop.innerHTML = '';
    textarea.focus();
  }
  findInput.addEventListener('input', () => { findAll(true); if (fr.matches.length) showCurrent(); });
  const frKeys = e => {
    if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
    else if (e.key === 'F3') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); findInput.focus(); findInput.select(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') { e.preventDefault(); replInput.focus(); replInput.select(); }
  };
  findInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); } else frKeys(e); });
  replInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); if (e.ctrlKey || e.metaKey) replaceAll(); else replaceOne(); } else frKeys(e);
  });
  textarea.addEventListener('keydown', e => {
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (k === 'f' || k === 'h')) { e.preventDefault(); openFind(k === 'h'); }
    else if (fr.open && e.key === 'F3') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
    else if (fr.open && e.key === 'Escape') { e.preventDefault(); closeFind(); }
  });
  textarea.addEventListener('scroll', () => { if (fr.open) backdrop.scrollTop = textarea.scrollTop; });
  let frTimer;
  textarea.addEventListener('input', () => { if (fr.open) { clearTimeout(frTimer); frTimer = setTimeout(() => findAll(false), 120); } });
  new ResizeObserver(() => drawMatches()).observe(textarea);
  const findBar = h('div', { class: 'md-find', role: 'search', hidden: true },
    findInput, optCase, optWord, optRe, frCount,
    h('button', { type: 'button', class: 'btn small ghost', title: 'Previous (Shift+Enter, Shift+F3)', 'aria-label': 'Previous match', onclick: () => step(-1) }, '↑'),
    h('button', { type: 'button', class: 'btn small ghost', title: 'Next (Enter, F3)', 'aria-label': 'Next match', onclick: () => step(1) }, '↓'),
    h('span', { class: 'md-toolbar-sep', 'aria-hidden': 'true' }),
    replInput,
    h('button', { type: 'button', class: 'btn small', title: 'Replace this match and go to the next one (Enter in the Replace field)', onclick: replaceOne }, 'Replace'),
    h('button', { type: 'button', class: 'btn small', title: 'Replace every match at once; one Undo puts them all back (Ctrl+Enter in the Replace field)', onclick: replaceAll }, 'Replace all'),
    h('button', { type: 'button', class: 'btn small ghost', title: 'Close (Esc)', 'aria-label': 'Close Find & Replace', onclick: closeFind }, '✕'));
  // Images go on their own line so the caption/description line belongs to them
  const insertImage = md => {
    const before = textarea.value.slice(0, textarea.selectionStart);
    const lead = !before ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    insert(lead + md + '\n\n');
  };

  // Link card: reads the page (title, description, social image) and inserts {{< link-card … >}} on its own line.
  // The image is saved in the post's folder. If the page can't be read, a card with empty fields is inserted to fill in by hand.
  async function addLinkCard() {
    const url = (prompt('Address of the page to show as a card:', 'https://') || '').trim();
    if (!url || /^https?:\/\/$/i.test(url)) return;
    const q = s => String(s || '').replace(/\s+/g, ' ').replace(/"/g, "'").replace(/\}\}/g, '} }').trim();
    toast('Reading the page…');
    try {
      const c = await api('POST', '/api/link-card', { url, path: fieldCtx.uploadPath });
      const parts = [`url="${q(c.url)}"`, `title="${q(c.title)}"`, c.description && `description="${q(c.description)}"`, c.image && `image="${q(c.image)}"`, c.site && `site="${q(c.site)}"`];
      insertImage(`{{< link-card ${parts.filter(Boolean).join(' ')} >}}`);
      toast(c.image ? 'Link card added' : `Link card added without an image: ${c.imageError}`);
    } catch (e) {
      insertImage(`{{< link-card url="${q(url)}" title="" description="" >}}`);
      toast(`Could not read the page (${e.message}). Fill in the title and description yourself.`, 'error');
    }
  }

  // Paste (Ctrl+V) or drag an image into the editor: it is saved in the post's own folder and inserted here
  const IMAGE_FILE = /^image\/(png|jpe?g|gif|webp|svg\+xml|avif)$/;
  // Each image first asks for its file name, title, caption and alt text; only then is it saved, always as WebP
  // (PNG and JPEG; GIF and SVG stay as they are, so animations and drawings keep working).
  function addImageFiles(files) {
    files = files.filter(f => IMAGE_FILE.test(f.type));
    if (!files.length) return false;
    const ext = f => ({ jpeg: 'jpg', 'svg+xml': 'svg' })[f.type.split('/')[1]] || f.type.split('/')[1] || 'png';
    (async () => {
      let last = null;
      for (const f of files) {
        const local = URL.createObjectURL(f);
        try {
          const keepsType = /gif|svg|avif/.test(f.type);
          // A real file name (dragged from a folder) is suggested; clipboard screenshots are all called image.png
          const suggest = f.name && !/^image\.\w+$/i.test(f.name) ? slugifyText(f.name.replace(/\.\w+$/, '')) : '';
          const d = await imageDetails('', local, { askName: true, ext: keepsType ? ext(f) : 'webp', suggest });
          if (!d) continue;
          toast('Saving the image in the post folder…');
          const file = new File([f], `${d.name}.${ext(f)}`, { type: f.type });
          const [r] = await uploadFiles([file], { bundlePath: fieldCtx.uploadPath, optimize: 'webp-always' });
          last = r;
          insertImage(imageMarkdown(r.name, d));
        } catch (e) { fail(e); break; } finally { URL.revokeObjectURL(local); }
      }
      if (last) fieldCtx.onUpload(last.path);
      textarea.focus();
    })();
    return true;
  }
  if (kind === 'post') {
    textarea.addEventListener('paste', e => {
      if (addImageFiles([...(e.clipboardData?.files || [])])) e.preventDefault();
    });
    textarea.addEventListener('dragover', e => {
      if (![...e.dataTransfer.items].some(i => i.kind === 'file')) return;
      e.preventDefault(); textarea.classList.add('drop-over');
    });
    textarea.addEventListener('dragleave', () => textarea.classList.remove('drop-over'));
    textarea.addEventListener('drop', e => {
      textarea.classList.remove('drop-over');
      const files = [...e.dataTransfer.files];
      if (!files.length) return;
      e.preventDefault(); textarea.focus();
      if (!addImageFiles(files)) toast('Only image files can be dropped here', 'error');
    });
  }

  const tb = (label, title, fn) => h('button', { type: 'button', class: 'btn small ghost', title, onclick: fn }, label);
  // An icon-only button: its name for screen readers (aria-label), the longer explanation as tooltip (title)
  const tbi = (icon, label, title, fn) => h('button', { type: 'button', class: 'btn small ghost md-icon-btn', 'aria-label': label, title, onclick: fn, html: toolIcon(icon) });
  // Write / Split / Preview: which view the editor shows; the active one is marked (aria-pressed)
  const modeBtns = [['write', 'Write', 'Write: the editor only', ''], ['split', 'Split', 'Split: the editor with the preview next to it', 'split'],
    ['preview', 'Preview', 'Preview: the preview only', 'preview-only']].map(([icon, label, title, cls]) => {
    const b = tbi(icon, label, title, () => {
      wrap.className = 'md-wrap ' + cls;
      if (cls) renderPreview();
      modeBtns.forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    });
    b.setAttribute('aria-pressed', String(wrap.classList.contains(cls || 'x') || (!cls && wrap.className === 'md-wrap')));
    return b;
  });
  // Two rows: the writing tools and Find & Replace, and under them, on the right, the WebP switch and the view buttons
  const toolbar = h('div', { class: 'md-toolbar' }, h('div', { class: 'md-toolbar-row' },
    undoBtn, redoBtn, h('span', { class: 'md-toolbar-sep', 'aria-hidden': 'true' }),
    tb('B', 'Bold (Ctrl+B)', () => wrapSel('**')), tb('I', 'Italic (Ctrl+I)', () => wrapSel('*')),
    h('select', { class: 'md-callout-pick md-heading-pick', title: 'Make the line the cursor is on a heading (or normal text again)', onchange: e => {
      const v = e.target.value; e.target.value = '';
      if (v !== '') heading(Number(v));
    } },
      h('option', { value: '' }, 'Heading…'),
      h('option', { value: '1', title: 'The largest. The post title usually already is one, so use it sparingly.' }, 'H1 · largest'),
      h('option', { value: '2', title: 'A section' }, 'H2 · section'),
      h('option', { value: '3', title: 'A sub-section' }, 'H3 · sub-section'),
      h('option', { value: '4' }, 'H4'),
      h('option', { value: '5' }, 'H5 · smallest'),
      h('option', { value: '0' }, 'Normal text')),
    tbi('bullets', 'Bullet list', 'Bullet list', () => linePrefix('- ')), tbi('numbers', 'Numbered list', 'Numbered list', () => linePrefix('1. ')),
    tbi('quote', 'Quote', 'Quote', () => linePrefix('> ')), tbi('code', 'Inline code', 'Inline code', () => wrapSel('`', '`', 'code')),
    h('select', { class: 'md-callout-pick', title: 'Insert a code block, coloured for this kind of code (with line numbers)', onchange: e => {
      const lang = e.target.value; e.target.value = '';
      if (!lang) return;
      wrapSel('\n```' + lang + '\n', '\n```\n', CODE_LANGS.find(([v]) => v === lang)?.[2] || 'code');
    } },
      h('option', { value: '' }, 'Code block…'),
      ...CODE_LANGS.map(([v, label]) => h('option', { value: v }, label))),
    tbi('link', 'Link', 'Link', async () => {
      const { selectionStart: s, selectionEnd: e } = textarea;
      const r = await linkDetails(textarea.value.slice(s, e));
      if (!r) return textarea.focus();
      // The add-on's link template opens a link with the title "_blank" in a new tab
      const dest = r.url.replace(/ /g, '%20') + (r.newTab ? ' "_blank"' : '');
      textarea.setSelectionRange(s, e);
      if (r.text) { commitHist(); textarea.setRangeText(`[${r.text.replace(/([[\]])/g, '\\$1')}](${dest})`, s, e, 'end'); textarea.focus(); edited(); }
      else wrapSel('[', `](${dest})`, 'link text');
    }),
    editorHas('linkCard') && tbi('linkCard', 'Link card', 'Link card: a link shown as a card with the page\'s image, title and description', addLinkCard),
    editorHas('adsense') && tbi('ad', 'Advertisement', 'Advertisement: place a Google AdSense ad here (the ad unit from Google AdSense → Ads in posts)', () => insert('\n{{< adsense >}}\n')),

    tbi('image', 'Image', 'Insert image', async () => {
      const src = await pickImage({ bundle: kind === 'post' ? fieldCtx : null });
      if (!src) return;
      const md = await imageDetails(src, previewUrl(src, fieldCtx.bundleDir));
      if (!md) { textarea.focus(); return; }
      insertImage(md);
    }),
    tbi('table', 'Table', 'Table', () => insert('\n| Column | Column |\n|--------|--------|\n| Value  | Value  |\n')),
    // Styled boxes: built into Beacon, or the Styled boxes add-on (active, or the theme has it built in)
    (isBeacon() || editorHas('styledBoxes')) && h('select', { class: 'md-callout-pick', title: 'Insert a styled box (Info, Note, Important, Warning, OK, Error)', onchange: e => {
      const type = e.target.value; e.target.value = '';
      if (!type) return;
      const { selectionStart: s, selectionEnd: en, value } = textarea;
      const text = value.slice(s, en) || 'Your text here.';
      insert(`\n> [!${type}]\n` + text.split('\n').map(l => '> ' + l).join('\n') + '\n\n');
    } },
      h('option', { value: '' }, 'Box…'),
      ...['INFO', 'NOTE', 'IMPORTANT', 'WARNING', 'OK', 'ERROR'].map(t => h('option', { value: t }, t[0] + t.slice(1).toLowerCase()))),
      tbi('find', 'Find & Replace', 'Find & Replace (Ctrl+F, Ctrl+H)', () => (fr.open ? (findInput.focus(), findInput.select()) : openFind()))),
    h('div', { class: 'md-toolbar-row md-toolbar-row2' },
      kind === 'post' && webpToggle(),
      h('span', { class: 'md-toolbar-sep', 'aria-hidden': 'true' }),
      h('div', { class: 'md-mode-group', role: 'group', 'aria-label': 'View' }, modeBtns)));

  // ---- side panel
  const side = [];
  if (kind === 'post' && !isBeacon()) {
    // Generic Hugo post: Hugo's own front matter fields. Theme-specific fields appear under "Other front matter".
    side.push(card('Publishing', renderFields([
      { key: 'draft', label: 'Published (visible on the live site)', type: 'bool', invert: true, help: 'Unpublished posts are drafts: visible in the preview only.' },
      { key: 'date', label: 'Publish date', type: 'datetime', today: true, help: 'A future date schedules the post (Hugo builds it once the date has passed).' },
      { key: 'slug', label: 'URL slug', help: 'Last part of the URL. Lowercase, dashes between words.' },
    ], fm, fieldCtx)));
    side.push(card('Taxonomies', renderFields([
      { key: 'tags', label: 'Tags', type: 'tags', options: tagOptions },
      { key: 'categories', label: 'Categories', type: 'tags', options: [...new Set(items.flatMap(i => i.categories || []))] },
    ], fm, fieldCtx)));
    // Sidebar add-on: "Table of contents in the sidebar" replaces "Hide sidebar", which is hidden while it is on
    const sideOpts = editorHas('tocSidebar') && renderFields([{ key: 'sidebar', label: 'Hide the sidebar on this post', type: 'bool', falseFlag: true }], fm, fieldCtx);
    const showSideOpts = () => { if (sideOpts) sideOpts.style.display = fm.tocSidebar ? 'none' : ''; };
    showSideOpts();
    side.push(card('Options', editorHas('tocSidebar') && renderFields([
      { key: 'tocSidebar', label: 'Table of contents in the sidebar', type: 'bool', wide: true,
        help: 'The sidebar shows only the table of contents (no other boxes), stays in view while scrolling and highlights the section being read. On phones it is shown above the text.',
        onChange: on => { if (!on) delete fm.tocSidebar; showSideOpts(); } },
    ], fm, fieldCtx), sideOpts, renderFields([
      ...POST_EXTRA_FIELDS(),
      !feature('seo') && { key: 'description', label: 'Description (search engines, summaries)', type: 'textarea', rows: 3, wide: true },
      { key: 'aliases', label: 'Old URLs that redirect here', type: 'tags', wide: true },
    ].filter(Boolean), fm, fieldCtx)));
  }
  if (kind === 'post' && isBeacon()) {
    side.push(card('Publishing', renderFields([
      { key: 'draft', label: 'Published (visible on the live site)', type: 'bool', invert: true, help: 'Unpublished posts are drafts: visible in the preview only.' },
      { key: 'date', label: 'Publish date', type: 'datetime', today: true, help: 'Used in the URL (/year/month/day/slug/). A future date schedules the post.' },
      { key: 'slug', label: 'URL slug', help: 'Last part of the URL. Lowercase, dashes between words.' },
    ], fm, fieldCtx)));
    side.push(card('Tags', renderFields([
      { key: 'tags', label: 'Tags', type: 'tags', options: tagOptions, help: 'The summary / meta description is in the SEO box under the text.' },
    ], fm, fieldCtx)));
    side.push(card('Featured image', renderFields([
      { key: 'image', label: 'Image', type: 'image', wide: true, help: 'Leave empty to use a file named <code>feature.*</code> or <code>cover.*</code> in the post folder.' },
      { key: 'imageAlt', label: 'Alt text', wide: true },
      { key: 'imageCaption', label: 'Caption', wide: true },
    ], fm, fieldCtx)));
    // "Table of contents in the sidebar" replaces the two options below it, so those are hidden while it is on.
    // Site settings → "Table of contents in the sidebar on every post" (params.tocSidebar) turns it on for posts
    // without their own tocSidebar; then switching it off here writes tocSidebar = false.
    const tocDefault = (await api('GET', '/api/config').catch(() => ({}))).config?.params?.tocSidebar === true;
    const tocOn = () => fm.tocSidebar ?? tocDefault;
    const replacedOpts = renderFields([
      { key: 'toc', label: 'Table of contents', type: 'bool' },
      { key: 'sidebar', label: 'Hide sidebar on this post', type: 'bool', falseFlag: true },
    ], fm, fieldCtx);
    const showReplaced = () => { replacedOpts.style.display = tocOn() ? 'none' : ''; };
    showReplaced();
    side.push(card('Options', renderFields([
      { key: 'tocSidebar', label: 'Table of contents in the sidebar', type: 'bool', wide: true, defaultOn: tocDefault,
        help: 'The sidebar shows only the table of contents (no other boxes), stays in view while scrolling and highlights the section being read. On phones it is shown above the text.' +
          (tocDefault ? ' On for every post in Site settings; switch it off here for just this post.' : ''),
        onChange: on => { if (!on && !tocDefault) delete fm.tocSidebar; showReplaced(); } },
    ], fm, fieldCtx), replacedOpts, renderFields([
      ...POST_EXTRA_FIELDS(),
      { key: 'searchExclude', label: 'Hide from site search', type: 'bool' },
      { key: 'author', label: 'Author (if not you)', wide: true },
      { key: 'aliases', label: 'Old URLs that redirect here', type: 'tags', wide: true },
    ], fm, fieldCtx)));
  } else if (kind === 'page' && !isBeacon()) {
    side.push(card('Page settings', renderFields([
      { key: 'description', label: 'Description', type: 'textarea', rows: 3 },
      { key: 'layout', label: 'Layout', help: 'Optional. The name of a layout in your theme (e.g. a file layouts/_default/<b>contact</b>.html). Empty = the default page layout.' },
      { key: 'draft', label: 'Draft (hidden from the live site)', type: 'bool' },
      { key: 'weight', label: 'Order (weight)', type: 'number', help: 'Lower numbers come first in lists. Optional.' },
      { key: 'aliases', label: 'Old URLs that redirect here', type: 'tags' },
    ], fm, fieldCtx)));
  } else if (kind === 'page') {
    // beacon preset page settings
    side.push(card('Page settings', renderFields([
      { key: 'description', label: 'Description', type: 'textarea', rows: 3 },
      { key: 'layout', label: 'Layout', type: 'select', options: [['', 'Default'], 'about', 'speaking', 'events', 'links'], help: 'Speaking and Events pages read their lists from the Speaking / Events editors. The links page shows all recommendations from Sidebar → Recommendations.' },
      { key: 'draft', label: 'Draft (hidden from the live site)', type: 'bool' },
      { key: 'toc', label: 'Table of contents', type: 'bool' },
      { key: 'sidebar', label: 'Hide sidebar on this page', type: 'bool', falseFlag: true },
      { key: 'searchExclude', label: 'Hide from site search', type: 'bool' },
      { key: 'aliases', label: 'Old URLs that redirect here', type: 'tags' },
    ], fm, fieldCtx)));
  }
  side.push(card('File', h('div', { class: 'muted small mono', style: 'word-break:break-all' }, 'content/' + ctx.path),
    h('button', { class: 'btn small danger', style: 'margin-top:10px', onclick: () => deleteContent({ path: ctx.path, title: fm.title || ctx.path }, () => { setDirty(false); location.hash = kind === 'post' ? '#/posts' : '#/pages'; }) }, 'Delete')));

  // ---- extra sections in the main column
  const extra = [];
  let seo = null;
  if (kind === 'post' && feature('seo')) {
    const { config } = await api('GET', '/api/config');
    seo = seoCard({ fm, config, fieldCtx, getBody: () => textarea.value, get bundleDir() { return fieldCtx.bundleDir; },
      resources: () => file.resources || [],
      others: items.filter(i => i.kind === 'post' && i.path !== ctx.path) });
    extra.push(seo.el);
  }
  if (fm.layout === 'about' && isBeacon()) {
    extra.push(card('About page profile', h('p', { class: 'muted' },
      'Name, photo, buttons, experience, expertise and certifications are edited under ',
      h('a', { href: '#/about?path=' + encodeURIComponent(ctx.path) }, 'About'), '. Save your changes here first.')));
  }
  const known = isBeacon()
    ? [...(kind === 'post' ? postFields() : PAGE_FIELDS), ...(fm.layout === 'about' ? ABOUT_FIELDS : [])]
    : (kind === 'post' ? postFields() : ['title', 'description', 'layout', 'draft', 'weight', 'aliases']);
  // Every other field (whatever your theme uses: cover images, authors, series…) is editable here, and new ones can be added
  const otherBox = h('div');
  const drawOther = () => {
    const other = inferFields(fm, known);
    otherBox.replaceChildren(other.length ? renderFields(other, fm, fieldCtx) : h('p', { class: 'muted small' }, 'None yet.'));
  };
  drawOther();
  extra.push(card('Other front matter', h('p', { class: 'muted' }, 'Fields without a special editor, such as the ones your theme uses. ',
      'Not sure which fields your theme reads? See its README or its <code>archetypes/</code> folder.'), otherBox,
    addFieldButton(fm, () => { setDirty(); drawOther(); })));

  const titleInput = h('input', { class: 'title-input', value: fm.title || '', placeholder: 'Title', oninput: e => { fm.title = e.target.value; setDirty(); } });
  page.append(h('div', { class: 'editor' },
    h('div', {}, titleInput, toolbar, findBar, wrap, h('div', { style: 'height:16px' }), extra),
    h('div', { class: 'editor-side' }, side)));
  if (seo) {
    // Re-check SEO whenever anything in the editor changes (text, title, slug, tags, images…)
    let st;
    const recheck = () => { clearTimeout(st); st = setTimeout(seo.update, 300); };
    for (const ev of ['input', 'change', 'click', 'keyup']) page.addEventListener(ev, recheck);
    // The image picker opens outside the editor: also re-check after clicks there (removed when you leave the editor)
    const onDocClick = () => { if (!seo.el.isConnected) return document.removeEventListener('click', onDocClick, true); recheck(); };
    document.addEventListener('click', onDocClick, true);
    seo.update();
  }
  // Autosave starts only now that the editor is built, so filling in the fields never counts as a change
  state.onDirty = scheduleAutosave;
  showStatus(autosaveOn ? 'All changes saved' : 'Autosave off');
  drawUndo();
};
const card = (title, ...kids) => h('div', { class: 'card' }, h('h2', {}, title), kids);

/** "+ Add field": asks for a name (dots make nested fields, e.g. cover.image) and a type, then adds it to obj. */
function addFieldButton(obj, after, label = '+ Add field') {
  return h('button', { type: 'button', class: 'btn small', style: 'margin-top:10px', onclick: () => {
    const key = (prompt('Name of the new field (as your theme expects it).\nUse a dot for nested fields, e.g. cover.image', '') || '').trim();
    if (!key) return;
    if (!/^[A-Za-z_][\w-]*(\.[A-Za-z_][\w-]*)*$/.test(key)) return toast('Use letters, numbers, - and _ (and dots for nesting)', 'error');
    const type = (prompt('Type: text, number, yes/no, list (several values) or image', 'text') || '').trim().toLowerCase();
    if (!type) return;
    const value = type.startsWith('num') ? 0 : /^(yes|bool|true|y)/.test(type) ? false : type.startsWith('list') ? [] : '';
    const parts = key.split('.');
    let o = obj;
    for (const k of parts.slice(0, -1)) { if (typeof o[k] !== 'object' || o[k] === null || Array.isArray(o[k])) o[k] = {}; o = o[k]; }
    if (parts.at(-1) in o) return toast(key + ' already exists', 'error');
    // An empty text field would be dropped on save; give image fields a hint value instead
    o[parts.at(-1)] = value === '' && type.startsWith('image') ? '' : value;
    after();
  } }, label);
}

// ---------- About page: profile, experience, expertise and certifications (front matter of the about page)
routes.about = async params => {
  const items = await contentList(true);
  const about = items.find(i => i.path === params.get('path')) || items.find(i => i.layout === 'about') || items.find(i => i.path === 'about.md');
  if (!about) {
    const body = pageShell({ title: 'About' });
    body.append(h('div', { class: 'card' }, h('p', {}, 'No page with layout "about" was found. Create a page under ',
      h('a', { href: '#/pages' }, 'Pages'), ' and set its Layout to "about".')));
    return;
  }
  const file = await api('GET', '/api/content/file?path=' + encodeURIComponent(about.path));
  const fm = file.frontMatter;
  // Certifications used to be plain text; the editor works with { name, image, url } (the site accepts both)
  if (Array.isArray(fm.certifications)) fm.certifications = fm.certifications.map(c => (typeof c === 'string' ? { name: c } : c));
  const body = pageShell({
    title: 'About',
    intro: `Everything shown around the text of your About page. Saved in <code>content/${about.path}</code>. ` +
      `To change the text itself, <a href="${editHref(about)}">edit the page</a>.`,
    actions: [viewOnSite(about.url)],
    onSave: () => api('PUT', '/api/content/file', { path: about.path, frontMatter: fm, body: file.body }),
  });
  body.append(
    card('Profile', renderFields([
      { key: 'name', label: 'Name' }, { key: 'role', label: 'Role / headline' },
      { key: 'description', label: 'Intro line', type: 'textarea', rows: 2, help: 'Shown under your name at the top of the page.' },
      { key: 'image', label: 'Photo', type: 'image', folder: 'images/profile', wide: true },
      { key: 'links', label: 'Buttons', type: 'list', addLabel: 'Add button', help: 'The first button is highlighted.',
        fields: [{ key: 'text', label: 'Text' }, { key: 'url', label: 'URL', type: 'suggest', options: pageUrlOptions }] },
    ], fm)),
    card('Badges', h('p', { class: 'muted' }, 'Badges such as Microsoft MVP and MCT. Shown right-aligned on the same line as the buttons above, and in the About me box of the sidebar (hide them there under ',
      h('a', { href: '#/sidebar' }, 'Sidebar'), '). Use ↑ ↓ to change the order.'),
      renderFields([
        { key: 'badges', type: 'list', label: '', addLabel: 'Add badge',
          itemTitle: b => b.name, newItem: () => ({ name: 'New badge' }),
          fields: [
            { key: 'name', label: 'Name', placeholder: 'e.g. Community award', help: 'Shown when hovering and read by screen readers.' },
            { key: 'url', label: 'Link (optional)', type: 'url', placeholder: 'https://…', help: 'E.g. your profile page or Credly badge.' },
            { key: 'image', label: 'Badge image', type: 'image', folder: 'images/badges', wide: true, help: 'Shown 56 pixels high on the About page and 40 in the sidebar. PNG or SVG with a transparent background works best.' },
          ] },
      ], fm)),
    card('Experience', h('p', { class: 'muted' }, 'Shown as a timeline at the bottom of the About page, in this order (newest first). Use ↑ ↓ to reorder.'),
      renderFields([
        { key: 'timeline', type: 'list', label: '', addLabel: 'Add experience', addTop: true,
          itemTitle: t => [t.period, [t.title, t.company].filter(Boolean).join(' at ')].filter(Boolean).join(' · '),
          newItem: () => ({ period: `${new Date().getFullYear()} – Present`, title: 'New role' }),
          fields: [
            { key: 'period', label: 'Period', placeholder: '2020 – Present' },
            { key: 'title', label: 'Role / title', placeholder: 'Web developer' },
            { key: 'company', label: 'Company', placeholder: 'Example Ltd', help: 'Shown next to the period.' },
            { key: 'website', label: 'Company website (optional)', type: 'url', placeholder: 'https://…', help: 'Makes the company name a link.' },
            { key: 'logo', label: 'Company logo (optional)', type: 'image', folder: 'images/companies', wide: true, help: 'Square logos look best; shown at 56 × 56 pixels next to the role and description.' },
            { key: 'text', label: 'Description', type: 'textarea', rows: 3 },
          ] },
      ], fm)),
    card('Expertise', h('p', { class: 'muted' }, 'Shown as tags in the "Expertise" box next to the text.'),
      renderFields([{ key: 'skills', label: 'Areas of expertise', type: 'tags', options: () => [...new Set(items.flatMap(i => i.tags || []))].sort((a, b) => a.localeCompare(b)) }], fm)),
    card('Certifications', h('p', { class: 'muted' }, 'Shown in the "Certifications" box, in this order. Without an icon a check mark is shown.'),
      renderFields([
        { key: 'certifications', type: 'list', label: '', addLabel: 'Add certification',
          itemTitle: c => c.name, newItem: () => ({ name: 'New certification' }),
          fields: [
            { key: 'name', label: 'Name', placeholder: 'Certified Cloud Practitioner' },
            { key: 'url', label: 'Link (optional)', type: 'url', placeholder: 'https://…', help: 'E.g. your Credly badge or a transcript.' },
            { key: 'image', label: 'Icon / badge (optional)', type: 'image', folder: 'images/certifications', wide: true, help: 'Shown at 36 × 36 pixels instead of the check mark. PNG or SVG with a transparent background works best.' },
          ] },
      ], fm)));
};
// Same rule Hugo uses for tag URLs (urlize): lower case, spaces become dashes, punctuation is dropped
const tagSlug = t => String(t).trim().toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}._~+-]+/gu, '');
function tagPageOptions() {
  const tags = new Map();
  for (const i of state.content || []) for (const t of i.tags || []) if (!tags.has(t.toLowerCase())) tags.set(t.toLowerCase(), t);
  return [...tags.values()].sort((a, b) => a.localeCompare(b)).map(t => [`/tags/${tagSlug(t)}/`, `Tag: ${t} (all posts with this tag)`]);
}
function pageUrlOptions() {
  return (state.content || []).filter(i => i.kind === 'page').map(i => [i.url, i.title])
    .concat([['/', 'Home'], [`/${postSection()}/`, 'All posts'], ['/tags/', 'All tags'], ['/index.xml', 'RSS feed']], tagPageOptions());
}

// ---------- Config based views (the site config file)
/**
 * A settings screen built from fields. prepare(config): change the loaded config into the shape the fields edit
 * (e.g. older settings moved into a newer list); beforeSave(config): the other way round, just before saving.
 */
function configView({ title, intro, fields, extra, prepare, beforeSave }) {
  return async () => {
    const { config } = await api('GET', '/api/config');
    prepare?.(config);
    await contentList();
    const body = pageShell({ title, intro: (typeof intro === 'function' ? intro() : intro) + configNote(),
      onSave: () => { const c = structuredClone(config); beforeSave?.(c); return api('PUT', '/api/config', { config: c }); } });
    const box = h('div', { class: 'card' });
    const draw = () => box.replaceChildren(renderFields(typeof fields === 'function' ? fields(config) : fields, config), ...(extra ? [extra(config)].filter(Boolean) : []));
    state.navRedraw = draw;
    draw();
    body.append(box);
  };
}
/** How saving from a form treats the config file: TOML and YAML keep their comments; JSON (no comments) is rewritten. */
const configNote = () => HD.configFormat === 'json'
  ? ` <span class="small">Saved in ${cfgCode()}, rewritten neatly (a backup is made on every save).</span>`
  : ` <span class="small">Saved in ${cfgCode()}; only the settings you change are edited, so comments and order are kept (a backup is made on every save).</span>`;

const ICONS = [['', '(use image)'], 'linkedin', 'x', 'bluesky', 'substack', 'github', 'mvp', 'sessionize', 'meetup', 'buymeacoffee'];
const menuFields = [
  { key: 'name', label: 'Label' },
  { key: 'pageRef', label: 'Page on this site', type: 'suggest', options: () => pageUrlOptions().map(([u, t]) => [u.replace(/\/$/, '') || '/', t]), help: 'Pick a page, e.g. <code>/about</code>, or a tag such as <code>/tags/powershell</code> to link to a page listing every post with that tag. Leave empty when using an external URL.' },
  { key: 'url', label: 'External URL', type: 'url', placeholder: 'https://…', help: 'Only for links to other websites.' },
  { key: 'weight', label: 'Order (weight)', type: 'number', help: 'Lower numbers come first. The ↑ ↓ buttons set this for you.' },
];
const menuTitle = m => `${m.name || '(no label)'}  →  ${m.pageRef || m.url || '?'}`;

// Drop-down menus: a main menu item with `parent` set is shown under that item.
// Hugo matches `parent` against the other item's identifier (or its label when it has none).
const menuKey = m => m.identifier || m.name;
function mainMenuFields(config) {
  const items = () => config[HD.menuKey]?.main || [];
  const parentField = {
    key: 'parent', label: 'Show under (drop-down)', type: 'select',
    help: 'Pick a top-level item to make this a sub item in its drop-down. A parent without a page or URL just opens the drop-down. One level deep only.',
    options: item => {
      const hasKids = items().some(m => m !== item && m.parent && m.parent === menuKey(item));
      if (hasKids) return [['', 'Top level (has sub items)']];
      return [['', 'Top level'], ...items().filter(m => m !== item && !m.parent && m.name).map(m => [menuKey(m), m.name])];
    },
    // Give the parent a fixed identifier, so renaming its label later does not break the link
    onChange: (value, item) => {
      const parent = value && items().find(m => m !== item && menuKey(m) === value);
      if (!parent || parent.identifier) return;
      const base = (parent.name || 'menu').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'menu';
      let id = base, n = 2;
      while (items().some(m => m.identifier === id)) id = `${base}-${n++}`;
      parent.identifier = id;
      items().forEach(m => { if (m.parent === value) m.parent = id; });
    },
  };
  return [...menuFields.slice(0, 3), parentField, menuFields[3]];
}

routes.navigation = configView({
  title: 'Navigation menus',
  intro: 'Hugo menus from the site config. The <b>main</b> menu is the one most themes show as the site navigation. ' +
    'Set <b>Show under</b> on an item to put it in a drop-down under another item (if your theme supports drop-downs). Other menus your theme uses (for example <i>footer</i>) are listed below it.',
  fields: config => {
    const mk = HD.menuKey, menus = config[mk] || {};
    const others = [...new Set([...Object.keys(menus).filter(n => n !== 'main'), ...(isBeacon() ? ['top'] : [])])];
    return [
      { key: mk + '.main', label: 'Main menu', type: 'list', sortKey: 'weight', addLabel: 'Add menu item', itemTitle: m => m.parent ? `↳  ${menuTitle(m)}   (under ${(menus.main || []).find(p => menuKey(p) === m.parent)?.name || m.parent + ', missing'})` : menuTitle(m),
        fields: mainMenuFields(config), newItem: () => ({ name: 'New item', pageRef: '/' }) },
      ...others.map(n => ({ key: `${mk}.${n}`, label: n === 'top' && isBeacon() ? 'Top bar menu' : `Menu “${n}”`, type: 'list', sortKey: 'weight', addLabel: 'Add link', itemTitle: menuTitle, fields: menuFields, newItem: () => ({ name: 'New link', pageRef: '/' }) })),
    ];
  },
  extra: config => h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'btn small', onclick: () => {
    const n = (prompt('Name of the new menu, as your theme expects it (e.g. footer):', '') || '').trim();
    if (!n) return;
    if (!/^[\w-]+$/.test(n)) return toast('Use letters, numbers, - and _', 'error');
    config[HD.menuKey] ??= {}; config[HD.menuKey][n] ??= [{ name: 'New link', pageRef: '/', weight: 10 }];
    setDirty(); toast(`Menu “${n}” added. Save to keep it.`);
    state.navRedraw?.();
  } }, '+ Add another menu')),
});

routes.header = configView({
  title: 'Header & top bar',
  intro: 'Site title, tagline and optional logo at the top of every page, and the Buy me a coffee buttons. The social icons on the left of the top bar have their own page: <a href="#/social-icons">Site &amp; design → Social Icons</a>.',
  fields: [
    { key: 'title', label: 'Site title' },
    { key: 'params.tagline', label: 'Tagline', help: 'Shown under the title in the header. The home page browser tab shows <i>Site title – Tagline</i>.' },
    { key: 'params.logo', label: 'Logo', type: 'group', help: 'Optional. Shown at the left of the header instead of the site title and tagline, linking to the home page. Remove the logo to show the title and tagline again. They always stay in the browser tab and for search engines and screen readers.', fields: [
      { key: 'image', label: 'Logo image', type: 'image', folder: 'images', wide: true, help: 'PNG with a transparent background or SVG works best. Clear it to remove the logo.' },
      { key: 'imageDark', label: 'Logo for dark mode (optional)', type: 'image', folder: 'images', wide: true, help: 'A light version of the logo, used when a visitor has dark mode on. Leave empty to use the normal logo.' },
      { key: 'height', label: 'Height in pixels', type: 'number', placeholder: '48', help: 'Default 48. Maximum 64 on large screens, 40 on phones.' },
    ] },
    { key: 'params.header.coffee', label: 'Buy me a coffee button', type: 'group', help: 'A yellow button at the right of the header. On phones only the cup icon is shown.', fields: [
      { key: 'enable', label: 'Show the Buy me a coffee button in the header', type: 'bool', wide: true },
      { key: 'text', label: 'Button text', placeholder: 'Buy me a coffee', help: 'Leave empty to use the button text of the sidebar coffee box.' },
      { key: 'username', label: 'buymeacoffee.com username', help: 'Leave empty to use the username of the sidebar coffee box.' },
    ] },
    { key: 'params.floatingCoffee', label: 'Floating Buy me a coffee button', type: 'group', help: 'A round yellow cup button that stays in the bottom-right corner of every page while scrolling. Hidden while the cookie banner is open.', fields: [
      { key: 'enable', label: 'Show the floating Buy me a coffee button', type: 'bool', wide: true },
      { key: 'text', label: 'Tooltip text', placeholder: 'Buy me a coffee', help: 'Shown when hovering the button and read by screen readers. Leave empty to use the button text of the sidebar coffee box.' },
      { key: 'username', label: 'buymeacoffee.com username', help: 'Leave empty to use the username of the sidebar coffee box.' },
    ] },
  ],
});

// Site & design → Social Icons: the social media icons of the top bar (and of a footer column that shows them), on their own page
routes['social-icons'] = configView({
  title: 'Social Icons',
  intro: 'Your social media links, shown as icons on the left of the top bar on every page, and in a footer column when “Show the social icons from the top bar” is on there (Footer). ' +
    'Change the order with the ↑ and ↓ buttons. Pick a built-in icon, or use your own logo image for a site that has no built-in icon.',
  fields: [
    { key: 'params.topbar.social', label: 'Social icons', type: 'list', addLabel: 'Add social link',
      itemTitle: s => `${s.name || '(no name)'}  ·  ${s.icon || s.image || ''}`,
      fields: [
        { key: 'name', label: 'Name (tooltip / screen readers)' },
        { key: 'icon', label: 'Built-in icon', type: 'select', options: ICONS },
        { key: 'url', label: 'Link', type: 'url' },
        { key: 'image', label: 'Logo image instead of an icon', type: 'image', folder: 'images/social' },
      ] },
  ],
});

routes.sidebar = configView({
  title: 'Sidebar',
  intro: 'The right-hand sidebar shown on every page. Hide it on a single page from that page\'s options.',
  fields: [
    { key: 'params.sidebar.enable', label: 'Show the sidebar', type: 'bool' },
    { key: 'params.sidebar.about', label: 'About me box', type: 'group', fields: [
      { key: 'title', label: 'Box title' }, { key: 'name', label: 'Name' },
      { key: 'role', label: 'Role', wide: true },
      { key: 'image', label: 'Photo', type: 'image', folder: 'images/profile', wide: true },
      { key: 'text', label: 'Text', type: 'textarea' },
      { key: 'link.text', label: 'Link text' }, { key: 'link.url', label: 'Link URL', type: 'suggest', options: pageUrlOptions },
      { key: 'badges', label: 'Hide the badges (MVP, MCT, …) in this box', type: 'bool', falseFlag: true, wide: true,
        help: 'The badges themselves are edited under <a href="#/about">About</a> &gt; Badges.' },
    ] },
    { key: 'params.sidebar.recommendations', label: 'Recommendations box', type: 'group',
      help: 'Websites and blog posts you recommend, shown above the Latest posts box with their icon and title. Paste a link and the title and icon are fetched for you (icons are saved in <code>static/images/recommendations/</code>). Use ↑ ↓ to change the order.', fields: [
      { key: 'enable', label: 'Hide the recommendations box', type: 'bool', falseFlag: true, wide: true },
      { key: 'title', label: 'Box title', placeholder: 'Recommended' },
      { key: 'text', label: 'Intro text (optional)', placeholder: 'e.g. Blogs I like to read' },
      { key: 'limit', label: 'Shown in the sidebar', type: 'number', placeholder: '5', help: 'The first ones in the list below. All of them are on the links page.' },
      { key: 'moreText', label: 'Text of the More link', placeholder: 'More', help: 'The link under the box to the page with all recommendations.' },
      { key: 'page', label: 'Links page', placeholder: '/links/', help: 'The page with all recommendations: <code>content/links.md</code> (edit it under <a href="#/pages">Pages</a>, layout "links"). The More link is hidden if the page does not exist.' },
      { key: 'items', label: 'Recommendations', type: 'list', addLabel: 'Add recommendation',
        itemMeta: it => { try { return new URL(it.url).hostname.replace(/^www\./, ''); } catch { return ''; } }, fields: [
        { key: 'url', label: 'Link (website or blog post)', type: 'siteurl', placeholder: 'https://…' },
        { key: 'title', label: 'Title' },
        { key: 'site', label: 'Shown under the title', placeholder: 'the domain, e.g. call4cloud.nl' },
        { key: 'icon', label: 'Icon', type: 'image', folder: 'images/recommendations', wide: true },
        { key: 'description', label: 'Description (hover text in the sidebar, shown on the links page)', type: 'textarea', rows: 2 },
      ] },
    ] },
    { key: 'params.sidebar.latest', label: 'Latest posts box', type: 'group', help: 'Shown under the Recommendations box: the newest posts (by publish date) with their date and title. A new post appears at the top automatically.', fields: [
      { key: 'enable', label: 'Hide the latest posts box', type: 'bool', falseFlag: true },
      { key: 'title', label: 'Box title', placeholder: 'Latest posts' },
      { key: 'count', label: 'Number of posts', type: 'number', placeholder: '5' },
    ] },
    { key: 'params.sidebar.communities', label: 'Communities carousel', type: 'group', fields: [
      { key: 'title', label: 'Box title' }, { key: 'text', label: 'Intro text' },
      { key: 'interval', label: 'Autoplay speed (ms)', type: 'number' },
      { key: 'items', label: 'Communities', type: 'list', addLabel: 'Add community', fields: [
        { key: 'name', label: 'Name' }, { key: 'role', label: 'Your role' }, { key: 'url', label: 'Link', type: 'url' },
        { key: 'image', label: 'Logo', type: 'image', folder: 'images/communities' }] },
    ] },
    { key: 'params.sidebar.coffee', label: 'Buy me a coffee box', type: 'group', help: 'The username and button text are also used by the Buy me a coffee button in the header (Header & top bar), even when this box is hidden.', fields: [
      { key: 'enable', label: 'Hide this box in the sidebar', type: 'bool', falseFlag: true, wide: true },
      { key: 'title', label: 'Box title' }, { key: 'button', label: 'Button text' },
      { key: 'username', label: 'buymeacoffee.com username' },
      { key: 'text', label: 'Text', type: 'textarea', rows: 2 },
    ] },
  ],
});

// Footer (Beacon): one list of columns, in the order they appear. One of them can be the site column (the site's name
// and description, with its own links). Older configs kept that column's links apart, in params.social: when the
// screen opens they become the site column at the top of the list, and on saving they are stored in the list.
const footerLinkFields = [{ key: 'name', label: 'Label' }, { key: 'url', label: 'URL', type: 'suggest', options: pageUrlOptions }];
routes.footer = configView({
  title: 'Footer',
  intro: 'The columns of the footer, from left to right: change the order with the ↑ and ↓ buttons. Tick “Site column” for the column with your site’s name and description. ' +
    'The bottom line sits under the columns, all the way at the bottom of every page.',
  prepare: config => {
    const f = ((config.params ??= {}).footer ??= {});
    const cols = (f.columns ??= []);
    if (!f.combined && !cols.some(c => c.site)) cols.unshift({ site: true, links: config.params.social || [] });
  },
  beforeSave: config => {
    // The columns list is now the only place: the theme uses it as it is (combined), and the old links list goes
    config.params.footer.combined = true;
    delete config.params.social;
  },
  fields: [
    { key: 'params.footer.columns', label: 'Columns', type: 'list', addLabel: 'Add column',
      itemTitle: c => c.site ? `Site column${c.title ? ` (${c.title})` : ''}: name and description` : c.title || '(untitled column)',
      help: 'The order here is the order in the footer, left to right (on phones: top to bottom).',
      fields: [
        { key: 'site', label: 'Site column: show the site’s name and description (from Settings) at the top of this column', type: 'bool', wide: true },
        { key: 'title', label: 'Column title', help: 'Optional for the site column.' },
        { key: 'social', label: 'Show the social icons from the top bar', type: 'bool' },
        { key: 'text', label: 'Text', type: 'textarea', rows: 2 },
        { key: 'links', label: 'Links', type: 'list', addLabel: 'Add link', fields: footerLinkFields },
      ] },
    { key: 'params.footer', label: 'Bottom line', type: 'group', fields: [
      { key: 'bottomText', label: 'Text of the bottom line', wide: true,
        placeholder: '© {year} Your Name. Built with [Hugo](https://gohugo.io).',
        help: '<code>{year}</code> becomes the current year, so it stays up to date. Markdown is allowed: <code>[text](https://…)</code> for a link, <code>*text*</code> for italics. ' +
          'Leave it empty for the theme\'s own text: “© year, author. Built with Hugo.” The legal links under it come from the menu <code>top</code> (Navigation menus).' },
    ] },
  ],
});

const GENERIC_SETTINGS = () => [
  { key: 'title', label: 'Site title' },
  { key: 'baseURL', label: 'Base URL (your live domain)', type: 'url', help: 'e.g. <code>https://www.example.com/</code> – used for absolute links and the RSS feed.' },
  { key: 'languageCode', label: 'Language code', placeholder: 'en-us', help: 'Used in the RSS feed and by many themes in <code>&lt;html lang&gt;</code>.' },
  { key: 'copyright', label: 'Copyright notice', placeholder: '© 2026 Your Name' },
  { key: 'params.description', label: 'Site description', type: 'textarea', rows: 2, help: 'Most themes use this for search engines. Some read it from another place; see Theme settings.' },
  { key: 'params.author', label: 'Author' },
  { key: 'pagination.pagerSize', label: 'Posts per page', type: 'number', help: 'Hugo 0.128 and newer. Older sites use <code>paginate</code> (see Raw files).' },
  { key: 'markup.highlight.style', label: 'Code highlighting style', type: 'suggest', options: ['github-dark', 'github', 'monokai', 'dracula', 'nord', 'onedark', 'solarized-dark', 'solarized-light', 'vs', 'xcode'] },
  permalinkGroup(),
  { key: HD.analyticsKey, label: 'Google Analytics ID', placeholder: 'G-XXXXXXXXXX', help: `Stored at <code>${HD.analyticsKey}</code>. Your theme must include Hugo's Google Analytics template for it to load (or set "analyticsIdKey" in hugodesk.json to where your theme reads it). Clear it to turn analytics off.` },
  { key: HD.tagManagerKey, label: 'Google Tag Manager container ID (optional)', placeholder: 'GTM-XXXXXXX', help: `Stored at <code>${HD.tagManagerKey}</code>. Loaded by the <b>Cookie consent</b> add-on, only after a visitor accepts cookies. If the container also has a Google Analytics tag, clear the Analytics ID above, or every visit is counted twice.` },
  { key: 'enableRobotsTXT', label: 'Generate robots.txt', type: 'bool' },
];
function permalinkGroup() {
  const sec = postSection();
  return { key: 'permalinks', label: 'Permalinks (URL structure)', type: 'group',
    help: '⚠ Changing a pattern changes the URL of every existing page it covers, which breaks old links and search results. ' +
      'Add the old URL under “Old URLs that redirect here” on important posts. ' +
      'Tokens: <code>:year</code> <code>:month</code> <code>:day</code> <code>:slug</code> (slug, or title if empty) <code>:title</code> <code>:contentbasename</code> (file/folder name) <code>:section</code>.',
    fields: [
      { key: `page.${sec}`, label: 'Blog posts', type: 'suggest', wide: true, placeholder: '/:year/:month/:day/:slug/',
        options: [['/:year/:month/:day/:slug/', '/2026/11/26/my-post/'], ['/:year/:month/:slug/', '/2026/11/my-post/'], ['/:year/:slug/', '/2026/my-post/'],
          [`/${sec}/:slug/`, `/${sec}/my-post/`], ['/blog/:slug/', '/blog/my-post/'], ['/:slug/', '/my-post/']],
        help: `Leave empty for Hugo's default: <code>/${sec}/&lt;file-or-folder-name&gt;/</code>.` },
      { key: 'term.tags', label: 'Tag pages', type: 'suggest', placeholder: '/tags/:slug/',
        options: [['/tags/:slug/', '/tags/hugo/'], ['/topics/:slug/', '/topics/hugo/'], ['/blog/tags/:slug/', '/blog/tags/hugo/']],
        help: 'Leave empty for the default <code>/tags/&lt;tag&gt;/</code>.' },
      { key: 'taxonomy.tags', label: 'Tag overview page', type: 'suggest', placeholder: '/tags/',
        options: [['/tags/', '/tags/'], ['/topics/', '/topics/']] },
      { key: 'page', label: 'Other sections (advanced)', type: 'map', exclude: [sec], keyPlaceholder: 'section folder, e.g. talks',
        help: `One row per other folder in <code>content/</code> with its own URL pattern. Blog posts are set above.` },
    ] };
}
routes.settings = configView({
  title: 'Site settings',
  intro: 'General Hugo settings.',
  fields: () => isBeacon() ? BEACON_SETTINGS() : GENERIC_SETTINGS(),
});
const BEACON_SETTINGS = () => [
    { key: 'title', label: 'Site title' },
    { key: 'baseURL', label: 'Base URL (your live domain)', type: 'url', help: 'e.g. <code>https://www.example.be/</code> – used for absolute links and the RSS feed.' },
    { key: 'params.favicon', label: 'Favicon', type: 'image', folder: 'images/favicon', wide: true,
      help: 'The small icon in the browser tab and bookmarks. A square PNG (at least 48 × 48 pixels), SVG or ICO works best. Clear it to remove the favicon.' },
    { key: 'params.appleTouchIcon', label: 'Home-screen icon (optional)', type: 'image', folder: 'images/favicon', wide: true,
      help: 'Used when someone adds the site to the home screen of a phone or tablet. A square PNG of 180 × 180 pixels with no transparency.' },
    { key: 'params.author', label: 'Author' },
    { key: 'params.authorImage', label: 'Author photo on posts', type: 'image', folder: 'images/profile', help: 'Defaults to the sidebar photo.' },
    { key: 'params.description', label: 'Site description', type: 'textarea', rows: 2, help: 'Used for search engines and in the footer.' },
    { key: 'locale', label: 'Locale', placeholder: 'en-us' },
    { key: 'pagination.pagerSize', label: 'Posts per page', type: 'number' },
    { key: 'params.toc', label: 'Table of contents on every post by default', type: 'bool' },
    { key: 'params.tocSidebar', label: 'Table of contents in the sidebar on every post', type: 'bool',
      help: 'Blog posts show only their table of contents in the sidebar (no other boxes, such as the sidebar ad), kept in view while scrolling. A post can switch it off in its Options. Posts without headings keep the normal sidebar.' },
    { key: 'markup.highlight.style', label: 'Code highlighting style', type: 'suggest', options: ['github-dark', 'github', 'monokai', 'dracula', 'nord', 'onedark', 'solarized-dark', 'solarized-light', 'vs', 'xcode'] },
    permalinkGroup(),
    { key: 'params.speaking.slidesRepo', label: 'Default slides link (Speaking page)', type: 'url' },
    { key: 'params.events.logo', label: 'Default event logo', type: 'image', folder: 'images/events' },
    { key: HD.analyticsKey, label: 'Google Analytics ID', placeholder: 'G-XXXXXXXXXX', help: 'Only loads after a visitor accepts cookies. Clear it to turn analytics off.' },
    { key: HD.tagManagerKey, label: 'Google Tag Manager container ID (optional)', placeholder: 'GTM-XXXXXXX',
      help: 'Also only loads after a visitor accepts cookies. If the container also has a Google Analytics tag, clear the Analytics ID above, or every visit is counted twice.' },
    { key: 'params.cookieConsent', label: 'Cookie banner', type: 'group', fields: [
      { key: 'title', label: 'Title' }, { key: 'text', label: 'Text', type: 'textarea', rows: 2 },
      { key: 'policyPage', label: 'Policy page', type: 'suggest', options: pageUrlOptions }, { key: 'policyLabel', label: 'Policy link text' },
      { key: 'accept', label: 'Accept button' }, { key: 'reject', label: 'Reject button' },
      { key: 'showLogo', label: 'Hide the site logo in the banner', type: 'bool', falseFlag: true, wide: true,
        help: 'The logo from Theme settings → Site information is shown on the left of the banner (with a website-level <code>layouts/_partials/cookie-consent.html</code>).' }] },
    { key: 'params.tagColors', label: 'Tag colours', type: 'tagcolors',
      help: 'Every tag used in your posts, also imported ones, with the colour it has on the site. Tags you haven\'t given a colour get an automatic one. Pick a colour to change it; <b>Reset</b> goes back to the automatic colour. A tag added here is also suggested in the post editor, even before a post uses it.' },
];

// ---------- Theme switcher (themes/*/theme.toml with cms = true)
routes.theme = async () => {
  const { active, themes, git, notThemes = [] } = await api('GET', '/api/themes');
  const body = pageShell({
    title: 'Theme',
    intro: `Choose the look of the whole site. Switching changes only the <code>theme</code> setting in ${cfgCode()}; your content and settings stay the same. ` +
      'The preview reloads by itself; run <b>Build</b> and publish to put it live. ' +
      'Under <b>Installed themes</b>, those with <code>cms = true</code> in their <code>theme.toml</code> come first; the other folders in <code>themes/</code> are below them. Another theme may need different Theme settings.',
  });
  // cms = true themes first; when some have it, the others are listed separately below them
  const main = themes.some(t => t.cms) ? themes.filter(t => t.cms || t.id === active) : themes;
  const others = themes.filter(t => !main.includes(t));
  const card = t => {
    const isActive = t.id === active;
    return h('div', { class: 'card theme-card' + (isActive ? ' active' : '') },
      t.swatches.length > 0 && h('div', { class: 'theme-swatches' }, t.swatches.map(c => h('span', { style: `background:${c}`, title: c }))),
      h('h2', {}, t.name, ' ', isActive && h('span', { class: 'pill live' }, 'Active')),
      h('p', { class: 'muted' }, t.description),
      h('p', { class: 'muted' }, h('code', {}, 'themes/' + t.id)),
      isActive
        ? h('button', { class: 'btn', disabled: true }, 'In use')
        : h('button', { class: 'btn primary', onclick: async e => {
            e.target.disabled = true;
            try { await api('PUT', '/api/theme', { name: t.id }); toast(`${t.name} is now active`); routes.theme(); }
            catch (err) { fail(err); e.target.disabled = false; }
          } }, 'Activate'));
  };
  // Add a theme on top, then every installed theme (append() would show false / a list as text: flatten and filter)
  body.append(...[addThemeCard(git),
    h('h2', { class: 'section-title' }, 'Installed themes'),
    !themes.length && h('div', { class: 'card' }, h('p', {}, 'No themes found in ', h('code', {}, 'themes/'), '. Add one above.'),
      h('p', { class: 'muted' }, 'Themes added as Hugo Modules (module.imports in the config) are not switched here; change them in ', h('a', { href: '#/advanced?file=config' }, 'Raw files'), '.')),
    main.length > 0 && h('div', { class: 'grid cols-2' }, main.map(card)),
    others.length > 0 && [h('h3', { style: 'margin:8px 0 4px' }, 'Other themes in themes/'),
      h('p', { class: 'muted small', style: 'margin:0 0 12px' }, 'These have no ', h('code', {}, 'cms = true'), ' in their theme.toml. They can be activated all the same.'),
      h('div', { class: 'grid cols-2' }, others.map(card))],
    // Folders in themes/ that are not a theme (a project of Hugo Modules, an empty folder…): can't be activated
    notThemes.length > 0 && h('div', { class: 'card note-warn', style: 'margin-top:12px' },
      h('b', {}, 'Not recognised as a theme'),
      h('p', { class: 'small', style: 'margin:4px 0 8px' }, 'These folders in themes/ have no theme.toml, layouts/ folder or Hugo config, so they can’t be activated. ',
        'Projects of Hugo Modules (like HugoBlox kit) are used through module.imports in the config instead. Remove a folder you added by mistake.'),
      h('ul', { style: 'margin:0;padding-left:18px' }, notThemes.map(n => h('li', { style: 'margin:4px 0' },
        h('code', {}, 'themes/' + n), ' ',
        h('button', { class: 'btn small danger', onclick: async e => {
          if (!confirm(`Remove themes/${n}?

A Git submodule is removed from the site (also from .gitmodules); a plain folder goes to HugoDesk's trash.`)) return;
          e.target.disabled = true;
          try { const r = await api('POST', '/api/themes/remove', { name: n }); toast(r.how === 'submodule' ? `themes/${n} removed (Git submodule)` : `themes/${n} moved to the trash`); routes.theme(); }
          catch (err) { fail(err); e.target.disabled = false; }
        } }, 'Remove')))))].flat().filter(Boolean));
  const pal = await paletteSection().catch(() => null);
  if (pal) body.append(pal);
};

/** Theme screen: add a theme from a Git link, a ZIP (link or file) or a folder on this PC. */
function addThemeCard(siteHasGit) {
  let source = 'git', folder = '', zipFile = null, nameTouched = false;
  const nameFrom = s => String(s || '').trim().replace(/[?#].*$/, '').replace(/[\\/]+$/, '')
    .replace(/^.*github\.com\/[^/]+\/([^/]+)\/(?:archive|zipball)\b.*$/i, '$1')
    .split(/[\\/:]/).pop().replace(/\.(git|zip)$/i, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 64);
  const name = h('input', { placeholder: 'e.g. PaperMod', oninput: () => { nameTouched = !!name.value; } });
  const suggest = s => { if (!nameTouched) name.value = nameFrom(s); };
  const url = h('input', { type: 'url', placeholder: 'https://github.com/adityatelange/hugo-PaperMod', oninput: () => suggest(url.value) });
  const submodule = h('input', { type: 'checkbox', checked: siteHasGit });
  const fileInput = h('input', { type: 'file', accept: '.zip,application/zip', hidden: true, onchange: () => {
    zipFile = fileInput.files[0] || null; fileLabel.textContent = zipFile ? zipFile.name : 'No file chosen'; if (zipFile) suggest(zipFile.name);
  } });
  const fileLabel = h('span', { class: 'muted' }, 'No file chosen');
  const folderLabel = h('code', {}, 'No folder chosen');
  const result = h('div');
  const panel = h('div');
  const draw = () => {
    tabs.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('active', b.dataset.src === source));
    const nameField = h('div', { class: 'field' }, h('label', {}, 'Folder name in themes/'), name,
      h('div', { class: 'help' }, 'Filled in from the link or folder; this is the name you activate it by.'));
    submodule.disabled = !siteHasGit;
    if (source === 'git') panel.replaceChildren(
      h('div', { class: 'grid cols-2' },
        h('div', { class: 'field' }, h('label', {}, 'Link to the theme\'s repository'), url,
          h('div', { class: 'help', html: 'The https:// link on GitHub, GitLab… Find themes at <a href="https://themes.gohugo.io/" target="_blank">themes.gohugo.io</a>.' })),
        nameField),
      // A submodule only makes sense for a site in a Git repository
      h('div', { class: 'field' },
        h('label', { class: 'switch' }, submodule, 'Add as a Git submodule'),
        h('div', { class: 'help' }, siteHasGit
          ? 'Recommended for sites in Git (how Hugo\'s docs add themes): the theme stays linked to its repository and can be updated with git. Off: the theme\'s files are copied into your site.'
          : 'Your site is not a Git repository, so the theme\'s files are copied into themes/.')));
    if (source === 'zip') panel.replaceChildren(h('div', { class: 'grid cols-2' },
      h('div', { class: 'field' }, h('label', {}, 'ZIP file'),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn small', onclick: () => fileInput.click() }, 'Choose ZIP…'), fileLabel, fileInput),
        h('div', { class: 'help' }, 'Or paste a link to a ZIP below (GitHub repository links work too).'),
        h('div', { style: 'margin-top:6px' }, url)),
      nameField));
    if (source === 'folder') panel.replaceChildren(h('div', { class: 'grid cols-2' },
      h('div', { class: 'field' }, h('label', {}, 'Folder on this PC'),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn small', onclick: async () => {
          try {
            const r = await api('POST', '/api/themes/browse');
            if (r.path) { folder = r.path; folderLabel.textContent = r.path; suggest(r.path); }
          } catch (e) { fail(e); }
        } }, 'Choose folder…'), folderLabel),
        h('div', { class: 'help' }, 'The theme\'s folder (with theme.toml or layouts/ in it). It is copied into themes/; a .git folder is left out.')),
      nameField));
  };
  const tabs = h('div', { class: 'seg', style: 'margin-bottom:12px' },
    [['git', 'Git link'], ['zip', 'ZIP file'], ['folder', 'Folder on this PC']].map(([id, label]) =>
      h('button', { type: 'button', class: 'seg-btn', 'data-src': id, onclick: () => { source = id; result.replaceChildren(); draw(); } }, label)));
  const add = h('button', { class: 'btn primary', onclick: async () => {
    add.disabled = true; add.textContent = 'Adding…';
    result.replaceChildren(h('p', { class: 'muted' }, source === 'git' ? 'Downloading the theme… (this can take a minute)' : 'Adding the theme…'));
    try {
      const r = source === 'zip' && zipFile && !url.value.trim()
        ? await api('POST', `/api/themes/upload?name=${encodeURIComponent(name.value.trim())}&file=${encodeURIComponent(zipFile.name)}`, zipFile, { raw: true })
        : await api('POST', '/api/themes/add', { source, url: url.value.trim(), folder, name: name.value.trim(), submodule: source === 'git' && submodule.checked });
      toast(`Theme added: themes/${r.name}`);
      await routes.theme();
      // Show what to know about it on the new screen, next to an Activate button
      const card = $('#add-theme-result');
      card?.replaceChildren(h('div', { class: 'card note-ok', style: 'margin:12px 0 0' },
        h('b', {}, `themes/${r.name} was added`),
        r.notes.length ? h('ul', {}, r.notes.map(n => h('li', {}, n))) : null,
        h('div', { class: 'row', style: 'margin-top:8px' },
          h('button', { class: 'btn primary', onclick: async () => {
            try { await api('PUT', '/api/theme', { name: r.name }); toast(`${r.name} is now active`); routes.theme(); } catch (err) { fail(err); }
          } }, `Activate ${r.name}`))));
      card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) {
      result.replaceChildren(h('p', { style: 'color:var(--danger)' }, e.message));
      add.disabled = false; add.textContent = 'Add theme';
    }
  } }, 'Add theme');
  draw();
  return h('div', { class: 'card' },
    h('h2', {}, 'Add a theme'),
    h('p', { class: 'muted' }, 'Put a new theme in ', h('code', {}, 'themes/'), '. Adding it doesn\'t change your site yet: activate it afterwards. Check the theme\'s README for settings it needs.'),
    tabs, panel, h('div', { class: 'row', style: 'margin-top:12px' }, add), result, h('div', { id: 'add-theme-result' }));
}

// ---------- Data files (sessions, events)
/**
 * A screen with a list from a data file (talks, events…). settings (optional): { title, intro, fields } with site
 * settings shown in a card above the list (e.g. the speaker profile links). Their keys are full config keys
 * ("params.speaking.sessionize"); only the ones that changed are saved, with minimal edits to the config file.
 * dated: false for a list without dates (e.g. tools): kept in its own order, with the description under each title.
 */
function dataView({ name, title, intro, listKey, fields, newItem, settings, dated = true }) {
  return async () => {
    const file = name + '.toml';
    const { data } = await api('GET', '/api/data?name=' + encodeURIComponent(file));
    let cfgVals = null, cfgStart = '';
    if (settings?.fields?.length) {
      const { config } = await api('GET', '/api/config');
      cfgVals = {};
      for (const f of settings.fields) { const v = getPath(config, f.key); if (v !== undefined) setPath(cfgVals, f.key, v); }
      cfgStart = JSON.stringify(settings.fields.map(f => getPath(cfgVals, f.key) ?? ''));
    }
    const body = pageShell({ title, intro, onSave: async () => {
      await api('PUT', '/api/data?name=' + encodeURIComponent(file), { data });
      if (!cfgVals) return;
      const now = settings.fields.map(f => getPath(cfgVals, f.key) ?? '');
      if (JSON.stringify(now) === cfgStart) return;
      const before = JSON.parse(cfgStart), values = {};
      settings.fields.forEach((f, i) => { if (JSON.stringify(now[i]) !== JSON.stringify(before[i])) values[f.key] = typeof now[i] === 'string' ? now[i].trim() || null : now[i]; });
      await api('PATCH', '/api/config/values', { values });
      cfgStart = JSON.stringify(now);
    } });
    if (cfgVals) body.append(h('div', { class: 'card' },
      settings.title && h('h2', {}, settings.title), settings.intro && h('p', { class: 'muted', html: settings.intro }),
      renderFields(settings.fields, cfgVals)));
    const today = new Date().toISOString().slice(0, 10);
    body.append(h('div', { class: 'card' }, renderFields([{
      key: listKey, type: 'list', searchable: true, addTop: dated, addLabel: 'Add ' + name.split('/').pop().replace(/s$/, ''),
      sortBy: dated ? (a, b) => String(b.date || '').localeCompare(String(a.date || '')) : undefined,
      itemTitle: s => s.title || '(untitled)',
      itemMeta: dated ? s => `${fmtDate(s.date)}${String(s.endDate || s.date) >= today ? ' · upcoming' : ''}`
        : s => { const d = String(s.description || ''); return d.length > 90 ? d.slice(0, 90) + '…' : d; },
      fields, newItem,
    }], data)));
  };
}

/** The speaker profile buttons on the Speaking page (Beacon: params.speaking; the Speaking add-on: params.hugodesk.speaking) */
const speakerProfileSettings = base => ({
  title: 'Speaker profiles',
  intro: 'Buttons at the top of the Speaking page that link to your speaker profiles. Leave a link empty to hide its button.',
  fields: [
    { key: base + '.sessionize', label: 'Sessionize profile', type: 'url', placeholder: 'https://sessionize.com/your-name' },
    { key: base + '.sessionizeLabel', label: 'Sessionize button text', placeholder: 'Sessionize profile' },
    { key: base + '.runEvents', label: 'run.events profile', type: 'url', placeholder: 'https://run.events/…' },
    { key: base + '.runEventsLabel', label: 'run.events button text', placeholder: 'run.events profile' },
  ],
});

routes.sessions = dataView({
  name: 'sessions', title: 'Speaking', listKey: 'sessions', settings: speakerProfileSettings('params.speaking'),
  intro: 'Talks shown on the Speaking page (<code>data/sessions.toml</code>). Sorted by date automatically; future dates appear under “Upcoming”.',
  newItem: () => ({ date: new Date().toISOString().slice(0, 10), title: '', event: '', type: 'Session' }),
  fields: [
    { key: 'date', label: 'Date', type: 'date' }, { key: 'endDate', label: 'End date (multi-day events)', type: 'date' },
    { key: 'title', label: 'Session title', wide: true },
    { key: 'event', label: 'Event' }, { key: 'eventUrl', label: 'Event website', type: 'url' },
    { key: 'location', label: 'Location', placeholder: 'Venue | City, Country' },
    { key: 'type', label: 'Type', type: 'suggest', options: ['Session', 'Talk', 'Lightning Talk', 'Workshop', 'Keynote', 'Panel', 'Podcast'] },
    { key: 'logo', label: 'Event logo', type: 'image', folder: 'images/events', wide: true },
    { key: 'abstract', label: 'Abstract', type: 'textarea' },
    { key: 'slides', label: 'Slides link', type: 'url' }, { key: 'recording', label: 'Recording link', type: 'url' }, { key: 'code', label: 'Code link', type: 'url' },
  ],
});

routes.events = dataView({
  name: 'events', title: 'Events', listKey: 'events',
  intro: 'Community events shown on the Events page (<code>data/events.toml</code>). Leave the logo empty to use the default from Settings.',
  newItem: () => ({ date: new Date().toISOString().slice(0, 10), title: '', type: 'Meetup' }),
  fields: [
    { key: 'date', label: 'Date', type: 'date' }, { key: 'endDate', label: 'End date (multi-day events)', type: 'date' },
    { key: 'title', label: 'Title', wide: true },
    { key: 'type', label: 'Type', type: 'suggest', options: ['Meetup', 'Community Day', 'Conference', 'Workshop', 'Webinar'] },
    { key: 'time', label: 'Time', placeholder: '18:00 – 21:30' },
    { key: 'location', label: 'Location', placeholder: 'Venue | City, Country' },
    { key: 'logo', label: 'Logo', type: 'image', folder: 'images/events' },
    { key: 'speakers', label: 'Speakers', type: 'tags' },
    { key: 'abstract', label: 'Abstract', type: 'textarea' },
    { key: 'register', label: 'Registration link (upcoming)', type: 'url' }, { key: 'url', label: 'Event page', type: 'url' },
    { key: 'recording', label: 'Recording (past)', type: 'url' }, { key: 'slides', label: 'Slides (past)', type: 'url' }, { key: 'photos', label: 'Photos (past)', type: 'url' },
  ],
});

// ---------- Media library
routes.media = async () => {
  const body = pageShell({ title: 'Media', intro: `Shared images live in <code>static/${HD.mediaFolder}/</code> and are used anywhere as <code>/${HD.mediaFolder}/folder/file.png</code>. ` +
    'Post and page images (screenshots, featured images, imported WordPress images) live in the post\'s own folder; upload those from the post editor.' });
  let tab = 'site';
  try { tab = localStorage.getItem('hugodesk-media-tab') || 'site'; } catch { /* storage off */ }
  const [media, bundles] = await Promise.all([api('GET', '/api/media'), api('GET', '/api/media/bundles')]);
  const bundleCount = bundles.groups.reduce((n, g) => n + g.files.length, 0);
  const tabs = h('div', { class: 'row', style: 'gap:6px;margin-bottom:14px' });
  const pane = h('div');
  const drawTabs = () => {
    tabs.replaceChildren(...[['site', `Site images (${media.files.length})`], ['bundles', `Post & page images (${bundleCount})`]].map(([k, label]) =>
      h('button', { class: 'btn small' + (tab === k ? ' primary' : ''), onclick: () => { tab = k; try { localStorage.setItem('hugodesk-media-tab', k); } catch { /* not remembered */ } drawTabs(); } }, label)));
    pane.replaceChildren(tab === 'bundles' ? bundlePane() : sitePane());
  };
  body.append(tabs, pane);

  // ---- static/<media folder>
  function sitePane() {
    let folder = HD.mediaFolder;
    const grid = h('div', { class: 'media-grid' });
    const newFolder = h('input', { placeholder: 'or new subfolder, e.g. posts', style: 'max-width:240px' });
    const draw = () => grid.replaceChildren(...media.files.filter(m => folder === HD.mediaFolder || m.url.startsWith('/' + folder + '/')).map(m =>
      h('div', { class: 'media-tile' },
        h('img', { src: '/site-static' + m.url, alt: '', loading: 'lazy' }),
        h('div', { class: 'meta' }, m.url, h('div', { class: 'muted' }, fmtSize(m.size))),
        h('div', { class: 'actions' },
          h('button', { class: 'btn small', onclick: () => navigator.clipboard.writeText(m.url).then(() => toast('Copied ' + m.url)) }, 'Copy path'),
          h('button', { class: 'btn small danger', onclick: async () => {
            if (!confirm(`Delete ${m.url}? It is moved to the HugoDesk trash folder.\nPages still pointing to it will show a broken image.`)) return;
            try { await api('POST', '/api/media/delete', { url: m.url }); routes.media(); } catch (e) { fail(e); }
          } }, 'Delete')))));
    draw();
    return h('div', { class: 'card' },
      h('div', { class: 'row', style: 'margin-bottom:12px' },
        h('select', { style: 'max-width:260px', onchange: e => { folder = e.target.value; draw(); } }, media.folders.map(f => h('option', { value: f }, f === HD.mediaFolder ? 'All images' : 'static/' + f))),
        newFolder),
      dropzone(async files => {
        const nf = newFolder.value.trim().replace(/^\/+|\/+$/g, '');
        const target = nf ? HD.mediaFolder + '/' + nf.replace(new RegExp('^' + HD.mediaFolder + '/?'), '') : folder;
        try { await uploadFiles(files, { folder: target }); toast(`Uploaded ${files.length} file(s)`); routes.media(); } catch (e) { fail(e); }
      }, 'Drop images here or click to upload into the selected folder'),
      h('div', { style: 'height:16px' }), grid);
  }

  // ---- images next to posts and pages, grouped per post
  function bundlePane() {
    let q = '', show = 'all', limit = 15;
    const list = h('div');
    const info = h('span', { class: 'muted' });
    const unusedTotal = bundles.groups.reduce((n, g) => n + g.files.filter(x => !x.used).length, 0);
    const matches = () => bundles.groups.map(g => ({
      ...g, files: g.files.filter(x => (show === 'all' || !x.used) && (!q || (g.title + ' ' + x.name).toLowerCase().includes(q))),
    })).filter(g => g.files.length);
    function draw() {
      const groups = matches();
      const n = groups.reduce((t, g) => t + g.files.length, 0);
      info.textContent = `${n} image${n === 1 ? '' : 's'} in ${groups.length} post${groups.length === 1 ? '' : 's'}/page${groups.length === 1 ? '' : 's'}`;
      list.replaceChildren(...groups.slice(0, limit).map(g => {
        const dir = g.path.replace(/\/?_?index\.md$/, '');
        const size = g.files.reduce((t, x) => t + x.size, 0);
        return h('div', { class: 'card media-group' },
          h('div', { class: 'row', style: 'margin-bottom:10px;gap:8px;align-items:baseline' },
            h('a', { class: 'title-link', href: editHref({ path: g.path, kind: g.kind }) }, g.title),
            g.kind === 'page' ? h('span', { class: 'pill' }, 'Page') : g.draft ? h('span', { class: 'pill draft' }, 'Draft') : null,
            h('span', { class: 'muted small' }, `${g.date ? fmtDate(g.date) + ' · ' : ''}${g.files.length} image${g.files.length === 1 ? '' : 's'} · ${fmtSize(size)} · content/${dir}/`),
            h('span', { style: 'flex:1' }),
            h('a', { class: 'btn small', href: editHref({ path: g.path, kind: g.kind }) }, 'Edit')),
          h('div', { class: 'media-grid' }, g.files.map(x =>
            h('div', { class: 'media-tile' },
              h('img', { src: '/site-content/' + x.rel.split('/').map(encodeURIComponent).join('/'), alt: '', loading: 'lazy' }),
              h('div', { class: 'meta' }, x.name, h('div', { class: 'muted' }, fmtSize(x.size), ' ', x.used ? '' : h('span', { class: 'pill draft', title: 'The post does not mention this file' }, 'Not used'))),
              h('div', { class: 'actions' },
                h('button', { class: 'btn small danger', onclick: async () => {
                  if (!confirm(`Delete ${x.name} from "${g.title}"? It is moved to the HugoDesk trash folder.${x.used ? '\nThe post still uses it and will show a broken image.' : ''}`)) return;
                  try {
                    await api('POST', '/api/media/delete', { content: x.rel });
                    const grp = bundles.groups.find(y => y.path === g.path);
                    grp.files = grp.files.filter(y => y.rel !== x.rel);
                    toast('Moved to the trash: ' + x.name); draw();
                  } catch (e) { fail(e); }
                } }, 'Delete'))))));
      }), groups.length > limit ? h('div', { class: 'row', style: 'justify-content:center' },
        h('button', { class: 'btn', onclick: () => { limit += 15; draw(); } }, `Show more (${groups.length - limit} more)`)) : '');
    }
    draw();
    return h('div', {},
      h('div', { class: 'card' },
        h('div', { class: 'list-tools', style: 'margin:0' },
          h('input', { type: 'search', placeholder: 'Search post or file name…', oninput: e => { q = e.target.value.toLowerCase(); limit = 15; draw(); } }),
          h('select', { style: 'max-width:220px', onchange: e => { show = e.target.value; limit = 15; draw(); } },
            h('option', { value: 'all' }, 'All images'), h('option', { value: 'unused' }, `Not used in their post (${unusedTotal})`)),
          info),
        h('p', { class: 'help', style: 'margin:10px 0 0' }, 'To add images to a post, open it and use Insert image: they are stored in its folder and made smaller automatically. ',
          '"Not used" means the post\'s text and settings don\'t mention the file, so it can usually be deleted.')),
      list);
  }
  drawTabs();
};

// ---------- WordPress import (wordpress.js does the work)
routes.wordpress = async () => {
  const body = pageShell({
    title: 'WordPress import',
    intro: `Copies posts and pages from your WordPress site: posts into <code>content/${postSection()}/</code>, pages into <code>content/&lt;page&gt;/</code>. ` +
      'Text, headings, links, code, tables, images and attachments (saved in each post\'s or page\'s own folder), publish date, categories and tags. ' +
      'Everything keeps its old address; when a post\'s address would change, the old one is added as a redirect. ' +
      'Nothing goes live until you build and commit. Existing posts and pages are never changed unless you ask.',
  });
  // The site address and username are remembered in this browser; the password never is
  const remember = (k, v) => { try { localStorage.setItem('wp-' + k, v); } catch { /* storage off */ } };
  const recall = k => { try { return localStorage.getItem('wp-' + k) || ''; } catch { return ''; } };

  const site = h('input', { type: 'url', placeholder: 'https://www.my-old-blog.be', value: recall('site') });
  const user = h('input', { placeholder: 'WordPress username', autocomplete: 'off', value: recall('user') });
  const pass = h('input', { type: 'password', placeholder: 'xxxx xxxx xxxx xxxx xxxx xxxx', autocomplete: 'new-password' });
  const scanBtn = h('button', { class: 'btn primary', type: 'submit' }, 'Load posts & pages');
  const field = (label, control, help) => h('div', { class: 'field' + (help ? ' wide' : '') }, h('label', {}, label), control, help && h('div', { class: 'help', html: help }));
  const step2 = h('div'), step3 = h('div'), step4 = h('div'), jobBox = h('div');
  const creds = () => ({ site: site.value.trim(), user: user.value.trim(), appPassword: pass.value });

  body.append(
    h('form', { class: 'card', onsubmit: async e => { e.preventDefault(); await scan(); } },
      h('h2', {}, '1. Connect to WordPress'),
      h('div', { class: 'fields' },
        field('WordPress site address', site, 'The address of your blog. The importer reads it through the WordPress REST API (<code>/wp-json/</code>), which is on by default.'),
        h('details', { class: 'field wide' },
          h('summary', {}, 'Also import drafts, scheduled and private posts and pages (optional login)'),
          h('p', { class: 'help' }, 'Without a login only published posts and pages are imported. To include the rest, create an Application Password in WordPress: ',
            h('b', {}, 'Users › Profile › Application Passwords'), '. It is only used for this import and is not saved.'),
          h('div', { class: 'fields' }, field('Username', user), field('Application password', pass)))),
      h('div', { class: 'row', style: 'margin-top:12px' }, scanBtn)),
    step2, step3, step4, jobBox);

  let scanData = null;
  async function scan() {
    scanBtn.disabled = true; scanBtn.textContent = 'Loading…';
    try {
      scanData = await api('POST', '/api/wp/scan', creds());
      remember('site', site.value.trim()); if (user.value.trim()) remember('user', user.value.trim());
      drawSelection(); drawTerms(); drawOptions();
      toast(`Found ${scanData.posts.length} posts and ${scanData.pages.length} pages on ${scanData.site.name || site.value}`);
    } catch (e) { fail(e); }
    finally { scanBtn.disabled = false; scanBtn.textContent = 'Load posts & pages'; }
  }

  // ---- 2. choose posts and pages (two tabs, each with its own selection)
  const selected = new Set(), selectedPages = new Set();
  let listTab = 'posts';
  function drawSelection() {
    selected.clear(); selectedPages.clear();
    scanData.posts.forEach(p => { if (!p.exists) selected.add(p.id); });
    // The old front page isn't selected by default: the Hugo site has its own home page
    scanData.pages.forEach(p => { if (!p.exists && !p.front) selectedPages.add(p.id); });
    if (!scanData.posts.length && scanData.pages.length) listTab = 'pages';
    let q = '';
    const count = h('span', { class: 'muted' });
    const tbody = h('tbody'), thead = h('thead');
    const intro = h('div');
    const tabBar = h('div', { class: 'row', style: 'gap:6px;margin-bottom:12px' });
    const items = () => listTab === 'pages' ? scanData.pages : scanData.posts;
    const sel = () => listTab === 'pages' ? selectedPages : selected;
    const all = h('input', { type: 'checkbox', title: 'Select all shown', onchange: e => { visible().forEach(p => e.target.checked ? sel().add(p.id) : sel().delete(p.id)); draw(); } });
    const visible = () => items().filter(p => !q || (p.title + ' ' + p.oldUrl).toLowerCase().includes(q));
    const statusPillWp = p => p.status === 'publish' ? h('span', { class: 'pill live' }, 'Published')
      : p.status === 'future' ? h('span', { class: 'pill scheduled' }, 'Scheduled') : h('span', { class: 'pill draft' }, p.status[0].toUpperCase() + p.status.slice(1));
    const address = p => listTab === 'pages'
      ? (p.front ? `${p.oldUrl}  →  ${p.newUrl}  (was the front page)` : `${p.newUrl}  (same address)`)
      : p.sameUrl ? `${p.newUrl}  (same address)` : `${p.oldUrl}  →  ${p.newUrl}  (old address redirects)`;
    const depth = p => { let d = 0, cur = p; while (cur?.parent && d < 5) { cur = scanData.pages.find(x => x.id === cur.parent); d++; } return d; };
    function draw() {
      const pages = listTab === 'pages';
      tabBar.replaceChildren(...[['posts', `Posts (${scanData.posts.length})`], ['pages', `Pages (${scanData.pages.length})`]].map(([k, label]) =>
        h('button', { class: 'btn small' + (listTab === k ? ' primary' : ''), onclick: () => { listTab = k; draw(); } }, label)));
      intro.replaceChildren(pages
        ? h('p', { class: 'muted' }, 'Each page becomes ', h('code', {}, 'content/<page>/index.md'), ' with its images next to it, and keeps its old address (also sub-pages like ',
          h('code', {}, '/services/intune/'), '). Pages that already exist on the Hugo site, and the old front page, are not selected.')
        : h('p', { class: 'muted' }, 'Posts that already exist on the Hugo site are not selected, so your earlier work is kept. Select them and tick "Replace" below to import them again.'));
      thead.replaceChildren(h('tr', {}, h('th', {}, all), h('th', {}, pages ? 'Page and address' : 'Post and address'), h('th', {}, 'Status'), h('th', {}, pages ? '' : 'Date'), h('th', {}, 'Hugo')));
      tbody.replaceChildren(...visible().map(p => h('tr', {},
        h('td', {}, h('input', { type: 'checkbox', checked: sel().has(p.id), onchange: e => { e.target.checked ? sel().add(p.id) : sel().delete(p.id); updateCount(); } })),
        h('td', {}, h('div', { style: pages && !q ? `padding-left:${depth(p) * 18}px` : '' }, pages && p.parent ? '↳ ' : '', p.title),
          h('div', { class: 'muted small mono' }, address(p))),
        h('td', {}, statusPillWp(p)),
        h('td', { class: 'muted', style: 'white-space:nowrap' }, pages ? '' : fmtDate(p.date)),
        h('td', {}, p.exists ? h('span', { class: 'pill draft', title: 'content/' + p.exists }, 'Already on site') : h('span', { class: 'muted small' }, 'New')))));
      all.checked = visible().length > 0 && visible().every(p => sel().has(p.id));
      updateCount();
    }
    const updateCount = () => {
      count.textContent = `${sel().size} of ${items().length} ${listTab} selected` + (listTab === 'pages' ? ` · ${selected.size} posts` : ` · ${selectedPages.size} pages`);
      drawOptions();
    };
    step2.replaceChildren(h('div', { class: 'card' },
      h('h2', {}, `2. Choose posts and pages${scanData.site.authenticated ? ' (including drafts)' : ''}`),
      tabBar, intro,
      h('p', { class: 'muted' }, 'SEO plugin: ', h('b', {}, scanData.site.seoPlugin || 'none detected'),
        scanData.site.seoPlugin ? ' — its settings are imported too (see step 4).' : ' — SEO settings are read from each post\'s page.'),
      h('div', { class: 'list-tools' }, h('input', { type: 'search', placeholder: 'Search…', oninput: e => { q = e.target.value.toLowerCase(); draw(); } }), count),
      h('table', {}, thead, tbody)));
    draw();
  }

  // ---- 3. categories & tags
  const termMap = {};
  let catsAsTags = true;
  async function drawTerms() {
    const existing = (await api('GET', '/api/tags')).tags;
    const known = new Set(existing.map(tagSlug));
    for (const t of scanData.terms) termMap[t.key] = t.target;
    const listId = 'wp-tag-options';
    const tbody = h('tbody');
    const badge = v => !v.trim() ? h('span', { class: 'pill' }, 'Skipped') : known.has(tagSlug(v)) ? h('span', { class: 'pill live' }, 'Existing tag') : h('span', { class: 'pill scheduled' }, 'New tag');
    const draw = () => tbody.replaceChildren(...scanData.terms.map(t => {
      const off = t.taxonomy === 'category' && !catsAsTags;
      const cell = h('td', {}, badge(off ? '' : termMap[t.key]));
      return h('tr', { style: off ? 'opacity:.5' : '' },
        h('td', { class: 'muted' }, t.taxonomy === 'category' ? 'Category' : 'Tag'),
        h('td', {}, t.name),
        h('td', { class: 'muted' }, t.posts),
        h('td', {}, h('input', { list: listId, value: termMap[t.key], disabled: off, placeholder: '(skip)', oninput: e => { termMap[t.key] = e.target.value; cell.replaceChildren(badge(e.target.value)); } })),
        cell);
    }));
    step3.replaceChildren(h('div', { class: 'card' },
      h('h2', {}, '3. Categories & tags'),
      h('p', { class: 'muted' }, 'This site groups posts by tags only, so WordPress categories become tags too. Each one is matched to an existing tag where possible ',
        '(same name, ignoring capitals). Change the name to merge it into another tag, or clear it to leave it out. New tags appear on the site automatically; ',
        'give them a colour under ', h('a', { href: '#/settings' }, 'Settings › Tag colours'), '.'),
      h('label', { class: 'switch', style: 'margin-bottom:10px' }, h('input', { type: 'checkbox', checked: catsAsTags, onchange: e => { catsAsTags = e.target.checked; draw(); } }), 'Turn WordPress categories into tags'),
      scanData.terms.length
        ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Type'), h('th', {}, 'WordPress name'), h('th', {}, 'Posts'), h('th', {}, 'Tag on this site'), h('th'))), tbody)
        : h('p', { class: 'muted' }, 'The selected posts have no categories or tags.'),
      h('datalist', { id: listId }, existing.map(t => h('option', { value: t })))));
    draw();
  }

  // ---- 4. options + run
  const opts = { drafts: false, overwrite: false, external: true, seo: true, webp: true, pageMenu: '' };
  let menuNames = null;
  function drawOptions() {
    if (!scanData) return;
    const n = selected.size, np = selectedPages.size;
    if (!menuNames) { menuNames = []; api('GET', '/api/wp/menus').then(r => { menuNames = r.menus; drawOptions(); }).catch(() => {}); }
    const what = [n && `${n} post${n === 1 ? '' : 's'}`, np && `${np} page${np === 1 ? '' : 's'}`].filter(Boolean).join(' and ');
    const menuSelect = h('select', { style: 'max-width:260px', onchange: e => (opts.pageMenu = e.target.value) },
      h('option', { value: '' }, 'Don\'t add to a menu'),
      [...new Set(['main', ...menuNames])].map(m => h('option', { value: m, selected: opts.pageMenu === m }, `Add to the "${m}" menu`)));
    const opt = (key, label, help) => h('div', { class: 'field wide' },
      h('label', { class: 'switch' }, h('input', { type: 'checkbox', checked: opts[key], onchange: e => (opts[key] = e.target.checked) }), label), h('div', { class: 'help' }, help));
    step4.replaceChildren(h('div', { class: 'card' },
      h('h2', {}, '4. Import'),
      h('div', { class: 'fields' },
        opt('drafts', 'Import everything as a draft', 'Drafts only show in the preview, so you can check each post or page before it goes live. Otherwise published WordPress posts and pages are published here too.'),
        opt('overwrite', 'Replace posts and pages that already exist', 'The current version is moved to the trash folder in the HugoDesk folder first.'),
        ...(np ? [h('div', { class: 'field wide' }, h('label', {}, 'Menu for the imported pages'), menuSelect,
          h('div', { class: 'help' }, 'Adds the imported top-level pages (not sub-pages) at the end of that menu, in their WordPress order. Pages already in the menu are not added twice. You can rearrange them under Menus.'))] : []),
        opt('external', 'Also download images hosted on other websites', 'Images from your own WordPress site are always downloaded.'),
        opt('webp', 'Store images as WebP (much smaller)',
          'Screenshots and photos are saved as WebP quality 90: they look the same, but take about 60% less space, so commits and pushes are smaller. ' +
          'The website makes its own copies anyway. Images are also limited to 2400px wide and camera data (EXIF, GPS) is removed. Off: only those two steps.'),
        opt('seo', 'Import SEO settings',
          `SEO title, meta description, focus keyphrase, social media image, canonical URL, "hide from Google" and the last-updated date. ` +
          `Read from ${scanData.site.seoPlugin ? scanData.site.seoPlugin + ' and ' : ''}each post's live page, so it works with any SEO plugin. ` +
          'The focus keyphrase is only found when the SEO plugin makes it public (often it does not); you can add it later in the SEO box of each post.')),
      h('div', { class: 'row', style: 'margin-top:12px' },
        h('button', { class: 'btn primary', disabled: !n && !np, onclick: start }, what ? `Import ${what}` : 'Select posts or pages to import'))));
  }

  async function start(e) {
    const ids = scanData.posts.filter(p => selected.has(p.id)).map(p => p.id);
    const pageIds = scanData.pages.filter(p => selectedPages.has(p.id)).map(p => p.id);
    const map = Object.fromEntries(Object.entries(termMap).map(([k, v]) => [k, k.startsWith('category:') && !catsAsTags ? '' : v]));
    const parts = [ids.length && `${ids.length} post(s) into content/${postSection()}/`, pageIds.length && `${pageIds.length} page(s) into content/`].filter(Boolean);
    if (!confirm(`Import ${parts.join(' and ')}?`)) return;
    e.target.disabled = true;
    try {
      await api('POST', '/api/wp/import', { ...creds(), ids, pageIds, termMap: map, ...opts });
      state.content = null;
      watchJob();
    } catch (err) { fail(err); e.target.disabled = false; }
  }

  // ---- progress (also picks up an import that is still running when you come back to this page)
  function watchJob() {
    const bar = h('progress', { max: 1, value: 0, style: 'width:100%;height:10px' });
    const label = h('p', { class: 'muted' }, 'Starting…');
    const log = h('pre', { class: 'log', style: 'max-height:360px' });
    const results = h('div');
    const stop = h('button', { class: 'btn small danger', onclick: () => api('POST', '/api/wp/cancel').then(() => toast('Stopping after the current item…')).catch(fail) }, 'Stop');
    jobBox.replaceChildren(h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', { style: 'margin:0' }, 'Import progress'), h('span', { class: 'spacer', style: 'flex:1' }), stop), bar, label, log, results));
    jobBox.scrollIntoView({ behavior: 'smooth' });
    const tick = async () => {
      if (!location.hash.startsWith('#/wordpress') || !jobBox.isConnected) return;
      let job;
      try { ({ job } = await api('GET', '/api/wp/job')); } catch (e) { fail(e); return; }
      if (!job) return;
      bar.max = job.total || 1; bar.value = job.done;
      label.textContent = job.running ? `Importing ${job.done + 1} of ${job.total}…` : `Done: ${job.results.filter(r => r.status === 'created').length} imported, ` +
        `${job.results.filter(r => r.status === 'skipped').length} skipped, ${job.results.filter(r => r.status === 'failed').length} failed.`;
      const atBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 20;
      log.textContent = job.log.join('\n');
      if (atBottom) log.scrollTop = log.scrollHeight;
      if (job.running) { setTimeout(tick, 1000); return; }
      stop.remove();
      state.content = null;
      const created = job.results.filter(r => r.status === 'created');
      results.replaceChildren(created.length ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Imported'), h('th', {}, 'Tags'), h('th', {}, 'SEO imported'), h('th', {}, 'Notes'), h('th'))),
        h('tbody', {}, created.map(r => h('tr', {},
          h('td', {}, h('a', { class: 'title-link', href: editHref({ path: r.path, kind: r.kind || 'post' }) }, r.title), h('div', { class: 'muted small mono' }, r.url)),
          h('td', {}, r.kind === 'page' ? h('span', { class: 'pill' }, 'Page') : r.tags.map(t => h('span', { class: 'minitag' }, '#' + t))),
          h('td', { class: 'muted small' }, r.seo?.length ? r.seo.join(', ') : '—'),
          h('td', { class: 'muted small' }, r.warnings.length ? `${r.warnings.length} note(s), see the log` : ''),
          h('td', { style: 'text-align:right;white-space:nowrap' }, viewOnSite(r.url), ' ', h('a', { class: 'btn small', href: editHref({ path: r.path, kind: r.kind || 'post' }) }, 'Edit')))))) : null);
      if (scanData) { scanData = await api('POST', '/api/wp/scan', creds()).catch(() => scanData); drawSelection(); }
    };
    tick();
  }
  const { job } = await api('GET', '/api/wp/job').catch(() => ({ job: null }));
  if (job) watchJob();
};

// ---------- Backup & restore (backup.js does the work)
routes.backup = async () => {
  const body = pageShell({
    title: 'Backup & restore',
    intro: 'Saves the whole website folder (posts with their images, pages, settings, data, themes, layouts…) as one <code>.zip</code>, ' +
      'in a folder on this PC and/or in Azure Blob Storage. Restoring puts the website back exactly as it was in that backup.',
  });
  let { settings, site } = await api('GET', '/api/backup/settings');
  const azureReady = () => settings.azure.mode === 'connection' ? settings.azure.hasConnectionString : settings.azure.hasSasUrl;
  const fmtWhen = s => { const d = new Date(s); return isNaN(d) ? s : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); };
  const field = (label, control, help, wide = true) => h('div', { class: 'field' + (wide ? ' wide' : '') }, h('label', {}, label), control, help && h('div', { class: 'help', html: help }));

  const nowCard = h('div'), listCard = h('div'), jobBox = h('div'), settingsCard = h('div');
  // "Last backup was on …": filled in by drawList from the newest backup, local or in Azure
  const lastLine = h('p', { class: 'muted' }, 'Last backup: checking…');
  function drawLast(local, azure) {
    const all = [...local.map(b => ({ ...b, where: 'local' })), ...azure.map(b => ({ ...b, where: 'azure' }))]
      .filter(b => b.created && !isNaN(new Date(b.created)));
    if (!all.length) return lastLine.replaceChildren('No backups yet.');
    const t = b => new Date(b.created).getTime();
    const newest = all.reduce((a, b) => t(b) > t(a) ? b : a);
    // The same backup saved to both places (same name) counts as one
    const where = new Set(all.filter(b => b.name === newest.name).map(b => b.where));
    const label = [where.has('local') && 'Local folder', where.has('azure') && 'Azure Storage'].filter(Boolean).join(' and ');
    lastLine.replaceChildren('Last backup was on ', h('strong', {}, fmtWhen(newest.created)), ' (', label, ').');
  }
  body.append(nowCard, jobBox, listCard, settingsCard);

  // ---- 1. back up now
  function drawNow() {
    const local = h('input', { type: 'checkbox', checked: true });
    const azure = h('input', { type: 'checkbox', checked: azureReady(), disabled: !azureReady() });
    const what = [settings.include.git && 'Git history', settings.include.public && 'the built public/ folder'].filter(Boolean);
    nowCard.replaceChildren(h('div', { class: 'card' },
      h('h2', {}, 'Back up now'),
      lastLine,
      h('p', { class: 'muted' }, `Website folder: `, h('code', {}, site), '. ',
        what.length ? `Includes ${what.join(' and ')}.` : 'Without Git history and the built public/ folder (both can be recreated); change this under Settings below.'),
      h('div', { class: 'row' },
        h('label', { class: 'switch' }, local, 'Local folder'),
        h('label', { class: 'switch', title: azureReady() ? '' : 'Set up Azure Storage under Settings below first' }, azure, 'Azure Storage', !azureReady() && h('span', { class: 'muted small' }, ' (not set up)')),
        h('button', { class: 'btn primary', onclick: async e => {
          const targets = [local.checked && 'local', azure.checked && 'azure'].filter(Boolean);
          if (!targets.length) return toast('Choose at least one place to save the backup', 'error');
          e.target.disabled = true;
          try { await api('POST', '/api/backup/run', { targets }); watchJob(); }
          catch (err) { fail(err); } finally { e.target.disabled = false; }
        } }, 'Back up now'))));
  }

  // ---- 2. existing backups
  async function drawList() {
    listCard.replaceChildren(h('div', { class: 'card' }, h('h2', {}, 'Backups'), h('p', { class: 'muted' }, 'Loading…')));
    let data;
    try { data = await api('GET', '/api/backup/list' + (azureReady() ? '?azure=1' : '')); }
    catch (e) { fail(e); lastLine.replaceChildren('Last backup: unknown (the list of backups could not be loaded).'); return; }
    drawLast(data.local || [], data.azure || []);
    const table = (items, where) => !items.length ? h('p', { class: 'muted' }, 'No backups yet.') :
      h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Made on'), h('th', {}, 'Size'), h('th', {}, 'Files'), h('th', {}, 'Contains'), h('th'))),
        h('tbody', {}, items.map(b => h('tr', {},
          h('td', {}, h('div', {}, fmtWhen(b.created)), h('div', { class: 'muted small mono' }, b.name)),
          h('td', { class: 'muted', style: 'white-space:nowrap' }, fmtSize(b.size)),
          h('td', { class: 'muted' }, b.files ?? '?'),
          h('td', {}, /-before-restore\.zip$/.test(b.name) && h('span', { class: 'pill scheduled', title: 'Made automatically just before a restore' }, 'Before restore'), ' ',
            b.includesGit && h('span', { class: 'minitag' }, 'Git'), b.includesPublic && h('span', { class: 'minitag' }, 'public/'),
            b.valid === false && h('span', { class: 'pill draft' }, 'Not readable')),
          h('td', { style: 'text-align:right;white-space:nowrap' },
            h('button', { class: 'btn small', disabled: b.valid === false, onclick: () => restore(b, where) }, 'Restore'), ' ',
            h('button', { class: 'btn small danger', onclick: async () => {
              if (!confirm(`Delete the backup from ${fmtWhen(b.created)}${where === 'azure' ? ' from Azure Storage' : ''}?\n\nThis cannot be undone.`)) return;
              try { await api('POST', '/api/backup/delete', { name: b.name, where }); toast('Backup deleted'); drawList(); } catch (e) { fail(e); }
            } }, 'Delete'))))));
    listCard.replaceChildren(h('div', { class: 'card' },
      h('div', { class: 'row' }, h('h2', { style: 'margin:0' }, 'Backups'), h('span', { style: 'flex:1' }),
        h('button', { class: 'btn small ghost', onclick: drawList }, 'Refresh')),
      h('h3', {}, 'Local folder'), h('p', { class: 'muted small mono' }, data.folder),
      table(data.local, 'local'),
      h('h3', { style: 'margin-top:20px' }, 'Azure Storage'),
      !azureReady() ? h('p', { class: 'muted' }, 'Not set up. Add a container under Settings below.')
        : data.azureError ? h('p', { style: 'color:var(--danger)' }, data.azureError)
        : [h('p', { class: 'muted small mono' }, settings.azure.mode === 'connection'
            ? `${settings.azure.account} / ${settings.azure.container}${settings.azure.prefix ? '/' + settings.azure.prefix : ''}`
            : settings.azure.sasTarget + (settings.azure.prefix ? '/' + settings.azure.prefix : '')),
          table(data.azure || [], 'azure')]));
  }

  // ---- restore (asks first, in a dialog)
  function restore(b, where) {
    const close = () => backdrop.remove();
    const safety = h('input', { type: 'checkbox', checked: true });
    const git = h('input', { type: 'checkbox' });
    const confirmText = h('input', { placeholder: 'RESTORE' });
    const go = h('button', { class: 'btn primary', onclick: async () => {
      if (confirmText.value.trim().toUpperCase() !== 'RESTORE') { confirmText.focus(); return toast('Type RESTORE to confirm', 'error'); }
      go.disabled = true;
      try {
        await api('POST', '/api/backup/restore', { name: b.name, where, safety: safety.checked, restoreGit: git.checked });
        close(); state.content = null; watchJob();
      } catch (e) { fail(e); go.disabled = false; }
    } }, 'Restore this backup');
    const backdrop = h('div', { class: 'modal-backdrop', onclick: e => e.target === backdrop && close() },
      h('div', { class: 'modal img-details' },
        h('div', { class: 'topbar' }, h('h1', {}, 'Restore backup')),
        h('p', {}, 'The website is put back exactly as it was on ', h('b', {}, fmtWhen(b.created)), where === 'azure' ? ' (downloaded from Azure Storage).' : '.'),
        h('p', { class: 'muted' }, 'Posts, images and settings changed or added since then are replaced or removed. They are not lost: the current files are moved to the HugoDesk ',
          h('code', {}, 'trash/'), ' folder first. Nothing goes live until you build and commit.'),
        h('div', { class: 'fields' },
          h('div', { class: 'field wide' }, h('label', { class: 'switch' }, safety, 'First make a backup of the current website'),
            h('div', { class: 'help' }, 'Saved in the local backup folder, so you can switch back with one click.')),
          b.includesGit && h('div', { class: 'field wide' }, h('label', { class: 'switch' }, git, 'Also restore the Git history (.git)'),
            h('div', { class: 'help' }, 'Normally leave this off: it rewinds your commits to that moment, which can clash with GitHub on the next push.')),
          field('Type RESTORE to confirm', confirmText)),
        h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:12px' }, h('button', { class: 'btn', onclick: close }, 'Cancel'), go)));
    document.body.append(backdrop);
    confirmText.focus();
  }

  // ---- progress of a backup / restore (also shown when you come back to this page while one runs)
  function watchJob() {
    const bar = h('progress', { max: 1, value: 0, style: 'width:100%;height:10px' });
    const label = h('p', { class: 'muted' }, 'Starting…');
    const log = h('pre', { class: 'log' });
    jobBox.replaceChildren(h('div', { class: 'card' }, h('h2', {}, 'Progress'), bar, label, log));
    const tick = async () => {
      if (!location.hash.startsWith('#/backup') || !jobBox.isConnected) return;
      let job;
      try { ({ job } = await api('GET', '/api/backup/job')); } catch (e) { fail(e); return; }
      if (!job) return;
      bar.value = job.progress;
      label.textContent = job.running ? `${job.kind === 'restore' ? 'Restoring' : 'Backing up'}… ${Math.round(job.progress * 100)}%`
        : job.error ? `The ${job.kind} failed.` : job.kind === 'restore' ? 'Restore finished. Check the site in the preview.' : 'Backup finished.';
      label.style.color = job.error ? 'var(--danger)' : '';
      log.textContent = job.log.join('\n');
      log.scrollTop = log.scrollHeight;
      if (job.running) { setTimeout(tick, 700); return; }
      if (!job.error) toast(job.kind === 'restore' ? 'Website restored' : 'Backup saved');
      drawList();
    };
    tick();
  }

  // ---- settings
  function drawSettings() {
    const s = settings;
    const folder = h('input', { value: s.local.folder, placeholder: 'D:\\Backups\\website' });
    const keep = h('input', { type: 'number', min: 0, value: s.keepLocal || '', placeholder: '0', style: 'max-width:120px' });
    const incGit = h('input', { type: 'checkbox', checked: s.include.git });
    const incPublic = h('input', { type: 'checkbox', checked: s.include.public });
    let mode = s.azure.mode;
    const sasUrl = h('input', { type: 'password', autocomplete: 'off', placeholder: s.azure.hasSasUrl ? '•••••• saved (paste a new one to replace it)' : 'https://<account>.blob.core.windows.net/<container>?sv=…&sig=…' });
    const conn = h('input', { type: 'password', autocomplete: 'off', placeholder: s.azure.hasConnectionString ? `•••••• saved for ${s.azure.account} (paste a new one to replace it)` : 'DefaultEndpointsProtocol=https;AccountName=…;AccountKey=…;EndpointSuffix=core.windows.net' });
    const container = h('input', { value: s.azure.container, placeholder: 'website-backups' });
    const prefix = h('input', { value: s.azure.prefix, placeholder: '(optional) e.g. my-site' });
    const sasBox = h('div', { class: 'fields' }, field('Container SAS URL', sasUrl,
      'Recommended. Azure portal → your storage account → <b>Containers</b> → the container → <b>Shared access tokens</b>. ' +
      'Permissions: <b>Read, Add, Create, Write, Delete, List</b>. Pick an expiry date (e.g. one year) and copy the <b>Blob SAS URL</b>. ' +
      'It only gives access to that one container.'));
    const connBox = h('div', { class: 'fields' },
      field('Connection string', conn, 'Storage account → <b>Security + networking › Access keys</b>. Gives full access to the whole storage account; the CMS creates the container if needed.'),
      field('Container name', container, null, false));
    const showMode = () => { sasBox.hidden = mode !== 'sas'; connBox.hidden = mode !== 'connection'; };
    const radio = (value, label) => h('label', { class: 'switch' }, h('input', { type: 'radio', name: 'azmode', checked: mode === value, onchange: () => { mode = value; showMode(); } }), label);

    const save = async () => {
      const r = await api('PUT', '/api/backup/settings', {
        local: { folder: folder.value }, keepLocal: keep.value || 0, include: { git: incGit.checked, public: incPublic.checked },
        azure: { mode, container: container.value, prefix: prefix.value, sasUrl: sasUrl.value.trim(), connectionString: conn.value.trim() },
      });
      settings = r.settings;
    };
    settingsCard.replaceChildren(h('div', { class: 'card' },
      h('h2', {}, 'Settings'),
      h('p', { class: 'muted' }, 'Saved in ', h('code', {}, 'backup-settings.json'), ' in the HugoDesk folder, which is not part of the website or GitHub. Keys and SAS URLs are never shown again after saving.'),
      h('div', { class: 'fields' },
        field('Local backup folder', folder, 'A full path. An external drive, a NAS share or another cloud-synced folder is safest; it cannot be inside the website folder.'),
        field('Keep the newest', h('div', { class: 'inline' }, keep, h('span', { class: 'muted' }, 'backups in the local folder (0 = keep all)')), 'Older ones are deleted after each new backup. Safety backups made before a restore are always kept.'),
        h('div', { class: 'field wide' }, h('label', { class: 'switch' }, incGit, 'Include the Git history (.git folder)'),
          h('div', { class: 'help' }, 'Only needed if the website is not on GitHub any more. Makes backups bigger.')),
        h('div', { class: 'field wide' }, h('label', { class: 'switch' }, incPublic, 'Include the built website (public/ folder)'),
          h('div', { class: 'help' }, 'Not needed: the build recreates it.'))),
      h('h3', { style: 'margin-top:20px' }, 'Azure Blob Storage'),
      h('div', { class: 'row' }, radio('sas', 'Container SAS URL (recommended)'), radio('connection', 'Storage account connection string')),
      sasBox, connBox,
      h('div', { class: 'fields' }, field('Folder in the container (optional)', prefix, 'Backups are stored as <code>folder/website-backup-….zip</code>. Handy when the container holds other things too.', false)),
      h('div', { class: 'row', style: 'margin-top:12px' },
        h('button', { class: 'btn primary', onclick: async e => {
          e.target.disabled = true;
          try { await save(); toast('Settings saved'); redraw(); } catch (err) { fail(err); } finally { e.target.disabled = false; }
        } }, 'Save settings'),
        h('button', { class: 'btn', onclick: async e => {
          e.target.disabled = true;
          try { await save(); const r = await api('POST', '/api/backup/test-azure'); toast(`Azure Storage works: ${r.url}`); redraw(); }
          catch (err) { fail(err); } finally { e.target.disabled = false; }
        } }, 'Save & test Azure connection'),
        (s.azure.hasSasUrl || s.azure.hasConnectionString) && h('button', { class: 'btn danger', onclick: async () => {
          if (!confirm('Remove the saved Azure SAS URL and connection string from this PC? Backups already in Azure are not deleted.')) return;
          try { settings = (await api('PUT', '/api/backup/settings', { azure: { clearSecrets: true } })).settings; toast('Azure keys removed'); redraw(); } catch (err) { fail(err); }
        } }, 'Remove saved Azure keys'))));
    showMode();
  }

  const redraw = () => { drawNow(); drawSettings(); drawList(); };
  redraw();
  const { job } = await api('GET', '/api/backup/job').catch(() => ({ job: null }));
  if (job?.running) watchJob();
};

// ---------- Analytics: Google Analytics 4 + statistics imported from older Google Analytics exports
const A_KINDS = { daily: 'Views per day', pages: 'Posts & pages', sources: 'Referrers', countries: 'Countries', devices: 'Devices',
  browsers: 'Browsers', clicks: 'Outbound clicks', downloads: 'File downloads', searches: 'Search terms' };
const A_SOURCES = { ga4: 'Google Analytics 4', ua: 'Universal Analytics', other: 'Other' };
const fmtNum = n => Math.round(n || 0).toLocaleString();
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return ymd(d); };
const fmtDay = s => fmtDate(s + 'T12:00:00');
const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000) + 1;
const aField = (label, control, help, wide = true) => h('div', { class: 'field' + (wide ? ' wide' : '') }, h('label', {}, label), control, help && h('div', { class: 'help', html: help }));

function analyticsRange(key) {
  const today = ymd(new Date());
  if (key === 'all') return { start: '', end: today };
  if (key === 'today') return { start: today, end: today };
  if (key === 'yesterday') { const y = addDays(today, -1); return { start: y, end: y }; }
  if (/^\d{4}-\d{2}-\d{2}$/.test(key)) { const d = key > today ? today : key; return { start: d, end: d }; } // one day
  if (/^\d{4}$/.test(key)) return { start: `${key}-01-01`, end: `${key}-12-31` < today ? `${key}-12-31` : today };
  if (/^\d{4}-\d{2}$/.test(key)) { // one month (from the Years overview)
    const [y, m] = key.split('-').map(Number), last = ymd(new Date(y, m, 0));
    return { start: `${key}-01`, end: last < today ? last : today };
  }
  const days = { '7d': 7, '30d': 30, '90d': 90, '12m': 365 }[key] || 30;
  return { start: addDays(today, -(days - 1)), end: today };
}

routes.analytics = async params => {
  const tab = params.get('tab') || 'overview';
  const range = params.get('range') || '30d';
  // Import and Settings are pages of their own now (Google Analytics in the menu); old links still work
  if (tab === 'settings' || tab === 'import') { location.replace(`#/analytics-${tab}`); return; }
  const tabs = h('div', { class: 'seg' }, [['overview', 'Overview'], ['months', 'Months'], ['years', 'Years'], ['realtime', 'Realtime']].map(([id, label]) =>
    h('a', { class: 'seg-btn' + (id === tab ? ' active' : ''), href: `#/analytics?tab=${id}${id === 'overview' ? '&range=' + range : ''}`, style: 'text-decoration:none' }, label)));
  const body = pageShell({
    title: 'Stats', actions: [tabs],
    intro: 'Visits to the live website from <b>Google Analytics 4</b>, together with older statistics imported from earlier Google Analytics exports. ' +
      'Google Analytics only counts visitors who accept cookies, so real numbers are somewhat higher.',
  });
  if (tab === 'realtime') return analyticsRealtime(body);
  if (tab === 'years') return analyticsYears(body, params.get('refresh') === '1');
  if (tab === 'months') return analyticsMonths(body, params.get('year') || '12m', params.get('refresh') === '1');
  return analyticsOverview(body, range, params.get('refresh') === '1');
};

routes['analytics-import'] = async () => analyticsImport(pageShell({
  title: 'Import',
  intro: 'Older statistics from earlier Google Analytics exports (Universal Analytics, GA4 CSV files…). They are added to the numbers under <a href="#/analytics">Stats</a> for the days Google Analytics 4 does not cover.',
}));
/** Insights → Analytics settings: are visitors asked before Analytics is used? (the Cookie consent add-on, or the theme's own banner) */
function consentCard(c, measurementId) {
  if (!c) return false;
  const status = (cls, text) => h('p', { class: cls, html: text });
  const direct = c.direct?.length > 0 && h('div', { class: 'note-warn' },
    h('p', { style: 'margin:0 0 6px' }, h('b', {}, 'These templates load Google Analytics or Tag Manager themselves, so a banner can\'t stop them:')),
    h('ul', { style: 'margin:0 0 6px' }, c.direct.map(f => h('li', {}, h('code', {}, f)))),
    h('p', { class: 'small', style: 'margin:0' }, 'Remove the Google Analytics code from them (in a copy in your website\'s own layouts/ folder, not in the theme), so Analytics is only loaded after consent.'));
  let body;
  if (c.state === 'theme') body = status('note-ok', `✓ Your theme has its own cookie banner (<code>${escHtml(c.where)}</code>): Google Analytics is only used after a visitor accepts.`);
  else if (c.state === 'site') body = status('note-ok', `✓ Your website has its own cookie banner (<code>${escHtml(c.where)}</code>).`);
  else if (c.state === 'active') body = [
    status('note-ok', measurementId
      ? '✓ The <b>Cookie consent</b> add-on asks visitors first: Google Analytics is only loaded after they click <b>Accept</b>.'
      : 'The <b>Cookie consent</b> add-on is active, but there is no Measurement ID yet: no banner and no Analytics until you save one above.'),
    h('div', { class: 'row', style: 'gap:8px' }, h('a', { class: 'btn small', href: '#/addon-cookie-consent' }, 'Banner texts and privacy policy link')),
  ];
  else body = [
    h('p', {}, 'In the EU (GDPR) and the UK, visitors must agree before Google Analytics sets its cookies. ',
      c.builtIn ? 'Your theme loads Google Analytics as soon as a page opens, without asking.' : 'Your website doesn\'t ask visitors yet.'),
    h('p', { class: 'muted small' }, 'The Cookie consent add-on shows a banner with Accept and Reject, and only loads Google Analytics after Accept. ' +
      'While it is active, Hugo\'s own Google Analytics template is switched off; deactivating the add-on puts it back.'),
    h('div', { class: 'row' }, h('a', { class: 'btn primary', href: '#/addons' }, 'Activate Cookie consent under Plugins')),
  ];
  return h('div', { class: 'card' }, h('h2', {}, 'Cookie consent'), ...[body].flat().filter(Boolean), direct);
}

routes['analytics-settings'] = async () => analyticsSettings(pageShell({
  title: 'Google Analytics settings',
  intro: 'Connect HugoDesk to your Google Analytics 4 property to see the numbers under <a href="#/analytics">Stats</a>, and set the measurement ID your website uses.',
}));

// ---- Months: every month side by side, day by day (Google Analytics + imported history)
async function analyticsMonths(body, sel, refresh) {
  const [r, items] = await Promise.all([
    api('GET', `/api/analytics/report?start=&end=${ymd(new Date())}${refresh ? '&refresh=1' : ''}`), contentList()]);
  if (!r.ga.connected && !r.importsTotal) {
    body.append(h('div', { class: 'card' }, h('h2', {}, 'Nothing to show yet'),
      h('p', { class: 'muted' }, 'Connect Google Analytics or import older Google Analytics exports to see your months side by side.'),
      h('div', { class: 'row' }, h('a', { class: 'btn primary', href: '#/analytics-settings' }, 'Set up Google Analytics'),
        h('a', { class: 'btn', href: '#/analytics-import' }, 'Import old statistics'))));
    return;
  }
  if (!r.series.length) { body.append(h('div', { class: 'card' }, h('p', { class: 'muted' }, 'No day-by-day numbers yet.'))); return; }

  // Every month from the first recorded day up to today: views per day, total, posts published
  const first = r.series[0].d, today = r.today, firstMonth = first.slice(0, 7), thisMonth = today.slice(0, 7);
  const byDay = new Map(r.series.map(p => [p.d, p.v]));
  const all = new Map(); // '2025-03' → { key, y, m, days: [views or null per day], v, partial, posts }
  for (let d = new Date(Number(first.slice(0, 4)), Number(first.slice(5, 7)) - 1, 1); ymd(d).slice(0, 7) <= thisMonth; d.setMonth(d.getMonth() + 1)) {
    const key = ymd(d).slice(0, 7), len = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    const days = Array.from({ length: len }, (_, i) => {
      const day = `${key}-${pad(i + 1)}`;
      return day < first || day > today ? null : byDay.get(day) || 0;
    });
    all.set(key, { key, y: d.getFullYear(), m: d.getMonth(), days, v: days.reduce((s, v) => s + (v || 0), 0),
      partial: key === thisMonth || key === firstMonth && first > `${key}-01`, posts: 0 });
  }
  for (const i of items) {
    if (i.kind !== 'post' || i.draft || !i.date) continue;
    const mo = all.get(String(i.date).slice(0, 7));
    if (mo && String(i.date).slice(0, 10) <= today) mo.posts++;
  }
  const prevKey = (key, n = 1) => { const d = new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1 - n, 1); return ymd(d).slice(0, 7); };
  const monthName = (mo, opts = { month: 'long', year: 'numeric' }) => new Date(mo.y, mo.m, 15).toLocaleDateString(undefined, opts);

  // Which months: the last 12, or one year
  const years = [...new Set([...all.values()].map(mo => mo.y))].sort((a, b) => b - a);
  if (sel !== '12m' && !years.includes(Number(sel))) sel = '12m';
  const shown = [...all.values()].filter(mo => sel === '12m' ? mo.key > prevKey(thisMonth, 12) : mo.y === Number(sel)).reverse(); // newest first
  const go = v => { location.hash = `#/analytics?tab=months&year=${v}`; };
  body.append(h('div', { class: 'row', style: 'margin-bottom:16px' },
    h('div', { class: 'seg' }, h('button', { class: 'seg-btn' + (sel === '12m' ? ' active' : ''), onclick: () => go('12m') }, 'Last 12 months'),
      years.map(y => h('button', { class: 'seg-btn' + (String(y) === sel ? ' active' : ''), onclick: () => go(y) }, String(y)))),
    h('span', { style: 'flex:1' }),
    h('button', { class: 'btn small ghost', title: 'Numbers from Google are kept for 10 minutes', onclick: () => { location.hash = `#/analytics?tab=months&year=${sel}&refresh=1`; } }, 'Refresh')));

  // Headline numbers: this month so far against the same days of last month, last month, best month ever
  const cur = all.get(thisMonth), last = all.get(prevKey(thisMonth));
  const dayOfMonth = Number(today.slice(8, 10));
  const pct = (a, b) => b ? `${a >= b ? '+' : ''}${Math.round(((a - b) / b) * 100)}%` : null;
  const tile = (label, value, sub) => h('div', { class: 'card', style: 'margin:0' }, h('div', { class: 'muted' }, label), h('div', { class: 'stat' }, value), sub && h('div', { class: 'stat-sub' }, sub));
  const lastSameDays = last ? last.days.slice(0, dayOfMonth).reduce((s, v) => s + (v || 0), 0) : 0;
  const beforeLast = last && all.get(prevKey(last.key));
  const best = [...all.values()].filter(mo => !mo.partial).reduce((b, mo) => mo.v > (b?.v || 0) ? mo : b, null);
  body.append(h('div', { class: 'grid cols-4', style: 'margin-bottom:16px' },
    tile(`Views in ${monthName(cur, { month: 'long' })}`, fmtNum(cur.v), lastSameDays ? `${pct(cur.v, lastSameDays)} vs the same days of ${monthName(last, { month: 'long' })}` : 'so far'),
    tile(last ? `Views in ${monthName(last, { month: 'long' })}` : 'Last month', last ? fmtNum(last.v) : '–',
      last && beforeLast && !beforeLast.partial && !last.partial ? `${pct(last.v, beforeLast.v)} vs ${monthName(beforeLast, { month: 'long' })}` : null),
    tile('Best month', best ? monthName(best, { month: 'short', year: 'numeric' }) : '–', best ? `${fmtNum(best.v)} views` : null),
    tile('Views per day', fmtNum(cur.v / dayOfMonth), `in ${monthName(cur, { month: 'long' })}${last ? ` (${fmtNum(last.v / last.days.length)} in ${monthName(last, { month: 'long' })})` : ''}`)));

  // Chart: views per month, oldest left
  const pts = shown.slice().reverse().map(mo => ({ d: mo.key, v: mo.v }));
  body.append(h('div', { class: 'card' }, h('h2', {}, 'Views per month'),
    barChart(pts, { label: p => monthName(all.get(p.d)) + (all.get(p.d).partial ? ' (part of the month)' : ''),
      tick: p => monthName(all.get(p.d), { month: 'short', year: '2-digit' }), aria: `Views per month, ${pts[0].d} to ${pts[pts.length - 1].d}`, col: 'Month' })));

  // Table: one row per month, one column per day; the shade shows how busy a day was
  const maxDay = Math.max(1, ...shown.flatMap(mo => mo.days.filter(v => v != null)));
  const change = (mo, other, label) => {
    if (!other || !other.v || mo.partial || other.partial) return h('td', { class: 'num muted' }, '–');
    const c = (mo.v - other.v) / other.v;
    return h('td', { class: 'num', style: `color:var(${c >= 0 ? '--ok' : '--danger'})`, title: `${fmtNum(mo.v)} vs ${fmtNum(other.v)} in ${monthName(other)}${label}` }, `${c >= 0 ? '+' : ''}${Math.round(c * 100)}%`);
  };
  body.append(h('div', { class: 'card' },
    h('h2', {}, 'Day by day'),
    h('p', { class: 'muted small', style: 'margin-top:-4px' }, 'Views per day. The darker the cell, the busier the day. Click a month or a day to open it in the Overview.'),
    h('div', { class: 'years-wrap' }, h('table', { class: 'years-table months-table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Month'), Array.from({ length: 31 }, (_, i) => h('th', { class: 'num' }, String(i + 1))),
        h('th', { class: 'num' }, 'Total'), h('th', { class: 'num', title: 'Compared with the month before (full months only)' }, '± month'),
        h('th', { class: 'num', title: 'Compared with the same month a year earlier (full months only)' }, '± year'),
        h('th', { class: 'num', title: 'Posts published that month' }, 'Posts'))),
      h('tbody', {}, shown.map(mo => {
        const top = Math.max(...mo.days.filter(v => v != null), 0);
        return h('tr', {},
          h('th', { scope: 'row' }, h('a', { href: `#/analytics?range=${mo.key}` }, monthName(mo, { month: 'short', year: 'numeric' })),
            mo.partial && h('span', { class: 'muted small', title: 'Only part of this month has numbers' }, ' *')),
          Array.from({ length: 31 }, (_, i) => {
            const v = mo.days[i], day = `${mo.key}-${pad(i + 1)}`;
            if (v == null) return h('td', { class: 'num muted years-cell' }, '');
            const weekday = new Date(day + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
            return h('td', { class: 'num years-cell' + (v && v === top ? ' is-top' : ''), style: `--heat:${(v / maxDay).toFixed(3)}`, title: `${weekday}: ${fmtNum(v)} views${v && v === top ? ' (best day of the month)' : ''}` },
              h('a', { href: `#/analytics?range=${day}` }, fmtNum(v)));
          }),
          h('td', { class: 'num' }, h('b', {}, fmtNum(mo.v))),
          change(mo, all.get(prevKey(mo.key)), ''),
          change(mo, all.get(prevKey(mo.key, 12)), ''),
          h('td', { class: 'num' }, mo.posts || '–'));
      })))),
    shown.some(mo => mo.partial) && h('p', { class: 'muted small', style: 'margin:8px 0 0' }, '* Part of the month: the numbers start later or the month is still running, so it is not compared.'),
    r.notes.map(n => h('p', { class: 'muted small', style: 'margin:8px 0 0' }, n))));
}

// ---- Years: every year side by side, month by month (Google Analytics + imported history)
async function analyticsYears(body, refresh) {
  const [r, items] = await Promise.all([
    api('GET', `/api/analytics/report?start=&end=${ymd(new Date())}${refresh ? '&refresh=1' : ''}`), contentList()]);
  if (!r.ga.connected && !r.importsTotal) {
    body.append(h('div', { class: 'card' }, h('h2', {}, 'Nothing to show yet'),
      h('p', { class: 'muted' }, 'Connect Google Analytics or import older Google Analytics exports to see your years side by side.'),
      h('div', { class: 'row' }, h('a', { class: 'btn primary', href: '#/analytics-settings' }, 'Set up Google Analytics'),
        h('a', { class: 'btn', href: '#/analytics-import' }, 'Import old statistics'))));
    return;
  }
  if (!r.series.length) { body.append(h('div', { class: 'card' }, h('p', { class: 'muted' }, 'No day-by-day numbers yet.'))); return; }

  // Views per year and month (months before the first recorded day or after today stay empty)
  const first = r.series[0].d, today = r.today;
  const years = new Map(); // 2025 → { y, months: [12 × views or null], v, days, posts }
  for (let y = Number(today.slice(0, 4)); y >= Number(first.slice(0, 4)); y--) {
    const months = Array.from({ length: 12 }, (_, m) => {
      const key = `${y}-${pad(m + 1)}`;
      return key < first.slice(0, 7) || key > today.slice(0, 7) ? null : 0;
    });
    const start = `${y}-01-01` > first ? `${y}-01-01` : first, end = `${y}-12-31` < today ? `${y}-12-31` : today;
    years.set(y, { y, months, v: 0, days: daysBetween(start, end), partial: end === today || start === first && start > `${y}-01-01`, posts: 0 });
  }
  for (const p of r.series) {
    const yr = years.get(Number(p.d.slice(0, 4)));
    if (!yr) continue;
    const m = Number(p.d.slice(5, 7)) - 1;
    yr.months[m] = (yr.months[m] || 0) + p.v;
    yr.v += p.v;
  }
  for (const i of items) {
    if (i.kind !== 'post' || i.draft || !i.date) continue;
    const yr = years.get(Number(String(i.date).slice(0, 4)));
    if (yr && String(i.date).slice(0, 10) <= today) yr.posts++;
  }
  const rows = [...years.values()]; // newest first
  const maxMonth = Math.max(1, ...rows.flatMap(y => y.months.filter(v => v != null)));
  const best = rows.reduce((b, y) => y.v > (b?.v || 0) ? y : b, null);

  body.append(h('div', { class: 'row', style: 'margin-bottom:16px' },
    h('span', { class: 'muted' }, `${fmtDay(first)} – ${fmtDay(today)}`), h('span', { style: 'flex:1' }),
    h('button', { class: 'btn small ghost', title: 'Numbers from Google are kept for 10 minutes', onclick: () => { location.hash = '#/analytics?tab=years&refresh=1'; } }, 'Refresh')));

  // Headline numbers
  const thisYear = rows[0], lastYear = rows[1];
  const tile = (label, value, sub) => h('div', { class: 'card', style: 'margin:0' }, h('div', { class: 'muted' }, label), h('div', { class: 'stat' }, value), sub && h('div', { class: 'stat-sub' }, sub));
  // This year so far against the same days of last year (a fair comparison while the year is still running)
  let ytd = null;
  if (lastYear) {
    const sameDayLastYear = `${lastYear.y}${today.slice(4)}`;
    const lastYtd = r.series.filter(p => p.d >= `${lastYear.y}-01-01` && p.d <= sameDayLastYear).reduce((s, p) => s + p.v, 0);
    if (lastYtd) ytd = (thisYear.v - lastYtd) / lastYtd;
  }
  body.append(h('div', { class: 'grid cols-4', style: 'margin-bottom:16px' },
    tile('Views, all years', fmtNum(r.totals.views), `${rows.length} year(s)`),
    tile(`Views in ${thisYear.y}`, fmtNum(thisYear.v), ytd == null ? 'so far' : `${ytd >= 0 ? '+' : ''}${Math.round(ytd * 100)}% vs the same days of ${lastYear.y}`),
    tile('Best year', best ? String(best.y) : '–', best ? `${fmtNum(best.v)} views` : null),
    tile('Views per day', fmtNum(thisYear.v / thisYear.days), `in ${thisYear.y}${lastYear ? ` (${fmtNum(lastYear.v / lastYear.days)} in ${lastYear.y})` : ''}`)));

  // Chart: views per year, oldest left
  const pts = rows.slice().reverse().map(y => ({ d: String(y.y), v: y.v }));
  body.append(h('div', { class: 'card' }, h('h2', {}, 'Views per year'),
    barChart(pts, { label: p => p.d + (years.get(Number(p.d)).partial ? ' (part of the year)' : ''), tick: p => p.d, aria: `Views per year, ${pts[0].d} to ${pts[pts.length - 1].d}`, col: 'Year' })));

  // Table: one row per year, one column per month; the shade shows how busy a month was
  const monthNames = Array.from({ length: 12 }, (_, m) => new Date(2000, m, 15).toLocaleDateString(undefined, { month: 'short' }));
  const change = (y, i) => {
    const prev = rows[i + 1];
    if (!prev || !prev.v || y.partial || prev.partial) return h('td', { class: 'num muted' }, '–');
    const c = (y.v - prev.v) / prev.v;
    return h('td', { class: 'num', style: `color:var(${c >= 0 ? '--ok' : '--danger'})`, title: `${fmtNum(y.v)} vs ${fmtNum(prev.v)} in ${prev.y}` }, `${c >= 0 ? '+' : ''}${Math.round(c * 100)}%`);
  };
  body.append(h('div', { class: 'card' },
    h('h2', {}, 'Month by month'),
    h('p', { class: 'muted small', style: 'margin-top:-4px' }, 'Views per month. The darker the cell, the busier the month. Click a year or a month to open it in the Overview.'),
    h('div', { class: 'years-wrap' }, h('table', { class: 'years-table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Year'), monthNames.map(n => h('th', { class: 'num' }, n)),
        h('th', { class: 'num' }, 'Total'), h('th', { class: 'num', title: 'Compared with the year before (full years only)' }, '± year'),
        h('th', { class: 'num', title: 'Posts published that year' }, 'Posts'))),
      h('tbody', {}, rows.map((y, i) => {
        const top = Math.max(...y.months.filter(v => v != null), 0);
        return h('tr', {},
          h('th', { scope: 'row' }, h('a', { class: 'title-link', href: `#/analytics?range=${y.y}` }, String(y.y)), y.partial && h('span', { class: 'muted small', title: 'Only part of this year has numbers' }, ' *')),
          y.months.map((v, m) => v == null ? h('td', { class: 'num muted years-cell' }, '')
            : h('td', { class: 'num years-cell' + (v && v === top ? ' is-top' : ''), style: `--heat:${(v / maxMonth).toFixed(3)}`, title: `${monthNames[m]} ${y.y}: ${fmtNum(v)} views${v && v === top ? ' (best month of the year)' : ''}` },
              h('a', { href: `#/analytics?range=${y.y}-${pad(m + 1)}` }, v ? fmtNum(v) : '0'))),
          h('td', { class: 'num' }, h('b', {}, fmtNum(y.v))),
          change(y, i),
          h('td', { class: 'num' }, y.posts || '–'));
      })))),
    rows.some(y => y.partial) && h('p', { class: 'muted small', style: 'margin:8px 0 0' }, '* Part of the year: the numbers start later or the year is still running, so it is not compared with the year before.'),
    r.notes.map(n => h('p', { class: 'muted small', style: 'margin:8px 0 0' }, n))));
}

// ---- Overview
async function analyticsOverview(body, rangeKey, refresh) {
  const { start, end } = analyticsRange(rangeKey);
  const [r, items, cfg, recent] = await Promise.all([
    api('GET', `/api/analytics/report?start=${start}&end=${end}${refresh ? '&refresh=1' : ''}`),
    contentList(), api('GET', '/api/config').catch(() => ({ config: {} })),
    api('GET', `/api/analytics/days?n=7${refresh ? '&refresh=1' : ''}`).catch(() => ({ days: [] }))]);
  const siteBase = String(cfg.config.baseURL || '').replace(/\/$/, '');

  const go = k => { location.hash = '#/analytics?range=' + k; };
  const thisYear = new Date().getFullYear(), firstYear = Number(String(r.earliest).slice(0, 4)) || thisYear;
  const yearSel = h('select', { style: 'width:auto', onchange: e => e.target.value && go(e.target.value) },
    h('option', { value: '' }, 'Year…'),
    Array.from({ length: thisYear - firstYear + 1 }, (_, i) => String(thisYear - i)).map(y => h('option', { value: y, selected: y === rangeKey }, y)));
  const single = r.start === r.end;
  const dayNav = h('div', { class: 'row', style: 'gap:4px' },
    single && h('button', { class: 'btn small ghost', title: 'Previous day', 'aria-label': 'Previous day', onclick: () => go(addDays(r.start, -1)) }, '‹'),
    h('input', { type: 'date', value: single ? r.start : '', max: r.today, style: 'width:auto', title: 'Show one day', 'aria-label': 'Show one day',
      onchange: e => e.target.value && go(e.target.value) }),
    single && h('button', { class: 'btn small ghost', title: 'Next day', 'aria-label': 'Next day', disabled: r.start >= r.today, onclick: () => go(addDays(r.start, 1)) }, '›'));
  body.append(h('div', { class: 'row', style: 'margin-bottom:16px' },
    h('div', { class: 'seg' }, [['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', '7 days'], ['30d', '30 days'], ['90d', '90 days'], ['12m', '12 months'], ['all', 'All time']].map(([k, l]) =>
      h('button', { class: 'seg-btn' + (k === rangeKey ? ' active' : ''), onclick: () => go(k) }, l))),
    yearSel, dayNav,
    h('span', { class: 'muted' }, single ? new Date(r.start + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : `${fmtDay(r.start)} – ${fmtDay(r.end)}`),
    h('span', { style: 'flex:1' }),
    h('button', { class: 'btn small ghost', title: 'Numbers from Google are kept for 10 minutes', onclick: () => { location.hash = `#/analytics?range=${rangeKey}&refresh=1`; } }, 'Refresh')));

  // Day by day: the last 7 days, click one to see it per hour
  if (recent.days.length) {
    const yesterday = addDays(r.today, -1), top = Math.max(1, ...recent.days.map(d => d.v));
    const dayName = d => d === r.today ? 'Today' : d === yesterday ? 'Yesterday' : new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long' });
    body.append(h('div', { class: 'day-strip', role: 'group', 'aria-label': 'Day by day, last 7 days' }, recent.days.map(d => {
      const active = r.start === r.end && r.start === d.d;
      return h('button', { class: 'day-chip' + (active ? ' active' : ''), 'aria-pressed': active ? 'true' : 'false',
        title: `${fmtNum(d.v)} views · ${fmtNum(d.u)} visitors${d.d === r.today ? ' (today is still being counted)' : ''}`,
        onclick: () => go(d.d === r.today ? 'today' : d.d === yesterday ? 'yesterday' : d.d) },
        h('span', { class: 'day-chip-name' }, dayName(d.d)),
        h('span', { class: 'day-chip-date' }, new Date(d.d + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' })),
        h('span', { class: 'day-chip-num' }, fmtNum(d.v)),
        h('span', { class: 'day-chip-bar' }, h('span', { style: `width:${Math.max(2, (d.v / top) * 100)}%` })));
    })));
  }

  // Where the numbers come from
  const gaLine = !r.ga.connected ? h('span', {}, 'Google Analytics: ', h('b', {}, 'not set up'), ' · ', h('a', { href: '#/analytics-settings' }, 'Set it up'))
    : r.ga.error ? h('span', { style: 'color:var(--danger)' }, 'Google Analytics: ', r.ga.error)
    : h('span', {}, 'Google Analytics: ', h('b', {}, 'connected'), r.ga.from ? ` (data since ${fmtDay(r.ga.from)})` : ' (no visits recorded yet)');
  const impLine = h('span', {}, 'Imported history: ', r.importsTotal
    ? [`${r.importsUsed.length} of ${r.importsTotal} file(s) used for this period · `, h('a', { href: '#/analytics-import' }, 'Manage')]
    : ['none · ', h('a', { href: '#/analytics-import' }, 'Import older Google Analytics exports')]);
  body.append(h('div', { class: 'card source-line' }, gaLine, impLine));

  if (!r.ga.connected && !r.importsTotal) {
    body.append(h('div', { class: 'card' }, h('h2', {}, 'Nothing to show yet'),
      h('p', { class: 'muted' }, 'Connect Google Analytics to see visits to your website. Older Google Analytics exports can be imported to keep the numbers from before.'),
      h('div', { class: 'row' }, h('a', { class: 'btn primary', href: '#/analytics-settings' }, 'Set up Google Analytics'),
        h('a', { class: 'btn', href: '#/analytics-import' }, 'Import old statistics'))));
    return;
  }

  // Headline numbers
  const days = daysBetween(r.start, r.end);
  const published = items.filter(i => i.kind === 'post' && !i.draft && i.date && i.date.slice(0, 10) >= r.start && i.date.slice(0, 10) <= r.end).length;
  const tile = (label, value, sub) => h('div', { class: 'card', style: 'margin:0' }, h('div', { class: 'muted' }, label), h('div', { class: 'stat' }, value), sub && h('div', { class: 'stat-sub' }, sub));
  body.append(h('div', { class: 'grid cols-4', style: 'margin-bottom:16px' },
    tile('Views', fmtNum(r.totals.views), r.totals.importedViews && r.totals.gaViews ? `${fmtNum(r.totals.gaViews)} Google Analytics + ${fmtNum(r.totals.importedViews)} imported` : null),
    tile('Visitors', r.totals.visitors ? fmtNum(r.totals.visitors) : '–',
      r.totals.visitorsPartial ? 'Imported periods without visitor numbers are not included' : r.totals.importedViews ? 'Added up per period, so a visitor can count more than once' : null),
    days === 1 ? tile('Sessions', r.totals.sessions ? fmtNum(r.totals.sessions) : '–', 'visits to the site')
      : tile('Views per day', fmtNum(r.totals.views / days), `over ${fmtNum(days)} days`),
    tile('Posts published', published, 'in this period')));

  // Chart
  body.append(h('div', { class: 'card' }, h('h2', {}, r.hourly ? 'Views per hour' : 'Views'),
    r.hourly ? hoursChart(r.hourly) : r.series.length ? viewsChart(r.series, r.start, r.end) : h('p', { class: 'muted' }, 'No day-by-day numbers for this period.'),
    single && r.end === r.today && h('p', { class: 'muted small', style: 'margin:8px 0 0' }, 'Google Analytics adds today\'s visits with a delay of a few hours, so the last hours are still incomplete. For the last 30 minutes, see ',
      h('a', { href: '#/analytics?tab=realtime' }, 'Realtime'), '.'),
    r.notes.map(n => h('p', { class: 'muted small', style: 'margin:8px 0 0' }, n))));

  if (r.skipped.length) body.append(h('div', { class: 'card note-warn' },
    h('b', {}, 'Not counted in this period'),
    h('ul', {}, r.skipped.map(s => h('li', {}, `${s.fileName} (${A_KINDS[s.kind]}, ${fmtDay(s.from)} – ${fmtDay(s.to)}): ${s.reason}.`)))));

  const gaErr = k => r.ga.errors?.[k] && h('p', { class: 'muted small' }, 'Google Analytics: ' + r.ga.errors[k]);
  const pageLabel = row => h('div', { class: 'rank-label', title: `${row.url || row.label}\nGoogle Analytics: ${fmtNum(row.ga)} · Imported: ${fmtNum(row.imported)}` },
    row.edit ? h('a', { class: 'title-link', href: `#/edit?path=${encodeURIComponent(row.edit)}&kind=${row.edit.startsWith('posts/') ? 'post' : 'page'}` }, row.label) : row.label,
    row.url && siteBase && h('a', { class: 'ext-link', href: siteBase + row.url, target: '_blank', title: 'Open on the website' }, ' ↗'));
  body.append(
    rankCard('Posts & pages', r.lists.pages, { limit: 15, label: pageLabel, visitors: true, extra: gaErr('pages') }),
    h('div', { class: 'grid cols-2' },
      rankCard('Referrers', r.lists.sources, { extra: gaErr('sources') }),
      rankCard('Countries', r.lists.countries, { extra: gaErr('countries') }),
      rankCard('Devices', r.lists.devices, { extra: gaErr('devices') }),
      rankCard('Browsers', r.lists.browsers, { extra: gaErr('browsers') }),
      rankCard('Outbound clicks', r.lists.clicks, { metric: 'Clicks', extra: gaErr('clicks'),
        empty: 'No clicks to other websites recorded. Google Analytics counts them when Enhanced measurement → Outbound clicks is on.' }),
      rankCard('Search terms', r.lists.searches, { metric: 'Searches', extra: gaErr('searches'),
        empty: 'No searches recorded. Google Analytics counts searches on the site when Enhanced measurement → Site search is on.' }),
      rankCard('File downloads', r.lists.downloads, { metric: 'Downloads', extra: gaErr('downloads') })));
}

/** One ranked table with a light magnitude bar behind each name. */
function rankCard(title, rows = [], { metric = 'Views', limit = 10, label, visitors = false, empty = 'No data for this period.', extra } = {}) {
  if (!rows.length) return h('div', { class: 'card' }, h('h2', {}, title), h('p', { class: 'muted' }, empty), extra);
  const max = rows[0].v || 1;
  let all = false;
  const tbody = h('tbody');
  const more = rows.length > limit ? h('button', { class: 'btn small ghost', style: 'margin-top:8px', onclick: () => { all = !all; fill(); } }) : null;
  const fill = () => {
    tbody.replaceChildren(...(all ? rows : rows.slice(0, limit)).map(row => h('tr', {},
      h('td', { class: 'rank-cell' }, h('div', { class: 'rank-bar', style: `width:${Math.max(0.5, (row.v / max) * 100)}%` }),
        label ? label(row) : h('div', { class: 'rank-label', title: row.label }, row.label)),
      visitors && h('td', { class: 'num muted' }, row.u ? fmtNum(row.u) : '–'),
      h('td', { class: 'num' }, fmtNum(row.v)))));
    if (more) more.textContent = all ? 'Show fewer' : `Show all ${rows.length}`;
  };
  fill();
  return h('div', { class: 'card' }, h('h2', {}, title),
    h('table', { class: 'rank' }, h('thead', {}, h('tr', {}, h('th', {}, ''), visitors && h('th', { class: 'num' }, typeof visitors === 'string' ? visitors : 'Visitors'), h('th', { class: 'num' }, metric))), tbody),
    more, extra);
}

/** Bar chart of views per day, week or month (depending on the period). */
function viewsChart(series, start, end) {
  const first = series[0].d > start ? series[0].d : start;
  const span = daysBetween(first, end);
  const unit = span <= 92 ? 'day' : span <= 400 ? 'week' : 'month';
  const bucketOf = d => {
    if (unit === 'day') return d;
    if (unit === 'month') return d.slice(0, 7) + '-01';
    const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return ymd(x); // Monday
  };
  const buckets = new Map();
  for (let d = bucketOf(first); d <= end;) {
    buckets.set(d, { d, v: 0, u: 0 });
    if (unit === 'day') d = addDays(d, 1);
    else if (unit === 'week') d = addDays(d, 7);
    else { const x = new Date(d + 'T12:00:00'); x.setMonth(x.getMonth() + 1); d = ymd(x); }
  }
  for (const p of series) { const b = buckets.get(bucketOf(p.d)); if (b) { b.v += p.v; b.u += p.u; } }
  const pts = [...buckets.values()];
  const label = p => unit === 'month' ? new Date(p.d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
    : unit === 'week' ? 'Week of ' + fmtDay(p.d) : new Date(p.d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const tick = p => unit === 'month' ? new Date(p.d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', year: '2-digit' })
    : new Date(p.d + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return barChart(pts, { label, tick, aria: `Views per ${unit}, ${label(pts[0])} to ${label(pts[pts.length - 1])}`, col: unit === 'day' ? 'Day' : unit === 'week' ? 'Week' : 'Month' });
}

/** Views per hour of one day (hours in the time zone of the Google Analytics property). */
function hoursChart(hours) {
  const hh = n => String(n).padStart(2, '0') + ':00';
  return barChart(hours, { label: p => `${hh(p.h)} – ${hh((p.h + 1) % 24)}`, tick: p => hh(p.h), aria: 'Views per hour', col: 'Hour', newestFirst: false });
}

/** Active users per minute, oldest on the left, "now" on the right. */
function minutesChart(minutes) {
  const pts = minutes.slice().reverse().map(m => ({ ...m, v: m.u, u: m.v })); // bars = active users, second number = views
  const label = p => p.ago === 0 ? 'This minute' : p.ago === 1 ? '1 minute ago' : `${p.ago} minutes ago`;
  return barChart(pts, { label, tick: p => p.ago === 0 ? 'now' : `-${p.ago} min`, aria: 'Active users per minute, last 30 minutes',
    col: 'Minute', valueName: 'Active users', extraName: 'Views', height: 160 });
}

/**
 * Bar chart with a hover tooltip and a "Show as table" view.
 * pts: [{ v, u }] (v = bar height, u = second number in the tooltip/table).
 */
function barChart(pts, { label, tick, aria, col, valueName = 'Views', extraName = 'Visitors', height = 220, newestFirst = true }) {
  const wrap = h('div', { class: 'chart', role: 'img', 'aria-label': aria, style: `height:${height}px` });
  const tip = h('div', { class: 'chart-tip', hidden: true });
  const draw = () => {
    const W = Math.max(300, wrap.clientWidth), H = height, L = 48, T = 10, B = 24, plotH = H - T - B;
    // 4 grid steps of a "nice" whole number (1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8 × 10ⁿ), so the labels never need rounding
    const raw = Math.max(1, ...pts.map(p => p.v)) / 4;
    const e = 10 ** Math.floor(Math.log10(raw));
    const max = 4 * ([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(f => f * e).find(x => x >= raw && Number.isInteger(x)) || 10 * e);
    const step = (W - L) / pts.length, gap = step > 6 ? 2 : 0, bw = Math.max(1, step - gap), rad = Math.min(4, bw / 2);
    const y = v => T + plotH - (v / max) * plotH;
    let s = '';
    for (let i = 0; i <= 4; i++) {
      const v = (max / 4) * i, yy = y(v).toFixed(1);
      s += `<line class="grid-line" x1="${L}" x2="${W}" y1="${yy}" y2="${yy}"/><text class="axis-label" x="${L - 6}" y="${yy}" dy="0.32em" text-anchor="end">${fmtNum(v)}</text>`;
    }
    pts.forEach((p, i) => {
      const x = L + i * step + gap / 2, top = y(p.v), hgt = T + plotH - top;
      if (p.v > 0) {
        const r = Math.min(rad, hgt);
        s += `<path class="bar" data-i="${i}" d="M${x},${T + plotH}V${top + r}Q${x},${top} ${x + r},${top}H${x + bw - r}Q${x + bw},${top} ${x + bw},${top + r}V${T + plotH}Z"/>`;
      }
    });
    const every = Math.max(1, Math.ceil(pts.length / Math.max(2, Math.floor((W - L) / 80))));
    pts.forEach((p, i) => { if (i % every === 0) s += `<text class="axis-label" x="${L + i * step + step / 2}" y="${H - 6}" text-anchor="middle">${tick(p)}</text>`; });
    s += `<rect class="hit" x="${L}" y="0" width="${W - L}" height="${H}" fill="transparent"/>`;
    wrap.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${s}</svg>`;
    wrap.append(tip);
    const svg = wrap.firstChild;
    svg.addEventListener('mousemove', ev => {
      const box = svg.getBoundingClientRect();
      const i = Math.floor((ev.clientX - box.left - L) / step);
      svg.querySelectorAll('.bar.hover').forEach(b => b.classList.remove('hover'));
      if (i < 0 || i >= pts.length) { tip.hidden = true; return; }
      svg.querySelector(`.bar[data-i="${i}"]`)?.classList.add('hover');
      const p = pts[i];
      tip.replaceChildren(h('div', { class: 'muted' }, label(p)), h('div', {}, h('b', {}, fmtNum(p.v)), ' ' + valueName.toLowerCase(), p.u ? ` · ${fmtNum(p.u)} ${extraName.toLowerCase()}` : ''));
      tip.hidden = false;
      tip.style.left = Math.min(Math.max(L + i * step + step / 2, 90), W - 90) + 'px';
      tip.style.top = Math.max(y(p.v), 30) + 'px';
    });
    svg.addEventListener('mouseleave', () => { tip.hidden = true; svg.querySelectorAll('.bar.hover').forEach(b => b.classList.remove('hover')); });
  };
  let lastW = -1;
  new ResizeObserver(() => { if (wrap.clientWidth !== lastW) { lastW = wrap.clientWidth; draw(); } }).observe(wrap);
  const table = h('details', { class: 'chart-table' }, h('summary', {}, 'Show as table'),
    h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, col), h('th', { class: 'num' }, valueName), h('th', { class: 'num' }, extraName))),
      h('tbody', {}, (newestFirst ? pts.slice().reverse() : pts).map(p => h('tr', {}, h('td', {}, label(p)), h('td', { class: 'num' }, fmtNum(p.v)), h('td', { class: 'num muted' }, p.u ? fmtNum(p.u) : '–'))))));
  return h('div', {}, wrap, table);
}

// ---- Realtime
/** Who is on the site right now (Google Analytics realtime report). Refreshes every 30 seconds while visible. */
async function analyticsRealtime(body) {
  const cfg = await api('GET', '/api/config').catch(() => ({ config: {} }));
  const siteBase = String(cfg.config.baseURL || '').replace(/\/$/, '');
  const status = h('span', { class: 'muted small' }, 'Loading…');
  const box = h('div', {});
  let timer;
  const alive = () => document.body.contains(box);
  const load = async force => {
    if (!alive()) return clearInterval(timer); // left the screen
    if (document.hidden && !force) return;     // tab or window in the background
    try {
      const r = await api('GET', '/api/analytics/realtime' + (force ? '?refresh=1' : ''));
      if (!alive()) return;
      render(r);
      status.textContent = 'Updated ' + new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch (e) {
      if (/not set up/i.test(e.message)) {
        clearInterval(timer);
        status.textContent = '';
        box.replaceChildren(h('div', { class: 'card' }, h('h2', {}, 'Google Analytics is not connected'),
          h('p', { class: 'muted' }, 'The realtime view reads the live numbers from Google Analytics 4.'),
          h('a', { class: 'btn primary', href: '#/analytics-settings' }, 'Set up Google Analytics')));
        return;
      }
      status.textContent = 'Could not update: ' + e.message;
    }
  };
  const pageLabel = row => h('div', { class: 'rank-label', title: row.url || row.label },
    row.edit ? h('a', { class: 'title-link', href: `#/edit?path=${encodeURIComponent(row.edit)}&kind=${row.edit.startsWith('posts/') ? 'post' : 'page'}` }, row.label) : row.label,
    row.url && siteBase && h('a', { class: 'ext-link', href: siteBase + row.url, target: '_blank', title: 'Open on the website' }, ' ↗'));
  const tile = (label, value, sub) => h('div', { class: 'card', style: 'margin:0' }, h('div', { class: 'muted' }, label), h('div', { class: 'stat' }, value), sub && h('div', { class: 'stat-sub' }, sub));
  const err = (r, k) => r.errors?.[k] && h('p', { class: 'muted small' }, 'Google Analytics: ' + r.errors[k]);
  const render = r => box.replaceChildren(
    h('div', { class: 'grid cols-4', style: 'margin-bottom:16px' },
      tile('Active users', fmtNum(r.totals.users), 'in the last 30 minutes'),
      tile('Right now', fmtNum(r.totals.users5), 'active in the last 5 minutes'),
      tile('Views', fmtNum(r.totals.views), 'in the last 30 minutes')),
    h('div', { class: 'card' }, h('h2', {}, 'Active users per minute'), minutesChart(r.minutes)),
    rankCard('Posts & pages being read', r.pages.map(p => ({ ...p, u: p.views })), { metric: 'Active users', visitors: 'Views', label: pageLabel, limit: 15,
      empty: 'Nobody on the site in the last 30 minutes.', extra: err(r, 'pages') }),
    h('div', { class: 'grid cols-2' },
      rankCard('Countries', r.countries, { metric: 'Active users', empty: 'Nobody right now.', extra: err(r, 'countries') }),
      rankCard('Cities', r.cities, { metric: 'Active users', empty: 'Nobody right now.', extra: err(r, 'cities') }),
      rankCard('Devices', r.devices, { metric: 'Active users', empty: 'Nobody right now.', extra: err(r, 'devices') })),
    h('p', { class: 'muted small' }, 'Google\'s realtime report has no page addresses or traffic sources, so pages are matched to your posts by their title, and referrers are only in the Overview. ' +
      'Like the other numbers, only visitors who accept cookies are counted.'));
  body.append(h('div', { class: 'row', style: 'margin-bottom:16px' },
    h('span', { class: 'live-dot', 'aria-hidden': 'true' }), h('b', {}, 'Live'),
    h('span', { class: 'muted' }, 'Last 30 minutes · updates every 30 seconds'),
    h('span', { style: 'flex:1' }), status,
    h('button', { class: 'btn small ghost', onclick: () => load(true) }, 'Refresh now')), box);
  timer = setInterval(load, 30000);
  await load(false);
}

// ---- Settings
async function analyticsSettings(body) {
  let { settings, measurementId, tagManagerId, consent } = await api('GET', '/api/analytics/settings');
  const gtm = h('input', { value: tagManagerId || '', placeholder: 'GTM-AB12CD3', style: 'max-width:260px' });
  const placeholder = /^G-X+$/i.test(measurementId);
  const mid = h('input', { value: placeholder ? '' : measurementId, placeholder: 'G-AB12CD34EF', style: 'max-width:260px' });
  const prop = h('input', { value: settings.propertyId, placeholder: '412345678', inputmode: 'numeric', style: 'max-width:260px' });
  const keyFile = h('input', { type: 'file', accept: '.json,application/json' });
  const steps = items => h('ol', { class: 'steps' }, items.map(t => h('li', { html: t })));

  const saveCms = async () => {
    const keyJson = keyFile.files[0] ? await keyFile.files[0].text() : undefined;
    settings = (await api('PUT', '/api/analytics/settings', { propertyId: prop.value, keyJson })).settings;
  };
  body.append(
    h('div', { class: 'card' },
      h('h2', {}, '1. Count visits on the website'),
      placeholder && h('p', { class: 'note-warn' }, HD.configFile + ' still has the example ID ', h('code', {}, measurementId),
        '. The cookie banner is shown on the site, but no visits are recorded. Enter your real Measurement ID, or clear it to switch Google Analytics and the banner off.'),
      steps([
        'Go to <a href="https://analytics.google.com/" target="_blank">analytics.google.com</a> → <b>Admin</b> → <b>Create</b> → <b>Property</b> (skip if you already have a GA4 property).',
        '<b>Admin → Data streams → Add stream → Web</b>, enter the website address. Leave <b>Enhanced measurement</b> on (it counts outbound clicks, site search and file downloads).',
        'Copy the <b>Measurement ID</b> (starts with <code>G-</code>) and paste it below.',
      ]),
      h('div', { class: 'fields' }, aField('Measurement ID', mid,
        `Saved in ${cfgCode()} at <code>${HD.analyticsKey}</code> (change this with "analyticsIdKey" in hugodesk.json). Goes live after you build and commit, if your theme loads Google Analytics from there.`)),
      h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn primary', onclick: async e => {
        e.target.disabled = true;
        try { ({ measurementId } = await api('PUT', '/api/analytics/measurement', { id: mid.value })); toast(measurementId ? `Measurement ID saved: ${measurementId}` : 'Google Analytics switched off on the website'); routes['analytics-settings'](); }
        catch (err) { fail(err); } finally { e.target.disabled = false; }
      } }, 'Save Measurement ID'))),

    h('div', { class: 'card' },
      h('h2', {}, 'Google Tag Manager (optional)'),
      h('p', { class: 'muted' }, 'Tag Manager loads the tags you set up in its container, such as conversion tracking or other analytics tools. ' +
        'Like Google Analytics, it is only loaded after a visitor clicks Accept in the cookie banner, and its tags get the same consent: analytics yes, advertising cookies no.'),
      steps([
        'Go to <a href="https://tagmanager.google.com/" target="_blank">tagmanager.google.com</a> and open your container (or create one for the website).',
        'Copy the <b>container ID</b> (starts with <code>GTM-</code>, top right) and paste it below.',
        'If the container has a <b>Google Analytics</b> tag, clear the Measurement ID above, or every visit is counted twice.',
      ]),
      h('div', { class: 'fields' }, aField('Container ID', gtm,
        `Saved in ${cfgCode()} at <code>${HD.tagManagerKey}</code>. Loaded by your cookie banner (the Cookie consent add-on, or Beacon's own) after a visitor accepts. Goes live after you build and commit.`)),
      h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn primary', onclick: async e => {
        e.target.disabled = true;
        try { ({ tagManagerId } = await api('PUT', '/api/analytics/tagmanager', { id: gtm.value })); toast(tagManagerId ? `Container ID saved: ${tagManagerId}` : 'Google Tag Manager switched off on the website'); routes['analytics-settings'](); }
        catch (err) { fail(err); } finally { e.target.disabled = false; }
      } }, 'Save container ID'))),

    consentCard(consent, measurementId),

    h('div', { class: 'card' },
      h('h2', {}, '2. Show the numbers in the CMS'),
      h('p', { class: 'muted' }, 'The CMS reads your statistics with a Google service account: a separate login that can only read, made just for this. One-time setup:'),
      steps([
        'Open <a href="https://console.cloud.google.com/" target="_blank">console.cloud.google.com</a> and create a project (e.g. "HugoDesk").',
        '<b>APIs & Services → Library</b>, search <b>Google Analytics Data API</b> and click <b>Enable</b>.',
        '<b>IAM & Admin → Service accounts → Create service account</b>. Any name; skip the optional role steps.',
        'Open the new service account → <b>Keys → Add key → Create new key → JSON</b>. A <code>.json</code> file downloads: choose it below.',
        'In Google Analytics: <b>Admin → Property access management → + → Add users</b>, paste the service account\'s e-mail address (shown below after saving) and give it the <b>Viewer</b> role. Untick "Notify new users".',
        'Copy the <b>Property ID</b> from <b>Admin → Property details</b> (a number, top right) and paste it below.',
      ]),
      h('div', { class: 'fields' },
        aField('Property ID', prop, 'A number, not the G-… Measurement ID.', false),
        aField('Service account key (.json)', keyFile, settings.hasKey ? 'A key is saved. Choose a file only to replace it.' : 'The file downloaded in step 4.', false),
        settings.clientEmail && aField('Service account e-mail (add this as Viewer in Google Analytics)',
          h('div', { class: 'inline' }, h('code', { style: 'word-break:break-all' }, settings.clientEmail),
            h('button', { class: 'btn small', onclick: () => navigator.clipboard.writeText(settings.clientEmail).then(() => toast('Copied')) }, 'Copy')))),
      h('p', { class: 'muted small' }, 'Saved in ', h('code', {}, 'analytics-settings.json'), ' in the HugoDesk folder, which is not part of the website or GitHub. The key is never shown again after saving.'),
      h('div', { class: 'row', style: 'margin-top:12px' },
        h('button', { class: 'btn primary', onclick: async e => {
          e.target.disabled = true;
          try { await saveCms(); toast('Saved'); routes['analytics-settings'](); } catch (err) { fail(err); } finally { e.target.disabled = false; }
        } }, 'Save'),
        h('button', { class: 'btn', onclick: async e => {
          e.target.disabled = true;
          try {
            await saveCms();
            const t = await api('POST', '/api/analytics/test');
            toast(t.firstDate ? `Connected. Data since ${fmtDay(t.firstDate)}; ${fmtNum(t.views30)} views in the last 30 days.` : 'Connected. No visits recorded yet; they appear once the Measurement ID is live.');
            routes['analytics-settings']();
          } catch (err) { fail(err); } finally { e.target.disabled = false; }
        } }, 'Save & test connection'),
        settings.hasKey && h('button', { class: 'btn danger', onclick: async () => {
          if (!confirm('Remove the saved service account key from this PC? Also delete the key in Google Cloud if you no longer need it.')) return;
          try { await api('PUT', '/api/analytics/settings', { clearKey: true }); toast('Key removed'); routes['analytics-settings'](); } catch (err) { fail(err); }
        } }, 'Remove key'))));
}

// ---- Import history (CSV exports from Google Analytics 4 and Universal Analytics)
async function analyticsImport(body) {
  const listBox = h('div');
  const input = h('input', { type: 'file', accept: '.csv,text/csv', multiple: true, hidden: true, onchange: () => { handle([...input.files]); input.value = ''; } });
  const drop = h('div', { class: 'dropzone', style: 'cursor:pointer', onclick: () => input.click(),
    ondragover: e => { e.preventDefault(); drop.classList.add('over'); }, ondragleave: () => drop.classList.remove('over'),
    ondrop: e => { e.preventDefault(); drop.classList.remove('over'); handle([...e.dataTransfer.files].filter(f => /\.csv$/i.test(f.name))); } },
  'Drop CSV files here or click to choose');
  async function handle(files) {
    for (const f of files) {
      try { if (await importDialog(f.name, await f.text())) await drawList(); } catch (e) { fail(e); }
    }
  }

  body.append(
    h('div', { class: 'card' },
      h('h2', {}, 'Import old statistics'),
      h('p', { class: 'muted' }, 'Bring in Google Analytics numbers from before this site counted them (for example from an earlier property), so the totals per post include them. ' +
        'Old addresses are matched to the posts here automatically. Imported numbers are only used for days before Google Analytics started counting on this site, so nothing is counted twice.'),
      h('details', { class: 'field' }, h('summary', {}, 'How to export from Google Analytics 4'),
        h('ol', { class: 'steps' },
          h('li', { html: 'Open a report: <b>Engagement → Pages and screens</b>, <b>Acquisition → Traffic acquisition</b>, <b>User → Demographic details</b> (countries) or <b>Tech → Tech details</b>.' }),
          h('li', { html: 'Set the date range, then click the <b>Share this report</b> icon (top right) → <b>Download File → Download CSV</b>.' }),
          h('li', { html: 'For views per day: <b>Reports snapshot</b> or <b>Engagement → Overview</b>, then download; the chart part of the file has a number per day.' }))),
      h('details', { class: 'field' }, h('summary', {}, 'Universal Analytics (the old Google Analytics)'),
        h('p', { class: 'muted' }, 'Google switched Universal Analytics off in July 2024 and deleted its data. CSV or Excel exports you saved before then can be imported here (save Excel files as CSV first).')),
      drop, input),
    listBox);

  async function drawList() {
    const { imports } = await api('GET', '/api/analytics/imports');
    if (!imports.length) { listBox.replaceChildren(h('div', { class: 'card' }, h('h2', {}, 'Imported files'), h('p', { class: 'muted' }, 'Nothing imported yet.'))); return; }
    listBox.replaceChildren(h('div', { class: 'card' },
      h('h2', {}, 'Imported files'),
      h('p', { class: 'muted small' }, 'Saved in ', h('code', {}, 'analytics-data.json'), ' in the HugoDesk folder (not part of the website backups); keep a copy of your CSV files.'),
      h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'File'), h('th', {}, 'Report'), h('th', {}, 'Period'), h('th', { class: 'num' }, 'Rows'), h('th', { class: 'num' }, 'Views'), h('th', {}, 'Counted'), h('th'))),
        h('tbody', {}, imports.map(i => h('tr', {},
          h('td', {}, h('div', { style: 'word-break:break-all' }, i.fileName), h('div', { class: 'muted small' }, A_SOURCES[i.source] || i.source),
            i.overlaps.length && h('div', { class: 'small', style: 'color:var(--warn)' }, `Same days as ${i.overlaps.join(', ')}: both are added up. Untick one if they come from the same statistics.`)),
          h('td', {}, A_KINDS[i.kind] || i.kind),
          h('td', { style: 'white-space:nowrap' }, `${fmtDay(i.from)} – ${fmtDay(i.to)}`, h('div', { class: 'muted small' }, i.dated ? 'per day' : 'totals for the period')),
          h('td', { class: 'num' }, fmtNum(i.rows)),
          h('td', { class: 'num' }, fmtNum(i.views)),
          h('td', {}, h('input', { type: 'checkbox', checked: i.enabled, title: 'Count this file in the statistics', onchange: async e => {
            try { await api('PUT', '/api/analytics/imports', { id: i.id, enabled: e.target.checked }); drawList(); } catch (err) { fail(err); }
          } })),
          h('td', { style: 'text-align:right' }, h('button', { class: 'btn small danger', onclick: async () => {
            if (!confirm(`Delete the imported statistics from ${i.fileName}?`)) return;
            try { await api('POST', '/api/analytics/imports/delete', { id: i.id }); toast('Import deleted'); drawList(); } catch (err) { fail(err); }
          } }, 'Delete'))))))));
  }
  await drawList();
}

// ---- CSV reading and guessing what is in the file
function parseCsvRows(text, delim) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map(r => r.map(x => x.trim())).filter(r => r.some(x => x));
}
const isNumCell = s => /^-?[\d.,\s]+%?$/.test(String(s).trim()) && /\d/.test(s);
const toInt = s => { const n = parseInt(String(s ?? '').replace(/[^\d-]/g, ''), 10); return isNaN(n) ? 0 : n; };

/** Splits a CSV export into its tables (GA files have several, separated by blank lines and # comments). */
function readCsvFile(text) {
  text = text.replace(/^﻿/, '');
  const meta = [], blocks = []; let cur = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*#/.test(line)) { meta.push(line.replace(/^\s*#\s?/, '').trim()); cur = null; continue; }
    if (!line.trim() || /^[,;\t\s]*$/.test(line)) { cur = null; continue; }
    if (!cur) blocks.push(cur = []);
    cur.push(line);
  }
  const tables = blocks.map(lines => {
    const first = lines[0], count = ch => first.split(ch).length;
    const delim = [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0];
    const rows = parseCsvRows(lines.join('\n'), delim);
    const headerless = rows.length > 0 && rows[0].some(isNumCell);
    const width = Math.max(...rows.map(r => r.length));
    const header = headerless ? Array.from({ length: width }, (_, i) => `Column ${i + 1}`) : rows[0];
    return { header, headerless, rows: headerless ? rows : rows.slice(1) };
  }).filter(t => t.rows.length);
  return { meta, tables };
}

function parseDateCell(s, nthFrom) {
  s = String(s ?? '').trim();
  let m;
  if (nthFrom && /^\d{1,5}$/.test(s)) return addDays(nthFrom, Number(s)); // GA4 "Nth day" = days after the start date
  if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) return `${m[1]}-${m[2]}-${m[3]}`;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  if ((m = s.match(/^(\d{4})(\d{2})$/))) return `${m[1]}-${m[2]}-01`;
  if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) {
    let [, a, b, y] = m;
    const [d, mo] = Number(b) > 12 && Number(a) <= 12 ? [b, a] : [a, b]; // day first unless that is impossible
    return `${y}-${pad(mo)}-${pad(d)}`;
  }
  if (/[a-z]/i.test(s)) { const t = Date.parse(s); if (!isNaN(t)) return ymd(new Date(t)); }
  return null;
}

function guessImport(fileName, meta, table) {
  const H = table.header.map(x => x.toLowerCase().trim());
  const find = (...res) => { for (const re of res) { const i = H.findIndex(x => re.test(x)); if (i >= 0) return i; } return -1; };
  const sample = i => table.rows.slice(0, 20).map(r => r[i] ?? '').filter(Boolean);
  const cols = {
    views: find(/^views$/, /^page ?views$/, /screen ?page ?views/, /^views\b/, /pageviews/, /^event count$/, /^(total )?clicks$/, /^downloads$/, /^searches$/, /^sessions$/, /^entrances$/),
    visitors: find(/^(total )?users$/, /visitors/, /^active users$/, /^new users$/),
    date: find(/^date$/, /^day$/, /^nth day$/, /^date\b/, /^month( of year)?$/, /^year ?month$/),
    url: find(/page path/, /^page$/, /landing page/, /^url$/, /permalink/, /page location/, /^link url$/, /^link$/),
    title: find(/page title/, /^title$/, /post_title/, /\btitle\b/),
    name: find(/source/, /referr/, /channel/, /country/, /device/, /browser/, /file name/, /search term/, /^term$/, /link url/, /^name$/, /^label$/),
  };
  if (table.headerless) {
    const numeric = H.map((_, i) => sample(i).length && sample(i).every(isNumCell));
    const urlish = H.map((_, i) => sample(i).length && sample(i).every(v => /^(https?:\/\/|\/)/i.test(v)));
    cols.views = numeric.indexOf(true);
    cols.url = urlish.indexOf(true);
    cols.name = H.findIndex((_, i) => !numeric[i] && !urlish[i]);
    cols.title = cols.name;
  }
  const all = `${H.join(' ')} ${fileName} ${meta.join(' ')}`.toLowerCase();
  const kind = /search ?term/.test(all) ? 'searches'
    : /file ?download|file name/.test(all) ? 'downloads'
    : /outbound|link url|[_ -]clicks[_ .-]/.test(all) ? 'clicks'
    : /countr/.test(all) ? 'countries'
    : /device categ|[_ ]devices?[_ ]/.test(all) ? 'devices'
    : /browser/.test(all) ? 'browsers'
    : /referr|session source|first user source|^source|[_ ]source|medium|acquisition/.test(all) ? 'sources'
    : cols.url >= 0 || cols.title >= 0 || /[_ ]posts[_ ]|pages and screens/.test(all) ? 'pages'
    : cols.date >= 0 ? 'daily' : 'pages';

  const metaText = meta.join('\n');
  const source = /start date:\s*\d{8}/i.test(metaText) ? 'ga4'
    : /^\d{8}-\d{8}$/m.test(metaText) ? 'ua' : 'other';

  let from = '', to = '', m;
  const d8 = s => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  if ((m = metaText.match(/start date:\s*(\d{8})/i))) from = d8(m[1]);
  if ((m = metaText.match(/end date:\s*(\d{8})/i))) to = d8(m[1]);
  if (!from && (m = metaText.match(/^(\d{8})-(\d{8})$/m))) { from = d8(m[1]); to = d8(m[2]); }
  return { source, kind, from, to, cols };
}

function buildImportRows(table, s) {
  const { cols, kind, source, from } = s;
  if (cols.views < 0) return [];
  const nth = cols.date >= 0 && /nth/i.test(table.header[cols.date]) ? from : null;
  const out = [];
  for (const r of table.rows) {
    const row = { v: toInt(r[cols.views]) };
    if (cols.visitors >= 0) row.u = toInt(r[cols.visitors]);
    if (cols.date >= 0) { const d = parseDateCell(r[cols.date], nth); if (!d) continue; row.d = d; }
    if (kind === 'pages') {
      if (cols.url >= 0 && r[cols.url]) row.p = r[cols.url];
      const k = cols.title >= 0 ? r[cols.title] : cols.name >= 0 ? r[cols.name] : '';
      if (k) row.k = k;
      if (!row.p && !row.k) continue;
    } else if (kind !== 'daily') {
      const k = (cols.name >= 0 ? r[cols.name] : '') || '';
      if (!k.trim()) continue;
      row.k = k.trim();
    }
    if (/^(grand )?totals?$/i.test(row.k || '')) continue;
    if (!row.v && !row.u) continue;
    out.push(row);
  }
  return out;
}

/** Lets you check what was recognised in one CSV file before it is imported. Resolves true when imported. */
function importDialog(fileName, text) {
  const { meta, tables } = readCsvFile(text);
  if (!tables.length) { toast(`${fileName}: no table with numbers found`, 'error'); return Promise.resolve(false); }
  // GA files start with a narrow chart table (day + views) and end with the detailed one: take the widest, last on a tie
  let ti = tables.reduce((best, t, i) => t.header.length >= tables[best].header.length ? i : best, 0);
  let s = guessImport(fileName, meta, tables[ti]);
  return new Promise(resolve => {
    const close = ok => { backdrop.remove(); resolve(ok); };
    const opt = (obj, val) => Object.entries(obj).map(([k, l]) => h('option', { value: k, selected: k === val }, l));
    const colSelect = key => h('select', { onchange: e => { s.cols[key] = Number(e.target.value); preview(); } },
      h('option', { value: -1, selected: s.cols[key] < 0 }, '(none)'),
      tables[ti].header.map((name, i) => h('option', { value: i, selected: s.cols[key] === i }, name || `Column ${i + 1}`)));
    const fromIn = h('input', { type: 'date', value: s.from, onchange: e => { s.from = e.target.value; preview(); } });
    const toIn = h('input', { type: 'date', value: s.to, onchange: e => { s.to = e.target.value; preview(); } });
    const colsBox = h('div', { class: 'fields' }), previewBox = h('div'), status = h('p', { class: 'muted' });
    const go = h('button', { class: 'btn primary' }, 'Import');

    const drawCols = () => {
      const k = s.kind;
      colsBox.replaceChildren(
        k === 'pages' && aField('Page address (URL or path)', colSelect('url'), 'Used to find the post here. Without it, the title is used.', false),
        k === 'pages' && aField('Title', colSelect('title'), null, false),
        k !== 'pages' && k !== 'daily' && aField('Name (' + A_KINDS[k].toLowerCase() + ')', colSelect('name'), null, false),
        aField('Date', colSelect('date'), k === 'daily' ? 'Required for views per day.' : 'Optional. Without a date column the numbers are totals for the period below.', false),
        aField('Views / count', colSelect('views'), null, false),
        aField('Visitors (optional)', colSelect('visitors'), null, false));
    };
    const rowsNow = () => buildImportRows(tables[ti], s);
    const preview = () => {
      const rows = rowsNow(), dated = rows.some(r => r.d);
      fromIn.disabled = toIn.disabled = dated;
      const problems = [];
      if (s.cols.views < 0) problems.push('Choose the column with the views (or count).');
      if (s.kind === 'daily' && s.cols.date < 0) problems.push('Views per day need a date column.');
      if (!dated && (!s.from || !s.to)) problems.push('Enter the period this file covers.');
      if (!rows.length && s.cols.views >= 0) problems.push('No rows with numbers were found with these columns.');
      const dates = rows.filter(r => r.d).map(r => r.d).sort();
      status.textContent = problems.length ? problems.join(' ')
        : `${fmtNum(rows.length)} rows, ${fmtNum(rows.reduce((t, r) => t + r.v, 0))} views` + (dated ? `, ${fmtDay(dates[0])} – ${fmtDay(dates[dates.length - 1])}` : `, ${fmtDay(s.from)} – ${fmtDay(s.to)}`) + '.';
      status.style.color = problems.length ? 'var(--danger)' : '';
      go.disabled = problems.length > 0;
      previewBox.replaceChildren(rows.length ? h('table', { class: 'small' },
        h('thead', {}, h('tr', {}, dated && h('th', {}, 'Date'), s.kind !== 'daily' && h('th', {}, 'Name'), s.kind === 'pages' && h('th', {}, 'Address'), h('th', { class: 'num' }, 'Views'), s.cols.visitors >= 0 && h('th', { class: 'num' }, 'Visitors'))),
        h('tbody', {}, rows.slice(0, 8).map(r => h('tr', {}, dated && h('td', {}, r.d), s.kind !== 'daily' && h('td', {}, r.k || ''), s.kind === 'pages' && h('td', { class: 'muted', style: 'word-break:break-all' }, r.p || ''),
          h('td', { class: 'num' }, fmtNum(r.v)), s.cols.visitors >= 0 && h('td', { class: 'num' }, fmtNum(r.u)))))) : null);
    };
    const tableSel = tables.length > 1 && h('select', { onchange: e => { ti = Number(e.target.value); s = { ...guessImport(fileName, meta, tables[ti]), source: s.source, from: s.from, to: s.to }; kindSel.value = s.kind; drawCols(); preview(); } },
      tables.map((t, i) => h('option', { value: i, selected: i === ti }, `Table ${i + 1}: ${t.header.slice(0, 3).join(', ')} (${t.rows.length} rows)`)));
    const kindSel = h('select', { onchange: e => { s.kind = e.target.value; drawCols(); preview(); } }, opt(A_KINDS, s.kind));
    go.onclick = async () => {
      go.disabled = true;
      try {
        const r = await api('POST', '/api/analytics/imports', { source: s.source, kind: s.kind, from: s.from, to: s.to, fileName, rows: rowsNow() });
        toast(`Imported ${fmtNum(r.import.rows)} rows from ${fileName}`); close(true);
      } catch (e) { fail(e); go.disabled = false; }
    };
    const backdrop = h('div', { class: 'modal-backdrop', onclick: e => e.target === backdrop && close(false) },
      h('div', { class: 'modal' },
        h('div', { class: 'topbar' }, h('h1', {}, 'Import statistics')),
        h('p', {}, h('b', {}, fileName), h('span', { class: 'muted' }, ' · check what was recognised, then import.')),
        h('div', { class: 'fields' },
          aField('Comes from', h('select', { onchange: e => { s.source = e.target.value; preview(); } }, opt(A_SOURCES, s.source)), null, false),
          aField('Report', kindSel, null, false),
          tableSel && aField('Table in the file', tableSel, 'Google Analytics files can hold more than one table.'),
          aField('Period from', fromIn, null, false), aField('Period to', toIn, 'For files without a date column: the period the numbers cover.', false)),
        h('h3', { style: 'margin-top:16px' }, 'Columns'), colsBox,
        h('h3', { style: 'margin-top:16px' }, 'Preview'), status, previewBox,
        h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:12px' }, h('button', { class: 'btn', onclick: () => close(false) }, 'Skip this file'), go)));
    document.body.append(backdrop);
    drawCols(); preview();
  });
}

// ---------- Social posts: X, Bluesky, LinkedIn, sent on schedule by GitHub Actions
const NETS = { x: 'X', bluesky: 'Bluesky', linkedin: 'LinkedIn' };
const NET_LIMITS = { x: 280, bluesky: 300, linkedin: 3000 };
const URL_RX = /https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'"]/g;
/** Same counting as the networks (and social-sender.mjs): X counts a link as 23 characters, Bluesky counts graphemes. */
function socialLength(net, text = '') {
  if (net === 'x') return [...text.replace(URL_RX, 'x'.repeat(23))].length;
  if (net === 'bluesky') return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].length;
  return text.length;
}
const hashtag = t => '#' + String(t).normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^A-Za-z0-9]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join('');
const fmtWhen = s => { const d = new Date(s); return isNaN(d) ? '' : d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
function relTime(s) {
  const min = Math.round((new Date(s) - Date.now()) / 60000), a = Math.abs(min);
  const v = a < 60 ? `${a} min` : a < 48 * 60 ? `${Math.round(a / 60)} h` : `${Math.round(a / 1440)} days`;
  return min >= 0 ? `in ${v}` : `${v} ago`;
}
const STATE_PILL = { scheduled: ['scheduled', 'Scheduled'], sent: ['live', 'Sent'], retrying: ['draft', 'Retrying'], failed: ['seo-poor', 'Failed'], skipped: ['draft', 'Not sent'] };
function syncToast(sync) { if (sync && !sync.ok) toast(sync.error || 'Not synced with GitHub yet', 'error'); }

routes.social = async params => {
  const tab = params.get('tab') || 'queue';
  const tabs = h('div', { class: 'seg' }, [['queue', 'Queue'], ['compose', params.get('id') ? 'Edit post' : 'New post'], ['accounts', 'Accounts']].map(([id, label]) =>
    h('a', { class: 'seg-btn' + (id === tab ? ' active' : ''), href: '#/social?tab=' + id, style: 'text-decoration:none' }, label)));
  const body = pageShell({
    title: 'Social posts (Preview)', actions: [tabs],
    intro: 'Schedule posts for <b>X</b>, <b>Bluesky</b> and <b>LinkedIn</b>. A GitHub Actions workflow sends them at the chosen time, even when this PC is off ' +
      '(it checks every 15–60 minutes, so a post can go out a little after its time).',
  });
  const li = params.get('linkedin');
  if (li) {
    const [kind, ...rest] = li.split(':');
    toast(kind === 'ok' ? `LinkedIn connected as ${rest.join(':')}. Now send the keys to GitHub.` : rest.join(':'), kind === 'ok' ? '' : 'error');
    history.replaceState(null, '', '#/social?tab=accounts'); state.hash = location.hash;
  }
  const ov = await api('GET', '/api/social/overview');
  if (ov.warnings.length && tab !== 'compose') body.append(h('div', { class: 'card note-warn' }, h('ul', { style: 'margin:0' }, ov.warnings.map(w => h('li', {}, w)))));
  if (tab === 'accounts') return socialAccounts(body, ov);
  if (tab === 'compose') return socialCompose(body, ov, params);
  return socialQueue(body, ov, params.get('refresh') === '1');
};

// ---- Queue
async function socialQueue(body, ov, refresh) {
  if (!ov.ready) {
    body.append(h('div', { class: 'card' }, h('h2', {}, 'Get started'),
      h('p', {}, 'Connect your accounts and set up the GitHub workflow first.'), h('a', { class: 'btn primary', href: '#/social?tab=accounts' }, 'Go to Accounts')));
    return;
  }
  const q = await api('GET', '/api/social/queue' + (refresh ? '?refresh=1' : ''));
  if (q.sync) syncToast(q.sync);
  const now = new Date().toISOString();
  const open = q.posts.filter(p => Object.values(p.status).some(s => s.state === 'scheduled' || s.state === 'retrying'));
  const done = q.posts.filter(p => !open.includes(p));
  open.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));

  body.append(h('div', { class: 'row', style: 'margin-bottom:16px' },
    h('a', { class: 'btn primary', href: '#/social?tab=compose' }, '+ New post'),
    h('button', { class: 'btn', title: 'Get the latest results from GitHub and upload changes made here', onclick: () => { location.hash = '#/social?tab=queue&refresh=1&t=' + Date.now(); } }, 'Sync with GitHub'),
    q.pending ? h('span', { class: 'pill draft', title: 'Changes saved on this PC that are not on GitHub yet, so the workflow cannot see them' }, `${q.pending} change(s) not on GitHub yet`) : null,
    h('span', { style: 'flex:1' }),
    ov.lastRun && h('a', { class: 'muted small', href: ov.lastRun.url, target: '_blank' }, `Last workflow run: ${fmtWhen(ov.lastRun.createdAt)} (${ov.lastRun.conclusion || ov.lastRun.status}) ↗`)));

  const item = p => {
    const first = Object.values(p.status)[0]?.text || '';
    const unsent = Object.values(p.status).some(s => s.state !== 'sent');
    const anySent = Object.values(p.status).some(s => s.state === 'sent');
    return h('div', { class: 'social-item' },
      p.image ? h('img', { class: 'social-thumb', src: '/social-image/' + p.image.file, alt: p.image.alt || '' }) : h('div', { class: 'social-thumb empty' }),
      h('div', { class: 'social-main' },
        h('div', { class: 'row', style: 'gap:10px' }, h('b', {}, fmtWhen(p.scheduledAt)), h('span', { class: 'muted small' }, relTime(p.scheduledAt)),
          p.source && h('span', { class: 'minitag' }, 'from blog post')),
        h('div', { class: 'social-text' }, first.length > 220 ? first.slice(0, 220) + '…' : first),
        h('div', { class: 'row', style: 'gap:6px' }, Object.entries(p.status).map(([net, s]) => {
          const [cls, label] = STATE_PILL[s.state];
          return h('span', { class: 'row', style: 'gap:4px' },
            h('span', { class: 'pill ' + cls, title: s.error || (s.at ? fmtWhen(s.at) : '') }, `${NETS[net]}: ${label}`),
            s.url && h('a', { class: 'small', href: s.url, target: '_blank' }, 'view ↗'));
        })),
        Object.entries(p.status).filter(([, s]) => s.error && s.state !== 'sent').map(([net, s]) => h('div', { class: 'small', style: 'color:var(--danger)' }, `${NETS[net]}: ${s.error}`))),
      h('div', { class: 'social-actions' },
        unsent && h('a', { class: 'btn small', href: `#/social?tab=compose&id=${encodeURIComponent(p.id)}` }, anySent ? 'Edit unsent' : 'Edit'),
        unsent && h('button', { class: 'btn small', onclick: async e => {
          if (!confirm(`Send the unsent parts of this post now, from this PC?`)) return;
          e.target.disabled = true;
          try {
            const r = await api('POST', '/api/social/queue/post-now', { id: p.id });
            const bad = Object.entries(r.results).filter(([, x]) => !x.ok);
            toast(bad.length ? bad.map(([n, x]) => `${NETS[n]}: ${x.error}`).join(' · ') : 'Posted', bad.length ? 'error' : '');
            syncToast(r.sync); routes.social(new URLSearchParams('tab=queue'));
          } catch (err) { fail(err); e.target.disabled = false; }
        } }, p.scheduledAt > now ? 'Post now' : 'Retry now'),
        h('button', { class: 'btn small danger', onclick: async () => {
          if (!confirm(anySent ? 'Remove this post from the list? Posts already on X, Bluesky or LinkedIn stay there.' : 'Delete this scheduled post?')) return;
          try { syncToast((await api('POST', '/api/social/queue/delete', { id: p.id })).sync); toast('Removed'); routes.social(new URLSearchParams('tab=queue')); } catch (err) { fail(err); }
        } }, 'Delete')));
  };
  body.append(
    h('div', { class: 'card' }, h('h2', {}, `Scheduled (${open.length})`), open.length ? open.map(item) : h('p', { class: 'muted' }, 'Nothing scheduled.')),
    h('div', { class: 'card' }, h('h2', {}, 'Sent and earlier'), done.length ? done.slice(0, 50).map(item) : h('p', { class: 'muted' }, 'Nothing yet.')));
}

// ---- Compose (new, edit, or from a blog post)
async function socialCompose(body, ov, params) {
  const editId = params.get('id'), from = params.get('from');
  if (!ov.ready) return socialQueue(body, ov);
  const configured = ov.settings.configured;
  let post = null;
  if (editId) {
    post = (await api('GET', '/api/social/queue')).posts.find(p => p.id === editId);
    if (!post) throw new Error('This post is not in the queue any more');
  }
  // Draft state
  const d = { same: true, texts: { x: '', bluesky: '', linkedin: '' }, enabled: {}, link: { url: '', title: '', description: '' }, image: null, imagePreview: '', source: null, when: '' };
  for (const n of Object.keys(NETS)) d.enabled[n] = configured[n];
  const nextHour = () => { const x = new Date(Date.now() + 3600_000); x.setMinutes(0, 0, 0); return toLocalInput(x.toISOString()); };
  d.when = nextHour();
  let blog = null;

  if (post) {
    for (const n of Object.keys(NETS)) { d.enabled[n] = !!post.networks[n]?.enabled; d.texts[n] = post.networks[n]?.text || ''; }
    const t = Object.values(d.texts).filter(Boolean);
    d.same = t.every(x => x === t[0]);
    if (post.link) d.link = { ...d.link, ...post.link };
    if (post.image) { d.image = { from: 'queue', file: post.image.file, alt: post.image.alt }; d.imagePreview = '/social-image/' + post.image.file; }
    d.when = toLocalInput(post.scheduledAt); d.source = post.source || null;
  } else if (from) {
    const [file, items, cfg] = await Promise.all([api('GET', '/api/content/file?path=' + encodeURIComponent(from)), contentList(), api('GET', '/api/config')]);
    const fm = file.frontMatter, me = items.find(i => i.path === from);
    const url = String(cfg.config.baseURL || '').replace(/\/$/, '') + (me?.url || '');
    const tags = (fm.tags || []).slice(0, 4).map(hashtag).join(' ');
    blog = { title: fm.title || '', draft: !!fm.draft, date: fm.date || '' };
    d.source = from;
    d.link = { url, title: fm.title || '', description: fm.description || '' };
    const fit = (net, parts) => { // drop the least important parts until it fits
      for (let n = parts.length; n > 0; n--) { const t = parts.slice(0, n).filter(Boolean).join('\n\n'); if (socialLength(net, t) <= NET_LIMITS[net]) return t; }
      return parts[0];
    };
    d.texts.x = fit('x', [`📝 New on the blog: ${fm.title}\n\n${url}`, tags]);
    d.texts.bluesky = fit('bluesky', [`📝 New on the blog: ${fm.title}\n\n${url}`, tags]);
    d.texts.linkedin = [`📝 New on the blog: ${fm.title}`, fm.description, `Read it here: ${url}`, tags].filter(Boolean).join('\n\n');
    d.same = false;
    if (fm.image) {
      const dir = from.replace(/\/index\.md$/, '');
      if (/^https?:/.test(fm.image)) { /* remote image: not attached */ }
      else if (fm.image.startsWith('/')) { d.image = { from: 'static', url: fm.image, alt: fm.imageAlt || '' }; d.imagePreview = '/site-static' + fm.image; }
      else { d.image = { from: 'content', path: from, file: fm.image, alt: fm.imageAlt || '' }; d.imagePreview = `/site-content/${dir}/${fm.image}`; }
    }
    const pub = fm.date ? new Date(fm.date) : null;
    if (pub && pub > new Date()) { const x = new Date(pub.getTime() + 30 * 60000); d.when = toLocalInput(x.toISOString()); }
  }

  // ---- UI
  const sameBox = h('input', { type: 'checkbox', checked: d.same });
  const textsBox = h('div');
  const counter = (net, text) => {
    const n = socialLength(net, text), lim = NET_LIMITS[net];
    return h('span', { class: 'seo-counter ' + (n > lim ? 'bad' : n > lim * 0.9 ? 'ok' : 'good') }, `${n} / ${lim}`);
  };
  const drawTexts = () => {
    const nets = Object.keys(NETS).filter(n => d.enabled[n]);
    if (!nets.length) { textsBox.replaceChildren(h('p', { class: 'muted' }, 'Choose at least one network above.')); return; }
    if (d.same) {
      const shared = d.texts[nets[0]] || Object.values(d.texts).find(Boolean) || '';
      const counters = h('div', { class: 'row small', style: 'gap:14px' });
      const upd = v => { for (const n of Object.keys(NETS)) d.texts[n] = v; counters.replaceChildren(...nets.map(n => h('span', {}, NETS[n] + ' ', counter(n, v)))); };
      const ta = h('textarea', { value: shared, rows: 7, oninput: e => { upd(e.target.value); setDirty(); } });
      upd(shared);
      textsBox.replaceChildren(aField('Text', h('div', {}, ta, counters)));
    } else {
      textsBox.replaceChildren(...nets.map(n => {
        const c = h('span', {}, counter(n, d.texts[n]));
        const ta = h('textarea', { value: d.texts[n], rows: n === 'linkedin' ? 9 : 5, oninput: e => { d.texts[n] = e.target.value; c.replaceChildren(counter(n, e.target.value)); setDirty(); } });
        return h('div', { class: 'field wide', style: 'margin-bottom:12px' }, h('label', { style: 'display:flex;justify-content:space-between' }, NETS[n], c), ta);
      }));
    }
  };
  sameBox.onchange = () => {
    d.same = sameBox.checked;
    if (d.same) { const t = d.texts[Object.keys(NETS).find(n => d.enabled[n])] || ''; for (const n of Object.keys(NETS)) d.texts[n] = t; }
    drawTexts();
  };
  const netChecks = h('div', { class: 'row', style: 'gap:16px' }, Object.keys(NETS).map(n => {
    const sent = post?.status?.[n]?.state === 'sent';
    return h('label', { class: 'switch', title: !configured[n] ? 'Not connected: see Accounts' : sent ? 'Already sent' : '' },
      h('input', { type: 'checkbox', checked: d.enabled[n], disabled: !configured[n] || sent, onchange: e => { d.enabled[n] = e.target.checked; drawTexts(); setDirty(); } }),
      NETS[n], !configured[n] && h('span', { class: 'muted small' }, ' (not connected)'), sent && h('span', { class: 'pill live' }, 'sent'));
  }));

  // Image
  const imgBox = h('div');
  const drawImage = () => {
    const alt = h('input', { value: d.image?.alt || '', placeholder: 'Describe the image for people who cannot see it', oninput: e => { if (d.image) d.image.alt = e.target.value; setDirty(); } });
    const upload = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', hidden: true, onchange: async () => {
      const f = upload.files[0]; if (!f) return;
      const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(f); });
      d.image = { from: 'upload', name: f.name, data, alt: d.image?.alt || '' }; d.imagePreview = URL.createObjectURL(f); d.imageSize = f.size; drawImage(); setDirty();
    } });
    const big = d.imageSize > 976 * 1024;
    imgBox.replaceChildren(h('div', { class: 'row', style: 'align-items:flex-start;gap:14px' },
      d.imagePreview ? h('img', { class: 'social-thumb big', src: d.imagePreview, alt: '' }) : h('div', { class: 'social-thumb big empty' }, 'No image'),
      h('div', { style: 'flex:1;min-width:220px;display:grid;gap:8px' },
        h('div', { class: 'row' },
          h('button', { class: 'btn small', onclick: async () => {
            const src = await pickImage({ bundle: d.source ? { uploadPath: d.source } : null, title: 'Image for the social post' });
            if (!src) return;
            if (src.startsWith('/')) { d.image = { from: 'static', url: src, alt: d.image?.alt || '' }; d.imagePreview = '/site-static' + src; }
            else { d.image = { from: 'content', path: d.source, file: src, alt: d.image?.alt || '' }; d.imagePreview = `/site-content/${d.source.replace(/\/index\.md$/, '')}/${src}`; }
            d.imageSize = null; drawImage(); setDirty();
          } }, 'Choose from the site'),
          h('button', { class: 'btn small', onclick: () => upload.click() }, 'Upload…'), upload,
          d.image && h('button', { class: 'btn small danger', onclick: () => { d.image = null; d.imagePreview = ''; drawImage(); setDirty(); } }, 'Remove')),
        d.image && aField('Alternative text', alt),
        big && h('p', { class: 'small', style: 'color:var(--warn);margin:0' }, 'Bluesky only accepts images up to 976 KB. Use a smaller JPEG or WebP, or Bluesky will fail.'),
        h('p', { class: 'muted small', style: 'margin:0' }, 'With a link below, the image is shown as the link card picture on Bluesky and LinkedIn. X shows its own card from the page.'))));
  };

  // Link card
  const linkUrl = h('input', { value: d.link.url, placeholder: 'https://…', oninput: e => { d.link.url = e.target.value.trim(); setDirty(); } });
  const linkTitle = h('input', { value: d.link.title, oninput: e => { d.link.title = e.target.value; setDirty(); } });
  const linkDesc = h('textarea', { value: d.link.description, rows: 2, oninput: e => { d.link.description = e.target.value; setDirty(); } });

  // When
  const when = h('input', { type: 'datetime-local', value: d.when, style: 'max-width:240px', oninput: e => { d.when = e.target.value; checkBlog(); setDirty(); } });
  const blogWarn = h('p', { class: 'small', style: 'margin:6px 0 0;color:var(--warn)' });
  const checkBlog = () => {
    blogWarn.textContent = '';
    if (!blog) return;
    if (blog.draft) blogWarn.textContent = 'The blog post is still a draft. Publish it (and build and commit the site) before this social post goes out, or the link will not work.';
    else if (blog.date && d.when && new Date(blog.date) > new Date(fromLocalInput(d.when))) blogWarn.textContent = `The blog post only goes live on ${fmtWhen(blog.date)} (after the next build at that time). Schedule this social post later.`;
  };
  checkBlog();

  const payload = scheduledAt => ({
    id: post?.id, scheduledAt, source: d.source, link: d.link.url ? d.link : null, image: d.image,
    networks: Object.fromEntries(Object.keys(NETS).map(n => [n, { enabled: d.enabled[n], text: d.texts[n] }])),
  });
  const save = async (now = false) => {
    const scheduledAt = now ? new Date().toISOString() : new Date(fromLocalInput(d.when)).toISOString();
    if (!now && new Date(scheduledAt) < new Date(Date.now() - 60000) && !confirm('That time is in the past, so it is sent on the next workflow run. Continue?')) return;
    const r = await api('POST', '/api/social/queue', payload(scheduledAt));
    setDirty(false);
    if (now) {
      const s = await api('POST', '/api/social/queue/post-now', { id: r.post.id });
      const bad = Object.entries(s.results).filter(([, x]) => !x.ok);
      toast(bad.length ? bad.map(([n, x]) => `${NETS[n]}: ${x.error}`).join(' · ') : 'Posted', bad.length ? 'error' : '');
      syncToast(s.sync);
    } else { toast(`Scheduled for ${fmtWhen(scheduledAt)}`); syncToast(r.sync); }
    location.hash = '#/social?tab=queue';
  };
  const busy = fn => async e => { e.target.disabled = true; try { await fn(); } catch (err) { fail(err); } finally { e.target.disabled = false; } };

  body.append(
    blog && h('div', { class: 'card source-line' }, 'About the blog post: ', h('b', {}, blog.title), blog.draft ? h('span', { class: 'pill draft' }, 'Draft') : null),
    h('div', { class: 'card' }, h('h2', {}, 'Where'), netChecks,
      !Object.values(configured).some(Boolean) && h('p', { class: 'muted' }, 'No accounts connected yet. ', h('a', { href: '#/social?tab=accounts' }, 'Connect them under Accounts'), '.')),
    h('div', { class: 'card' }, h('div', { class: 'row', style: 'justify-content:space-between' }, h('h2', { style: 'margin:0' }, 'Text'),
      h('label', { class: 'switch' }, sameBox, 'Same text everywhere')),
      h('p', { class: 'muted small' }, '#hashtags and links become clickable on every network. On X every link counts as 23 characters.'),
      textsBox),
    h('div', { class: 'card' }, h('h2', {}, 'Image'), imgBox),
    h('div', { class: 'card' }, h('h2', {}, 'Link card'),
      h('p', { class: 'muted small' }, 'Optional. Shown as a preview card on Bluesky and LinkedIn. Put the link in the text as well for X.'),
      h('div', { class: 'fields' }, aField('Address', linkUrl), aField('Title', linkTitle, null, false), aField('Description', linkDesc, null, false))),
    h('div', { class: 'card' }, h('h2', {}, 'When'),
      h('div', { class: 'row' }, when, h('span', { class: 'muted small' }, 'Your local time.')), blogWarn,
      h('div', { class: 'row', style: 'margin-top:14px' },
        h('button', { class: 'btn primary', onclick: busy(() => save(false)) }, post ? 'Save changes' : 'Schedule'),
        h('button', { class: 'btn', onclick: busy(async () => { if (confirm('Post this now, from this PC?')) await save(true); }) }, 'Post now'),
        h('a', { class: 'btn ghost', href: '#/social?tab=queue' }, 'Cancel'))));
  drawTexts(); drawImage();
}

// ---- Accounts and GitHub setup
async function socialAccounts(body, ov) {
  const s = ov.settings;
  const reload = () => routes.social(new URLSearchParams('tab=accounts'));
  const busy = fn => async e => { e.target.disabled = true; try { await fn(); } catch (err) { fail(err); } finally { e.target.disabled = false; } };
  const pw = (has, ph) => h('input', { type: 'password', autocomplete: 'off', placeholder: has ? '•••••• saved (paste a new one to replace it)' : ph });
  const steps = items => h('ol', { class: 'steps' }, items.map(t => h('li', { html: t })));
  const statusLine = (ok, text) => h('div', { class: 'row', style: 'gap:8px' }, h('span', { class: 'pill ' + (ok ? 'live' : 'draft') }, ok ? '✓' : '!'), h('span', { html: text }));
  const test = net => busy(async () => { const r = await api('POST', '/api/social/test', { network: net }); toast(`${NETS[net]} works: ${r.account}`); reload(); });
  const remove = net => busy(async () => { if (!confirm(`Remove the saved ${NETS[net]} keys from this PC?`)) return; await api('PUT', '/api/social/settings', { clear: [net] }); toast('Removed'); reload(); });
  const connected = (net, account) => s.configured[net] && h('p', { class: 'small', style: 'margin:0 0 10px' }, h('span', { class: 'pill live' }, 'Connected'), account ? ` as ${account}` : ' (use Test to check)');

  // GitHub
  const interval = h('select', { style: 'width:auto' }, [15, 30, 60].map(m => h('option', { value: m, selected: m === s.intervalMinutes }, m === 60 ? 'every hour' : `every ${m} minutes`)));
  body.append(h('div', { class: 'card' },
    h('h2', {}, 'GitHub (sends the scheduled posts)'),
    h('div', { style: 'display:grid;gap:8px;margin-bottom:14px' },
      statusLine(ov.ready, ov.ready ? 'Queue set up: the <code>social</code> branch of your repository (kept in <code>social-queue/</code> in the HugoDesk folder).' : 'The queue is not set up yet.'),
      statusLine(ov.workflow.installed && ov.workflow.upToDate, !ov.workflow.installed ? 'The workflow is not installed.' : ov.workflow.upToDate ? 'Workflow installed: <code>.github/workflows/social-posts.yml</code>.' : 'The workflow is out of date.'),
      statusLine(ov.gh.installed && ov.gh.loggedIn, !ov.gh.installed ? 'GitHub CLI not installed (needed to send the keys to GitHub automatically).' : ov.gh.loggedIn ? 'GitHub CLI signed in.' : 'GitHub CLI installed but not signed in: run <code>gh auth login</code>.'),
      statusLine(!!s.secretsSentAt && !s.secretsOutdated, s.secretsSentAt ? `Keys sent to GitHub on ${fmtWhen(s.secretsSentAt)}${s.secretsOutdated ? ', but changed since' : ''}.` : 'Keys not sent to GitHub yet.')),
    h('div', { class: 'row' },
      !ov.ready && h('button', { class: 'btn primary', onclick: busy(async () => { await api('POST', '/api/social/setup'); toast('Queue set up'); reload(); }) }, '1. Set up the queue'),
      h('span', { class: 'muted' }, 'Check'), interval,
      h('button', { class: 'btn' + (ov.workflow.installed && ov.workflow.upToDate ? '' : ' primary'), onclick: busy(async () => {
        const r = await api('POST', '/api/social/install', { intervalMinutes: Number(interval.value) });
        toast('Workflow written. Commit and push the website (Site → Publish) to turn it on.');
        alert(`Added to the website:\n\n${r.files.join('\n')}\n\nThe workflow starts working once you commit and push the website (Site → Publish).`);
        reload();
      }) }, ov.workflow.installed ? 'Update workflow' : '2. Install workflow'),
      h('button', { class: 'btn' + (s.secretsSentAt && !s.secretsOutdated ? '' : ' primary'), onclick: busy(async () => {
        const r = await api('POST', '/api/social/secrets');
        const bad = r.results.filter(x => !x.ok);
        toast(bad.length ? `Failed: ${bad.map(x => `${x.name} (${x.error})`).join(', ')}` : 'Keys sent to GitHub', bad.length ? 'error' : ''); reload();
      }) }, '3. Send keys to GitHub')),
    h('p', { class: 'muted small', style: 'margin-top:10px' }, 'GitHub runs the check on its own servers, even when this PC is off. Each run takes under a minute; on a private repository that counts towards the free Actions minutes (about 1,500 a month when checking every 30 minutes). GitHub pauses scheduled workflows in a repository with no commits for 60 days.'),
    h('details', { class: 'field' }, h('summary', {}, 'Without the GitHub CLI: add the secrets by hand'),
      steps([
        'Install the CLI instead (easiest): run <code>winget install --id GitHub.cli</code>, then <code>gh auth login</code>, then restart the CMS.',
        'Or: on github.com open the repository → <b>Settings → Secrets and variables → Actions → New repository secret</b>, and add each one below with the same value you entered here (LinkedIn: <code>LINKEDIN_ACCESS_TOKEN</code> and <code>LINKEDIN_AUTHOR</code> come from the sign-in; use the CLI for those).',
      ]),
      h('p', {}, ov.secretNames.map(n => h('code', { style: 'margin-right:10px' }, n))))));

  // X
  const x = { apiKey: pw(s.x.hasKeys, 'API Key'), apiSecret: pw(s.x.hasKeys, 'API Key Secret'), accessToken: pw(s.x.hasKeys, 'Access Token'), accessSecret: pw(s.x.hasKeys, 'Access Token Secret') };
  body.append(h('div', { class: 'card' },
    h('h2', {}, 'X'), connected('x', s.x.account),
    h('details', { class: 'field', open: !s.configured.x }, h('summary', {}, 'How to get the keys'), steps([
      'Sign in at <a href="https://developer.x.com/en/portal/dashboard" target="_blank">developer.x.com</a> with your X account and create a Project with an App. Check X\'s current API plans: posting through the API may need a paid plan or credits.',
      'In the app: <b>User authentication settings → Set up</b>. App permissions: <b>Read and write</b>. Type: <b>Web App, Automated App or Bot</b>. Callback URL and website: your blog address.',
      '<b>Keys and tokens</b>: copy the <b>API Key and Secret</b>, then <b>Generate</b> the <b>Access Token and Secret</b> (after setting Read and write, or they cannot post).',
    ])),
    h('div', { class: 'fields' }, aField('API Key', x.apiKey, null, false), aField('API Key Secret', x.apiSecret, null, false),
      aField('Access Token', x.accessToken, null, false), aField('Access Token Secret', x.accessSecret, null, false)),
    h('div', { class: 'row', style: 'margin-top:12px' },
      h('button', { class: 'btn primary', onclick: busy(async () => {
        const v = Object.fromEntries(Object.entries(x).map(([k, el]) => [k, el.value.trim()]));
        if (Object.values(v).some(Boolean) && !Object.values(v).every(Boolean) && !s.x.hasKeys) return toast('Enter all four X keys', 'error');
        await api('PUT', '/api/social/settings', { x: v });
        const r = await api('POST', '/api/social/test', { network: 'x' }); toast(`X works: ${r.account}`); reload();
      }) }, 'Save & test'),
      s.configured.x && h('button', { class: 'btn', onclick: test('x') }, 'Test'),
      s.configured.x && h('button', { class: 'btn danger', onclick: remove('x') }, 'Remove'))));

  // Bluesky
  const bh = h('input', { value: s.bluesky.handle, placeholder: 'yourname.bsky.social' });
  const bp = pw(s.bluesky.hasPassword, 'xxxx-xxxx-xxxx-xxxx');
  const bs = h('input', { value: s.bluesky.service, placeholder: 'https://bsky.social' });
  body.append(h('div', { class: 'card' },
    h('h2', {}, 'Bluesky'), connected('bluesky', s.bluesky.account),
    h('details', { class: 'field', open: !s.configured.bluesky }, h('summary', {}, 'How to get an app password'), steps([
      'In Bluesky: <b>Settings → Privacy and security → App passwords → Add app password</b>. Name it "HugoDesk". Leave direct messages off.',
      'Copy the password (shown once) and paste it below with your handle. Never use your normal Bluesky password here.',
    ])),
    h('div', { class: 'fields' }, aField('Handle', bh, null, false), aField('App password', bp, null, false),
      aField('Server (optional)', bs, 'Only if your account is not on bsky.social.', false)),
    h('div', { class: 'row', style: 'margin-top:12px' },
      h('button', { class: 'btn primary', onclick: busy(async () => {
        await api('PUT', '/api/social/settings', { bluesky: { handle: bh.value, appPassword: bp.value, service: bs.value } });
        const r = await api('POST', '/api/social/test', { network: 'bluesky' }); toast(`Bluesky works: ${r.account}`); reload();
      }) }, 'Save & test'),
      s.configured.bluesky && h('button', { class: 'btn danger', onclick: remove('bluesky') }, 'Remove'))));

  // LinkedIn
  const lid = h('input', { value: s.linkedin.clientId, placeholder: '86abc123def456' });
  const lsec = pw(s.linkedin.hasClientSecret, 'Primary Client Secret');
  const lver = h('input', { value: s.linkedin.version, placeholder: 'default', style: 'max-width:160px' });
  const days = s.linkedin.expiresAt ? Math.floor((new Date(s.linkedin.expiresAt) - Date.now()) / 86400000) : null;
  body.append(h('div', { class: 'card' },
    h('h2', {}, 'LinkedIn'),
    s.linkedin.connected && h('p', { class: 'small', style: 'margin:0 0 10px' }, h('span', { class: 'pill ' + (days > 10 ? 'live' : 'draft') }, days < 0 ? 'Expired' : 'Connected'),
      ` as ${s.linkedin.account}. ${days < 0 ? 'Reconnect to keep posting.' : `The sign-in lasts until ${fmtDate(s.linkedin.expiresAt)} (${days} days); LinkedIn allows 60 days, then reconnect and send the keys to GitHub again.`}`),
    h('details', { class: 'field', open: !s.linkedin.connected }, h('summary', {}, 'How to set up LinkedIn (once)'), steps([
      'Go to <a href="https://www.linkedin.com/developers/apps/new" target="_blank">linkedin.com/developers</a> → <b>Create app</b>. LinkedIn asks for a company Page to link the app to; any Page you manage works (it is not where you post).',
      'Tab <b>Products</b>: request <b>Share on LinkedIn</b> and <b>Sign In with LinkedIn using OpenID Connect</b> (both are approved straight away).',
      `Tab <b>Auth</b>: under <b>Authorized redirect URLs</b> add <code>${s.redirectUri}</code>. Copy the <b>Client ID</b> and <b>Primary Client Secret</b> below.`,
      'Save, then click <b>Connect LinkedIn</b> and allow access. Posts go to your personal profile.',
    ])),
    h('div', { class: 'fields' }, aField('Client ID', lid, null, false), aField('Client Secret', lsec, null, false),
      aField('API version (optional)', lver, 'Only change this if LinkedIn reports that the version is not accepted any more (format YYYYMM).', false)),
    h('div', { class: 'row', style: 'margin-top:12px' },
      h('button', { class: 'btn', onclick: busy(async () => { await api('PUT', '/api/social/settings', { linkedin: { clientId: lid.value, clientSecret: lsec.value, version: lver.value } }); toast('Saved'); reload(); }) }, 'Save'),
      h('button', { class: 'btn primary', onclick: busy(async () => {
        await api('PUT', '/api/social/settings', { linkedin: { clientId: lid.value, clientSecret: lsec.value, version: lver.value } });
        const { url } = await api('POST', '/api/social/linkedin/start');
        location.href = url;
      }) }, s.linkedin.connected ? 'Reconnect LinkedIn' : 'Connect LinkedIn'),
      s.linkedin.connected && h('button', { class: 'btn', onclick: test('linkedin') }, 'Test'),
      s.linkedin.connected && h('button', { class: 'btn danger', onclick: remove('linkedin') }, 'Disconnect'))));
}

// ---------- Raw file editing (keeps comments): the site config and every data file
routes.advanced = async params => {
  const { files } = await api('GET', '/api/raw/files');
  // A template of the website (layout:…, opened from Plugins for a feature the site has its own version of)
  const asked = params.get('file') || '';
  if (/^layout:.+\.html$/i.test(asked)) files.push({ id: asked, label: 'layouts/' + asked.slice(7) });
  const name = files.some(f => f.id === asked) ? asked : 'config';
  const { text, format } = await api('GET', '/api/raw?file=' + encodeURIComponent(name));
  const ta = h('textarea', { value: text, spellcheck: false, style: 'font-family:var(--mono);font-size:13px;min-height:70vh', oninput: () => setDirty() });
  const body = pageShell({
    title: 'Raw files',
    intro: format === 'html'
      ? 'A Hugo template of your website, exactly like in VS Code. It is not checked before it is saved: open the preview afterwards to see that the site still builds. ' +
        'A backup is saved in the HugoDesk <code>backups/</code> folder on every save. <a href="#/addons">← Plugins</a>'
      : `Edit the files directly, exactly like in VS Code (${format.toUpperCase()}). Comments are kept here and the text is checked before it is saved. ` +
        'The form screens change only the settings you edit, so comments and order are kept (TOML and YAML). A backup is saved in the HugoDesk <code>backups/</code> folder on every save.',
    actions: [h('select', { style: 'width:auto', onchange: e => (location.hash = '#/advanced?file=' + encodeURIComponent(e.target.value)) },
      files.map(f => h('option', { value: f.id, selected: f.id === name }, f.label)))],
    onSave: () => api('PUT', '/api/raw?file=' + encodeURIComponent(name), { text: ta.value }),
  });
  body.append(ta);
};

// ---------- Theme settings: everything under [params], with a form built from what is there
routes.params = async () => {
  const { config } = await api('GET', '/api/config');
  await contentList();
  config.params ??= {};
  const body = pageShell({
    title: 'Theme settings',
    intro: 'The <code>params</code> section of the site config: the settings your theme reads (logo, social links, colours, author…). ' +
      'The form below is built from what is already there; use <b>+ Add setting</b> for options from your theme\'s documentation.' + configNote(),
    onSave: () => api('PUT', '/api/config', { config }),
  });
  // Site information and Author: always shown (also when a setting isn't there yet: typing in it adds it), the rest below.
  // Logo and favicon: where the site already keeps them (Beacon: logo.image / logo.imageDark / favicon;
  // PaperMod and similar: label.icon / assets.favicon; a plain logo = "…"), else Beacon's names.
  const p = config.params;
  const logoIsText = typeof p.logo === 'string';
  const paperLogo = !p.logo && p.label && typeof p.label === 'object' && 'icon' in p.label;
  const paperFavicon = !('favicon' in p) && p.assets && typeof p.assets === 'object' && 'favicon' in p.assets;
  const logoKeys = logoIsText ? { light: 'logo' } : paperLogo ? { light: 'label.icon' } : { light: 'logo.image', dark: 'logo.imageDark', height: 'logo.height' };
  const faviconKey = paperFavicon ? 'assets.favicon' : 'favicon';
  // Shown here, so left out of "Other theme settings" (only whole top-level settings; groups with more in them stay there too)
  // The sidebar has its own page (Site & design → Sidebar)
  const sidebarPage = isBeacon() || HD.themeSidebar;
  const covered = ['tagline', 'author', 'description', ...(sidebarPage ? ['sidebar'] : []),
    ...(faviconKey === 'favicon' ? ['favicon'] : []),
    ...(logoIsText || (p.logo && typeof p.logo === 'object' && Object.keys(p.logo).every(k => ['image', 'imageDark', 'height'].includes(k))) || !p.logo ? ['logo'] : [])];
  const tip = k => 'Setting: ' + k;
  const siteCard = h('div', { class: 'card' },
    h('h2', {}, 'Site information'),
    h('p', { class: 'muted small', style: 'margin-top:-4px' }, 'The name and look of the site in the header and the browser tab.'),
    // One grid on the whole config: the title is at the top of it, the rest under params.
    renderFields([
      { key: 'title', label: 'Title', tip: 'Setting: title (top of the config)', help: 'The site\'s name: in the header, the browser tab and search results.' },
      { key: 'tagline', label: 'Tagline', tip: tip('tagline'), help: 'A short line about you or the site, e.g. under the site name in the header.' },
      { key: faviconKey, label: 'Favicon', type: 'image', folder: 'images/favicon', tip: tip(faviconKey), help: 'The small icon in the browser tab: a square PNG or ICO, at least 48 × 48 pixels.' },
      { key: logoKeys.light, label: logoKeys.dark ? 'Logo for light mode' : 'Logo', type: 'image', folder: 'images', tip: tip(logoKeys.light),
        help: logoKeys.dark ? 'Shown in the header. Empty: the title (and tagline) are shown as text instead.' : 'Shown in the header.' },
      logoKeys.dark && { key: logoKeys.dark, label: 'Logo for dark mode', type: 'image', folder: 'images', tip: tip(logoKeys.dark),
        help: 'Used when the site is shown in dark mode. Empty: the light logo is used, which may be hard to read on a dark background.' },
      logoKeys.height && { key: logoKeys.height, label: 'Logo height (pixels)', type: 'number', placeholder: '48', tip: tip(logoKeys.height), help: 'Optional. How tall the logo is in the header.' },
    ].filter(Boolean).map(f => f.key === 'title' ? f : { ...f, key: 'params.' + f.key }), config));
  const authorCard = h('div', { class: 'card' },
    h('h2', {}, 'Author'),
    h('p', { class: 'muted small', style: 'margin-top:-4px' }, 'Who writes the site. Themes show these on posts and in the information for search engines.'),
    renderFields([
      { key: 'author', label: 'Full name', tip: tip('author'), help: 'Your name as shown on posts and in the page information for search engines.' },
      { key: 'description', label: 'About the author', type: 'textarea', wide: true, tip: tip('description'),
        help: 'One or two sentences. Also used as the site\'s description by search engines and when the site is shared.' },
    ], p));
  const box = h('div');
  const draw = () => {
    const fields = inferFields(config.params, covered);
    box.replaceChildren(fields.length ? renderFields(fields, config.params) : h('p', { class: 'muted' }, 'No other theme settings yet. Your theme\'s README lists the ones it supports.'));
  };
  draw();
  body.append(siteCard, authorCard,
    h('div', { class: 'card' }, h('h2', {}, 'Other theme settings'),
      sidebarPage && 'sidebar' in p && h('p', { class: 'muted small', style: 'margin-top:-4px' }, 'The sidebar settings have their own page: ', h('a', { href: '#/sidebar' }, 'Site & design → Sidebar'), '.'),
      box, addFieldButton(config.params, () => { setDirty(); draw(); }, '+ Add setting')));
};

// ---------- Data files: every TOML / YAML / JSON file in data/, with a form built from its contents
routes.data = async params => {
  const { files } = await api('GET', '/api/data/files');
  const name = files.some(f => f.name === params.get('file')) ? params.get('file') : null;
  const newFile = h('button', { class: 'btn', onclick: async () => {
    const n = (prompt(`Name of the new data file (in data/), e.g. team.${HD.configFormat === 'yaml' ? 'yaml' : HD.configFormat}`, '') || '').trim();
    if (!n) return;
    try { const r = await api('POST', '/api/data/new', { name: n }); location.hash = '#/data?file=' + encodeURIComponent(r.name); } catch (e) { fail(e); }
  } }, '+ New data file');
  if (!name) {
    const body = pageShell({ title: 'Data files',
      intro: 'Files in <code>data/</code> hold lists and settings that your templates read with <code>hugo.Data</code> (or <code>.Site.Data</code>), for example team members, links or events.',
      actions: [newFile] });
    body.append(h('div', { class: 'card' }, files.length
      ? h('table', {}, h('tbody', {}, files.map(f => h('tr', {},
          h('td', {}, h('a', { class: 'title-link', href: '#/data?file=' + encodeURIComponent(f.name) }, 'data/' + f.name)),
          h('td', { class: 'muted' }, f.format.toUpperCase()),
          h('td', { style: 'text-align:right' }, h('a', { class: 'btn small', href: '#/data?file=' + encodeURIComponent(f.name) }, 'Edit'), ' ',
            h('a', { class: 'btn small ghost', href: '#/advanced?file=' + encodeURIComponent('data:' + f.name) }, 'Raw'))))))
      : h('p', { class: 'muted' }, 'There are no data files yet.')));
    return;
  }
  const { data } = await api('GET', '/api/data?name=' + encodeURIComponent(name));
  // A data file can be one list at the top (YAML/JSON): edit it as a list and save it back as a list
  const isList = Array.isArray(data);
  const holder = isList ? { items: data } : data;
  const body = pageShell({
    title: 'data/' + name,
    intro: /.ya?ml$/i.test(name) && !isList
      ? 'Only the values you change are rewritten; comments are kept.'
      : 'Saving rewrites the file neatly; comments are only kept at the very top. To keep all comments, use <a href="#/advanced?file=' + encodeURIComponent('data:' + name) + '">Raw</a>.',
    actions: [h('a', { class: 'btn ghost', href: '#/data' }, '← All data files'), h('a', { class: 'btn ghost', href: '#/advanced?file=' + encodeURIComponent('data:' + name) }, 'Raw')],
    onSave: () => api('PUT', '/api/data?name=' + encodeURIComponent(name), { data: isList ? holder.items : holder }),
  });
  const box = h('div');
  const draw = () => {
    const fields = isList ? [inferField('items', holder.items.length ? holder.items : [{ name: '' }])] : inferFields(holder, []);
    if (isList) Object.assign(fields[0], { label: 'Items', addLabel: 'Add item' });
    box.replaceChildren(fields.length ? renderFields(fields, holder) : h('p', { class: 'muted' }, 'This file is empty. Add a field to start.'));
  };
  draw();
  body.append(h('div', { class: 'card' }, box, !isList && addFieldButton(holder, () => { setDirty(); draw(); })));
};

// =====================================================================================
// Add-ons (addons.js on the server): extra features for any theme, installed as website-level files.
// The Add-ons screen activates / deactivates them; active add-ons with settings get their own screen
// (built from the "screen" in their addon.json) under "Add-ons" in the menu.
// =====================================================================================
const escHtml = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/** Screens of add-ons with type "custom" in their addon.json */
const ADDON_CUSTOM = {};
let ADDONS = { list: [], theme: '', hooks: { files: [], problems: [] }, editor: new Set() };
/** Editor extras (link card button, table of contents in the sidebar) of add-ons that are active, or built into the theme / site */
const editorHas = name => ADDONS.editor.has(name);
/**
 * Where HugoDesk manages a feature the theme has built in (state "theme") or the website has its own version of
 * (state "site"): addon.json "manage", for this site's preset and state. Nothing known: Theme settings, which shows
 * every option of any theme. The site's own version is a template in its layouts/ folder: also a link to edit it.
 */
function manageLinks(a) {
  const on = p => !p || (p.startsWith('!') ? !HD.features[p.slice(1)] : !!HD.features[p]); // "beacon" / "!beacon" (other presets)
  const links = (a.manage || []).filter(m => on(m.preset) && (!m.state || m.state === a.state));
  if (!links.length) links.push({ href: '#/params', label: 'Theme settings', note: 'the options for this in your config' });
  const own = a.state === 'site' && /^layouts\/(.+\.html)$/i.exec(a.where || '');
  if (own) links.push({ href: '#/advanced?file=' + encodeURIComponent('layout:' + own[1]), label: 'Edit ' + own[1].split('/').pop(), note: `your website's own template (${a.where})` });
  return links;
}

const ADDON_STATE = {
  active: ['Active', 'ok'], available: ['Available', ''], theme: ['Built into your theme', 'info'], site: ['Already in your site', 'info'],
};

async function loadAddons() {
  try {
    const st = await api('GET', '/api/addons');
    ADDONS = { ...st, list: st.addons, editor: new Set(st.addons.filter(a => a.state !== 'available').flatMap(a => a.editor || [])) };
  } catch { /* the Add-ons screen shows the error */ }
  // A screen per active add-on with settings: #/addon-<id>
  for (const a of ADDONS.list) {
    if (a.state !== 'active' || !a.screen) continue;
    const s = a.screen;
    if (s.type === 'custom') routes['addon-' + a.id] = ADDON_CUSTOM[a.id] || routes.addons;
    else if (s.type === 'data') routes['addon-' + a.id] = dataView({ name: s.file, title: s.title || a.name, intro: s.intro || '', listKey: s.listKey, fields: s.fields,
      settings: s.settings === 'speakerProfiles' ? speakerProfileSettings('params.hugodesk.speaking') : s.settings,
      dated: s.dated !== false,
      newItem: () => ({ ...(s.dated !== false && { date: new Date().toISOString().slice(0, 10) }), ...(s.newItem || {}) }) });
    else routes['addon-' + a.id] = configView({ title: s.title || a.name, intro: s.intro || '', fields: s.fields });
  }
  drawAddonNav();
}

// ---------- Menu groups that fold in and out (click the group heading). Folded groups are remembered in this browser;
// a folded group still shows the page you are on.
const NAV_FOLD_KEY = 'hugodesk-nav-folded';
const navFolded = () => { try { return new Set(JSON.parse(localStorage.getItem(NAV_FOLD_KEY) || '[]')); } catch { return new Set(); } };
function drawNavGroups() {
  const folded = navFolded();
  for (const g of document.querySelectorAll('#nav .nav-group')) {
    const name = g.textContent.trim(), isFolded = folded.has(name);
    g.setAttribute('role', 'button');
    g.tabIndex = 0;
    g.setAttribute('aria-expanded', String(!isFolded));
    g.title = isFolded ? `Show the ${name} items` : `Hide the ${name} items`;
    g.classList.toggle('is-collapsed', isFolded);
    for (let n = g.nextElementSibling; n && !n.classList.contains('nav-group'); n = n.nextElementSibling)
      if (n.tagName === 'A') n.classList.toggle('nav-folded', isFolded);
  }
}
function toggleNavGroup(g) {
  const folded = navFolded(), name = g.textContent.trim();
  folded.has(name) ? folded.delete(name) : folded.add(name);
  try { localStorage.setItem(NAV_FOLD_KEY, JSON.stringify([...folded])); } catch { /* storage off: only for this visit */ }
  drawNavGroups();
}
$('#nav').addEventListener('click', e => { const g = e.target.closest('.nav-group'); if (g) toggleNavGroup(g); });
$('#nav').addEventListener('keydown', e => {
  const g = e.target.closest('.nav-group');
  if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggleNavGroup(g); }
});
drawNavGroups();

// ---------- Quick search (Ctrl+K, or Search… at the top of the menu): jump to any screen in the menu (also the
// add-on screens, and only those this site has), or open a post or page by its title.
function quickSearchItems() {
  const screens = [];
  let group = '';
  for (const n of document.querySelectorAll('#nav > *')) {
    if (n.classList.contains('nav-group')) { group = n.textContent.trim(); continue; }
    if (n.tagName === 'A' && !n.hidden) screens.push({ label: n.textContent.trim(), hint: group || 'Menu', href: n.getAttribute('href'), kind: 'screen' });
  }
  const content = (state.content || []).map(i => ({ label: i.title || i.path, hint: i.kind === 'post' ? 'Post' + (i.draft ? ' · draft' : '') : 'Page', href: editHref(i), kind: i.kind }));
  return [...screens, ...content];
}
async function openQuickSearch() {
  if (HD.needsSite) return; // the welcome screen: no website yet, so nothing to search
  if ($('.qs-overlay')) { $('.qs-overlay input').focus(); return; }
  if (!HD.needsSite) contentList().then(() => { if (box.isConnected) draw(); }).catch(() => {}); // posts and pages (once loaded)
  const input = h('input', { type: 'search', placeholder: 'Find a screen, post or page…', 'aria-label': 'Find a screen, post or page', autocomplete: 'off', spellcheck: false });
  const list = h('ul', { class: 'qs-list', role: 'listbox', 'aria-label': 'Results' });
  const box = h('div', { class: 'qs-box', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Quick search' }, input, list,
    h('div', { class: 'qs-help muted small' }, '↑ ↓ to choose · Enter to open · Esc to close'));
  const overlay = h('div', { class: 'qs-overlay', onclick: e => { if (e.target === overlay) close(); } }, box);
  let shown = [], cur = 0;
  const close = () => { overlay.remove(); };
  const go = it => { if (!it) return; close(); location.hash = it.href; };
  function draw() {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    const all = quickSearchItems();
    shown = (words.length ? all.filter(it => { const t = (it.label + ' ' + it.hint).toLowerCase(); return words.every(w => t.includes(w)); }) : all.filter(it => it.kind === 'screen')).slice(0, 40);
    cur = Math.min(cur, Math.max(0, shown.length - 1));
    list.replaceChildren(...(shown.length ? shown.map((it, i) => h('li', {
      class: 'qs-item' + (i === cur ? ' active' : ''), role: 'option', 'aria-selected': String(i === cur),
      onmousemove: () => { if (cur !== i) { cur = i; draw(); } }, onclick: () => go(it),
    }, h('span', { class: 'qs-label' }, it.label), h('span', { class: 'qs-hint' }, it.hint))) : [h('li', { class: 'qs-empty muted' }, 'Nothing found')]));
    list.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }
  input.addEventListener('input', () => { cur = 0; draw(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); cur = Math.min(cur + 1, shown.length - 1); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); cur = Math.max(cur - 1, 0); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); go(shown[cur]); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  document.body.append(overlay);
  draw();
  input.focus();
}
window.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); openQuickSearch(); }
});
$('#nav-search')?.addEventListener('click', openQuickSearch);

/** Menu: an "Add-ons" group with the active add-ons' screens, just above "Site" */
function drawAddonNav() {
  document.querySelectorAll('#nav .addon-nav').forEach(n => n.remove());
  const items = ADDONS.list.filter(a => a.state === 'active' && a.screen);
  const link = a => h('a', { class: 'addon-nav', id: 'nav-addon-' + a.id, href: '#/addon-' + a.id, 'data-view': 'addon-' + a.id }, a.screen.label || a.name);
  const group = name => [...document.querySelectorAll('#nav .nav-group')].find(g => g.textContent.trim() === name);
  // Maintenance mode is a tool: it goes at the end of the Tools section
  const tools = group('Tools');
  const maint = items.find(a => a.id === 'maintenance');
  if (maint && tools) {
    let last = tools;
    for (let n = tools.nextElementSibling; n && !n.classList.contains('nav-group'); n = n.nextElementSibling) last = n;
    last.after(link(maint));
    tools.hidden = false; // also when WordPress import and Backup are switched off
  }
  // The other add-on screens: a "Site add-ons" group just above "Publish"
  const rest = items.filter(a => !(a === maint && tools));
  if (rest.length) {
    const nodes = [h('div', { class: 'nav-group addon-nav' }, 'Site add-ons'), ...rest.map(link)];
    const before = group('Publish');
    if (before) before.before(...nodes); else $('#nav').append(...nodes);
  }
  drawNavGroups();
  // highlight the current one
  const cur = (location.hash.slice(2).split('?')[0]) || '';
  document.querySelectorAll('#nav a.addon-nav').forEach(x => x.classList.toggle('active', x.dataset.view === cur));
  if (maint) api('GET', '/api/maintenance').then(s => markMaintenance(s.enabled)).catch(() => {});
  else markMaintenance(false);
}

routes.addons = async () => {
  await loadAddons();
  const body = pageShell({
    title: 'Plugins',
    intro: 'Extra features for <strong>any</strong> theme. Activating one copies a few files into your website (never into the theme), ' +
      'so a theme update can\'t remove them. Deactivating removes exactly those files again; your pages, data and settings are kept, ' +
      `so activating it later brings everything back. Your theme: <strong>${escHtml(ADDONS.theme || '(none found)')}</strong>.`,
  });
  if (!ADDONS.list.length) { body.append(h('div', { class: 'card' }, h('p', {}, 'No add-ons found in the HugoDesk folder (addons/).'))); return; }

  const busy = new Set();
  async function act(a, install) {
    let what = install
      ? `Activate ${a.name}?\n\n${a.details || a.description}\n\nOnly files in your website change; nothing goes live until you build and publish.`
      : `Deactivate ${a.name}?\n\nIts files are removed from your website (files you changed go to HugoDesk's trash). Your pages, data and settings are kept.`;
    // Deactivating: warn when pages still use the add-on's shortcodes (Hugo can't build the site without them)
    let force = false;
    if (!install) {
      let uses = [];
      try { uses = (await api('GET', '/api/addons/uses?id=' + encodeURIComponent(a.id))).uses || []; } catch { /* the server checks again */ }
      if (uses.length) {
        const files = [...new Set(uses.map(u => u.file))];
        const codes = [...new Set(uses.map(u => `{{< ${u.shortcode} >}}`))].join(', ');
        const lines = uses.slice(0, 12).map(u => `  • ${u.file} (line ${u.line}${u.count > 1 ? `, ${u.count}×` : ''})`);
        if (uses.length > 12) lines.push(`  • … and ${uses.length - 12} more`);
        what = `⚠ Deactivate ${a.name}? ${files.length === 1 ? 'A page still uses' : files.length + ' pages still use'} its shortcode ${codes}:\n\n${lines.join('\n')}\n\n` +
          `After deactivating, your site no longer builds (preview and publishing fail) until you remove ${codes} from ${files.length === 1 ? 'this page' : 'these pages'}.\n\n` +
          'Cancel to keep the add-on and edit those pages first, or OK to deactivate anyway.';
        force = true;
      }
    }
    if (!confirm(what)) return;
    busy.add(a.id); draw();
    try {
      const r = await api('POST', install ? '/api/addons/install' : '/api/addons/uninstall', { id: a.id, force });
      const notes = [];
      if (r.created?.length) notes.push('created ' + r.created.join(', '));
      if (r.movedToTrash?.length) notes.push(`changed files moved to the trash: ${r.movedToTrash.join(', ')}`);
      if (r.keptContent?.length) notes.push('kept ' + r.keptContent.join(', '));
      toast(`${a.name} ${install ? 'activated' : 'deactivated'}${notes.length ? ' · ' + notes.join(' · ') : ''}`);
      for (const p of r.problems || []) toast(p, 'error');
    } catch (e) { fail(e); }
    busy.delete(a.id);
    await loadAddons(); draw();
  }

  // Update an active add-on to HugoDesk's current version; files you changed yourself are kept
  async function update(a) {
    const u = a.update || { files: [], kept: [], config: [], create: [] };
    const list = (title, items) => items.length ? `\n\n${title}\n${items.slice(0, 12).map(f => '  • ' + f).join('\n')}${items.length > 12 ? `\n  • … and ${items.length - 12} more` : ''}` : '';
    const msg = `Update ${a.name} to the version in this HugoDesk?` +
      list('These files get the new version:', u.files) +
      list('These files you changed yourself are kept as they are (they don\'t get the new version):', u.kept) +
      list('New settings, set to their default:', u.config) + list('Created:', u.create) +
      '\n\nA copy of every replaced file goes to HugoDesk\'s backups/ folder. Nothing goes live until you publish.';
    if (!confirm(msg)) return;
    busy.add(a.id); draw();
    try {
      const r = await api('POST', '/api/addons/update', { id: a.id });
      const n = r.updated.length + r.added.length + r.removed.length;
      const notes = [];
      if (n) notes.push(`${n} file${n === 1 ? '' : 's'} updated`);
      if (r.kept.length) notes.push(`kept your changes in ${r.kept.join(', ')}`);
      if (r.config.length) notes.push(`new settings: ${r.config.join(', ')}`);
      if (r.created.length) notes.push(`created ${r.created.join(', ')}`);
      toast(`${a.name} updated${notes.length ? ' · ' + notes.join(' · ') : ''}`);
      for (const p of r.problems || []) toast(p, 'error');
    } catch (e) { fail(e); }
    busy.delete(a.id);
    await loadAddons(); draw();
  }

  const list = h('div');
  const draw = () => {
    // Add-ons HugoDesk can't install (install: false) are only listed when the theme or website has them
    const shown = ADDONS.list.filter(a => a.install !== false || a.state !== 'available');
    const groups = [...new Set(shown.map(a => a.group))];
    list.replaceChildren(...groups.map(g => h('div', { class: 'card' }, h('h2', {}, g),
      h('div', { class: 'addon-list' }, shown.filter(a => a.group === g).map(a => {
        const [label, cls] = ADDON_STATE[a.state] || [a.state, ''];
        const btns = [];
        if (a.state === 'active' && a.update) btns.push(h('button', { class: 'btn small primary', disabled: busy.has(a.id), onclick: () => update(a),
          title: 'Get the newer version of this add-on that comes with this HugoDesk' }, busy.has(a.id) ? 'Updating…' : 'Update'));
        if (a.state === 'active' && a.screen) btns.push(h('a', { class: 'btn small', href: '#/addon-' + a.id }, 'Settings →'));
        if (a.state === 'available') btns.push(h('button', { class: 'btn small primary', disabled: busy.has(a.id), onclick: () => act(a, true) }, busy.has(a.id) ? 'Activating…' : 'Activate'));
        if (a.state === 'active') btns.push(h('button', { class: 'btn small danger', disabled: busy.has(a.id), onclick: () => act(a, false) }, busy.has(a.id) ? 'Deactivating…' : 'Deactivate'));
        // Built into the theme, or the website's own version: where HugoDesk manages it
        const manage = a.state === 'theme' || a.state === 'site' ? manageLinks(a) : [];
        manage.forEach((m, i) => btns.push(h('a', { class: 'btn small' + (i === 0 ? ' primary' : ''), href: m.href, title: m.note || '' }, m.label + ' →')));
        return h('div', { class: 'addon-item is-' + a.state },
          h('div', { class: 'addon-head' }, h('strong', {}, a.name), h('span', { class: 'pill addon-pill ' + cls }, label),
            a.state === 'active' && a.update && h('span', { class: 'pill addon-pill warn', title: 'HugoDesk has a newer version of this add-on' }, 'Update available')),
          h('p', { class: 'addon-desc' }, a.description),
          a.state === 'active' && a.update && h('p', { class: 'small', style: 'color:var(--warn)' },
            `A newer version is available${a.update.files.length ? ` (${a.update.files.length} file${a.update.files.length === 1 ? '' : 's'})` : ''}.` +
            (a.update.kept.length ? ` Files you changed are kept: ${a.update.kept.join(', ')}.` : '')),
          a.state === 'theme' && h('p', { class: 'small muted' }, `Your theme already has this (${a.where}), so the add-on isn't needed. Manage your theme's own version in HugoDesk:`),
          a.state === 'site' && h('p', { class: 'small muted' }, `Your website already has its own version (${a.where}), so the add-on isn't needed. Manage your own version in HugoDesk:`),
          manage.length > 0 && h('ul', { class: 'small addon-manage' }, manage.map(m => h('li', {}, h('a', { href: m.href }, m.label), m.note ? ': ' + m.note : ''))),
          a.state === 'available' && a.details && h('p', { class: 'small muted' }, a.details),
          a.changed?.length > 0 && h('p', { class: 'small', style: 'color:var(--warn)' }, `You changed: ${a.changed.join(', ')}. These are kept (moved to the trash) when you deactivate.`),
          a.missing?.length > 0 && h('p', { class: 'small', style: 'color:var(--danger)' }, `Missing files: ${a.missing.join(', ')}. Click Update to restore them.`),
          btns.length > 0 && h('div', { class: 'row addon-actions' }, btns));
      })))));
  };
  draw();

  // Accent colour of the add-ons (links, highlights), stored as params.hugodesk.accent
  const { config } = await api('GET', '/api/config');
  const accent = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(config.params?.hugodesk?.accent || '') ? config.params.hugodesk.accent : '#2563eb' });
  const accentCard = h('div', { class: 'card' }, h('h2', {}, 'Look'),
    h('p', { class: 'muted' }, 'Add-ons follow the light / dark mode of your visitors and of themes with a dark-mode switch. Pick the colour used for links and highlights to match your theme.'),
    h('div', { class: 'row', style: 'gap:10px;align-items:center' }, accent,
      h('button', { class: 'btn small', onclick: async () => {
        try { const { config: c } = await api('GET', '/api/config'); c.params ??= {}; c.params.hugodesk ??= {}; c.params.hugodesk.accent = accent.value; await api('PUT', '/api/config', { config: c }); toast('Accent colour saved'); }
        catch (e) { fail(e); }
      } }, 'Save colour'),
      h('button', { class: 'btn small ghost', onclick: async () => {
        try { const { config: c } = await api('GET', '/api/config'); if (c.params?.hugodesk) delete c.params.hugodesk.accent; await api('PUT', '/api/config', { config: c }); accent.value = '#2563eb'; toast('Default colour restored'); }
        catch (e) { fail(e); }
      } }, 'Default')));

  // Hooks: which theme templates got marked lines, and whether the theme changed since
  const hk = ADDONS.hooks || { files: [], problems: [] };
  const hooksCard = h('div', { class: 'card' }, h('h2', {}, 'How add-ons are placed in your theme'),
    h('p', { class: 'muted' }, 'Add-ons that show something on every page (styles, top bar, sidebar) need a few marked lines in the template that builds your pages. ' +
      'HugoDesk adds them to a copy of that template in your website\'s layouts/ folder; Hugo then uses the copy instead of the theme\'s.'),
    hk.files.length ? h('ul', { class: 'small' }, hk.files.map(f => h('li', {}, h('code', {}, f.path), f.created ? ' (copy of the theme\'s template)' : ' (your own template)',
      f.outdated && h('strong', { style: 'color:var(--warn)' }, ' · the theme\'s version changed since: update below')))) : h('p', { class: 'small muted' }, 'None needed right now.'),
    ...(hk.problems || []).map(p => h('p', { class: 'small', style: 'color:var(--danger)' }, p)),
    h('button', { class: 'btn small', onclick: async () => {
      if (hk.files.some(f => f.outdated) && !confirm('Update the copies to the theme\'s new version? Changes you made yourself in those copies are replaced (a backup is made).')) return;
      try {
        // an outdated copy is re-made from the theme: remove it first (it only differs by our lines + the theme update)
        const r = await api('POST', '/api/addons/sync', { refresh: true });
        toast(r.problems?.length ? r.problems.join(' ') : 'Add-on placement checked and up to date', r.problems?.length ? 'error' : undefined);
        routes.addons();
      } catch (e) { fail(e); }
    } }, 'Check and update placement'));

  body.append(list, accentCard, hooksCard);
};

// ---------- Maintenance mode add-on (maintenance.js does the work)
/** Red "ON" badge on the Maintenance mode menu item and a red notice in the top bar, so you don't forget it is on */
function markMaintenance(on) {
  const notice = document.getElementById('topbar-maint');
  if (notice) notice.hidden = !on;
  const a = document.getElementById('nav-addon-maintenance');
  if (!a) return;
  a.classList.toggle('maint-on', !!on);
  a.title = on ? 'Maintenance mode is ON: visitors see the maintenance page' : '';
}

ADDON_CUSTOM.maintenance = async () => {
  const st = await api('GET', '/api/maintenance');
  markMaintenance(st.enabled);
  const body = pageShell({
    title: 'Maintenance mode',
    // Save changes at the top, like the post editor (also Ctrl+S); while maintenance is on, saving also publishes
    saveLabel: st.enabled ? 'Save and publish' : 'Save changes',
    onSave: () => saveChanges(),
    intro: 'Shows a single maintenance page for <strong>every address</strong> of the live website, for example while you rework the site. ' +
      'Turning it on or off publishes straight away: HugoDesk commits only the maintenance files and pushes them. ' +
      'Azure shows the change after the GitHub build, usually within a few minutes. Your other changes are not committed.',
  });
  const s = st.settings;
  const title = h('input', { value: s.title, maxlength: 200, oninput: () => setDirty() });
  const message = h('textarea', { rows: 4, value: s.message, maxlength: 1000, oninput: () => setDirty() });
  const back = h('input', { value: s.back, maxlength: 200, placeholder: 'e.g. Back online on Friday at 18:00', oninput: () => setDirty() });
  const log = h('pre', { class: 'log', hidden: true });
  const field = (label, control, help) => h('div', { class: 'field wide' }, h('label', {}, label), control, help && h('div', { class: 'help' }, help));
  // Look: the website's own logo, fonts and colours (read from the site), with optional overrides
  const look = { useSite: true, logo: '', brand: '', bg: '', font: '', ...(s.style || {}) };
  const found = st.site || {};
  const sw = c => c ? h('span', { class: 'maint-swatch', style: `background:${c}`, title: c }) : null;
  const foundBox = h('div', { class: 'maint-found' },
    found.logo?.preview ? h('img', { class: 'maint-found-logo', src: found.logo.preview, alt: 'Logo' })
      : h('div', { class: 'maint-found-name' }, found.title || '', found.tagline && h('div', { class: 'muted small' }, found.tagline)),
    h('div', { class: 'small' },
      h('div', {}, h('b', {}, 'Logo: '), found.logo ? found.logo.src + (found.logo.tooLarge ? ' (too large to build in: over 400 KB)' : '') : "none set: the site's name is shown"),
      h('div', {}, h('b', {}, 'Fonts: '), [found.fonts?.body, found.fonts?.heading].filter((v, i, a) => v && a.indexOf(v) === i).join(' + ') || 'the system font',
        found.fonts?.google ? ' (Google Fonts)' : ''),
      h('div', { class: 'row', style: 'gap:6px;align-items:center' }, h('b', {}, 'Colours: '),
        ['brand', 'bg', 'text'].map(k => sw(found.colors?.light?.[k])), h('span', { class: 'muted small' }, ' (light mode, on a white card)')),
      found.error && h('div', { style: 'color:var(--danger)' }, found.error)));
  const lookFields = renderFields([
    { key: 'useSite', label: "Use the website's style (logo, fonts and colours)", type: 'bool', wide: true,
      help: 'Read from your website every time the page is saved, so it keeps following your theme. Off: a neutral look.' },
    { key: 'logo', label: 'Other logo (optional)', type: 'image', folder: 'images', help: 'Instead of the logo above. It is built into the page (at most 400 KB).' },
    { key: 'font', label: 'Other font (optional)', placeholder: found.fonts?.body || 'e.g. Inter', help: 'The name of a Google Font, e.g. Inter, Roboto, Poppins.' },
  ], look);
  // Colour overrides: empty = the colour found on the website (shown as the example value and in the swatch)
  const colorField = (key, label, help) => {
    const foundColor = found.colors?.light?.[key === 'brand' ? 'brand' : 'bg'] || '';
    const hex = v => /^#[0-9a-f]{6}$/i.test(v) ? v : /^#[0-9a-f]{3}$/i.test(v) ? '#' + v.slice(1).replace(/./g, c => c + c) : '#ffffff';
    const text = h('input', { value: look[key] || '', placeholder: foundColor ? `${foundColor} (from the website)` : '#rrggbb', oninput: e => {
      look[key] = e.target.value.trim(); setDirty(); picker.value = hex(look[key] || foundColor);
    } });
    const picker = h('input', { type: 'color', value: hex(look[key] || foundColor), oninput: e => { look[key] = text.value = e.target.value; setDirty(); } });
    const reset = h('button', { type: 'button', class: 'btn small ghost', title: 'Use the website’s colour again', onclick: () => { look[key] = text.value = ''; picker.value = hex(foundColor); setDirty(); } }, 'Reset');
    return h('div', { class: 'field' }, h('label', {}, label), h('div', { class: 'inline' }, picker, text, reset), h('div', { class: 'help' }, help));
  };
  lookFields.append(
    colorField('brand', 'Other accent colour (optional)', 'Top line, icon and the "back" note. Empty: the website’s accent colour.'),
    colorField('bg', 'Other background colour (optional)', 'Empty: the website’s background colour.'));

  const on = st.enabled;
  const statusBox = h('div', { class: 'maint-status ' + (on ? 'is-on' : 'is-off') },
    h('span', { class: 'maint-dot', 'aria-hidden': 'true' }),
    h('div', {},
      h('strong', {}, on ? 'Maintenance mode is ON' : 'The website is online'),
      h('div', { class: 'muted small' }, on
        ? 'Visitors see the maintenance page instead of the website.'
        : 'Every page is served as normal.'),
      !st.published && h('div', { class: 'small', style: 'color:var(--warn);margin-top:4px' },
        st.unpublishedFiles ? 'This state is saved on your PC but not published yet. Use the button again to publish it.'
          : `${st.ahead} commit(s) on your PC are not pushed yet.`)));

  async function change(enabled) {
    const ahead = st.ahead ? `\n\nNote: ${st.ahead} earlier commit(s) on your PC that are not on GitHub yet are pushed too.` : '';
    const msg = enabled
      ? 'Turn ON maintenance mode?\n\nThe live website will show only the maintenance page, for every address, a few minutes after the push.' + ahead
      : 'Turn OFF maintenance mode?\n\nThe live website will be back online as normal a few minutes after the push.' + ahead;
    if (!confirm(msg)) return;
    btn.disabled = saveText.disabled = true; btn.textContent = 'Publishing…';
    try {
      const r = await api('POST', '/api/maintenance', { enabled, title: title.value, message: message.value, back: back.value, style: look, publish: true });
      log.hidden = false; log.textContent = r.git?.out || '';
      if (r.git && r.git.code) toast('Saved, but publishing failed. See the git output below.', 'error');
      else toast(enabled ? 'Maintenance mode is ON. Live in a few minutes.' : 'Maintenance mode is OFF. The site is back online in a few minutes.');
      markMaintenance(r.enabled);
      setDirty(false); // the text and look were saved with it
      await ADDON_CUSTOM.maintenance();
      if (r.git) { const l = view.querySelector('pre.log'); if (l) { l.hidden = false; l.textContent = r.git.out; } }
    } catch (e) { fail(e); btn.disabled = saveText.disabled = false; btn.textContent = label; }
  }
  const label = on ? 'Turn OFF maintenance mode (back online)' : 'Turn ON maintenance mode';
  const btn = h('button', { class: 'btn ' + (on ? 'primary' : 'danger-solid'), onclick: () => change(!on) }, label);
  // Save the text and look (the button below, and Save changes at the top / Ctrl+S). While maintenance is on, the new
  // page is published right away. Returns false: it shows its own messages (pageShell then adds no "Saved").
  async function saveChanges() {
    if (on && !confirm('Publish the changes? The maintenance page on the live site is updated a few minutes after the push.')) return false;
    saveText.disabled = true;
    try {
      const r = await api('POST', '/api/maintenance', { enabled: on, title: title.value, message: message.value, back: back.value, style: look, publish: on });
      if (r.git) { log.hidden = false; log.textContent = r.git.out; }
      setDirty(false);
      toast(r.git?.code ? 'Saved, but publishing failed. See the git output below.' : on ? 'Saved and published' : 'Saved. It is used the next time you turn maintenance mode on.', r.git?.code ? 'error' : undefined);
    } catch (e) { fail(e); }
    saveText.disabled = false;
    return false;
  }
  const saveText = h('button', { class: 'btn', onclick: () => state.save() }, on ? 'Save and publish' : 'Save');

  const pageCard = h('div', { class: 'card' }, h('h2', {}, 'Maintenance page'),
    h('div', { class: 'fields' },
      field('Heading', title),
      field('Message', message, 'Shown under the heading. An empty line starts a new paragraph.'),
      field('Expected back (optional)', back, 'Shown under the message.')),
    h('h3', {}, 'Look'),
    h('p', { class: 'muted small', style: 'margin-top:0' }, 'Found on your website:'),
    foundBox, lookFields,
    h('div', { class: 'row', style: 'margin-top:12px;gap:8px' }, saveText,
      st.pageExists ? h('a', { class: 'btn ghost', href: '/site-static/maintenance.html?' + Date.now(), target: '_blank', title: 'The last saved version, in a browser tab' }, 'Open the saved page ↗')
        : h('span', { class: 'muted small' }, 'Save once to open the page in a browser tab.')),
    h('p', { class: 'help', style: 'margin-top:10px' }, 'The local Hugo preview ignores maintenance mode, so you can keep working on the site while it is on.'));

  // ---- Preview: the page as visitors will see it, with the text and look on this screen (also before saving).
  // Built by HugoDesk exactly like the saved page; shown in a sandboxed frame (no scripts, no access to HugoDesk).
  const frame = h('iframe', { class: 'maint-preview-frame', title: 'Preview of the maintenance page', sandbox: '' });
  const frameWrap = h('div', { class: 'maint-preview' }, frame);
  let pvTimer = null, pvSeq = 0;
  async function refreshPreview() {
    const seq = ++pvSeq;
    try {
      const { html } = await api('POST', '/api/maintenance/preview', { title: title.value, message: message.value, back: back.value, style: look });
      if (seq === pvSeq) frame.srcdoc = html;
    } catch (e) {
      if (seq === pvSeq) frame.srcdoc = `<p style="font:14px system-ui,sans-serif;color:#b91c1c;padding:16px">The preview could not be made: ${escHtml(e.message)}</p>`;
    }
  }
  const schedulePreview = () => { clearTimeout(pvTimer); pvTimer = setTimeout(refreshPreview, 400); };
  // Any change in the text or look fields (typing, colour pickers, Reset, an image chosen) updates the preview
  for (const ev of ['input', 'change', 'click']) pageCard.addEventListener(ev, schedulePreview);
  const sizeBtn = (label, cls, tip) => {
    const b = h('button', { type: 'button', class: 'btn small ghost', title: tip, 'aria-pressed': String(cls === 'is-desktop'), onclick: () => {
      frameWrap.className = 'maint-preview ' + cls;
      sizeBtns.forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    } }, label);
    return b;
  };
  const sizeBtns = [sizeBtn('Desktop', 'is-desktop', 'The page as on a computer'), sizeBtn('Phone', 'is-phone', 'The page as on a phone (390 pixels wide)')];
  frameWrap.classList.add('is-desktop');
  const previewCard = h('div', { class: 'card' },
    h('div', { class: 'row', style: 'justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap' },
      h('h2', { style: 'margin:0' }, 'Preview'),
      h('div', { class: 'row maint-preview-size', style: 'gap:4px' }, sizeBtns,
        h('button', { type: 'button', class: 'btn small ghost', title: 'Build the preview again (e.g. after changing the logo or font on your website)', onclick: refreshPreview }, 'Refresh'))),
    h('p', { class: 'muted small' }, 'How visitors will see the page, with the text and look below: it follows your changes, also before you save. ' +
      'Like the real page it is always shown in light mode.'),
    frameWrap);

  body.append(
    h('div', { class: 'card' }, h('h2', {}, 'Status'), statusBox, h('div', { class: 'row', style: 'margin-top:14px;gap:8px' }, btn)),
    previewCard, pageCard, log);
  refreshPreview();
};


// =====================================================================================
// Site menu under the logo: the website being edited; switch to a recent one, one next to it, or any folder
// =====================================================================================
/** C:\Users\me\Projects\blogs\my-site → C:\…\blogs\my-site */
const shortPath = p => { const parts = String(p).split(/[\\/]/); return parts.length > 4 ? [parts[0], '…', ...parts.slice(-2)].join(p.includes('\\') ? '\\' : '/') : p; };

async function switchSite(path) {
  // (a page reload follows, so a running autosave could be cut off: ask instead)
  if (state.dirty && !confirm('You have unsaved changes. Switch websites and discard them?')) return;
  closeSiteMenu();
  toast('Opening the website…');
  try {
    await api('POST', '/api/sites/open', { path });
    // Start fresh on the new site: every screen, cache and add-on list belongs to the old one
    location.hash = '#/dashboard';
    location.reload();
  } catch (e) { fail(e); }
}

/** "Clear website info": HugoDesk forgets every website it knows and shows the welcome screen */
async function clearSiteInfo() {
  closeSiteMenu?.();
  if (!confirm('Clear website info?\n\nHugoDesk forgets every website it knows: the website open now, the list of recent websites, and the website set in hugodesk.json. The Hugo preview is stopped.\n\nYour websites themselves are NOT changed or deleted, and HugoDesk\'s backups and trash stay. You can open any website again afterwards.')) return;
  if (state.dirty && !confirm('You have unsaved changes. Discard them?')) return;
  try {
    const r = await api('POST', '/api/sites/reset');
    toast(r.cleared.length ? 'Cleared: ' + r.cleared.join(', ') : 'Nothing to clear');
    setTimeout(() => { location.hash = '#/dashboard'; location.reload(); }, 600);
  } catch (e) { fail(e); }
}

/** "Choose folder…": the computer's own folder picker (opened by the HugoDesk server, which runs on this PC) */
async function browseForSite() {
  closeSiteMenu();
  toast('Choose the website folder in the window that opens…');
  try {
    const r = await api('POST', '/api/sites/browse');
    if (!r.path) return; // cancelled
    if (!r.isSite) { toast(`No Hugo website in ${r.path}: choose the folder that holds hugo.toml (or hugo.yaml, config.toml…).`, 'error'); return; }
    switchSite(r.path);
  } catch (e) { fail(e); }
}

function closeSiteMenu() {
  const menu = $('#site-menu'), btn = $('#site-switch-btn');
  if (!menu || menu.hidden) return;
  menu.hidden = true; btn.setAttribute('aria-expanded', 'false');
}

async function openSiteMenu() {
  const menu = $('#site-menu'), btn = $('#site-switch-btn');
  menu.replaceChildren(h('div', { class: 'site-menu-head' }, 'Loading…'));
  menu.hidden = false; btn.setAttribute('aria-expanded', 'true');
  let data;
  try { data = await api('GET', '/api/sites'); } catch (e) { menu.replaceChildren(h('div', { class: 'site-menu-head' }, e.message)); return; }
  const item = (s, { current = false, forget = false } = {}) => {
    const disabled = s.exists === false;
    const row = h('button', { type: 'button', role: 'menuitem', class: 'site-menu-item' + (current ? ' is-current' : ''), title: s.path + (disabled ? ' (folder not found)' : ''),
      'aria-disabled': String(current || disabled), onclick: () => { if (!current && !disabled) switchSite(s.path); } },
      h('span', { class: 'site-menu-text' }, h('span', { class: 'site-menu-title' }, s.title || s.path), h('span', { class: 'site-menu-path' }, disabled ? 'Folder not found: ' + shortPath(s.path) : shortPath(s.path))),
      forget && h('span', { class: 'site-menu-forget', role: 'button', tabindex: -1, title: 'Remove from this list', 'aria-label': 'Remove ' + (s.title || s.path) + ' from this list',
        onclick: async e => { e.stopPropagation(); try { await api('POST', '/api/sites/forget', { path: s.path }); openSiteMenu(); } catch (err) { fail(err); } } }, '×'));
    return row;
  };
  // (replaceChildren, unlike h(), would show a `false` from the && lines below as the text "false": filter those out)
  menu.replaceChildren(...[
    h('div', { class: 'site-menu-head' }, 'Editing'),
    item(data.current, { current: true }),
    data.recent.length > 0 && h('div', { class: 'site-menu-head' }, 'Recent websites'),
    ...data.recent.map(s => item(s, { forget: true })),
    data.nearby.length > 0 && h('div', { class: 'site-menu-head' }, 'Found next to this website'),
    ...data.nearby.map(s => item(s)),
    h('hr'),
    h('button', { type: 'button', role: 'menuitem', class: 'site-menu-item', onclick: browseForSite },
      h('span', { class: 'site-menu-icon', 'aria-hidden': 'true' }, '📂'),
      h('span', { class: 'site-menu-text' }, h('span', { class: 'site-menu-title' }, 'Choose folder…'), h('span', { class: 'site-menu-path' }, 'Pick the website folder in File Explorer'))),
    h('hr'),
    h('button', { type: 'button', role: 'menuitem', class: 'site-menu-item site-menu-clear', onclick: clearSiteInfo },
      h('span', { class: 'site-menu-icon', 'aria-hidden': 'true' }, '🧹'),
      h('span', { class: 'site-menu-text' }, h('span', { class: 'site-menu-title' }, 'Clear website info…'), h('span', { class: 'site-menu-path' }, 'Forget all websites and start fresh'))),
  ].filter(Boolean));

  menu.querySelector('.site-menu-item:not([aria-disabled="true"])')?.focus();
}

function initSiteMenu() {
  const btn = $('#site-switch-btn');
  if (!btn) return;
  btn.title = 'Editing ' + (HD.site || '') + '. Click to switch to another website.';
  btn.addEventListener('click', e => { e.stopPropagation(); $('#site-menu').hidden ? openSiteMenu() : closeSiteMenu(); });
  document.addEventListener('click', e => { if (!e.target.closest('.site-switch')) closeSiteMenu(); });
  document.addEventListener('keydown', e => {
    const menu = $('#site-menu');
    if (menu.hidden) return;
    if (e.key === 'Escape') { closeSiteMenu(); btn.focus(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const items = [...menu.querySelectorAll('.site-menu-item:not([aria-disabled="true"])')];
      const i = items.indexOf(document.activeElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      e.preventDefault();
    }
  });
}

// ---------- Colour palettes (Theme screen; themes with palettes = true in their theme.toml)
const THEME_COLOURS = { brand: '#2563eb', accent: '#06b6d4', bg: '#d5dbd2', topbar: '#e9ebc6', footer: '#2f2d52', darkBrand: '#60a5fa', darkBg: '#0b1120', darkSurface: '#131c2e' };
const PALETTE_LABELS = {
  brand: ['Brand', 'Links, buttons, highlights'], accent: ['Accent', 'Second colour in gradients'], bg: ['Background', 'Behind the cards'],
  topbar: ['Top bar', 'Thin bar at the top; keep it light'], footer: ['Footer', 'Text on it is white'],
  darkBrand: ['Brand (dark mode)', 'Use a lighter shade'], darkBg: ['Background (dark mode)', ''], darkSurface: ['Cards (dark mode)', ''],
};

function palettePreview(c, dark) {
  const bg = dark ? c.darkBg : c.bg, surface = dark ? c.darkSurface : '#ffffff', brand = dark ? c.darkBrand : c.brand;
  const text = dark ? '#e6eaf2' : '#0f172a', muted = dark ? '#94a0b8' : '#5b6475';
  return h('div', { class: 'pal-prev', style: `background:${bg};color:${text}` },
    h('div', { class: 'pal-top', style: `background:${c.topbar}` }),
    h('div', { class: 'pal-card pal-head', style: `background:${surface}` },
      h('b', { style: `color:${brand}` }, 'Blog'), h('span', { style: `color:${muted}` }, 'Posts · About')),
    h('div', { class: 'pal-card', style: `background:${surface}` },
      h('span', { class: 'pal-tag', style: `background:color-mix(in srgb,${brand} ${dark ? 22 : 14}%,${surface});color:${brand}` }, '#intune'),
      h('div', { class: 'pal-title' }, 'Post title'),
      h('div', { class: 'pal-line', style: `background:${muted}` }), h('div', { class: 'pal-line short', style: `background:${muted}` }),
      h('span', { class: 'pal-btn', style: `background:linear-gradient(135deg,${brand},${c.accent})` }, 'Read more'),
      h('span', { class: 'pal-link', style: `color:${brand}` }, ' a link')),
    h('div', { class: 'pal-foot', style: `background:${c.footer}` }, 'Footer'));
}

async function paletteSection() {
  const data = await api('GET', '/api/palettes');
  if (!data.supported && !data.palettes.length) return null; // the theme has no palettes: nothing to show
  const wrap = h('div', { class: 'card', style: 'margin-top:18px' });
  if (!data.palettes.length) {
    wrap.append(h('h2', {}, 'Colour palette'), h('p', { class: 'muted', html: 'No palettes found. Add them to <code>data/palettes.toml</code> in the website.' }));
    return wrap;
  }
  let preset = data.current.preset, custom = { ...data.current.custom };
  const saved = () => JSON.stringify({ preset, custom }) === JSON.stringify({ preset: data.current.preset, custom: data.current.custom });
  const base = () => ({ ...THEME_COLOURS, ...(data.palettes.find(p => p.id === preset) || {}) });
  const colours = () => {
    const c = base();
    for (const [k, v] of Object.entries(custom)) if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) c[k] = v;
    return c;
  };
  const grid = h('div', { class: 'pal-grid' });
  const big = h('div', { class: 'pal-big' });
  const fields = h('div', { class: 'fields' });
  const status = h('span', { class: 'muted small' });
  const saveBtn = h('button', { class: 'btn primary', onclick: save }, 'Save colours');

  function draw() {
    grid.replaceChildren(...[{ id: '', name: 'Theme colours', description: `The standard colours of ${data.theme}.` }, ...data.palettes].map(p => {
      const c = { ...THEME_COLOURS, ...(p.id ? p : {}) };
      return h('div', { class: 'pal-option' + (preset === p.id ? ' active' : ''), onclick: () => { preset = p.id; draw(); } },
        h('div', { class: 'pal-pair' }, palettePreview(c, false), palettePreview(c, true)),
        h('div', { class: 'pal-name' }, p.name || p.id, data.current.preset === p.id ? h('span', { class: 'pill live', style: 'margin-left:6px' }, 'In use') : null),
        h('div', { class: 'muted small' }, p.description || ''));
    }));
    const c = colours();
    big.replaceChildren(h('div', {}, h('div', { class: 'muted small' }, 'Light mode'), palettePreview(c, false)), h('div', {}, h('div', { class: 'muted small' }, 'Dark mode'), palettePreview(c, true)));
    const b = base();
    fields.replaceChildren(...data.keys.map(k => {
      const [label, help] = PALETTE_LABELS[k] || [k, ''];
      const val = custom[k] || '';
      const text = h('input', { value: val, placeholder: b[k], style: 'max-width:110px', class: 'mono', onchange: e => { const v = e.target.value.trim(); if (v) custom[k] = v; else delete custom[k]; draw(); } });
      const pick = h('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(val || b[k]) ? (val || b[k]) : '#000000', oninput: e => { custom[k] = e.target.value; text.value = e.target.value; refresh(); } , onchange: () => draw() });
      return h('div', { class: 'field' }, h('label', {}, label),
        h('div', { class: 'row', style: 'gap:6px;flex-wrap:nowrap' }, pick, text,
          val ? h('button', { class: 'btn small', title: 'Back to the palette colour', onclick: () => { delete custom[k]; draw(); } }, 'Reset') : null),
        help ? h('div', { class: 'help' }, help) : null);
    }));
    refresh();
  }
  // Only the big preview and the save state (keeps the colour picker open while dragging)
  function refresh() {
    const c = colours();
    big.replaceChildren(h('div', {}, h('div', { class: 'muted small' }, 'Light mode'), palettePreview(c, false)), h('div', {}, h('div', { class: 'muted small' }, 'Dark mode'), palettePreview(c, true)));
    saveBtn.disabled = saved();
    status.textContent = saved() ? 'Saved' : 'Not saved yet';
  }
  async function save() {
    saveBtn.disabled = true;
    try {
      await api('PUT', '/api/palette', { preset, custom });
      data.current = { preset, custom: { ...custom } };
      toast('Colours saved. The preview reloads by itself; Build and publish to put them live.');
      draw();
    } catch (e) { fail(e); saveBtn.disabled = false; }
  }

  wrap.append(
    h('h2', {}, 'Colour palette'),
    data.supported
      ? h('p', { class: 'muted', html: 'Pick a palette for the website, then fine-tune single colours if you like. Lighter and darker shades are worked out automatically, for light and dark mode. ' +
          `Saved in ${cfgCode()} under <code>params.palette</code>; the palettes themselves are in <code>data/palettes.toml</code>, where you can add your own.` })
      : h('div', { class: 'notice' }, `The active theme (${data.theme}) uses its own colours, so a palette has no effect until you switch back to a theme that supports palettes, such as Beacon. You can still choose one now.`),
    grid,
    h('h3', { style: 'margin:22px 0 8px' }, 'Preview'),
    big,
    h('details', { class: 'pal-custom', open: Object.keys(custom).length > 0 },
      h('summary', {}, 'Custom colours (optional)'),
      h('p', { class: 'help' }, 'Leave a field empty to use the palette\'s colour (shown in grey).'),
      fields),
    h('div', { class: 'row', style: 'margin-top:14px;gap:10px;align-items:center' }, saveBtn,
      h('button', { class: 'btn', onclick: () => { preset = data.current.preset; custom = { ...data.current.custom }; draw(); } }, 'Undo changes'), status));
  draw();
  return wrap;
}

// =====================================================================================
// Welcome screen: shown when HugoDesk starts without a website (first start, or the last one was moved)
// =====================================================================================
// ---------- System check: the software HugoDesk uses (green = there, red = missing), with Install buttons
/** A card with every item; onDone() (optional) shows a Continue button. */
function systemCheckCard({ onContinue } = {}) {
  const card = h('div', { class: 'card' });
  const NEED = { required: 'Required', recommended: 'Recommended', optional: 'Optional' };
  let poll = null;
  const draw = async () => {
    card.replaceChildren(h('h2', {}, 'Software on this PC'), h('p', { class: 'muted' }, 'Checking…'));
    let st;
    try { st = await api('GET', '/api/prereqs'); } catch (e) { card.replaceChildren(h('h2', {}, 'Software on this PC'), h('p', { style: 'color:var(--danger)' }, e.message)); return; }
    const missingRequired = st.items.filter(i => !i.ok && i.need === 'required');
    const jobLog = h('pre', { class: 'log', hidden: true, style: 'max-height:220px;overflow:auto;margin-top:12px' });
    const busy = st.job?.running;
    const rows = st.items.map(i => h('tr', {},
      h('td', { style: 'width:28px' }, h('span', { class: 'prereq-dot ' + (i.ok ? 'is-ok' : 'is-missing'), title: i.ok ? 'Installed' : 'Missing' })),
      h('td', {}, h('strong', {}, i.name), i.ok && i.version ? h('span', { class: 'muted small' }, ' ' + i.version) : null,
        h('div', { class: 'muted small' }, i.usedFor),
        !i.ok && i.problem && h('div', { class: 'small', style: 'color:var(--danger)' }, i.problem),
        i.ok && i.note && h('div', { class: 'small muted' }, i.note)),
      h('td', { style: 'white-space:nowrap' }, h('span', { class: 'pill ' + (i.need === 'required' ? 'prereq-required' : '') }, NEED[i.need])),
      h('td', { style: 'text-align:right;white-space:nowrap' },
        i.ok ? h('span', { class: 'prereq-ok' }, '✓ Installed')
          : i.canInstall ? h('button', { class: 'btn small primary', disabled: busy, title: i.command, onclick: () => install(i, jobLog) }, busy && st.job.id === i.id ? 'Installing…' : 'Install')
          : i.url ? h('a', { class: 'btn small', href: i.url, target: '_blank', title: i.command || 'Download page' }, 'How to install ↗')
          : null)));
    card.replaceChildren(...[ // (filtered: replaceChildren() would print a false as text)
      h('div', { class: 'row', style: 'justify-content:space-between;align-items:center' }, h('h2', { style: 'margin:0' }, 'Software on this PC'),
        h('button', { class: 'btn small ghost', onclick: draw }, '↻ Check again')),
      h('p', { class: missingRequired.length ? '' : 'muted', style: missingRequired.length ? 'color:var(--danger)' : '' },
        missingRequired.length ? `Missing required software: ${missingRequired.map(i => i.name).join(', ')}. Install it first, or HugoDesk can't preview or build your site.`
          : st.items.every(i => i.ok) ? 'Everything HugoDesk uses is installed.' : 'Everything required is installed. The others are only needed for some features.'),
      h('table', { class: 'prereq-table' }, h('tbody', {}, rows)),
      st.installer === 'none' && h('p', { class: 'muted small' }, st.platform === 'linux' ? 'On Linux, install them with your package manager: use the "How to install" links.' : 'No installer found on this PC (winget on Windows, Homebrew on macOS): use the "How to install" links.'),
      st.installer !== 'none' && h('p', { class: 'muted small' }, `Install uses ${st.installer === 'winget' ? 'winget (Windows Package Manager)' : 'Homebrew'}. Windows may ask for permission (a UAC prompt) during an install.`),
      jobLog,
      onContinue && h('div', { class: 'row', style: 'margin-top:14px;justify-content:flex-end' },
        h('button', { class: 'btn primary', onclick: onContinue }, missingRequired.length ? 'Continue anyway →' : 'Continue →'))].filter(Boolean));
    if (busy) follow(jobLog);
  };
  const follow = jobLog => {
    clearTimeout(poll);
    jobLog.hidden = false;
    const tick = async () => {
      if (!card.isConnected) return;
      let job;
      try { ({ job } = await api('GET', '/api/prereqs/install')); } catch { return; }
      if (!job) return;
      jobLog.textContent = job.out.split('\n').map(l => l.split('\r').filter(Boolean).pop() || '').join('\n').trim();
      jobLog.scrollTop = jobLog.scrollHeight;
      if (job.running) { poll = setTimeout(tick, 2000); return; }
      toast(job.ok ? `${job.name} is installed` : `${job.name}: the install did not finish. See the output.`, job.ok ? '' : 'error');
      const out = jobLog.textContent;
      await draw();
      if (!job.ok) { const l = card.querySelector('pre.log'); if (l) { l.hidden = false; l.textContent = out; } }
    };
    tick();
  };
  const install = async (i, jobLog) => {
    if (!confirm(`Install ${i.name}?\n\nThis runs: ${i.command}`)) return;
    try { await api('POST', '/api/prereqs/install', { id: i.id }); await draw(); follow(card.querySelector('pre.log')); }
    catch (e) { fail(e); }
  };
  draw();
  return card;
}

/** package.json's version as HugoDesk shows it: 1.1.0 → 1.1, 1.0.1 stays 1.0.1 (see RELEASING.md) */
function shortVersion(v) { return String(v || '').replace(/^(\d+\.\d+)\.0$/, '$1'); }

// ---------- Help & about → Version: name, version, license and the GitHub links
routes['about-hugodesk'] = async () => {
  const app = HD.app || {};
  const short = shortVersion(app.version);
  const repo = (app.homepage || '').replace(/\/$/, '');
  const body = pageShell({ title: 'Version' });
  const fact = (label, value) => h('div', {}, h('span', { class: 'muted small' }, label), h('strong', {}, value));
  body.append(
    h('div', { class: 'card about-hero' },
      h('div', { class: 'about-logo' },
        h('img', { class: 'brand-logo on-light', src: '/img/hugodesk-logo-color.png', alt: 'HugoDesk' }),
        h('img', { class: 'brand-logo on-dark', src: '/img/hugodesk-logo-white.png', alt: 'HugoDesk' })),
      h('p', { class: 'about-tagline' }, 'A local CMS for Hugo websites: write, design and publish your site from your own computer.'),
      h('div', { class: 'publish-facts about-facts' },
        fact('Name', app.name || 'HugoDesk'),
        h('div', {}, h('span', { class: 'muted small' }, 'Version'), h('strong', {}, short ? `${short}${app.version !== short ? ` (${app.version})` : ''}` : '–'),
          h('a', { class: 'small', href: '#/changelog', style: 'margin-left:8px' }, "What's new")),
        h('div', {}, h('span', { class: 'muted small' }, 'License'), h('strong', {}, h('a', { href: '#/license' }, app.license ? `${app.license} License` : 'License'))),
        app.author && fact('Made by', app.author),
        repo && h('div', {}, h('span', { class: 'muted small' }, 'Source code'), h('a', { href: repo, target: '_blank' }, repo.replace(/^https:\/\//, '')))),
      repo && h('div', { class: 'row', style: 'margin-top:16px;gap:8px' },
        h('a', { class: 'btn primary', href: repo, target: '_blank' }, 'HugoDesk on GitHub ↗'),
        h('a', { class: 'btn', href: repo + '/blob/main/LICENSE', target: '_blank' }, 'MIT license on GitHub ↗'),
        h('a', { class: 'btn', href: '#/changelog' }, 'Changelog'),
        app.bugs && h('a', { class: 'btn ghost', href: app.bugs, target: '_blank' }, 'Report a problem ↗'),
        app.funding && h('a', { class: 'btn bmc', href: app.funding, target: '_blank', title: 'Support HugoDesk on Buy Me a Coffee' }, '☕ Buy me a coffee ↗'))));
};

// ---------- Help & about → Information: this installation (Node.js, system, settings folder)
routes['about-info'] = async () => {
  const app = HD.app || {};
  const body = pageShell({ title: 'Information' });
  const fact = (label, value) => h('div', {}, h('span', { class: 'muted small' }, label), h('strong', {}, value));
  body.append(h('div', { class: 'card' }, h('h2', {}, 'This installation'),
    h('div', { class: 'publish-facts about-facts' },
      fact('Node.js', app.node || '–'),
      fact('System', { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[app.platform] || app.platform || '–'),
      h('div', {}, h('span', { class: 'muted small' }, 'Settings and backups'), h('code', { class: 'small', style: 'word-break:break-all' }, app.dataDir || '–'))),
    h('p', { class: 'muted small', style: 'margin:12px 0 0' }, 'Documentation: ', h('a', { href: '#/docs-readme' }, 'Read me'), ' · ', h('a', { href: '#/docs-install' }, 'Install instructions'), ' · ',
      h('a', { href: '#/system' }, 'System check'))));
};

// ---------- Help & about → MIT License: the license text, from the LICENSE file in the HugoDesk folder
routes.license = async () => {
  const app = HD.app || {};
  const repo = (app.homepage || '').replace(/\/$/, '');
  const name = `${app.license || 'MIT'} License`;
  const body = pageShell({ title: name });
  const licenseBox = h('pre', { class: 'about-license' }, 'Loading…');
  body.append(h('div', { class: 'card' },
    h('div', { class: 'row', style: 'justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px' },
      h('h2', { style: 'margin:0' }, name),
      repo && h('a', { class: 'btn', href: repo + '/blob/main/LICENSE', target: '_blank' }, 'MIT license on GitHub ↗')),
    h('p', { class: 'muted small', style: 'margin-top:0' }, 'HugoDesk is free and open source: you may use, copy, change and share it, as long as this notice stays with it.'),
    licenseBox));
  api('GET', '/api/docs?name=license').then(r => { licenseBox.textContent = r.text.trim(); }).catch(() => { licenseBox.textContent = 'The LICENSE file was not found in the HugoDesk folder.'; });
};

// ---------- Help & about → Support HugoDesk: why, a thank-you, and a Buy Me a Coffee button (opens in the browser)
routes.support = async () => {
  const app = HD.app || {};
  const bmc = app.funding || '';
  const body = pageShell({ title: 'Support HugoDesk' });
  body.append(h('div', { class: 'card' },
    h('h2', {}, 'Why support HugoDesk?'),
    h('p', {}, 'HugoDesk is free and open source, and it stays that way: no account, no subscription, no ads and nothing locked behind a paywall. ' +
      'It is made and maintained in my own time: new features, fixes when Hugo or a theme changes, documentation and answers to questions.'),
    h('p', {}, 'If HugoDesk saves you time or makes working on your website more enjoyable, a coffee is a lovely way to say so. ' +
      'It helps me keep improving HugoDesk and keeps it free for everyone.'),
    h('p', {}, h('strong', {}, 'Thank you for your support! '),
      'Every coffee, star on GitHub, bug report or idea is genuinely appreciated. ☕'),
    bmc && h('div', { class: 'row', style: 'align-items:center;gap:12px;margin-top:16px' },
      h('a', { class: 'btn bmc', href: bmc, target: '_blank', title: 'Opens buymeacoffee.com in your browser' }, '☕ Buy me a coffee ↗'),
      h('span', { class: 'muted small' }, 'Payment is handled by Buy Me a Coffee; HugoDesk never sees your details.'))));
};

// ---------- Docs: HugoDesk's README and installation instructions, rendered from the Markdown files
const DOCS = { readme: { file: 'README.md', title: 'Read me', route: 'docs-readme' }, install: { file: 'InstallInstructions.md', title: 'Install instructions', route: 'docs-install' },
  changelog: { file: 'CHANGELOG.md', title: 'Changelog', route: 'changelog', intro: 'Every version of HugoDesk and what it brought, newest first (<code>CHANGELOG.md</code> in the HugoDesk folder).' } };
/** GitHub's heading anchors: "Settings file (`hugodesk.json`)" → "settings-file-hugodeskjson" */
const headingSlug = t => t.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
async function docView(name, section) {
  const doc = DOCS[name];
  const body = pageShell({ title: doc.title, intro: doc.intro || `HugoDesk's own documentation (<code>${doc.file}</code> in the HugoDesk folder).` });
  let text;
  try { ({ text } = await api('GET', '/api/docs?name=' + name)); } catch (e) { body.append(h('div', { class: 'card' }, h('p', { style: 'color:var(--danger)' }, e.message))); return; }
  const article = h('article', { class: 'card doc-body' });
  article.innerHTML = marked.parse(text);
  // Headings get GitHub's anchors (the documents link to them), duplicates numbered like GitHub does
  const seen = {};
  article.querySelectorAll('h1, h2, h3, h4').forEach(hd => {
    let id = headingSlug(hd.textContent);
    if (seen[id] != null) id = `${id}-${++seen[id]}`; else seen[id] = 0;
    hd.id = 'doc-' + id;
  });
  // Links: #section → scroll here; the other document → its page; images from public/ → HugoDesk's own; the web → browser
  article.querySelectorAll('img').forEach(img => { const s = img.getAttribute('src') || ''; if (/^public\//.test(s)) img.src = '/' + s.slice(7); });
  article.querySelectorAll('a[href]').forEach(a => {
    const href = a.getAttribute('href');
    const m = href.match(/^(README\.md|InstallInstructions\.md|CHANGELOG\.md)?(?:#(.+))?$/);
    if (m && (m[1] || m[2])) {
      const target = Object.entries(DOCS).find(([, d]) => d.file === m[1]);
      a.href = target ? `#/${target[1].route}${m[2] ? '?section=' + encodeURIComponent(m[2]) : ''}` : '#';
      if (!m[1] || target?.[0] === name) a.onclick = e => { e.preventDefault(); scrollToDoc(m[2]); };
    } else if (href === 'LICENSE') a.href = '#/license'; // the license is shown there
    else if (/^https?:/i.test(href)) a.target = '_blank';
  });
  // Contents: the main sections (## headings), for the long documents
  const sections = [...article.querySelectorAll('h2')];
  const toc = sections.length > 4 && !sections.some(s => /^contents$/i.test(s.textContent.trim())) && h('nav', { class: 'card doc-toc', 'aria-label': 'Contents' }, h('b', {}, 'Contents'),
    h('ul', {}, sections.map(s => h('li', {}, h('a', { href: '#', onclick: e => { e.preventDefault(); s.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, s.textContent)))));
  body.append(...[toc, article].filter(Boolean));
  if (section) setTimeout(() => scrollToDoc(section, 'auto'), 50); // opened at a section: jump straight there
}
function scrollToDoc(id, behavior = 'smooth') {
  const el = id && document.getElementById('doc-' + id);
  if (el) el.scrollIntoView({ behavior, block: 'start' });
}
routes['docs-readme'] = params => docView('readme', params?.get('section'));
routes['docs-install'] = params => docView('install', params?.get('section'));
routes.changelog = params => docView('changelog', params?.get('section'));

routes.system = async () => {
  const body = pageShell({ title: 'System check', intro: 'The software HugoDesk uses on this PC. Green is installed, red is missing: <b>Install</b> sets it up for you.' });
  body.append(systemCheckCard());
};

async function showWelcome() {
  // Step 1: the system check, once per session; step 2: choosing the website
  let checked = false;
  try { checked = sessionStorage.getItem('hugodesk-checked') === '1'; } catch { /* storage off */ }
  if (!checked) {
    document.body.classList.add('no-site');
    $('#site-title').textContent = 'no website yet';
    const body = pageShell({
      title: 'Welcome to HugoDesk',
      intro: 'First a quick check of the software HugoDesk uses. Green is installed; red is missing, with an <b>Install</b> button. Then you choose your website.',
    });
    body.append(systemCheckCard({ onContinue: () => { try { sessionStorage.setItem('hugodesk-checked', '1'); } catch { /* storage off */ } showWelcome(); } }));
    return;
  }
  document.body.classList.add('no-site');
  $('#site-title').textContent = 'no website yet';
  const body = pageShell({
    title: 'Welcome to HugoDesk',
    intro: 'Choose the Hugo website you want to edit: its folder holds <code>hugo.toml</code> (or <code>hugo.yaml</code>, <code>config.toml</code>…). ' +
      'HugoDesk remembers it, so the next time it opens that website straight away. Switch websites later with the menu under the logo.',
  });
  let data = { recent: [], nearby: [] };
  try { data = await api('GET', '/api/sites'); } catch { /* the button still works */ }
  const siteList = (items, title, help, action) => items.length ? h('div', { class: 'card' },
    h('div', { class: 'row', style: 'justify-content:space-between;align-items:center' }, h('h2', { style: 'margin:0' }, title), action || ''), help && h('p', { class: 'muted' }, help),
    h('div', { class: 'welcome-sites' }, items.map(s => h('button', { type: 'button', class: 'welcome-site', disabled: s.exists === false,
      title: s.exists === false ? 'This folder no longer exists or has no Hugo website' : 'Open ' + s.path, onclick: () => switchSite(s.path) },
      h('span', { class: 'welcome-site-icon', 'aria-hidden': 'true' }, '🌐'),
      h('span', { class: 'welcome-site-text' }, h('strong', {}, s.title || s.path), h('span', { class: 'muted small mono' }, s.exists === false ? 'Not found: ' + s.path : s.path)),
      h('span', { class: 'welcome-site-go', 'aria-hidden': 'true' }, 'Open →'))))) : false;
  body.append(
    h('div', { class: 'card welcome-card' },
      h('div', { class: 'welcome-icon', 'aria-hidden': 'true' }, '📂'),
      h('div', {},
        h('h2', {}, 'Open your website'),
        h('p', { class: 'muted' }, 'Pick the website folder in File Explorer.'),
        h('button', { type: 'button', class: 'btn primary', onclick: browseForSite }, 'Choose website folder…'))),
    ...[siteList(data.recent, 'Recent websites', '', h('button', { type: 'button', class: 'btn small ghost', onclick: clearSiteInfo }, 'Clear list')), siteList(data.nearby, 'Hugo websites found next to HugoDesk', 'One click opens it.')].filter(Boolean), // append() would print false as text
    h('div', { class: 'card' }, h('h2', {}, 'No Hugo website yet?'),
      h('p', { class: 'muted', html: 'Create one first with Hugo, for example <code>hugo new site my-site</code> plus a theme in <code>themes/</code>. ' +
        'The installation instructions (<code>InstallInstructions.md</code> in the HugoDesk folder, section <b>Prerequisites</b>) walk you through it step by step. Then choose its folder here.' }),
      h('p', { class: 'small' }, h('a', { href: '#', onclick: e => { e.preventDefault(); try { sessionStorage.removeItem('hugodesk-checked'); } catch { /* storage off */ } showWelcome(); } }, '← Back to the software check'))));
}


// ---------- Publish: commit the website with Git and push it (moved here from the Dashboard)
/** "## main...origin/main [ahead 1, behind 2]" + " M content/x.md" lines → { branch, upstream, ahead, behind, files } */
function parseGitStatus(text) {
  const lines = String(text || '').split(/\r?\n/).filter(Boolean);
  const head = lines[0]?.startsWith('## ') ? lines.shift().slice(3) : '';
  const m = /^(?:No commits yet on )?([^.\s]+)(?:\.\.\.(\S+))?(?: \[(.*)\])?/.exec(head) || [];
  const ahead = Number(/ahead (\d+)/.exec(m[3] || '')?.[1] || 0), behind = Number(/behind (\d+)/.exec(m[3] || '')?.[1] || 0);
  const KIND = { M: 'Changed', A: 'Added', D: 'Deleted', R: 'Renamed', C: 'Copied', U: 'Conflict', '?': 'New' };
  const files = lines.map(l => {
    const code = l.slice(0, 2), file = l.slice(3).replace(/^"|"$/g, '');
    const k = code.includes('U') ? 'U' : code.trim()[0] || 'M';
    return { code, kind: KIND[k] || 'Changed', file };
  });
  return { branch: m[1] || '', upstream: m[2] || '', ahead, behind, files };
}

// ---------- Site publish: Status, Publish (commit and push), Commit history
/** Git status of the website, or null after showing why Git can't be used (in body). */
async function publishGit(body) {
  let git = null;
  try { git = await api('GET', '/api/git/status'); } catch { /* shown below */ }
  if (!git || !git.ok) {
    body.append(h('div', { class: 'card' }, h('h2', {}, 'Git is not available'),
      h('p', { class: 'muted' }, 'Either Git is not installed (', h('a', { href: 'https://git-scm.com/', target: '_blank' }, 'git-scm.com'), '), or the website folder is not a Git repository yet. ',
        'Without Git, use ', h('b', {}, 'Build site'), ' on the Dashboard and upload the ', h('code', {}, 'public/'), ' folder to your host.'),
      git?.status && h('pre', { class: 'log' }, git.status)));
    return null;
  }
  const st = parseGitStatus(git.status);
  st.sync = !st.upstream ? ['No remote branch set up: commits stay on this computer until you push them yourself once (git push -u).', 'warn']
    : st.behind ? [`${st.behind} newer commit${st.behind === 1 ? '' : 's'} on ${st.upstream}: pull them first (git pull), or the push is refused.`, 'warn']
    : st.ahead ? [`${st.ahead} commit${st.ahead === 1 ? '' : 's'} not pushed yet to ${st.upstream}.`, 'warn']
    : [`In sync with ${st.upstream}.`, 'ok'];
  return st;
}
const publishFacts = st => h('div', { class: 'publish-facts' },
  h('div', {}, h('span', { class: 'muted small' }, 'Branch'), h('strong', { class: 'mono' }, st.branch || '?')),
  h('div', {}, h('span', { class: 'muted small' }, 'Changed files'), h('strong', {}, String(st.files.length))),
  h('div', {}, h('span', { class: 'muted small' }, 'Remote'), h('span', { class: 'publish-sync is-' + st.sync[1] }, st.sync[0])));

routes['publish-status'] = async () => {
  const body = pageShell({
    title: 'Status',
    intro: 'What has changed in the website folder since the last commit, and whether your commits are pushed. Put the changes live under <a href="#/publish">Publish</a>.',
    actions: [h('button', { class: 'btn ghost', onclick: () => routes['publish-status']() }, '↻ Refresh')],
  });
  const st = await publishGit(body);
  if (!st) return;
  body.append(h('div', { class: 'card' },
    publishFacts(st),
    st.files.length
      ? h('table', { class: 'publish-files' }, h('tbody', {}, st.files.slice(0, 500).map(f => h('tr', {},
          h('td', { style: 'width:110px' }, h('span', { class: 'pill publish-' + f.kind.toLowerCase() }, f.kind)),
          h('td', { class: 'mono small', style: 'word-break:break-all' }, f.file)))))
      : h('p', { class: 'muted' }, 'No changes since the last commit.'),
    st.files.length > 500 && h('p', { class: 'muted small' }, `…and ${st.files.length - 500} more.`),
    st.files.length > 0 && h('div', { class: 'row', style: 'margin-top:12px' }, h('a', { class: 'btn primary', href: '#/publish' }, 'Publish these changes…'))));
};

routes.publish = async () => {
  const body = pageShell({
    title: 'Publish',
    intro: 'Put your changes live: commit every changed file in the website folder with Git, then push them to your repository. ' +
      'Hosts that deploy from Git (GitHub Pages, Netlify, Cloudflare Pages, Azure Static Web Apps…) then build and publish the site. ' +
      'Nothing on this page changes your files until you click <b>Commit</b>.',
    actions: [h('button', { class: 'btn ghost', onclick: () => routes.publish() }, '↻ Refresh')],
  });
  const st = await publishGit(body);
  if (!st) return;

  const msg = h('input', { placeholder: 'Commit message, e.g. "New post: getting started"' });
  const push = h('input', { type: 'checkbox', checked: true });

  // The commit runs in the background on the server; this panel shows how far it is
  const jobStep = h('strong'), jobTime = h('span', { class: 'muted small' }), jobOut = h('pre', { class: 'log', style: 'margin-top:8px' });
  const jobPanel = h('div', { class: 'commit-job', hidden: true }, h('div', { class: 'row', style: 'gap:10px' }, h('span', { class: 'commit-job-dot' }), jobStep, jobTime), jobOut);
  const secs = ms => { const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; };
  let timer = null, seen = null; // seen: the job's start time, so an old finished job isn't reported as new
  const showJob = j => {
    jobPanel.hidden = false;
    jobPanel.className = 'commit-job ' + (j.running ? 'is-running' : j.code === 0 ? 'is-ok' : 'is-failed');
    jobStep.textContent = j.running ? `${j.step}…` : j.code === 0 ? (j.push ? 'Committed and pushed' : 'Committed') : `Failed while: ${(j.step || 'running git').toLowerCase()}`;
    jobTime.textContent = j.running ? `running for ${secs(j.now - j.started)}` : `took ${secs(j.finished - j.started)} · finished ${new Date(j.finished).toLocaleTimeString()}`;
    // git push redraws its progress line with \r: keep only the last version of each line
    jobOut.textContent = j.out.split('\n').map(l => l.split('\r').filter(Boolean).pop() || '').join('\n').trim() || '(no output yet)';
    jobOut.scrollTop = jobOut.scrollHeight;
  };
  const checkStatus = async ({ quiet = false } = {}) => {
    let j;
    try { ({ job: j } = await api('GET', '/api/git/commit')); } catch (e) { if (!quiet) fail(e); return; }
    if (!j) { if (!quiet) toast('No commit has been started since HugoDesk started'); return; }
    showJob(j);
    if (j.running) {
      commitBtn.disabled = true; commitBtn.textContent = j.push ? 'Committing and pushing…' : 'Committing…';
      clearTimeout(timer); timer = setTimeout(() => { if (jobPanel.isConnected) checkStatus({ quiet: true }); }, 2000);
      return;
    }
    commitBtn.textContent = 'Commit';
    if (seen === j.started) { // the commit started on this page just finished
      seen = null;
      if (j.code === 0) { toast(j.push ? 'Committed and pushed' : 'Committed'); msg.value = ''; }
      else toast('Git reported an error: see the output below', 'error');
      // Fresh numbers (changed files), keeping the finished job's output in view
      await routes.publish();
    } else commitBtn.disabled = !st.files.length;
  };
  const commitBtn = h('button', { class: 'btn primary', disabled: !st.files.length, onclick: async () => {
    if (!msg.value.trim()) { msg.focus(); return toast('Write a commit message first', 'error'); }
    if (!confirm(push.checked ? `Commit ${st.files.length} changed file(s) and push to ${st.upstream || 'the remote'}?` : `Commit ${st.files.length} changed file(s)?`)) return;
    commitBtn.disabled = true;
    try {
      await api('POST', '/api/git/commit', { message: msg.value, push: push.checked });
      const { job } = await api('GET', '/api/git/commit');
      seen = job?.started ?? null;
      await checkStatus({ quiet: true });
    } catch (e) { fail(e); commitBtn.disabled = false; }
  } }, 'Commit');
  const checkBtn = h('button', { class: 'btn', title: 'See how far the commit (and push) is, with Git\'s output so far', onclick: () => checkStatus() }, 'Check status');
  msg.addEventListener('keydown', e => { if (e.key === 'Enter') commitBtn.click(); });
  body.append(h('div', { class: 'card' },
    h('p', { class: 'muted' }, st.files.length
      ? [`${st.files.length} changed file(s) will be committed (including the built `, h('code', {}, 'public/'), ' folder if it is not ignored). ', h('a', { href: '#/publish-status' }, 'See which files')]
      : 'No changes since the last commit: nothing to publish.'),
    h('div', { class: 'row', style: 'gap:10px;align-items:center' }, msg, h('label', { class: 'switch' }, push, 'Push after commit'),
      h('div', { class: 'row', style: 'gap:10px;margin-left:auto' }, commitBtn, checkBtn)), // buttons on the right
    jobPanel),
    h('p', { class: 'muted small' }, 'Earlier commits: ', h('a', { href: '#/publish-history' }, 'Commit history'), '.'));
  // A commit still running (or just finished) from before: show it straight away
  await checkStatus({ quiet: true });
};

// ---------- GitHub Actions of the website's repository (only in the menu when the site is on GitHub)
routes['publish-actions'] = async () => {
  const repoUrl = HD.github ? `https://github.com/${HD.github.owner}/${HD.github.repo}` : '';
  const body = pageShell({
    title: 'GitHub Actions',
    intro: 'The workflows GitHub runs for your website, newest first: usually the build and deploy after every push. ' +
      'While one is running, this page updates by itself.',
    actions: [h('button', { class: 'btn ghost', onclick: () => routes['publish-actions']() }, '↻ Refresh'),
      repoUrl && h('a', { class: 'btn ghost', href: repoUrl + '/actions', target: '_blank' }, 'Open on GitHub ↗')].filter(Boolean),
  });
  let r;
  try { r = await api('GET', '/api/github/actions'); } catch (e) { body.append(h('div', { class: 'card' }, h('p', { style: 'color:var(--danger)' }, e.message))); return; }
  if (!r.repo) {
    body.append(h('div', { class: 'card' }, h('h2', {}, 'Not on GitHub'),
      h('p', { class: 'muted' }, 'This website\'s Git repository has no GitHub "origin" remote, so there are no GitHub Actions to show.')));
    return;
  }
  // A private repository: GitHub only shows it to someone who is signed in, through the GitHub CLI
  if (r.needsSignIn) {
    const cli = r.cli || {};
    const msg = h('p', { class: 'muted small' });
    const signIn = h('button', { class: 'btn primary', disabled: !cli.installed, onclick: async () => {
      try {
        const s = await api('POST', '/api/github/signin');
        msg.textContent = s.opened
          ? 'A window opened: press Enter there, copy the one-time code it shows and paste it on the GitHub page in your browser. When it says you are signed in, click "Check again".'
          : `Run this in a terminal, then click "Check again":  ${s.command}`;
      } catch (e) { fail(e); }
    } }, 'Sign in to GitHub…');
    body.append(h('div', { class: 'card' }, h('h2', {}, `${r.repo.owner}/${r.repo.repo} is private`),
      h('p', { class: 'muted' }, r.rateLimited ? 'GitHub limits how often it answers without signing in.' : 'GitHub only shows the Actions of a private repository to someone who is signed in. ',
        'HugoDesk uses the GitHub CLI for that: you sign in once, on GitHub\'s own page; HugoDesk never sees your password.'),
      h('ol', { class: 'gh-steps' },
        h('li', {}, cli.installed ? h('span', {}, h('span', { class: 'prereq-ok' }, '✓ '), 'GitHub CLI is installed')
          : h('span', {}, 'Install the GitHub CLI: ', h('a', { class: 'btn small primary', href: '#/system' }, 'System check → Install'))),
        h('li', {}, 'Sign in to GitHub: ', signIn, msg)),
      h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { class: 'btn', onclick: () => routes['publish-actions']() }, '↻ Check again'))));
    return;
  }
  if (r.error) { body.append(h('div', { class: 'card' }, h('h2', {}, 'GitHub Actions could not be read'), h('p', { style: 'color:var(--danger)' }, r.error))); return; }

  const RUNNING = ['queued', 'in_progress', 'waiting', 'requested', 'pending'];
  const state = w => RUNNING.includes(w.status) ? (w.status === 'in_progress' ? ['running', 'Running'] : ['running', 'Queued'])
    : w.conclusion === 'success' ? ['ok', 'Success'] : ['failure', 'timed_out', 'startup_failure', 'action_required'].includes(w.conclusion) ? ['failed', 'Failed']
    : ['other', w.conclusion === 'cancelled' ? 'Cancelled' : w.conclusion === 'skipped' ? 'Skipped' : (w.conclusion || w.status || '?')];
  const dur = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m`; };
  const ago = d => { const s = (Date.now() - new Date(d)) / 1000; return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : fmtWhen(d); };
  const last = r.runs[0], running = r.runs.filter(w => RUNNING.includes(w.status)).length;
  body.append(h('div', { class: 'card source-line' },
    h('span', {}, 'Repository: ', h('a', { href: r.repo.url, target: '_blank' }, `${r.repo.owner}/${r.repo.repo}`)),
    h('span', {}, r.via === 'gh' ? `Read with the GitHub CLI${r.cli?.account ? ` as ${r.cli.account}` : ''}` : 'Public repository'),
    last && h('span', {}, 'Latest: ', h('b', {}, state(last)[1]), ` · ${ago(last.started)}`),
    running > 0 && h('span', { style: 'color:var(--warn)' }, `${running} running`)));
  if (!r.runs.length) { body.append(h('div', { class: 'card' }, h('p', { class: 'muted' }, 'No workflow runs yet.'))); return; }
  body.append(h('div', { class: 'card' }, h('table', { class: 'gh-runs' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Status'), h('th', {}, 'Run'), h('th', {}, 'Started'), h('th', { class: 'num' }, 'Duration'), h('th', {}))),
    h('tbody', {}, r.runs.map(w => {
      const [cls, text] = state(w);
      const end = RUNNING.includes(w.status) ? Date.now() : new Date(w.updated);
      return h('tr', {},
        h('td', { style: 'width:1%' }, h('span', { class: 'gh-state is-' + cls }, text)),
        h('td', {}, h('div', { class: 'gh-title' }, w.title || w.workflow),
          h('div', { class: 'muted small' }, `${w.workflow} #${w.number} · `, h('code', {}, w.branch || '?'), ` · ${w.event}${w.sha ? ' · ' + w.sha : ''}${w.actor ? ' · ' + w.actor : ''}`)),
        h('td', { class: 'muted', style: 'white-space:nowrap', title: fmtWhen(w.started) }, ago(w.started)),
        h('td', { class: 'num muted' }, dur(end - new Date(w.started))),
        h('td', { style: 'width:1%' }, h('a', { class: 'btn small ghost', href: w.url, target: '_blank', title: 'Open this run on GitHub (logs, steps)' }, '↗')));
    })))));
  // While something runs: check again every 15 seconds (as long as this page is open)
  if (running) setTimeout(() => { if (location.hash.startsWith('#/publish-actions') && document.querySelector('.gh-runs')) routes['publish-actions'](); }, 15000);
};

// Commit history: the last 15 commits of the website, newest first
const HISTORY_COUNT = 15;
routes['publish-history'] = async () => {
  const body = pageShell({
    title: 'Commit history',
    intro: `The last ${HISTORY_COUNT} commits of the website, newest first. Commits not pushed yet are marked.`,
    actions: [h('button', { class: 'btn ghost', onclick: () => routes['publish-history']() }, '↻ Refresh')],
  });
  const st = await publishGit(body);
  if (!st) return;
  const tbody = h('tbody');
  const fmt = d => new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  try {
    const r = await api('GET', `/api/git/log?n=${HISTORY_COUNT}`);
    tbody.append(...r.commits.map((c, i) => h('tr', {},
      h('td', { style: 'width:1%' }, h('code', { class: 'commit-id', title: c.hash }, c.id)),
      h('td', {}, c.message, i < st.ahead && h('span', { class: 'pill draft', style: 'margin-left:8px', title: 'This commit is only on this computer' }, 'Not pushed')),
      h('td', { class: 'muted', style: 'white-space:nowrap', title: c.author ? 'By ' + c.author : '' }, fmt(c.date)))));
    if (!r.commits.length) tbody.append(h('tr', {}, h('td', { colspan: 3, class: 'muted' }, 'No commits yet.')));
  } catch (e) { fail(e); }
  body.append(h('div', { class: 'card' },
    h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'ID'), h('th', {}, 'Commit message'), h('th', {}, 'Date / time'))), tbody)));
};

// =====================================================================================
// Boot
// =====================================================================================
try { HD = { ...HD, ...(await api('GET', '/api/hugodesk')) }; } catch (e) { fail(e); }
$('#site-title').textContent = HD.title || 'Website';
// HugoDesk's version at the bottom of the menu (links to Help & about → Version)
{ const v = shortVersion(HD.app?.version), el = $('#nav-version'); if (v && el) { el.textContent = `HugoDesk v${v}`; el.hidden = false; } }
initSiteMenu();
document.title = 'HugoDesk | Your local CMS'; // the site's name is shown in the menu
// Hide the screens that are switched off (hugodesk.json "preset" / "features"), and empty menu groups
document.querySelectorAll('#nav [data-feature]').forEach(a => { a.hidden = !(a.dataset.feature === 'beacon' ? isBeacon() : feature(a.dataset.feature)); });
// GitHub Actions: only for a site whose repository is on GitHub
{ const a = document.querySelector('#nav [data-view="publish-actions"]'); if (a) a.hidden = !HD.github; }
// Sidebar page: with the Beacon preset, and for any site whose theme has sidebar settings ([params.sidebar])
{ const a = document.querySelector('#nav [data-view="sidebar"]'); if (a && HD.themeSidebar) a.hidden = false; }
document.querySelectorAll('#nav .nav-group').forEach(g => {
  let any = false;
  for (let n = g.nextElementSibling; n && !n.classList.contains('nav-group'); n = n.nextElementSibling) if (n.tagName === 'A' && !n.hidden) any = true;
  if (!any) g.hidden = true;
});

// Light / dark switch in the sidebar. 'system' follows the OS; the choice is kept in this browser only.
function setTheme(choice) {
  if (choice === 'light' || choice === 'dark') document.documentElement.dataset.theme = choice;
  else delete document.documentElement.dataset.theme;
  try { choice === 'light' || choice === 'dark' ? localStorage.setItem('hugodesk-theme', choice) : localStorage.removeItem('hugodesk-theme'); } catch { /* storage blocked: still applies for this visit */ }
  document.querySelectorAll('#theme-switch [data-theme-choice]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.themeChoice === (choice || 'system'))));
}
document.querySelectorAll('#theme-switch [data-theme-choice]').forEach(b => b.addEventListener('click', () => setTheme(b.dataset.themeChoice)));
setTheme(document.documentElement.dataset.theme || 'system');

if (HD.needsSite) showWelcome();
else {
  refreshHugo();
  setInterval(refreshHugo, 10000);
  await loadAddons();
  route();
}
