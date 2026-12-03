// The look of a Hugo website, read from its own files, for pages HugoDesk generates outside the theme
// (the maintenance page). Works for any theme as far as it can, with sensible fallbacks:
//   logo    params.logo.image / params.logo / params.label.icon / params.logoImage (Beacon, PaperMod, many others)
//   fonts   the Google Fonts link in the theme's or site's templates/CSS, and the --font… variables in its CSS
//   colours the CSS variables in :root (and their dark-mode versions), and Beacon's colour palette when one is chosen
import fsp from 'node:fs/promises';
import path from 'node:path';
import { parseText } from './formats.js';

const MAX_LOGO = 400 * 1024; // the logo is built into the page, so keep it small
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.avif': 'image/avif', '.ico': 'image/x-icon' };

// CSS variable names themes use for each role, most specific first (PaperMod: --theme = background, --primary = text, --entry = cards)
const ROLES = {
  brand: ['brand', 'brand-color', 'primary-color', 'color-primary', 'accent', 'accent-color', 'link-color', 'link'],
  bg: ['bg', 'background', 'bg-color', 'body-bg', 'background-color', 'theme'],
  surface: ['surface', 'card-bg', 'entry', 'bg-alt', 'card', 'panel'],
  text: ['text', 'text-color', 'fg', 'color-text', 'body-color', 'primary', 'content'],
  muted: ['text-muted', 'muted', 'text-secondary', 'secondary', 'muted-color'],
  border: ['border', 'border-color', 'color-border'],
};
const FONT_ROLES = { body: ['font', 'font-family', 'font-body', 'font-sans', 'body-font', 'font-text'], heading: ['font-display', 'font-heading', 'heading-font', 'font-headings', 'font-title'] };
const isColor = v => /^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\)|[a-z]+)$/i.test(v) && !/^(inherit|initial|unset|currentcolor|transparent|none)$/i.test(v);

const readOr = (file, enc = 'utf8') => fsp.readFile(file, enc).catch(() => null);

/** Every file under dir with one of these extensions (a few levels deep, skipping huge folders). */
async function filesIn(dir, exts, depth = 4) {
  const out = [];
  const walk = async (d, n) => {
    for (const e of await fsp.readdir(d, { withFileTypes: true }).catch(() => [])) {
      if (e.name === 'node_modules' || e.name === '.git' || e.name === 'exampleSite') continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (n > 0) await walk(p, n - 1); }
      else if (exts.includes(path.extname(e.name).toLowerCase())) out.push(p);
    }
  };
  await walk(dir, depth);
  return out;
}

/** CSS variables of the light :root block(s) and of the dark-mode block(s). */
function cssVars(css) {
  const light = {}, dark = {};
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const grab = (block, into) => { for (const m of block.matchAll(/--([\w-]+)\s*:\s*([^;}]+)/g)) into[m[1]] ??= m[2].trim(); };
  // dark: inside @media (prefers-color-scheme: dark) { … } or a [data-theme="dark"] / .dark selector
  for (const m of css.matchAll(/@media[^{]*prefers-color-scheme:\s*dark[^{]*\{((?:[^{}]*\{[^{}]*\})*[^{}]*)\}/gi)) grab(m[1], dark);
  for (const m of css.matchAll(/(?:\[data-theme=["']?dark["']?\]|\.dark\b|\[data-mode=["']?dark["']?\])[^{]*\{([^}]*)\}/gi)) grab(m[1], dark);
  const noDark = css.replace(/@media[^{]*prefers-color-scheme:\s*dark[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/gi, '');
  for (const m of noDark.matchAll(/(?:^|[}\s,])(:root|html|body)\s*\{([^}]*)\}/g)) grab(m[2], light);
  return { light, dark };
}

/** Resolve var(--x) references (one or two levels) within a set of variables. */
const resolve = (v, vars) => {
  for (let i = 0; i < 3 && v && /var\(--/.test(v); i++) v = v.replace(/var\(--([\w-]+)(?:\s*,\s*([^)]+))?\)/g, (_, k, fb) => vars[k] ?? fb ?? '');
  return v?.trim();
};
const pick = (vars, names, test = () => true, all = vars) => {
  for (const n of names) { const v = resolve(vars[n], all); if (v && test(v)) return v; }
  return '';
};

/**
 * { title, tagline, logo: { src, dataUri, darkDataUri } | null, fonts: { href, body, heading }, colors: { light, dark }, from: [...] }
 * root: the site folder; config: the parsed site config.
 */
export async function detectSiteStyle(root, config = {}) {
  const params = config.params || {};
  const theme = [].concat(config.theme || [])[0];
  const themeDir = theme ? path.join(root, 'themes', theme) : null;
  const from = [];

  // ---- CSS: the theme's first, then the site's own (which may override it)
  const cssFiles = [];
  for (const base of [themeDir, root].filter(Boolean)) for (const sub of ['assets', 'static']) cssFiles.push(...await filesIn(path.join(base, sub), ['.css', '.scss']));
  const light = {}, dark = {};
  let fontsHref = '';
  for (const f of cssFiles) {
    const css = await readOr(f);
    if (!css) continue;
    const v = cssVars(css);
    Object.assign(light, v.light); Object.assign(dark, v.dark);
    fontsHref ||= css.match(/@import\s+url\(\s*["']?(https:\/\/fonts\.googleapis\.com\/[^"')\s]+)/i)?.[1] || '';
  }
  // ---- Google Fonts link in the templates (site first: it overrides the theme)
  if (!fontsHref) {
    for (const base of [root, themeDir].filter(Boolean)) {
      for (const f of await filesIn(path.join(base, 'layouts'), ['.html'])) {
        const m = (await readOr(f))?.match(/https:\/\/fonts\.googleapis\.com\/css2?\?[^"'\s>]+/i);
        if (m) { fontsHref = m[0].replace(/&amp;/g, '&'); break; }
      }
      if (fontsHref) break;
    }
  }

  const colors = { light: {}, dark: {} };
  for (const [role, names] of Object.entries(ROLES)) {
    colors.light[role] = pick(light, names, isColor, light);
    colors.dark[role] = pick(dark, names, isColor, { ...light, ...dark });
  }
  if (Object.values(colors.light).some(Boolean)) from.push('colours from the theme\'s CSS');

  // ---- Beacon colour palette (params.palette: a preset from data/palettes.toml and/or custom colours)
  const pal = params.palette;
  if (pal && typeof pal === 'object') {
    let preset = {};
    if (pal.preset) { try { preset = (parseText(await fsp.readFile(path.join(root, 'data', 'palettes.toml'), 'utf8'), 'toml') || {})[pal.preset] || {}; } catch { /* none */ } }
    const p = { ...preset, ...(pal.custom || {}) };
    if (p.brand) colors.light.brand = p.brand;
    if (p.bg) colors.light.bg = p.bg;
    if (p.darkBrand) colors.dark.brand = p.darkBrand;
    if (p.darkBg) colors.dark.bg = p.darkBg;
    if (p.darkSurface) colors.dark.surface = p.darkSurface;
    if (Object.keys(p).length) from.push(`colour palette${pal.preset ? ` “${pal.preset}”` : ''}`);
  }

  // ---- fonts
  const fonts = {
    href: fontsHref,
    body: pick(light, FONT_ROLES.body, v => !/^var\(/.test(v), light),
    heading: pick(light, FONT_ROLES.heading, v => !/^var\(/.test(v), light),
  };
  if (fonts.href || fonts.body) from.push('fonts from the theme');

  // ---- logo (built into the page as data: URI, because the site's own files are not reachable during maintenance)
  const logoParam = typeof params.logo === 'string' ? params.logo : params.logo?.image || params.label?.icon || params.logoImage || params.logo?.src || '';
  const darkParam = typeof params.logo === 'object' ? params.logo?.imageDark || '' : '';
  const logo = logoParam ? await embedImage(root, themeDir, logoParam) : null;
  if (logo) {
    logo.darkDataUri = darkParam ? (await embedImage(root, themeDir, darkParam))?.dataUri || '' : '';
    from.push('logo ' + logoParam);
  }
  return { title: config.title || 'Website', tagline: params.tagline || params.subtitle || '', logo, fonts, colors, from };
}

/** An image from static/ or assets/ (site, then theme) as a data: URI, or null (missing or too large). */
export async function embedImage(root, themeDir, src) {
  if (!src || /^https?:/i.test(src)) return null;
  const rel = String(src).replace(/^\/+/, '').split(/[?#]/)[0];
  for (const base of [root, themeDir].filter(Boolean)) {
    for (const sub of ['static', 'assets']) {
      const file = path.join(base, sub, rel);
      if (!file.startsWith(path.join(base, sub))) continue;
      const buf = await readOr(file, null);
      if (!buf) continue;
      if (buf.length > MAX_LOGO) return { src, dataUri: '', tooLarge: true };
      const mime = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
      return { src, dataUri: `data:${mime};base64,${buf.toString('base64')}` };
    }
  }
  return null;
}

/** A Google Fonts link for one family name typed by hand (e.g. "Inter"). */
export const googleFontHref = family => `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family.trim()).replace(/%20/g, '+')}:wght@400;500;600;700;800&display=swap`;
