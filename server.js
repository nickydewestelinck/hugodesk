// HugoDesk: a local CMS for any Hugo site. Run with:  npm start  (from the HugoDesk folder)
// Listens on 127.0.0.1 only. Edits the same files you would edit by hand:
//   the site config (hugo.toml / .yaml / .json), content/**, data/**, static/<media folder>/**
// Settings: hugodesk.json next to this file (see hugodesk.example.json and InstallInstructions.md).
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WordPressClient, scanSite, runImport } from './wordpress.js';
import { BackupStore, createZip, restoreZip, stamp } from './backup.js';
import { Analytics, makePageMatcher } from './analytics.js';
import { Social } from './social.js';
import { optimizePostImages } from './image-optimize.js';
import { Addons, AddonError } from './addons.js';
import { Maintenance } from './maintenance.js';
import { addTheme, themeNameFrom, removeTheme, looksLikeTheme } from './themes-add.js';
import { Prereqs } from './prereqs.js';
import { GitHub } from './github.js';
import domino from '@mixmark-io/domino';
import { parseText, stringifyText, formatOfFile, leadingComments, updateYamlText, updateTomlText, splitFrontMatter as splitFm, joinFrontMatter as joinFm, setTopLevelFrontMatter, setConfigValue } from './formats.js';

/** Where HugoDesk's code lives (server, public/, node_modules/). */
const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
/** Where settings, backups, trash and tokens are kept: the HugoDesk folder, or the folder in the HUGODESK_DATA environment variable. */
const CMS_DIR = process.env.HUGODESK_DATA ? path.resolve(process.env.HUGODESK_DATA) : APP_DIR;
fs.mkdirSync(CMS_DIR, { recursive: true });
/** Hugo looks for these names, in this order. config/_default/ is used when there is no root config file. */
const CONFIG_NAMES = ['hugo.toml', 'hugo.yaml', 'hugo.yml', 'hugo.json', 'config.toml', 'config.yaml', 'config.yml', 'config.json'];
const SETTINGS = loadSettings();
/** HugoDesk itself (About HugoDesk): name, version, license and links from package.json */
const APP = (() => { try { return JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8')); } catch { return {}; } })();
// The site being edited. Not constant: the site menu under the logo can switch to another site (openSite()).
let { root: ROOT, configFile: CONFIG_FILE } = findSite();
/** false = no website chosen yet: HugoDesk shows its welcome screen and only the site-choosing API answers */
let SITE_OPEN = !!ROOT;
if (!SITE_OPEN) ROOT = path.join(CMS_DIR, '.no-site'); // placeholder so start-up code has a path; never read or written (API is locked)
let CONFIG_FORMAT = formatOfFile(CONFIG_FILE || '');

/** hugodesk.json (or the older site.json). Every key is optional. */
function loadSettings() {
  for (const name of ['hugodesk.json', 'site.json']) {
    const file = path.join(CMS_DIR, name);
    if (!fs.existsSync(file)) continue;
    try { return { ...JSON.parse(fs.readFileSync(file, 'utf8')), _file: name }; }
    catch (e) { console.error(`\n  Could not read ${file}: ${e.message}\n`); process.exit(1); }
  }
  return { _file: null };
}

function configFileIn(dir) {
  for (const base of [dir, path.join(dir, 'config', '_default')])
    for (const n of CONFIG_NAMES) if (fs.existsSync(path.join(base, n))) return path.join(base, n);
  return null;
}

/**
 * The Hugo site HugoDesk edits. In order:
 *   1. the HUGO_SITE environment variable (the start script's -Site)
 *   2. "site" in hugodesk.json (absolute, or relative to the HugoDesk folder)
 *   3. the website opened last time (sites.json, written by the site menu and the welcome screen)
 *   4. the folder above HugoDesk (when HugoDesk lives inside the site, e.g. as hugodesk/)
 * None of these: { root: null }. HugoDesk then starts with its welcome screen to choose a website.
 */
function findSite() {
  const candidates = [];
  if (process.env.HUGO_SITE) candidates.push(['HUGO_SITE', path.resolve(process.env.HUGO_SITE)]);
  if (SETTINGS.site) candidates.push([SETTINGS._file, path.resolve(CMS_DIR, SETTINGS.site)]);
  try {
    const last = JSON.parse(fs.readFileSync(path.join(CMS_DIR, 'sites.json'), 'utf8')).recent?.[0]?.path;
    if (last) candidates.push(['last used', path.resolve(last)]);
  } catch { /* no sites.json yet */ }
  candidates.push(['parent folder', path.resolve(APP_DIR, '..')]);
  for (const [from, dir] of candidates) {
    const configFile = configFileIn(dir);
    if (configFile) return { root: dir, configFile };
    if (from !== 'parent folder') console.error(`  No Hugo config file (hugo.toml, hugo.yaml, …) in ${dir} (from ${from})`);
  }
  return { root: null, configFile: null };
}
const PORT = Number(process.env.CMS_PORT || SETTINGS.port || 4321);
const HUGO_PORT = Number(process.env.HUGO_PORT || SETTINGS.hugoPort || 1313);
const BACKUP_DIR = path.join(CMS_DIR, 'backups');
const TRASH_DIR = path.join(CMS_DIR, 'trash');
let DATA_DIR = path.join(ROOT, 'data');
/** Folder under static/ for the media library and image uploads */
const MEDIA = String(SETTINGS.mediaFolder || 'images').replace(/^[/\\]+|[/\\]+$/g, '') || 'images';
const MEDIA_RE = new RegExp('^' + MEDIA.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\/|$)');
/**
 * The preset: which screens are shown. "beacon" turns on the screens made for the Beacon theme (About page, Speaking
 * sessions, Events, Header & top bar, Sidebar, Footer). Set "preset" in hugodesk.json to fix it; otherwise it follows
 * the open website: "beacon" when its active theme is a Beacon theme (beacon, beacon-christmas…) or its theme.toml
 * says preset = "beacon", else "generic". Worked out per request, because the website can be switched while running.
 */
async function sitePreset() {
  if (SETTINGS.preset) return SETTINGS.preset;
  if (!SITE_OPEN) return 'generic';
  try {
    const theme = [].concat((await readConfig()).theme || [])[0] || '';
    if (/^beacon([-_].*)?$/i.test(theme)) return 'beacon'; // beacon, beacon-christmas, beacon_easter…
    const t = await fsp.readFile(path.join(ROOT, 'themes', theme, 'theme.toml'), 'utf8').catch(() => '');
    if (t.split('\n').some(l => l.replace(/[\s"']/g, '') === 'preset=beacon')) return 'beacon';
  } catch { /* no config: generic */ }
  return 'generic';
}
const PRESET_SETTING = SETTINGS.preset || 'auto';
/** Optional screens / tools for a preset (hugodesk.json "features" switches them on or off). */
const featuresFor = preset => ({
  wordpress: true, analytics: true, social: true, backup: true, seo: true, themes: true,
  beacon: preset === 'beacon',
  ...(SETTINGS.features || {}),
});
/** Where the Google Analytics Measurement ID lives in the config: Beacon reads params.analytics.google, Hugo services.googleAnalytics.id. */
const analyticsKeyFor = preset => SETTINGS.analyticsIdKey || (preset === 'beacon' ? 'params.analytics.google' : 'services.googleAnalytics.id');
/** Where the Google Tag Manager container ID lives: Beacon reads params.analytics.tagManager, the Cookie consent add-on params.hugodesk.tagManager. */
const tagManagerKeyFor = preset => SETTINGS.tagManagerKey || (preset === 'beacon' ? 'params.analytics.tagManager' : 'params.hugodesk.tagManager');
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|ico)$/i;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.avif': 'image/avif', '.ico': 'image/x-icon', '.map': 'application/json',
};

// ---------------------------------------------------------------- helpers
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

/** Resolve a path relative to `base` and refuse anything that escapes it. */
function safeJoin(base, rel = '') {
  const full = path.resolve(base, String(rel).replace(/^[/\\]+/, ''));
  if (full !== base && !full.startsWith(base + path.sep)) throw new HttpError(400, 'Path outside the allowed folder');
  return full;
}
const toPosix = p => p.split(path.sep).join('/');
const exists = p => fsp.access(p).then(() => true, () => false);

function slugify(s) {
  return String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'untitled';
}

function localIsoNow() {
  const d = new Date(), off = -d.getTimezoneOffset(), pad = n => String(Math.abs(Math.trunc(n))).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${off >= 0 ? '+' : '-'}${pad(off / 60)}:${pad(off % 60)}`;
}

/** TOML dates (unquoted) come back as Date-like objects; turn them into strings for the browser. */
function plain(v) {
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

/** Remove empty strings / empty objects so saved files stay tidy. Empty arrays are kept (they can be meaningful). */
function clean(v) {
  if (Array.isArray(v)) return v.map(clean).filter(x => x !== undefined);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      const c = clean(x);
      if (c === undefined || c === null || c === '') continue;
      if (c && typeof c === 'object' && !Array.isArray(c) && !Object.keys(c).length) continue;
      out[k] = c;
    }
    return out;
  }
  return v;
}

/**
 * Themes HugoDesk may switch between: folders in themes/ that look like a Hugo theme (a theme.toml, a
 * layouts/ folder or a hugo.* / config.* file). When any theme.toml says cms = true, only those are offered
 * (lets a site with several helper themes show just its real choices).
 */
async function listThemes() {
  const dir = path.join(ROOT, 'themes');
  const all = [];
  for (const d of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (!d.isDirectory()) continue;
    const base = path.join(dir, d.name);
    let t = {};
    try { t = parseText(await fsp.readFile(path.join(base, 'theme.toml'), 'utf8'), 'toml'); } catch { /* no or broken theme.toml */ }
    const looksLikeTheme = Object.keys(t).length || (await exists(path.join(base, 'layouts'))) || configFileIn(base);
    if (!looksLikeTheme) continue;
    all.push({ id: d.name, name: t.name || d.name, description: t.description || '', swatches: Array.isArray(t.swatches) ? t.swatches : [], cms: t.cms === true, palettes: t.palettes === true });
  }
  return all;
}

// ---------------------------------------------------------------- site config (any format)
async function readConfigText() { return fsp.readFile(CONFIG_FILE, 'utf8'); }
async function readConfig() { return parseText(await readConfigText(), CONFIG_FORMAT) || {}; }
/** Colour palettes (data/palettes.toml), for themes whose theme.toml says palettes = true (Beacon). The keys a palette sets: */
const PALETTE_KEYS = ['brand', 'accent', 'bg', 'topbar', 'footer', 'darkBrand', 'darkBg', 'darkSurface'];
const relConfig = () => (CONFIG_FILE ? toPosix(path.relative(ROOT, CONFIG_FILE)) : '');

/** Write a whole config object (structured editors). Keeps the comment block at the top of TOML/YAML files. */
async function writeConfig(obj) { await writeStructured(CONFIG_FILE, obj); }

/** Change one config value with a minimal edit (keeps comments). value undefined = remove it. */
async function setConfig(dotted, value) {
  const text = await readConfigText();
  const updated = setConfigValue(text, CONFIG_FORMAT, dotted, value);
  const check = dotted.split('.').reduce((o, k) => o?.[k], parseText(updated, CONFIG_FORMAT));
  if (value !== undefined && check !== value) throw new HttpError(500, `Could not update ${relConfig()}`);
  await backup(CONFIG_FILE);
  await fsp.writeFile(CONFIG_FILE, updated, 'utf8');
}

/** Sections that hold the blog posts: hugodesk.json "postsSection", else params.mainSections, else "posts". */
async function postSections() {
  if (SETTINGS.postsSection) return [].concat(SETTINGS.postsSection);
  let cfg = {};
  try { cfg = await readConfig(); } catch { /* defaults */ }
  const main = cfg.params?.mainSections || cfg.params?.mainsections || cfg.mainSections;
  if (Array.isArray(main) && main.length) return main.map(String);
  if (typeof main === 'string' && main) return [main];
  return ['posts'];
}

/** Front matter format for new files: hugodesk.json "frontMatter", else archetypes/default.md, else the config format. */
let fmFormatCache = null;
async function newFrontMatterFormat() {
  if (SETTINGS.frontMatter && ['toml', 'yaml', 'json'].includes(SETTINGS.frontMatter)) return SETTINGS.frontMatter;
  if (fmFormatCache) return fmFormatCache;
  try {
    const text = await fsp.readFile(path.join(ROOT, 'archetypes', 'default.md'), 'utf8');
    const t = text.replace(/^﻿/, '');
    fmFormatCache = t.startsWith('+++') ? 'toml' : t.startsWith('---') ? 'yaml' : t.startsWith('{') ? 'json' : null;
  } catch { /* no archetype */ }
  return (fmFormatCache ||= CONFIG_FORMAT);
}

/** Copy a file into backups/ with a timestamp before overwriting it. */
const autoBackupAt = new Map(); // file → time of its last backup, so autosaves don't make a backup every few seconds
const AUTO_BACKUP_EVERY = 10 * 60 * 1000;

async function backup(file) {
  if (!(await exists(file))) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(BACKUP_DIR, stamp, toPosix(path.relative(ROOT, file)));
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await fsp.copyFile(file, dest);
}

/** Rewrite a TOML / YAML / JSON file from an object, keeping its leading comment block. Validates before writing. */
async function writeStructured(file, obj) {
  const format = formatOfFile(file);
  const old = (await exists(file)) ? await fsp.readFile(file, 'utf8') : '';
  // YAML and TOML keep all their comments: only what changed is edited (TOML: checked by reading it back; when that
  // isn't possible the file is rewritten as before). JSON has no comments and is rewritten.
  const full = () => leadingComments(old, format) + stringifyText(clean(obj), format) + '\n';
  let text;
  if (format === 'yaml' && old.trim()) text = updateYamlText(old, clean(obj));
  else if (format === 'toml' && old.trim()) {
    text = updateTomlText(old, clean(obj));
    if (text === null) { console.log(`  ${path.basename(file)}: rewritten in full (this change could not be made in place)`); text = full(); }
  } else text = full();
  parseText(text, format); // sanity check before touching the disk
  await backup(file);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, text, 'utf8');
}

// ---------------------------------------------------------------- content files
let CONTENT = path.join(ROOT, 'content');

/**
 * "Last updated" (lastmod) when a post goes live: publishing a draft sets lastmod to the post's date, and a published
 * post never keeps a lastmod older than its date (e.g. after moving the date later). Otherwise the sitemap, the RSS
 * feed's lastBuildDate and article:modified_time say the new post is older than it is, and feed readers miss it.
 * before: the front matter as it was in the file (null for a new file); now: as it will be saved.
 * Returns the new lastmod (the date's own value), or undefined when nothing changes.
 */
function lastmodOnPublish(before, now) {
  if (!now || now.draft || !now.date) return undefined;
  const t = v => { const d = v instanceof Date ? v : new Date(String(v)); return isNaN(d) ? null : d.getTime(); };
  const date = t(now.date);
  if (date === null) return undefined;
  const published = !!before?.draft; // a draft that goes live now
  const lm = now.lastmod ? t(now.lastmod) : null;
  if (published ? lm !== date : lm !== null && lm < date) return now.date;
  return undefined;
}

function splitFrontMatter(text) {
  try {
    const r = splitFm(text);
    return { ...r, fm: plain(r.fm) };
  } catch (e) { throw new HttpError(422, 'Could not read the front matter: ' + e.message); }
}

/** fm + body → file text. format: 'toml' | 'yaml' | 'json' (the file's own format when saving an existing file). */
function joinFrontMatter(fm, body, format = 'toml') {
  return joinFm(clean(fm), body, format === 'none' ? 'toml' : format);
}

async function walk(dir, out = []) {
  for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, out); else out.push(p);
  }
  return out;
}

async function listContent() {
  const files = (await walk(CONTENT)).filter(f => f.endsWith('.md'));
  const sections = await postSections();
  const items = [];
  for (const f of files) {
    const rel = toPosix(path.relative(CONTENT, f));
    let fm = {}, error = null;
    try { fm = splitFrontMatter(await fsp.readFile(f, 'utf8')).fm; } catch (e) { error = e.message; }
    const isBundle = /(^|\/)index\.md$/.test(rel);
    const section = rel.includes('/') ? rel.split('/')[0] : '';
    const isPost = sections.includes(section) && !/(^|\/)_index\.md$/.test(rel);
    if (!Array.isArray(fm.tags)) fm.tags = typeof fm.tags === 'string' && fm.tags ? [fm.tags] : [];
    items.push({
      path: rel, section, kind: isPost ? 'post' : 'page', bundle: isBundle,
      title: fm.title || path.basename(isBundle ? path.dirname(rel) : rel, '.md'),
      date: fm.date || '', draft: !!fm.draft, tags: fm.tags || [], categories: Array.isArray(fm.categories) ? fm.categories : [], layout: fm.layout || '',
      slug: fm.slug || '', keyphrase: fm.keyphrase || '', seoTitle: fm.seoTitle || '', aliases: Array.isArray(fm.aliases) ? fm.aliases : [], error,
    });
  }
  return items.sort((a, b) => String(b.date).localeCompare(String(a.date)) || a.title.localeCompare(b.title));
}

// ---- Post view counts (sites with the view counter: layouts/_partials/view-count.html and/or data/viewcounts.json)
let viewsCache = { root: null, at: 0, live: new Map() }; // live counts per post slug, kept for a minute
async function postViews(urls) {
  const partial = ['layouts/_partials/view-count.html', 'layouts/partials/view-count.html'];
  const hasPartial = (await Promise.all(partial.map(p => exists(path.join(ROOT, p))))).some(Boolean);
  let base = null;
  try { base = JSON.parse(await fsp.readFile(path.join(DATA_DIR, 'viewcounts.json'), 'utf8')).posts || {}; } catch { /* no starting numbers */ }
  if (!hasPartial && !base) return { available: false, live: false, views: {} };

  // Same key as the site: the last part of the post's address, lowercase
  const slugOf = u => path.posix.basename(u).toLowerCase();
  let origin = null;
  try { const cfg = await readConfig(); origin = new URL(cfg.baseURL || cfg.baseurl).origin; } catch { /* no live site address */ }

  if (viewsCache.root !== ROOT || Date.now() - viewsCache.at > 60000) viewsCache = { root: ROOT, at: Date.now(), live: new Map() };
  let live = false;
  if (hasPartial && origin && !/localhost|127\.0\.0\.1|example\.(org|com)/i.test(origin)) {
    const todo = [...new Set(urls)].filter(u => !viewsCache.live.has(slugOf(u)));
    const one = async u => {
      try {
        const r = await fetch(`${origin}/api/views?path=${encodeURIComponent(u)}`, { headers: { 'User-Agent': SITE_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
        const d = r.ok ? await r.json() : null;
        viewsCache.live.set(slugOf(u), typeof d?.views === 'number' ? d.views : null);
      } catch { viewsCache.live.set(slugOf(u), null); }
    };
    for (let i = 0; i < todo.length; i += 8) await Promise.all(todo.slice(i, i + 8).map(one)); // 8 at a time
    live = urls.some(u => viewsCache.live.get(slugOf(u)) != null);
  }
  const views = {};
  for (const u of urls) {
    const b = Number(base?.[slugOf(u)]) || 0, l = viewsCache.live.get(slugOf(u));
    views[u] = l == null && !b ? null : b + (l || 0);
  }
  return { available: true, live, views };
}

/** URL the post/page will have on the site (used for "View" links), following [permalinks] in the site config. */
function siteUrl(item, permalinks = {}) {
  // [permalinks.page] posts = '…' (Hugo 0.120+) or the older [permalinks] posts = '…'
  const old = typeof permalinks?.[item.section] === 'string' ? permalinks[item.section] : null;
  const pattern = item.section && !item.path.endsWith('_index.md') ? (permalinks?.page?.[item.section] || old) : null;
  const baseName = item.bundle ? path.posix.basename(path.posix.dirname(item.path)) : path.posix.basename(item.path, '.md');
  if (pattern) {
    const d = item.date ? new Date(item.date) : null;
    const ok = d && !isNaN(d), pad = n => String(n).padStart(2, '0');
    const tokens = {
      year: ok ? String(d.getFullYear()) : '', month: ok ? pad(d.getMonth() + 1) : '', day: ok ? pad(d.getDate()) : '',
      slug: item.slug || slugify(item.title), // Hugo's :slug falls back to the title
      title: slugify(item.title), contentbasename: baseName, filename: baseName, section: item.section,
    };
    return pattern.replace(/:(contentbasename|filename|section|year|month|day|slug|title)/g, (_, t) => tokens[t]).replace(/\/{2,}/g, '/');
  }
  const p = item.path.replace(/(^|\/)(_?index)\.md$/, '$1').replace(/\.md$/, '/');
  return '/' + p;
}

/** Turn posts/foo.md into posts/foo/index.md so images can live next to it. */
async function ensureBundle(rel) {
  if (/(^|\/)_?index\.md$/.test(rel)) return rel;
  const src = safeJoin(CONTENT, rel);
  const dirRel = rel.replace(/\.md$/, '');
  const dir = safeJoin(CONTENT, dirRel);
  if (await exists(dir)) throw new HttpError(409, `Folder content/${dirRel} already exists`);
  await backup(src);
  await fsp.mkdir(dir, { recursive: true });
  await fsp.rename(src, path.join(dir, 'index.md'));
  return dirRel + '/index.md';
}

/** Move a file or folder in content/ to <HugoDesk>/trash/<timestamp>/… (so it can be restored). Returns the new place. */
async function moveToTrash(target) {
  const dest = path.join(TRASH_DIR, new Date().toISOString().replace(/[:.]/g, '-'), toPosix(path.relative(CONTENT, target)));
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await fsp.cp(target, dest, { recursive: true });
  await fsp.rm(target, { recursive: true, force: true });
  return path.basename(CMS_DIR) + '/' + toPosix(path.relative(CMS_DIR, dest));
}

/** Tags used in posts, plus tags created under Site settings > Tag colours that no post uses yet */
async function allTags() {
  const slug = t => String(t).trim().toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}._~+-]+/gu, '');
  const bySlug = new Map();
  for (const i of await listContent()) for (const t of i.tags || []) if (!bySlug.has(slug(t))) bySlug.set(slug(t), t);
  let colours = {};
  try { colours = (await readConfig()).params?.tagColors || {}; } catch { /* no colours */ }
  for (const key of Object.keys(colours)) {
    // 'static-sites' -> 'Static Sites'
    if (!bySlug.has(slug(key))) bySlug.set(slug(key), key.split(/[-\s]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' '));
  }
  return [...bySlug.values()].sort((a, b) => a.localeCompare(b));
}

/** The tag as Hugo's `lower | urlize` writes it (the key in [params.tagColors] and the tag's URL): "Beginner's Guide" -> "beginners-guide" */
function tagKey(name) {
  let out = '';
  for (const ch of String(name).trim().toLowerCase()) {
    if (/\s/.test(ch)) out += '-';
    else if (/[\p{L}\p{N}\p{M}]/u.test(ch) || '._/\\-#+~%'.includes(ch)) out += ch;
  }
  return out.replace(/[^\x00-\x7f]/g, c => encodeURIComponent(c));
}

/** The palette the active theme picks automatic tag colours from (its tag-color.html partial), or null. */
async function tagPalette(theme) {
  const names = ['_partials/tag-color.html', 'partials/tag-color.html'];
  const files = [...names.map(n => path.join(ROOT, 'layouts', n)), ...(theme ? names.map(n => path.join(ROOT, 'themes', theme, 'layouts', n)) : [])];
  for (const f of files) {
    const text = await fsp.readFile(f, 'utf8').catch(() => null);
    if (text == null) continue;
    const m = text.match(/\$palette\s*:=\s*slice\s+((?:"#[0-9a-fA-F]{3,8}"\s*)+)/);
    return m ? [...m[1].matchAll(/"(#[0-9a-fA-F]{3,8})"/g)].map(x => x[1]) : null;
  }
  return null;
}

/**
 * Every tag used in a post or page (also imported ones), plus tags that only have a colour in [params.tagColors].
 * color = what the site shows: the custom colour, or the automatic one the theme picks (md5 of the tag, like tag-color.html).
 */
async function tagColorList() {
  let cfg = {};
  try { cfg = await readConfig(); } catch { /* defaults */ }
  const custom = cfg.params?.tagColors || {};
  const palette = await tagPalette(cfg.theme);
  const autoColor = key => palette?.length ? palette[parseInt(crypto.createHash('md5').update(key).digest('hex').slice(0, 4), 16) % palette.length] : null;
  const byKey = new Map();
  for (const item of await listContent()) {
    for (const t of new Set((item.tags || []).map(String))) {
      const key = tagKey(t);
      if (!key) continue;
      const row = byKey.get(key) || { key, name: t, posts: 0, drafts: 0 };
      if (item.draft) row.drafts++; else row.posts++;
      byKey.set(key, row);
    }
  }
  for (const key of Object.keys(custom)) {
    if (!byKey.has(key)) byKey.set(key, { key, name: key.split(/[-\s]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' '), posts: 0, drafts: 0 });
  }
  const tags = [...byKey.values()].map(r => ({ ...r, auto: autoColor(r.key), custom: custom[r.key] ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  return { tags, automatic: !!palette };
}

// ---------------------------------------------------------------- WordPress import job (one at a time)
let wpJob = null;

/** The site's posts and pages with their address, for "already on the site" in the WordPress import. */
async function wpExisting(cfg) {
  return (await listContent()).map(i => ({
    ...i, url: siteUrl(i, cfg.permalinks || {}),
    folder: i.bundle ? path.posix.basename(path.posix.dirname(i.path)) : path.posix.basename(i.path, '.md'),
  }));
}

/** Add imported top-level pages to a menu (after the existing items, in WordPress' page order). Returns their titles. */
async function addPagesToMenu(menu, pages) {
  if (!pages.length) return [];
  const cfg = await readConfig();
  const key = cfg.menus ? 'menus' : cfg.menu ? 'menu' : 'menus'; // Hugo accepts both; keep the one the site uses
  cfg[key] ??= {}; cfg[key][menu] ??= [];
  const list = cfg[key][menu];
  let weight = list.reduce((m, x) => Math.max(m, Number(x.weight) || 0), 0);
  const added = [];
  for (const p of [...pages].sort((a, b) => a.menuOrder - b.menuOrder)) {
    const ref = '/' + p.folder;
    if (list.some(x => x.pageRef === ref || x.url === p.url || x.pageRef === p.url.replace(/\/$/, ''))) continue;
    weight += 10;
    list.push({ name: p.title, pageRef: ref, weight });
    added.push(p.title);
  }
  if (added.length) await writeConfig(cfg); // writeConfig makes a backup first
  return added;
}

// ---------------------------------------------------------------- Backup & restore (see backup.js). One job at a time.
let backups = new BackupStore({ cmsDir: CMS_DIR, siteDir: ROOT });
const WORK_DIR = path.join(CMS_DIR, 'tmp');
let backupJob = null;

function startBackupJob(kind, work) {
  if (backupJob?.running) throw new HttpError(409, `A ${backupJob.kind} is already running`);
  const job = backupJob = { id: Date.now(), kind, running: true, progress: 0, log: [], result: null, error: null };
  const update = ev => {
    if (ev.line) job.log.push(ev.line);
    if (ev.progress != null) job.progress = Math.max(job.progress, Math.min(1, ev.progress));
  };
  work(update)
    .then(r => { job.result = r; job.progress = 1; })
    .catch(e => { job.error = e.message; job.log.push('✗ ' + e.message); if (!e.status) console.error(e); })
    .finally(() => { job.running = false; });
  return { ok: true, id: job.id };
}

async function siteTitle() {
  try { return (await readConfig()).title || ''; } catch { return ''; }
}

/** Zip the website into the local folder and/or upload it to Azure. share = [start, span] of the job's progress bar. */
async function runBackup({ targets, reason = 'manual' }, log, share = [0, 1]) {
  const s = await backups.load();
  const toLocal = targets.includes('local'), toAzure = targets.includes('azure');
  const name = `website-backup-${stamp()}${reason === 'before-restore' ? '-before-restore' : ''}.zip`;
  const dest = toLocal ? path.join(s.local.folder, name) : path.join(WORK_DIR, name);
  const [from, span] = share;
  log({ line: `Packing the website (${s.include.git ? 'with' : 'without'} Git history, ${s.include.public ? 'with' : 'without'} the built public/ folder)…` });
  const manifest = await createZip(ROOT, dest, { include: s.include, title: await siteTitle(), reason }, p => log({ progress: from + p * span * (toAzure ? 0.5 : 1) }));
  const size = (await fsp.stat(dest)).size;
  log({ line: `✓ ${manifest.files} files, ${(size / 1048576).toFixed(1)} MB` + (toLocal ? ` → ${dest}` : '') });
  let azureUrl = null;
  try {
    if (toAzure) {
      log({ line: 'Uploading to Azure Storage…' });
      azureUrl = await backups.uploadAzure(dest, manifest, p => log({ progress: from + span * (0.5 + p * 0.5) }));
      log({ line: `✓ Uploaded → ${azureUrl}` });
    }
  } finally {
    if (!toLocal) await fsp.rm(dest, { force: true });
  }
  if (toLocal) for (const old of await backups.prune()) log({ line: `Removed old backup ${old} (keeping the newest ${s.keepLocal})` });
  return { name, files: manifest.files, size, local: toLocal ? dest : null, azureUrl };
}

// ---------------------------------------------------------------- Analytics (see analytics.js)
const analytics = new Analytics({ cmsDir: CMS_DIR });
/** Hugo's version on this PC, e.g. "0.152.2" ('' when Hugo is not installed). Asked once. */
let hugoVersionCache = null;
async function hugoVersion() {
  if (hugoVersionCache === null) { const r = await run('hugo', ['version']); hugoVersionCache = (/v(\d+\.\d+\.\d+)/.exec(r.out) || [])[1] || ''; }
  return hugoVersionCache;
}
let addons = new Addons({ root: ROOT, appDir: APP_DIR, trashDir: TRASH_DIR, readConfig, setConfig: (k, v) => setConfig(k, v), backup: f => backup(f), hugoVersion });
let github = new GitHub({ root: ROOT });
let maintenance = new Maintenance({
  root: ROOT, cmsDir: CMS_DIR, run: (cmd, args) => run(cmd, args), backup: file => backup(file),
  siteTitle: async () => { try { return (await readConfig()).title || 'Website'; } catch { return 'Website'; } },
  siteConfig: async () => { try { return await readConfig(); } catch { return {}; } },
});
let maintenanceBusy = false, addonsBusy = false;

/**
 * The Google Analytics Measurement ID in the site config, at analyticsKeyFor(preset) (Beacon: params.analytics.google; Hugo's services.googleAnalytics.id
 * by default; set "analyticsIdKey" in hugodesk.json when your theme reads it elsewhere). Empty = remove it.
 */
async function readMeasurementId() {
  try { return analyticsKeyFor(await sitePreset()).split('.').reduce((o, k) => o?.[k], await readConfig()) || ''; } catch { return ''; }
}
/**
 * Does the website ask visitors before Google Analytics is used? For the Insights → Analytics settings screen.
 *   state:   the Cookie consent add-on: active | theme (the theme has its own banner) | site | available
 *   builtIn: the theme loads Analytics with Hugo's own template (switched off while the add-on is active)
 *   direct:  templates that load Google's script themselves: no banner can stop those
 */
async function analyticsConsent() {
  let state = 'available', where = '';
  try { const a = (await addons.status()).addons.find(x => x.id === 'cookie-consent'); if (a) ({ state, where } = a); } catch { /* no add-ons */ }
  const themeDir = await addons.themeDir().catch(() => null);
  const dirs = [[path.join(ROOT, 'layouts'), 'layouts'], ...(themeDir ? [[path.join(themeDir, 'layouts'), `themes/${path.basename(themeDir)}/layouts`]] : [])];
  let builtIn = false;
  const direct = [];
  for (const [dir, label] of dirs) {
    const walkDir = async d => {
      for (const e of await fsp.readdir(d, { withFileTypes: true }).catch(() => [])) {
        const f = path.join(d, e.name);
        if (e.isDirectory()) { if (e.name !== 'hugodesk') await walkDir(f); continue; } // the add-ons' own files
        if (!/\.html$/i.test(e.name)) continue;
        const text = await fsp.readFile(f, 'utf8').catch(() => '');
        if (/google_analytics(_async)?\.html/.test(text)) builtIn = true;
        if (/googletagmanager\.com\/(gtag\/js|gtm\.js)|google-analytics\.com\/analytics\.js/.test(text)) direct.push(`${label}/${path.relative(dir, f).split(path.sep).join('/')}`);
      }
    };
    await walkDir(dir);
  }
  return { state, where, builtIn, direct };
}
async function writeMeasurementId(input) {
  const id = String(input || '').trim().toUpperCase();
  if (id && !/^G-[A-Z0-9]{4,20}$/.test(id))
    throw new HttpError(400, 'A Measurement ID looks like G-AB12CD34EF (Google Analytics → Admin → Data streams → your web stream).');
  if (!id && !(await readMeasurementId())) return;
  await setConfig(analyticsKeyFor(await sitePreset()), id || undefined);
}
/** The Google Tag Manager container ID in the site config, at tagManagerKeyFor(preset). Empty = remove it. */
async function readTagManagerId() {
  try { return tagManagerKeyFor(await sitePreset()).split('.').reduce((o, k) => o?.[k], await readConfig()) || ''; } catch { return ''; }
}
async function writeTagManagerId(input) {
  const id = String(input || '').trim().toUpperCase();
  if (id && !/^GTM-[A-Z0-9]{4,12}$/.test(id))
    throw new HttpError(400, 'A container ID looks like GTM-AB12CD3 (Tag Manager → your container, top right).');
  if (!id && !(await readTagManagerId())) return;
  await setConfig(tagManagerKeyFor(await sitePreset()), id || undefined);
}

/** Matches page paths and titles from statistics to the site's posts and pages (old WordPress URLs and aliases too). */
async function pageMatcher() {
  let permalinks = {};
  try { permalinks = (await readConfig()).permalinks || {}; } catch { /* defaults */ }
  const items = await listContent();
  return makePageMatcher(items.map(i => ({ title: i.title, titles: i.seoTitle ? [i.seoTitle] : [], url: siteUrl(i, permalinks), edit: i.path, aliases: i.aliases })));
}

// ---------------------------------------------------------------- Social posts (see social.js)
let social = new Social({ cmsDir: CMS_DIR, siteDir: ROOT, port: PORT });

// ---------------------------------------------------------------- switching sites (site menu under the logo)
// Recent sites are kept in sites.json in the settings folder (not in hugodesk.json, which stays yours to edit).
const SITES_FILE = path.join(CMS_DIR, 'sites.json');
/** Same folder? Windows can write one folder in several ways (C:UsersNICKYD~1 vs the long name, upper/lower case). */
const realDir = p => { try { return fs.realpathSync.native(path.resolve(p)).toLowerCase(); } catch { return path.resolve(p).toLowerCase(); } };
const sameDir = (a, b) => realDir(a) === realDir(b);
async function readSites() { try { return JSON.parse(await fsp.readFile(SITES_FILE, 'utf8')); } catch { return { recent: [] }; } }
async function titleOfSite(dir) {
  const file = configFileIn(dir);
  if (!file) return '';
  try { return String(parseText(await fsp.readFile(file, 'utf8'), formatOfFile(file))?.title || ''); } catch { return ''; }
}
async function rememberSite(dir) {
  const list = (await readSites()).recent.filter(x => !sameDir(x.path, dir));
  list.unshift({ path: dir, title: await titleOfSite(dir), opened: new Date().toISOString() });
  await fsp.writeFile(SITES_FILE, JSON.stringify({ recent: list.slice(0, 12) }, null, 2) + '\n', 'utf8');
}
/** Edit another site from now on: same HugoDesk, other folder. The preview of the old site is stopped. */
async function openSite(dir) {
  const raw = String(dir || '').trim().replace(/^["']|["']$/g, '');
  if (!raw) throw new HttpError(400, 'Enter the folder of a Hugo website.');
  let root = path.resolve(raw);
  try { root = fs.realpathSync.native(root); } catch { /* reported below */ }
  const configFile = configFileIn(root);
  if (!configFile) throw new HttpError(400, `No Hugo site in ${root}: it has no hugo.toml, hugo.yaml, config.toml…`);
  if (wpJob?.running || backupJob?.running) throw new HttpError(409, 'Wait until the WordPress import or backup has finished.');
  if (addonsBusy || maintenanceBusy) throw new HttpError(409, 'An add-on or maintenance change is still running.');
  stopHugo();
  ROOT = root; CONFIG_FILE = configFile; CONFIG_FORMAT = formatOfFile(configFile); SITE_OPEN = true;
  DATA_DIR = path.join(ROOT, 'data'); CONTENT = path.join(ROOT, 'content');
  fmFormatCache = null;
  backups = new BackupStore({ cmsDir: CMS_DIR, siteDir: ROOT });
  addons = new Addons({ root: ROOT, appDir: APP_DIR, trashDir: TRASH_DIR, readConfig, setConfig: (k, v) => setConfig(k, v), backup: f => backup(f), hugoVersion });
  github = new GitHub({ root: ROOT });
  maintenance = new Maintenance({
    root: ROOT, cmsDir: CMS_DIR, run: (cmd, args) => run(cmd, args), backup: file => backup(file),
    siteTitle: async () => { try { return (await readConfig()).title || 'Website'; } catch { return 'Website'; } },
    siteConfig: async () => { try { return await readConfig(); } catch { return {}; } },
  });
  social = new Social({ cmsDir: CMS_DIR, siteDir: ROOT, port: PORT });
  await rememberSite(ROOT);
  console.log(`  Now editing           ${ROOT}`);
  return { site: ROOT };
}
if (SITE_OPEN) rememberSite(ROOT).catch(() => { /* the list is only a convenience */ });

/**
 * The computer's own folder picker (File Explorer's "Select folder" on Windows), because a web page can't learn
 * the full path of a folder you pick. Resolves with the chosen folder, or '' when cancelled.
 * Windows: PowerShell 7 if installed (the modern Explorer-style dialog), else Windows PowerShell.
 */
function pickFolder(start, prompt = 'Choose the folder of your Hugo website (the folder with hugo.toml)') {
  const run1 = (cmd, args, env = {}) => new Promise(resolve => {
    const p = spawn(cmd, args, { windowsHide: true, env: { ...process.env, ...env } });
    let out = '', err = '';
    p.stdout.on('data', d => (out += d)); p.stderr.on('data', d => (err += d));
    p.on('error', e => resolve({ missing: e.code === 'ENOENT', error: e.message }));
    p.on('close', code => resolve({ code, out: out.trim(), err: err.trim() }));
  });
  if (process.platform === 'win32') {
    // The dialog is opened by this background server, and Windows doesn't let a background program put a window
    // in front of the one you're working in (the HugoDesk window). So, as soon as the dialog exists, it is made
    // "always on top" and given the focus (tying in with the focused window's input first, which Windows allows).
    const ps = String.raw`
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class HdFront {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumThreadWindows(uint tid, EnumProc cb, IntPtr l);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
  // Finds this thread's visible dialog window (class #32770) and brings it to the front. True when done.
  public static bool Raise() {
    uint me = GetCurrentThreadId();
    IntPtr dlg = IntPtr.Zero;
    EnumThreadWindows(me, (h, l) => {
      var sb = new StringBuilder(64); GetClassName(h, sb, 64);
      if (sb.ToString() == "#32770" && IsWindowVisible(h)) { dlg = h; return false; }
      return true;
    }, IntPtr.Zero);
    if (dlg == IntPtr.Zero) return false;
    SetWindowPos(dlg, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040); // HWND_TOPMOST, no move/size, show
    uint fg = GetWindowThreadProcessId(GetForegroundWindow(), IntPtr.Zero);
    bool tied = fg != 0 && fg != me && AttachThreadInput(me, fg, true);
    BringWindowToTop(dlg); SetForegroundWindow(dlg);
    if (tied) AttachThreadInput(me, fg, false);
    return true;
  }
}
'@
[System.Windows.Forms.Application]::EnableVisualStyles()
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0; StartPosition = 'CenterScreen'; Width = 1; Height = 1 }
$owner.Show()
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = $env:HD_PROMPT
$d.ShowNewFolderButton = $false
try { $d.UseDescriptionForTitle = $true } catch { }
if ($env:HD_START -and (Test-Path -LiteralPath $env:HD_START)) { $d.SelectedPath = $env:HD_START }
# Runs while the dialog is open (its message loop): bring it to the front as soon as it exists, then a few more
# times in case Windows puts the browser back on top while the dialog settles
$tries = 0
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 120
$timer.add_Tick({ if ([HdFront]::Raise()) { $script:tries++ }; if ($script:tries -ge 4) { $timer.Stop() } })
$timer.Start()
if ($d.ShowDialog($owner) -eq 'OK') { [Console]::Out.Write($d.SelectedPath) }
$timer.Stop(); $owner.Close()
`;
    // Passed encoded (UTF-16LE base64), so quotes and line breaks reach PowerShell unchanged
    const args = ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')];
    return run1('pwsh', args, { HD_START: start, HD_PROMPT: prompt }).then(r => r.missing ? run1('powershell.exe', args, { HD_START: start, HD_PROMPT: prompt }) : r)
      .then(r => { if (r.error || (r.code && !r.out)) throw new HttpError(500, 'Could not open the folder picker: ' + (r.error || r.err || 'exit code ' + r.code)); return r.out; });
  }
  if (process.platform === 'darwin') {
    return run1('osascript', ['-e', `POSIX path of (choose folder with prompt ${JSON.stringify(prompt)})`])
      .then(r => (r.code === 0 ? r.out.replace(/\/$/, '') : ''));
  }
  return run1('zenity', ['--file-selection', '--directory', '--title=' + prompt, '--filename=' + start + '/'])
    .then(r => { if (r.missing) throw new HttpError(501, 'No folder picker found (install zenity), or type the path instead.'); return r.code === 0 ? r.out : ''; });
}

// ---------------------------------------------------------------- hugo + git processes
let hugoServer = null;
/** The last commit started on the Publish page: { running, step, out, code, push, message, started, finished } */
let commitJob = null;
const hugoLog = [];
function pushLog(chunk) {
  for (const line of String(chunk).split(/\r?\n/)) if (line.trim()) hugoLog.push(line);
  if (hugoLog.length > 400) hugoLog.splice(0, hugoLog.length - 400);
}

/** Run a program in the site folder. opts.onData(text) gets the output as it comes (e.g. a slow git push). */
function run(cmd, args, { onData, ...opts } = {}) {
  return new Promise(resolve => {
    const p = spawn(cmd, args, { cwd: ROOT, shell: false, windowsHide: true, ...opts });
    let out = '';
    p.stdout.on('data', d => { out += d; onData?.(String(d)); });
    p.stderr.on('data', d => { out += d; onData?.(String(d)); });
    p.on('error', e => resolve({ code: -1, out: out + e.message }));
    p.on('close', code => resolve({ code, out }));
  });
}

function startHugo() {
  if (hugoServer) return;
  hugoLog.length = 0;
  hugoServer = spawn('hugo', ['server', '-D', '--port', String(HUGO_PORT), '--bind', '127.0.0.1', '--navigateToChanged'],
    { cwd: ROOT, windowsHide: true });
  hugoServer.stdout.on('data', pushLog);
  hugoServer.stderr.on('data', pushLog);
  hugoServer.on('error', e => { pushLog('Could not start hugo: ' + e.message); hugoServer = null; });
  hugoServer.on('close', code => { pushLog(`hugo server stopped (exit ${code})`); hugoServer = null; });
}
function stopHugo() { if (hugoServer) { hugoServer.kill(); hugoServer = null; } }
process.on('exit', stopHugo);
process.on('SIGINT', () => { stopHugo(); process.exit(0); });

// ---------------------------------------------------------------- HTTP plumbing
async function readBody(req, limit = 50 * 1024 * 1024) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw new HttpError(413, 'Upload too large'); chunks.push(c); }
  return Buffer.concat(chunks);
}
const readJson = async req => { try { return JSON.parse((await readBody(req)).toString('utf8') || '{}'); } catch { throw new HttpError(400, 'Invalid JSON'); } };

function send(res, status, body, type = 'application/json') {
  const data = type === 'application/json' ? JSON.stringify(body) : body;
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(data);
}

async function sendFile(res, file) {
  try {
    const st = await fsp.stat(file);
    if (!st.isFile()) throw 0;
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  } catch { send(res, 404, 'Not found', 'text/plain'); }
}

// ---------------------------------------------------------------- Sidebar recommendations: title + icon of a link
const ICON_TYPES = { 'image/png': 'png', 'image/svg+xml': 'svg', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const SITE_UA = 'Mozilla/5.0 (compatible; HugoCMS/1.0; +https://gohugo.io)';

/**
 * Reads a web page and returns { url, title, site, description, icon }. The best icon the site offers
 * (apple-touch-icon / largest favicon / SVG, else /favicon.ico) is saved in static/images/recommendations/.
 * Home page: title = the site's name. Other pages (a blog post): title = the page title, site = the site's name.
 */
async function fetchSiteInfo(raw, folder = 'images/recommendations') {
  const { u, final, doc, title, site, description } = await readPageMeta(raw);
  return { ...(await saveSiteIcon(doc, final, folder)), url: u.href, title, site: site === title ? '' : site, description };
}

/** Fetches a web page and reads its title, site name and description from the <head>. */
async function readPageMeta(raw) {
  let u;
  try { u = new URL(/^https?:\/\//i.test(String(raw).trim()) ? String(raw).trim() : 'https://' + String(raw).trim()); } catch { throw new HttpError(400, 'That is not a valid web address'); }
  if (!/^https?:$/.test(u.protocol)) throw new HttpError(400, 'Only http(s) addresses are supported');
  let res;
  try { res = await fetch(u, { headers: { 'User-Agent': SITE_UA, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(15000) }); }
  catch (e) { throw new HttpError(502, `Could not reach ${u.host}: ${e.name === 'TimeoutError' ? 'no answer within 15 seconds' : e.cause?.code || e.message}`); }
  if (!res.ok) throw new HttpError(502, `${u.host} answered ${res.status} ${res.statusText}`);
  const final = new URL(res.url || u);
  const head = (await res.text()).slice(0, 3_000_000).split(/<\/head>/i)[0];
  const doc = domino.createDocument(head + '</head><body></body>');
  const one = s => String(s || '').replace(/\s+/g, ' ').trim();
  const meta = sel => one(doc.querySelector(sel)?.getAttribute('content'));
  const host = final.hostname.replace(/^www\./, '');
  const pageTitle = one(meta('meta[property="og:title"]') || doc.querySelector('title')?.textContent);
  const docTitle = one(doc.querySelector('title')?.textContent);
  const siteName = meta('meta[property="og:site_name"]') || meta('meta[name="application-name"]') || meta('meta[name="apple-mobile-web-app-title"]');
  const SEP = /\s+[|–—·•»-]\s+/;
  const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let title, site;
  if (u.pathname.replace(/\/+$/, '') === '') {
    // Home page: the site's name; a long "Name – tagline" title is cut at the first separator
    const name = siteName || docTitle;
    title = (name.length > 40 ? name.split(SEP)[0] : name) || host;
    site = host;
  } else {
    // A post: its own title without " | Site name"
    let t = pageTitle || docTitle;
    let fromTitle = '';
    if (siteName) t = t.replace(new RegExp(`${SEP.source}${esc(siteName)}\\s*$`, 'i'), '');
    else if (SEP.test(docTitle)) { const parts = docTitle.split(SEP); fromTitle = parts.at(-1); if (t === docTitle) t = parts.slice(0, -1).join(' – '); }
    title = t.trim() || siteName || host;
    site = siteName || (fromTitle && fromTitle.length <= 40 ? fromTitle : host);
  }
  const description = (meta('meta[name="description"]') || meta('meta[property="og:description"]')).slice(0, 300);
  return { u, final, doc, host, meta, title, site, description };
}

/** Saves the best icon the page offers in static/images/recommendations/. Returns { icon, iconError }. */
async function saveSiteIcon(doc, final, folder = 'images/recommendations') {
  const host = final.hostname.replace(/^www\./, '');
  // Icon candidates, best first: SVG, then the biggest size (apple-touch-icon is 180px when no size is given)
  const cands = [];
  for (const l of doc.querySelectorAll('link[rel][href]')) {
    const rel = l.getAttribute('rel').toLowerCase().split(/\s+/);
    if (!rel.some(r => r === 'icon' || r.startsWith('apple-touch-icon'))) continue;
    let href; try { href = new URL(l.getAttribute('href'), final).href; } catch { continue; }
    if (!/^https?:/.test(href)) continue;
    const sizes = (l.getAttribute('sizes') || '').match(/(\d+)x\d+/g)?.map(x => parseInt(x, 10)) || [];
    const svg = /svg/.test(l.getAttribute('type') || '') || /\.svg(\?|$)/i.test(href);
    const size = svg ? 1000 : sizes.length ? Math.max(...sizes) : rel.some(r => r.startsWith('apple-touch-icon')) ? 180 : 32;
    cands.push({ href, size });
  }
  cands.sort((a, b) => b.size - a.size);
  cands.push({ href: new URL('/favicon.ico', final).href, size: 0 });

  let icon = '', iconError = 'the site has no icon';
  for (const c of [...new Map(cands.map(c => [c.href, c])).values()]) {
    try {
      const r = await fetch(c.href, { headers: { 'User-Agent': SITE_UA, Accept: 'image/*' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
      if (!r.ok) { iconError = `icon not found (${r.status})`; continue; }
      const type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const ext = ICON_TYPES[type] || (/\.(png|svg|ico|jpe?g|webp|gif)(\?|$)/i.exec(c.href)?.[1] || '').toLowerCase().replace('jpeg', 'jpg');
      if (!ext || /html|json|text\/plain/.test(type)) { iconError = 'the icon address does not return an image'; continue; }
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 50 || buf.length > 1_500_000) { iconError = 'the icon file is empty or too big'; continue; }
      if (ext === 'svg' && !/<svg[\s>]/i.test(buf.toString('utf8', 0, 2000))) { iconError = 'the SVG icon is not valid'; continue; }
      const dir = safeJoin(path.join(ROOT, 'static'), folder);
      await fsp.mkdir(dir, { recursive: true });
      const base = slugify(host);
      for (const old of await fsp.readdir(dir)) if (old.startsWith(base + '.') && old !== `${base}.${ext}`) await fsp.rm(path.join(dir, old), { force: true });
      await fsp.writeFile(path.join(dir, `${base}.${ext}`), buf);
      icon = `/${folder.replace(/^\/+|\/+$/g, '')}/${base}.${ext}`; iconError = '';
      break;
    } catch (e) { iconError = 'could not download the icon: ' + (e.cause?.code || e.message); }
  }
  return { icon, iconError };
}

// ---------------------------------------------------------------- Link cards in posts: title, description and preview image of a link
const CARD_IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };

/**
 * Reads a page for a {{< link-card >}}: { url, title, site, description, image, imageError }.
 * The page's social image (og:image / twitter:image) is saved in the post's folder when the post is a
 * page bundle (…/index.md), so the site never depends on the other site; otherwise image is its full URL.
 */
async function fetchLinkCard(raw, postPath) {
  const { u, final, doc, host, meta, title, site, description } = await readPageMeta(raw);
  const cands = [];
  for (const sel of ['meta[property="og:image:secure_url"]', 'meta[property="og:image"]', 'meta[property="og:image:url"]', 'meta[name="og:image"]',
    'meta[name="twitter:image"]', 'meta[name="twitter:image:src"]', 'meta[property="twitter:image"]']) {
    const v = meta(sel);
    if (v) try { cands.push(new URL(v, final).href); } catch { /* not a URL */ }
  }
  const linkImg = doc.querySelector('link[rel="image_src"]')?.getAttribute('href');
  if (linkImg) try { cands.push(new URL(linkImg, final).href); } catch { /* not a URL */ }

  let image = '', imageError = cands.length ? '' : 'the page has no preview image';
  const bundle = postPath && /(^|\/)index\.md$/.test(postPath) ? path.dirname(safeJoin(CONTENT, postPath)) : null;
  for (const href of [...new Set(cands)].filter(h => /^https?:/.test(h))) {
    if (!bundle) { image = href; imageError = ''; break; } // single-file post: no folder to keep the image in
    try {
      const r = await fetch(href, { headers: { 'User-Agent': SITE_UA, Accept: 'image/*' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
      if (!r.ok) { imageError = `preview image not found (${r.status})`; continue; }
      const type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const ext = CARD_IMAGE_TYPES[type] || (/\.(jpe?g|png|webp|gif|avif)(\?|$)/i.exec(href)?.[1] || '').toLowerCase().replace('jpeg', 'jpg');
      if (!ext || /html|json|text\//.test(type)) { imageError = 'the preview image address does not return an image'; continue; }
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 200 || buf.length > 10_000_000) { imageError = 'the preview image is empty or bigger than 10 MB'; continue; }
      const name = `link-${slugify(host + '-' + final.pathname).slice(0, 70).replace(/-+$/, '')}.${ext}`;
      await fsp.mkdir(bundle, { recursive: true });
      await fsp.writeFile(path.join(bundle, name), buf);
      image = name; imageError = '';
      break;
    } catch (e) { imageError = 'could not download the preview image: ' + (e.cause?.code || e.message); }
  }
  return { url: u.href, title, site: site && site !== title ? site : host, description, image, imageError };
}

/** One add-on change at a time; add-on errors become a 400 with their message */
async function addonJob(fn) {
  if (addonsBusy) throw new HttpError(409, 'Another add-on change is still running');
  addonsBusy = true;
  try { return await fn(); }
  catch (e) { if (e instanceof AddonError) throw new HttpError(e.status, e.message); throw e; }
  finally { addonsBusy = false; }
}

/** What the welcome screen may use before a website is open (everything else answers 409 "Choose a website first") */
const prereqs = new Prereqs();
const NO_SITE_ROUTES = new Set(['GET /api/docs', 'GET /api/prereqs', 'POST /api/prereqs/install', 'GET /api/prereqs/install', 'GET /api/hugodesk', 'GET /api/sites', 'POST /api/sites/open', 'POST /api/sites/browse', 'POST /api/sites/forget', 'POST /api/sites/reset', 'GET /api/hugo/status']);

// ---------------------------------------------------------------- API routes
const routes = {
  // ---- HugoDesk itself: what the screens need to know about this site and the settings
  'GET /api/hugodesk': async () => {
    const preset = await sitePreset();
    let cfg = {};
    try { cfg = await readConfig(); } catch { /* shown as an error on the screens */ }
    return {
      needsSite: !SITE_OPEN, site: SITE_OPEN ? ROOT : '', configFile: relConfig(), configFormat: CONFIG_FORMAT, settingsFile: SETTINGS._file,
      preset, features: featuresFor(preset), postSections: await postSections(), mediaFolder: MEDIA,
      frontMatter: await newFrontMatterFormat(), analyticsKey: analyticsKeyFor(preset), tagManagerKey: tagManagerKeyFor(preset),
      // Hugo accepts [menus] and [menu]; edit the one the site already uses
      menuKey: cfg.menus ? 'menus' : cfg.menu ? 'menu' : 'menus',
      title: cfg.title || '', hugoPort: HUGO_PORT,
      app: { name: 'HugoDesk', version: APP.version || '', license: APP.license || '', homepage: APP.homepage || '', bugs: APP.bugs?.url || '',
        funding: (typeof APP.funding === 'string' ? APP.funding : APP.funding?.url) || '', author: APP.author || '',
        node: process.versions.node, platform: process.platform, dataDir: CMS_DIR },
      // The site's GitHub repository (origin remote), for Publish → GitHub Actions; null when not on GitHub
      github: SITE_OPEN ? await github.repo().catch(() => null) : null,
      // The theme has its own sidebar settings ([params.sidebar], e.g. Beacon): Site & design → Sidebar edits them
      themeSidebar: !!(cfg.params?.sidebar && typeof cfg.params.sidebar === 'object'),
    };
  },

  // ---- add-ons (addons.js): extra features for any theme, as website-level files
  // ---- Docs: HugoDesk's own README and installation instructions (Docs in the menu)
  'GET /api/docs': async (req, url) => {
    const files = { readme: 'README.md', install: 'InstallInstructions.md', changelog: 'CHANGELOG.md', license: 'LICENSE' };
    const file = files[url.searchParams.get('name')];
    if (!file) throw new HttpError(404, 'Unknown document');
    return { name: file, text: await fsp.readFile(path.join(APP_DIR, file), 'utf8') };
  },
  // ---- System check: the software HugoDesk uses, and installing what is missing (prereqs.js)
  'GET /api/prereqs': async () => prereqs.status(),
  'POST /api/prereqs/install': async (req) => prereqs.install((await readJson(req)).id),
  'GET /api/prereqs/install': async () => ({ job: prereqs.job && { ...prereqs.job } }),
  // ---- GitHub Actions of the site's repository (github.js): read with the GitHub CLI or GitHub's public API
  'GET /api/github/actions': async () => github.runs(),
  'POST /api/github/signin': async () => github.signIn(),
  'GET /api/addons': async () => addons.status(),
  'POST /api/addons/install': async (req) => addonJob(async () => addons.install((await readJson(req)).id)),
  'POST /api/addons/uninstall': async (req) => addonJob(async () => { const b = await readJson(req); return addons.uninstall(b.id, { force: !!b.force }); }),
  /** Update an active add-on to HugoDesk's current version (files you changed yourself are kept) */
  'POST /api/addons/update': async (req) => addonJob(async () => addons.update((await readJson(req)).id)),
  /** Pages that still use an add-on's shortcodes (asked before deactivating it) */
  'GET /api/addons/uses': async (req, url) => ({ uses: await addons.shortcodeUses(url.searchParams.get('id')), shortcodes: addons.shortcodesOf(await addons.get(url.searchParams.get('id'))) }),
  /** Re-make the hooks, e.g. after a theme update or switching themes */
  'POST /api/addons/sync': async (req) => addonJob(async () => addons.syncHooks({ refresh: !!(await readJson(req)).refresh })),

  // ---- maintenance mode add-on (maintenance.js)
  'GET /api/maintenance': async () => maintenance.status(),
  /** The maintenance page as it would look with the values on the screen (not saved): { html } */
  'POST /api/maintenance/preview': async (req) => maintenance.preview(await readJson(req)),
  'POST /api/maintenance': async (req) => {
    const body = await readJson(req);
    if (maintenanceBusy) throw new HttpError(409, 'Maintenance mode is already being changed');
    maintenanceBusy = true;
    try {
      await maintenance.apply({ ...body, enabled: !!body.enabled });
      const git = body.publish ? await maintenance.publish(!!body.enabled) : null;
      return { ...(await maintenance.status()), git };
    } finally { maintenanceBusy = false; }
  },

  // ---- reading a linked page: title + icon (recommendations), or a link card for a post
  'POST /api/site-info': async (req) => { const { url, folder } = await readJson(req); return fetchSiteInfo(url || '', folder || 'images/recommendations'); },
  'POST /api/link-card': async (req) => { const { url, path: post } = await readJson(req); return fetchLinkCard(url || '', post || ''); },

  // ---- sites: the one being edited, recent ones, and switching
  'GET /api/sites': async () => {
    const recent = [];
    for (const x of (await readSites()).recent) {
      if (SITE_OPEN && sameDir(x.path, ROOT)) continue;
      recent.push({ path: x.path, title: x.title || path.basename(x.path), exists: !!configFileIn(x.path) });
    }
    // Hugo sites next to the current one (same parent folder), or next to HugoDesk, that aren't in the list yet
    const nearby = [];
    for (const parent of [...new Set([SITE_OPEN && path.dirname(ROOT), path.dirname(APP_DIR)].filter(Boolean))]) {
      for (const d of await fsp.readdir(parent, { withFileTypes: true }).catch(() => [])) {
        const dir = path.join(parent, d.name);
        if (!d.isDirectory() || (SITE_OPEN && sameDir(dir, ROOT)) || recent.some(r => sameDir(r.path, dir)) || nearby.some(n => sameDir(n.path, dir)) || !configFileIn(dir)) continue;
        nearby.push({ path: dir, title: (await titleOfSite(dir)) || d.name });
        if (nearby.length >= 8) break;
      }
    }
    return { current: SITE_OPEN ? { path: ROOT, title: (await titleOfSite(ROOT)) || path.basename(ROOT) } : null, recent, nearby };
  },
  'POST /api/sites/open': async (req) => openSite((await readJson(req)).path),
  /** Opens the folder picker on this computer; { path } of the chosen folder ('' = cancelled). Doesn't switch yet. */
  'POST /api/sites/browse': async () => {
    const picked = await pickFolder(SITE_OPEN ? path.dirname(ROOT) : path.dirname(APP_DIR));
    return { path: picked, isSite: !!(picked && configFileIn(picked)) };
  },
  /**
   * "Clear website info": forget every website (the open one, the recent list, "site" in hugodesk.json) and go back
   * to the welcome screen. The websites themselves, and HugoDesk's backups and trash, are not touched.
   */
  'POST /api/sites/reset': async () => {
    if (wpJob?.running || backupJob?.running) throw new HttpError(409, 'Wait until the WordPress import or backup has finished.');
    if (addonsBusy || maintenanceBusy) throw new HttpError(409, 'An add-on or maintenance change is still running.');
    stopHugo();
    const cleared = [];
    if (await exists(SITES_FILE)) { await fsp.rm(SITES_FILE, { force: true }); cleared.push('the list of recent websites'); }
    if (SETTINGS._file && SETTINGS.site) {
      const file = path.join(CMS_DIR, SETTINGS._file);
      try {
        const cfg = JSON.parse(await fsp.readFile(file, 'utf8'));
        delete cfg.site;
        await fsp.writeFile(file, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
        cleared.push(`"site" in ${SETTINGS._file}`);
      } catch (e) { throw new HttpError(500, `Could not update ${SETTINGS._file}: ${e.message}`); }
      delete SETTINGS.site;
    }
    delete process.env.HUGO_SITE; // a -Site from the start script only counts for the start
    if (SITE_OPEN) cleared.push('the open website');
    SITE_OPEN = false; ROOT = path.join(CMS_DIR, '.no-site'); CONFIG_FILE = null; CONFIG_FORMAT = null;
    DATA_DIR = path.join(ROOT, 'data'); CONTENT = path.join(ROOT, 'content'); fmFormatCache = null;
    console.log('  Website info cleared: choose a website in HugoDesk (welcome screen).');
    return { ok: true, cleared };
  },
  'POST /api/sites/forget': async (req) => {
    const p = path.resolve(String((await readJson(req)).path || ''));
    const recent = (await readSites()).recent.filter(x => !sameDir(x.path, p));
    await fsp.writeFile(SITES_FILE, JSON.stringify({ recent }, null, 2) + '\n', 'utf8');
    return { ok: true };
  },

  // ---- site config (hugo.toml / hugo.yaml / hugo.json)
  'GET /api/config': async () => ({ config: plain(await readConfig()) }),
  'PUT /api/config': async (req) => {
    const { config } = await readJson(req);
    if (!config || typeof config !== 'object') throw new HttpError(400, 'Missing config');
    await writeConfig(config);
    return { ok: true };
  },
  /** Change a few settings with minimal edits, so the rest of the file (comments, order) stays as it is:
   *  { values: { "params.speaking.sessionize": "https://…", "params.x": null } }  (null or "" removes the setting) */
  'PATCH /api/config/values': async (req) => {
    const { values } = await readJson(req);
    if (!values || typeof values !== 'object') throw new HttpError(400, 'Missing values');
    for (const [key, value] of Object.entries(values)) {
      if (!/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/.test(key)) throw new HttpError(400, 'Invalid setting name: ' + key);
      await setConfig(key, value === null || value === '' ? undefined : value);
    }
    return { ok: true };
  },

  // ---- themes (folders in themes/)
  'GET /api/themes': async () => {
    const config = await readConfig();
    const active = [].concat(config.theme || [])[0] || '';
    const themes = await listThemes();
    // Folders in themes/ that are not a theme (e.g. a project of Hugo Modules added by mistake): listed so they can be removed
    const notThemes = [];
    for (const d of await fsp.readdir(path.join(ROOT, 'themes'), { withFileTypes: true }).catch(() => []))
      if (d.isDirectory() && !themes.some(t => t.id === d.name) && !(await looksLikeTheme(path.join(ROOT, 'themes', d.name)))) notThemes.push(d.name);
    return { active, themes, notThemes, modules: !config.theme && !!config.module?.imports, git: await exists(path.join(ROOT, '.git')) };
  },
  // ---- adding a theme: a Git link, a ZIP (link or upload) or a folder on this PC (themes-add.js)
  'POST /api/themes/add': async (req) => {
    const { source, url, folder, name, submodule } = await readJson(req);
    return addTheme({ siteDir: ROOT, workDir: path.join(CMS_DIR, 'tmp'), source, url, folder, name: name || themeNameFrom(url || folder), submodule: !!submodule }, run);
  },
  'POST /api/themes/upload': async (req, url) => {
    const zip = await readBody(req, 200 * 1024 * 1024);
    const name = url.searchParams.get('name') || themeNameFrom(url.searchParams.get('file'));
    return addTheme({ siteDir: ROOT, workDir: path.join(CMS_DIR, 'tmp'), source: 'zip', zip, name }, run);
  },
  'POST /api/themes/remove': async (req) => {
    const { name } = await readJson(req);
    const active = [].concat((await readConfig()).theme || [])[0] || '';
    if (name === active) throw new HttpError(400, 'This is the active theme. Activate another theme first.');
    return removeTheme({ siteDir: ROOT, trashDir: TRASH_DIR, name }, run);
  },
  'POST /api/themes/browse': async () => ({ path: await pickFolder(path.dirname(ROOT), 'Choose the folder of the Hugo theme to add (the folder with theme.toml or layouts)') }),
  // ---- colour palettes (data/palettes.toml, chosen in params.palette; used by themes with palettes = true in theme.toml)
  'GET /api/palettes': async () => {
    const config = await readConfig();
    const active = [].concat(config.theme || [])[0] || '';
    const theme = (await listThemes()).find(t => t.id === active);
    let data = {};
    try { data = parseText(await fsp.readFile(path.join(ROOT, 'data', 'palettes.toml'), 'utf8'), 'toml') || {}; } catch { /* no palettes */ }
    const palettes = Object.entries(data).filter(([, p]) => p && typeof p === 'object').map(([id, p]) => ({ id, ...p }));
    const cur = config.params?.palette || {};
    return { supported: !!theme?.palettes, theme: theme?.name || active, palettes, keys: PALETTE_KEYS, current: { preset: cur.preset || '', custom: cur.custom || {} } };
  },
  'PUT /api/palette': async (req) => {
    const { preset = '', custom = {} } = await readJson(req);
    let data = {};
    try { data = parseText(await fsp.readFile(path.join(ROOT, 'data', 'palettes.toml'), 'utf8'), 'toml') || {}; } catch { /* none */ }
    if (preset && !data[preset]) throw new HttpError(400, 'Unknown palette: ' + preset);
    const clean = {};
    for (const k of PALETTE_KEYS) {
      const v = String(custom?.[k] || '').trim();
      if (!v) continue;
      if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) throw new HttpError(400, `${k}: use a colour like #0f766e`);
      clean[k] = v.toLowerCase();
    }
    const cfg = await readConfig();
    cfg.params ??= {};
    if (!preset && !Object.keys(clean).length) delete cfg.params.palette;
    else cfg.params.palette = { ...(preset ? { preset } : {}), ...(Object.keys(clean).length ? { custom: clean } : {}) };
    await writeConfig(cfg);
    return { ok: true };
  },
  'PUT /api/theme': async (req) => {
    const { name } = await readJson(req);
    if (!(await listThemes()).some(t => t.id === name)) throw new HttpError(400, 'Unknown theme: ' + name);
    // Change only the theme value, so the comments in the config stay intact
    await setConfig('theme', name);
    return { ok: true, active: name };
  },

  // ---- raw text editing (keeps comments): the config file and the data files
  'GET /api/raw/files': async () => ({ files: [{ id: 'config', label: relConfig(), format: CONFIG_FORMAT }, ...(await listDataFiles()).map(f => ({ id: 'data:' + f.name, label: 'data/' + f.name, format: f.format }))] }),
  'GET /api/raw': async (req, url) => {
    const file = rawTarget(url.searchParams.get('file'));
    if (!(await exists(file))) throw new HttpError(404, 'File not found: ' + toPosix(path.relative(ROOT, file)));
    return { text: await fsp.readFile(file, 'utf8'), format: formatOfFile(file) || 'html' };
  },
  'PUT /api/raw': async (req, url) => {
    const file = rawTarget(url.searchParams.get('file'));
    const { text } = await readJson(req);
    const format = formatOfFile(file);
    // Config and data files are checked; templates (layout:…) are saved as they are (Hugo reports errors in the preview)
    if (format) try { parseText(text, format); } catch (e) { throw new HttpError(422, format.toUpperCase() + ' error: ' + e.message); }
    await backup(file);
    await fsp.writeFile(file, text, 'utf8');
    return { ok: true };
  },

  // ---- data files (data/**/*.toml|yaml|yml|json)
  'GET /api/data/files': async () => ({ files: await listDataFiles() }),
  'GET /api/data': async (req, url) => {
    const file = dataTarget(url.searchParams.get('name'));
    return { data: (await exists(file)) ? plain(parseText(await fsp.readFile(file, 'utf8'), formatOfFile(file)) ?? {}) : {}, format: formatOfFile(file) };
  },
  'PUT /api/data': async (req, url) => {
    const file = dataTarget(url.searchParams.get('name'));
    const { data } = await readJson(req);
    await writeStructured(file, data || {});
    return { ok: true };
  },
  'POST /api/data/new': async (req) => {
    const { name } = await readJson(req);
    if (!/^[\w-]+(\/[\w-]+)*\.(toml|ya?ml|json)$/.test(name || '')) throw new HttpError(400, 'Use a name like people.toml, team.yaml or links/footer.json');
    const file = safeJoin(DATA_DIR, name);
    if (await exists(file)) throw new HttpError(409, 'data/' + name + ' already exists');
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, formatOfFile(file) === 'json' ? '{}\n' : '', 'utf8');
    return { name };
  },

  // ---- content
  'GET /api/content': async () => {
    const items = await listContent();
    let permalinks = {};
    try { permalinks = (await readConfig()).permalinks || {}; } catch { /* fall back to defaults */ }
    return { items: items.map(i => ({ ...i, url: siteUrl(i, permalinks) })) };
  },
  // View counts per post, the same number as the eye on the live post: the starting number in data/viewcounts.json
  // plus the live count from the site's /api/views (a GET only reads, it never adds a view).
  // body { urls: ['/2026/12/08/my-post/', …] } -> { available, live, views: { url: total | null } }
  'POST /api/content/views': async req => {
    const { urls = [] } = await readJson(req);
    return postViews(Array.isArray(urls) ? urls.filter(u => typeof u === 'string' && u.startsWith('/')).slice(0, 2000) : []);
  },
  'GET /api/content/file': async (req, url) => {
    const rel = url.searchParams.get('path');
    const file = safeJoin(CONTENT, rel);
    const { fm, body, format } = splitFrontMatter(await fsp.readFile(file, 'utf8'));
    const bundle = /(^|\/)index\.md$/.test(rel);
    let resources = [];
    if (bundle) resources = (await fsp.readdir(path.dirname(file))).filter(n => IMAGE_EXT.test(n));
    return { path: rel, frontMatter: fm, body, format, bundle, resources };
  },
  'PUT /api/content/file': async (req) => {
    const { path: rel, frontMatter, body, autosave } = await readJson(req);
    if (!/\.md$/.test(rel || '')) throw new HttpError(400, 'Only .md files can be saved');
    const file = safeJoin(CONTENT, rel);
    // Keep the file's own front matter format (TOML, YAML or JSON); new files get the site's default
    let format = await newFrontMatterFormat(), before = null;
    if (await exists(file)) { const old = splitFrontMatter(await fsp.readFile(file, 'utf8')); before = old.fm; if (old.format !== 'none') format = old.format; }
    const fm = frontMatter || {};
    const lastmod = lastmodOnPublish(before, fm);
    if (lastmod !== undefined) fm.lastmod = lastmod;
    const text = joinFrontMatter(fm, body, format);
    splitFrontMatter(text); // validate
    // A manual save always makes a backup. Autosaves (every few seconds while typing) make at most one per file per 10 minutes.
    if (!autosave || Date.now() - (autoBackupAt.get(file) || 0) > AUTO_BACKUP_EVERY) { await backup(file); autoBackupAt.set(file, Date.now()); }
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, text, 'utf8');
    return { ok: true, ...(lastmod !== undefined && { lastmod }) };
  },
  /** Bulk publish / unpublish: { paths: [...], draft: false }. Only the draft line changes; the rest of the file is kept as-is. */
  'POST /api/content/draft': async (req) => {
    const { paths, draft } = await readJson(req);
    if (!Array.isArray(paths) || !paths.length) throw new HttpError(400, 'Select at least one post');
    const results = [];
    for (const rel of paths) {
      try {
        if (!/\.md$/.test(rel || '')) throw new Error('Not a Markdown file');
        const file = safeJoin(CONTENT, rel);
        const text = await fsp.readFile(file, 'utf8');
        let updated = setTopLevelFrontMatter(text, 'draft', !!draft);
        const { fm: now } = splitFrontMatter(updated);
        if (Boolean(now.draft) !== Boolean(draft)) throw new Error('Could not change the draft setting');
        const lastmod = lastmodOnPublish(splitFrontMatter(text).fm, now);
        if (lastmod !== undefined) updated = setTopLevelFrontMatter(updated, 'lastmod', lastmod instanceof Date ? lastmod.toISOString() : lastmod);
        if (updated !== text) { await backup(file); await fsp.writeFile(file, updated, 'utf8'); }
        results.push({ path: rel, ok: true });
      } catch (e) { results.push({ path: rel, ok: false, error: e.code === 'ENOENT' ? 'File not found' : e.message }); }
    }
    return { results };
  },
  'POST /api/content/new': async (req) => {
    const { kind, title, slug: wanted, addToMenu, section: wantedSection } = await readJson(req);
    if (!title) throw new HttpError(400, 'A title is required');
    const slug = slugify(wanted || title);
    const sections = await postSections();
    const section = sections.includes(wantedSection) ? wantedSection : sections[0];
    let rel, fm;
    if (kind === 'post') {
      rel = section + '/' + slug + '/index.md';
      fm = { title, date: localIsoNow(), draft: true, slug, description: '', tags: [] };
    } else {
      rel = slug + '.md';
      fm = { title, description: '' };
    }
    const file = safeJoin(CONTENT, rel);
    if ((await exists(file)) || (kind === 'post' && (await exists(safeJoin(CONTENT, section + '/' + slug + '.md')))))
      throw new HttpError(409, 'Something called "' + slug + '" already exists');
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, joinFrontMatter(fm, kind === 'post' ? 'Write your post here.\n' : 'Write your page here.\n', await newFrontMatterFormat()), 'utf8');
    if (kind !== 'post' && addToMenu) {
      const cfg = await readConfig();
      const key = cfg.menus ? 'menus' : cfg.menu ? 'menu' : 'menus';
      cfg[key] ??= {}; cfg[key][addToMenu] ??= [];
      const list = cfg[key][addToMenu];
      const weight = list.reduce((m, x) => Math.max(m, Number(x.weight) || 0), 0) + 10;
      list.push({ name: title, pageRef: '/' + slug, weight });
      await writeConfig(cfg);
    }
    return { path: rel };
  },
  /** Bulk delete: { paths: [...] }. Each post or page (its whole folder for index.md bundles) is moved to the trash. */
  'POST /api/content/delete-many': async (req) => {
    const { paths } = await readJson(req);
    if (!Array.isArray(paths) || !paths.length) throw new HttpError(400, 'Select at least one item');
    const results = [];
    for (const rel of paths) {
      try {
        if (!/\.md$/.test(rel || '')) throw new Error('Not a Markdown file');
        const file = safeJoin(CONTENT, rel);
        const target = /(^|\/)index\.md$/.test(rel) ? path.dirname(file) : file;
        if (target === CONTENT) throw new Error('Refusing to delete the content folder');
        if (!(await exists(target))) throw new Error('File not found');
        results.push({ path: rel, ok: true, movedTo: await moveToTrash(target) });
      } catch (e) { results.push({ path: rel, ok: false, error: e.message }); }
    }
    return { results };
  },
  'POST /api/content/delete': async (req) => {
    const { path: rel } = await readJson(req);
    const file = safeJoin(CONTENT, rel);
    const target = /(^|\/)index\.md$/.test(rel) ? path.dirname(file) : file;
    if (target === CONTENT) throw new HttpError(400, 'Refusing to delete the content folder');
    if (!(await exists(target))) throw new HttpError(404, `content/${rel} does not exist`);
    return { ok: true, movedTo: await moveToTrash(target) };
  },
  'GET /api/tags': async () => ({ tags: await allTags() }),
  'GET /api/tag-colors': async () => tagColorList(),

  // ---- WordPress import (see wordpress.js)
  'POST /api/wp/scan': async (req) => {
    const { site, user, appPassword } = await readJson(req);
    const client = new WordPressClient({ site, user, appPassword });
    const cfg = await readConfig();
    const section = (await postSections())[0];
    return scanSite(client, { permalinkPattern: cfg.permalinks?.page?.[section] || '', section, existing: await wpExisting(cfg), existingTags: await allTags() });
  },
  'POST /api/wp/import': async (req) => {
    if (wpJob?.running) throw new HttpError(409, 'An import is already running');
    const { site, user, appPassword, ids = [], pageIds = [], termMap, drafts, overwrite, external, seo, webp, pageMenu } = await readJson(req);
    if (!Array.isArray(ids) || !Array.isArray(pageIds) || !ids.length && !pageIds.length) throw new HttpError(400, 'Select at least one post or page');
    if (pageMenu && !/^[\w-]+$/.test(pageMenu)) throw new HttpError(400, 'Unknown menu');
    const client = new WordPressClient({ site, user, appPassword });
    const cfg = await readConfig();
    const section = (await postSections())[0];
    const fmFormat = await newFrontMatterFormat();
    const job = wpJob = { id: Date.now(), running: true, cancel: false, done: 0, total: ids.length + pageIds.length, log: [], results: [], error: null };
    const existing = pageIds.length ? await wpExisting(cfg) : [];
    runImport(client, ids.map(Number), {
      contentDir: CONTENT, section, permalinkPattern: cfg.permalinks?.page?.[section] || '', termMap: termMap || {},
      drafts: !!drafts, overwrite: !!overwrite, external: external !== false, seo: seo !== false, joinFrontMatter: (fm, body) => joinFrontMatter(fm, body, fmFormat), moveToTrash,
      workDir: WORK_DIR, optimizeImages: true, webpImages: webp !== false, existing,
      cancelled: () => job.cancel,
    }, ev => {
      if (ev.line) job.log.push(ev.line);
      if (ev.total != null) { job.done = ev.done; job.total = ev.total; }
      if (ev.result) job.results.push(ev.result);
    }, pageIds.map(Number)).then(async results => {
      if (!pageMenu) return;
      const added = await addPagesToMenu(pageMenu, results.filter(r => r.kind === 'page' && r.status === 'created' && !r.parent));
      if (added.length) job.log.push(`Added to the ${pageMenu} menu: ${added.join(', ')}`);
    }).catch(e => { job.error = e.message; job.log.push('✗ ' + e.message); })
      .finally(() => { job.running = false; job.log.push(job.error ? 'Import stopped.' : 'Import finished.'); });
    return { ok: true, id: job.id };
  },
  /** Menus the site has, for "add the imported pages to a menu" */
  'GET /api/wp/menus': async () => {
    const cfg = await readConfig();
    return { menus: Object.keys(cfg.menus || cfg.menu || {}) };
  },
  'GET /api/wp/job': async () => {
    if (!wpJob) return { job: null };
    const { cancel, ...job } = wpJob;
    return { job };
  },
  'POST /api/wp/cancel': async () => { if (wpJob?.running) wpJob.cancel = true; return { ok: true }; },

  // ---- backup & restore
  'GET /api/backup/settings': async () => ({ settings: await backups.publicSettings(), site: ROOT }),
  'PUT /api/backup/settings': async (req) => ({ settings: await backups.save(await readJson(req)) }),
  'POST /api/backup/test-azure': async () => backups.testAzure(),
  'GET /api/backup/list': async (req, url) => {
    const local = await backups.listLocal();
    let azure = null, azureError = null;
    if (url.searchParams.get('azure') === '1') {
      try { azure = await backups.listAzure(); } catch (e) { azureError = e.message; }
    }
    return { local, azure, azureError, folder: await backups.localFolder() };
  },
  'POST /api/backup/run': async (req) => {
    const { targets } = await readJson(req);
    const t = (Array.isArray(targets) ? targets : []).filter(x => x === 'local' || x === 'azure');
    if (!t.length) throw new HttpError(400, 'Choose where to save the backup');
    if (t.includes('azure')) await backups.container(); // fail now if Azure is not set up
    return startBackupJob('backup', log => runBackup({ targets: t }, log));
  },
  'POST /api/backup/restore': async (req) => {
    const { name, where, restoreGit, safety = true } = await readJson(req);
    if (where !== 'local' && where !== 'azure') throw new HttpError(400, 'Unknown backup location');
    const file = where === 'local' ? await backups.localPath(name) : null;
    return startBackupJob('restore', async log => {
      let zip = file, downloaded = null;
      try {
        if (where === 'azure') {
          log({ line: `Downloading ${name} from Azure Storage…` });
          await fsp.mkdir(WORK_DIR, { recursive: true });
          zip = downloaded = path.join(WORK_DIR, name);
          await backups.downloadAzure(name, zip);
          log({ progress: 0.1 });
        }
        let safetyBackup = null;
        if (safety) {
          log({ line: 'First saving the current website (safety backup)…' });
          safetyBackup = (await runBackup({ targets: ['local'], reason: 'before-restore' }, log, [0, 0.1])).local;
        }
        const r = await restoreZip(zip, ROOT, { trashDir: TRASH_DIR, workDir: WORK_DIR, restoreGit: !!restoreGit }, log);
        log({ line: `✓ Restored ${r.restored} files from ${new Date(r.manifest.created).toLocaleString()}. The replaced files are in ${r.aside}` });
        return { ...r, safetyBackup };
      } finally {
        if (downloaded) await fsp.rm(downloaded, { force: true }).catch(() => {});
      }
    });
  },
  'POST /api/backup/delete': async (req) => {
    if (backupJob?.running) throw new HttpError(409, 'Wait until the current backup or restore has finished');
    const { name, where } = await readJson(req);
    if (where === 'azure') await backups.deleteAzure(name);
    else await fsp.rm(await backups.localPath(name));
    return { ok: true };
  },
  'GET /api/backup/job': async () => ({ job: backupJob }),

  // ---- analytics
  'GET /api/analytics/settings': async () => ({ settings: await analytics.publicSettings(), measurementId: await readMeasurementId(), tagManagerId: await readTagManagerId(), consent: await analyticsConsent() }),
  'PUT /api/analytics/tagmanager': async (req) => {
    const { id } = await readJson(req);
    await writeTagManagerId(id);
    return { tagManagerId: await readTagManagerId() };
  },
  'PUT /api/analytics/settings': async (req) => {
    const { propertyId, keyJson, clearKey } = await readJson(req);
    return { settings: await analytics.saveSettings({ propertyId, keyJson, clearKey }) };
  },
  'PUT /api/analytics/measurement': async (req) => {
    const { id } = await readJson(req);
    await writeMeasurementId(id);
    return { measurementId: await readMeasurementId() };
  },
  'POST /api/analytics/test': async () => analytics.test(),
  'GET /api/analytics/report': async (req, url) => analytics.report({
    start: url.searchParams.get('start'), end: url.searchParams.get('end'), refresh: url.searchParams.get('refresh') === '1',
  }, await pageMatcher()),
  'GET /api/analytics/days': async (req, url) => ({
    days: await analytics.lastDays(Number(url.searchParams.get('n')) || 7, url.searchParams.get('refresh') === '1'),
  }),
  'GET /api/analytics/realtime': async (req, url) => analytics.realtime(await pageMatcher(), url.searchParams.get('refresh') === '1'),
  'GET /api/analytics/imports': async () => ({ imports: await analytics.listImports() }),
  'POST /api/analytics/imports': async (req) => ({ import: await analytics.addImport(await readJson(req)) }),
  'PUT /api/analytics/imports': async (req) => {
    const { id, enabled } = await readJson(req);
    return { import: await analytics.updateImport(id, { enabled }) };
  },
  'POST /api/analytics/imports/delete': async (req) => {
    const { id } = await readJson(req);
    await analytics.deleteImport(id);
    return { ok: true };
  },

  // ---- social posts
  'GET /api/social/overview': async () => social.overview(),
  'PUT /api/social/settings': async (req) => ({ settings: await social.save(await readJson(req)) }),
  'POST /api/social/test': async (req) => social.test((await readJson(req)).network),
  'POST /api/social/linkedin/start': async () => social.linkedinStart(),
  'POST /api/social/secrets': async () => social.sendSecrets(),
  'POST /api/social/install': async (req) => {
    const { intervalMinutes } = await readJson(req);
    if (intervalMinutes) await social.save({ intervalMinutes });
    return social.installWorkflow();
  },
  'POST /api/social/setup': async () => social.setup(),
  'POST /api/social/sync': async () => social.serial(() => social.sync()),
  'GET /api/social/queue': async (req, url) => social.list({ refresh: url.searchParams.get('refresh') === '1' }),
  'POST /api/social/queue': async (req) => social.savePost(await readJson(req)),
  'POST /api/social/queue/delete': async (req) => social.deletePost((await readJson(req)).id),
  'POST /api/social/queue/post-now': async (req) => social.postNow((await readJson(req)).id),

  // ---- media
  'GET /api/media': async () => {
    const base = path.join(ROOT, 'static');
    const files = (await walk(path.join(base, MEDIA))).filter(f => IMAGE_EXT.test(f));
    const out = [];
    for (const f of files) {
      const st = await fsp.stat(f);
      out.push({ url: '/' + toPosix(path.relative(base, f)), size: st.size, modified: st.mtimeMs });
    }
    const folders = await listDirs(path.join(base, MEDIA));
    return { files: out.sort((a, b) => a.url.localeCompare(b.url)), folders };
  },
  /** Upload: ?dest=static&dir=<media folder>/events&name=x.png  or  ?dest=content&path=posts/x.md&name=x.png (raw body) */
  'POST /api/media/upload': async (req, url) => {
    const name = sanitizeFileName(url.searchParams.get('name'));
    if (!IMAGE_EXT.test(name)) throw new HttpError(400, 'Only image files can be uploaded');
    const buf = await readBody(req);
    if (url.searchParams.get('dest') === 'content') {
      let rel = url.searchParams.get('path');
      rel = await ensureBundle(rel);
      const dir = path.dirname(safeJoin(CONTENT, rel));
      const file = await uniqueName(dir, name);
      await fsp.writeFile(file, buf);
      // Same treatment as the WordPress import: optimize=webp (default) stores it as WebP q90 when that is
      // 20%+ smaller; webp-always (images pasted into the editor) always stores PNG/JPEG as WebP q90; webp and basic
      // both resize above 2400px and remove camera data (EXIF/GPS). off = as uploaded.
      const mode = url.searchParams.get('optimize') || 'webp';
      let saved = path.basename(file), optimized = null;
      if (mode !== 'off') {
        const o = await optimizePostImages(dir, [saved], { workDir: WORK_DIR, webp: mode === 'webp' || mode === 'webp-always', alwaysWebp: mode === 'webp-always' });
        saved = o.renames.get(saved) || saved;
        if (o.changed) optimized = { before: o.before, after: o.after, webp: /\.webp$/i.test(saved) && !/\.webp$/i.test(name) };
      }
      return { name: saved, path: rel, optimized };
    }
    const dirRel = url.searchParams.get('dir') || MEDIA;
    if (!MEDIA_RE.test(dirRel)) throw new HttpError(400, `Uploads go into static/${MEDIA}/`);
    const dir = safeJoin(path.join(ROOT, 'static'), dirRel);
    await fsp.mkdir(dir, { recursive: true });
    const file = await uniqueName(dir, name);
    await fsp.writeFile(file, buf);
    return { url: '/' + toPosix(path.relative(path.join(ROOT, 'static'), file)) };
  },
  'GET /api/media/bundles': async () => {
    const items = await listContent();
    const owners = new Map(items.filter(i => i.bundle).map(i => [path.posix.dirname(i.path), i]));
    const groups = new Map();
    for (const f of (await walk(CONTENT)).filter(f => IMAGE_EXT.test(f))) {
      const rel = toPosix(path.relative(CONTENT, f));
      // The nearest folder above the image that has an index.md / _index.md owns it
      let dir = path.posix.dirname(rel);
      while (dir !== '.' && !owners.has(dir)) dir = path.posix.dirname(dir);
      const owner = owners.get(dir);
      if (!owner) continue;
      if (!groups.has(dir)) {
        const text = await fsp.readFile(path.join(CONTENT, owner.path), 'utf8').catch(() => '');
        groups.set(dir, { path: owner.path, kind: owner.kind, title: owner.title, date: owner.date, draft: owner.draft, text, files: [] });
      }
      const g = groups.get(dir);
      const name = rel.slice(dir.length + 1);
      const st = await fsp.stat(f);
      // Used when the post mentions the file (Markdown, front matter image/ogImage, shortcodes); URL-encoded names too
      const used = g.text.includes(name) || g.text.includes(encodeURI(name));
      g.files.push({ name, rel, size: st.size, modified: st.mtimeMs, used });
    }
    const out = [...groups.values()].map(({ text, ...g }) => ({ ...g, files: g.files.sort((a, b) => a.name.localeCompare(b.name)) }));
    return { groups: out.sort((a, b) => String(b.date).localeCompare(String(a.date)) || a.title.localeCompare(b.title)) };
  },
  'POST /api/media/delete': async (req) => {
    const { url: u, content: rel } = await readJson(req);
    // An image next to a post or page: content/<rel>
    if (rel) {
      const file = safeJoin(CONTENT, rel);
      if (!IMAGE_EXT.test(file) || !(await exists(file))) throw new HttpError(404, 'Image not found: content/' + rel);
      return { ok: true, movedTo: await moveToTrash(file) };
    }
    if (!MEDIA_RE.test(String(u || '').replace(/^\//, '')) || !String(u).startsWith('/')) throw new HttpError(400, `Can only delete files in static/${MEDIA}`);
    const file = safeJoin(path.join(ROOT, 'static'), u);
    const dest = path.join(TRASH_DIR, new Date().toISOString().replace(/[:.]/g, '-'), 'static', u);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.rename(file, dest);
    return { ok: true };
  },

  // ---- hugo
  'GET /api/hugo/status': async () => ({ running: !!hugoServer, url: `http://localhost:${HUGO_PORT}/`, log: hugoLog.slice(-80) }),
  'POST /api/hugo/start': async () => { startHugo(); return { ok: true }; },
  'POST /api/hugo/stop': async () => { stopHugo(); return { ok: true }; },
  'POST /api/hugo/build': async () => {
    const r = await run('hugo', ['--gc']);
    // Same size check as the deploy workflow (Azure Static Web Apps Free: 250 MB, 15,000 files)
    const checker = path.join(ROOT, '.github/scripts/check-site-size.mjs');
    if (r.code === 0 && await exists(checker)) {
      const c = await run(process.execPath, [checker, path.join(ROOT, 'public')]);
      r.out += '\n' + c.out.replace(/^## /m, '').replace(/\*\*/g, '');
      if (c.code) r.code = c.code;
    }
    return r;
  },

  // ---- git
  'GET /api/git/status': async () => {
    const s = await run('git', ['status', '--short', '--branch']);
    const l = await run('git', ['log', '--oneline', '-10']);
    return { status: s.out, log: l.out, ok: s.code === 0 };
  },
  /** Commit history: ?n=100&skip=0 → { commits: [{ id, hash, message, date, author }], more } */
  'GET /api/git/log': async (req, url) => {
    const n = Math.min(500, Math.max(1, Number(url.searchParams.get('n')) || 100));
    const skip = Math.max(0, Number(url.searchParams.get('skip')) || 0);
    // Unit separator between fields, so messages may contain any character
    const r = await run('git', ['log', `--max-count=${n + 1}`, `--skip=${skip}`, '--pretty=format:%h%x1f%H%x1f%s%x1f%aI%x1f%an']);
    if (r.code) {
      if (/does not have any commits/i.test(r.out)) return { commits: [], more: false };
      throw new HttpError(500, r.out.trim().split('\n').pop() || 'git log failed');
    }
    const commits = r.out.split(/\r?\n/).filter(Boolean).map(l => {
      const [id, hash, message, date, author] = l.split('\x1f');
      return { id, hash, message, date, author };
    });
    return { commits: commits.slice(0, n), more: commits.length > n };
  },
  /**
   * Commit (and push) in the background: returns at once. GET /api/git/commit tells how far it is (Publish → Check
   * status), so a slow push doesn't leave the page waiting without news.
   */
  'POST /api/git/commit': async (req) => {
    const { message, push } = await readJson(req);
    if (!message || !message.trim()) throw new HttpError(400, 'A commit message is required');
    if (commitJob?.running) throw new HttpError(409, 'A commit is still running. Use Check status to follow it.');
    const job = commitJob = { running: true, step: '', out: '', code: null, push: !!push, message: message.trim(), started: Date.now(), finished: null };
    const step = async (label, args) => {
      job.step = label;
      job.out += (job.out ? '\n' : '') + `$ git ${args.join(' ')}\n`;
      const r = await run('git', args, { onData: d => { job.out += d; } });
      return r.code;
    };
    (async () => {
      let code = await step('Adding the changed files', ['add', '-A']);
      if (!code) code = await step('Committing', ['commit', '-m', job.message]);
      if (!code && job.push) code = await step('Pushing to the remote', ['push', '--progress']);
      job.code = code;
    })().catch(e => { job.out += '\n' + e.message; job.code = -1; })
      .finally(() => { job.running = false; if (job.code === 0) job.step = 'Done'; job.finished = Date.now(); }); // on failure, step keeps the one that failed
    return { started: true };
  },
  'GET /api/git/commit': async () => ({ job: commitJob && { ...commitJob, now: Date.now() } }),
};

/** 'config' = the site config file; 'data:<name>' = a file in data/ */
function rawTarget(id) {
  if (id === 'config') return CONFIG_FILE;
  if (String(id || '').startsWith('data:')) return dataTarget(id.slice(5));
  // A template of the website itself (e.g. its own version of an add-on's feature): layout:_partials/sidebar.html
  if (String(id || '').startsWith('layout:')) {
    const rel = id.slice(7);
    if (!/\.html$/i.test(rel)) throw new HttpError(400, 'Only .html templates can be edited here');
    return safeJoin(path.join(ROOT, 'layouts'), rel);
  }
  throw new HttpError(400, 'Unknown file');
}
/** A file in data/ (TOML, YAML or JSON). name is relative to data/, e.g. "sessions.toml" or "links/footer.yaml". */
function dataTarget(name) {
  if (!/\.(toml|ya?ml|json)$/i.test(name || '')) throw new HttpError(400, 'Unknown data file');
  return safeJoin(DATA_DIR, name);
}
async function listDataFiles() {
  return (await walk(DATA_DIR)).filter(f => formatOfFile(f))
    .map(f => ({ name: toPosix(path.relative(DATA_DIR, f)), format: formatOfFile(f) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
function sanitizeFileName(n) {
  const base = path.basename(String(n || '')).replace(/[^\w.\-]+/g, '-').replace(/^-+/, '');
  if (!base || base.startsWith('.')) throw new HttpError(400, 'Invalid file name');
  return base.toLowerCase();
}
async function uniqueName(dir, name) {
  const ext = path.extname(name), stem = path.basename(name, ext);
  let file = path.join(dir, name), i = 2;
  while (await exists(file)) file = path.join(dir, `${stem}-${i++}${ext}`);
  return file;
}
async function listDirs(dir, base = dir, out = [MEDIA]) {
  for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.isDirectory()) {
      const p = path.join(dir, e.name);
      out.push(MEDIA + '/' + toPosix(path.relative(base, p)));
      await listDirs(p, base, out);
    }
  }
  return out;
}

// ---------------------------------------------------------------- server
const server = http.createServer(async (req, res) => {
  try {
    // Only answer requests addressed to this machine (blocks DNS-rebinding tricks).
    const host = (req.headers.host || '').toLowerCase();
    if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) return send(res, 403, 'Forbidden', 'text/plain');

    const url = new URL(req.url, `http://${host}`);
    const p = decodeURIComponent(url.pathname);

    if (p.startsWith('/api/')) {
      // Custom header => browsers must preflight cross-site requests, which we never approve.
      if (req.headers['x-cms'] !== '1') return send(res, 403, { error: 'Missing X-CMS header' });
      const handler = routes[`${req.method} ${p}`];
      if (!handler) return send(res, 404, { error: 'Unknown API route' });
      if (!SITE_OPEN && !NO_SITE_ROUTES.has(`${req.method} ${p}`)) return send(res, 409, { error: 'Choose a website first.', needsSite: true });
      return send(res, 200, await handler(req, url));
    }
    if (req.method !== 'GET') return send(res, 405, 'Method not allowed', 'text/plain');

    // LinkedIn sends the browser back here after sign-in (checked with the one-time state value)
    if (p === '/oauth/linkedin/callback') {
      let to;
      try { to = '/#/social?tab=accounts&linkedin=' + encodeURIComponent('ok:' + await social.linkedinCallback(url.searchParams)); }
      catch (e) { to = '/#/social?tab=accounts&linkedin=' + encodeURIComponent('error:' + e.message); }
      res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (p.startsWith('/social-image/')) return sendFile(res, social.imagePath(p.slice('/social-image/'.length)));

    // Read-only previews of site files (images in static/ and in post folders)
    if (p.startsWith('/site-static/')) return sendFile(res, safeJoin(path.join(ROOT, 'static'), p.slice('/site-static/'.length)));
    if (p.startsWith('/site-content/')) {
      const f = safeJoin(CONTENT, p.slice('/site-content/'.length));
      if (!IMAGE_EXT.test(f)) return send(res, 404, 'Not found', 'text/plain');
      return sendFile(res, f);
    }
    if (p === '/vendor/marked.js') return sendFile(res, path.join(APP_DIR, 'node_modules/marked/lib/marked.esm.js'));
    return sendFile(res, safeJoin(path.join(APP_DIR, 'public'), p === '/' ? 'index.html' : p));
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    send(res, status, { error: e.message || String(e) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n  HugoDesk running at  http://localhost:${PORT}/`);
  if (SITE_OPEN) {
    console.log(`  Editing site in      ${ROOT}`);
    console.log(`  Config file          ${relConfig()}   (preset: ${PRESET_SETTING === 'auto' ? 'automatic' : PRESET_SETTING})`);
  } else console.log('  No website chosen yet: choose one in HugoDesk (welcome screen).');
  console.log('  Press Ctrl+C to stop.\n');
});
