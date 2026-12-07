// HugoDesk add-ons: extra features (sidebar, top bar, link cards, code blocks…) for ANY Hugo theme.
//
// An add-on is a folder in hugodesk/addons/<id>/ with an addon.json and the files it installs. Installing
// copies them into the WEBSITE (never into the theme), so a theme update can't wipe them and deactivating
// removes exactly what was added. What is installed is recorded in the website's .hugodesk/addons.json,
// with a fingerprint per file: on deactivation a file you changed is moved to HugoDesk's trash, not deleted.
//
// Add-ons that show something on every page (styles, a top bar, a sidebar) need "hooks": a few lines in the
// theme's page frame (the template with <head>, <body> and the main content). HugoDesk copies that template
// from the theme into the website's layouts/ folder (Hugo then uses the copy) and adds marked lines:
//   {{/* hd< */}} … {{/* >hd */}}
// Deactivating the last add-on that needs them removes the marked lines again, and deletes the copy when it
// is then identical to the theme's template.
//
// addon.json:
//   id, name, group, description, details      text for the Add-ons screen
//   files: ["layouts/…", …]                    copied from files/<path> to the same path in the website
//   css, js: "addon.css" / "addon.js"          installed as assets/hugodesk/<id>.css|js (bundled on every page)
//   hooks: { head?, bodyStart?, bodyEnd?, sidebar? }   partials included at those places (true = only css/js)
//   config: { "dotted.key": value }            set on install when the site has no value yet (kept on removal)
//   configWhileActive: { "dotted.key": value } set on install whatever the site had; on removal the earlier value
//                                              is put back (or the key removed), unless it was changed since
//   content: { "content/links.md": "…" }       pages created on install when missing (kept on removal)
//   data: { "data/hugodesk/x.toml": "…" }      data files created on install when missing (kept on removal)
//   detect: { theme: [paths], site: [paths] }  the feature already exists: built into the theme / in the site
//   install: false                             HugoDesk can't install it (no files of its own): the add-on is only
//                                              listed when detected, for its editor extras and manage links
//   manage: [{ preset?, state?, href, label, note }]   where HugoDesk manages the feature when the theme has it built in
//                                              or the site has its own version (preset "beacon": only for that preset;
//                                              "!beacon": all others; none: any theme. state "theme" | "site": only then)
//   screen: { … }                              settings screen in HugoDesk (see public/app.js)
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const MANIFEST = path.join('.hugodesk', 'addons.json');
const OPEN = '{{/* hd< */}}', CLOSE = '{{/* >hd */}}';
const HOOK_RE = /\{\{\/\* hd< \*\/\}\}[\s\S]*?\{\{\/\* >hd \*\/\}\}/g;
const HOOK_DIR = 'layouts/_partials/hugodesk/hooks';
const POINTS = ['head', 'bodyStart', 'bodyEnd', 'sidebar'];
const sha = t => crypto.createHash('sha256').update(t).digest('hex').slice(0, 20);
const toPosix = p => p.split(path.sep).join('/');
const exists = p => fsp.access(p).then(() => true, () => false);

async function walk(dir) {
  const out = [];
  for (const d of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) out.push(...await walk(p)); else out.push(p);
  }
  return out;
}

export class AddonError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }

export class Addons {
  /**
   * @param {object} o
   * @param {string} o.root        the website
   * @param {string} o.appDir      HugoDesk's folder (holds addons/)
   * @param {string} o.trashDir    where changed files go on removal
   * @param {() => Promise<object>} o.readConfig
   * @param {(dotted: string, value: any) => Promise<void>} o.setConfig
   * @param {(file: string) => Promise<void>} o.backup
   * @param {() => Promise<string>} o.hugoVersion   e.g. "0.152.2", or '' when Hugo is not installed
   */
  constructor(o) {
    Object.assign(this, o);
    this.dir = path.join(o.appDir, 'addons');
  }

  // ------------------------------------------------------------------ catalogue, theme, manifest
  async catalog() {
    const list = [];
    for (const d of await fsp.readdir(this.dir, { withFileTypes: true }).catch(() => [])) {
      if (!d.isDirectory()) continue;
      try {
        const a = JSON.parse(await fsp.readFile(path.join(this.dir, d.name, 'addon.json'), 'utf8'));
        list.push({ ...a, id: a.id || d.name, _dir: path.join(this.dir, d.name) });
      } catch (e) { console.error(`Add-on ${d.name}: ${e.message}`); }
    }
    return list.sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || a.name.localeCompare(b.name));
  }
  async get(id) {
    const a = (await this.catalog()).find(x => x.id === id);
    if (!a) throw new AddonError(`Unknown add-on: ${id}`, 404);
    return a;
  }

  /** The theme folder (themes/<name>), or null for Hugo Modules / no theme. */
  async themeDir() {
    let cfg = {};
    try { cfg = await this.readConfig(); } catch { /* no theme */ }
    const name = [].concat(cfg.theme || [])[0];
    if (!name) return null;
    const dir = path.join(this.root, 'themes', String(name));
    return (await exists(dir)) ? dir : null;
  }
  async themeName() { const d = await this.themeDir(); return d ? path.basename(d) : ''; }

  async manifest() {
    try { return JSON.parse(await fsp.readFile(path.join(this.root, MANIFEST), 'utf8')); }
    catch { return { version: 1, addons: {}, hooks: { files: {} } }; }
  }
  async saveManifest(m) {
    const f = path.join(this.root, MANIFEST);
    await fsp.mkdir(path.dirname(f), { recursive: true });
    const header = 'Managed by HugoDesk (Add-ons). Commit it with the site; do not edit by hand.';
    await fsp.writeFile(f, JSON.stringify({ ...m, _: header }, null, 2) + '\n', 'utf8');
  }

  // ------------------------------------------------------------------ status
  /** Every add-on with its state: active | theme | site | available (+ problems to show). */
  async status() {
    const [list, m, themeDir] = await Promise.all([this.catalog(), this.manifest(), this.themeDir()]);
    const out = [];
    for (const a of list) {
      const rec = m.addons?.[a.id];
      let state = 'available', where = '', changed = [], missing = [];
      let update = null;
      if (rec) {
        state = 'active';
        for (const [rel, hash] of Object.entries(rec.files || {})) {
          const f = path.join(this.root, rel);
          if (!(await exists(f))) missing.push(rel);
          else if (sha(await fsp.readFile(f, 'utf8')) !== hash) changed.push(rel);
        }
        update = await this.updatePlan(a, rec);
      } else {
        for (const rel of a.detect?.theme || []) if (themeDir && await exists(path.join(themeDir, rel))) { state = 'theme'; where = rel; break; }
        if (state === 'available') for (const rel of [...(a.detect?.site || []), ...(a.detect?.theme || [])]) {
          if (await exists(path.join(this.root, rel))) { state = 'site'; where = rel; break; }
        }
      }
      out.push({
        id: a.id, name: a.name, group: a.group || 'Other', description: a.description || '', details: a.details || '',
        state, where, changed, missing, installed: rec?.installed || null, screen: a.screen || null, editor: a.editor || [], manage: a.manage || [],
        install: a.install !== false,
        update: update && update.available ? { files: update.steps.filter(s => s.do !== 'keep').map(s => s.rel), kept: update.steps.filter(s => s.do === 'keep').map(s => s.rel), config: update.config, create: update.create } : null,
        needsHooks: Object.keys(a.hooks || {}).some(k => k !== 'head') ? Object.keys(a.hooks).filter(k => k !== 'head') : [],
      });
    }
    return { addons: out, theme: themeDir ? path.basename(themeDir) : '', hooks: await this.hookStatus(m, themeDir) };
  }

  async hookStatus(m, themeDir) {
    const files = [];
    for (const [rel, info] of Object.entries(m.hooks?.files || {})) {
      let outdated = false;
      if (info.created && themeDir && info.themeHash) {
        try { outdated = sha(await fsp.readFile(path.join(themeDir, rel), 'utf8')) !== info.themeHash; } catch { outdated = true; }
      }
      files.push({ path: rel, created: !!info.created, outdated, points: info.points || [] });
    }
    return { files, problems: m.hooks?.problems || [] };
  }

  // ------------------------------------------------------------------ install / uninstall
  async install(id) {
    const a = await this.get(id);
    const m = await this.manifest();
    if (m.addons[id]) throw new AddonError(`${a.name} is already active.`);
    const st = (await this.status()).addons.find(x => x.id === id);
    if (st.state === 'theme') throw new AddonError(`${a.name} is built into your theme (${st.where}), so it doesn't need the add-on.`);
    if (st.state === 'site') throw new AddonError(`Your site already has its own ${a.name.toLowerCase()} (${st.where}). Remove that first if you want the add-on instead.`);
    if (a.install === false) throw new AddonError(`${a.name} can't be installed by HugoDesk: it needs templates in your theme or website.`);
    const v = await this.hugoVersion();
    if (v && cmpVersion(v, '0.146.0') < 0) throw new AddonError(`Add-ons need Hugo 0.146 or newer; this PC has Hugo ${v}.`);

    // What will be written: refuse to overwrite files the site already has
    const plan = this.filesOf(a);
    const clash = [];
    for (const p of plan) if (await exists(path.join(this.root, p.rel))) clash.push(p.rel);
    if (clash.length) throw new AddonError(`These files already exist in your site, so ${a.name} was not activated: ${clash.join(', ')}`);

    const rec = { installed: new Date().toISOString(), files: {}, created: [], config: [] };
    for (const p of plan) {
      const text = await fsp.readFile(p.src, 'utf8');
      const dest = path.join(this.root, p.rel);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.writeFile(dest, text, 'utf8');
      rec.files[toPosix(p.rel)] = sha(text);
    }
    // Starter pages and data files: only when missing, and they stay when the add-on is removed (they hold your content)
    for (const [rel, text] of Object.entries({ ...(a.content || {}), ...(a.data || {}) })) {
      const dest = path.join(this.root, rel);
      if (await exists(dest)) continue;
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.writeFile(dest, text, 'utf8');
      rec.created.push(rel);
    }
    // Settings the add-on needs, only where the site has none yet
    let cfg = {};
    try { cfg = await this.readConfig(); } catch { /* setConfig reports it */ }
    for (const [dotted, value] of Object.entries(a.config || {})) {
      if (dotted.split('.').reduce((o, k) => o?.[k], cfg) !== undefined) continue;
      await this.setConfig(dotted, value);
      rec.config.push(dotted);
    }
    // Settings that only apply while the add-on is active (e.g. Hugo's own Google Analytics switched off while the
    // Cookie consent add-on loads it after consent): the earlier value is remembered and put back on removal
    for (const [dotted, value] of Object.entries(a.configWhileActive || {})) {
      const before = dotted.split('.').reduce((o, k) => o?.[k], cfg);
      if (before === value) continue;
      await this.setConfig(dotted, value);
      (rec.restore ||= []).push({ key: dotted, value, before: before === undefined ? null : before, had: before !== undefined });
    }
    m.addons[id] = rec;
    await this.saveManifest(m);
    const hooks = await this.syncHooks();
    return { ok: true, created: rec.created, config: rec.config, problems: hooks.problems };
  }

  /** The files an add-on puts in the website: [{ rel ("layouts/…" or "assets/hugodesk/<id>.css|js"), src }] */
  filesOf(a) {
    const plan = [];
    for (const rel of a.files || []) plan.push({ rel: toPosix(rel), src: path.join(a._dir, 'files', rel) });
    if (a.css) plan.push({ rel: `assets/hugodesk/${a.id}.css`, src: path.join(a._dir, a.css) });
    if (a.js) plan.push({ rel: `assets/hugodesk/${a.id}.js`, src: path.join(a._dir, a.js) });
    return plan;
  }

  // ------------------------------------------------------------------ updates
  /**
   * What updating an active add-on to HugoDesk's current version would do. steps: [{ rel, do }] with do:
   *   update  the website has the installed version: replaced by the new one
   *   add     new in this version, or missing in the website: written
   *   remove  no longer part of the add-on, unchanged in the website: removed
   *   keep    you changed this file yourself: left as it is (it doesn't get the new version)
   * (same: the website already has the new version; only the record is updated.) Plus config (new settings with a
   * default that the site doesn't have yet) and create (starter pages / data files that are missing).
   */
  async updatePlan(a, rec) {
    const steps = [];
    const plan = this.filesOf(a);
    for (const p of plan) {
      const text = await fsp.readFile(p.src, 'utf8').catch(() => null);
      if (text === null) continue;
      const newHash = sha(text), had = rec.files?.[p.rel];
      const f = path.join(this.root, p.rel);
      const siteHash = (await exists(f)) ? sha(await fsp.readFile(f, 'utf8')) : null;
      if (had === undefined) {
        if (siteHash === null) steps.push({ rel: p.rel, do: 'add', text });
        else if (siteHash !== newHash) steps.push({ rel: p.rel, do: 'keep' });
        else steps.push({ rel: p.rel, do: 'same', text });
        continue;
      }
      if (siteHash === null) { steps.push({ rel: p.rel, do: 'add', text }); continue; }
      if (newHash === had) continue; // no new version of this file
      steps.push(siteHash === had ? { rel: p.rel, do: 'update', text } : siteHash === newHash ? { rel: p.rel, do: 'same', text } : { rel: p.rel, do: 'keep' });
    }
    for (const [rel, had] of Object.entries(rec.files || {})) {
      if (plan.some(p => p.rel === rel)) continue;
      const f = path.join(this.root, rel);
      if (!(await exists(f))) continue;
      steps.push({ rel, do: sha(await fsp.readFile(f, 'utf8')) === had ? 'remove' : 'keep' });
    }
    let cfg = {};
    try { cfg = await this.readConfig(); } catch { /* no defaults then */ }
    const config = Object.keys(a.config || {}).filter(k => k.split('.').reduce((o, x) => o?.[x], cfg) === undefined && !(rec.config || []).includes(k));
    const create = [];
    for (const rel of Object.keys({ ...(a.content || {}), ...(a.data || {}) })) {
      if (!(rec.created || []).includes(rel) && !(await exists(path.join(this.root, rel)))) create.push(rel);
    }
    const real = steps.filter(s => s.do !== 'same');
    return { steps: real, sameSteps: steps.filter(s => s.do === 'same'), config, create,
      available: real.some(s => s.do !== 'keep') || config.length > 0 || create.length > 0 };
  }

  /** Update an active add-on to HugoDesk's current version, keeping the files you changed yourself. */
  async update(id) {
    const a = await this.get(id);
    const m = await this.manifest();
    const rec = m.addons[id];
    if (!rec) throw new AddonError(`${a.name} is not active.`);
    rec.files ||= {};
    const { steps, sameSteps, config, create } = await this.updatePlan(a, rec);
    const done = { updated: [], added: [], removed: [], kept: [], config: [], created: [] };
    for (const s of [...steps, ...sameSteps]) {
      const f = path.join(this.root, s.rel);
      if (s.do === 'update' || s.do === 'add') {
        if (await exists(f)) await this.backup(f);
        await fsp.mkdir(path.dirname(f), { recursive: true });
        await fsp.writeFile(f, s.text, 'utf8');
        rec.files[s.rel] = sha(s.text);
        done[s.do === 'update' ? 'updated' : 'added'].push(s.rel);
      } else if (s.do === 'same') rec.files[s.rel] = sha(s.text);
      else if (s.do === 'remove') {
        await fsp.rm(f, { force: true });
        await this.pruneDirs(path.dirname(f));
        delete rec.files[s.rel];
        done.removed.push(s.rel);
      } else if (s.do === 'keep') done.kept.push(s.rel);
    }
    const starters = { ...(a.content || {}), ...(a.data || {}) };
    for (const rel of create) {
      const dest = path.join(this.root, rel);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.writeFile(dest, starters[rel], 'utf8');
      (rec.created ||= []).push(rel);
      done.created.push(rel);
    }
    for (const k of config) { await this.setConfig(k, a.config[k]); (rec.config ||= []).push(k); done.config.push(k); }
    rec.updated = new Date().toISOString();
    m.addons[id] = rec;
    await this.saveManifest(m);
    const hooks = await this.syncHooks();
    return { ok: true, ...done, problems: hooks.problems };
  }

  // ------------------------------------------------------------------ shortcodes still used in content
  /** The shortcodes an add-on installs: its files under layouts/_shortcodes/ (or shortcodes/) → ["link-card"] */
  shortcodesOf(a) {
    return (a.files || []).map(f => /^layouts\/_?shortcodes\/(.+)\.html$/i.exec(f)?.[1]).filter(Boolean);
  }

  /**
   * Pages that still use the add-on's shortcodes: [{ file, shortcode, count, line }]. Deactivating the add-on removes
   * the shortcode templates, and Hugo stops building a site whose content calls a shortcode that doesn't exist.
   * Escaped examples ({{</* x *\/>}}) and closing tags don't count.
   */
  async shortcodeUses(id) {
    const names = this.shortcodesOf(await this.get(id));
    if (!names.length) return [];
    let cfg = {};
    try { cfg = await this.readConfig(); } catch { /* default content folder */ }
    const dir = path.join(this.root, String(cfg.contentDir || 'content'));
    const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\{\\{[<%]-?\\s*(${names.map(esc).join('|')})(?=[\\s>%/-]|$)`, 'g');
    const uses = [];
    for (const f of await walk(dir)) {
      if (!/\.(md|markdown|mdown|html?|org|adoc|pandoc|rst)$/i.test(f)) continue;
      const text = await fsp.readFile(f, 'utf8').catch(() => '');
      const found = new Map();
      for (const m of text.matchAll(re)) {
        const u = found.get(m[1]) || { file: toPosix(path.relative(this.root, f)), shortcode: m[1], count: 0, line: text.slice(0, m.index).split('\n').length };
        u.count++;
        found.set(m[1], u);
      }
      uses.push(...found.values());
    }
    return uses.sort((x, y) => x.file.localeCompare(y.file));
  }

  /** @param {string} id  @param {{ force?: boolean }} [o]  force: deactivate even when content still uses its shortcodes */
  async uninstall(id, { force = false } = {}) {
    const a = await this.get(id);
    const m = await this.manifest();
    const rec = m.addons[id];
    if (!rec) throw new AddonError(`${a.name} is not active.`);
    if (!force) {
      const uses = await this.shortcodeUses(id);
      if (uses.length) {
        const files = [...new Set(uses.map(u => u.file))];
        throw new AddonError(`${a.name} was not deactivated: ${files.length === 1 ? 'a page still uses' : files.length + ' pages still use'} its shortcode ` +
          `(${files.slice(0, 5).join(', ')}${files.length > 5 ? ', …' : ''}). Remove it there first, or your site no longer builds.`, 409);
      }
    }
    const kept = [];
    for (const [rel, hash] of Object.entries(rec.files || {})) {
      const f = path.join(this.root, rel);
      if (!(await exists(f))) continue;
      if (sha(await fsp.readFile(f, 'utf8')) === hash) await fsp.rm(f, { force: true });
      else { kept.push(rel); await this.toTrash(f, rel); }
      await this.pruneDirs(path.dirname(f));
    }
    // Put back the settings changed for while it was active (not when someone changed them since)
    if (rec.restore?.length) {
      let cfg = {};
      try { cfg = await this.readConfig(); } catch { /* setConfig reports it */ }
      for (const r of rec.restore) {
        if (r.key.split('.').reduce((o, k) => o?.[k], cfg) !== r.value) continue;
        await this.setConfig(r.key, r.had ? r.before : undefined);
      }
    }
    delete m.addons[id];
    await this.saveManifest(m);
    const hooks = await this.syncHooks();
    return { ok: true, movedToTrash: kept, keptContent: rec.created || [], problems: hooks.problems };
  }

  async toTrash(file, rel) {
    const dest = path.join(this.trashDir, new Date().toISOString().replace(/[:.]/g, '-'), 'addon-files', rel);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.rename(file, dest).catch(async () => { await fsp.copyFile(file, dest); await fsp.rm(file, { force: true }); });
  }
  /** Remove folders this left empty, up to (not including) the website folder and its top-level folders. */
  async pruneDirs(dir) {
    const stop = new Set(['layouts', 'assets', 'static', 'content', 'data'].map(d => path.join(this.root, d)).concat(this.root));
    while (!stop.has(dir) && dir.startsWith(this.root)) {
      if ((await fsp.readdir(dir).catch(() => ['x'])).length) return;
      await fsp.rmdir(dir).catch(() => {});
      dir = path.dirname(dir);
    }
  }

  // ------------------------------------------------------------------ hooks
  /**
   * Make the hooks match the active add-ons: regenerate the hook partials, and add / remove the marked lines
   * in the page-frame template(s). Returns { problems }.
   */
  async syncHooks({ refresh = false } = {}) {
    const list = await this.catalog();
    const m = await this.manifest();
    const active = list.filter(a => m.addons[a.id]);
    const need = new Set();
    for (const a of active) for (const p of Object.keys(a.hooks || {})) need.add(p);
    if (active.some(a => a.css || a.js)) need.add('head');

    // 1. Hook partials (one per place) listing what each active add-on shows there
    const partials = {};
    for (const p of POINTS) {
      const lines = [`{{- /* Generated by HugoDesk (Add-ons): what the active add-ons show here. Changes are overwritten. */ -}}`];
      if (p === 'head') {
        lines.push(
          '{{- with resources.Match "hugodesk/*.css" }}{{ with resources.Concat "hugodesk/addons.css" . | minify | fingerprint }}',
          '<link rel="stylesheet" href="{{ .RelPermalink }}" integrity="{{ .Data.Integrity }}" crossorigin="anonymous">{{ end }}{{ end }}',
          '{{- with resources.Match "hugodesk/*.js" }}{{ with resources.Concat "hugodesk/addons.js" . | minify | fingerprint }}',
          '<script src="{{ .RelPermalink }}" integrity="{{ .Data.Integrity }}" crossorigin="anonymous" defer></script>{{ end }}{{ end }}',
          '{{- /* Accent colour chosen in HugoDesk (Add-ons) */}}',
          '{{- with site.Params.hugodesk.accent }}<style>:root{--hd-accent:{{ . | safeCSS }} !important;--hd-accent-soft:color-mix(in srgb,{{ . | safeCSS }} 12%,transparent) !important}</style>{{ end }}');
      }
      for (const a of active) {
        const part = a.hooks?.[p];
        if (typeof part === 'string') lines.push(`{{- partial "${part}" . }}`);
      }
      partials[p] = lines.join('\n') + '\n';
    }
    const hookFiles = {};
    for (const p of POINTS) {
      const rel = `${HOOK_DIR}/${p.replace(/[A-Z]/g, c => '-' + c.toLowerCase())}.html`;
      const f = path.join(this.root, rel);
      if (need.size) { await fsp.mkdir(path.dirname(f), { recursive: true }); await fsp.writeFile(f, partials[p], 'utf8'); hookFiles[rel] = sha(partials[p]); }
      else if (await exists(f)) { await fsp.rm(f, { force: true }); await this.pruneDirs(path.dirname(f)); }
    }

    // Shared colours for every add-on's CSS (sorted first in the bundle by its name)
    const base = path.join(this.root, 'assets/hugodesk/_base.css');
    if (need.has('head')) {
      const text = await fsp.readFile(path.join(this.dir, '_base.css'), 'utf8');
      await fsp.mkdir(path.dirname(base), { recursive: true });
      await fsp.writeFile(base, text, 'utf8');
      hookFiles['assets/hugodesk/_base.css'] = sha(text);
    } else if (await exists(base)) { await fsp.rm(base, { force: true }); await this.pruneDirs(path.dirname(base)); }

    // 2. Marked lines in the page frame
    m.hooks ??= { files: {} };
    const themeDir = await this.themeDir();
    const problems = [];
    const frames = await this.frameFiles(themeDir);
    const touched = new Set();
    for (const fr of frames) {
      const site = path.join(this.root, fr.rel);
      const siteExists = await exists(site);
      const info = m.hooks.files[fr.rel] || (siteExists ? { created: false } : { created: true });
      const themeFile = themeDir ? path.join(themeDir, fr.rel) : null;
      const original = siteExists ? await fsp.readFile(site, 'utf8') : await fsp.readFile(themeFile, 'utf8');
      // refresh: a copy HugoDesk made is re-made from the theme's current version (after a theme update)
      const fresh = refresh && info.created && themeFile && await exists(themeFile);
      const stripped = (fresh ? await fsp.readFile(themeFile, 'utf8') : original).replace(HOOK_RE, '');
      const { text, points } = need.size ? inject(stripped, need) : { text: stripped, points: [] };
      if (!points.length) {
        // Nothing (left) to add here: remove our lines; delete the copy if it is the theme's template again
        if (siteExists && original !== stripped) {
          const themeText = themeDir ? await fsp.readFile(path.join(themeDir, fr.rel), 'utf8').catch(() => null) : null;
          if (info.created && themeText === stripped) { await fsp.rm(site, { force: true }); await this.pruneDirs(path.dirname(site)); }
          else { await this.backup(site); await fsp.writeFile(site, stripped, 'utf8'); }
        }
        delete m.hooks.files[fr.rel];
        continue;
      }
      if (text !== original) {
        if (siteExists) await this.backup(site);
        await fsp.mkdir(path.dirname(site), { recursive: true });
        await fsp.writeFile(site, text, 'utf8');
      }
      m.hooks.files[fr.rel] = { created: info.created, points, themeHash: info.created && themeFile && await exists(themeFile) ? sha(await fsp.readFile(themeFile, 'utf8')) : undefined };
      points.forEach(p => touched.add(p));
    }
    // Files hooked before that no longer qualify (e.g. the theme changed): take our lines out again
    for (const [rel, info] of Object.entries(m.hooks.files)) {
      if (frames.some(f => f.rel === rel)) continue;
      const site = path.join(this.root, rel);
      if (await exists(site)) {
        const text = await fsp.readFile(site, 'utf8'), stripped = text.replace(HOOK_RE, '');
        const themeText = themeDir ? await fsp.readFile(path.join(themeDir, rel), 'utf8').catch(() => null) : null;
        if (info.created && themeText === stripped) { await fsp.rm(site, { force: true }); await this.pruneDirs(path.dirname(site)); }
        else if (stripped !== text) { await this.backup(site); await fsp.writeFile(site, stripped, 'utf8'); }
      }
      delete m.hooks.files[rel];
    }
    for (const p of need) if (!touched.has(p)) problems.push(HOOK_PROBLEM[p]);
    m.hooks.partials = need.size ? hookFiles : {};
    m.hooks.problems = problems;
    await this.saveManifest(m);
    return { problems };
  }

  /** Layout files with <head>, <body> or block "main": the site's own (they win) and the theme's. */
  async frameFiles(themeDir) {
    const found = new Map();
    const scan = async (base, from) => {
      for (const f of await walk(path.join(base, 'layouts'))) {
        if (!/\.html$/i.test(f)) continue;
        const rel = toPosix(path.relative(base, f));
        if (rel.startsWith(HOOK_DIR) || rel.startsWith('layouts/_partials/hugodesk/')) continue;
        if (found.has(rel)) continue;
        const text = maskComments((await fsp.readFile(f, 'utf8')).replace(HOOK_RE, ''));
        if (/<\/head>|<body\b|<\/body>|\{\{-?\s*block\s+"main"/i.test(text)) found.set(rel, { rel, from });
      }
    };
    await scan(this.root, 'site');
    if (themeDir) await scan(themeDir, 'theme');
    return [...found.values()];
  }
}

const HOOK_PROBLEM = {
  head: 'No </head> found in the theme: add-on styles and scripts are not loaded.',
  bodyStart: 'No <body> tag found in the theme: the top bar can\'t be placed.',
  bodyEnd: 'No </body> found in the theme.',
  sidebar: 'The theme has no {{ block "main" }} to place the sidebar next to.',
};

// The template with its comments (Go template comments and HTML comments) blanked out, at the same length,
// so positions found in it are valid in the real text.
function maskComments(t) {
  return t.replace(/\{\{-?\s*\/\*[\s\S]*?\*\/\s*-?\}\}|<!--[\s\S]*?-->/g, m => m.replace(/[^\n]/g, ' '));
}

/** Add the marked lines for the needed places that this template has (never inside a comment). Returns { text, points }. */
function inject(t, need) {
  const mt = maskComments(t);
  const ins = []; // [position, text]
  const points = [];
  const call = name => `{{ partial "hugodesk/hooks/${name}.html" . }}`;
  const mark = s => OPEN + s + CLOSE;
  const all = re => [...mt.matchAll(re)];
  if (need.has('head')) {
    const ms = all(/<\/head>/gi);
    ms.forEach(m => ins.push([m.index, mark(call('head'))]));
    if (ms.length) points.push('head');
  }
  if (need.has('bodyStart')) {
    // the <body …> tag may contain template actions with ">" inside; one per branch of an if/else is fine
    const ms = all(/<body\b(?:\{\{[\s\S]*?\}\}|[^>])*>/gi);
    ms.forEach(m => ins.push([m.index + m[0].length, mark(call('body-start'))]));
    if (ms.length) points.push('bodyStart');
  }
  if (need.has('bodyEnd')) {
    const ms = all(/<\/body>/gi);
    ms.forEach(m => ins.push([m.index, mark(call('body-end'))]));
    if (ms.length) points.push('bodyEnd');
  }
  if (need.has('sidebar')) {
    const b = mt.search(/\{\{-?\s*block\s+"main"/);
    if (b >= 0) {
      // Wrap the <main> element around the block when there is one, else the block itself
      const open = mt.lastIndexOf('<main', b), closeBefore = mt.lastIndexOf('</main>', b), close = mt.indexOf('</main>', b);
      let start = -1, end = -1;
      if (open >= 0 && closeBefore < open && close > b) { start = open; end = close + '</main>'.length; }
      else {
        const m = /\{\{-?\s*block\s+"main"[^}]*\}\}[\s\S]*?\{\{-?\s*end\s*-?\}\}/.exec(mt.slice(b));
        if (m) { start = b; end = b + m[0].length; }
      }
      if (start >= 0) {
        ins.push([start, mark('<div class="hd-layout">')], [end, mark(call('sidebar') + '</div>')]);
        points.push('sidebar');
      }
    }
  }
  // Insert from the end, so the earlier positions stay valid
  for (const [pos, text] of ins.sort((a, b) => b[0] - a[0])) t = t.slice(0, pos) + text + t.slice(pos);
  return { text: t, points };
}

export function cmpVersion(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
}
