// Maintenance mode for the live site (Azure Static Web Apps).
//
// Turning it on writes two files in the Hugo site and publishes them (git commit + push of only these files):
//   static/maintenance.html          a self-contained page in the website's style (logo built in, colours and fonts
//                                    read from the site; see site-style.js). No CSS or images from the site itself:
//                                    every address is redirected to this page, those files included.
//   static/staticwebapp.config.json  gets a route that shows that page for every address
// Turning it off removes the route again; every page is then served as normal. Azure applies it after the
// GitHub build of the push, usually within a few minutes. The local Hugo preview ignores staticwebapp.config.json,
// so it keeps working while maintenance mode is on.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { detectSiteStyle, embedImage, googleFontHref } from './site-style.js';

const PAGE_URL = '/maintenance.html';
const DEFAULTS = {
  title: 'We\'ll be right back',
  message: 'The website is currently in maintenance mode. Please check back soon.',
  back: '',
  // Look: the website's own style, with optional overrides (empty = as found on the site)
  style: { useSite: true, logo: '', brand: '', bg: '', font: '' },
};

export class Maintenance {
  /** @param {{ root: string, cmsDir: string, run: Function, backup: Function, siteTitle: () => Promise<string>, siteConfig: () => Promise<object> }} o */
  constructor({ root, cmsDir, run, backup, siteTitle, siteConfig }) {
    this.root = root;
    this.siteConfig = siteConfig || (async () => ({}));
    this.run = run;
    this.backup = backup;
    this.siteTitle = siteTitle;
    this.configFile = path.join(root, 'static', 'staticwebapp.config.json');
    this.pageFile = path.join(root, 'static', 'maintenance.html');
    this.settingsFile = path.join(cmsDir, 'maintenance-settings.json');
    this.files = ['static/staticwebapp.config.json', 'static/maintenance.html'];
  }

  async settings() {
    try { const s = JSON.parse(await fsp.readFile(this.settingsFile, 'utf8')); return { ...DEFAULTS, ...s, style: { ...DEFAULTS.style, ...(s.style || {}) } }; }
    catch { return { ...DEFAULTS, style: { ...DEFAULTS.style } }; }
  }

  async readConfig() {
    try { return JSON.parse(await fsp.readFile(this.configFile, 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return {}; throw new Error('static/staticwebapp.config.json is not valid JSON: ' + e.message); }
  }

  /** Our routes: the catch-all that shows the page, and the page's own no-cache rule. Other routes are left alone. */
  static ours(r) { return r && (r.rewrite === PAGE_URL || r.route === PAGE_URL); }

  /** { enabled (locally), published (the same state is pushed), settings, ahead (unpushed commits), branch } */
  async status() {
    const cfg = await this.readConfig();
    const enabled = (cfg.routes || []).some(r => r.route === '/*' && r.rewrite === PAGE_URL);
    const changed = (await this.run('git', ['status', '--porcelain', '--', ...this.files])).out.trim();
    const ahead = parseInt((await this.run('git', ['rev-list', '--count', '@{u}..HEAD'])).out.trim(), 10);
    const branch = (await this.run('git', ['rev-parse', '--abbrev-ref', 'HEAD'])).out.trim();
    const pageExists = await fsp.access(this.pageFile).then(() => true, () => false);
    return { enabled, pageExists, published: !changed && ahead === 0, unpublishedFiles: !!changed, ahead: Number.isFinite(ahead) ? ahead : null, branch, settings: await this.settings(), site: await this.detected() };
  }

  /** The saved settings with the values from the screen on top (checked and trimmed); nothing is written. */
  async merged({ title, message, back, style }) {
    const s = { ...(await this.settings()) };
    for (const [k, v] of Object.entries({ title, message, back })) if (typeof v === 'string') s[k] = v.trim().slice(0, k === 'message' ? 1000 : 200);
    if (style && typeof style === 'object') {
      const color = v => /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(String(v || '').trim()) ? String(v).trim() : '';
      s.style = { useSite: style.useSite !== false, logo: String(style.logo || '').trim().slice(0, 300), brand: color(style.brand), bg: color(style.bg),
        font: String(style.font || '').trim().replace(/[^\w .-]/g, '').slice(0, 60) };
    }
    if (!s.title) s.title = DEFAULTS.title;
    if (!s.message) s.message = DEFAULTS.message;
    return s;
  }

  /** The page as it would look with these (unsaved) values, for the preview on the Maintenance mode screen. */
  async preview(o) {
    const s = await this.merged(o || {});
    return { html: this.page(s, await this.look(s.style)) };
  }

  /** Write the page and the route (no git). */
  async apply({ enabled, title, message, back, style }) {
    const s = await this.merged({ title, message, back, style });
    await fsp.writeFile(this.settingsFile, JSON.stringify(s, null, 2) + '\n', 'utf8');

    await this.backup(this.pageFile);
    await fsp.writeFile(this.pageFile, this.page(s, await this.look(s.style)), 'utf8');

    const cfg = await this.readConfig();
    const routes = (cfg.routes || []).filter(r => !Maintenance.ours(r));
    if (enabled) {
      routes.unshift(
        // The page itself, never cached, so visitors see the real site as soon as maintenance ends
        { route: PAGE_URL, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } },
        // Every other address shows the maintenance page (the address in the browser stays the same)
        { route: '/*', rewrite: PAGE_URL, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } },
      );
    }
    if (routes.length) cfg.routes = routes; else delete cfg.routes;
    // routes first in the file, for readability
    const ordered = cfg.routes ? { routes: cfg.routes, ...Object.fromEntries(Object.entries(cfg).filter(([k]) => k !== 'routes')) } : cfg;
    await this.backup(this.configFile);
    await fsp.writeFile(this.configFile, JSON.stringify(ordered, null, 2) + '\n', 'utf8');
    return s;
  }

  /** Commit only the two maintenance files and push. Returns { code, out }. */
  async publish(enabled) {
    let out = '';
    const step = async (args) => { const r = await this.run('git', args); out += `$ git ${args.join(' ')}\n${r.out}\n`; return r; };
    let r = await step(['add', '--', ...this.files]);
    if (r.code) return { code: r.code, out };
    const staged = (await this.run('git', ['diff', '--cached', '--name-only', '--', ...this.files])).out.trim();
    if (staged) {
      r = await step(['commit', '-m', enabled ? 'Maintenance mode on' : 'Maintenance mode off (site back online)', '--', ...this.files]);
      if (r.code) return { code: r.code, out };
    } else out += 'Nothing new to commit for maintenance mode.\n';
    r = await step(['push']);
    return { code: r.code, out };
  }

  /** What the website's style looks like (for the Maintenance mode screen): no image data, only what was found. */
  async detected() {
    try {
      const d = await detectSiteStyle(this.root, await this.siteConfig());
      return { title: d.title, tagline: d.tagline, logo: d.logo ? { src: d.logo.src, preview: d.logo.dataUri, tooLarge: !!d.logo.tooLarge } : null,
        fonts: { body: fontName(d.fonts.body), heading: fontName(d.fonts.heading), google: !!d.fonts.href }, colors: d.colors, from: d.from };
    } catch (e) { return { error: e.message, from: [] }; }
  }

  /** The look of the page: the website's style (unless switched off), with the overrides from the screen on top. */
  async look(o = DEFAULTS.style) {
    const cfg = await this.siteConfig();
    const site = o.useSite !== false ? await detectSiteStyle(this.root, cfg).catch(() => null) : null;
    const L = {
      title: (await this.siteTitle()) || 'Website', tagline: site?.tagline || '',
      logo: site?.logo?.dataUri || '', logoDark: site?.logo?.darkDataUri || '',
      fontsHref: site?.fonts.href || '', font: site?.fonts.body || '', heading: site?.fonts.heading || '',
      light: { ...(site?.colors.light || {}) }, dark: { ...(site?.colors.dark || {}) },
    };
    if (o.logo) {
      const theme = [].concat(cfg.theme || [])[0];
      const img = await embedImage(this.root, theme ? path.join(this.root, 'themes', theme) : null, o.logo);
      if (img?.dataUri) { L.logo = img.dataUri; L.logoDark = ''; }
    }
    if (o.font) { L.fontsHref = googleFontHref(o.font); L.font = L.heading = `"${o.font}", system-ui, sans-serif`; }
    if (o.brand) L.light.brand = o.brand;
    if (o.bg) L.light.bg = o.bg;
    return L;
  }

  page(s, L) {
    const esc = v => String(v || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    const para = esc(s.message).split(/\n{2,}/).map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('\n      ');
    // Colours: the site's, with a neutral fallback for each one the site doesn't set
    const light = { brand: '#2563eb', bg: '#f8fafc', surface: '#ffffff', text: '#0f172a', muted: '#475569', border: '#e2e8f0', ...clean(L.light) };
    const vars = c => `--brand: ${c.brand}; --bg: ${c.bg}; --card: ${c.surface}; --text: ${c.text}; --muted: ${c.muted}; --border: ${c.border};`;
    const font = cssValue(L.font) || 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    const heading = cssValue(L.heading) || font;
    // Always the website's light mode: its light background, a white card and the (light) logo.
    // Logo (built into the page), or the site's name and tagline in the heading font
    const brandBlock = L.logo
      ? `<div class="logo"><img src="${L.logo}" alt="${esc(L.title)}"></div>`
      : `<div class="name">${esc(L.title)}</div>${L.tagline ? `<div class="tagline">${esc(L.tagline)}</div>` : ''}`;
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>${esc(s.title)} – ${esc(L.title)}</title>
  <!-- Generated by HugoDesk (Maintenance mode) in the website's style. Self-contained: the logo is built in and no
       files come from the site, because every address is redirected to this page while maintenance mode is on.
       Fonts load from Google Fonts (another address, so not redirected). -->${L.fontsHref ? `
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="${esc(L.fontsHref)}">` : ''}
  <style>
    :root { color-scheme: light; ${vars({ ...light, surface: '#ffffff' })} }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: var(--bg); color: var(--text);
      font: 17px/1.7 ${font}; }
    main { width: 100%; max-width: 580px; text-align: center; background: var(--card); border: 1px solid var(--border); border-radius: 18px;
      padding: 44px 36px 40px; box-shadow: 0 4px 24px rgb(15 23 42 / .08); border-top: 5px solid var(--brand); }
    .brand { margin: 0 0 26px; padding-bottom: 24px; border-bottom: 1px solid var(--border); }
    .logo img { display: block; max-width: min(320px, 100%); max-height: 72px; margin: 0 auto; object-fit: contain; }
    .name { font-family: ${heading}; font-size: 1.45rem; font-weight: 800; letter-spacing: .02em; line-height: 1.2; }
    .tagline { margin-top: 4px; font-size: .85rem; color: var(--muted); }
    .icon { width: 60px; height: 60px; margin: 0 auto 18px; border-radius: 50%; display: grid; place-items: center;
      background: color-mix(in srgb, var(--brand) 14%, transparent); color: var(--brand); }
    .icon svg { width: 30px; height: 30px; }
    h1 { margin: 0 0 14px; font-family: ${heading}; font-size: clamp(1.6rem, 4vw, 2.1rem); line-height: 1.25; }
    p { margin: 0 0 12px; color: var(--muted); }
    .back { display: inline-block; margin-top: 18px; padding: 6px 16px; border-radius: 999px; font-weight: 600;
      color: var(--brand); background: color-mix(in srgb, var(--brand) 12%, transparent); }
  </style>
</head>
<body>
  <main>
    <div class="brand">${brandBlock}</div>
    <div class="icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg></div>
    <h1>${esc(s.title)}</h1>
    <div class="message">
      ${para}
    </div>
    ${s.back ? `<p class="back">${esc(s.back)}</p>` : ''}
  </main>
</body>
</html>
`;
  }
}

/** Only colour values that are safe to put in the page's CSS. */
function clean(c = {}) {
  const out = {};
  for (const [k, v] of Object.entries(c)) if (v && /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%/]+\)|hsla?\([\d\s.,%/deg]+\)|[a-z]+)$/i.test(v)) out[k] = v;
  return out;
}
/** A font-family value without anything that could close the CSS rule. */
const cssValue = v => String(v || '').replace(/[;{}<>]/g, '').trim();
/** "Inter", system-ui, … → Inter */
const fontName = v => String(v || '').split(',')[0].replace(/["']/g, '').trim();
