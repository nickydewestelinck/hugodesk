// System check: the software HugoDesk uses on this PC, whether it is there (and new enough), and installing what is
// missing: winget on Windows, Homebrew on macOS (Linux: the command to run is shown).
// Installing runs in the background (GET /api/prereqs/install follows it). Afterwards the PATH is read again, so a
// freshly installed program is found without restarting HugoDesk.
import { spawn } from 'node:child_process';

const WIN = process.platform === 'win32', MAC = process.platform === 'darwin';

/** What is checked. need: required | recommended | optional. */
const ITEMS = [
  { id: 'node', name: 'Node.js', need: 'required', usedFor: 'Runs HugoDesk itself.', min: '20',
    winget: 'OpenJS.NodeJS.LTS', brew: 'node', url: 'https://nodejs.org/' },
  // Hugo is a requirement you install yourself: no winget/brew id and no url, so no Install button or install link
  { id: 'hugo', name: 'Hugo', need: 'required', usedFor: 'The live preview, building the site and add-ons.', min: '0.146' },
  { id: 'git', name: 'Git', need: 'recommended', usedFor: 'Publish (commit and push), commit history, maintenance mode, themes as submodules.',
    winget: 'Git.Git', brew: 'git', url: 'https://git-scm.com/' },
  { id: 'gh', name: 'GitHub CLI', need: 'optional', usedFor: 'Social posts (sending the keys to GitHub).',
    winget: 'GitHub.cli', brew: 'gh', url: 'https://cli.github.com/' },
  { id: 'go', name: 'Go', need: 'optional', usedFor: 'Only for themes used as Hugo Modules (module.imports).',
    winget: 'GoLang.Go', brew: 'go', url: 'https://go.dev/dl/' },
  ...(WIN ? [{ id: 'webview2', name: 'WebView2 Runtime', need: 'recommended', usedFor: 'HugoDesk\'s own window (without it, HugoDesk opens in Edge or Chrome).',
    winget: 'Microsoft.EdgeWebView2Runtime', url: 'https://developer.microsoft.com/microsoft-edge/webview2/' }] : []),
];

function exec(cmd, args, timeout = 20000) {
  return new Promise(resolve => {
    let out = '';
    const p = spawn(cmd, args, { windowsHide: true, shell: false });
    const t = setTimeout(() => p.kill(), timeout);
    p.stdout.on('data', d => (out += d)); p.stderr.on('data', d => (out += d));
    p.on('error', e => { clearTimeout(t); resolve({ code: -1, out: e.message, missing: e.code === 'ENOENT' }); });
    p.on('close', code => { clearTimeout(t); resolve({ code, out }); });
  });
}
const older = (v, min) => {
  const a = String(v).split('.').map(Number), b = String(min).split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) { if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0); }
  return false;
};

/** One item: { ok, version, problem } */
async function check(id) {
  if (id === 'node') {
    const v = process.versions.node;
    return older(v, '20') ? { ok: false, version: v, problem: `Version ${v}: HugoDesk needs 20 or newer.` } : { ok: true, version: v };
  }
  if (id === 'hugo') {
    const r = await exec('hugo', ['version']);
    if (r.code !== 0) return { ok: false, problem: 'Not found.' };
    const v = r.out.match(/v(\d+\.\d+(?:\.\d+)?)/)?.[1] || '?';
    if (v !== '?' && older(v, '0.146')) return { ok: false, version: v, problem: `Version ${v}: HugoDesk's add-ons need 0.146 or newer.` };
    // The standard edition works for most sites; only themes that compile SCSS/Sass need the extended one
    return /extended/i.test(r.out) ? { ok: true, version: v + ' extended' }
      : { ok: true, version: v, note: 'Standard edition: a theme that compiles SCSS (Sass) needs Hugo extended.' };
  }
  if (id === 'git') {
    const r = await exec('git', ['--version']);
    return r.code === 0 ? { ok: true, version: r.out.match(/(\d+\.\d+\.\d+)/)?.[1] || '' } : { ok: false, problem: 'Not found.' };
  }
  if (id === 'gh') {
    const r = await exec('gh', ['--version']);
    return r.code === 0 ? { ok: true, version: r.out.match(/(\d+\.\d+\.\d+)/)?.[1] || '' } : { ok: false, problem: 'Not found.' };
  }
  if (id === 'go') {
    const r = await exec('go', ['version']);
    return r.code === 0 ? { ok: true, version: r.out.match(/go(\d+\.\d+(?:\.\d+)?)/)?.[1] || '' } : { ok: false, problem: 'Not found.' };
  }
  if (id === 'webview2') {
    // The runtime registers itself under EdgeUpdate\Clients (machine-wide or per user)
    const key = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
    for (const root of [`HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\${key}`, `HKLM\\SOFTWARE\\Microsoft\\EdgeUpdate\\Clients\\${key}`, `HKCU\\Software\\Microsoft\\EdgeUpdate\\Clients\\${key}`]) {
      const r = await exec('reg', ['query', root, '/v', 'pv']);
      const v = r.out.match(/pv\s+REG_SZ\s+([\d.]+)/)?.[1];
      if (r.code === 0 && v && v !== '0.0.0.0') return { ok: true, version: v };
    }
    return { ok: false, problem: 'Not found.' };
  }
  return { ok: false, problem: 'Unknown' };
}

/** How this PC can install things: winget (Windows), brew (macOS), or nothing (shown as a command / link). */
let installerCache = null;
async function installer() {
  if (installerCache) return installerCache;
  if (WIN && (await exec('winget', ['--version'])).code === 0) installerCache = 'winget';
  else if (MAC && (await exec('brew', ['--version'])).code === 0) installerCache = 'brew';
  else installerCache = 'none';
  return installerCache;
}
const commandFor = (item, how) => how === 'winget' && item.winget ? `winget install --id ${item.winget} -e`
  : how === 'brew' && item.brew ? `brew install ${item.brew}` : '';

/** After an install: take the PATH from the registry again (Windows), so the new program is found right away. */
async function refreshPath() {
  if (!WIN) return;
  const r = await exec('powershell.exe', ['-NoProfile', '-Command',
    "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"]);
  if (r.code === 0 && r.out.trim()) {
    const seen = new Set(), parts = [];
    for (const p of [...r.out.trim().split(';'), ...String(process.env.PATH || '').split(';')]) {
      const k = p.trim().toLowerCase();
      if (k && !seen.has(k)) { seen.add(k); parts.push(p.trim()); }
    }
    process.env.PATH = parts.join(';');
  }
}

export class Prereqs {
  constructor() { this.job = null; }

  /** { items: [{ id, name, need, usedFor, min, ok, version, problem, command, url, canInstall }], installer, platform } */
  async status() {
    const how = await installer();
    const items = await Promise.all(ITEMS.map(async it => {
      const r = await check(it.id);
      const command = commandFor(it, how);
      return { id: it.id, name: it.name, need: it.need, usedFor: it.usedFor, min: it.min || '', ...r, url: it.url,
        command, canInstall: !r.ok && !!command && it.id !== 'node' }; // Node.js can't replace itself while HugoDesk runs on it
    }));
    return { items, installer: how, platform: process.platform, job: this.job && { ...this.job } };
  }

  /** Install one item in the background. */
  async install(id) {
    if (this.job?.running) throw Object.assign(new Error(`${this.job.name} is still being installed`), { status: 409 });
    const item = ITEMS.find(i => i.id === id);
    if (!item) throw Object.assign(new Error('Unknown item'), { status: 400 });
    const how = await installer();
    const args = how === 'winget' && item.winget
      ? ['install', '--id', item.winget, '-e', '--accept-source-agreements', '--accept-package-agreements', '--disable-interactivity']
      : how === 'brew' && item.brew ? ['install', item.brew] : null;
    if (!args) throw Object.assign(new Error(item.url ? `No installer available here: install ${item.name} from ${item.url}` : `HugoDesk doesn't install ${item.name}: install it yourself.`), { status: 400 });
    const job = this.job = { id, name: item.name, running: true, out: `$ ${how} ${args.join(' ')}\n`, code: null, started: Date.now() };
    const p = spawn(how, args, { windowsHide: true, shell: false });
    p.stdout.on('data', d => { job.out += d; });
    p.stderr.on('data', d => { job.out += d; });
    p.on('error', e => { job.out += e.message; job.code = -1; job.running = false; });
    p.on('close', async code => {
      job.code = code;
      await refreshPath().catch(() => {});
      const now = await check(id).catch(() => ({ ok: false }));
      job.ok = now.ok;
      if (!now.ok && code === 0) job.out += '\nInstalled, but not found yet: restart HugoDesk (or the PC) so the new program is on the PATH.';
      job.running = false;
    });
    return { started: true };
  }
}
