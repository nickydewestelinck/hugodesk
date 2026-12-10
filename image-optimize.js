// Makes downloaded images smaller before they are saved in the website (used by the WordPress import).
//
// The website never publishes these files as they are (the theme makes WebP copies, max 1920px), so this is
// about the repository: smaller commits and pushes, and no camera data (EXIF, GPS) in Git.
// The WordPress import uses optimizePostImages(): first PNG/JPEG/BMP/TIFF -> WebP quality 90 (option "Store
// images as WebP", on by default; kept only when 20%+ smaller), then these rules for whatever is left:
//   - wider than 2400px            -> resized to 2400px wide (more than the website ever uses)
//   - JPEG                         -> saved again at quality 85, turned upright, without EXIF; kept only if 10%+ smaller
//   - BMP / TIFF                   -> converted to PNG (Hugo cannot use BMP/TIFF on the website)
//   - PNG / WebP up to 2400px, GIF, SVG, AVIF -> left as they are
// No extra packages: it uses Hugo (already needed for the website) on a small temporary project.
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const MAX_WIDTH = 2400;
const CANDIDATE = /\.(jpe?g|png|webp|bmp|tiff?)$/i;

const TEMPLATE = `{{- $out := slice }}
{{- range resources.Match "i/*" }}
  {{- $res := try (partial "opt.html" .) }}
  {{- if $res.Err }}{{ $out = $out | append (dict "src" .Name "error" "Hugo cannot read this image") }}
  {{- else }}{{ $out = $out | append $res.Value }}{{ end }}
{{- end }}
{{- $out | jsonify -}}`;

const PARTIAL = `{{- $i := . }}{{ $t := $i.MediaType.SubType }}{{ $max := ${MAX_WIDTH} }}
{{- $r := false }}{{ $why := "" }}
{{- if in (slice "bmp" "tiff") $t }}
  {{- if gt $i.Width $max }}{{ $r = $i.Resize (printf "%dx png" $max) }}{{ else }}{{ $r = $i.Process "png" }}{{ end }}
  {{- $why = "converted" }}
{{- else if eq $t "jpeg" }}
  {{- $u := $i.Filter images.AutoOrient }}
  {{- if gt $u.Width $max }}{{ $r = $u.Resize (printf "%dx jpg q85" $max) }}{{ $why = "resized" }}
  {{- else }}{{ $r = $u.Process "jpg q85" }}{{ $why = "recompressed" }}{{ end }}
{{- else if gt $i.Width $max }}
  {{- $r = $i.Resize (printf "%dx q85" $max) }}{{ $why = "resized" }}
{{- end }}
{{- $res := dict "src" $i.Name "w" $i.Width }}
{{- with $r }}{{ $res = dict "src" $i.Name "out" .RelPermalink "w" .Width "why" $why }}{{ end }}
{{- return $res }}`;

// Option { webp: true }: store screenshots and photos as WebP quality 90 (visually the same, often 70-90%
// smaller than PNG). The website makes its own WebP copies from them, at quality 82 or lower.
const PARTIAL_WEBP = `{{- $i := . }}{{ $t := $i.MediaType.SubType }}{{ $max := ${MAX_WIDTH} }}
{{- if eq $t "jpeg" }}{{ $i = $i.Filter images.AutoOrient }}{{ end }}
{{- $r := false }}
{{- if in (slice "png" "jpeg" "bmp" "tiff") $t }}
  {{- if gt $i.Width $max }}{{ $r = $i.Resize (printf "%dx webp q90" $max) }}{{ else }}{{ $r = $i.Process "webp q90" }}{{ end }}
{{- else if and (eq $t "webp") (gt $i.Width $max) }}
  {{- $r = $i.Resize (printf "%dx webp q90" $max) }}
{{- end }}
{{- $res := dict "src" $i.Name "w" $i.Width }}
{{- with $r }}{{ $res = dict "src" $i.Name "out" .RelPermalink "w" .Width "why" "webp" }}{{ end }}
{{- return $res }}`;

function run(cmd, args, { cwd, timeout = 300_000 } = {}) {
  return new Promise(resolve => {
    let p;
    try { p = spawn(cmd, args, { cwd, windowsHide: true }); } catch (e) { return resolve({ code: -2, out: e.message }); }
    let out = '';
    const t = setTimeout(() => p.kill(), timeout);
    p.stdout.on('data', d => (out += d)); p.stderr.on('data', d => (out += d));
    p.on('error', e => { clearTimeout(t); resolve({ code: -2, out: out + e.message }); });
    p.on('close', code => { clearTimeout(t); resolve({ code: code ?? -1, out }); });
  });
}

/**
 * Optimises the given files (names inside `dir`). Returns
 * { renames: Map(oldName -> newName), before, after, changed, notes: [] }. Never throws: on any problem
 * the files are simply left as they were and a note explains why.
 */
export async function optimizeImages(dir, files, { workDir, hugo = 'hugo', keepTemp = false, webp = false, alwaysWebp = false } = {}) {
  const result = { renames: new Map(), before: 0, after: 0, changed: 0, notes: [] };
  const list = [...new Set(files)].filter(f => CANDIDATE.test(f));
  if (!list.length) return result;
  const tmp = path.join(workDir, 'imgopt-' + crypto.randomBytes(4).toString('hex'));
  try {
    await fsp.mkdir(path.join(tmp, 'assets', 'i'), { recursive: true });
    await fsp.mkdir(path.join(tmp, 'layouts', '_partials'), { recursive: true });
    await fsp.writeFile(path.join(tmp, 'hugo.toml'), 'baseURL = "http://localhost/"\ndisableKinds = ["taxonomy", "term", "RSS", "sitemap", "robotsTXT", "404", "section", "page"]\n');
    await fsp.writeFile(path.join(tmp, 'layouts', 'home.html'), TEMPLATE);
    await fsp.writeFile(path.join(tmp, 'layouts', '_partials', 'opt.html'), webp ? PARTIAL_WEBP : PARTIAL);
    // Copied under simple names (WordPress file names can be long or odd)
    const byKey = new Map();
    for (const [n, f] of list.entries()) {
      const key = `i/${n}${path.extname(f).toLowerCase().replace('.jpeg', '.jpg').replace('.tif', '.tiff').replace('.tifff', '.tiff')}`;
      byKey.set(key, f);
      await fsp.copyFile(path.join(dir, f), path.join(tmp, 'assets', key));
    }
    const r = await run(hugo, ['--quiet', '--source', tmp, '--destination', path.join(tmp, 'public'), '--cacheDir', path.join(tmp, 'cache')]);
    if (r.code !== 0) {
      result.notes.push(r.code === -2 ? 'Images not optimised: Hugo was not found' : 'Images not optimised: ' + r.out.trim().split('\n').pop());
      return result;
    }
    const entries = JSON.parse(await fsp.readFile(path.join(tmp, 'public', 'index.html'), 'utf8'));
    const taken = new Set(await fsp.readdir(dir));
    for (const e of entries) {
      const name = byKey.get(String(e.src).replace(/^\//, '')); // Hugo reports "/i/0.jpg"
      if (!name) continue;
      const orig = (await fsp.stat(path.join(dir, name))).size;
      result.before += orig;
      if (e.error || !e.out) { result.after += orig; if (e.error) result.notes.push(`${name}: ${e.error}, kept as it is`); continue; }
      const outFile = path.join(tmp, 'public', decodeURIComponent(e.out.replace(/^\//, '')));
      const size = (await fsp.stat(outFile)).size;
      // Conversions are needed, resizes always help; a re-encode must really pay off (WebP: 20%, JPEG: 10%)
      // alwaysWebp (images pasted into the editor): keep the WebP version even when it is hardly smaller
      const keep = e.why === 'converted' || e.why === 'resized' || (alwaysWebp && e.why === 'webp') ? true : size < orig * (e.why === 'webp' ? 0.8 : 0.9);
      if (!keep) { result.after += orig; continue; }
      let target = name;
      const newExt = path.extname(outFile).toLowerCase();
      if (path.extname(name).toLowerCase().replace('.jpeg', '.jpg') !== newExt) {
        const stem = path.basename(name, path.extname(name));
        let n = 2;
        target = stem + newExt;
        while (taken.has(target)) target = `${stem}-${n++}${newExt}`;
        taken.add(target);
        result.renames.set(name, target);
      }
      await fsp.copyFile(outFile, path.join(dir, target));
      if (target !== name) await fsp.rm(path.join(dir, name), { force: true });
      result.after += size;
      result.changed++;
    }
  } catch (e) {
    result.notes.push('Images not optimised: ' + e.message);
  } finally {
    if (!keepTemp) await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
  return result;
}

/**
 * Everything for one post's images (used by the WordPress import).
 *   Pass 1 (webp: true, the default): screenshots and photos become WebP q90, about 60% smaller.
 *   Pass 2: what was not converted is still resized above 2400px, JPEGs lose EXIF/GPS, BMP/TIFF become PNG.
 * Returns { renames: Map(old -> final name), before, after, changed, notes }.
 */
export async function optimizePostImages(dir, files, { workDir, webp = true, alwaysWebp = false, hugo } = {}) {
  const size = async list => { let s = 0; for (const f of list) s += (await fsp.stat(path.join(dir, f)).catch(() => ({ size: 0 }))).size; return s; };
  const candidates = [...new Set(files)].filter(f => CANDIDATE.test(f));
  const out = { renames: new Map(), before: await size(candidates), after: 0, changed: 0, notes: [] };
  let current = candidates;
  for (const pass of webp ? [true, false] : [false]) {
    const list = pass ? current : current.filter(f => !/\.webp$/i.test(f));
    const r = await optimizeImages(dir, list, { workDir, hugo, webp: pass, alwaysWebp: pass && alwaysWebp });
    for (const [from, to] of r.renames) {
      // Follow chains (a.bmp -> a.png in pass 2 after nothing in pass 1) back to the original name
      const original = [...out.renames].find(([, v]) => v === from)?.[0] || from;
      out.renames.set(original, to);
    }
    current = current.map(f => r.renames.get(f) || f);
    out.changed += r.changed;
    for (const n of r.notes) if (!out.notes.includes(n)) out.notes.push(n);
  }
  out.after = await size(current);
  return out;
}

/** Points image references in Markdown at renamed files. */
export function applyRenames(markdown, renames) {
  let md = markdown;
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const [from, to] of renames) {
    // "](name" followed by the end of the link: ")", a space (title) or "#" (e.g. #nolightbox).
    // Markdown links write spaces as %20, so the new name is written that way too.
    const forms = [...new Set([from.replace(/ /g, '%20'), from])].map(esc).join('|');
    md = md.replace(new RegExp(`\\]\\((?:${forms})(?=[)\\s#])`, 'g'), `](${to.replace(/ /g, '%20')}`);
  }
  return md;
}
