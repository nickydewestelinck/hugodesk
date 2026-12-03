// Social posts (X, Bluesky, LinkedIn), sent on schedule by GitHub Actions.
//
// Where things live:
//   <HugoDesk>/social-settings.json     account keys (secret, this PC only; also copied to GitHub secrets for the workflow)
//   <HugoDesk>/social-queue/            a Git worktree of the "social" branch of the website repository:
//       queue.json                 the posts and when to send them (written by the CMS)
//       images/                    their images
//       status.json                what GitHub Actions sent (written only by the workflow)
//       status-cms.json            what the CMS sent with "Post now" (written only by the CMS)
//   <site>/.github/workflows/social-posts.yml + .github/scripts/social.mjs   installed from here, committed with the site
// The "social" branch never touches main, so it does not trigger a website deploy.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as sender from './social-sender.mjs';

const BRANCH = 'social';
const DAY = 86400_000;
const httpError = (status, msg) => Object.assign(new Error(msg), { status });
const exists = p => fsp.access(p).then(() => true, () => false);
const readJson = async (f, fallback) => { try { return JSON.parse(await fsp.readFile(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; } };
const writeJson = async (f, v) => { await fsp.writeFile(f + '.tmp', JSON.stringify(v, null, 2) + '\n', 'utf8'); await fsp.rename(f + '.tmp', f); };

export const SECRETS = {
  X_API_KEY: s => s.x.apiKey, X_API_SECRET: s => s.x.apiSecret, X_ACCESS_TOKEN: s => s.x.accessToken, X_ACCESS_TOKEN_SECRET: s => s.x.accessSecret,
  BLUESKY_HANDLE: s => s.bluesky.handle, BLUESKY_APP_PASSWORD: s => s.bluesky.appPassword, BLUESKY_SERVICE: s => s.bluesky.service,
  LINKEDIN_ACCESS_TOKEN: s => s.linkedin.accessToken, LINKEDIN_AUTHOR: s => s.linkedin.author, LINKEDIN_VERSION: s => s.linkedin.version,
};

function workflowYaml(minutes) {
  const cron = minutes >= 60 ? '0 * * * *' : `*/${minutes} * * * *`;
  const env = Object.keys(SECRETS).map(k => `          ${k}: \${{ secrets.${k} }}`).join('\n');
  return `# Sends scheduled social posts to X, Bluesky and LinkedIn.
# Installed and managed by HugoDesk (Social → Accounts). Do not edit by hand: the CMS overwrites it.
# The queue is on the "${BRANCH}" branch: queue.json (written by the CMS) and status.json (written here).
name: Social posts

on:
  schedule:
    - cron: '${cron}'
  workflow_dispatch:

permissions:
  contents: write

concurrency:
  group: social-posts
  cancel-in-progress: false

jobs:
  send:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - name: Get the sender script
        uses: actions/checkout@v4
        with:
          path: site
          sparse-checkout: .github/scripts

      - name: Look for the queue
        id: queue
        working-directory: site
        run: |
          if git ls-remote --exit-code --heads origin ${BRANCH} > /dev/null; then
            echo "found=true" >> "$GITHUB_OUTPUT"
          else
            echo "There is no ${BRANCH} branch yet: nothing to send."
          fi

      - name: Get the queue
        if: steps.queue.outputs.found == 'true'
        uses: actions/checkout@v4
        with:
          ref: ${BRANCH}
          path: queue

      - uses: actions/setup-node@v4
        if: steps.queue.outputs.found == 'true'
        with:
          node-version: 22

      - name: Send the posts that are due
        if: steps.queue.outputs.found == 'true'
        env:
${env}
        run: node site/.github/scripts/social.mjs queue

      - name: Save the results
        if: always() && steps.queue.outputs.found == 'true'
        working-directory: queue
        run: |
          git add status.json 2> /dev/null || true
          if git diff --cached --quiet; then exit 0; fi
          git config user.name "github-actions[bot]"
          git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
          git commit -m "Social posts: results"
          for i in 1 2 3; do git push && exit 0; git pull --rebase; done
          exit 1
`;
}

export class Social {
  constructor({ cmsDir, siteDir, port }) {
    this.cmsDir = cmsDir; this.siteDir = siteDir; this.port = port;
    this.file = path.join(cmsDir, 'social-settings.json');
    this.dir = path.join(cmsDir, 'social-queue');
    this.senderFile = path.join(path.dirname(fileURLToPath(import.meta.url)), 'social-sender.mjs');
    this.oauthStates = new Map();
    this.lock = Promise.resolve();
  }

  /** One queue change at a time (two quick clicks must not interleave Git commands). */
  serial(fn) { const p = this.lock.then(fn, fn); this.lock = p.catch(() => {}); return p; }

  // ---------------------------------------------------------------- settings
  async load() {
    const s = await readJson(this.file, {});
    return {
      x: { apiKey: '', apiSecret: '', accessToken: '', accessSecret: '', account: '', ...s.x },
      bluesky: { handle: '', appPassword: '', service: '', account: '', ...s.bluesky },
      linkedin: { clientId: '', clientSecret: '', accessToken: '', expiresAt: '', author: '', account: '', version: '', ...s.linkedin },
      intervalMinutes: s.intervalMinutes || 30,
      secretsSentAt: s.secretsSentAt || '', secretsHash: s.secretsHash || '',
    };
  }
  async saveRaw(s) { await writeJson(this.file, s); }
  secretsHash(s) { return crypto.createHash('sha256').update(JSON.stringify(Object.values(SECRETS).map(f => f(s) || ''))).digest('hex'); }

  /** For the browser: secrets are never sent back, only whether they are saved. */
  async publicSettings() {
    const s = await this.load();
    return {
      x: { hasKeys: sender.configured(s, 'x'), account: s.x.account },
      bluesky: { handle: s.bluesky.handle, service: s.bluesky.service, hasPassword: !!s.bluesky.appPassword, account: s.bluesky.account },
      linkedin: { clientId: s.linkedin.clientId, hasClientSecret: !!s.linkedin.clientSecret, connected: !!s.linkedin.accessToken,
        expiresAt: s.linkedin.expiresAt, account: s.linkedin.account, version: s.linkedin.version },
      intervalMinutes: s.intervalMinutes,
      secretsSentAt: s.secretsSentAt, secretsOutdated: !!s.secretsSentAt && s.secretsHash !== this.secretsHash(s),
      configured: Object.fromEntries(Object.keys(sender.NETWORKS).map(n => [n, sender.configured(s, n)])),
      redirectUri: this.redirectUri(),
    };
  }

  /** Empty secret fields keep the saved value; clear: ['x'] removes a network's keys. */
  async save(input = {}) {
    const s = await this.load();
    const set = (obj, key, v, trim = true) => { if (v != null && v !== '') obj[key] = trim ? String(v).trim() : String(v); };
    if (input.x) for (const k of ['apiKey', 'apiSecret', 'accessToken', 'accessSecret']) set(s.x, k, input.x[k]);
    if (input.bluesky) {
      set(s.bluesky, 'appPassword', input.bluesky.appPassword);
      if (input.bluesky.handle != null) s.bluesky.handle = String(input.bluesky.handle).trim().replace(/^@/, '');
      if (input.bluesky.service != null) s.bluesky.service = String(input.bluesky.service).trim().replace(/\/$/, '');
    }
    if (input.linkedin) {
      if (input.linkedin.clientId != null) s.linkedin.clientId = String(input.linkedin.clientId).trim();
      set(s.linkedin, 'clientSecret', input.linkedin.clientSecret);
      if (input.linkedin.version != null) {
        const v = String(input.linkedin.version).trim();
        if (v && !/^20\d{4}$/.test(v)) throw httpError(400, 'The LinkedIn API version looks like 202609 (year and month)');
        s.linkedin.version = v;
      }
    }
    if (input.intervalMinutes != null) {
      const m = Number(input.intervalMinutes);
      if (![15, 30, 60].includes(m)) throw httpError(400, 'Check every 15, 30 or 60 minutes');
      s.intervalMinutes = m;
    }
    for (const net of input.clear || []) {
      if (net === 'x') s.x = { apiKey: '', apiSecret: '', accessToken: '', accessSecret: '', account: '' };
      if (net === 'bluesky') Object.assign(s.bluesky, { appPassword: '', account: '' });
      if (net === 'linkedin') Object.assign(s.linkedin, { accessToken: '', expiresAt: '', author: '', account: '' });
    }
    if (input.x) s.x.account = '';
    if (input.bluesky) s.bluesky.account = '';
    await this.saveRaw(s);
    return this.publicSettings();
  }

  async test(net) {
    const s = await this.load();
    if (!sender.NETWORKS[net]) throw httpError(400, 'Unknown network');
    const r = await sender.verify(net, s).catch(e => { throw httpError(502, e.message); });
    s[net].account = r.account;
    await this.saveRaw(s);
    return r;
  }

  // ---------------------------------------------------------------- LinkedIn sign-in (OAuth 2.0, opened in the browser)
  redirectUri() { return `http://localhost:${this.port}/oauth/linkedin/callback`; }
  async linkedinStart() {
    const s = await this.load();
    if (!s.linkedin.clientId || !s.linkedin.clientSecret) throw httpError(400, 'Save the LinkedIn Client ID and Client Secret first');
    const state = crypto.randomBytes(16).toString('hex');
    this.oauthStates.set(state, Date.now());
    const q = new URLSearchParams({ response_type: 'code', client_id: s.linkedin.clientId, redirect_uri: this.redirectUri(), state, scope: 'openid profile w_member_social' });
    return { url: 'https://www.linkedin.com/oauth/v2/authorization?' + q };
  }
  /** Returns a message for the CMS page the browser is sent back to. */
  async linkedinCallback(params) {
    const state = params.get('state');
    const started = this.oauthStates.get(state);
    this.oauthStates.delete(state);
    if (!started || Date.now() - started > 15 * 60_000) throw httpError(400, 'This LinkedIn sign-in link is not valid any more. Start again from the CMS.');
    if (params.get('error')) throw httpError(400, `LinkedIn: ${params.get('error_description') || params.get('error')}`);
    const s = await this.load();
    const res = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: params.get('code') || '', redirect_uri: this.redirectUri(), client_id: s.linkedin.clientId, client_secret: s.linkedin.clientSecret }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw httpError(502, `LinkedIn: ${j.error_description || j.error || res.status}`);
    s.linkedin.accessToken = j.access_token;
    s.linkedin.expiresAt = new Date(Date.now() + (j.expires_in || 60 * 86400) * 1000).toISOString();
    const who = await sender.verify('linkedin', s).catch(e => { throw httpError(502, e.message); });
    s.linkedin.author = who.author; s.linkedin.account = who.account;
    await this.saveRaw(s);
    return who.account;
  }

  // ---------------------------------------------------------------- GitHub: CLI, secrets, workflow
  async gh(args, opts = {}) {
    for (const cmd of ['gh', 'C:\\Program Files\\GitHub CLI\\gh.exe']) {
      const r = await run(cmd, args, { cwd: this.siteDir, ...opts });
      if (r.code !== -2) return r; // -2 = program not found
    }
    return { code: -2, out: 'GitHub CLI (gh) is not installed' };
  }
  async ghStatus() {
    const v = await this.gh(['--version'], { timeout: 15000 });
    if (v.code !== 0) return { installed: false, loggedIn: false };
    const a = await this.gh(['auth', 'status'], { timeout: 20000 });
    return { installed: true, loggedIn: a.code === 0 };
  }

  /** Copies the keys to the repository's GitHub Actions secrets with the GitHub CLI. */
  async sendSecrets() {
    const s = await this.load();
    const gh = await this.ghStatus();
    if (!gh.installed) throw httpError(400, 'The GitHub CLI is not installed. Install it with:  winget install --id GitHub.cli  then run  gh auth login  and restart the CMS. Or add the secrets by hand (see below).');
    if (!gh.loggedIn) throw httpError(400, 'The GitHub CLI is not signed in. Run  gh auth login  in a terminal, then try again.');
    const results = [];
    for (const [name, get] of Object.entries(SECRETS)) {
      const value = get(s) || '';
      const r = value ? await this.gh(['secret', 'set', name], { input: value, timeout: 30000 }) : await this.gh(['secret', 'delete', name], { timeout: 30000 });
      const ok = r.code === 0 || (!value && /not found|404/i.test(r.out));
      results.push({ name, ok, action: value ? 'set' : 'removed', error: ok ? null : r.out.trim().split('\n').pop() });
    }
    if (results.every(r => r.ok)) { s.secretsSentAt = new Date().toISOString(); s.secretsHash = this.secretsHash(s); await this.saveRaw(s); }
    return { results };
  }

  async lastRun() {
    const r = await this.gh(['run', 'list', '--workflow', 'social-posts.yml', '--limit', '1', '--json', 'status,conclusion,createdAt,url'], { timeout: 20000 });
    if (r.code !== 0) return null;
    try { return JSON.parse(r.out)[0] || null; } catch { return null; }
  }

  async workflowState() {
    const s = await this.load();
    const files = { workflow: path.join(this.siteDir, '.github/workflows/social-posts.yml'), script: path.join(this.siteDir, '.github/scripts/social.mjs') };
    const want = { workflow: workflowYaml(s.intervalMinutes), script: await fsp.readFile(this.senderFile, 'utf8') };
    const have = {};
    for (const k of Object.keys(files)) have[k] = await fsp.readFile(files[k], 'utf8').catch(() => null);
    return { installed: !!(have.workflow && have.script), upToDate: have.workflow === want.workflow && have.script === want.script, files, want };
  }
  async installWorkflow() {
    const st = await this.workflowState();
    for (const k of Object.keys(st.files)) {
      await fsp.mkdir(path.dirname(st.files[k]), { recursive: true });
      await fsp.writeFile(st.files[k], st.want[k], 'utf8');
    }
    return { files: Object.values(st.files).map(f => path.relative(this.siteDir, f).split(path.sep).join('/')) };
  }

  // ---------------------------------------------------------------- the queue branch (Git worktree)
  git(args, opts = {}) { return run('git', args, { cwd: this.dir, timeout: 90_000, ...opts }); }
  async ready() { return exists(path.join(this.dir, '.git')); }

  /** Creates <HugoDesk>/social-queue: from origin/social if it exists, else a new empty "social" branch. */
  async setup() {
    if (await this.ready()) return { ok: true, log: 'Already set up.' };
    let log = '';
    const site = { cwd: this.siteDir };
    const step = async (args, opts = site) => { const r = await this.git(args, opts); log += `$ git ${args.join(' ')}\n${r.out}`; return r; };
    await step(['worktree', 'prune']);
    const remote = await step(['ls-remote', '--exit-code', '--heads', 'origin', BRANCH]);
    if (remote.code === 0) {
      await step(['fetch', 'origin', `${BRANCH}:${BRANCH}`]);
      const add = await step(['worktree', 'add', this.dir, BRANCH]);
      if (add.code) throw httpError(500, 'Could not set up the queue folder:\n' + log);
      await step(['branch', `--set-upstream-to=origin/${BRANCH}`, BRANCH]);
      return { ok: true, log };
    }
    if (remote.code !== 2) throw httpError(502, 'Could not reach GitHub (git ls-remote failed). Check your internet connection and that you can push to the repository:\n' + log);
    const add = await step(['worktree', 'add', '--orphan', '-b', BRANCH, this.dir]);
    if (add.code) throw httpError(500, 'Could not create the social branch:\n' + log);
    await fsp.mkdir(path.join(this.dir, 'images'), { recursive: true });
    await fsp.writeFile(path.join(this.dir, 'README.md'), '# Social posts queue\n\nManaged by HugoDesk (Social). `queue.json` holds scheduled posts for X, Bluesky and LinkedIn;\n' +
      'the "Social posts" GitHub Actions workflow on the main branch sends them and writes `status.json`.\nThis branch is separate from the website: changes here do not deploy the site.\n', 'utf8');
    await writeJson(path.join(this.dir, 'queue.json'), { version: 1, posts: [] });
    await fsp.writeFile(path.join(this.dir, 'images', '.gitkeep'), '');
    await step(['add', '-A'], {});
    const c = await step(['commit', '-m', 'Social posts queue'], {});
    if (c.code) throw httpError(500, 'Could not create the first commit:\n' + log);
    const p = await step(['push', '-u', 'origin', BRANCH], {});
    if (p.code) throw httpError(502, 'The social branch was created on this PC but could not be pushed to GitHub. Use "Sync with GitHub" later.\n' + log);
    return { ok: true, log };
  }

  /** Commit local changes, take the workflow's results from GitHub, push. Never throws on a network problem. */
  async sync(message = 'Update social posts') {
    if (!(await this.ready())) return { ok: false, error: 'Not set up' };
    await this.git(['add', '-A']);
    if ((await this.git(['diff', '--cached', '--quiet'])).code === 1) await this.git(['commit', '-m', message]);
    const pull = await this.git(['pull', '--rebase', 'origin', BRANCH]);
    if (pull.code && !/couldn't find remote ref/i.test(pull.out)) {
      await this.git(['rebase', '--abort']);
      return { ok: false, error: 'Could not get the latest results from GitHub: ' + pull.out.trim().split('\n').slice(-2).join(' ') };
    }
    const push = await this.git(['push', '-u', 'origin', BRANCH]);
    if (push.code) return { ok: false, error: 'Saved on this PC, but not yet on GitHub: ' + push.out.trim().split('\n').slice(-2).join(' ') };
    return { ok: true };
  }
  async pending() {
    if (!(await this.ready())) return null;
    const r = await this.git(['rev-list', '--count', `origin/${BRANCH}..HEAD`]);
    return r.code ? null : Number(r.out.trim()) || 0;
  }

  // ---------------------------------------------------------------- posts
  async queue() { return readJson(path.join(this.dir, 'queue.json'), { version: 1, posts: [] }); }
  async statusOf() {
    const [gha, cms] = await Promise.all([readJson(path.join(this.dir, 'status.json'), { posts: {} }), readJson(path.join(this.dir, 'status-cms.json'), { posts: {} })]);
    return { gha: gha.posts || {}, cms: cms.posts || {} };
  }

  /** The queue with, per network: scheduled / sent / failed / skipped. */
  async list({ refresh = false } = {}) {
    if (!(await this.ready())) return { ready: false, posts: [] };
    let sync = null;
    if (refresh) sync = await this.serial(() => this.sync());
    const [q, st] = await Promise.all([this.queue(), this.statusOf()]);
    const posts = q.posts.map(p => {
      const nets = {};
      for (const [net, part] of Object.entries(p.networks || {})) {
        if (!part.enabled) continue;
        const a = st.cms[p.id]?.[net], b = st.gha[p.id]?.[net];
        const s = a?.ok ? a : b?.ok ? b : (b || a);
        nets[net] = { text: part.text, state: s?.ok ? 'sent' : s?.skipped ? 'skipped' : s?.error && (s.tries >= 3 || s.final) ? 'failed' : s?.error ? 'retrying' : 'scheduled',
          url: s?.url || null, error: s?.error || null, at: s?.at || null };
      }
      return { ...p, status: nets };
    }).sort((a, b) => b.scheduledAt.localeCompare(a.scheduledAt));
    return { ready: true, posts, sync, pending: await this.pending() };
  }

  async resolveImage(input, id) {
    if (!input) return null;
    const allowed = /\.(png|jpe?g|gif|webp)$/i;
    let src, bytes;
    const inside = (base, rel) => {
      const f = path.resolve(base, String(rel).replace(/^[/\\]+/, ''));
      if (!f.startsWith(base + path.sep)) throw httpError(400, 'Image outside the website folder');
      return f;
    };
    if (input.from === 'queue') return { file: input.file, alt: String(input.alt || '').slice(0, 1000) };
    if (input.from === 'content') src = inside(path.join(this.siteDir, 'content'), path.posix.join(path.posix.dirname(input.path), input.file));
    else if (input.from === 'static') src = inside(path.join(this.siteDir, 'static'), input.url);
    else if (input.from === 'upload') { bytes = Buffer.from(String(input.data || ''), 'base64'); src = input.name || 'upload.png'; }
    else throw httpError(400, 'Unknown image source');
    if (!allowed.test(src)) throw httpError(400, 'Use a PNG, JPEG, GIF or WebP image');
    bytes ??= await fsp.readFile(src).catch(() => { throw httpError(404, 'Image not found: ' + path.basename(src)); });
    if (bytes.length > 5 * 1048576) throw httpError(400, 'The image is larger than 5 MB, the limit on X');
    const file = `images/${id}${path.extname(src).toLowerCase()}`;
    await fsp.mkdir(path.join(this.dir, 'images'), { recursive: true });
    await fsp.writeFile(path.join(this.dir, file), bytes);
    return { file, alt: String(input.alt || '').slice(0, 1000) };
  }

  async savePost(input = {}) {
    if (!(await this.ready())) throw httpError(400, 'Set up the social queue first (Social → Accounts)');
    return this.serial(async () => {
      const q = await this.queue();
      const st = await this.statusOf();
      const old = input.id ? q.posts.find(p => p.id === input.id) : null;
      if (input.id && !old) throw httpError(404, 'This post is not in the queue any more');
      const id = old?.id || `${new Date().toISOString().slice(0, 10)}-${crypto.randomBytes(3).toString('hex')}`;
      const when = new Date(input.scheduledAt);
      if (isNaN(when)) throw httpError(400, 'Choose a date and time');
      const s = await this.load();
      const networks = {};
      for (const net of Object.keys(sender.NETWORKS)) {
        const part = input.networks?.[net];
        const sent = st.cms[id]?.[net]?.ok || st.gha[id]?.[net]?.ok;
        if (sent) { networks[net] = old.networks[net]; continue; } // already out: keep as it was
        if (!part?.enabled) continue;
        const text = String(part.text || '').replace(/\r\n/g, '\n').trim();
        if (!text) throw httpError(400, `${sender.NETWORKS[net]}: write some text`);
        const len = sender.textLength(net, text);
        if (len > sender.LIMITS[net]) throw httpError(400, `${sender.NETWORKS[net]}: ${len} characters, the limit is ${sender.LIMITS[net]}`);
        if (!sender.configured(s, net)) throw httpError(400, `${sender.NETWORKS[net]} is not connected yet (Social → Accounts)`);
        networks[net] = { enabled: true, text };
      }
      if (!Object.keys(networks).length) throw httpError(400, 'Choose at least one network');
      const link = input.link?.url ? { url: String(input.link.url).trim(), title: String(input.link.title || '').trim().slice(0, 300), description: String(input.link.description || '').trim().slice(0, 600) } : null;
      if (link && !/^https?:\/\//i.test(link.url)) throw httpError(400, 'The link must start with https://');
      const image = await this.resolveImage(input.image, id);
      if (old?.image?.file && old.image.file !== image?.file) await fsp.rm(path.join(this.dir, old.image.file), { force: true });
      const post = { id, createdAt: old?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString(), scheduledAt: when.toISOString(), networks };
      if (link) post.link = link;
      if (image) post.image = image;
      if (input.source) post.source = String(input.source);
      q.posts = [...q.posts.filter(p => p.id !== id), post];
      await writeJson(path.join(this.dir, 'queue.json'), q);
      const sync = await this.sync(old ? `Edit social post ${id}` : `Schedule social post ${id}`);
      return { post, sync };
    });
  }

  async deletePost(id) {
    return this.serial(async () => {
      const q = await this.queue();
      const p = q.posts.find(x => x.id === id);
      if (!p) throw httpError(404, 'Post not found');
      q.posts = q.posts.filter(x => x.id !== id);
      if (p.image?.file) await fsp.rm(path.join(this.dir, p.image.file), { force: true });
      await writeJson(path.join(this.dir, 'queue.json'), q);
      return { sync: await this.sync(`Remove social post ${id}`) };
    });
  }

  /** Sends the unsent parts of a post right away, from this PC. */
  async postNow(id) {
    return this.serial(async () => {
      await this.sync(); // first take the workflow's latest results, so nothing goes out twice
      const q = await this.queue();
      const p = q.posts.find(x => x.id === id);
      if (!p) throw httpError(404, 'Post not found');
      const st = await this.statusOf();
      const s = await this.load();
      const cmsFile = path.join(this.dir, 'status-cms.json');
      const cms = await readJson(cmsFile, { posts: {} });
      const results = {};
      for (const [net, part] of Object.entries(p.networks)) {
        if (!part.enabled || st.cms[id]?.[net]?.ok || st.gha[id]?.[net]?.ok) continue;
        const entry = (cms.posts[id] ??= {})[net] = { at: new Date().toISOString() };
        try {
          const r = await sender.send(net, s, { text: part.text, link: p.link, image: await sender.loadImage(this.dir, p.image) });
          Object.assign(entry, { ok: true, url: r.url, id: r.id });
          results[net] = { ok: true, url: r.url };
        } catch (e) {
          Object.assign(entry, { error: e.message, final: true });
          results[net] = { ok: false, error: e.message };
        }
        await writeJson(cmsFile, cms); // record right away
      }
      if (new Date(p.scheduledAt) > new Date()) { p.scheduledAt = new Date().toISOString(); await writeJson(path.join(this.dir, 'queue.json'), q); }
      return { results, sync: await this.sync(`Post now: social post ${id}`) };
    });
  }

  imagePath(rel) {
    const f = path.resolve(this.dir, String(rel).replace(/^[/\\]+/, ''));
    if (!f.startsWith(path.join(this.dir, 'images') + path.sep)) throw httpError(400, 'Not a queue image');
    return f;
  }

  /** Warnings for the CMS: LinkedIn sign-in about to expire, keys changed since they were sent to GitHub, … */
  async overview() {
    const [settings, wf, gh] = await Promise.all([this.publicSettings(), this.workflowState(), this.ghStatus()]);
    const warnings = [];
    if (settings.linkedin.expiresAt) {
      const days = Math.floor((new Date(settings.linkedin.expiresAt) - Date.now()) / DAY);
      if (days < 0) warnings.push('The LinkedIn sign-in has expired. Reconnect LinkedIn and send the keys to GitHub again.');
      else if (days <= 10) warnings.push(`The LinkedIn sign-in expires in ${days} day(s). Reconnect LinkedIn and send the keys to GitHub again.`);
    }
    if (settings.secretsOutdated) warnings.push('Account keys changed since they were last sent to GitHub. Send them again, or scheduled posts use the old keys.');
    if (!settings.secretsSentAt && Object.values(settings.configured).some(Boolean)) warnings.push('The account keys are not on GitHub yet, so the scheduled workflow cannot post. Use "Send keys to GitHub".');
    if (!wf.installed) warnings.push('The GitHub workflow is not installed yet: scheduled posts are not sent.');
    else if (!wf.upToDate) warnings.push('The GitHub workflow is out of date. Install it again and commit.');
    return { settings, workflow: { installed: wf.installed, upToDate: wf.upToDate }, gh, ready: await this.ready(), warnings,
      lastRun: gh.loggedIn ? await this.lastRun() : null, secretNames: Object.keys(SECRETS) };
  }
}

/** Runs a program; code -1 = timed out, -2 = program not found. */
function run(cmd, args, { cwd, input, timeout = 60_000 } = {}) {
  return new Promise(resolve => {
    let p;
    try { p = spawn(cmd, args, { cwd, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' } }); }
    catch (e) { return resolve({ code: -2, out: e.message }); }
    let out = '';
    const timer = setTimeout(() => { p.kill(); out += `\n(stopped after ${timeout / 1000} s without an answer)`; }, timeout);
    p.stdout.on('data', d => (out += d));
    p.stderr.on('data', d => (out += d));
    p.on('error', e => { clearTimeout(timer); resolve({ code: e.code === 'ENOENT' ? -2 : -1, out: out + e.message }); });
    p.on('close', code => { clearTimeout(timer); resolve({ code: code ?? -1, out }); });
    if (input != null) p.stdin.end(input); else p.stdin.end();
  });
}
