// Analytics for HugoDesk.
//   - Live numbers from Google Analytics 4, read with the GA4 Data API and a Google service account.
//   - Older statistics imported from Google Analytics CSV exports (GA4, Universal Analytics).
// Both are kept in the CMS folder, never in the website or on GitHub:
//   <HugoDesk>/analytics-settings.json   GA4 property ID + service account key (secret)
//   <HugoDesk>/analytics-data.json       imported statistics
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export const KINDS = {
  daily: 'Views per day', pages: 'Posts & pages', sources: 'Referrers', countries: 'Countries', devices: 'Devices',
  browsers: 'Browsers', clicks: 'Outbound clicks', downloads: 'File downloads', searches: 'Search terms',
};
export const SOURCES = { ga4: 'Google Analytics 4', ua: 'Universal Analytics', other: 'Other' };
const LIST_KINDS = Object.keys(KINDS).filter(k => k !== 'daily');

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const GA_CACHE_MS = 10 * 60 * 1000;
const REALTIME_CACHE_MS = 20 * 1000; // the realtime screen refreshes every 30 seconds
const httpError = (status, msg) => Object.assign(new Error(msg), { status });
const localDay = (d = new Date()) => d.toLocaleDateString('sv-SE'); // YYYY-MM-DD in local time
const gaDay = s => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`; // 20240131 -> 2024-01-31
const sum = (rows, f = 'v') => rows.reduce((s, r) => s + (r[f] || 0), 0);
const overlaps = (a, b) => a.from <= b.to && b.from <= a.to;

// ------------------------------------------------------------------ URL matching (old WordPress URLs -> Hugo posts)
/** '/2020/08/27/Some-Post' or 'https://site/2020/08/27/some-post/?amp' -> '/2020/08/27/some-post/' */
export function normPath(u) {
  let s = String(u || '').trim();
  if (!s) return null;
  try { s = new URL(s, 'http://x').pathname; } catch { return null; }
  try { s = decodeURIComponent(s); } catch { /* keep as-is */ }
  s = s.toLowerCase().replace(/\/{2,}/g, '/').replace(/\/index\.html?$/, '/').replace(/\/amp\/?$/, '/');
  if (!/\.[a-z0-9]{2,5}$/.test(s) && !s.endsWith('/')) s += '/';
  return s;
}
const normTitle = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/&[a-z#0-9]+;/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

/** entries: [{ title, url, edit, aliases }] for every post and page. Returns row -> { key, label, url, edit }. */
export function makePageMatcher(entries) {
  const byPath = new Map(), bySlug = new Map(), byTitle = new Map();
  for (const e of entries) {
    byPath.set(normPath(e.url), e);
    for (const a of e.aliases || []) byPath.set(normPath(a), e);
    const slug = e.url.split('/').filter(Boolean).pop();
    if (slug && !bySlug.has(slug)) bySlug.set(slug, e);
    for (const t of [e.title, ...(e.titles || [])]) if (t && !byTitle.has(normTitle(t))) byTitle.set(normTitle(t), e);
  }
  // "Post title | Site name" (the <title> of most themes) -> "Post title"
  const titleLookup = t => byTitle.get(normTitle(t)) || byTitle.get(normTitle(String(t).replace(/\s+[|–—·-]\s+[^|–—·]*$/, '')));
  return row => {
    const raw = row.p || (/^(\/|https?:)/i.test(row.k || '') ? row.k : '');
    const p = raw ? normPath(raw) : null;
    let e = p && byPath.get(p);
    if (!e && p && p !== '/') e = bySlug.get(p.split('/').filter(Boolean).pop());
    if (!e && row.k && !raw) e = titleLookup(row.k);
    if (e) return { key: 'url:' + normPath(e.url), label: e.title, url: e.url, edit: e.edit };
    if (p === '/' || /^home ?page/i.test(row.k || '')) return { key: 'url:/', label: 'Home page', url: '/' };
    if (p) return { key: 'url:' + p, label: row.k && row.k !== raw ? row.k : p, url: p };
    return { key: 'title:' + normTitle(row.k), label: row.k };
  };
}

// ------------------------------------------------------------------ store
export class Analytics {
  constructor({ cmsDir }) {
    this.settingsFile = path.join(cmsDir, 'analytics-settings.json');
    this.dataFile = path.join(cmsDir, 'analytics-data.json');
    this.token = null;
    this.cache = new Map();
  }

  // ---------------------------------------------------------------- settings
  async settings() {
    try { return JSON.parse(await fsp.readFile(this.settingsFile, 'utf8')); } catch { return {}; }
  }

  /** For the browser: the private key is never sent back. */
  async publicSettings() {
    const s = await this.settings();
    return { propertyId: s.propertyId || '', hasKey: !!s.key, clientEmail: s.key?.client_email || '', projectId: s.key?.project_id || '' };
  }

  async saveSettings({ propertyId, keyJson, clearKey } = {}) {
    const s = await this.settings();
    if (propertyId != null) {
      const id = String(propertyId).trim().replace(/^properties\//, '');
      if (id && !/^\d{5,15}$/.test(id))
        throw httpError(400, 'The property ID is a number such as 412345678 (Google Analytics → Admin → Property details). It is not the G-… Measurement ID.');
      s.propertyId = id;
    }
    if (keyJson) {
      let k;
      try { k = typeof keyJson === 'string' ? JSON.parse(keyJson) : keyJson; } catch { throw httpError(400, 'The key file is not valid JSON'); }
      if (k?.type !== 'service_account' || !k.client_email || !k.private_key)
        throw httpError(400, 'This is not a service account key. Use the JSON file from Google Cloud → Service accounts → Keys → Add key → JSON.');
      s.key = { client_email: k.client_email, private_key: k.private_key, project_id: k.project_id || '' };
    }
    if (clearKey) delete s.key;
    await fsp.writeFile(this.settingsFile, JSON.stringify(s, null, 2), 'utf8');
    this.token = null;
    this.cache.clear();
    return this.publicSettings();
  }

  async connected() { const s = await this.settings(); return !!(s.propertyId && s.key); }

  // ---------------------------------------------------------------- Google Analytics 4 Data API
  /** OAuth access token for the service account (signed JWT, no Google library needed). */
  async accessToken(key) {
    if (this.token && this.token.email === key.client_email && this.token.expires > Date.now() + 60_000) return this.token.value;
    const now = Math.floor(Date.now() / 1000);
    const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
    const unsigned = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({
      iss: key.client_email, scope: 'https://www.googleapis.com/auth/analytics.readonly',
      aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
    });
    let signature;
    try { signature = crypto.createSign('RSA-SHA256').update(unsigned).sign(key.private_key).toString('base64url'); }
    catch { throw httpError(400, 'The saved service account key cannot be used (damaged private key). Upload the JSON key file again.'); }
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
    }).catch(e => { throw httpError(502, 'Could not reach Google: ' + e.message); });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw httpError(502, `Google sign-in failed: ${j.error_description || j.error || res.status}. The key may have been deleted in Google Cloud; create a new one.`);
    this.token = { email: key.client_email, value: j.access_token, expires: Date.now() + (j.expires_in || 3600) * 1000 };
    return this.token.value;
  }

  async runReport(body, method = 'runReport') {
    const s = await this.settings();
    if (!s.propertyId || !s.key) throw httpError(400, 'Google Analytics is not set up yet (Insights → Analytics settings)');
    const token = await this.accessToken(s.key);
    const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${s.propertyId}:${method}`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).catch(e => { throw httpError(502, 'Could not reach Google Analytics: ' + e.message); });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = j.error?.message || `${res.status} ${res.statusText}`;
      if (res.status === 403 && /has not been used|is disabled|SERVICE_DISABLED/i.test(msg))
        throw httpError(502, `The Google Analytics Data API is not enabled in Google Cloud project "${s.key.project_id}". Enable it under APIs & Services → Library, wait a minute and try again.`);
      if (res.status === 403)
        throw httpError(502, `No access to property ${s.propertyId}. In Google Analytics → Admin → Property access management, add ${s.key.client_email} as Viewer. (${msg})`);
      if (res.status === 404 || /not found/i.test(msg)) throw httpError(502, `Property ${s.propertyId} was not found. Check the property ID. (${msg})`);
      throw httpError(502, 'Google Analytics: ' + msg);
    }
    return (j.rows || []).map(r => ({ d: (r.dimensionValues || []).map(x => x.value), m: (r.metricValues || []).map(x => Number(x.value) || 0) }));
  }

  async cached(key, fn, force = false, ms = GA_CACHE_MS) {
    const hit = this.cache.get(key);
    if (!force && hit && hit.until > Date.now()) return hit.value;
    const value = await fn();
    this.cache.set(key, { value, until: Date.now() + ms });
    return value;
  }

  /** First day Google Analytics has data for (GA4 starts counting when the tag goes live). */
  firstDate(force = false) {
    return this.cached('first', async () => {
      const rows = await this.runReport({
        dateRanges: [{ startDate: '2015-08-14', endDate: 'today' }], dimensions: [{ name: 'date' }], metrics: [{ name: 'screenPageViews' }],
        orderBys: [{ dimension: { dimensionName: 'date' } }], limit: 1,
      });
      return rows[0] ? gaDay(rows[0].d[0]) : null;
    }, force);
  }

  async test() {
    this.cache.clear();
    const [first, last30] = await Promise.all([
      this.firstDate(true),
      this.runReport({ dateRanges: [{ startDate: '30daysAgo', endDate: 'today' }], metrics: [{ name: 'screenPageViews' }] }),
    ]);
    return { ok: true, firstDate: first, views30: last30[0]?.m[0] || 0 };
  }

  /** Every report for one date range. Missing optional reports (e.g. no outbound clicks) just come back empty. */
  gaData(start, end, force = false) {
    return this.cached(`data:${start}:${end}`, async () => {
      const q = (dims, metrics = ['screenPageViews', 'totalUsers'], extra = {}) => this.runReport({
        dateRanges: [{ startDate: start, endDate: end }], dimensions: dims.map(name => ({ name })), metrics: metrics.map(name => ({ name })),
        limit: 500, ...extra,
      });
      const byViews = { orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }] };
      const event = name => ({ dimensionFilter: { filter: { fieldName: 'eventName', stringFilter: { value: name } } }, orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }] });
      const totals = await q([], ['screenPageViews', 'totalUsers', 'sessions']); // fails loudly if access is broken
      const named = {
        daily: q(['date'], undefined, { limit: 10000 }),
        hourly: start === end ? q(['hour'], undefined, { limit: 24 }) : Promise.resolve([]),
        pages: q(['pagePath'], undefined, byViews),
        sources: q(['sessionSource'], ['screenPageViews'], byViews),
        countries: q(['country'], undefined, byViews),
        devices: q(['deviceCategory'], undefined, byViews),
        browsers: q(['browser'], undefined, byViews),
        clicks: q(['linkUrl'], ['eventCount'], event('click')),
        downloads: q(['fileName'], ['eventCount'], event('file_download')),
        searches: q(['searchTerm'], ['eventCount'], event('view_search_results')),
      };
      const keys = Object.keys(named);
      const settled = await Promise.allSettled(Object.values(named));
      const out = { totals: { v: totals[0]?.m[0] || 0, u: totals[0]?.m[1] || 0, s: totals[0]?.m[2] || 0 }, errors: {} };
      settled.forEach((r, i) => {
        const k = keys[i];
        if (r.status === 'rejected') { out[k] = []; out.errors[k] = r.reason.message; return; }
        out[k] = k === 'daily' ? r.value.map(x => ({ d: gaDay(x.d[0]), v: x.m[0], u: x.m[1] }))
          : k === 'hourly' ? r.value.map(x => ({ h: Number(x.d[0]), v: x.m[0], u: x.m[1] }))
          : r.value.filter(x => x.d[0] && x.d[0] !== '(not set)').map(x => ({ k: x.d[0], v: x.m[0], u: x.m[1] }));
      });
      return out;
    }, force);
  }

  // ---------------------------------------------------------------- imported statistics
  async loadImports() {
    try { return JSON.parse(await fsp.readFile(this.dataFile, 'utf8')).imports || []; }
    catch (e) {
      if (e.code === 'ENOENT') return [];
      throw httpError(500, `${this.dataFile} cannot be read: ${e.message}`);
    }
  }
  async saveImports(imports) {
    const tmp = this.dataFile + '.tmp';
    await fsp.writeFile(tmp, JSON.stringify({ version: 1, imports }), 'utf8');
    await fsp.rename(tmp, this.dataFile);
  }

  summary(i) {
    return { id: i.id, source: i.source, kind: i.kind, from: i.from, to: i.to, fileName: i.fileName, importedAt: i.importedAt,
      enabled: i.enabled !== false, rows: i.rows.length, views: sum(i.rows), dated: i.rows.some(r => r.d) };
  }

  /** Imports, with a warning when two counted files of the same report cover the same days (they would be added up). */
  async listImports() {
    const imports = await this.loadImports();
    return imports.map(i => ({
      ...this.summary(i),
      overlaps: i.enabled === false ? [] : imports.filter(o => o !== i && o.enabled !== false && o.kind === i.kind && overlaps(o, i)).map(o => o.fileName),
    })).sort((a, b) => b.from.localeCompare(a.from) || a.kind.localeCompare(b.kind));
  }

  async addImport(input = {}) {
    const { source, kind, fileName } = input;
    if (!SOURCES[source]) throw httpError(400, 'Unknown source');
    if (!KINDS[kind]) throw httpError(400, 'Unknown report type');
    if (!Array.isArray(input.rows) || !input.rows.length) throw httpError(400, 'The file has no rows with numbers to import');
    const int = x => Math.max(0, Math.round(Number(x) || 0));
    const rows = [];
    for (const r of input.rows) {
      const row = { v: int(r.v) };
      if (r.u != null && r.u !== '') row.u = int(r.u);
      if (r.d != null) { if (!DAY.test(r.d)) continue; row.d = r.d; }
      if (r.k) row.k = String(r.k).trim().slice(0, 500);
      if (r.p) row.p = String(r.p).trim().slice(0, 1000);
      if (kind === 'daily' && !row.d) continue;
      if (kind !== 'daily' && !row.k && !row.p) continue;
      if (!row.v && !row.u) continue;
      rows.push(row);
    }
    if (!rows.length) throw httpError(400, 'No usable rows: check that the right columns are chosen');
    const dates = rows.filter(r => r.d).map(r => r.d).sort();
    let from = input.from, to = input.to;
    if (dates.length) { from = dates[0]; to = dates[dates.length - 1]; }
    if (!DAY.test(from || '') || !DAY.test(to || '')) throw httpError(400, 'Enter the period this file covers (from and to dates)');
    if (from > to) throw httpError(400, 'The "from" date is after the "to" date');
    if (dates.length && dates.length !== rows.length) throw httpError(400, 'Some rows have a date and others do not; choose the date column again');
    const imp = { id: crypto.randomUUID(), source, kind, from, to, fileName: String(fileName || 'import.csv').slice(0, 200),
      importedAt: new Date().toISOString(), enabled: true, rows };
    const imports = await this.loadImports();
    imports.push(imp);
    await this.saveImports(imports);
    return this.summary(imp);
  }

  async updateImport(id, { enabled }) {
    const imports = await this.loadImports();
    const imp = imports.find(i => i.id === id);
    if (!imp) throw httpError(404, 'Import not found');
    imp.enabled = !!enabled;
    await this.saveImports(imports);
    return this.summary(imp);
  }

  async deleteImport(id) {
    const imports = await this.loadImports();
    const left = imports.filter(i => i.id !== id);
    if (left.length === imports.length) throw httpError(404, 'Import not found');
    await this.saveImports(left);
  }

  // ---------------------------------------------------------------- combined report
  /**
   * Google Analytics + imported files for one period. Imported numbers only count for days before Google Analytics
   * started (so nothing is counted twice). Files without daily dates only count when their whole period fits.
   */
  /**
   * Who is on the site right now: the GA4 realtime report (last 30 minutes, updated within seconds).
   * It has no page paths or traffic sources, only page titles, places and devices.
   */
  async realtime(matchPage, force = false) {
    if (!(await this.connected())) throw httpError(400, 'Google Analytics is not set up yet (Insights → Analytics settings)');
    return this.cached('realtime', async () => {
      const q = (dims, metrics, extra = {}) => this.runReport({
        dimensions: dims.map(name => ({ name })), metrics: metrics.map(name => ({ name })), limit: 250, ...extra,
      }, 'runRealtimeReport');
      const [totals, last5, minutes] = await Promise.all([
        q([], ['activeUsers', 'screenPageViews']),
        q([], ['activeUsers'], { minuteRanges: [{ startMinutesAgo: 4, endMinutesAgo: 0 }] }),
        q(['minutesAgo'], ['activeUsers', 'screenPageViews']),
      ]);
      const named = {
        pages: q(['unifiedScreenName'], ['activeUsers', 'screenPageViews'], { orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }] }),
        countries: q(['country'], ['activeUsers'], { orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }] }),
        cities: q(['city'], ['activeUsers'], { orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }] }),
        devices: q(['deviceCategory'], ['activeUsers'], { orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }] }),
      };
      const keys = Object.keys(named);
      const settled = await Promise.allSettled(Object.values(named));
      const out = {
        at: new Date().toISOString(),
        totals: { users: totals[0]?.m[0] || 0, views: totals[0]?.m[1] || 0, users5: last5[0]?.m[0] || 0 },
        // index 0 = this minute … 29 = 29 minutes ago
        minutes: Array.from({ length: 30 }, (_, i) => { const r = minutes.find(x => Number(x.d[0]) === i); return { ago: i, u: r?.m[0] || 0, v: r?.m[1] || 0 }; }),
        errors: {},
      };
      settled.forEach((r, i) => {
        const k = keys[i];
        if (r.status === 'rejected') { out[k] = []; out.errors[k] = r.reason.message; return; }
        const rows = r.value.filter(x => x.d[0] && x.d[0] !== '(not set)');
        if (k !== 'pages') {
          out[k] = rows.map(x => ({ label: k === 'devices' ? x.d[0].charAt(0).toUpperCase() + x.d[0].slice(1) : x.d[0], v: x.m[0] }));
          return;
        }
        // Page titles -> posts in the site (several titles can belong to one page, e.g. after a rename)
        const merged = new Map();
        for (const x of rows) {
          const m = matchPage({ k: x.d[0] });
          const p = merged.get(m.key) || { label: m.url ? m.label : x.d[0], url: m.url, edit: m.edit, v: 0, views: 0 };
          p.v += x.m[0]; p.views += x.m[1];
          merged.set(m.key, p);
        }
        out.pages = [...merged.values()].sort((a, b) => b.v - a.v);
      });
      return out;
    }, force, REALTIME_CACHE_MS);
  }

  /** Views and visitors per day for the last n days (today included), oldest first: one small request. */
  async lastDays(n = 7, force = false) {
    n = Math.min(Math.max(Math.round(n) || 7, 2), 31);
    if (!(await this.connected())) return [];
    const today = localDay();
    return this.cached(`days:${n}:${today}`, async () => {
      const rows = await this.runReport({
        dateRanges: [{ startDate: `${n - 1}daysAgo`, endDate: 'today' }],
        dimensions: [{ name: 'date' }], metrics: [{ name: 'screenPageViews' }, { name: 'totalUsers' }],
      });
      const byDay = new Map(rows.map(r => [gaDay(r.d[0]), r]));
      return Array.from({ length: n }, (_, i) => {
        const d = new Date(); d.setDate(d.getDate() - (n - 1 - i));
        const day = localDay(d), r = byDay.get(day);
        return { d: day, v: r?.m[0] || 0, u: r?.m[1] || 0 };
      });
    }, force);
  }

  async report({ start, end, refresh = false }, matchPage) {
    const imports = (await this.loadImports()).filter(i => i.enabled !== false);
    const today = localDay();
    end = DAY.test(end || '') && end < today ? end : today;
    const ga = { connected: await this.connected(), from: null, error: null, errors: {} };
    let gd = null;
    if (ga.connected) {
      try { ga.from = await this.firstDate(refresh); } catch (e) { ga.error = e.message; }
    }
    const earliest = [ga.from, ...imports.map(i => i.from)].filter(Boolean).sort()[0] || today;
    if (!DAY.test(start || '')) start = earliest;
    if (ga.from && !ga.error) {
      const gs = start > ga.from ? start : ga.from;
      if (gs <= end) {
        try { gd = await this.gaData(gs, end, refresh); ga.errors = gd.errors; } catch (e) { ga.error = e.message; }
      }
    }
    const cutoff = ga.from; // imported data counts for the days before this one

    const used = [], skipped = [], notes = [];
    for (const imp of imports) {
      const period = { from: imp.from, to: imp.to };
      if (!overlaps(period, { from: start, to: end })) continue;
      const info = { fileName: imp.fileName, kind: imp.kind, source: imp.source, from: imp.from, to: imp.to };
      if (imp.rows.some(r => r.d)) {
        const rows = imp.rows.filter(r => r.d >= start && r.d <= end && (!cutoff || r.d < cutoff));
        if (rows.length) used.push({ imp, rows, from: rows.reduce((m, r) => r.d < m ? r.d : m, rows[0].d), to: rows.reduce((m, r) => r.d > m ? r.d : m, rows[0].d) });
        else if (cutoff && imp.from >= cutoff) skipped.push({ ...info, reason: `Google Analytics already counts these days (from ${cutoff})` });
        continue;
      }
      if (cutoff && imp.to >= cutoff) skipped.push({ ...info, reason: `it reaches into ${cutoff} or later, which Google Analytics already counts` });
      else if (imp.from < start || imp.to > end) skipped.push({ ...info, reason: 'it covers a longer period than the one selected, and has no day-by-day numbers' });
      else used.push({ imp, rows: imp.rows, from: imp.from, to: imp.to });
    }

    // Totals: GA4 totals + imported daily figures + imported page totals for periods no daily file covers
    const dailyUsed = used.filter(u => u.imp.kind === 'daily');
    let impViews = sum(dailyUsed.flatMap(u => u.rows)), impVisitors = sum(dailyUsed.flatMap(u => u.rows), 'u');
    let undatedViews = 0;
    const datedPageRows = [];
    for (const u of used.filter(x => x.imp.kind === 'pages')) {
      if (dailyUsed.some(d => overlaps(d, u))) continue;
      impViews += sum(u.rows);
      if (!u.rows.some(r => r.d)) undatedViews += sum(u.rows);
      else datedPageRows.push(...u.rows);
    }

    // Chart: views per day
    const days = new Map();
    const addDay = (d, v, u) => { const x = days.get(d) || { d, v: 0, u: 0 }; x.v += v; x.u += u || 0; days.set(d, x); };
    for (const r of gd?.daily || []) addDay(r.d, r.v, r.u);
    for (const r of dailyUsed.flatMap(u => u.rows)) addDay(r.d, r.v, r.u);
    for (const r of datedPageRows) addDay(r.d, r.v, 0);
    if (undatedViews) notes.push(`${undatedViews.toLocaleString('en')} imported views have no dates (the export holds totals for a period), so they are in the totals and tables but not in the chart.`);

    // Ranked lists
    const lists = {};
    for (const kind of LIST_KINDS) {
      const merged = new Map();
      const add = (row, from) => {
        let key, label, extra = {};
        if (kind === 'pages') { const m = matchPage(row); key = m.key; label = m.label; extra = { url: m.url, edit: m.edit }; }
        else {
          label = String(row.k || '').trim();
          if (kind === 'sources') label = label.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');
          if (kind === 'devices') label = label.charAt(0).toUpperCase() + label.slice(1);
          key = label.toLowerCase();
        }
        if (!key) return;
        const x = merged.get(key) || { label, v: 0, u: 0, ga: 0, imported: 0, ...extra };
        x.v += row.v || 0; x.u += row.u || 0; x[from] += row.v || 0;
        merged.set(key, x);
      };
      for (const r of gd?.[kind] || []) add(r, 'ga');
      for (const u of used.filter(x => x.imp.kind === kind)) for (const r of u.rows) add(r, 'imported');
      lists[kind] = [...merged.values()].sort((a, b) => b.v - a.v).slice(0, 500);
    }

    return {
      start, end, earliest, ga,
      totals: {
        views: (gd?.totals.v || 0) + impViews, visitors: (gd?.totals.u || 0) + impVisitors, sessions: gd?.totals.s || 0,
        gaViews: gd?.totals.v || 0, importedViews: impViews, visitorsPartial: impViews > 0 && impVisitors === 0 && !!gd,
      },
      series: [...days.values()].sort((a, b) => a.d.localeCompare(b.d)),
      // One day: views per hour (Google Analytics only; imported files have no hours)
      hourly: start === end && gd ? Array.from({ length: 24 }, (_, h) => gd.hourly.find(x => x.h === h) || { h, v: 0, u: 0 }) : null,
      today,
      lists, notes, skipped,
      importsUsed: used.map(u => u.imp.fileName),
      importsTotal: imports.length,
    };
  }
}
