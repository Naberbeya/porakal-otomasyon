import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { getNodeType } from '../../nodes/registry';
import type { Connections, WorkflowNode } from '../../shared/types';
import { executeWorkflow } from '../executor';
import { NODE_IMPLS } from '.';
import type { Item } from '../types';

// Yerel sahte Google Sheets/Drive sunucusu (gerçek HTTP). Gerçek Google hizmetlerine istek atılmaz.
interface Req { method: string; path: string; qs: URLSearchParams; headers: http.IncomingHttpHeaders; json: any; raw: Buffer } // eslint-disable-line @typescript-eslint/no-explicit-any
let server: http.Server; let base = '';
const seen: Req[] = [];
let reply: (r: Req) => { status?: number; json?: unknown; body?: Buffer; type?: string } = () => ({ json: {} });
beforeAll(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = []; req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const u = new URL(req.url ?? '/', 'http://x'); const raw = Buffer.concat(chunks);
      let json: any = null; try { json = raw.length && /json/.test(String(req.headers['content-type'])) ? JSON.parse(raw.toString('utf8')) : null; } catch { json = null; } // eslint-disable-line @typescript-eslint/no-explicit-any
      const r: Req = { method: req.method ?? '', path: decodeURIComponent(u.pathname), qs: u.searchParams, headers: req.headers, json, raw };
      seen.push(r);
      const o = reply(r); res.statusCode = o.status ?? 200;
      if (o.body) { res.setHeader('content-type', o.type ?? 'application/octet-stream'); res.end(o.body); } else { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o.json ?? {})); }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });
beforeEach(() => { seen.length = 0; reply = () => ({ json: {} }); });

const B = 'n8n-nodes-base.';
type Spec = [name: string, type: string, params?: Record<string, unknown>, extra?: Partial<WorkflowNode>];
const mk = (specs: Spec[]): WorkflowNode[] => specs.map(([name, type, parameters = {}, extra = {}], i) => ({ id: String(i), name, type: B + type, typeVersion: getNodeType(B + type)?.typeVersion ?? 1, position: [i * 200, 0], parameters, ...extra }));
const run = (specs: Spec[], links: Array<[string, string]>) => {
  const connections: Connections = {};
  for (const [from, to] of links) ((connections[from] ??= {})['main'] ??= [[]])[0]!.push({ node: to, type: 'main', index: 0 });
  return executeWorkflow({ workflow: { id: 'w', name: 'google', nodes: mk(specs), connections }, mode: 'manual', impls: NODE_IMPLS, getCredential: async () => ({ accessToken: 'AT', baseUrl: base }) });
};
const out = (r: { runData: Record<string, Array<{ data: { main: Array<Item[] | null> } }>> }, node: string): Item[] => (r.runData[node].at(-1)!.data.main[0] ?? []) as Item[];
const creds = (t: string) => ({ credentials: { [t]: { id: 'c', name: 'c' } } });
const seed = (items: Array<Record<string, unknown>>): Spec => ['Seed', 'code', { jsCode: `return ${JSON.stringify(items)}.map((json) => ({ json }));` }];

// ---------------------------------------------------------------- Sheets
const DOC = '1AbC_dEf-123';
const TABLE = [['Servis', 'Tutar', 'Not'], ['Netflix', 199.99, 'a'], ['Spotify', 59.99, 'b'], ['', '', ''], ['Netflix', 10, 'c']];
const sheetsApi = (r: Req) => {
  const p = r.path;
  if (p === `/v4/spreadsheets/${DOC}` && r.method === 'GET') return { json: { sheets: [{ properties: { sheetId: 0, title: 'Ana' } }, { properties: { sheetId: 77, title: "Ali'nin" } }] } };
  if (p === `/v4/spreadsheets/${DOC}/values/'Ana'` && r.method === 'GET') return { json: { values: TABLE } };
  if (p.endsWith(':append') || p.endsWith('values:batchUpdate') || p.endsWith(':clear') || p.endsWith(':batchUpdate')) return { json: { replies: [{ addSheet: { properties: { sheetId: 9, title: 'Yeni' } } }] } };
  if (p === '/v4/spreadsheets' && r.method === 'POST') return { json: { spreadsheetId: 'new1', properties: { title: r.json.properties.title }, spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/new1', sheets: [{ properties: { sheetId: 0, title: 'Sheet1' } }] } };
  if (p.startsWith('/drive/v3/files/') && r.method === 'DELETE') return { json: {} };
  return { status: 404, json: { error: { code: 404, message: `bilinmeyen uç: ${p}`, status: 'NOT_FOUND' } } };
};
const S = (p: Record<string, unknown>, upstream?: Spec) => run(upstream ? [['Trigger', 'manualTrigger'], upstream, ['Sheets', 'googleSheets', p, creds('googleSheetsOAuth2Api')]] : [['Trigger', 'manualTrigger'], ['Sheets', 'googleSheets', p, creds('googleSheetsOAuth2Api')]], upstream ? [['Trigger', 'Seed'], ['Seed', 'Sheets']] : [['Trigger', 'Sheets']]);
const last = () => seen[seen.length - 1];

describe('Google Sheets', () => {
  it('Get Row(s): başlıktan nesne üretir, boş satırı atlar, row_number ekler; filtre ve URL/gid kabul eder', async () => {
    reply = sheetsApi;
    const r = await S({ resource: 'sheet', operation: 'read', documentId: `https://docs.google.com/spreadsheets/d/${DOC}/edit#gid=0`, sheetName: 'Ana' });
    expect(r.status).toBe('success'); expect(seen[0].headers.authorization).toBe('Bearer AT');
    expect(out(r, 'Sheets').map((i) => i.json)).toEqual([{ row_number: 2, Servis: 'Netflix', Tutar: 199.99, Not: 'a' }, { row_number: 3, Servis: 'Spotify', Tutar: 59.99, Not: 'b' }, { row_number: 5, Servis: 'Netflix', Tutar: 10, Not: 'c' }]);
    const f = await S({ resource: 'sheet', operation: 'read', documentId: { __rl: true, value: DOC, mode: 'id' }, sheetName: 'Ana', filtersUI: { values: [{ lookupColumn: 'Servis', lookupValue: 'Netflix' }] } });
    expect(out(f, 'Sheets').map((i) => i.json.row_number)).toEqual([2, 5]);
    const bad = await S({ resource: 'sheet', operation: 'read', documentId: DOC, sheetName: 'Yok' }); expect(bad.status).toBe('error'); expect(bad.error?.message).toBe('Sheet with name "Yok" not found');
  });
  it('Append Row: tüm öğeler tek istekte, başlık sırasına göre; manuel sütun ve bilinmeyen sütun hatası', async () => {
    reply = sheetsApi;
    const r = await S({ resource: 'sheet', operation: 'append', documentId: DOC, sheetName: 'Ana', dataMode: 'autoMapInputData' }, seed([{ Servis: 'HBO', Tutar: 5 }, { Not: 'x', Servis: 'Disney', Tutar: 7 }]));
    expect(r.status).toBe('success');
    const ap = seen.find((s) => s.path.endsWith(':append'))!;
    expect(ap.qs.get('valueInputOption')).toBe('USER_ENTERED'); expect(ap.qs.get('insertDataOption')).toBe('INSERT_ROWS'); expect(ap.json.values).toEqual([['HBO', 5, ''], ['Disney', 7, 'x']]);
    expect(seen.filter((s) => s.path.endsWith(':append'))).toHaveLength(1); expect(out(r, 'Sheets')).toHaveLength(2);
    seen.length = 0;
    const m = await S({ resource: 'sheet', operation: 'append', documentId: DOC, sheetName: 'Ana', dataMode: 'defineBelow', fieldsUi: { values: [{ column: 'Servis', fieldValue: 'Tabii' }, { column: 'Tutar', fieldValue: 12.5 }] } });
    expect(seen.find((s) => s.path.endsWith(':append'))!.json.values).toEqual([['Tabii', 12.5, '']]); expect(m.status).toBe('success');
    const bad = await S({ resource: 'sheet', operation: 'append', documentId: DOC, sheetName: 'Ana', dataMode: 'defineBelow', fieldsUi: { values: [{ column: 'Olmayan', fieldValue: 1 }] } });
    expect(bad.status).toBe('error'); expect(bad.error?.message).toContain('Olmayan');
  });
  it('Update Row: eşleşen satırların yalnız verilen hücrelerini yazar; eşleşme yoksa hata', async () => {
    reply = sheetsApi;
    const r = await S({ resource: 'sheet', operation: 'update', documentId: DOC, sheetName: 'Ana', dataMode: 'defineBelow', columnToMatchOn: 'Servis', valueToMatchOn: 'Spotify', fieldsUi: { values: [{ column: 'Tutar', fieldValue: 64.99 }] } });
    expect(r.status).toBe('success');
    const up = seen.find((s) => s.path.endsWith('values:batchUpdate'))!;
    expect(up.json.valueInputOption).toBe('USER_ENTERED'); expect(up.json.data).toEqual([{ range: "'Ana'!B3", values: [[64.99]] }]);
    expect(out(r, 'Sheets')[0].json).toMatchObject({ Servis: 'Spotify', Tutar: 64.99, row_number: 3 });
    const none = await S({ resource: 'sheet', operation: 'update', documentId: DOC, sheetName: 'Ana', dataMode: 'defineBelow', columnToMatchOn: 'Servis', valueToMatchOn: 'Yok', fieldsUi: { values: [] } });
    expect(none.error?.message).toBe('Unable to find a row to update');
  });
  it('Append or Update: var olanı günceller, olmayanı ekler', async () => {
    reply = sheetsApi;
    const r = await S({ resource: 'sheet', operation: 'appendOrUpdate', documentId: DOC, sheetName: 'Ana', dataMode: 'autoMapInputData', columnToMatchOn: 'Servis' }, seed([{ Servis: 'Spotify', Tutar: 70 }, { Servis: 'Yeni', Tutar: 1 }]));
    expect(r.status).toBe('success');
    expect(seen.find((s) => s.path.endsWith('values:batchUpdate'))!.json.data).toEqual([{ range: "'Ana'!A3", values: [['Spotify']] }, { range: "'Ana'!B3", values: [[70]] }]);
    expect(seen.find((s) => s.path.endsWith(':append'))!.json.values).toEqual([['Yeni', 1, '']]);
    expect(out(r, 'Sheets').map((i) => i.json.Servis)).toEqual(['Spotify', 'Yeni']);
  });
  it('Clear / Delete Rows / Create Sheet / Delete Sheet; tırnaklı sayfa adı ve gid çözümü', async () => {
    reply = sheetsApi;
    await S({ resource: 'sheet', operation: 'clear', documentId: DOC, sheetName: 'Ana', clear: 'specificRange', range: 'A2:C9' });
    expect(last().path).toBe("/v4/spreadsheets/" + DOC + "/values/'Ana'!A2:C9:clear");
    await S({ resource: 'sheet', operation: 'remove', documentId: DOC, sheetName: 'Ana', toDelete: 'columns', startIndex: 2, numberToDelete: 3 });
    expect(last().json.requests[0].deleteDimension.range).toEqual({ sheetId: 0, dimension: 'COLUMNS', startIndex: 1, endIndex: 4 });
    const c = await S({ resource: 'sheet', operation: 'create', documentId: DOC, title: 'Yeni' });
    expect(last().json.requests[0].addSheet.properties.title).toBe('Yeni'); expect(out(c, 'Sheets')[0].json).toMatchObject({ sheetId: 9, title: 'Yeni' });
    await S({ resource: 'sheet', operation: 'delete', documentId: DOC, sheetName: '77' }); expect(last().json.requests[0].deleteSheet.sheetId).toBe(77);
  });
  it('Spreadsheet: Create ve Delete (Drive DELETE)', async () => {
    reply = sheetsApi;
    const c = await S({ resource: 'spreadsheet', operation: 'create', title: 'Bütçe' });
    expect(out(c, 'Sheets')[0].json).toMatchObject({ spreadsheetId: 'new1', title: 'Bütçe' });
    const d = await S({ resource: 'spreadsheet', operation: 'delete', documentId: DOC });
    expect(last()).toMatchObject({ method: 'DELETE', path: `/drive/v3/files/${DOC}` }); expect(out(d, 'Sheets')[0].json).toEqual({ success: true });
  });
  it('Google hata gövdesi anlaşılır iletiye çevrilir', async () => {
    reply = () => ({ status: 403, json: { error: { code: 403, message: 'The caller does not have permission', status: 'PERMISSION_DENIED' } } });
    const r = await S({ resource: 'sheet', operation: 'read', documentId: DOC, sheetName: 'Ana' });
    expect(r.error?.message).toBe('The caller does not have permission'); expect(r.error?.description).toContain('PERMISSION_DENIED');
  });
});

// ---------------------------------------------------------------- Drive
const D = (p: Record<string, unknown>, upstream?: Spec) => run(upstream ? [['Trigger', 'manualTrigger'], upstream, ['Drive', 'googleDrive', p, creds('googleDriveOAuth2Api')]] : [['Trigger', 'manualTrigger'], ['Drive', 'googleDrive', p, creds('googleDriveOAuth2Api')]], upstream ? [['Trigger', 'Seed'], ['Seed', 'Drive']] : [['Trigger', 'Drive']]);

describe('Google Drive', () => {
  it('Search: arama sorgusu, klasör, dosya/klasör ayrımı ve çöp süzgeci; sayfalama', async () => {
    let page = 0;
    reply = (r) => ({ json: { files: [{ id: `f${++page}`, name: 'Fatura' }], ...(r.qs.get('pageToken') ? {} : { nextPageToken: 'T2' }) } });
    const r = await D({ resource: 'fileFolder', operation: 'search', queryString: "O'Brien", whatToSearch: 'files', returnAll: true, filter: { folderId: 'https://drive.google.com/drive/folders/FOLD1' } });
    expect(r.status).toBe('success'); expect(out(r, 'Drive')).toHaveLength(2);
    const q = seen[0].qs.get('q')!;
    expect(q).toBe("name contains 'O\\'Brien' and 'FOLD1' in parents and mimeType != 'application/vnd.google-apps.folder' and trashed = false");
    expect(seen[1].qs.get('pageToken')).toBe('T2');
  });
  it('Download: ikili alan, Google Docs PDF olarak dışa aktarılır', async () => {
    reply = (r) => {
      if (r.path === '/drive/v3/files/doc1' && r.qs.get('alt') !== 'media') return { json: { id: 'doc1', name: 'Rapor', mimeType: r.path.includes('doc1') ? 'application/vnd.google-apps.document' : '' } };
      if (r.path === '/drive/v3/files/doc1/export') return { body: Buffer.from('%PDF-1'), type: 'application/pdf' };
      if (r.path === '/drive/v3/files/bin1' && r.qs.get('alt') === 'media') return { body: Buffer.from('merhaba'), type: 'text/plain' };
      if (r.path === '/drive/v3/files/bin1') return { json: { id: 'bin1', name: 'not.txt', mimeType: 'text/plain' } };
      return { status: 404, json: { error: { code: 404, message: 'yok' } } };
    };
    const pdf = await D({ resource: 'file', operation: 'download', fileId: 'doc1' });
    expect(seen.find((s) => s.path.endsWith('/export'))!.qs.get('mimeType')).toBe('application/pdf');
    const b = out(pdf, 'Drive')[0].binary!.data; expect(b.fileName).toBe('Rapor.pdf'); expect(Buffer.from(b.data, 'base64').toString()).toBe('%PDF-1');
    const txt = await D({ resource: 'file', operation: 'download', fileId: 'https://drive.google.com/file/d/bin1/view', binaryPropertyName: 'dosya' });
    expect(Buffer.from(out(txt, 'Drive')[0].binary!.dosya.data, 'base64').toString()).toBe('merhaba');
  });
  it('Upload: multipart/related, ad + üst klasör üst veride, içerik ikili olarak', async () => {
    reply = () => ({ json: { id: 'up1', name: 'rapor.csv' } });
    const up = await run([['Trigger', 'manualTrigger'], ['Seed', 'code', { jsCode: "return [{ json: {}, binary: { data: { data: 'YSxiCjEsMg==', mimeType: 'text/csv', fileName: 'rapor.csv' } } }];" }], ['Drive', 'googleDrive', { resource: 'file', operation: 'upload', inputDataFieldName: 'data', folderId: 'FOLD9' }, creds('googleDriveOAuth2Api')]], [['Trigger', 'Seed'], ['Seed', 'Drive']]);
    expect(up.status).toBe('success'); const r = seen[0];
    expect(r.path).toBe('/upload/drive/v3/files'); expect(r.qs.get('uploadType')).toBe('multipart'); expect(String(r.headers['content-type'])).toMatch(/^multipart\/related; boundary=/);
    const text = r.raw.toString('utf8');
    expect(text).toContain('"name":"rapor.csv"'); expect(text).toContain('"parents":["FOLD9"]'); expect(text).toContain('Content-Type: text/csv\r\n\r\na,b\n1,2');
    const none = await D({ resource: 'file', operation: 'upload', inputDataFieldName: 'data' }); expect(none.error?.message).toBe("The item has no binary field 'data'");
  });
  it('Copy / Move / Delete ve Folder Create / Delete', async () => {
    reply = (r) => (r.method === 'GET' ? { json: { parents: ['OLD1'] } } : { json: { id: 'x', name: 'n' } });
    await D({ resource: 'file', operation: 'copy', fileId: 'f1', name: 'Kopya', folderId: 'FOLD2' });
    expect(last()).toMatchObject({ method: 'POST', path: '/drive/v3/files/f1/copy' }); expect(last().json).toEqual({ parents: ['FOLD2'], name: 'Kopya' });
    await D({ resource: 'file', operation: 'move', fileId: 'f1', folderId: 'FOLD3' });
    expect(last().method).toBe('PATCH'); expect(last().qs.get('addParents')).toBe('FOLD3'); expect(last().qs.get('removeParents')).toBe('OLD1');
    const del = await D({ resource: 'file', operation: 'delete', fileId: 'f1' }); expect(last().method).toBe('DELETE'); expect(out(del, 'Drive')[0].json).toEqual({ fileId: 'f1', success: true });
    await D({ resource: 'folder', operation: 'create', name: 'Faturalar' });
    expect(last().json).toEqual({ name: 'Faturalar', mimeType: 'application/vnd.google-apps.folder', parents: ['root'] });
    await D({ resource: 'folder', operation: 'delete', folderId: 'https://drive.google.com/drive/folders/FOLD5' }); expect(last().path).toBe('/drive/v3/files/FOLD5');
  });
});
