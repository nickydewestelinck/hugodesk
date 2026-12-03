// Adding a Hugo theme to the site's themes/ folder (Theme screen → Add a theme), from:
//   - a Git link (GitHub, GitLab, …): cloned, or added as a Git submodule when the site is a Git repository
//     (the way Hugo's own docs add themes). Without Git, GitHub links are downloaded as a ZIP instead.
//   - a ZIP file: a link to one, or one uploaded from this PC
//   - a folder on this PC: copied (without its .git folder)
// The theme ends up in themes/<name>; nothing else in the site is changed (activating it is a separate step).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';

export const THEME_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MAX_ZIP = 200 * 1024 * 1024;
const CONFIG_NAMES = ['hugo.toml', 'hugo.yaml', 'hugo.yml', 'hugo.json', 'config.toml', 'config.yaml', 'config.yml', 'config.json'];

const fail = (status, msg) => Object.assign(new Error(msg), { status });
const exists = p => fsp.access(p).then(() => true, () => false);

/** A folder name for the theme from a link or path: https://github.com/adityatelange/hugo-PaperMod.git → hugo-PaperMod */
export function themeNameFrom(source) {
  let s = String(source || '').trim().replace(/[?#].*$/, '').replace(/[\\/]+$/, '');
  // GitHub archive links: …/repo/archive/refs/heads/main.zip → repo
  const gh = s.match(/github\.com\/[^/]+\/([^/]+)\/(?:archive|zipball)\b/i);
  if (gh) s = gh[1];
  s = s.split(/[\\/:]/).pop() || '';
  s = s.replace(/\.(git|zip)$/i, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 64);
  return s;
}

/** Does this folder look like a Hugo theme? (the same test the Theme screen uses) */
export async function looksLikeTheme(dir) {
  if (await exists(path.join(dir, 'theme.toml')) || await exists(path.join(dir, 'layouts'))) return true;
  for (const n of CONFIG_NAMES) if (await exists(path.join(dir, n))) return true;
  return false;
}

/**
 * Why a folder is not a theme, in words: and when it holds themes, modules or starter sites further down (a monorepo
 * like HugoBlox kit), which ones, because those are used as Hugo Modules and not by copying them into themes/.
 */
export async function notAThemeMessage(dir) {
  const found = [];
  const walk = async (d, depth, rel) => {
    for (const e of await fsp.readdir(d, { withFileTypes: true }).catch(() => [])) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'exampleSite') continue;
      const sub = path.join(d, e.name), r = rel ? `${rel}/${e.name}` : e.name;
      if (await exists(path.join(sub, 'theme.toml')) || await exists(path.join(sub, 'go.mod'))) found.push(r);
      else if (depth > 1) await walk(sub, depth - 1, r);
    }
  };
  await walk(dir, 2, '');
  const base = 'This is not a Hugo theme: there is no theme.toml, layouts/ folder or Hugo config at the top of it.';
  if (!found.length) return base + ' Check the link: it should point to the theme itself.';
  const list = found.slice(0, 6).join(', ') + (found.length > 6 ? `, and ${found.length - 6} more` : '');
  return `${base} It contains Hugo modules or starter sites (${list}). Projects like this are used as Hugo Modules ` +
    '(module.imports in the config, which needs Go) or as a starter for a new site, not as a folder in themes/. See its README.';
}

/** Undo `git submodule add` for themes/<name>: the folder, its .gitmodules entry and Git's copy in .git/modules. */
async function removeSubmodule(siteDir, name, run) {
  const rel = `themes/${name}`;
  await run('git', ['submodule', 'deinit', '-f', '--', rel], { cwd: siteDir });
  await run('git', ['rm', '-f', '-q', '--', rel], { cwd: siteDir });
  await fsp.rm(path.join(siteDir, '.git', 'modules', 'themes', name), { recursive: true, force: true }).catch(() => {});
  await fsp.rm(path.join(siteDir, rel), { recursive: true, force: true }).catch(() => {});
  // .gitmodules left empty: remove it (git rm already took the entry out)
  const gm = path.join(siteDir, '.gitmodules');
  if (!(await fsp.readFile(gm, 'utf8').catch(() => 'x')).trim()) { await run('git', ['rm', '-f', '-q', '--', '.gitmodules'], { cwd: siteDir }); await fsp.rm(gm, { force: true }); }
}

/**
 * Remove themes/<name> (not the active theme): a Git submodule is removed the Git way, a plain folder goes to the
 * trash (trashDir/<stamp>/themes/<name>). Returns { name, how }.
 */
export async function removeTheme({ siteDir, trashDir, name }, run) {
  if (!THEME_NAME_RE.test(String(name || ''))) throw fail(400, 'Unknown theme folder');
  const dir = path.join(siteDir, 'themes', name);
  if (!(await exists(dir))) throw fail(404, `There is no folder themes/${name}`);
  const gm = await fsp.readFile(path.join(siteDir, '.gitmodules'), 'utf8').catch(() => '');
  const isSubmodule = gm.split('\n').some(l => l.replace(/\s+/g, '') === `path=themes/${name}`);
  if (isSubmodule) {
    await removeSubmodule(siteDir, name, run);
    return { name, how: 'submodule' };
  }
  const dest = path.join(trashDir, new Date().toISOString().replace(/[:.]/g, '-'), 'themes', name);
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await fsp.cp(dir, dest, { recursive: true });
  await fsp.rm(dir, { recursive: true, force: true });
  return { name, how: 'trash', trash: dest };
}

/** Things worth knowing about a freshly added theme: example settings, minimum Hugo version. */
async function notesFor(dir) {
  const notes = [];
  if (await exists(path.join(dir, 'exampleSite'))) notes.push('The theme has an exampleSite/ folder: its config shows the settings the theme expects (menus, params…).');
  try {
    const t = await fsp.readFile(path.join(dir, 'theme.toml'), 'utf8');
    const min = t.match(/^\s*min_version\s*=\s*["']?([\d.]+)/m)?.[1];
    if (min) notes.push(`The theme needs Hugo ${min} or newer.`);
  } catch { /* no theme.toml */ }
  try { await fsp.access(path.join(dir, 'package.json')); notes.push('The theme has a package.json: it may need "npm install" in the theme folder before Hugo can build it (see its README).'); } catch { /* none */ }
  return notes;
}

/** Copy a folder, leaving out version-control and package folders. */
async function copyTree(from, to) {
  await fsp.cp(from, to, { recursive: true, errorOnExist: true, force: false, filter: src => !/[\\/](\.git|node_modules)$/.test(src) });
}

/** Unpack a ZIP into an empty folder (entry names are checked so nothing lands outside it). Returns the theme's root. */
async function unzipTheme(zipFile, dir) {
  const zf = await yauzl.openPromise(zipFile, { autoClose: false }).catch(() => { throw fail(400, 'This is not a ZIP file.'); });
  try {
    for await (const entry of zf.eachEntry()) {
      const name = entry.fileName.replace(/\\/g, '/');
      if (name.endsWith('/') || /(^|\/)(__MACOSX|\.git)(\/|$)/.test(name)) continue;
      const dest = path.resolve(dir, name);
      if (!dest.startsWith(path.resolve(dir) + path.sep)) throw fail(400, 'The ZIP contains an unsafe path: ' + name);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await pipeline(await zf.openReadStreamPromise(entry), fs.createWriteStream(dest));
    }
  } finally { zf.close(); }
  // Most ZIPs (GitHub's included) hold one folder with the theme in it
  const top = (await fsp.readdir(dir, { withFileTypes: true })).filter(d => !d.name.startsWith('.'));
  return top.length === 1 && top[0].isDirectory() ? path.join(dir, top[0].name) : dir;
}

async function download(url, file) {
  const res = await fetch(url, { redirect: 'follow' }).catch(e => { throw fail(502, `Could not download ${url}: ${e.message}`); });
  if (!res.ok) throw fail(502, `Could not download ${url}: ${res.status} ${res.statusText}`);
  if (Number(res.headers.get('content-length')) > MAX_ZIP) throw fail(413, 'The ZIP file is larger than 200 MB.');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_ZIP) throw fail(413, 'The ZIP file is larger than 200 MB.');
  await fsp.writeFile(file, buf);
}

/** https://github.com/owner/repo(.git) → the ZIP of its default branch */
const githubZip = url => {
  const m = String(url).match(/^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i);
  return m ? `https://github.com/${m[1]}/${m[2]}/archive/HEAD.zip` : null;
};

/**
 * Add a theme. opts: { siteDir, workDir, name, source: 'git' | 'zip' | 'folder', url, folder, zip (Buffer), submodule }
 * run(cmd, args, { cwd }) → { code, out } runs a program (git). Returns { name, how, notes }.
 */
export async function addTheme(opts, run) {
  const { siteDir, workDir, source } = opts;
  const name = String(opts.name || '').trim();
  if (!THEME_NAME_RE.test(name)) throw fail(400, 'Give the theme a folder name: letters, digits, dots, dashes or underscores (e.g. PaperMod).');
  const themesDir = path.join(siteDir, 'themes'), dest = path.join(themesDir, name);
  if (await exists(dest)) throw fail(409, `There is already a folder themes/${name}. Choose another name.`);
  await fsp.mkdir(themesDir, { recursive: true });
  const work = path.join(workDir, `theme-${Date.now()}`);
  await fsp.mkdir(work, { recursive: true });

  // Move a prepared theme folder into themes/<name> (copy + remove: the work folder may be on another drive)
  const place = async root => {
    if (!(await looksLikeTheme(root))) throw fail(422, await notAThemeMessage(root));
    await copyTree(root, dest);
  };
  try {
    if (source === 'git') {
      const url = String(opts.url || '').trim();
      if (!/^https:\/\/[^\s]+$/i.test(url)) throw fail(400, 'Use the https:// link of the theme\'s repository (e.g. https://github.com/adityatelange/hugo-PaperMod).');
      if (opts.submodule) {
        const r = await run('git', ['submodule', 'add', '--depth', '1', url, `themes/${name}`], { cwd: siteDir });
        if (r.code === -1) throw fail(500, 'Git was not found. Install Git, or untick "Add as a Git submodule" to download the theme instead.');
        if (r.code !== 0) { await fsp.rm(dest, { recursive: true, force: true }); throw fail(502, 'git submodule add failed: ' + r.out.trim().split('\n').slice(-3).join(' ')); }
        if (!(await looksLikeTheme(dest))) {
          const why = await notAThemeMessage(dest);
          await removeSubmodule(siteDir, name, run); // nothing is left behind
          throw fail(422, why);
        }
        return { name, how: 'submodule', notes: ['Added as a Git submodule: commit it together with .gitmodules. Hosts that build your site need submodules switched on (most do this by default).', ...await notesFor(dest)] };
      }
      const clone = path.join(work, 'clone');
      const r = await run('git', ['clone', '--depth', '1', url, clone], { cwd: work });
      if (r.code === -1) {
        // No Git on this PC: GitHub serves every repository as a ZIP as well
        const zipUrl = githubZip(url);
        if (!zipUrl) throw fail(500, 'Git was not found. Install Git, or download the theme as a ZIP and add it with "ZIP file".');
        const file = path.join(work, 'theme.zip');
        await download(zipUrl, file);
        await place(await unzipTheme(file, path.join(work, 'unzipped')));
        return { name, how: 'download', notes: await notesFor(dest) };
      }
      if (r.code !== 0) throw fail(502, 'git clone failed: ' + r.out.trim().split('\n').slice(-3).join(' '));
      await place(clone); // without .git: the theme's files become part of your site
      return { name, how: 'copy', notes: await notesFor(dest) };
    }
    if (source === 'zip') {
      const file = path.join(work, 'theme.zip');
      if (opts.zip) await fsp.writeFile(file, opts.zip);
      else {
        const url = String(opts.url || '').trim();
        if (!/^https?:\/\/[^\s]+$/i.test(url)) throw fail(400, 'Paste a link to a ZIP file, or choose a ZIP file on this PC.');
        await download(githubZip(url) || url, file);
      }
      await place(await unzipTheme(file, path.join(work, 'unzipped')));
      return { name, how: 'zip', notes: await notesFor(dest) };
    }
    if (source === 'folder') {
      const from = path.resolve(String(opts.folder || ''));
      if (!opts.folder || !(await fsp.stat(from).then(s => s.isDirectory(), () => false))) throw fail(400, 'Choose the folder that holds the theme.');
      const rel = path.relative(path.resolve(siteDir), from);
      if (!rel || !rel.startsWith('..') && !path.isAbsolute(rel) && rel.split(path.sep)[0] === 'themes') throw fail(400, 'That folder is already in this site\'s themes/ folder.');
      await place(from);
      return { name, how: 'folder', notes: await notesFor(dest) };
    }
    throw fail(400, 'Unknown source: ' + source);
  } catch (e) {
    // A half-copied theme is removed again (a submodule is cleaned up above)
    if (!(source === 'git' && opts.submodule)) await fsp.rm(dest, { recursive: true, force: true }).catch(() => {});
    throw e;
  } finally {
    await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}
