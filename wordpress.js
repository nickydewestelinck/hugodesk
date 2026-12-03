// WordPress -> Hugo importer, used by the CMS (WordPress import screen).
// Reads posts through the WordPress REST API (/wp-json/wp/v2/...), converts the HTML to Markdown,
// downloads images and attachments into the post's own folder (page bundle) and keeps the old URL.
import fsp from 'node:fs/promises';
import path from 'node:path';
import domino from '@mixmark-io/domino';
import TurndownService from 'turndown';
import { optimizePostImages, applyRenames } from './image-optimize.js';

const UA = 'Mozilla/5.0 (compatible; HugoCMS-WordPressImport/1.0)';
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i;
// Files linked from a post that are copied next to it (besides images)
const FILE_EXT = /\.(pdf|zip|7z|rar|docx?|xlsx?|pptx?|csv|txt|json|xml|ps1|psm1|psd1|reg|cmd|bat|sh|msi|intunewin|mp4|mp3|webm)$/i;
const MAX_DOWNLOAD = 60 * 1024 * 1024;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ------------------------------------------------------------------ small helpers
const exists = p => fsp.access(p).then(() => true, () => false);
const pad = n => String(n).padStart(2, '0');

/** Decode HTML entities / strip tags: '&#8217;Hello&nbsp;<b>x</b>' -> '’Hello x' */
export function htmlToText(s) {
  if (!s) return '';
  const doc = domino.createDocument(`<body>${s}</body>`);
  return doc.body.textContent.replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
}

/** Same rule Hugo uses for tag URLs (urlize): lower case, spaces become dashes, punctuation is dropped. */
export const tagSlug = t => String(t).trim().toLowerCase().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}._~+-]+/gu, '');

function safeFileName(n) {
  let base = decodeURIComponentSafe(path.posix.basename(String(n || '')))
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^\w.\-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-.]+/, '').toLowerCase();
  if (!base) base = 'file';
  return base.slice(-120);
}
function decodeURIComponentSafe(s) { try { return decodeURIComponent(s); } catch { return s; } }

/** WordPress gives the local time without offset plus the UTC time: rebuild '2020-08-27T11:52:00+02:00'. */
function wpDate(local, gmt) {
  if (!local) return '';
  if (!gmt) return local;
  const diff = Math.round((Date.parse(local + 'Z') - Date.parse(gmt + 'Z')) / 60000);
  if (isNaN(diff)) return local;
  return `${local}${diff >= 0 ? '+' : '-'}${pad(Math.trunc(Math.abs(diff) / 60))}:${pad(Math.abs(diff) % 60)}`;
}

/** URL a post gets on the Hugo site, following [permalinks.page.posts] (the date is used in its own time zone, like Hugo). */
export function hugoUrl(pattern, { date, slug, folder, section = 'posts' }) {
  if (!pattern) return `/${section}/${folder}/`;
  const m = String(date).match(/^(\d{4})-(\d{2})-(\d{2})/) || [];
  const tokens = { year: m[1] || '', month: m[2] || '', day: m[3] || '', slug, title: slug, contentbasename: folder, filename: folder, section };
  return pattern.replace(/:(contentbasename|filename|section|year|month|day|slug|title)/g, (_, t) => tokens[t]).replace(/\/{2,}/g, '/');
}
/** Folder name in content/posts/ for a WordPress slug */
export const folderFor = slug => slug.replace(/[^\p{L}\p{N}_-]+/gu, '-');
const normPath = p => decodeURIComponentSafe(String(p || '/')).replace(/\/+$/, '').toLowerCase() || '/';

// ------------------------------------------------------------------ WordPress REST client
export class WordPressClient {
  constructor({ site, user, appPassword }) {
    let s = String(site || '').trim();
    if (!s) throw Object.assign(new Error('Enter the address of the WordPress site'), { status: 400 });
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    let u;
    try { u = new URL(s); } catch { throw Object.assign(new Error('That is not a valid web address'), { status: 400 }); }
    if (!/^https?:$/.test(u.protocol)) throw Object.assign(new Error('Only http(s) addresses are supported'), { status: 400 });
    this.site = (u.origin + u.pathname).replace(/\/+$/, '');
    this.host = u.hostname.replace(/^www\./, '');
    this.auth = user && appPassword ? 'Basic ' + Buffer.from(`${user}:${String(appPassword).replace(/\s+/g, '')}`).toString('base64') : null;
    this.api = null; // e.g. https://site/wp-json  or  https://site/?rest_route=
  }

  async fetch(url, { auth = false, json = true } = {}) {
    const headers = { 'User-Agent': UA, Accept: json ? 'application/json' : '*/*' };
    if (auth && this.auth) headers.Authorization = this.auth;
    // Up to 3 tries: a dropped connection, a timeout or a busy server (429 / 5xx) usually works a moment later
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(45000) });
        if ((res.status === 429 || res.status >= 500) && attempt < 3) { await res.arrayBuffer().catch(() => {}); await sleep(attempt * 2000); continue; }
        return res;
      } catch (e) {
        if (attempt < 3) { await sleep(attempt * 2000); continue; }
        // Node only says "fetch failed"; the reason is in e.cause (ECONNRESET, ETIMEDOUT, ENOTFOUND, certificate…)
        const why = e.name === 'TimeoutError' ? 'no answer within 45 seconds' : e.cause?.code || e.cause?.message || e.message;
        throw new Error(`Could not download ${url} after 3 tries (${why})`);
      }
    }
  }

  /** Find the REST API: the Link header of the home page, /wp-json/ or ?rest_route= (sites without pretty permalinks). */
  async connect() {
    const candidates = [];
    try {
      const res = await this.fetch(this.site + '/', { json: false });
      const link = res.headers.get('link') || '';
      const m = link.match(/<([^>]+)>;\s*rel="https:\/\/api\.w\.org\/"/);
      if (m) candidates.push(m[1].replace(/\/+$/, ''));
    } catch (e) {
      throw Object.assign(new Error(`Could not reach ${this.site}: ${e.cause?.code || e.message}`), { status: 502 });
    }
    candidates.push(this.site + '/wp-json', this.site + '/?rest_route=');
    for (const c of [...new Set(candidates)]) {
      try {
        const res = await this.fetch(c.endsWith('rest_route=') ? c + '/' : c + '/');
        if (!res.ok) continue;
        const info = await res.json().catch(() => null);
        if (info && (info.namespaces || info.routes)) {
          if (!(info.namespaces || []).includes('wp/v2') && !info.routes?.['/wp/v2/posts']) continue;
          this.api = c;
          const ns = info.namespaces || [];
          const seoPlugin = ns.includes('yoast/v1') ? 'Yoast SEO' : ns.includes('rankmath/v1') ? 'Rank Math' : ns.some(n => n.startsWith('aioseo')) ? 'All in One SEO'
            : ns.some(n => n.startsWith('seopress')) ? 'SEOPress' : ns.some(n => n.startsWith('slim-seo')) ? 'Slim SEO' : null;
          this.info = { name: htmlToText(info.name), description: htmlToText(info.description), url: info.url || info.home || this.site, seoPlugin };
          return this.info;
        }
      } catch { /* try the next one */ }
    }
    throw Object.assign(new Error('The WordPress REST API was not found on this site. It may be switched off by a security plugin ' +
      '(Wordfence, iThemes, "Disable REST API"…). Allow /wp-json/ for a while, or check that the address is right.'), { status: 502 });
  }

  url(route, params = {}) {
    const q = new URLSearchParams(params).toString();
    if (this.api.endsWith('rest_route=')) return `${this.api}${route}${q ? '&' + q : ''}`;
    return `${this.api}${route}${q ? '?' + q : ''}`;
  }

  async get(route, params = {}) {
    const res = await this.fetch(this.url(route, params), { auth: true });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = body?.message ? htmlToText(body.message) : `${res.status} ${res.statusText}`;
      const authHint = res.status === 401 || res.status === 403 ? ' Check the username and application password.' : '';
      throw Object.assign(new Error(`WordPress said: ${msg}.${authHint}`), { status: 502, code: body?.code });
    }
    return { data: body, totalPages: Number(res.headers.get('x-wp-totalpages')) || 1 };
  }

  async getAll(route, params = {}) {
    const out = [];
    for (let page = 1; ; page++) {
      const { data, totalPages } = await this.get(route, { per_page: 100, ...params, page });
      out.push(...data);
      if (page >= totalPages || !data.length) break;
    }
    return out;
  }

  /** Is this URL on the WordPress site (or its Jetpack image CDN)? */
  isOwn(u) {
    return u.hostname.replace(/^www\./, '') === this.host;
  }
}

// ------------------------------------------------------------------ scan: list posts + terms
export async function scanSite(client, { permalinkPattern, section = 'posts', existing, existingTags }) {
  const info = await client.connect();
  const fields = 'id,date,date_gmt,slug,status,title,link,categories,tags';
  const params = { _fields: fields, orderby: 'date', order: 'desc' };
  if (client.auth) { params.status = 'publish,future,draft,pending,private'; params.context = 'edit'; }
  const posts = await client.getAll('/wp/v2/posts', params);
  const [categories, tags] = await Promise.all([
    client.getAll('/wp/v2/categories', { _fields: 'id,name,slug,count', hide_empty: 'true' }).catch(() => []),
    client.getAll('/wp/v2/tags', { _fields: 'id,name,slug,count', hide_empty: 'true' }).catch(() => []),
  ]);

  const byUrl = new Map(existing.map(e => [normPath(e.url), e]));
  const byFolder = new Map(existing.filter(e => e.kind === 'post').map(e => [e.folder, e]));
  const rows = posts.map(p => {
    const slug = decodeURIComponentSafe(p.slug || '') || tagSlug(htmlToText(p.title?.rendered || p.title?.raw)) || `post-${p.id}`;
    const date = wpDate(p.date, p.date_gmt);
    const newUrl = hugoUrl(permalinkPattern, { date, slug, folder: folderFor(slug), section });
    const oldUrl = p.link ? decodeURIComponentSafe(new URL(p.link).pathname) : '';
    const match = byUrl.get(normPath(newUrl)) || byFolder.get(folderFor(slug));
    return {
      id: p.id, title: htmlToText(p.title?.rendered ?? p.title?.raw) || '(no title)', status: p.status, date, slug,
      oldUrl, link: p.link, newUrl, sameUrl: !oldUrl || normPath(oldUrl) === normPath(newUrl) || /[?&]p=\d+/.test(p.link || ''),
      exists: match ? match.path : null, categories: p.categories || [], tags: p.tags || [],
    };
  });

  const tagBySlug = new Map(existingTags.map(t => [tagSlug(t), t]));
  const used = new Map();
  for (const r of rows) {
    for (const id of r.categories) used.set('category:' + id, (used.get('category:' + id) || 0) + 1);
    for (const id of r.tags) used.set('post_tag:' + id, (used.get('post_tag:' + id) || 0) + 1);
  }
  const terms = [
    ...categories.map(t => ({ ...t, taxonomy: 'category' })),
    ...tags.map(t => ({ ...t, taxonomy: 'post_tag' })),
  ].map(t => {
    const name = htmlToText(t.name);
    const match = tagBySlug.get(tagSlug(name)) || tagBySlug.get(decodeURIComponentSafe(t.slug));
    const key = `${t.taxonomy}:${t.id}`;
    return {
      key, taxonomy: t.taxonomy, name, slug: t.slug, posts: used.get(key) || 0,
      // "Uncategorized" is WordPress' default bucket, not a real topic
      target: t.taxonomy === 'category' && /^(uncategori[sz]ed|geen-categorie|non-classe|allgemein)$/.test(t.slug) ? '' : (match || name),
    };
  }).filter(t => t.posts > 0).sort((a, b) => a.taxonomy.localeCompare(b.taxonomy) || b.posts - a.posts);

  // Pages: no categories/tags; they keep their exact old address (also nested ones like /services/intune/)
  const pageParams = { _fields: 'id,date,date_gmt,modified,slug,status,title,link,parent,menu_order', orderby: 'menu_order', order: 'asc' };
  if (client.auth) { pageParams.status = 'publish,future,draft,pending,private'; pageParams.context = 'edit'; }
  const wpPages = await client.getAll('/wp/v2/pages', pageParams).catch(() => []);
  const pages = wpPages.map(p => {
    const t = pageTarget(p, section);
    const match = findExistingPage(existing, t);
    return {
      id: p.id, title: htmlToText(p.title?.rendered ?? p.title?.raw) || '(no title)', status: p.status, date: wpDate(p.date, p.date_gmt),
      parent: p.parent || 0, oldUrl: t.oldPath, link: p.link, newUrl: t.newUrl, sameUrl: !t.front && (!t.oldPath || normPath(t.oldPath) === normPath(t.newUrl)),
      front: t.front, exists: match ? match.path : null,
    };
  });

  return { site: { ...info, api: client.api, authenticated: !!client.auth }, posts: rows, pages, terms };
}

/**
 * Where a WordPress page goes: content/<folder>/index.md (a bundle, so its images sit next to it).
 * The old address is kept: nested pages (/services/intune/) get folder "services-intune" and url = the old path.
 * The WordPress front page (address "/") can't keep "/" (that is the Hugo home page): it goes to /<slug>/.
 */
export function pageTarget(p, section = '') {
  const slug = decodeURIComponentSafe(p.slug || '') || tagSlug(htmlToText(p.title?.rendered ?? p.title?.raw)) || `page-${p.id}`;
  let oldPath = '';
  try { if (p.link && !/[?&]page_id=\d+/.test(p.link)) oldPath = decodeURIComponentSafe(new URL(p.link).pathname); } catch { /* no link */ }
  const segs = oldPath.split('/').filter(Boolean);
  const front = !!oldPath && !segs.length;
  let folder = folderFor(segs.length ? segs.join('-') : slug);
  // Names Hugo (or this site) already uses for something else
  if (/^(posts|blog|tags|categories|images|page|index)$/i.test(folder) || (section && folder === section)) folder += '-page';
  const natural = `/${folder}/`;
  const newUrl = segs.length ? `/${segs.join('/')}/` : natural;
  return { slug, folder, oldPath, front, newUrl, url: normPath(newUrl) !== normPath(natural) ? newUrl : '' };
}

/** An existing page on the Hugo site with the same address (or an alias of it) or the same file name. */
function findExistingPage(existing, t) {
  const want = normPath(t.newUrl);
  return existing.find(e => e.kind === 'page' && (normPath(e.url) === want || (e.aliases || []).some(a => normPath(a) === want)))
    || existing.find(e => e.kind === 'page' && (e.path === `${t.folder}.md` || e.path === `${t.folder}/index.md`));
}

// ------------------------------------------------------------------ downloads
class Downloader {
  constructor(client, dir, { external, log }) {
    this.client = client; this.dir = dir; this.external = external; this.log = log;
    this.done = new Map(); // url -> file name (or null if it failed)
    this.names = new Set();
  }

  /** Normalise an image URL: absolute, Jetpack CDN (i0.wp.com/site/...) back to the original, no resize query. */
  normalise(src) {
    let u;
    try { u = new URL(src, this.client.site + '/'); } catch { return null; }
    if (!/^https?:$/.test(u.protocol)) return null;
    if (/^i\d\.wp\.com$/.test(u.hostname)) {
      const [host, ...rest] = u.pathname.slice(1).split('/');
      u = new URL(`https://${host}/${rest.join('/')}`);
    }
    if (this.client.isOwn(u) && /\/wp-content\//.test(u.pathname)) u.search = '';
    u.hash = '';
    return u;
  }

  allowed(u) { return this.client.isOwn(u) || this.external; }

  /** Try each candidate URL in turn, save the first that works. Returns the file name or null. */
  async get(candidates, { image = true } = {}) {
    const urls = [...new Set(candidates.map(c => c && this.normalise(c)).filter(Boolean).map(String))];
    if (!urls.length) return null;
    for (const url of urls) if (this.done.has(url) && this.done.get(url)) return this.done.get(url);
    for (const url of urls) {
      if (!this.allowed(new URL(url))) continue;
      if (this.done.has(url)) continue;
      const name = await this.fetchOne(url, image).catch(() => null);
      this.done.set(url, name);
      if (name) { for (const u of urls) this.done.set(u, name); return name; }
    }
    return null;
  }

  async fetchOne(url, image) {
    const res = await this.client.fetch(url, { json: false, auth: this.client.isOwn(new URL(url)) });
    if (!res.ok) return null;
    const type = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (image && !type.startsWith('image/')) return null;
    if (/text\/html/.test(type)) return null; // a login page or a 404 page served with 200
    const len = Number(res.headers.get('content-length'));
    if (len > MAX_DOWNLOAD) { this.log(`  ! skipped ${url} (larger than 60 MB)`); return null; }
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > MAX_DOWNLOAD) return null;
    let name = safeFileName(new URL(url).pathname);
    if (!path.extname(name)) {
      const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp', 'image/svg+xml': '.svg', 'image/avif': '.avif', 'application/pdf': '.pdf' }[type];
      if (ext) name += ext;
    }
    if (name === 'index.md') name = 'index-file.md';
    const ext = path.extname(name), stem = path.basename(name, ext);
    let n = 2;
    while (this.names.has(name)) name = `${stem}-${n++}${ext}`;
    this.names.add(name);
    await fsp.writeFile(path.join(this.dir, name), buf);
    return name;
  }
}

/** WordPress resizes uploads to name-1024x576.png. The original is name.png (or name-scaled.png for big photos). */
function originalCandidates(src) {
  const out = [];
  const m = String(src).match(/^(.*?)-\d{2,5}x\d{2,5}(\.\w+)(\?.*)?$/);
  if (m) out.push(m[1] + m[2]);
  const s = String(src).match(/^(.*?)-scaled(\.\w+)(\?.*)?$/);
  if (s) out.push(s[1] + s[2]);
  return out;
}
function largestFromSrcset(srcset) {
  let best = null, bestW = 0;
  for (const part of String(srcset || '').split(',')) {
    const [u, w] = part.trim().split(/\s+/);
    const width = parseInt(w, 10) || 0;
    if (u && width >= bestW) { best = u; bestW = width; }
  }
  return best;
}

// ------------------------------------------------------------------ HTML -> Markdown
const LANG_ALIASES = { ps: 'powershell', ps1: 'powershell', posh: 'powershell', pwsh: 'powershell', shell: 'bash', sh: 'bash', console: 'bash',
  js: 'javascript', ts: 'typescript', cs: 'csharp', 'c#': 'csharp', yml: 'yaml', plain: '', text: '', plaintext: '', none: '', batch: 'bat', cmd: 'bat' };
function codeLanguage(pre) {
  const code = pre.querySelector('code');
  const explicit = [pre, code].filter(Boolean).map(el => el.getAttribute('data-enlighter-language') || el.getAttribute('data-lang') || el.getAttribute('lang')).find(Boolean);
  const attrs = explicit || [pre, code].filter(Boolean).flatMap(el => [el.getAttribute('class'), el.getAttribute('data-enlighter-language'), el.getAttribute('data-lang'), el.getAttribute('lang')]).filter(Boolean).join(' ');
  const m = attrs.match(/(?:language-|lang(?:uage)?[-:]\s*|brush:\s*)([\w#+-]+)/i) || attrs.match(/^([\w#+-]+)$/);
  let lang = m ? m[1].toLowerCase() : '';
  if (lang in LANG_ALIASES) lang = LANG_ALIASES[lang];
  return /^(wp-block-code|enlighterjsraw|hljs|prettyprint)$/.test(lang) ? '' : lang;
}

function makeTurndown() {
  const td = new TurndownService({
    headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-', emDelimiter: '*', strongDelimiter: '**', hr: '---', linkStyle: 'inlined',
  });
  td.remove(['script', 'style', 'noscript', 'form', 'button', 'input', 'select', 'textarea', 'svg']);

  // Code blocks: keep the text as-is, with the language when WordPress (or a highlighter plugin) tells us
  td.addRule('pre', {
    filter: 'pre',
    replacement: (_, node) => {
      const code = node.textContent.replace(/ /g, ' ').replace(/^\n+|\s+$/g, '');
      const longest = Math.max(2, ...(code.match(/`+/g) || []).map(s => s.length));
      const fence = '`'.repeat(longest + 1);
      return `\n\n${fence}${codeLanguage(node)}\n${code}\n${fence}\n\n`;
    },
  });
  // "- item" / "1. item" with just one space (turndown's default pads to 4 characters)
  td.addRule('listItem', {
    filter: 'li',
    replacement: (content, node) => {
      const parent = node.parentNode;
      let prefix = '- ';
      if (parent?.nodeName === 'OL') {
        const start = Number(parent.getAttribute('start')) || 1;
        prefix = `${start + Array.from(parent.children).filter(c => c.nodeName === 'LI').indexOf(node)}. `;
      }
      content = content.replace(/^\n+/, '').replace(/\n+$/, '\n').replace(/\n(?!$)/g, '\n' + ' '.repeat(prefix.length));
      return prefix + content + (node.nextSibling && !/\n$/.test(content) ? '\n' : '');
    },
  });
  td.addRule('strike', { filter: ['del', 's', 'strike'], replacement: c => (c.trim() ? `~~${c}~~` : c) });

  // Images. data-md-* attributes are set by the pre-processing step (downloaded file, caption).
  const imageMd = img => {
    const alt = (img.getAttribute('alt') || '').replace(/\s+/g, ' ').trim().replace(/([[\]])/g, '\\$1');
    const src = (img.getAttribute('src') || '').replace(/ /g, '%20').replace(/\)/g, '%29');
    const title = (img.getAttribute('title') || '').replace(/\s+/g, ' ').trim().replace(/"/g, "'");
    return `![${alt}](${src}${title ? ` "${title}"` : ''})`;
  };
  td.addRule('image', { filter: 'img', replacement: (_, node) => (node.getAttribute('src') ? imageMd(node) : '') });
  // A figure (Gutenberg image block, classic [caption]) -> image on its own line + {caption="…"} for the site's figure template
  td.addRule('figure', {
    filter: node => (node.nodeName === 'FIGURE' || /\bwp-caption\b/.test(node.getAttribute?.('class') || '')) && !!node.querySelector('img') && !node.querySelector('table'),
    replacement: (_, node) => {
      const imgs = Array.from(node.querySelectorAll('img')).filter(i => i.getAttribute('src'));
      // Only the figure's own caption (in a gallery each image figure has its own)
      const capEl = Array.from(node.children).find(c => c.nodeName === 'FIGCAPTION' || /wp-caption-text/.test(c.getAttribute('class') || ''))
        || (imgs.length === 1 ? node.querySelector('figcaption, .wp-caption-text') : null);
      const caption = capEl ? capEl.textContent.replace(/\s+/g, ' ').trim().replace(/"/g, "'") : '';
      // A gallery is a figure with several images (each may have its own caption)
      if (imgs.length > 1) {
        return '\n\n' + imgs.map(img => {
          const own = img.closest('figure')?.querySelector('figcaption');
          const c = own && own !== capEl ? own.textContent.replace(/\s+/g, ' ').trim().replace(/"/g, "'") : '';
          return imageMd(img) + (c ? `\n{caption="${c}"}` : '');
        }).join('\n\n') + '\n\n';
      }
      if (!imgs.length) return '';
      return `\n\n${imageMd(imgs[0])}${caption ? `\n{caption="${caption}"}` : ''}\n\n`;
    },
  });

  // Embeds were turned into <hugo-shortcode> by the pre-processing step
  td.addRule('shortcode', { filter: node => node.nodeName === 'HUGO-SHORTCODE', replacement: (_, node) => `\n\n${node.getAttribute('data-code')}\n\n` });

  // Tables: always Markdown (Hugo drops raw HTML). The first row becomes the header row.
  td.addRule('table', {
    filter: 'table',
    replacement: (_, node) => {
      const rows = Array.from(node.querySelectorAll('tr')).filter(tr => tr.closest('table') === node);
      if (!rows.length) return '';
      const cell = c => td.turndown(c.innerHTML).replace(/\n+/g, ' ').replace(/\|/g, '\\|').trim() || ' ';
      const grid = rows.map(tr => Array.from(tr.children).filter(c => /^T[DH]$/.test(c.nodeName)).map(cell));
      const cols = Math.max(...grid.map(r => r.length));
      const line = r => '| ' + Array.from({ length: cols }, (_, i) => r[i] ?? ' ').join(' | ') + ' |';
      const out = [line(grid[0]), '| ' + Array(cols).fill('---').join(' | ') + ' |', ...grid.slice(1).map(line)];
      const caption = node.querySelector('caption')?.textContent.trim();
      const figCaption = node.closest('figure')?.querySelector('figcaption')?.textContent.trim();
      return `\n\n${out.join('\n')}\n\n${caption || figCaption ? `*${(caption || figCaption).replace(/\*/g, '')}*\n\n` : ''}`;
    },
  });
  td.addRule('figcaptionInTableFigure', { filter: node => node.nodeName === 'FIGCAPTION' && !!node.parentNode?.querySelector('table'), replacement: () => '' });
  return td;
}
const turndown = makeTurndown();

/**
 * Prepare the WordPress HTML: download images/files, fix internal links, turn embeds into shortcodes.
 * Returns { markdown, warnings }.
 */
export async function convertContent(html, { client, dl, oldToNew, termsBySlug }) {
  const warnings = [];
  const doc = domino.createDocument(`<body>${html || ''}</body>`);
  const body = doc.body;

  // Clutter from plugins and the block editor
  Array.from(body.querySelectorAll('.wp-block-spacer, .sharedaddy, .jp-relatedposts, .addtoany_share_save_container, .wp-block-separator.is-style-dots, .screen-reader-text, #ez-toc-container, .ez-toc-container, .lwptoc')).forEach(n => n.remove());

  // Embeds: YouTube / Vimeo -> Hugo shortcodes, other iframes -> a link
  // (text inside, otherwise turndown treats the element as empty and drops it)
  const shortcode = (target, code) => { const s = doc.createElement('hugo-shortcode'); s.setAttribute('data-code', code); s.textContent = code; target.replaceWith(s); };
  Array.from(body.querySelectorAll('figure.wp-block-embed, .wp-block-embed, iframe, .wp-video, video')).forEach(el => {
    if (!body.contains(el)) return;
    const iframe = el.nodeName === 'IFRAME' ? el : el.querySelector('iframe');
    const text = [iframe?.getAttribute('src'), iframe?.getAttribute('data-src'), el.querySelector('.wp-block-embed__wrapper')?.textContent, el.querySelector('a')?.getAttribute('href'),
      el.querySelector('source')?.getAttribute('src'), el.getAttribute?.('src')].filter(Boolean).join(' ').trim();
    const yt = text.match(/(?:youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?v=|shorts\/|v\/)|youtu\.be\/)([\w-]{11})/);
    const vimeo = text.match(/vimeo\.com\/(?:video\/)?(\d+)/);
    if (yt) return shortcode(el, `{{< youtube ${yt[1]} >}}`);
    if (vimeo) return shortcode(el, `{{< vimeo ${vimeo[1]} >}}`);
    let url = text.match(/https?:\/\/\S+/)?.[0];
    if (el.nodeName === 'VIDEO' || el.classList?.contains('wp-video')) return; // handled as a file link below
    // A WordPress post preview ("wp-embedded-content"): its iframe points to <post>/embed/#?secret=…
    // Link to the post itself, with its title (the links pass below turns it into the new address).
    if (url && /\/embed\/?(?:[#?]|$)/.test(url)) url = url.replace(/\/embed\/?(?:[#?].*)?$/, '/');
    if (url) {
      const p = doc.createElement('p'), a = doc.createElement('a');
      const label = el.querySelector('blockquote.wp-embedded-content a, .wp-embedded-content a')?.textContent.trim() || el.querySelector('figcaption')?.textContent.trim();
      a.setAttribute('href', url); a.textContent = label || url;
      p.appendChild(a); el.replaceWith(p); // domino has no Element.append()
      warnings.push(`Embedded content replaced by a link: ${url}`);
    } else if (el.nodeName === 'IFRAME') el.remove();
  });
  Array.from(body.querySelectorAll('video')).forEach(v => {
    const src = v.getAttribute('src') || v.querySelector('source')?.getAttribute('src');
    const p = doc.createElement('p'), a = doc.createElement('a');
    a.setAttribute('href', src || ''); a.textContent = 'Video';
    p.appendChild(a); (v.closest('figure, .wp-video') || v).replaceWith(p);
  });

  // Images: download the full-size original into the post folder
  for (const img of Array.from(body.querySelectorAll('img'))) {
    const lazy = img.getAttribute('data-lazy-src') || img.getAttribute('data-src') || img.getAttribute('data-orig-file');
    let src = img.getAttribute('src') || '';
    if (!src || /^data:/.test(src)) src = lazy || '';
    if (!src) { img.remove(); continue; }
    // Emoji images and tracking pixels
    if (/s\.w\.org\/images\/core\/emoji|wp-includes\/images\/smilies/.test(src)) { img.replaceWith(doc.createTextNode(img.getAttribute('alt') || '')); continue; }
    if (img.getAttribute('width') === '1' && img.getAttribute('height') === '1') { img.remove(); continue; }

    // Linked to the full-size file (lightbox)? Use that one and drop the link: the site has its own lightbox
    const a = img.closest('a');
    const href = a?.getAttribute('href') || '';
    const linksToImage = a && IMAGE_EXT.test(href.split(/[?#]/)[0]);
    const candidates = [
      linksToImage ? href : null,
      img.getAttribute('data-orig-file'), lazy,
      ...originalCandidates(src), largestFromSrcset(img.getAttribute('srcset') || img.getAttribute('data-srcset')), src,
    ];
    const file = await dl.get(candidates);
    if (linksToImage && a.querySelectorAll('img').length === 1 && !a.textContent.trim()) a.replaceWith(img);
    const abs = dl.normalise(src);
    if (file) img.setAttribute('src', file);
    else if (abs) {
      img.setAttribute('src', String(abs));
      warnings.push(`Image not downloaded, still loaded from: ${abs}`);
    }
    if (!(img.getAttribute('alt') || '').trim()) {
      const caption = img.closest('figure, .wp-caption')?.querySelector('figcaption, .wp-caption-text')?.textContent.trim();
      // 'screenshot_2-2-1024x568.png' -> 'Screenshot 2 2'
      const fromName = decodeURIComponentSafe(path.basename(file || abs?.pathname || 'image', path.extname(file || abs?.pathname || '')))
        .replace(/-(\d+x\d+|scaled|e\d{10,})$/i, '').replace(/[-_]+/g, ' ').trim();
      img.setAttribute('alt', caption || (fromName ? fromName[0].toUpperCase() + fromName.slice(1) : 'Image'));
    }
    for (const attr of ['srcset', 'sizes', 'class', 'style', 'width', 'height', 'data-src', 'data-lazy-src', 'data-srcset', 'data-orig-file', 'loading', 'decoding']) img.removeAttribute(attr);
  }

  // Links
  for (const a of Array.from(body.querySelectorAll('a[href]'))) {
    const raw = a.getAttribute('href');
    let u;
    try { u = new URL(raw, client.site + '/'); } catch { continue; }
    if (!/^https?:$/.test(u.protocol)) continue;
    if (!a.textContent.trim() && !a.querySelector('img')) { a.replaceWith(...a.childNodes); continue; }
    const own = client.isOwn(u) || /^i\d\.wp\.com$/.test(u.hostname);
    if (!own) continue;
    const isUpload = /\/wp-content\/uploads\//.test(u.pathname);
    if (isUpload && (IMAGE_EXT.test(u.pathname) || FILE_EXT.test(u.pathname))) {
      const file = await dl.get([IMAGE_EXT.test(u.pathname) ? (originalCandidates(String(u))[0] || null) : null, String(u)], { image: IMAGE_EXT.test(u.pathname) });
      if (file) a.setAttribute('href', file + (u.hash || ''));
      else { a.setAttribute('href', String(u)); warnings.push(`Linked file not downloaded: ${u}`); }
      continue;
    }
    if (isUpload || /\/wp-(admin|login|json|includes)/.test(u.pathname) || u.searchParams.has('replytocom')) continue;
    // WordPress in a subfolder (example.com/blog): links elsewhere on the domain stay absolute
    const basePath = new URL(client.site + '/').pathname;
    if (!u.pathname.startsWith(basePath)) continue;
    // Category / tag archive of the old site -> the tag page on the new site
    const archive = decodeURIComponentSafe(u.pathname.slice(basePath.length - 1)).match(/^\/(category|tag)\/(?:[^/]+\/)*([^/]+)\/?$/);
    if (archive) {
      const name = termsBySlug?.get(`${archive[1] === 'tag' ? 'post_tag' : 'category'}:${archive[2]}`);
      a.setAttribute('href', name ? `/tags/${tagSlug(name)}/` : '/tags/');
      continue;
    }
    // Link to another post/page of the old site: same path on the new site (posts keep their URL, others get an alias)
    const target = oldToNew.get(normPath(u.pathname)) || decodeURIComponentSafe(u.pathname);
    a.setAttribute('href', target + (u.search && !u.searchParams.has('p') ? u.search : '') + u.hash);
    if (u.searchParams.has('p')) warnings.push(`Link by post id kept as-is: ${u}`);
  }

  // Page builders and plugin shortcodes WordPress didn't render: Hugo can't show them, so point them out
  const builder = /\[et_pb_|et_pb_section/.test(html) ? 'Divi' : /\[vc_|wpb_wrapper/.test(html) ? 'WPBakery' : /elementor-/.test(html) ? 'Elementor'
    : /\[fusion_/.test(html) ? 'Avada' : /fl-builder/.test(html) ? 'Beaver Builder' : null;
  if (builder) warnings.push(`Made with ${builder}: the text is imported, but the layout (columns, buttons, backgrounds) is not. Check how it looks.`);
  const codes = [...new Set((body.textContent.match(/\[\/?(?:[a-z]+[_-][\w-]*|gallery|caption|embed|audio|playlist)(?=[\s\]])/g) || []).map(c => c.replace(/^\[\/?/, '')))];
  if (codes.length) warnings.push(`WordPress shortcodes left in the text (Hugo doesn't know them): ${codes.slice(0, 5).map(c => `[${c}]`).join(', ')}. Remove or replace them.`);

  let md = turndown.turndown(body);
  md = md
    .replace(/ /g, ' ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim() + '\n';
  return { markdown: md, warnings };
}

// ------------------------------------------------------------------ SEO settings
/** Same uploaded file? Ignores the -1024x576 / -scaled suffix, query string and http/https. */
function sameUpload(a, b) {
  if (!a || !b) return false;
  // (Jetpack's image CDN, i0.wp.com/site/…, is the same file as site/…)
  const key = u => String(u).replace(/^https?:\/\/(www\.)?/i, '').replace(/^i\d\.wp\.com\/(www\.)?/i, '').replace(/[?#].*$/, '').replace(/-(\d{2,5}x\d{2,5}|scaled)(?=\.\w+$)/i, '').toLowerCase();
  return key(a) === key(b);
}

/** "My post – Site name" -> "My post" (the new site adds its own name). Returns '' when it is just the post title. */
function seoTitleFrom(raw, postTitle, siteName) {
  let t = htmlToText(raw);
  if (!t) return '';
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const sep = '\\s*[-–—|•·:»«~/]+\\s*';
  if (siteName) {
    t = t.replace(new RegExp(`${sep}${esc(siteName)}\\s*$`, 'i'), '').replace(new RegExp(`^\\s*${esc(siteName)}${sep}`, 'i'), '');
  }
  t = t.trim();
  const n = s => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return !t || n(t) === n(postTitle) || n(t) === n(siteName || '') ? '' : t;
}

/**
 * Collects a post's SEO settings, in this order:
 *   1. data the SEO plugin adds to the REST API (Yoast: yoast_head_json, All in One SEO: aioseo_head_json,
 *      focus keyphrase from registered post meta when the plugin exposes it)
 *   2. the <head> of the live post page (works for every SEO plugin, and without one)
 * Returns { seoTitle, description, keyphrase, canonical, noindex, ogImageUrl, ogImageAlt }.
 */
export async function readSeo(client, p, { title, oldToNew, warnings }) {
  const y = p.yoast_head_json || {};
  const ai = p.aioseo_head_json || {};
  const meta = p.meta || {};
  const out = {
    title: y.title || ai.title || '',
    description: y.description || ai.description || p.rank_math_description || '',
    canonical: y.canonical || ai.canonical_url || '',
    robots: [y.robots?.index, y.robots?.follow, ai.robots].filter(Boolean).join(','),
    ogImageUrl: y.og_image?.[0]?.url || ai['og:image'] || '',
    ogImageAlt: y.og_image?.[0]?.alt || '',
    keyphrase: meta._yoast_wpseo_focuskw || meta.yoast_wpseo_focuskw || meta.rank_math_focus_keyword || meta._seopress_analysis_target_kw || meta._aioseo_keyphrases || '',
  };

  // The live page's <head> (published posts only; drafts have no public page)
  if (p.status === 'publish' && p.link) {
    try {
      const res = await client.fetch(p.link, { json: false });
      if (res.ok && /text\/html/.test(res.headers.get('content-type') || '')) {
        const html = (await res.text()).split(/<\/head>/i)[0] + '</head><body></body>';
        const doc = domino.createDocument(html);
        const m = sel => doc.querySelector(sel)?.getAttribute('content') || '';
        out.title ||= doc.querySelector('title')?.textContent || m('meta[property="og:title"]');
        out.description ||= m('meta[name="description"]');
        out.canonical ||= doc.querySelector('link[rel="canonical"]')?.getAttribute('href') || '';
        out.robots = [out.robots, m('meta[name="robots"]'), m('meta[name="googlebot"]')].filter(Boolean).join(',');
        out.ogImageUrl ||= m('meta[property="og:image"]') || m('meta[name="twitter:image"]');
        out.ogImageAlt ||= m('meta[property="og:image:alt"]') || m('meta[name="twitter:image:alt"]');
        // Old sites (and some plugins) still write <meta name="keywords">: the first one is the closest to a focus keyphrase
        if (!out.keyphrase) out.keyphrase = (m('meta[name="keywords"]').split(',')[0] || '').trim();
      } else if (!res.ok) warnings.push(`SEO: could not read the live page (${res.status}); only the API data was used`);
    } catch (e) { warnings.push('SEO: could not read the live page: ' + (e.cause?.code || e.message)); }
  }

  const result = {
    seoTitle: seoTitleFrom(out.title, title, client.info?.name),
    description: htmlToText(out.description),
    keyphrase: htmlToText(String(out.keyphrase).split(',')[0]).slice(0, 100),
    noindex: /noindex/i.test(out.robots),
    ogImageUrl: out.ogImageUrl, ogImageAlt: htmlToText(out.ogImageAlt),
    canonical: '',
  };
  // Canonical: only kept when it points somewhere else than the post itself
  if (out.canonical) {
    try {
      const c = new URL(out.canonical, client.site + '/');
      const own = p.link ? new URL(p.link) : null;
      if (client.isOwn(c)) {
        const cpath = decodeURIComponentSafe(c.pathname);
        if (!own || normPath(cpath) !== normPath(decodeURIComponentSafe(own.pathname))) result.canonical = oldToNew?.get(normPath(c.pathname)) || cpath;
      } else result.canonical = String(c);
    } catch { /* ignore a broken canonical */ }
  }
  return result;
}

// ------------------------------------------------------------------ import one post
/**
 * opts: { contentDir, permalinkPattern, termMap: { 'category:3': 'Static Sites' | '' }, drafts, overwrite, external,
 *         joinFrontMatter, moveToTrash(absPath), oldToNew: Map, log }
 */
export async function importPost(client, id, opts) {
  const { data: p } = await client.get(`/wp/v2/posts/${id}`, client.auth ? { context: 'edit' } : {});
  const title = htmlToText(p.title?.rendered ?? p.title?.raw) || '(no title)';
  const slug = decodeURIComponentSafe(p.slug || '') || tagSlug(title) || `post-${p.id}`;
  const date = wpDate(p.date, p.date_gmt);
  const folder = folderFor(slug);
  const section = opts.section || 'posts';
  const rel = `${section}/${folder}/index.md`;
  const dir = path.join(opts.contentDir, section, folder);

  if (await exists(dir) || await exists(path.join(opts.contentDir, section, folder + '.md'))) {
    if (!opts.overwrite) return { status: 'skipped', title, path: rel, note: 'Already on the site' };
    for (const old of [dir, path.join(opts.contentDir, section, folder + '.md')]) if (await exists(old)) await opts.moveToTrash(old);
  }
  await fsp.mkdir(dir, { recursive: true });

  const dl = new Downloader(client, dir, { external: opts.external, log: opts.log });
  try {
    const html = p.content?.rendered ?? '';
    const { markdown, warnings } = await convertContent(html, { client, dl, oldToNew: opts.oldToNew, termsBySlug: opts.termsBySlug });

    // Featured image
    let image = '', imageAlt = '', featuredSource = '';
    if (p.featured_media) {
      try {
        const { data: m } = await client.get(`/wp/v2/media/${p.featured_media}`);
        featuredSource = m.source_url || '';
        image = await dl.get([m.source_url, ...originalCandidates(m.source_url || '')]) || '';
        imageAlt = (m.alt_text || htmlToText(m.caption?.rendered) || '').trim();
        if (!image) warnings.push('Featured image could not be downloaded');
      } catch (e) { warnings.push('Featured image not found: ' + e.message); }
    }

    // Tags from WordPress categories + tags, through the mapping chosen in the CMS
    const tags = [];
    for (const [tax, ids] of [['category', p.categories || []], ['post_tag', p.tags || []]]) {
      for (const tid of ids) {
        const name = String(opts.termMap[`${tax}:${tid}`] ?? '').trim();
        if (name && !tags.some(t => tagSlug(t) === tagSlug(name))) tags.push(name);
      }
    }

    // SEO settings from the SEO plugin / the live page (title, description, keyphrase, social image, canonical, noindex)
    const seo = opts.seo === false ? {} : await readSeo(client, p, { title, oldToNew: opts.oldToNew, warnings });

    // Summary: the SEO description, else a hand-written excerpt; automatic excerpts are left to Hugo
    let description = seo.description || '';
    if (!description && p.excerpt) {
      const ex = htmlToText(p.excerpt.raw || p.excerpt.rendered);
      const auto = !p.excerpt.raw && /(\[…\]|\[\.\.\.\]|…|&hellip;)\s*(Read more.*|Continue reading.*)?$/i.test(ex);
      if (ex && !auto) description = ex;
    }

    // Keep the old address working when the new one is different
    const newUrl = hugoUrl(opts.permalinkPattern, { date, slug, folder, section });
    const aliases = [];
    if (p.link) {
      const oldPath = decodeURIComponentSafe(new URL(p.link).pathname);
      if (!/[?&]p=\d+/.test(p.link) && normPath(oldPath) !== normPath(newUrl) && oldPath !== '/') aliases.push(oldPath.endsWith('/') ? oldPath : oldPath + '/');
    }

    // Social image: only when the SEO plugin used a different image than the featured one
    let ogImage = '';
    // (not the site-wide default share image, which WordPress uses for posts without their own image)
    if (seo.ogImageUrl && !sameUpload(seo.ogImageUrl, featuredSource) && !sameUpload(seo.ogImageUrl, opts.defaultOgImage)) {
      ogImage = await dl.get([seo.ogImageUrl, ...originalCandidates(seo.ogImageUrl)]) || '';
      if (!ogImage) warnings.push('Social media image could not be downloaded: ' + seo.ogImageUrl);
      if (ogImage === image) ogImage = '';
    }
    // No featured image (none set, or WordPress's media API did not answer): the social image becomes the
    // header, as it is normally the same picture. It is never the site-wide default share image (see above).
    if (!image && ogImage) {
      image = ogImage; ogImage = '';
      warnings.push('No featured image found: the social media image is used as the header image. Check it in the post.');
    }
    if (!imageAlt && seo.ogImageAlt && (!ogImage || ogImage === image)) imageAlt = seo.ogImageAlt;

    // "Last updated": only when the post was really changed later (more than a day after publishing)
    let lastmod = '';
    const modified = wpDate(p.modified, p.modified_gmt);
    if (modified && Date.parse(modified) - Date.parse(date) > 24 * 3600 * 1000) lastmod = modified;

    const draft = opts.drafts || p.status !== 'publish' && p.status !== 'future';
    const fm = { date, lastmod, draft, title, slug, description, tags, image, imageAlt, aliases,
      keyphrase: seo.keyphrase || '', seoTitle: seo.seoTitle || '', ogImage, canonical: seo.canonical || '' };
    if (seo.noindex) { fm.noindex = true; fm.sitemap = { disable: true }; }
    const seoFound = Object.entries({ 'SEO title': fm.seoTitle, description: seo.description, keyphrase: fm.keyphrase, 'social image': ogImage, canonical: fm.canonical, noindex: seo.noindex, 'last updated': lastmod })
      .filter(([, v]) => v).map(([k]) => k);
    if (p.status === 'private') warnings.push('This was a private post in WordPress; it is imported as a draft');
    if (p.sticky) warnings.push('This post was pinned ("sticky") in WordPress; Hugo has no such option');

    // Smaller images before they go into Git. Pass 1 (option "webp", on by default): screenshots and photos
    // become WebP q90, about 60% smaller. Pass 2: whatever was not converted is still resized above 2400px,
    // has its EXIF/GPS removed (JPEG q85) and BMP/TIFF become PNG.
    let files = [...new Set([...dl.done.values()].filter(Boolean))];
    let body = markdown, optimized = null;
    if (opts.optimizeImages !== false && opts.workDir) {
      const o = await optimizePostImages(dir, files, { workDir: opts.workDir, webp: opts.webpImages !== false });
      if (o.renames.size) {
        body = applyRenames(body, o.renames);
        for (const k of ['image', 'ogImage']) if (o.renames.has(fm[k])) fm[k] = o.renames.get(fm[k]);
        files = files.map(f => o.renames.get(f) || f);
      }
      if (o.changed) optimized = { before: o.before, after: o.after, changed: o.changed };
      warnings.push(...o.notes);
    }
    for (const f of files) if (/\.(avif|heic|heif)$/i.test(f)) warnings.push(`${f} is AVIF/HEIC: the website shows it unchanged (Hugo cannot resize it). Save it as PNG or JPEG for a smaller page.`);

    await fsp.writeFile(path.join(dir, 'index.md'), opts.joinFrontMatter(fm, body), 'utf8');
    return { status: 'created', title, path: rel, url: newUrl, oldUrl: p.link, images: files.length, tags, warnings, seo: seoFound, optimized };
  } catch (e) {
    // Don't leave a half-imported folder behind
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
}

// ------------------------------------------------------------------ import one page
/**
 * Like importPost, for a WordPress page: content/<folder>/index.md with title, description, header image,
 * the old address (url) and the SEO settings. No date or tags: pages aren't part of the blog list.
 * opts: as importPost, plus existing (the site's current content, for "already on the site").
 */
export async function importPage(client, id, opts) {
  const { data: p } = await client.get(`/wp/v2/pages/${id}`, client.auth ? { context: 'edit' } : {});
  const title = htmlToText(p.title?.rendered ?? p.title?.raw) || '(no title)';
  const t = pageTarget(p, opts.section);
  const rel = `${t.folder}/index.md`;
  const dir = path.join(opts.contentDir, t.folder);
  const flat = path.join(opts.contentDir, t.folder + '.md');

  const match = findExistingPage(opts.existing || [], t);
  if (match || await exists(dir) || await exists(flat)) {
    if (!opts.overwrite) return { kind: 'page', status: 'skipped', title, path: match?.path || rel, note: 'Already on the site' };
    const matched = match ? path.join(opts.contentDir, /(^|\/)index\.md$/.test(match.path) ? path.dirname(match.path) : match.path) : null;
    for (const old of new Set([matched, dir, flat].filter(Boolean))) if (await exists(old)) await opts.moveToTrash(old);
  }
  await fsp.mkdir(dir, { recursive: true });

  const dl = new Downloader(client, dir, { external: opts.external, log: opts.log });
  try {
    const { markdown, warnings } = await convertContent(p.content?.rendered ?? '', { client, dl, oldToNew: opts.oldToNew, termsBySlug: opts.termsBySlug });

    let image = '', imageAlt = '', featuredSource = '';
    if (p.featured_media) {
      try {
        const { data: m } = await client.get(`/wp/v2/media/${p.featured_media}`);
        featuredSource = m.source_url || '';
        image = await dl.get([m.source_url, ...originalCandidates(m.source_url || '')]) || '';
        imageAlt = (m.alt_text || htmlToText(m.caption?.rendered) || '').trim();
        if (!image) warnings.push('Featured image could not be downloaded');
      } catch (e) { warnings.push('Featured image not found: ' + e.message); }
    }

    const seo = opts.seo === false ? {} : await readSeo(client, p, { title, oldToNew: opts.oldToNew, warnings });
    let description = seo.description || '';
    if (!description && p.excerpt?.raw) description = htmlToText(p.excerpt.raw);

    let ogImage = '';
    if (seo.ogImageUrl && !sameUpload(seo.ogImageUrl, featuredSource) && !sameUpload(seo.ogImageUrl, opts.defaultOgImage)) {
      ogImage = await dl.get([seo.ogImageUrl, ...originalCandidates(seo.ogImageUrl)]) || '';
      if (!ogImage) warnings.push('Social media image could not be downloaded: ' + seo.ogImageUrl);
      if (ogImage === image) ogImage = '';
    }
    if (!imageAlt && seo.ogImageAlt && (!ogImage || ogImage === image)) imageAlt = seo.ogImageAlt;

    const draft = opts.drafts || p.status !== 'publish' && p.status !== 'future';
    const fm = { title, description, draft, image, imageAlt, url: t.url,
      keyphrase: seo.keyphrase || '', seoTitle: seo.seoTitle || '', ogImage, canonical: seo.canonical || '' };
    if (seo.noindex) { fm.noindex = true; fm.sitemap = { disable: true }; }
    if (!markdown.trim()) warnings.push('This page has no text (often a page a plugin uses for its own screens); you probably don\'t need it');
    if (t.front) warnings.push(`This was the front page of the WordPress site; it is now at ${t.newUrl} (the Hugo home page stays the home page)`);
    if (p.status === 'private') warnings.push('This was a private page in WordPress; it is imported as a draft');
    if (p.template && p.template !== 'default') warnings.push(`WordPress page template "${p.template}" has no equivalent here; the page uses the normal layout`);
    const seoFound = Object.entries({ 'SEO title': fm.seoTitle, description: seo.description, keyphrase: fm.keyphrase, 'social image': ogImage, canonical: fm.canonical, noindex: seo.noindex })
      .filter(([, v]) => v).map(([k]) => k);

    let files = [...new Set([...dl.done.values()].filter(Boolean))];
    let body = markdown, optimized = null;
    if (opts.optimizeImages !== false && opts.workDir) {
      const o = await optimizePostImages(dir, files, { workDir: opts.workDir, webp: opts.webpImages !== false });
      if (o.renames.size) {
        body = applyRenames(body, o.renames);
        for (const k of ['image', 'ogImage']) if (o.renames.has(fm[k])) fm[k] = o.renames.get(fm[k]);
        files = files.map(f => o.renames.get(f) || f);
      }
      if (o.changed) optimized = { before: o.before, after: o.after, changed: o.changed };
      warnings.push(...o.notes);
    }

    await fsp.writeFile(path.join(dir, 'index.md'), opts.joinFrontMatter(fm, body), 'utf8');
    return { kind: 'page', status: 'created', title, path: rel, folder: t.folder, parent: p.parent || 0, menuOrder: p.menu_order || 0,
      url: t.newUrl, oldUrl: p.link, images: files.length, tags: [], warnings, seo: seoFound, optimized };
  } catch (e) {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
}

// ------------------------------------------------------------------ import a selection
/**
 * Imports the posts, then the pages, one by one. ids = post ids, pageIds = page ids.
 * progress({ done, total, current, result, line }) is called along the way.
 */
export async function runImport(client, ids, opts, progress, pageIds = []) {
  await client.connect();
  // Old address -> new address of every post and page, so links between them point to the new site
  const params = { _fields: 'id,date,date_gmt,slug,link' };
  if (client.auth) { params.status = 'publish,future,draft,pending,private'; params.context = 'edit'; }
  const all = await client.getAll('/wp/v2/posts', params);
  const oldToNew = new Map();
  for (const p of all) {
    if (!p.link) continue;
    const slug = decodeURIComponentSafe(p.slug || '');
    if (!slug) continue;
    oldToNew.set(normPath(new URL(p.link).pathname), hugoUrl(opts.permalinkPattern, { date: wpDate(p.date, p.date_gmt), slug, folder: folderFor(slug), section: opts.section }));
  }
  const allPages = await client.getAll('/wp/v2/pages', { ...params, _fields: 'id,slug,link,title' }).catch(() => []);
  for (const p of allPages) {
    const t = pageTarget(p, opts.section);
    if (t.oldPath && !t.front) oldToNew.set(normPath(t.oldPath), t.newUrl);
  }
  // 'category:releases' -> tag name chosen in the CMS, for links to old category/tag archives
  const termsBySlug = new Map();
  for (const tax of ['category', 'post_tag']) {
    const list = await client.getAll(tax === 'category' ? '/wp/v2/categories' : '/wp/v2/tags', { _fields: 'id,slug', hide_empty: 'true' }).catch(() => []);
    for (const t of list) {
      const name = String(opts.termMap[`${tax}:${t.id}`] ?? '').trim();
      if (name) termsBySlug.set(`${tax}:${decodeURIComponentSafe(t.slug)}`, name);
    }
  }
  // The site-wide default share image (the home page's og:image), so it is not copied into every post
  let defaultOgImage = '';
  if (opts.seo !== false) {
    try {
      const res = await client.fetch(client.site + '/', { json: false });
      const doc = domino.createDocument((await res.text()).split(/<\/head>/i)[0] + '</head><body></body>');
      defaultOgImage = doc.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
    } catch { /* no default image */ }
  }
  const log = line => progress({ line });
  const results = [];
  const work = [...ids.map(id => ({ kind: 'post', id })), ...pageIds.map(id => ({ kind: 'page', id }))];
  for (const [i, { kind, id }] of work.entries()) {
    if (opts.cancelled?.()) { log('Stopped.'); break; }
    if (kind === 'page' && (i === 0 || work[i - 1].kind !== 'page')) log('Pages:');
    progress({ done: i, total: work.length, current: id });
    let r;
    try { r = await (kind === 'page' ? importPage : importPost)(client, id, { ...opts, oldToNew, termsBySlug, defaultOgImage, log }); }
    catch (e) {
      const name = kind === 'page' ? allPages.find(p => p.id === id)?.slug || `page ${id}` : all.find(p => p.id === id)?.slug || `post ${id}`;
      r = { kind, status: 'failed', id, title: name, error: e.message };
    }
    r.id = id; r.kind = kind;
    results.push(r);
    const mb = n => (n / 1048576).toFixed(1) + ' MB';
    log(r.status === 'created' ? `✓ ${r.title}  →  content/${r.path}  (${r.images} file${r.images === 1 ? '' : 's'}` +
      `${r.optimized ? `, images ${mb(r.optimized.before)} → ${mb(r.optimized.after)}` : ''}${r.tags.length ? ', tags: ' + r.tags.join(', ') : ''}${r.seo?.length ? ', SEO: ' + r.seo.join(', ') : ''})`
      : r.status === 'skipped' ? `– ${r.title}: skipped (${r.note})` : `✗ ${r.title}: ${r.error}`);
    for (const w of r.warnings || []) log(`    ! ${w}`);
    progress({ done: i + 1, total: work.length, result: r });
  }
  return results;
}
