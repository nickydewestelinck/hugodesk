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
