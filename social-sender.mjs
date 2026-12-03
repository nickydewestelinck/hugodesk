// Sends social posts to X, Bluesky and LinkedIn.
//
// Used in two places (the CMS copies this file into the website as .github/scripts/social.mjs):
//   - GitHub Actions (.github/workflows/social-posts.yml) runs  node social.mjs <queue folder>  on a schedule
//     and sends every post in queue.json whose time has come. Results go to status.json in the same folder.
//   - The local CMS imports it for "Post now" and "Test connection".
// No npm packages: only Node's built-in fetch and crypto (Node 20 or newer).
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const NETWORKS = { x: 'X', bluesky: 'Bluesky', linkedin: 'LinkedIn' };
export const LIMITS = { x: 280, bluesky: 300, linkedin: 3000 };
export const LINKEDIN_VERSION = '202609'; // LinkedIn API version (YYYYMM); each one works for about a year
const MAX_TRIES = 3;          // per network, one try per scheduled run
const MAX_LATE_HOURS = 24;    // a post more than this late is not sent automatically (e.g. the workflow was off)
const BLUESKY_MAX_IMAGE = 1_000_000;

class SendError extends Error { constructor(msg, { retry = true } = {}) { super(msg); this.retry = retry; } }

// ------------------------------------------------------------------ credentials
/** Credentials from environment variables (GitHub Actions secrets). */
export function credentialsFromEnv(env = process.env) {
  return {
    x: { apiKey: env.X_API_KEY, apiSecret: env.X_API_SECRET, accessToken: env.X_ACCESS_TOKEN, accessSecret: env.X_ACCESS_TOKEN_SECRET },
    bluesky: { handle: env.BLUESKY_HANDLE, appPassword: env.BLUESKY_APP_PASSWORD, service: env.BLUESKY_SERVICE },
    linkedin: { accessToken: env.LINKEDIN_ACCESS_TOKEN, author: env.LINKEDIN_AUTHOR, version: env.LINKEDIN_VERSION },
  };
}
export function configured(creds, net) {
  const c = creds?.[net] || {};
  if (net === 'x') return !!(c.apiKey && c.apiSecret && c.accessToken && c.accessSecret);
  if (net === 'bluesky') return !!(c.handle && c.appPassword);
  if (net === 'linkedin') return !!(c.accessToken && c.author);
  return false;
}

// ------------------------------------------------------------------ text helpers
const URL_RE = /https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'"]/g;
const graphemes = s => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)].length;
/** Length as each network counts it. X counts every link as 23 characters. */
export function textLength(net, text = '') {
  if (net === 'x') return [...text.replace(URL_RE, 'x'.repeat(23))].length;
  if (net === 'bluesky') return graphemes(text);
  return text.length;
}

/** Width and height of a PNG, JPEG, GIF or WebP file (null when unknown). */
export function imageSize(b) {
  try {
    if (b[0] === 0x89 && b[1] === 0x50) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    if (b[0] === 0x47 && b[1] === 0x49) return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
    if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
      const t = b.toString('ascii', 12, 16);
      if (t === 'VP8X') return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
      if (t === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
      if (t === 'VP8L') { const n = b.readUInt32LE(21); return { width: 1 + (n & 0x3fff), height: 1 + ((n >> 14) & 0x3fff) }; }
    }
    if (b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
        i += 2 + b.readUInt16BE(i + 2);
      }
    }
  } catch { /* unknown format */ }
  return null;
}
export const mimeOf = file => ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' })[path.extname(file).toLowerCase()];

async function readJson(res) { const t = await res.text(); try { return JSON.parse(t); } catch { return { raw: t }; } }

// ------------------------------------------------------------------ X (OAuth 1.0a user context)
const pct = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
function xAuth(method, url, c) {
  const oauth = {
    oauth_consumer_key: c.apiKey, oauth_nonce: crypto.randomBytes(16).toString('hex'), oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(Math.floor(Date.now() / 1000)), oauth_token: c.accessToken, oauth_version: '1.0',
  };
  const u = new URL(url);
  const params = [...u.searchParams, ...Object.entries(oauth)].map(([k, v]) => [pct(k), pct(v)]).sort((a, b) => a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1);
  const base = [method, pct(u.origin + u.pathname), pct(params.map(([k, v]) => `${k}=${v}`).join('&'))].join('&');
  oauth.oauth_signature = crypto.createHmac('sha1', `${pct(c.apiSecret)}&${pct(c.accessSecret)}`).update(base).digest('base64');
  return 'OAuth ' + Object.entries(oauth).map(([k, v]) => `${pct(k)}="${pct(v)}"`).join(', ');
}
function xError(res, j, what) {
  const detail = j.detail || j.title || j.errors?.[0]?.message || j.raw || res.statusText;
  if (res.status === 401) return new SendError(`X ${what}: the keys were not accepted (${detail}). Check the four X keys.`, { retry: false });
  if (res.status === 402) return new SendError(`X ${what}: your X API plan has no credits left for this (${detail}).`, { retry: false });
  if (res.status === 403) return new SendError(`X ${what}: not allowed (${detail}). The X app needs "Read and write" permission; regenerate the Access Token after changing it.`, { retry: false });
  if (res.status === 429) return new SendError(`X ${what}: rate limit reached, will try again on the next run.`);
  return new SendError(`X ${what}: ${res.status} ${detail}`);
}
async function xVerify(c) {
  const url = 'https://api.x.com/2/users/me';
  const res = await fetch(url, { headers: { Authorization: xAuth('GET', url, c) } });
  const j = await readJson(res);
  if (!res.ok) throw xError(res, j, 'sign-in');
  return { account: '@' + j.data.username };
}
async function xUpload(c, img) {
  // v2 media upload (multipart: the file parts are not part of the OAuth signature)
  const url = 'https://api.x.com/2/media/upload';
  const form = new FormData();
  form.append('media', new Blob([img.bytes], { type: img.mime }), img.name);
  form.append('media_category', 'tweet_image');
  const res = await fetch(url, { method: 'POST', headers: { Authorization: xAuth('POST', url, c) }, body: form });
  const j = await readJson(res);
  if (!res.ok) throw xError(res, j, 'image upload');
  const id = j.data?.id || j.media_id_string;
  if (img.alt) {
    const murl = 'https://api.x.com/2/media/metadata';
    await fetch(murl, { method: 'POST', headers: { Authorization: xAuth('POST', murl, c), 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, metadata: { alt_text: { text: img.alt.slice(0, 1000) } } }) }).catch(() => { /* alt text is optional */ });
  }
  return id;
}
async function sendX(c, { text, image }) {
  const body = { text };
  if (image) body.media = { media_ids: [await xUpload(c, image)] };
  const url = 'https://api.x.com/2/tweets';
  const res = await fetch(url, { method: 'POST', headers: { Authorization: xAuth('POST', url, c), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await readJson(res);
  if (!res.ok) throw xError(res, j, 'post');
  return { id: j.data.id, url: `https://x.com/i/web/status/${j.data.id}` };
}

// ------------------------------------------------------------------ Bluesky (AT Protocol)
async function bskySession(c) {
  const service = (c.service || 'https://bsky.social').replace(/\/$/, '');
  const res = await fetch(`${service}/xrpc/com.atproto.server.createSession`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: c.handle.replace(/^@/, '').trim(), password: c.appPassword.trim() }),
  });
  const j = await readJson(res);
  if (!res.ok) throw new SendError(`Bluesky sign-in failed: ${j.message || res.status}. Check the handle and app password.`, { retry: res.status >= 500 || res.status === 429 });
  return { service, jwt: j.accessJwt, did: j.did, handle: j.handle };
}
async function bskyVerify(c) { const s = await bskySession(c); return { account: '@' + s.handle }; }

/** Clickable links, #hashtags and @mentions need "facets" with UTF-8 byte positions. */
async function bskyFacets(s, text) {
  const bytes = i => Buffer.byteLength(text.slice(0, i));
  const facets = [];
  for (const m of text.matchAll(URL_RE))
    facets.push({ index: { byteStart: bytes(m.index), byteEnd: bytes(m.index + m[0].length) }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: m[0] }] });
  for (const m of text.matchAll(/(^|\s)(#([\p{L}\p{N}_]*[\p{L}_][\p{L}\p{N}_]*))/gu)) {
    const start = m.index + m[1].length;
    facets.push({ index: { byteStart: bytes(start), byteEnd: bytes(start + m[2].length) }, features: [{ $type: 'app.bsky.richtext.facet#tag', tag: m[3] }] });
  }
  for (const m of text.matchAll(/(^|\s)(@([a-z0-9-]+(?:\.[a-z0-9-]+)+))/gi)) {
    const r = await fetch(`${s.service}/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(m[3])}`).catch(() => null);
    const did = r?.ok ? (await r.json()).did : null;
    if (!did) continue;
    const start = m.index + m[1].length;
    facets.push({ index: { byteStart: bytes(start), byteEnd: bytes(start + m[2].length) }, features: [{ $type: 'app.bsky.richtext.facet#mention', did }] });
  }
  return facets;
}
async function bskyBlob(s, img) {
  if (img.bytes.length > BLUESKY_MAX_IMAGE)
    throw new SendError(`Bluesky: the image is ${Math.round(img.bytes.length / 1024)} KB; Bluesky allows at most ${Math.round(BLUESKY_MAX_IMAGE / 1024)} KB. Choose a smaller image (JPEG or WebP).`, { retry: false });
  const res = await fetch(`${s.service}/xrpc/com.atproto.repo.uploadBlob`, { method: 'POST', headers: { Authorization: `Bearer ${s.jwt}`, 'Content-Type': img.mime }, body: img.bytes });
  const j = await readJson(res);
  if (!res.ok) throw new SendError(`Bluesky image upload: ${j.message || res.status}`);
  return j.blob;
}
async function sendBluesky(c, { text, image, link }) {
  const s = await bskySession(c);
  const record = { $type: 'app.bsky.feed.post', text, createdAt: new Date().toISOString() };
  const facets = await bskyFacets(s, text);
  if (facets.length) record.facets = facets;
  if (link?.url) {
    // A link card; the image (if any) becomes its picture
    record.embed = { $type: 'app.bsky.embed.external', external: { uri: link.url, title: link.title || link.url, description: link.description || '' } };
    if (image) record.embed.external.thumb = await bskyBlob(s, image);
  } else if (image) {
    const one = { alt: image.alt || '', image: await bskyBlob(s, image) };
    if (image.width && image.height) one.aspectRatio = { width: image.width, height: image.height };
    record.embed = { $type: 'app.bsky.embed.images', images: [one] };
  }
  const res = await fetch(`${s.service}/xrpc/com.atproto.repo.createRecord`, {
    method: 'POST', headers: { Authorization: `Bearer ${s.jwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ repo: s.did, collection: 'app.bsky.feed.post', record }),
  });
  const j = await readJson(res);
  if (!res.ok) throw new SendError(`Bluesky post: ${j.message || res.status}`, { retry: res.status >= 500 || res.status === 429 });
  return { id: j.uri, url: `https://bsky.app/profile/${s.handle}/post/${j.uri.split('/').pop()}` };
}

// ------------------------------------------------------------------ LinkedIn (Posts API, member token with w_member_social)
const liHeaders = c => ({ Authorization: `Bearer ${c.accessToken}`, 'LinkedIn-Version': c.version || LINKEDIN_VERSION, 'X-Restli-Protocol-Version': '2.0.0' });
function liError(res, j, what) {
  const detail = j.message || j.raw || res.statusText;
  if (res.status === 401) return new SendError(`LinkedIn ${what}: the sign-in has expired. Reconnect LinkedIn in the CMS (Social → Accounts) and send the keys to GitHub again.`, { retry: false });
  if (res.status === 403) return new SendError(`LinkedIn ${what}: not allowed (${detail}). The LinkedIn app needs the "Share on LinkedIn" product.`, { retry: false });
  if (res.status === 426 || /version/i.test(detail)) return new SendError(`LinkedIn ${what}: the API version is not accepted any more (${detail}). Set a newer LINKEDIN_VERSION (YYYYMM) in Social → Accounts.`, { retry: false });
  return new SendError(`LinkedIn ${what}: ${res.status} ${detail}`, { retry: res.status >= 500 || res.status === 429 });
}
async function linkedinVerify(c) {
  const res = await fetch('https://api.linkedin.com/v2/userinfo', { headers: { Authorization: `Bearer ${c.accessToken}` } });
  const j = await readJson(res);
  if (!res.ok) throw liError(res, j, 'sign-in');
  return { account: j.name || j.sub, author: `urn:li:person:${j.sub}` };
}
/** LinkedIn "little text": these characters must be escaped, and #tags become hashtag elements. */
export function linkedinText(text) {
  return text.replace(/[\\|{}@[\]()<>#*_~]/g, '\\$&').replace(/(^|\s)\\#([\p{L}\p{N}_]+)/gu, '$1{hashtag|\\#|$2}');
}
async function linkedinImage(c, img) {
  const res = await fetch('https://api.linkedin.com/rest/images?action=initializeUpload', {
    method: 'POST', headers: { ...liHeaders(c), 'Content-Type': 'application/json' }, body: JSON.stringify({ initializeUploadRequest: { owner: c.author } }),
  });
  const j = await readJson(res);
  if (!res.ok) throw liError(res, j, 'image upload');
  const put = await fetch(j.value.uploadUrl, { method: 'PUT', headers: { Authorization: `Bearer ${c.accessToken}`, 'Content-Type': img.mime }, body: img.bytes });
  if (!put.ok) throw new SendError(`LinkedIn image upload: ${put.status} ${put.statusText}`);
  return j.value.image;
}
async function sendLinkedin(c, { text, image, link }) {
  const body = {
    author: c.author, commentary: linkedinText(text), visibility: 'PUBLIC', lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false,
    distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
  };
  const imageUrn = image ? await linkedinImage(c, image) : null;
  if (link?.url) {
    body.content = { article: { source: link.url, title: link.title || link.url, description: link.description || '' } };
    if (imageUrn) body.content.article.thumbnail = imageUrn;
  } else if (imageUrn) body.content = { media: { id: imageUrn, altText: image.alt || '' } };
  const res = await fetch('https://api.linkedin.com/rest/posts', { method: 'POST', headers: { ...liHeaders(c), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw liError(res, await readJson(res), 'post');
  const id = res.headers.get('x-restli-id');
  return { id, url: id ? `https://www.linkedin.com/feed/update/${id}/` : 'https://www.linkedin.com/in/me/recent-activity/all/' };
}

// ------------------------------------------------------------------ public API
export async function verify(net, creds) {
  if (!configured(creds, net) && !(net === 'linkedin' && creds?.linkedin?.accessToken)) throw new SendError(`${NETWORKS[net]} is not set up`, { retry: false });
  return { x: xVerify, bluesky: bskyVerify, linkedin: linkedinVerify }[net](creds[net]);
}

/** Sends one network's part of a post. post = { text, link?, image? { bytes, mime, name, alt, width, height } } */
export async function send(net, creds, post) {
  if (!configured(creds, net)) throw new SendError(`${NETWORKS[net]} is not set up`, { retry: false });
  const len = textLength(net, post.text);
  if (!post.text?.trim()) throw new SendError(`${NETWORKS[net]}: the text is empty`, { retry: false });
  if (len > LIMITS[net]) throw new SendError(`${NETWORKS[net]}: the text is ${len} characters; the limit is ${LIMITS[net]}`, { retry: false });
  return { x: sendX, bluesky: sendBluesky, linkedin: sendLinkedin }[net](creds[net], post);
}

export async function loadImage(queueDir, image) {
  if (!image?.file) return null;
  const file = path.join(queueDir, image.file);
  const bytes = await fs.readFile(file);
  return { bytes, mime: mimeOf(file) || 'image/jpeg', name: path.basename(file), alt: image.alt || '', ...(imageSize(bytes) || {}) };
}

const readJsonFile = async (f, fallback) => { try { return JSON.parse(await fs.readFile(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; } };

/** Sends every due, unsent part of the queue. Writes status.json after each network, so nothing is sent twice. */
export async function runQueue(dir, creds, { now = new Date(), log = console.log } = {}) {
  const queue = await readJsonFile(path.join(dir, 'queue.json'), { posts: [] });
  const statusFile = path.join(dir, 'status.json');
  const status = await readJsonFile(statusFile, { posts: {} });
  // Parts the CMS already sent with "Post now" (kept in a separate file so the two writers never conflict)
  const cms = (await readJsonFile(path.join(dir, 'status-cms.json'), { posts: {} })).posts;
  let sent = 0, failed = 0;
  const due = queue.posts.filter(p => p.scheduledAt && new Date(p.scheduledAt) <= now).sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  for (const post of due) {
    const st = status.posts[post.id] ??= {};
    for (const [net, part] of Object.entries(post.networks || {})) {
      if (!part?.enabled || !NETWORKS[net] || cms[post.id]?.[net]?.ok) continue;
      const s = st[net] ??= { tries: 0 };
      if (s.ok || s.tries >= MAX_TRIES || s.skipped) continue;
      if (!s.tries && now - new Date(post.scheduledAt) > MAX_LATE_HOURS * 3600_000) {
        Object.assign(s, { skipped: true, error: `Not sent: more than ${MAX_LATE_HOURS} hours late. Use "Post now" in the CMS to send it anyway.`, at: now.toISOString() });
        log(`- ${post.id} ${net}: skipped, too late`);
        await fs.writeFile(statusFile, JSON.stringify(status, null, 2) + '\n');
        continue;
      }
      try {
        const image = await loadImage(dir, post.image);
        const r = await send(net, creds, { text: part.text, link: post.link, image });
        Object.assign(s, { ok: true, url: r.url, id: r.id, at: new Date().toISOString(), error: undefined });
        sent++; log(`✓ ${post.id} ${net}: ${r.url}`);
      } catch (e) {
        s.tries++; s.error = e.message; s.at = new Date().toISOString();
        if (e.retry === false) s.tries = MAX_TRIES;
        failed++; log(`✗ ${post.id} ${net}: ${e.message}`);
      }
      await fs.writeFile(statusFile, JSON.stringify(status, null, 2) + '\n');
    }
  }
  log(`${due.length} due post(s); ${sent} sent, ${failed} failed.`);
  return { sent, failed };
}

// Run from GitHub Actions:  node social.mjs <queue folder>
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const dir = path.resolve(process.argv[2] || '.');
  runQueue(dir, credentialsFromEnv()).then(r => { process.exitCode = r.failed && !r.sent ? 1 : 0; }, e => { console.error(e); process.exitCode = 1; });
}
