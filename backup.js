// Backup & restore of the whole website folder, to a local folder and/or Azure Blob Storage.
// A backup is one .zip with the site's files plus _backup.json (what is inside and when it was made).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import yazl from 'yazl';
import yauzl from 'yauzl';
import { BlobServiceClient, ContainerClient } from '@azure/storage-blob';

const MANIFEST = '_backup.json';
const NAME_RE = /^website-backup-[\w.-]+\.zip$/;
// Never part of a backup: Hugo's cache, build lock, dependencies, a stray CMS copy
const ALWAYS_SKIP = [/^resources\/_gen(\/|$)/, /^\.hugo_build\.lock$/, /(^|\/)node_modules(\/|$)/, /^cms(\/|$)/, /(^|\/)(Thumbs\.db|desktop\.ini|\.DS_Store)$/i];

const exists = p => fsp.access(p).then(() => true, () => false);
const toPosix = p => p.split(path.sep).join('/');
const stamp = (d = new Date()) => d.toISOString().replace(/[:]/g, '-').replace(/\..+$/, '');

// ------------------------------------------------------------------ settings (<HugoDesk>/backup-settings.json, outside the repository)
const DEFAULTS = {
  local: { folder: '' },
  azure: { mode: 'sas', sasUrl: '', connectionString: '', container: 'website-backups', prefix: '' },
  include: { git: false, public: false },
  keepLocal: 0, // 0 = keep all
};

export class BackupStore {
  constructor({ cmsDir, siteDir }) {
    this.cmsDir = cmsDir; this.siteDir = siteDir;
    this.file = path.join(cmsDir, 'backup-settings.json');
    // Settings kept elsewhere (HUGODESK_DATA): keep the backups inside that folder rather than next to it
    DEFAULTS.local.folder = process.env.HUGODESK_DATA ? path.join(cmsDir, 'website-backups') : path.join(path.dirname(cmsDir), 'website-backups');
  }

  async load() {
    let s = {};
    try { s = JSON.parse(await fsp.readFile(this.file, 'utf8')); } catch { /* first use */ }
    return {
      local: { ...DEFAULTS.local, ...s.local }, azure: { ...DEFAULTS.azure, ...s.azure },
      include: { ...DEFAULTS.include, ...s.include }, keepLocal: Number(s.keepLocal) || 0,
    };
  }

  /** Settings for the browser: secrets are never sent back, only whether one is saved. */
  async publicSettings() {
    const s = await this.load();
    const { sasUrl, connectionString, ...azure } = s.azure;
    return {
      ...s, azure: { ...azure, hasSasUrl: !!sasUrl, hasConnectionString: !!connectionString,
        // Show where it points without the secret part
        sasTarget: sasUrl ? sasUrl.split('?')[0] : '', account: (connectionString.match(/AccountName=([^;]+)/i) || [])[1] || '' },
    };
  }

  /** Save; an empty secret field means "keep the saved one", clearSecrets removes them. */
  async save(input = {}) {
    const s = await this.load();
    if (input.local?.folder != null) {
      const f = String(input.local.folder).trim();
      if (f && !path.isAbsolute(f)) throw httpError(400, 'Use a full folder path, e.g. D:\\Backups\\website');
      const resolved = f ? path.resolve(f) : DEFAULTS.local.folder;
      const site = path.resolve(this.siteDir);
      if (resolved === site || resolved.startsWith(site + path.sep)) throw httpError(400, 'The backup folder cannot be inside the website folder (it would end up in Git and in the next backup)');
      s.local.folder = resolved;
    }
    if (input.azure) {
      const a = input.azure;
      for (const k of ['mode', 'container', 'prefix']) if (a[k] != null) s.azure[k] = String(a[k]).trim();
      if (a.sasUrl) s.azure.sasUrl = String(a.sasUrl).trim();
      if (a.connectionString) s.azure.connectionString = String(a.connectionString).trim();
      if (a.clearSecrets) { s.azure.sasUrl = ''; s.azure.connectionString = ''; }
      s.azure.prefix = s.azure.prefix.replace(/^\/+|\/+$/g, '');
      if (s.azure.sasUrl && !/^https:\/\/[^/]+\.blob\.core\.windows\.net\/[^/?]+\?.*sig=/i.test(s.azure.sasUrl) && !/^https?:\/\/[^?]+\?.*sig=/i.test(s.azure.sasUrl))
        throw httpError(400, 'That does not look like a container SAS URL (https://<account>.blob.core.windows.net/<container>?sv=…&sig=…)');
    }
    if (input.include) s.include = { git: !!input.include.git, public: !!input.include.public };
    if (input.keepLocal != null) s.keepLocal = Math.max(0, Math.trunc(Number(input.keepLocal) || 0));
    await fsp.writeFile(this.file, JSON.stringify(s, null, 2), 'utf8');
    return this.publicSettings();
  }

  // ---------------------------------------------------------------- Azure
  async container() {
    const { azure } = await this.load();
    if (azure.mode === 'connection') {
      if (!azure.connectionString) throw httpError(400, 'No Azure connection string saved yet');
      if (!azure.container) throw httpError(400, 'Enter a container name');
      return BlobServiceClient.fromConnectionString(azure.connectionString).getContainerClient(azure.container);
    }
    if (!azure.sasUrl) throw httpError(400, 'No Azure container SAS URL saved yet');
    return new ContainerClient(azure.sasUrl);
  }
  async blobPrefix() { const { azure } = await this.load(); return azure.prefix ? azure.prefix + '/' : ''; }

  async testAzure() {
    const { azure } = await this.load();
    const c = await this.container();
    try {
      if (azure.mode === 'connection') await c.createIfNotExists();
      // Listing proves read + list rights; a tiny upload/delete proves write rights
      const it = c.listBlobsFlat({ prefix: await this.blobPrefix() }).byPage({ maxPageSize: 1 });
      await it.next();
      const probe = c.getBlockBlobClient(`${await this.blobPrefix()}.cms-write-test`);
      await probe.upload('ok', 2);
      await probe.deleteIfExists().catch(() => { /* no delete right: fine */ });
      return { ok: true, container: c.containerName, url: c.url.split('?')[0] };
    } catch (e) { throw azureError(e); }
  }

  async listAzure() {
    const c = await this.container();
    const prefix = await this.blobPrefix();
    const out = [];
    try {
      for await (const b of c.listBlobsFlat({ prefix, includeMetadata: true })) {
        const name = b.name.slice(prefix.length);
        if (!NAME_RE.test(name)) continue;
        out.push({ name, size: b.properties.contentLength, created: b.metadata?.created || b.properties.createdOn?.toISOString(), files: Number(b.metadata?.files) || null,
          includesGit: b.metadata?.includesgit === 'true', includesPublic: b.metadata?.includespublic === 'true', where: 'azure' });
      }
    } catch (e) { throw azureError(e); }
    return out.sort((a, b) => b.name.localeCompare(a.name));
  }

  async uploadAzure(file, manifest, onProgress) {
    const c = await this.container();
    const blob = c.getBlockBlobClient((await this.blobPrefix()) + path.basename(file));
    const size = (await fsp.stat(file)).size;
    try {
      await blob.uploadFile(file, {
        blobHTTPHeaders: { blobContentType: 'application/zip' },
        metadata: { created: manifest.created, files: String(manifest.files), includesgit: String(manifest.include.git), includespublic: String(manifest.include.public) },
        onProgress: p => onProgress?.(p.loadedBytes / size),
      });
    } catch (e) { throw azureError(e); }
    return blob.url.split('?')[0];
  }

  async downloadAzure(name, dest) {
    if (!NAME_RE.test(name)) throw httpError(400, 'Unknown backup');
    const c = await this.container();
    try { await c.getBlockBlobClient((await this.blobPrefix()) + name).downloadToFile(dest); }
    catch (e) { throw azureError(e); }
  }

  async deleteAzure(name) {
    if (!NAME_RE.test(name)) throw httpError(400, 'Unknown backup');
    const c = await this.container();
    try { await c.getBlockBlobClient((await this.blobPrefix()) + name).delete(); }
    catch (e) { throw azureError(e); }
  }

  // ---------------------------------------------------------------- local folder
  async localFolder() { return (await this.load()).local.folder; }

  async listLocal() {
    const dir = await this.localFolder();
    const out = [];
    for (const name of await fsp.readdir(dir).catch(() => [])) {
      if (!NAME_RE.test(name)) continue;
      const file = path.join(dir, name);
      const st = await fsp.stat(file);
      const m = await readManifest(file).catch(() => null);
      out.push({ name, size: st.size, created: m?.created || st.mtime.toISOString(), files: m?.files ?? null,
        includesGit: !!m?.include?.git, includesPublic: !!m?.include?.public, valid: !!m, where: 'local' });
    }
    return out.sort((a, b) => b.name.localeCompare(a.name));
  }

  async localPath(name) {
    if (!NAME_RE.test(name)) throw httpError(400, 'Unknown backup');
    const file = path.join(await this.localFolder(), name);
    if (!(await exists(file))) throw httpError(404, 'Backup not found: ' + name);
    return file;
  }

  /** Keep only the newest N automatic + manual backups in the local folder (0 = keep all). */
  async prune() {
    const { keepLocal } = await this.load();
    if (!keepLocal) return [];
    const list = (await this.listLocal()).filter(b => !/-before-restore\.zip$/.test(b.name));
    const old = list.slice(keepLocal);
    for (const b of old) await fsp.rm(path.join(await this.localFolder(), b.name), { force: true });
    return old.map(b => b.name);
  }
}

// ------------------------------------------------------------------ which files belong in a backup
/** Relative (posix) paths of the site's files, honouring include.git / include.public. */
export async function collectFiles(siteDir, include = {}) {
  const out = [];
  async function walk(dir) {
    for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, e.name);
      const rel = toPosix(path.relative(siteDir, full));
      if (ALWAYS_SKIP.some(r => r.test(rel))) continue;
      if (!include.git && (rel === '.git' || rel.startsWith('.git/'))) continue;
      if (!include.public && (rel === 'public' || rel.startsWith('public/'))) continue;
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) await walk(full);
      else if (e.isFile()) out.push(rel);
    }
  }
  await walk(siteDir);
  return out.sort();
}

// ------------------------------------------------------------------ zip
/** Write the site into a zip. Returns the manifest. */
export async function createZip(siteDir, dest, { include, title, reason = 'manual' }, onProgress) {
  const files = await collectFiles(siteDir, include);
  let bytes = 0;
  const zip = new yazl.ZipFile();
  for (const rel of files) {
    const st = await fsp.stat(path.join(siteDir, rel));
    bytes += st.size;
    // Already-compressed files are stored as-is (faster, no gain from deflate)
    const compress = !/\.(png|jpe?g|gif|webp|avif|zip|7z|gz|mp4|mp3|webm|woff2?|pack)$/i.test(rel);
    zip.addFile(path.join(siteDir, rel), rel, { mtime: st.mtime, mode: st.mode, compress });
  }
  const manifest = { format: 1, created: new Date().toISOString(), title, site: siteDir, reason, files: files.length, bytes, include: { git: !!include.git, public: !!include.public } };
  zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 2)), MANIFEST, { mtime: new Date() });
  zip.end();
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const tmp = dest + '.partial';
  let written = 0;
  zip.outputStream.on('data', c => { written += c.length; onProgress?.(Math.min(0.99, written / Math.max(bytes, 1))); });
  try {
    await pipeline(zip.outputStream, fs.createWriteStream(tmp));
    await fsp.rename(tmp, dest);
  } catch (e) { await fsp.rm(tmp, { force: true }); throw e; }
  return manifest;
}

export async function readManifest(zipFile) {
  const zf = await yauzl.openPromise(zipFile);
  try {
    for await (const entry of zf.eachEntry()) {
      if (entry.fileName !== MANIFEST) continue;
      const stream = await zf.openReadStreamPromise(entry);
      const chunks = [];
      for await (const c of stream) chunks.push(c);
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    }
  } finally { zf.close(); }
  throw new Error('Not a website backup (no ' + MANIFEST + ')');
}

/** Extract a backup into an empty folder. Entry names are checked so nothing lands outside it. */
async function extractZip(zipFile, dir, onProgress) {
  const zf = await yauzl.openPromise(zipFile, { autoClose: false });
  const total = zf.entryCount || 1;
  let n = 0;
  try {
    for await (const entry of zf.eachEntry()) {
      n++;
      if (entry.fileName === MANIFEST || /\/$/.test(entry.fileName)) continue;
      const dest = path.resolve(dir, entry.fileName);
      if (!dest.startsWith(path.resolve(dir) + path.sep)) throw new Error('Unsafe path in backup: ' + entry.fileName);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await pipeline(await zf.openReadStreamPromise(entry), fs.createWriteStream(dest));
      const mtime = entry.getLastModDate();
      await fsp.utimes(dest, mtime, mtime).catch(() => {});
      if (n % 20 === 0) onProgress?.(n / total);
    }
  } finally { zf.close(); }
}

// ------------------------------------------------------------------ restore
/**
 * Make the website match the backup. Current files covered by the backup are moved to
 * <trashDir>/<stamp>-before-restore/ first (so nothing is lost); .git / public are only touched
 * when the backup contains them and you ask for it.
 */
export async function restoreZip(zipFile, siteDir, { trashDir, workDir, restoreGit = false }, log) {
  const manifest = await readManifest(zipFile);
  const include = { git: manifest.include?.git && restoreGit, public: !!manifest.include?.public };
  const tmp = path.join(workDir, 'restore-' + stamp());
  await fsp.mkdir(tmp, { recursive: true });
  try {
    log({ line: `Unpacking ${path.basename(zipFile)} (${manifest.files} files from ${new Date(manifest.created).toLocaleString()})…` });
    await extractZip(zipFile, tmp, p => log({ progress: 0.1 + p * 0.5 }));
    if (manifest.include?.git && !restoreGit) await fsp.rm(path.join(tmp, '.git'), { recursive: true, force: true });

    // 1. move the current files away (only the ones a backup like this one covers)
    const current = await collectFiles(siteDir, include);
    const aside = path.join(trashDir, stamp() + '-before-restore');
    log({ line: `Moving ${current.length} current files to ${aside}` });
    for (const [i, rel] of current.entries()) {
      const dest = path.join(aside, rel);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await moveFile(path.join(siteDir, rel), dest);
      if (i % 50 === 0) log({ progress: 0.6 + (i / current.length) * 0.15 });
    }
    // 2. put the backup's files in place
    const restored = await collectFiles(tmp, { git: true, public: true });
    log({ line: `Restoring ${restored.length} files` });
    for (const [i, rel] of restored.entries()) {
      const dest = path.join(siteDir, rel);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await moveFile(path.join(tmp, rel), dest);
      if (i % 50 === 0) log({ progress: 0.75 + (i / restored.length) * 0.2 });
    }
    await removeEmptyDirs(siteDir, include);
    return { manifest, restored: restored.length, movedAside: current.length, aside };
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

async function moveFile(from, to) {
  try { await fsp.rename(from, to); }
  catch (e) {
    if (e.code !== 'EXDEV' && e.code !== 'EPERM') throw e;
    await fsp.copyFile(from, to); await fsp.rm(from, { force: true });
  }
}

/** Folders emptied by the restore (e.g. a post that did not exist in the backup) are removed. */
async function removeEmptyDirs(siteDir, include) {
  async function visit(dir) {
    let entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const rel = toPosix(path.relative(siteDir, path.join(dir, e.name)));
      if ((!include.git && rel === '.git') || (!include.public && rel === 'public') || rel === 'resources/_gen' || /(^|\/)node_modules$/.test(rel)) continue;
      await visit(path.join(dir, e.name));
    }
    entries = await fsp.readdir(dir).catch(() => ['x']);
    if (!entries.length && dir !== siteDir) await fsp.rmdir(dir).catch(() => {});
  }
  await visit(siteDir);
}

// ------------------------------------------------------------------ errors
function httpError(status, msg) { return Object.assign(new Error(msg), { status }); }
function azureError(e) {
  const code = e.code || e.details?.errorCode || '';
  const hints = {
    AuthenticationFailed: 'The SAS URL or key is wrong or has expired.',
    AuthorizationPermissionMismatch: 'The SAS token is missing a permission. It needs Read, Add, Create, Write, Delete and List.',
    AuthorizationFailure: 'Access was refused. Check the SAS permissions, or the storage account\'s firewall / network settings.',
    ContainerNotFound: 'The container does not exist. Create it in the Azure portal, or use a connection string (then the CMS creates it).',
    BlobNotFound: 'That backup is no longer in the container.',
    ENOTFOUND: 'The storage account address could not be found. Check the account name.',
  };
  return httpError(502, `Azure Storage: ${hints[code] || e.message}${code && !hints[code] ? ` (${code})` : ''}`);
}

export { stamp, NAME_RE };
