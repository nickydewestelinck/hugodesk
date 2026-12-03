// Maintenance mode for the live site (Azure Static Web Apps).
//
// Turning it on writes two files in the Hugo site and publishes them (git commit + push of only these files):
//   static/maintenance.html          a self-contained page (no CSS, fonts or images from the site)
//   static/staticwebapp.config.json  gets a route that shows that page for every address
// Turning it off removes the route again; every page is then served as normal. Azure applies it after the
// GitHub build of the push, usually within a few minutes. The local Hugo preview ignores staticwebapp.config.json,
// so it keeps working while maintenance mode is on.
import fsp from 'node:fs/promises';
import path from 'node:path';

const PAGE_URL = '/maintenance.html';
const DEFAULTS = {
  title: 'We\'ll be right back',
  message: 'The website is currently in maintenance mode. Please check back soon.',
  back: '',
};

export class Maintenance {
  /** @param {{ root: string, cmsDir: string, run: Function, backup: Function, siteTitle: () => Promise<string> }} o */
  constructor({ root, cmsDir, run, backup, siteTitle }) {
    this.root = root;
    this.run = run;
    this.backup = backup;
    this.siteTitle = siteTitle;
    this.configFile = path.join(root, 'static', 'staticwebapp.config.json');
    this.pageFile = path.join(root, 'static', 'maintenance.html');
    this.settingsFile = path.join(cmsDir, 'maintenance-settings.json');
    this.files = ['static/staticwebapp.config.json', 'static/maintenance.html'];
  }

  async settings() {
    try { return { ...DEFAULTS, ...JSON.parse(await fsp.readFile(this.settingsFile, 'utf8')) }; }
    catch { return { ...DEFAULTS }; }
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
    return { enabled, pageExists, published: !changed && ahead === 0, unpublishedFiles: !!changed, ahead: Number.isFinite(ahead) ? ahead : null, branch, settings: await this.settings() };
  }

  /** Write the page and the route (no git). */
  async apply({ enabled, title, message, back }) {
    const s = { ...(await this.settings()) };
    for (const [k, v] of Object.entries({ title, message, back })) if (typeof v === 'string') s[k] = v.trim().slice(0, k === 'message' ? 1000 : 200);
    if (!s.title) s.title = DEFAULTS.title;
    if (!s.message) s.message = DEFAULTS.message;
    await fsp.writeFile(this.settingsFile, JSON.stringify(s, null, 2) + '\n', 'utf8');

    await this.backup(this.pageFile);
    await fsp.writeFile(this.pageFile, this.page(s, await this.siteTitle()), 'utf8');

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

  page(s, siteTitle) {
    const esc = v => String(v || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    const para = esc(s.message).split(/\n{2,}/).map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('\n      ');
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>${esc(s.title)} – ${esc(siteTitle)}</title>
  <!-- Generated by the CMS (Maintenance mode). Self-contained: no files from the site, which are all
       redirected to this page while maintenance mode is on. -->
  <style>
    :root { color-scheme: light dark; --bg: #f8fafc; --card: #fff; --text: #0f172a; --muted: #475569; --brand: #2563eb; --border: #e2e8f0; }
    @media (prefers-color-scheme: dark) { :root { --bg: #0b1120; --card: #131c2e; --text: #e2e8f0; --muted: #94a3b8; --brand: #60a5fa; --border: #1e293b; } }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: var(--bg); color: var(--text);
      font: 17px/1.7 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
    main { width: 100%; max-width: 560px; text-align: center; background: var(--card); border: 1px solid var(--border); border-radius: 18px;
      padding: 48px 36px; box-shadow: 0 4px 24px rgb(15 23 42 / .08); }
    .icon { width: 64px; height: 64px; margin: 0 auto 20px; border-radius: 50%; display: grid; place-items: center;
      background: color-mix(in srgb, var(--brand) 14%, transparent); color: var(--brand); }
    .icon svg { width: 32px; height: 32px; }
    .site { margin: 0 0 6px; font-size: .9rem; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); }
    h1 { margin: 0 0 14px; font-size: clamp(1.6rem, 4vw, 2.1rem); line-height: 1.25; }
    p { margin: 0 0 12px; color: var(--muted); }
    .back { margin-top: 20px; font-weight: 600; color: var(--text); }
  </style>
</head>
<body>
  <main>
    <div class="icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg></div>
    <p class="site">${esc(siteTitle)}</p>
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
