// Küçük XML ayrıştırıcı/üretici. Çıktı biçimi xml2js varsayılanlarına göredir (n8n XML düğümü): nitelikler `$`, metin `_`,
// tekrarlayan alt öğeler dizi, kök öğe adıyla sarılır. DTD/harici varlıklar desteklenmez (güvenlik: XXE yok).
export interface XmlParseOptions { attrkey?: string; charkey?: string; explicitArray?: boolean; explicitRoot?: boolean; mergeAttrs?: boolean; normalize?: boolean; trim?: boolean; ignoreAttrs?: boolean; normalizeTags?: boolean }

interface El { name: string; attrs: Record<string, string>; kids: El[]; text: string; hasText: boolean }

const ENT: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (s: string) => s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e: string) => {
  if (e[0] === '#') { const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
  return ENT[e] ?? m;
});

export class XmlError extends Error {}

function tokenize(src: string): El {
  const root: El = { name: '#root', attrs: {}, kids: [], text: '', hasText: false };
  const stack: El[] = [root];
  let i = 0;
  const top = () => stack[stack.length - 1];
  while (i < src.length) {
    if (src[i] !== '<') {
      const j = src.indexOf('<', i); const end = j < 0 ? src.length : j;
      const raw = src.slice(i, end);
      if (raw.trim() !== '' || top().kids.length === 0) { top().text += decode(raw); top().hasText ||= raw.trim() !== ''; }
      i = end; continue;
    }
    if (src.startsWith('<!--', i)) { const j = src.indexOf('-->', i + 4); if (j < 0) throw new XmlError('Unclosed comment'); i = j + 3; continue; }
    if (src.startsWith('<![CDATA[', i)) { const j = src.indexOf(']]>', i + 9); if (j < 0) throw new XmlError('Unclosed CDATA section'); top().text += src.slice(i + 9, j); top().hasText = true; i = j + 3; continue; }
    if (src.startsWith('<?', i)) { const j = src.indexOf('?>', i + 2); if (j < 0) throw new XmlError('Unclosed processing instruction'); i = j + 2; continue; }
    if (src.startsWith('<!DOCTYPE', i) || src.startsWith('<!doctype', i)) {
      // İç alt küme [...] içeriyorsa ona kadar atla; varlık tanımları işlenmez
      let depth = 0, j = i;
      for (; j < src.length; j++) { if (src[j] === '[') depth++; else if (src[j] === ']') depth--; else if (src[j] === '>' && depth <= 0) break; }
      i = j + 1; continue;
    }
    if (src.startsWith('</', i)) {
      const j = src.indexOf('>', i); if (j < 0) throw new XmlError('Unclosed closing tag');
      const name = src.slice(i + 2, j).trim();
      if (stack.length < 2 || top().name !== name) throw new XmlError(`Unexpected closing tag </${name}>`);
      stack.pop(); i = j + 1; continue;
    }
    const m = /^<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/.exec(src.slice(i, i + 65536));
    if (!m) throw new XmlError(`Invalid markup near "${src.slice(i, i + 30).replace(/\s+/g, ' ')}"`);
    const el: El = { name: m[1], attrs: {}, kids: [], text: '', hasText: false };
    for (const a of m[2].matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) el.attrs[a[1]] = decode(a[3] ?? a[4] ?? '');
    top().kids.push(el);
    if (!m[3]) stack.push(el);
    i += m[0].length;
  }
  if (stack.length > 1) throw new XmlError(`Unclosed tag <${top().name}>`);
  return root;
}

export function parseXml(src: string, o: XmlParseOptions = {}): unknown {
  const attrkey = o.attrkey ?? '$', charkey = o.charkey ?? '_';
  const explicitArray = o.explicitArray ?? false, explicitRoot = o.explicitRoot ?? true;
  const text = src.replace(/^﻿/, '');
  const tree = tokenize(text);
  if (tree.kids.length === 0) throw new XmlError('Non-whitespace before first tag.');
  const tag = (n: string) => (o.normalizeTags ? n.toLowerCase() : n);
  const norm = (s: string) => { let t = s; if (o.trim) t = t.trim(); if (o.normalize) t = t.replace(/\s+/g, ' ').trim(); return t; };

  const conv = (el: El): unknown => {
    const hasAttrs = !o.ignoreAttrs && Object.keys(el.attrs).length > 0;
    const out: Record<string, unknown> = {};
    const t = el.hasText ? norm(el.text) : '';
    if (el.kids.length === 0 && !hasAttrs) return t;
    if (hasAttrs) {
      if (o.mergeAttrs) for (const [k, v] of Object.entries(el.attrs)) out[tag(k)] = explicitArray ? [v] : v;
      else out[attrkey] = { ...el.attrs };
    }
    if (t !== '' && el.kids.length === 0) out[charkey] = t;
    for (const kid of el.kids) {
      const k = tag(kid.name), v = conv(kid);
      if (k in out) { const cur = out[k]; out[k] = Array.isArray(cur) ? [...cur, v] : [cur, v]; }
      else out[k] = explicitArray ? [v] : v;
    }
    return out;
  };
  const rootEl = tree.kids[0];
  const body = conv(rootEl);
  if (!explicitRoot) return body;
  return { [tag(rootEl.name)]: body };
}

export interface XmlBuildOptions { rootName?: string; headless?: boolean; cdata?: boolean; attrkey?: string; charkey?: string; indent?: string; newline?: string }
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s: string) => esc(s).replace(/"/g, '&quot;');

export function buildXml(obj: unknown, o: XmlBuildOptions = {}): string {
  const attrkey = o.attrkey ?? '$', charkey = o.charkey ?? '_', indent = o.indent ?? '  ', nl = o.newline ?? '\n';
  const text = (s: string) => (o.cdata && /[<>&]/.test(s) ? `<![CDATA[${s.replace(/]]>/g, ']]]]><![CDATA[>')}]]>` : esc(s));
  const el = (name: string, v: unknown, depth: number): string => {
    const pad = indent.repeat(depth);
    if (Array.isArray(v)) return v.map((x) => el(name, x, depth)).join(nl);
    if (v === null || v === undefined) return `${pad}<${name}/>`;
    if (typeof v !== 'object') { const s = String(v); return s === '' ? `${pad}<${name}/>` : `${pad}<${name}>${text(s)}</${name}>`; }
    const rec = v as Record<string, unknown>;
    const attrs = rec[attrkey] && typeof rec[attrkey] === 'object' ? Object.entries(rec[attrkey] as Record<string, unknown>).map(([k, a]) => ` ${k}="${escAttr(String(a))}"`).join('') : '';
    const kids = Object.entries(rec).filter(([k]) => k !== attrkey && k !== charkey);
    const ch = rec[charkey] !== undefined ? text(String(rec[charkey])) : '';
    if (!kids.length) return ch === '' ? `${pad}<${name}${attrs}/>` : `${pad}<${name}${attrs}>${ch}</${name}>`;
    return `${pad}<${name}${attrs}>${ch ? nl + pad + indent + ch : ''}${nl}${kids.map(([k, x]) => el(k, x, depth + 1)).join(nl)}${nl}${pad}</${name}>`;
  };
  const rec = obj && typeof obj === 'object' && !Array.isArray(obj) ? (obj as Record<string, unknown>) : { [o.rootName ?? 'root']: obj };
  const keys = Object.keys(rec);
  // xml2js: tek anahtar kök olur; aksi hâlde rootName ile sarılır
  const rooted = keys.length === 1 && !Array.isArray(rec[keys[0]]) ? rec : { [o.rootName ?? 'root']: rec };
  const decl = o.headless ? '' : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${nl}`;
  return decl + el(Object.keys(rooted)[0], rooted[Object.keys(rooted)[0]], 0);
}
