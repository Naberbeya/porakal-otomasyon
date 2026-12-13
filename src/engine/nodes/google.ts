// Google Sheets (v4 REST) ve Google Drive (v3 REST) düğümleri. Kimlik bilgisi: googleSheetsOAuth2Api / googleDriveOAuth2Api (kullanıcının kendi Google OAuth istemcisi).
// Parametre adları n8n'in düğümlerine benzetilmiştir (documentId, sheetName, dataMode/fieldsUi, columnToMatchOn…); "resource locator" değerleri ({ __rl, value }) de kabul edilir.
// "API Base URL" alanı kök adresi değiştirir; testler yerel sahte sunucuyla yapılır.
import { NodeOperationError, type ExecCtx, type NodeImpl } from '../context';
import type { Item } from '../types';
import { makeBinary } from './files';
import { need, perItem } from './gmail';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const trim = (u: string) => u.replace(/\/+$/, '');

const rl = (v: unknown): string => (v && typeof v === 'object' ? String((v as Json).value ?? '') : String(v ?? '')).trim();
const urlId = (v: unknown, kind: 'spreadsheets' | 'folders' | 'file'): string => {
  const s = rl(v);
  const m = kind === 'spreadsheets' ? s.match(/\/spreadsheets\/d\/([\w-]+)/) : kind === 'folders' ? s.match(/\/folders\/([\w-]+)/) : s.match(/\/(?:file|document|presentation)\/d\/([\w-]+)/) ?? s.match(/[?&]id=([\w-]+)/);
  return m ? m[1] : s;
};

async function call(ctx: Pick<ExecCtx, 'httpRequest'>, cred: Record<string, string>, base: string, method: string, path: string, opts: { qs?: Record<string, unknown>; body?: unknown; headers?: Record<string, string>; raw?: boolean } = {}): Promise<{ json: Json; buf: Buffer; type: string }> {
  const res = await ctx.httpRequest({ method, url: `${trim(base)}${path}`, headers: { authorization: `Bearer ${cred.accessToken}`, accept: opts.raw ? '*/*' : 'application/json', ...(opts.headers ?? {}) }, qs: opts.qs, body: opts.body, timeoutMs: 60_000 });
  let json: Json = {};
  if (!opts.raw || res.statusCode >= 400) { try { json = res.body.length ? JSON.parse(res.body.toString('utf8')) : {}; } catch { json = { raw: res.body.toString('utf8') }; } }
  if (res.statusCode >= 400) {
    const e = json.error ?? {};
    throw new NodeOperationError(String(e.message ?? `Google request failed (HTTP ${res.statusCode})`), `Google error ${e.code ?? res.statusCode}${e.status ? ` (${e.status})` : ''}`);
  }
  return { json, buf: res.body, type: String(res.headers['content-type'] ?? '') };
}

// ---------------------------------------------------------------- Google Sheets
const sheetsBase = (c: Record<string, string>) => c.baseUrl || 'https://sheets.googleapis.com';
/** Sheets API'sinin yanında Drive çağrıları (tablo silme): kök adres resmi Sheets adresiyse Drive'ın resmi adresi, değilse (test) aynı adres. */
const driveOf = (c: Record<string, string>) => (/sheets\.googleapis\.com/.test(sheetsBase(c)) ? 'https://www.googleapis.com' : sheetsBase(c));
const colLetter = (i: number): string => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const q = (title: string) => `'${title.replace(/'/g, "''")}'`;
const enc = encodeURIComponent;

interface SheetRef { id: number; title: string }
async function findSheet(ctx: ExecCtx, cred: Record<string, string>, doc: string, wanted: string, i: number): Promise<SheetRef> {
  const meta = (await call(ctx, cred, sheetsBase(cred), 'GET', `/v4/spreadsheets/${enc(doc)}`, { qs: { fields: 'sheets.properties' } })).json;
  const list: SheetRef[] = (meta.sheets ?? []).map((s: Json) => ({ id: s.properties.sheetId, title: s.properties.title }));
  const hit = list.find((s) => s.title === wanted) ?? (/^\d+$/.test(wanted) ? list.find((s) => String(s.id) === wanted) : undefined);
  if (!hit) throw new NodeOperationError(`Sheet with name "${wanted}" not found`, `Available sheets: ${list.map((s) => s.title).join(', ') || '(none)'}`, i);
  return hit;
}

async function readTable(ctx: ExecCtx, cred: Record<string, string>, doc: string, title: string, render = 'UNFORMATTED_VALUE'): Promise<unknown[][]> {
  const r = await call(ctx, cred, sheetsBase(cred), 'GET', `/v4/spreadsheets/${enc(doc)}/values/${enc(q(title))}`, { qs: { majorDimension: 'ROWS', valueRenderOption: render, dateTimeRenderOption: 'FORMATTED_STRING' } });
  return (r.json.values as unknown[][]) ?? [];
}

/** Kullanıcının girdiği sütun değerleri: Map Automatically = öğenin json alanları, Map Each Column Manually = fieldsUi. */
function rowData(ctx: ExecCtx, i: number, mode: string): Record<string, unknown> {
  if (mode === 'nothing') return {};
  if (mode === 'autoMapInputData') return { ...(ctx.inputItems()[i]?.json ?? {}) };
  const out: Record<string, unknown> = {};
  const ui = ctx.param<Json>('fieldsUi', i, {}) ?? {};
  for (const f of (ui.values ?? []) as Json[]) if (String(f.column ?? '').trim()) out[String(f.column).trim()] = f.fieldValue;
  return out;
}
const cell = (v: unknown) => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : v);
const same = (a: unknown, b: unknown) => String(a ?? '').trim() === String(b ?? '').trim();

const sheetsImpl: NodeImpl = {
  execute: async (ctx) => {
    const cred = await ctx.getCredential('googleSheetsOAuth2Api');
    const resource = ctx.param<string>('resource', 0, 'sheet');
    const op0 = ctx.param<string>('operation', 0, resource === 'spreadsheet' ? 'create' : 'read');

    // Append / Append or Update: tüm öğeler tek yoklamada (başlıklar bir kez okunur)
    if (resource === 'sheet' && (op0 === 'append' || op0 === 'appendOrUpdate')) {
      const doc = urlId(ctx.param('documentId', 0), 'spreadsheets'); const sheet = await findSheet(ctx, cred, doc, rl(ctx.param('sheetName', 0)), 0);
      const o0 = ctx.param<Json>('options', 0, {}) ?? {}; const headerRow = Math.max(1, Number(o0.headerRow ?? 1));
      let table = await readTable(ctx, cred, doc, sheet.title);
      const header = (table[headerRow - 1] ?? []).map((h) => String(h ?? ''));
      if (!header.some(Boolean)) throw new NodeOperationError('The sheet has no column names in the header row', `Add the column names to row ${headerRow} of “${sheet.title}” first.`);
      const valueInput = String(o0.cellFormat ?? 'USER_ENTERED');
      const out: Item[] = []; const toAppend: unknown[][] = [];
      const items = ctx.inputItems();
      for (let i = 0; i < Math.max(items.length, 1); i++) {
        const mode = ctx.param<string>('dataMode', i, 'defineBelow');
        const data = rowData(ctx, i, mode);
        const unknown = Object.keys(data).filter((k) => !header.includes(k));
        if (mode === 'defineBelow' && unknown.length) throw new NodeOperationError(`Column “${unknown[0]}” was not found in the header row`, `Header row: ${header.filter(Boolean).join(', ')}`, i);
        if (op0 === 'appendOrUpdate') {
          const col = String(ctx.param('columnToMatchOn', i, '')).trim(); if (!col) throw new NodeOperationError('The "Column to match on" parameter is required', undefined, i);
          if (!header.includes(col)) throw new NodeOperationError(`Column “${col}” was not found in the header row`, undefined, i);
          const key = mode === 'autoMapInputData' ? data[col] : ctx.param('valueToMatchOn', i, data[col]);
          const ci = header.indexOf(col);
          const hit = table.findIndex((r, ri) => ri >= headerRow && same(r[ci], key));
          if (hit >= 0) {
            const upd: Json[] = []; const merged: Json = {}; header.forEach((h, k) => { if (h) merged[h] = table[hit][k] ?? ''; });
            for (const [k, v] of Object.entries(data)) { if (!header.includes(k)) continue; upd.push({ range: `${q(sheet.title)}!${colLetter(header.indexOf(k))}${hit + 1}`, values: [[cell(v)]] }); merged[k] = v; table[hit][header.indexOf(k)] = v; }
            if (upd.length) await call(ctx, cred, sheetsBase(cred), 'POST', `/v4/spreadsheets/${enc(doc)}/values:batchUpdate`, { body: { valueInputOption: valueInput, data: upd } });
            out.push({ json: { ...merged, row_number: hit + 1 }, pairedItem: { item: i } }); continue;
          }
        }
        const row = header.map((h) => cell(h && h in data ? data[h] : ''));
        toAppend.push(row); table = [...table, row];
        const obj: Json = {}; header.forEach((h, k) => { if (h) obj[h] = row[k]; });
        out.push({ json: obj, pairedItem: { item: i } });
      }
      if (toAppend.length) await call(ctx, cred, sheetsBase(cred), 'POST', `/v4/spreadsheets/${enc(doc)}/values/${enc(q(sheet.title))}:append`, { qs: { valueInputOption: valueInput, insertDataOption: 'INSERT_ROWS' }, body: { values: toAppend } });
      return [out];
    }

    return perItem(ctx, async (i) => {
      const op = ctx.param<string>('operation', i, op0);
      if (resource === 'spreadsheet') {
        if (op === 'create') {
          const r = await call(ctx, cred, sheetsBase(cred), 'POST', '/v4/spreadsheets', { body: { properties: { title: need(ctx.param('title', i), 'Title', i) } } });
          return [{ json: { spreadsheetId: r.json.spreadsheetId, title: r.json.properties?.title, spreadsheetUrl: r.json.spreadsheetUrl, sheets: (r.json.sheets ?? []).map((s: Json) => s.properties) } }];
        }
        if (op === 'delete') { await call(ctx, cred, driveOf(cred), 'DELETE', `/drive/v3/files/${enc(urlId(ctx.param('documentId', i), 'spreadsheets'))}`, { raw: true }); return [{ json: { success: true } }]; }
        throw new NodeOperationError(`The operation "${op}" is not supported for spreadsheets`, undefined, i);
      }

      const doc = urlId(ctx.param('documentId', i), 'spreadsheets'); if (!doc) throw new NodeOperationError('The "Document" parameter is required', undefined, i);
      if (op === 'create') {
        const r = await call(ctx, cred, sheetsBase(cred), 'POST', `/v4/spreadsheets/${enc(doc)}:batchUpdate`, { body: { requests: [{ addSheet: { properties: { title: need(ctx.param('title', i), 'Title', i) } } }] } });
        return [{ json: { ...(r.json.replies?.[0]?.addSheet?.properties ?? {}), spreadsheetId: doc } }];
      }
      const sheet = await findSheet(ctx, cred, doc, rl(ctx.param('sheetName', i)), i);

      if (op === 'read') {
        const o = ctx.param<Json>('options', i, {}) ?? {};
        const headerRow = Math.max(1, Number(o.headerRow ?? 1)); const firstData = Math.max(headerRow + 1, Number(o.firstDataRow ?? headerRow + 1));
        const table = await readTable(ctx, cred, doc, sheet.title, o.outputFormatting === 'formatted' ? 'FORMATTED_VALUE' : 'UNFORMATTED_VALUE');
        const header = (table[headerRow - 1] ?? []).map((h) => String(h ?? ''));
        const filters = ((ctx.param<Json>('filtersUI', i, {}) ?? {}).values ?? []) as Json[];
        for (const f of filters) if (f.lookupColumn && !header.includes(String(f.lookupColumn))) throw new NodeOperationError(`Column “${f.lookupColumn}” was not found in the header row`, undefined, i);
        const out: Item[] = [];
        for (let r = firstData - 1; r < table.length; r++) {
          const row = table[r]; if (!row || !row.some((v) => v !== '' && v !== undefined)) continue;
          if (!filters.every((f) => !f.lookupColumn || same(row[header.indexOf(String(f.lookupColumn))], f.lookupValue))) continue;
          const obj: Json = {}; header.forEach((h, k) => { if (h) obj[h] = row[k] ?? ''; });
          out.push({ json: { row_number: r + 1, ...obj } });
        }
        return out;
      }

      if (op === 'update') {
        const o = ctx.param<Json>('options', i, {}) ?? {}; const headerRow = Math.max(1, Number(o.headerRow ?? 1));
        const table = await readTable(ctx, cred, doc, sheet.title);
        const header = (table[headerRow - 1] ?? []).map((h) => String(h ?? ''));
        const mode = ctx.param<string>('dataMode', i, 'defineBelow'); const data = rowData(ctx, i, mode);
        const col = String(ctx.param('columnToMatchOn', i, '')).trim(); if (!col) throw new NodeOperationError('The "Column to match on" parameter is required', undefined, i);
        if (!header.includes(col)) throw new NodeOperationError(`Column “${col}” was not found in the header row`, undefined, i);
        const key = mode === 'autoMapInputData' ? data[col] : ctx.param('valueToMatchOn', i, data[col]);
        const ci = header.indexOf(col);
        const hits = table.map((r, ri) => ({ r, ri })).filter(({ r, ri }) => ri >= headerRow && same(r[ci], key));
        if (!hits.length) throw new NodeOperationError('Unable to find a row to update', `No row has “${String(key)}” in the “${col}” column.`, i);
        const upd: Json[] = []; const out: Item[] = [];
        for (const { r, ri } of hits) {
          const merged: Json = {}; header.forEach((h, k) => { if (h) merged[h] = r[k] ?? ''; });
          for (const [k, v] of Object.entries(data)) { if (!header.includes(k)) continue; upd.push({ range: `${q(sheet.title)}!${colLetter(header.indexOf(k))}${ri + 1}`, values: [[cell(v)]] }); merged[k] = v; }
          out.push({ json: { ...merged, row_number: ri + 1 } });
        }
        if (upd.length) await call(ctx, cred, sheetsBase(cred), 'POST', `/v4/spreadsheets/${enc(doc)}/values:batchUpdate`, { body: { valueInputOption: String(o.cellFormat ?? 'USER_ENTERED'), data: upd } });
        return out;
      }

      if (op === 'clear') {
        const range = ctx.param<string>('clear', i, 'wholeSheet') === 'specificRange' ? `${q(sheet.title)}!${need(ctx.param('range', i), 'Range', i)}` : q(sheet.title);
        await call(ctx, cred, sheetsBase(cred), 'POST', `/v4/spreadsheets/${enc(doc)}/values/${enc(range)}:clear`, { body: {} });
        return [{ json: { success: true } }];
      }
      if (op === 'delete') {
        await call(ctx, cred, sheetsBase(cred), 'POST', `/v4/spreadsheets/${enc(doc)}:batchUpdate`, { body: { requests: [{ deleteSheet: { sheetId: sheet.id } }] } });
        return [{ json: { success: true } }];
      }
      if (op === 'remove') {
        const start = Math.max(1, Number(ctx.param('startIndex', i, 2))), n = Math.max(1, Number(ctx.param('numberToDelete', i, 1)));
        await call(ctx, cred, sheetsBase(cred), 'POST', `/v4/spreadsheets/${enc(doc)}:batchUpdate`, { body: { requests: [{ deleteDimension: { range: { sheetId: sheet.id, dimension: ctx.param<string>('toDelete', i, 'rows') === 'columns' ? 'COLUMNS' : 'ROWS', startIndex: start - 1, endIndex: start - 1 + n } } }] } });
        return [{ json: { success: true } }];
      }
      throw new NodeOperationError(`The operation "${op}" is not supported for sheets`, undefined, i);
    });
  },
};

// ---------------------------------------------------------------- Google Drive
const driveBase = (c: Record<string, string>) => c.baseUrl || 'https://www.googleapis.com';
const FOLDER = 'application/vnd.google-apps.folder';
const EXPORT: Record<string, [string, string]> = {
  'application/vnd.google-apps.document': ['application/pdf', 'pdf'],
  'application/vnd.google-apps.spreadsheet': ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
  'application/vnd.google-apps.presentation': ['application/pdf', 'pdf'],
  'application/vnd.google-apps.drawing': ['image/png', 'png'],
};
const FIELDS = 'id,name,mimeType,parents,size,createdTime,modifiedTime,webViewLink,trashed';
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

const driveImpl: NodeImpl = {
  execute: async (ctx) => {
    const cred = await ctx.getCredential('googleDriveOAuth2Api');
    return perItem(ctx, async (i) => {
      const resource = ctx.param<string>('resource', i, 'file');
      const op = ctx.param<string>('operation', i, resource === 'fileFolder' ? 'search' : 'download');
      const base = driveBase(cred);
      const fileId = () => urlId(need(ctx.param('fileId', i), 'File', i), 'file');
      const folderOf = (name: string, dflt = 'root') => urlId(String(rl(ctx.param(name, i, dflt)) || dflt), 'folders');

      if (resource === 'fileFolder') {
        const f = ctx.param<Json>('filter', i, {}) ?? {};
        const parts: string[] = [];
        const text = String(ctx.param('queryString', i, '')).trim();
        if (text) parts.push(`name contains '${esc(text)}'`);
        if (f.folderId) parts.push(`'${esc(urlId(f.folderId, 'folders'))}' in parents`);
        const what = String(ctx.param('whatToSearch', i, 'all'));
        if (what === 'files') parts.push(`mimeType != '${FOLDER}'`); else if (what === 'folders') parts.push(`mimeType = '${FOLDER}'`);
        if (!f.includeTrashed) parts.push('trashed = false');
        const all = ctx.param<boolean>('returnAll', i, false), limit = Math.max(1, Number(ctx.param('limit', i, 50)));
        const out: Item[] = []; let pageToken: string | undefined;
        do {
          const qs: Record<string, unknown> = { q: parts.join(' and '), pageSize: all ? 100 : Math.min(limit - out.length, 100), fields: `nextPageToken,files(${FIELDS})`, supportsAllDrives: true, includeItemsFromAllDrives: true };
          if (pageToken) qs.pageToken = pageToken;
          const r = (await call(ctx, cred, base, 'GET', '/drive/v3/files', { qs })).json;
          for (const file of r.files ?? []) out.push({ json: file });
          pageToken = r.nextPageToken;
        } while (pageToken && (all || out.length < limit));
        return all ? out : out.slice(0, limit);
      }

      if (resource === 'folder') {
        if (op === 'create') {
          const body: Json = { name: need(ctx.param('name', i), 'Folder Name', i), mimeType: FOLDER, parents: [folderOf('folderId')] };
          return [{ json: (await call(ctx, cred, base, 'POST', '/drive/v3/files', { qs: { fields: FIELDS, supportsAllDrives: true }, body })).json }];
        }
        if (op === 'delete') { const id = urlId(need(ctx.param('folderId', i), 'Folder', i), 'folders'); await call(ctx, cred, base, 'DELETE', `/drive/v3/files/${enc(id)}`, { qs: { supportsAllDrives: true }, raw: true }); return [{ json: { fileId: id, success: true } }]; }
        throw new NodeOperationError(`The operation "${op}" is not supported for folders`, undefined, i);
      }

      // file
      if (op === 'upload') {
        const prop = String(ctx.param('inputDataFieldName', i, 'data'));
        const b = ctx.inputItems()[i]?.binary?.[prop];
        if (!b) throw new NodeOperationError(`The item has no binary field '${prop}'`, 'Check that the field name matches the one in the previous node.', i);
        const name = String(ctx.param('name', i, '') || b.fileName || 'untitled');
        const boundary = `porakal${Date.now().toString(16)}`;
        const meta = JSON.stringify({ name, parents: [folderOf('folderId')] });
        const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${b.mimeType || 'application/octet-stream'}\r\n\r\n`), Buffer.from(b.data, 'base64'), Buffer.from(`\r\n--${boundary}--`)]);
        const r = await call(ctx, cred, base, 'POST', '/upload/drive/v3/files', { qs: { uploadType: 'multipart', fields: FIELDS, supportsAllDrives: true }, body: new Uint8Array(body), headers: { 'content-type': `multipart/related; boundary=${boundary}` } });
        return [{ json: r.json }];
      }
      const id = fileId();
      if (op === 'download') {
        const meta = (await call(ctx, cred, base, 'GET', `/drive/v3/files/${enc(id)}`, { qs: { fields: 'id,name,mimeType,size', supportsAllDrives: true } })).json;
        const exp = EXPORT[String(meta.mimeType)];
        const r = exp ? await call(ctx, cred, base, 'GET', `/drive/v3/files/${enc(id)}/export`, { qs: { mimeType: exp[0] }, raw: true }) : await call(ctx, cred, base, 'GET', `/drive/v3/files/${enc(id)}`, { qs: { alt: 'media', supportsAllDrives: true }, raw: true });
        const fileName = String(ctx.param('fileName', i, '') || (exp ? `${meta.name}.${exp[1]}` : meta.name));
        const prop = String(ctx.param('binaryPropertyName', i, 'data'));
        return [{ json: { id: meta.id, name: meta.name, mimeType: meta.mimeType }, binary: { [prop]: makeBinary(r.buf, fileName, exp ? exp[0] : String(meta.mimeType)) } }];
      }
      if (op === 'delete') { await call(ctx, cred, base, 'DELETE', `/drive/v3/files/${enc(id)}`, { qs: { supportsAllDrives: true }, raw: true }); return [{ json: { fileId: id, success: true } }]; }
      if (op === 'copy') {
        const body: Json = { parents: [folderOf('folderId')] }; const nm = String(ctx.param('name', i, '')).trim(); if (nm) body.name = nm;
        return [{ json: (await call(ctx, cred, base, 'POST', `/drive/v3/files/${enc(id)}/copy`, { qs: { fields: FIELDS, supportsAllDrives: true }, body })).json }];
      }
      if (op === 'move') {
        const cur = (await call(ctx, cred, base, 'GET', `/drive/v3/files/${enc(id)}`, { qs: { fields: 'parents', supportsAllDrives: true } })).json;
        const r = await call(ctx, cred, base, 'PATCH', `/drive/v3/files/${enc(id)}`, { qs: { addParents: folderOf('folderId'), removeParents: (cur.parents ?? []).join(','), fields: FIELDS, supportsAllDrives: true }, body: {} });
        return [{ json: r.json }];
      }
      throw new NodeOperationError(`The operation "${op}" is not supported for files`, undefined, i);
    });
  },
};

export const googleImpls: Record<string, NodeImpl> = { 'n8n-nodes-base.googleSheets': sheetsImpl, 'n8n-nodes-base.googleDrive': driveImpl };
