// Reading and writing the three formats Hugo accepts: TOML, YAML and JSON.
// Used for the site configuration (hugo.toml / hugo.yaml / hugo.json …) and for front matter (+++ / --- / { }).
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';
import YAML from 'yaml';

export const FORMATS = ['toml', 'yaml', 'json'];

/** Text → object */
export function parseText(text, format) {
  if (format === 'toml') return parseToml(text);
  if (format === 'yaml') return YAML.parse(text) ?? {};
  if (format === 'json') return text.trim() ? JSON.parse(text) : {};
  throw new Error('Unknown format: ' + format);
}

/** Object → text (no trailing newline guarantees; callers add one) */
export function stringifyText(obj, format) {
  if (format === 'toml') return stringifyToml(obj);
  // lineWidth 0: never fold long strings (descriptions, URLs) over several lines
  if (format === 'yaml') return YAML.stringify(obj, { lineWidth: 0 }).replace(/\n$/, '');
  if (format === 'json') return JSON.stringify(obj, null, 2);
  throw new Error('Unknown format: ' + format);
}

export const formatOfFile = file => /\.toml$/i.test(file) ? 'toml' : /\.ya?ml$/i.test(file) ? 'yaml' : /\.json$/i.test(file) ? 'json' : null;

/** The comment block at the top of a TOML or YAML file (both use #), so a rewrite can keep it. */
export function leadingComments(text, format) {
  if (format === 'json') return '';
  const lines = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*#/.test(line) || (lines.length && line.trim() === '')) lines.push(line); else break;
  }
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  return lines.length ? lines.join('\n') + '\n\n' : '';
}

/**
 * YAML: apply a new object to the existing text, changing only the values that differ, so comments and layout
 * of everything else are kept. (A changed list is replaced as a whole.)
 */
export function updateYamlText(oldText, obj) {
  const doc = YAML.parseDocument(oldText || '');
  if (doc.errors.length || !YAML.isMap(doc.contents)) return stringifyText(obj, 'yaml') + '\n';
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  const sync = (pathKeys, next, prev) => {
    if (isObj(next) && isObj(prev)) {
      for (const k of Object.keys(prev)) if (!(k in next)) doc.deleteIn([...pathKeys, k]);
      for (const k of Object.keys(next)) sync([...pathKeys, k], next[k], prev[k]);
    } else if (!same(next, prev)) doc.setIn(pathKeys, next);
  };
  sync([], obj, doc.toJS() || {});
  return doc.toString({ lineWidth: 0 });
}

// ---------------------------------------------------------------- front matter
const FM_PATTERNS = {
  toml: /^\+\+\+[ \t]*\r?\n([\s\S]*?)\r?\n?\+\+\+[ \t]*(?:\r?\n|$)([\s\S]*)$/,
  yaml: /^---[ \t]*\r?\n([\s\S]*?)\r?\n?---[ \t]*(?:\r?\n|$)([\s\S]*)$/,
};

/** Split a content file into { format, fm, raw, body }. format is 'none' when the file has no front matter. */
export function splitFrontMatter(text) {
  text = text.replace(/^﻿/, '');
  for (const format of ['toml', 'yaml']) {
    const m = text.match(FM_PATTERNS[format]);
    if (m) return { format, fm: parseText(m[1], format) || {}, raw: m[1], body: m[2].replace(/^\r?\n/, '') };
  }
  if (text.startsWith('{')) {
    // JSON front matter: the first complete JSON object at the top of the file
    const end = jsonObjectEnd(text);
    if (end > 0) return { format: 'json', fm: JSON.parse(text.slice(0, end)), raw: text.slice(0, end), body: text.slice(end).replace(/^\r?\n/, '').replace(/^\r?\n/, '') };
  }
  return { format: 'none', fm: {}, raw: '', body: text };
}

/** Index just after the closing } of the JSON object that starts at 0, or -1. */
function jsonObjectEnd(text) {
  let depth = 0, inStr = false, esc = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

export function joinFrontMatter(fm, body, format = 'toml') {
  const text = String(body || '').replace(/\r\n/g, '\n').replace(/^\n+/, '');
  if (format === 'yaml') return `---\n${stringifyText(fm, 'yaml')}\n---\n\n${text}`;
  if (format === 'json') return `${stringifyText(fm, 'json')}\n\n${text}`;
  return `+++\n${stringifyText(fm, 'toml')}\n+++\n\n${text}`;
}

/**
 * Change one top-level front matter value while keeping the rest of the file exactly as it is
 * (used for bulk publish / unpublish). Returns the new text.
 */
export function setTopLevelFrontMatter(text, key, value) {
  const bom = text.startsWith('﻿') ? '﻿' : '';
  const src = text.slice(bom.length);
  const { format } = splitFrontMatter(src);
  if (format === 'none') throw new Error('No front matter');
  if (format === 'json') {
    const { fm, body } = splitFrontMatter(src);
    fm[key] = value;
    return bom + joinFrontMatter(fm, body, 'json');
  }
  const delim = format === 'toml' ? '+++' : '---';
  const m = src.match(new RegExp(`^(\\${delim[0]}{3}[ \\t]*\\r?\\n)([\\s\\S]*?)(\\r?\\n\\${delim[0]}{3}[ \\t]*(?:\\r?\\n|$))([\\s\\S]*)$`));
  if (!m) throw new Error('Could not read the front matter');
  const eol = m[2].includes('\r\n') ? '\r\n' : '\n';
  const lines = m[2].split(/\r?\n/);
  const literal = format === 'toml' ? `${key} = ${JSON.stringify(value)}` : `${key}: ${JSON.stringify(value)}`;
  const isKey = format === 'toml' ? new RegExp(`^\\s*${key}\\s*=`) : new RegExp(`^${key}\\s*:`);
  // TOML: only before the first [table]. YAML: only unindented keys.
  const firstTable = format === 'toml' ? lines.findIndex(l => /^\s*\[/.test(l)) : -1;
  const top = firstTable === -1 ? lines.length : firstTable;
  const i = lines.slice(0, top).findIndex(l => isKey.test(l));
  if (i >= 0) lines[i] = literal; else lines.splice(top, 0, literal);
  return bom + m[1] + lines.join(eol) + m[3] + m[4];
}

// ---------------------------------------------------------------- config line edits
/**
 * Set (or remove, with value === undefined) one value in a config file while keeping its comments and layout
 * where possible. dotted = 'theme' or 'services.googleAnalytics.id'. TOML gets a line edit; YAML and JSON are
 * re-written (YAML through the comment-preserving Document API).
 */
export function setConfigValue(text, format, dotted, value) {
  const keys = dotted.split('.');
  if (format === 'yaml') {
    const doc = YAML.parseDocument(text);
    if (value === undefined) doc.deleteIn(keys); else doc.setIn(keys, value);
    return doc.toString({ lineWidth: 0 });
  }
  if (format === 'json') {
    const obj = text.trim() ? JSON.parse(text) : {};
    let o = obj;
    for (const k of keys.slice(0, -1)) o = (o[k] ??= {});
    if (value === undefined) delete o[keys.at(-1)]; else o[keys.at(-1)] = value;
    return JSON.stringify(obj, null, 2) + '\n';
  }
  // TOML: find the [table] (or the top level), then the key line inside it
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const table = keys.slice(0, -1).join('.'), key = keys.at(-1);
  const literal = `${key} = ${JSON.stringify(value)}`;
  const isKey = l => new RegExp(`^\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=`).test(l);
  let start, end;
  if (!table) { start = 0; end = lines.findIndex(l => /^\s*\[/.test(l)); if (end === -1) end = lines.length; }
  else {
    const head = lines.findIndex(l => l.replace(/\s+/g, '').replace(/#.*$/, '') === `[${table}]`);
    if (head === -1) {
      if (value === undefined) return text;
      while (lines.length && lines.at(-1).trim() === '') lines.pop();
      lines.push('', `[${table}]`, literal, '');
      return lines.join(eol);
    }
    start = head + 1;
    end = lines.findIndex((l, i) => i > head && /^\s*\[/.test(l));
    if (end === -1) end = lines.length;
  }
  const i = lines.slice(start, end).findIndex(isKey);
  if (i >= 0) { if (value === undefined) lines.splice(start + i, 1); else lines[start + i] = literal; }
  else if (value !== undefined) {
    // Top level: put new keys at the top (after the leading comments), so they never end up inside a table
    let at = start;
    if (!table) while (at < end && /^\s*(#|$)/.test(lines[at])) at++;
    lines.splice(at, 0, literal);
  }
  return lines.join(eol);
}

// ---------------------------------------------------------------- TOML: save only what changed
const isPlainObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isTableArray = v => Array.isArray(v) && v.length > 0 && v.every(isPlainObj);
const BARE_KEY = /^[A-Za-z0-9_-]+$/;
/** Values as the screens see them (dates become strings), with empty tables left out, for comparing */
const normalized = v => prune(JSON.parse(JSON.stringify(v ?? {})));
function prune(v) {
  if (Array.isArray(v)) return v.map(prune);
  if (!isPlainObj(v)) return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) { const p = prune(x); if (isPlainObj(p) && !Object.keys(p).length) continue; out[k] = p; }
  return out;
}
function sameValue(a, b) {
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  if (isPlainObj(a) || isPlainObj(b)) {
    if (!isPlainObj(a) || !isPlainObj(b)) return false;
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every(k => k in b && sameValue(a[k], b[k]));
  }
  return a === b;
}

/** The table headers of a TOML text: [{ at (line), name ("params.sidebar"), array ([[…]]) }] */
function tomlHeaders(lines) {
  const out = [];
  lines.forEach((l, at) => {
    const m = /^\s*(\[\[?)\s*([A-Za-z0-9_.-]+)\s*\]\]?\s*(#.*)?$/.exec(l);
    if (m) out.push({ at, name: m[2], array: m[1] === '[[' });
  });
  return out;
}

/**
 * Replace an array of tables ([[a.b]] blocks, with their sub-tables [a.b.c]) by new items, where the first block
 * was; comment lines at the end of a removed block stay when the next block stays (they belong to that one).
 */
function replaceTableArray(text, dotted, items) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const heads = tomlHeaders(lines);
  // Its own [[a.b]] blocks (or a plain [a.b] table, when a whole table is removed) and their sub-tables
  const belongs = hd => hd.name === dotted || hd.name.startsWith(dotted + '.');
  const remove = [];
  heads.forEach((hd, i) => {
    if (!belongs(hd)) return;
    const next = heads[i + 1];
    let end = next ? next.at : lines.length;
    if (next && !belongs(next)) while (end > hd.at + 1 && /^\s*(#|$)/.test(lines[end - 1])) end--; // keep the next block's comments
    remove.push([hd.at, end]);
  });
  // The new blocks, made by the TOML writer, keeping only this array's blocks
  let fresh = [];
  if (items.length) {
    const nested = dotted.split('.').reduceRight((acc, k) => ({ [k]: acc }), items);
    const gl = stringifyToml(nested).split(/\r?\n/);
    const gh = tomlHeaders(gl);
    gh.forEach((hd, i) => { if (belongs(hd)) fresh.push(...gl.slice(hd.at, gh[i + 1] ? gh[i + 1].at : gl.length)); });
    while (fresh.length && fresh.at(-1).trim() === '') fresh.pop();
  }
  let at;
  for (const [s, e] of remove.reverse()) { lines.splice(s, e - s); at = s; }
  if (at === undefined) {
    if (!fresh.length) return text;
    while (lines.length && lines.at(-1).trim() === '') lines.pop();
    lines.push('', ...fresh, '');
  } else if (fresh.length) {
    lines.splice(at, 0, ...fresh, ...(lines[at] !== undefined && lines[at].trim() !== '' ? [''] : []));
  }
  return lines.join(eol);
}

/**
 * TOML: apply a new object to the existing text, changing only what differs, so comments, order and layout of
 * everything else are kept (the counterpart of updateYamlText). Single values are edited on their own line; a
 * changed array of tables ([[…]]) is replaced block by block. The result is read back and must give exactly the
 * new object; when it doesn't (or something can't be edited this way), null is returned and the caller rewrites
 * the whole file as before.
 */
export function updateTomlText(text, obj) {
  let before;
  try { before = normalized(parseToml(text)); } catch { return null; }
  const want = normalized(obj);
  const edits = [];
  (function diff(a, b, path) {
    if (sameValue(a, b)) return;
    if (isPlainObj(a) && isPlainObj(b)) { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[k], b[k], [...path, k]); return; }
    edits.push({ path, from: a, to: b });
  })(before, want, []);
  if (!edits.length) return text;
  let out = text;
  try {
    for (const { path, from, to } of edits) {
      if (!path.length || !path.every(k => BARE_KEY.test(k))) return null; // keys that need quotes: rewrite instead
      const dotted = path.join('.');
      if (isTableArray(to) || isTableArray(from)) out = replaceTableArray(out, dotted, isTableArray(to) ? to : []);
      else if (isPlainObj(to)) {
        // A new (or formerly non-table) table: set its values one by one, so they land under [its.header]
        if (from !== undefined) out = setConfigValue(out, 'toml', dotted, undefined);
        (function set(o, p) {
          for (const [k, v] of Object.entries(o)) {
            if (!BARE_KEY.test(k)) throw new Error('quoted key');
            if (isPlainObj(v)) set(v, [...p, k]);
            else if (isTableArray(v)) out = replaceTableArray(out, [...p, k].join('.'), v);
            else out = setConfigValue(out, 'toml', [...p, k].join('.'), v);
          }
        })(to, path);
      } else if (isPlainObj(from)) { // a table that is gone (or became a single value): remove its blocks
        out = replaceTableArray(out, dotted, []);
        if (to !== undefined && to !== null) out = setConfigValue(out, 'toml', dotted, to);
      }
      else if (to === null) return null;
      else out = setConfigValue(out, 'toml', dotted, to); // a value, a list of values, or undefined (removed)
    }
    // The check: the edited text must read back as exactly the new object
    return sameValue(normalized(parseToml(out)), want) ? out : null;
  } catch { return null; }
}
