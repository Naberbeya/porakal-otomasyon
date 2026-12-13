// K2 dosya/veri düğümleri: Read/Write Files from Disk, Convert to File, Extract from File, XML, HTML, Markdown, RSS Read, Execute Command.
// Dosya ve komut düğümleri ana süreçte çalışır (iş akışı yazarı = uygulamanın sahibi); ikili veri öğede base64 olarak taşınır.
import { exec } from 'node:child_process';
import { readdir, readFile, stat, writeFile, appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import * as cheerio from 'cheerio';
import MarkdownIt from 'markdown-it';
import TurndownService from 'turndown';
import { NodeOperationError, type ExecCtx, type NodeImpl } from '../context';
import type { BinaryData, Item } from '../types';
import { csvToObjects, objectsToCsv } from '../lib/csv';
import { globBase, globToRegExp, hasGlob } from '../lib/glob';
import { buildXml, parseXml, XmlError } from '../lib/xml';
import { isObject } from './util';

const MAX_FILE = 100 * 1024 * 1024;
const MIME: Record<string, string> = {
  txt: 'text/plain', csv: 'text/csv', json: 'application/json', html: 'text/html', htm: 'text/html', xml: 'application/xml', md: 'text/markdown',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf',
  zip: 'application/zip', js: 'text/javascript', css: 'text/css', ics: 'text/calendar', rss: 'application/rss+xml',
};
const mimeOf = (name: string) => MIME[path.extname(name).slice(1).toLowerCase()] ?? 'application/octet-stream';
const sizeText = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} kB` : `${(n / 1048576).toFixed(1)} MB`);

export function makeBinary(buf: Buffer, fileName: string, mimeType?: string): BinaryData {
  const ext = path.extname(fileName).slice(1);
  return { data: buf.toString('base64'), mimeType: mimeType || mimeOf(fileName), fileName, ...(ext ? { fileExtension: ext } : {}), fileSize: sizeText(buf.length) };
}
const bufferOf = (b: BinaryData) => Buffer.from(b.data, 'base64');

function binaryOf(item: Item, prop: string, i: number): BinaryData {
  const b = item.binary?.[prop];
  if (!b) throw new NodeOperationError(`The item has no binary field '${prop}'`, 'Check that the field name matches the one in the previous node.', i);
  return b;
}
const fail = (e: unknown, i: number, what: string) => (e instanceof NodeOperationError ? e : new NodeOperationError(`${what}: ${(e as Error).message}`, undefined, i));
const items0 = (ctx: ExecCtx): Item[] => (ctx.inputItems().length ? ctx.inputItems() : [{ json: {} }]);

/** Hata yönetimi: continueOnFail ise hatayı öğeye yazar, değilse düğümü durdurur. */
function guard<T>(ctx: ExecCtx, i: number, out: Item[], fn: () => Promise<T> | T): Promise<T | undefined> {
  return Promise.resolve().then(fn).catch((e) => {
    if (!ctx.continueOnFail()) throw e;
    out.push({ json: { error: (e as Error).message }, pairedItem: { item: i } });
    return undefined;
  });
}

// ---------- Read/Write Files from Disk ----------
async function listFiles(selector: string): Promise<string[]> {
  if (!hasGlob(selector)) return [selector];
  const base = path.resolve(globBase(selector));
  const re = globToRegExp(path.resolve(selector));
  const found: string[] = [];
  const walk = async (dir: string, depth: number) => {
    if (depth > 12 || found.length > 10000) return;
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) await walk(p, depth + 1); else if (re.test(p)) found.push(p);
    }
  };
  await walk(base, 0);
  return found.sort();
}

const readWriteFile: NodeImpl = {
  execute: async (ctx) => {
    const items = items0(ctx); const out: Item[] = [];
    for (let i = 0; i < items.length; i++) {
      await guard(ctx, i, out, async () => {
        const op = ctx.param<string>('operation', i, 'read');
        if (op === 'read') {
          const selector = String(ctx.param('fileSelector', i, '')).trim();
          if (!selector) throw new NodeOperationError('File(s) Selector is required', 'Enter a path or a pattern such as /data/*.csv.', i);
          const prop = String(ctx.param('options.dataPropertyName', i, 'data'));
          const files = await listFiles(selector);
          for (const f of files) {
            let st; try { st = await stat(f); } catch { throw new NodeOperationError(`The file "${f}" could not be found`, 'Check the path and that the file exists.', i); }
            if (!st.isFile()) throw new NodeOperationError(`"${f}" is not a file`, undefined, i);
            if (st.size > MAX_FILE) throw new NodeOperationError(`The file "${f}" is too large (${sizeText(st.size)})`, `The limit is ${sizeText(MAX_FILE)}.`, i);
            const buf = await readFile(f);
            out.push({ json: {}, binary: { [prop]: makeBinary(buf, path.basename(f)) }, pairedItem: { item: i } });
          }
        } else if (op === 'write') {
          const fileName = String(ctx.param('fileName', i, '')).trim();
          if (!fileName) throw new NodeOperationError('File Path and Name is required', undefined, i);
          const prop = String(ctx.param('dataPropertyName', i, 'data'));
          const b = binaryOf(items[i], prop, i);
          await mkdir(path.dirname(path.resolve(fileName)), { recursive: true });
          const data = bufferOf(b);
          if (ctx.param<boolean>('options.append', i, false)) await appendFile(fileName, data); else await writeFile(fileName, data);
          out.push({ json: { ...items[i].json, fileName }, binary: items[i].binary, pairedItem: { item: i } });
        } else throw new NodeOperationError(`The operation '${op}' is not supported`, undefined, i);
      });
    }
    return [out];
  },
};

// ---------- Convert to File ----------
const convertToFile: NodeImpl = {
  execute: async (ctx) => {
    const items = items0(ctx); const out: Item[] = [];
    const op = ctx.param<string>('operation', 0, 'csv');
    const prop = String(ctx.param('binaryPropertyName', 0, 'data'));
    const fileName = (def: string, i = 0) => String(ctx.param('options.fileName', i, '') || def);
    try {
      if (op === 'csv' || op === 'json' && ctx.param<string>('mode', 0, 'once') === 'once') {
        const rows = items.map((it) => it.json);
        const buf = Buffer.from(op === 'csv'
          ? objectsToCsv(rows, { delimiter: String(ctx.param('options.delimiter', 0, ',') || ','), header: ctx.param<boolean>('options.headerRow', 0, true) })
          : JSON.stringify(rows, null, ctx.param<boolean>('options.format', 0, false) ? 2 : undefined), 'utf8');
        const name = fileName(op === 'csv' ? 'file.csv' : 'file.json');
        out.push({ json: {}, binary: { [prop]: makeBinary(buf, name, op === 'csv' ? 'text/csv' : 'application/json') }, pairedItem: items.map((_, i) => ({ item: i })) });
      } else {
        for (let i = 0; i < items.length; i++) {
          await guard(ctx, i, out, () => {
            let buf: Buffer, name: string, mime: string | undefined;
            if (op === 'json') { buf = Buffer.from(JSON.stringify(items[i].json, null, ctx.param<boolean>('options.format', i, false) ? 2 : undefined), 'utf8'); name = fileName('file.json', i); mime = 'application/json'; }
            else if (op === 'text') {
              const src = String(ctx.param('sourceProperty', i, ''));
              const v = src.split('.').reduce<unknown>((o, k) => (isObject(o) ? o[k] : undefined), items[i].json);
              if (v === undefined) throw new NodeOperationError(`The input field '${src}' could not be found`, 'Check the Source Property name.', i);
              buf = Buffer.from(String(v), (ctx.param<string>('options.encoding', i, 'utf8') as BufferEncoding)); name = fileName('file.txt', i); mime = 'text/plain';
            } else if (op === 'toBinary') {
              const src = String(ctx.param('sourceProperty', i, ''));
              const v = src.split('.').reduce<unknown>((o, k) => (isObject(o) ? o[k] : undefined), items[i].json);
              if (typeof v !== 'string') throw new NodeOperationError(`The input field '${src}' is not a base64 string`, undefined, i);
              buf = Buffer.from(v, 'base64'); name = fileName('file', i); mime = String(ctx.param('options.mimeType', i, '')) || undefined;
            } else throw new NodeOperationError(`The operation '${op}' is not supported`, undefined, i);
            out.push({ json: {}, binary: { [prop]: makeBinary(buf, name, mime) }, pairedItem: { item: i } });
          });
        }
      }
    } catch (e) { throw fail(e, 0, 'Convert to File failed'); }
    return [out];
  },
};

// ---------- Extract from File ----------
const extractFromFile: NodeImpl = {
  execute: async (ctx) => {
    const items = items0(ctx); const out: Item[] = [];
    for (let i = 0; i < items.length; i++) {
      await guard(ctx, i, out, () => {
        const op = ctx.param<string>('operation', i, 'csv');
        const b = binaryOf(items[i], String(ctx.param('binaryPropertyName', i, 'data')), i);
        const text = bufferOf(b).toString((ctx.param<string>('options.encoding', i, 'utf8') as BufferEncoding));
        const dest = String(ctx.param('destinationKey', i, 'data'));
        const keep = { ...items[i].json };
        const base = (json: Record<string, unknown>): Item => ({ json, ...(ctx.param<boolean>('options.keepSource', i, false) ? { binary: items[i].binary } : {}), pairedItem: { item: i } });
        if (op === 'csv') {
          let rows;
          try { rows = csvToObjects(text, { delimiter: String(ctx.param('options.delimiter', i, ',') || ','), headerRow: ctx.param<boolean>('options.headerRow', i, true), fromLine: Number(ctx.param('options.fromLine', i, 0)) || 0, skipEmptyLines: ctx.param<boolean>('options.skipEmptyLines', i, true) }); }
          catch (e) { throw new NodeOperationError('Could not parse the CSV file', (e as Error).message, i); }
          for (const r of rows) out.push(base(r));
        } else if (op === 'fromJson') {
          let v: unknown;
          try { v = JSON.parse(text); } catch (e) { throw new NodeOperationError('The file is not valid JSON', (e as Error).message, i); }
          out.push(base({ ...keep, [dest]: v }));
        } else if (op === 'text') out.push(base({ ...keep, [dest]: text }));
        else if (op === 'binaryToPropery') out.push(base({ ...keep, [dest]: b.data }));
        else if (op === 'xml') {
          try { out.push(base({ ...keep, [dest]: parseXml(text) })); } catch (e) { throw new NodeOperationError('Could not parse the XML file', (e as XmlError).message, i); }
        } else throw new NodeOperationError(`The operation '${op}' is not supported`, undefined, i);
      });
    }
    return [out];
  },
};

// ---------- XML ----------
const xml: NodeImpl = {
  execute: async (ctx) => {
    const items = items0(ctx); const out: Item[] = [];
    for (let i = 0; i < items.length; i++) {
      await guard(ctx, i, out, () => {
        const mode = ctx.param<string>('mode', i, 'xmlToJson');
        const prop = String(ctx.param('dataPropertyName', i, 'data'));
        const opt = (k: string, d: unknown) => ctx.param<unknown>(`options.${k}`, i, d);
        if (mode === 'xmlToJson') {
          const src = items[i].json[prop];
          if (typeof src !== 'string') throw new NodeOperationError(`No XML string found in the field '${prop}'`, 'Set "Property Name" to the field containing the XML text.', i);
          let parsed: unknown;
          try { parsed = parseXml(src, { attrkey: String(opt('attrkey', '$')), charkey: String(opt('charkey', '_')), explicitArray: !!opt('explicitArray', false), explicitRoot: opt('explicitRoot', true) !== false, mergeAttrs: !!opt('mergeAttrs', false), normalize: !!opt('normalize', false), trim: !!opt('trim', false), ignoreAttrs: !!opt('ignoreAttrs', false), normalizeTags: !!opt('normalizeTags', false) }); }
          catch (e) { throw new NodeOperationError('Invalid XML', (e as XmlError).message, i); }
          out.push({ json: isObject(parsed) ? parsed : { [prop]: parsed }, pairedItem: { item: i } });
        } else if (mode === 'jsonToXml') {
          const x = buildXml(items[i].json, { rootName: String(opt('rootName', 'root')), headless: !!opt('headless', false), cdata: !!opt('cdata', false), attrkey: String(opt('attrkey', '$')), charkey: String(opt('charkey', '_')) });
          out.push({ json: { [prop]: x }, pairedItem: { item: i } });
        } else throw new NodeOperationError(`The mode '${mode}' is not supported`, undefined, i);
      });
    }
    return [out];
  },
};

// ---------- HTML (Extract HTML Content) ----------
const html: NodeImpl = {
  execute: async (ctx) => {
    const items = items0(ctx); const out: Item[] = [];
    for (let i = 0; i < items.length; i++) {
      await guard(ctx, i, out, () => {
        const op = ctx.param<string>('operation', i, 'extractHtmlContent');
        if (op !== 'extractHtmlContent') throw new NodeOperationError(`The operation '${op}' is not supported`, undefined, i);
        const source = ctx.param<string>('sourceData', i, 'json');
        let content: string;
        if (source === 'binary') content = bufferOf(binaryOf(items[i], String(ctx.param('dataPropertyName', i, 'data')), i)).toString('utf8');
        else {
          const key = String(ctx.param('dataPropertyName', i, 'data'));
          const v = items[i].json[key];
          if (typeof v !== 'string') throw new NodeOperationError(`No HTML found in the field '${key}'`, 'Set "JSON Property" to the field containing the HTML.', i);
          content = v;
        }
        const $ = cheerio.load(content);
        const values = (ctx.param<{ values?: Array<Record<string, unknown>> }>('extractionValues', i, {}).values ?? []);
        const trim = ctx.param<boolean>('options.trimValues', i, true), clean = ctx.param<boolean>('options.cleanUpText', i, true);
        const json: Record<string, unknown> = {};
        for (const v of values) {
          const key = String(v.key ?? ''), sel = String(v.cssSelector ?? '');
          if (!key || !sel) throw new NodeOperationError('Each extraction value needs a key and a CSS selector', undefined, i);
          let nodes;
          try { nodes = $(sel); } catch (e) { throw new NodeOperationError(`Invalid CSS selector '${sel}'`, (e as Error).message, i); }
          if (v.skipSelectors) nodes = nodes.clone().find(String(v.skipSelectors)).remove().end();
          const rv = String(v.returnValue ?? 'text');
          const get = (el: ReturnType<typeof $>): string => {
            let s = rv === 'attribute' ? el.attr(String(v.attribute ?? '')) ?? '' : rv === 'html' ? el.html() ?? '' : rv === 'value' ? String(el.val() ?? '') : el.text();
            if (clean && (rv === 'text' || rv === 'value')) s = s.replace(/\n/g, ' ').replace(/\s{2,}/g, ' ');
            return trim ? s.trim() : s;
          };
          const all = nodes.toArray().map((n) => get($(n)));
          json[key] = v.returnArray ? all : all.length === 0 ? null : all.length === 1 ? all[0] : all.join('\n');
          if (!v.returnArray && all.length === 0) json[key] = null;
        }
        out.push({ json, pairedItem: { item: i } });
      });
    }
    return [out];
  },
};

// ---------- Markdown ----------
const markdown: NodeImpl = {
  execute: async (ctx) => {
    const items = items0(ctx); const out: Item[] = [];
    for (let i = 0; i < items.length; i++) {
      await guard(ctx, i, out, () => {
        const mode = ctx.param<string>('mode', i, 'markdownToHtml');
        const dest = String(ctx.param('destinationKey', i, 'data'));
        let result: string;
        if (mode === 'markdownToHtml') result = new MarkdownIt({ html: true, linkify: false, breaks: false }).render(String(ctx.param('markdown', i, ''))).replace(/\n$/, '');
        else if (mode === 'htmlToMarkdown') result = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' }).turndown(String(ctx.param('html', i, '')));
        else throw new NodeOperationError(`The mode '${mode}' is not supported`, undefined, i);
        out.push({ json: { ...items[i].json, [dest]: result }, pairedItem: { item: i } });
      });
    }
    return [out];
  },
};

// ---------- RSS Read ----------
const arr = <T,>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const txt = (v: unknown): string => (typeof v === 'string' ? v : isObject(v) ? txt(v._ ?? '') : v === undefined || v === null ? '' : String(v));
const snippet = (h: string) => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

export function rssItems(xmlText: string): Array<Record<string, unknown>> {
  const doc = parseXml(xmlText) as Record<string, unknown>;
  const rss = doc.rss as { channel?: Record<string, unknown> } | undefined;
  if (rss?.channel) {
    return arr(rss.channel.item as unknown).map((raw) => {
      const it = raw as Record<string, unknown>;
      const content = txt(it['content:encoded'] ?? it.description);
      const date = txt(it.pubDate);
      const iso = date && !Number.isNaN(Date.parse(date)) ? new Date(date).toISOString() : undefined;
      return clean({
        creator: txt(it['dc:creator']) || undefined, title: txt(it.title) || undefined, link: txt(it.link) || undefined, pubDate: date || undefined, 'content:encoded': it['content:encoded'] ? txt(it['content:encoded']) : undefined,
        'dc:creator': undefined, content: content || undefined, contentSnippet: content ? snippet(content) : undefined, guid: txt(it.guid) || undefined,
        categories: arr(it.category as unknown).map(txt).filter(Boolean).length ? arr(it.category as unknown).map(txt).filter(Boolean) : undefined, isoDate: iso,
      });
    });
  }
  const feed = doc.feed as Record<string, unknown> | undefined;
  if (feed) {
    return arr(feed.entry as unknown).map((raw) => {
      const e = raw as Record<string, unknown>;
      const link = arr(e.link as unknown).map((l) => (isObject(l) && isObject(l.$) ? String((l.$ as Record<string, unknown>).href ?? '') : txt(l))).find(Boolean);
      const content = txt(e.content ?? e.summary);
      const date = txt(e.updated ?? e.published);
      return clean({ title: txt(e.title) || undefined, link: link || undefined, pubDate: date || undefined, content: content || undefined, contentSnippet: content ? snippet(content) : undefined, id: txt(e.id) || undefined, isoDate: date && !Number.isNaN(Date.parse(date)) ? new Date(date).toISOString() : undefined });
    });
  }
  throw new NodeOperationError('The URL does not contain a valid RSS or Atom feed');
}
const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

const rssFeedRead: NodeImpl = {
  execute: async (ctx) => {
    const items = items0(ctx); const out: Item[] = [];
    for (let i = 0; i < items.length; i++) {
      await guard(ctx, i, out, async () => {
        const url = String(ctx.param('url', i, '')).trim();
        if (!url) throw new NodeOperationError('The parameter "URL" has to be set!', undefined, i);
        const res = await ctx.httpRequest({ method: 'GET', url: /^https?:\/\//i.test(url) ? url : 'https://' + url, headers: { accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' }, ignoreTls: ctx.param<boolean>('options.ignoreSSL', i, false) });
        if (res.statusCode < 200 || res.statusCode >= 300) throw new NodeOperationError(`Status code ${res.statusCode}`, res.statusMessage, i);
        let list;
        try { list = rssItems(res.body.toString('utf8')); } catch (e) { throw e instanceof NodeOperationError ? e : new NodeOperationError('Invalid feed', (e as Error).message, i); }
        for (const j of list) out.push({ json: j, pairedItem: { item: i } });
      });
    }
    return [out];
  },
};

// ---------- Execute Command ----------
const executeCommand: NodeImpl = {
  execute: async (ctx) => {
    const items = items0(ctx); const out: Item[] = [];
    const once = ctx.param<boolean>('executeOnce', 0, true);
    const run = (command: string, i: number) => new Promise<Item>((resolve, reject) => {
      if (!command.trim()) return reject(new NodeOperationError('The parameter "Command" has to be set!', undefined, i));
      const child = exec(command, { maxBuffer: 10 * 1024 * 1024, timeout: 10 * 60 * 1000, signal: ctx.signal }, (err, stdout, stderr) => {
        const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : 1) : 0;
        if (err && (err as { killed?: boolean }).killed) return reject(new NodeOperationError('The command was stopped (canceled or timed out)', undefined, i));
        resolve({ json: { exitCode: code, stderr: String(stderr).trim(), stdout: String(stdout).trim() }, pairedItem: { item: i } });
      });
      child.on('error', (e) => reject(new NodeOperationError(`Could not start the command: ${e.message}`, undefined, i)));
    });
    if (once) {
      try { out.push(await run(String(ctx.param('command', 0, '')), 0)); } catch (e) { if (!ctx.continueOnFail()) throw e; out.push({ json: { error: (e as Error).message } }); }
    } else {
      for (let i = 0; i < items.length; i++) await guard(ctx, i, out, async () => { out.push(await run(String(ctx.param('command', i, '')), i)); });
    }
    return [out];
  },
};

/** Local File Trigger'ın (elle çalıştırmada) ürettiği örnek yok: gerçek olay tetikleyici yöneticisinden gelir. */
const localFileTrigger: NodeImpl = {
  execute: async () => { throw new NodeOperationError('No file event received yet', 'Publish the workflow, then add, change or remove a file in the watched path.'); },
};

export const fileImpls: Record<string, NodeImpl> = {
  'n8n-nodes-base.readWriteFile': readWriteFile,
  'n8n-nodes-base.convertToFile': convertToFile,
  'n8n-nodes-base.extractFromFile': extractFromFile,
  'n8n-nodes-base.xml': xml,
  'n8n-nodes-base.html': html,
  'n8n-nodes-base.markdown': markdown,
  'n8n-nodes-base.rssFeedRead': rssFeedRead,
  'n8n-nodes-base.executeCommand': executeCommand,
  'n8n-nodes-base.localFileTrigger': localFileTrigger,
};
