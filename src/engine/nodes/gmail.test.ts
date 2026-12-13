import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { getNodeType } from '../../nodes/registry';
import type { Connections, WorkflowNode } from '../../shared/types';
import { defaultHttp, executeWorkflow } from '../executor';
import { pollGmail } from './gmail';
import { NODE_IMPLS } from '.';
import type { Item } from '../types';

// Yerel sahte Gmail API + OpenAI uyumlu model sunucusu (gerçek HTTP). Gerçek Google/model hizmetlerine istek atılmaz.
interface Req { method: string; url: string; headers: http.IncomingHttpHeaders; body: any } // eslint-disable-line @typescript-eslint/no-explicit-any
let server: http.Server; let base = '';
const seen: Req[] = [];
let reply: (r: Req) => { status?: number; json: unknown } = () => ({ json: {} });
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const MSGS: Record<string, any> = { // eslint-disable-line @typescript-eslint/no-explicit-any
  m1: { id: 'm1', threadId: 't1', labelIds: ['INBOX'], snippet: 'Netflix', internalDate: '1792000000000', payload: { mimeType: 'multipart/alternative', headers: [{ name: 'From', value: 'Netflix <info@netflix.com>' }, { name: 'To', value: 'ben@example.com' }, { name: 'Subject', value: 'Ödemeniz alındı' }, { name: 'Date', value: 'Tue, 20 Oct 2026 10:00:00 +0000' }, { name: 'Message-ID', value: '<abc@mail>' }], parts: [{ mimeType: 'text/plain', body: { data: b64('Netflix aboneliği: 149,99 TL tahsil edildi.') } }, { mimeType: 'text/html', body: { data: b64('<p>149,99 TL</p>') } }] } },
  m2: { id: 'm2', threadId: 't2', labelIds: ['INBOX', 'UNREAD'], snippet: 'Spotify', payload: { mimeType: 'text/plain', headers: [{ name: 'Subject', value: 'Spotify receipt' }, { name: 'From', value: 'no-reply@spotify.com' }], body: { data: b64('Spotify Premium: 59.99 TRY') } } },
};
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = ''; req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const r: Req = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: raw ? JSON.parse(raw) : null };
      seen.push(r);
      const o = reply(r); res.statusCode = o.status ?? 200; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o.json));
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
const creds = (type: string) => ({ credentials: { [type]: { id: 'c', name: 'c' } } });
const run = (specs: Spec[], links: Array<[string, string, string?]>, extra = {}) => {
  const connections: Connections = {};
  for (const [from, to, kind = 'main'] of links) ((connections[from] ??= {})[kind] ??= [[]])[0]!.push({ node: to, type: kind, index: 0 });
  return executeWorkflow({
    workflow: { id: 'w', name: 'gmail', nodes: mk(specs), connections }, mode: 'manual', impls: NODE_IMPLS,
    getCredential: async (_id, type): Promise<Record<string, string>> => (type === 'gmailOAuth2Api' ? { accessToken: 'AT', baseUrl: base } : { apiKey: 'k', baseUrl: `${base}/v1` }), ...extra,
  });
};
const out = (r: { runData: Record<string, Array<{ data: { main: Array<Item[] | null> } }>> }, node: string): Item[] => (r.runData[node].at(-1)!.data.main[0] ?? []) as Item[];
const gmailApi = (r: Req) => {
  const u = new URL(r.url, 'http://x');
  if (u.pathname === '/gmail/v1/users/me/messages' && r.method === 'GET') return { json: { messages: [{ id: 'm1' }, { id: 'm2' }] } };
  const m = u.pathname.match(/^\/gmail\/v1\/users\/me\/messages\/(\w+)$/);
  if (m && r.method === 'GET') return MSGS[m[1]] ? { json: MSGS[m[1]] } : { status: 404, json: { error: { code: 404, message: 'Requested entity was not found.', status: 'NOT_FOUND' } } };
  if (u.pathname === '/gmail/v1/users/me/messages/send') return { json: { id: 'sent1', threadId: r.body.threadId ?? 'new', labelIds: ['SENT'] } };
  if (u.pathname.endsWith('/modify')) return { json: { id: 'm1', labelIds: ['INBOX'] } };
  if (u.pathname === '/gmail/v1/users/me/labels') return { json: { labels: [{ id: 'INBOX', name: 'INBOX' }, { id: 'Label_1', name: 'Makbuz' }] } };
  return { status: 400, json: { error: { code: 400, message: 'bilinmeyen uç' } } };
};

describe('Gmail', () => {
  it('Get Many: arama süzgeci sorguya çevrilir, ileti başına sadeleştirilmiş çıktı verir', async () => {
    reply = gmailApi;
    const r = await run([['Trigger', 'manualTrigger'], ['Mail', 'gmail', { resource: 'message', operation: 'getAll', limit: 10, filters: { q: 'subject:makbuz', sender: 'netflix.com', readStatus: 'both', receivedAfter: '2026-10-01', labelIds: 'INBOX' } }, creds('gmailOAuth2Api')]], [['Trigger', 'Mail']]);
    expect(r.status).toBe('success');
    const list = seen[0];
    const u = new URL(list.url, 'http://x');
    expect(list.headers.authorization).toBe('Bearer AT');
    expect(u.searchParams.get('q')).toBe(`subject:makbuz from:netflix.com after:${Math.floor(Date.parse('2026-10-01') / 1000)}`);
    expect(u.searchParams.getAll('labelIds')).toEqual(['INBOX']);
    expect(u.searchParams.get('maxResults')).toBe('10');
    const items = out(r, 'Mail');
    expect(items).toHaveLength(2);
    expect(items[0].json).toMatchObject({ id: 'm1', threadId: 't1', From: 'Netflix <info@netflix.com>', Subject: 'Ödemeniz alındı', text: 'Netflix aboneliği: 149,99 TL tahsil edildi.', html: '<p>149,99 TL</p>', labelIds: ['INBOX'] });
    expect(items[1].json).toMatchObject({ id: 'm2', Subject: 'Spotify receipt', text: 'Spotify Premium: 59.99 TRY' });
  });
  it('Limit uygulanır; Simplify kapalıyken ham API yanıtı döner', async () => {
    reply = gmailApi;
    const r = await run([['Trigger', 'manualTrigger'], ['Mail', 'gmail', { resource: 'message', operation: 'getAll', limit: 1, simple: false }, creds('gmailOAuth2Api')]], [['Trigger', 'Mail']]);
    const items = out(r, 'Mail');
    expect(items).toHaveLength(1);
    expect(items[0].json.payload).toBeDefined();
  });
  it('Get: bulunamayan ileti API hatasını taşır', async () => {
    reply = gmailApi;
    const r = await run([['Trigger', 'manualTrigger'], ['Mail', 'gmail', { resource: 'message', operation: 'get', messageId: 'yok' }, creds('gmailOAuth2Api')]], [['Trigger', 'Mail']]);
    expect(r.status).toBe('error');
    expect(r.error!.message).toBe('Requested entity was not found.');
    expect(r.error!.description).toBe('Gmail error 404 (NOT_FOUND)');
  });
  it('Send: MIME iletisi base64url ile gönderilir (Türkçe konu RFC 2047)', async () => {
    reply = gmailApi;
    const r = await run([['Trigger', 'manualTrigger'], ['Mail', 'gmail', { resource: 'message', operation: 'send', sendTo: 'a@b.com', subject: 'Ödeme raporu', emailType: 'text', message: 'Toplam: 100 TL', options: { ccList: 'c@d.com' } }, creds('gmailOAuth2Api')]], [['Trigger', 'Mail']]);
    expect(r.status).toBe('success');
    const raw = Buffer.from(seen[0].body.raw, 'base64url').toString('utf8');
    expect(seen[0].url).toBe('/gmail/v1/users/me/messages/send');
    expect(raw).toContain('To: a@b.com');
    expect(raw).toContain('Cc: c@d.com');
    expect(raw).toContain(`Subject: =?UTF-8?B?${Buffer.from('Ödeme raporu').toString('base64')}?=`);
    expect(raw).toContain('Content-Type: text/plain');
    expect(Buffer.from(raw.split('\r\n\r\n')[1].replace(/\r\n/g, ''), 'base64').toString('utf8')).toBe('Toplam: 100 TL');
    expect(out(r, 'Mail')[0].json).toMatchObject({ id: 'sent1' });
  });
  it('Reply: iş parçacığına yanıtlar (In-Reply-To, Re: konu)', async () => {
    reply = gmailApi;
    await run([['Trigger', 'manualTrigger'], ['Mail', 'gmail', { resource: 'message', operation: 'reply', messageId: 'm1', emailType: 'text', message: 'Teşekkürler' }, creds('gmailOAuth2Api')]], [['Trigger', 'Mail']]);
    const send = seen.find((s) => s.url.endsWith('/send'))!;
    const raw = Buffer.from(send.body.raw, 'base64url').toString('utf8');
    expect(send.body.threadId).toBe('t1');
    expect(raw).toContain('To: Netflix <info@netflix.com>');
    expect(raw).toContain('In-Reply-To: <abc@mail>');
    expect(raw).toMatch(/Subject: =\?UTF-8\?B\?/);
  });
  it('Mark as Read / Add Label / Label Get Many doğru uçları çağırır', async () => {
    reply = gmailApi;
    await run([['Trigger', 'manualTrigger'], ['A', 'gmail', { resource: 'message', operation: 'markAsRead', messageId: 'm2' }, creds('gmailOAuth2Api')], ['B', 'gmail', { resource: 'message', operation: 'addLabels', messageId: 'm2', labelIds: 'Label_1, STARRED' }, creds('gmailOAuth2Api')]], [['Trigger', 'A'], ['A', 'B']]);
    expect(seen[0]).toMatchObject({ url: '/gmail/v1/users/me/messages/m2/modify', body: { removeLabelIds: ['UNREAD'] } });
    expect(seen[1].body).toEqual({ addLabelIds: ['Label_1', 'STARRED'] });
    seen.length = 0;
    const r = await run([['Trigger', 'manualTrigger'], ['L', 'gmail', { resource: 'label', operation: 'getAll', returnAll: true }, creds('gmailOAuth2Api')]], [['Trigger', 'L']]);
    expect(out(r, 'L').map((i) => i.json.name)).toEqual(['INBOX', 'Makbuz']);
  });
  it('geçersiz tarih ve eksik zorunlu alan net hata verir', async () => {
    reply = gmailApi;
    const a = await run([['Trigger', 'manualTrigger'], ['Mail', 'gmail', { resource: 'message', operation: 'getAll', filters: { receivedAfter: 'dün' } }, creds('gmailOAuth2Api')]], [['Trigger', 'Mail']]);
    expect(a.error!.message).toBe('The "Received After" date is not valid');
    const b = await run([['Trigger', 'manualTrigger'], ['Mail', 'gmail', { resource: 'message', operation: 'send', sendTo: '' }, creds('gmailOAuth2Api')]], [['Trigger', 'Mail']]);
    expect(b.error!.message).toBe('The "To" parameter is required');
  });
});

describe('Information Extractor', () => {
  const say = (content: string) => (r: Req) => (r.url === '/v1/chat/completions' ? { json: { choices: [{ message: { role: 'assistant', content } }] } } : gmailApi(r));
  const EXTRACT: Spec = ['Extract', 'informationExtractor', { text: '={{ $json.Subject }} {{ $json.text }}', schemaType: 'fromAttributes', attributes: { attributes: [
    { name: 'service', type: 'string', description: 'Servis adı', required: true }, { name: 'amount', type: 'number', description: 'Tutar', required: true }, { name: 'currency', type: 'string' }, { name: 'date', type: 'date' },
  ] } }];
  const MODEL: Spec = ['Model', 'lmChatOpenAi', { model: 'm' }, creds('openAiApi')];
  const wf = [['Trigger', 'manualTrigger'], ['Mail', 'gmail', { resource: 'message', operation: 'getAll', limit: 1 }, creds('gmailOAuth2Api')], EXTRACT, MODEL] as Spec[];
  const links: Array<[string, string, string?]> = [['Trigger', 'Mail'], ['Mail', 'Extract'], ['Model', 'Extract', 'ai_languageModel']];

  it('Gmail iletisinden şemaya uygun nesne çıkarır; sayı metni sayıya çevrilir, eksik isteğe bağlı alan null olur', async () => {
    reply = say('```json\n{"service":"Netflix","amount":"149,99","currency":"TRY"}\n```');
    const r = await run(wf, links);
    expect(r.status).toBe('success');
    expect(out(r, 'Extract')[0].json).toEqual({ output: { service: 'Netflix', amount: 149.99, currency: 'TRY', date: null } });
    const chat = seen.find((s) => s.url === '/v1/chat/completions')!;
    expect(chat.body.messages[0].content).toContain('"required":["service","amount"]');
    expect(chat.body.messages[1].content).toBe('Ödemeniz alındı Netflix aboneliği: 149,99 TL tahsil edildi.');
  });
  it('zorunlu öznitelik çıkmazsa hata verir; model JSON döndürmezse de', async () => {
    reply = say('{"service":"Netflix","amount":null}');
    const a = await run(wf, links);
    expect(a.status).toBe('error');
    expect(a.error!.message).toBe('Failed to extract required attribute: amount');
    reply = say('Üzgünüm, çıkaramadım');
    const b = await run(wf, links);
    expect(b.error!.message).toBe('The model did not return a JSON object');
  });
  it('model alt düğümü bağlı değilse net hata; öznitelik yoksa uyarır', async () => {
    reply = gmailApi;
    const a = await run(wf.filter((s) => s[0] !== 'Model'), links.slice(0, 2));
    expect(a.error!.message).toBe('A Chat Model sub-node must be connected');
    reply = say('{}');
    const b = await run([wf[0], wf[1], ['Extract', 'informationExtractor', { text: 'x', schemaType: 'fromAttributes' }], MODEL], links);
    expect(b.error!.message).toBe('Add at least one attribute to extract');
  });
  it('JSON örneğinden şema üretir', async () => {
    reply = say('{"service":"Spotify","amount":59.99}');
    const r = await run([wf[0], wf[1], ['Extract', 'informationExtractor', { text: '={{ $json.text }}', schemaType: 'fromJson', jsonSchemaExample: '{"service":"x","amount":1}' }], MODEL], links);
    expect(out(r, 'Extract')[0].json).toEqual({ output: { service: 'Spotify', amount: 59.99 } });
  });
});

describe('Gmail Trigger', () => {
  it('elle çalıştırma: filtreyle en yeni tek iletiyi getirir ve sadeleştirir', async () => {
    reply = gmailApi;
    const r = await run([['Gmail Trigger', 'gmailTrigger', { filters: { readStatus: 'both', sender: 'netflix.com' } }, creds('gmailOAuth2Api')]], []);
    expect(r.status).toBe('success');
    const u = new URL(seen[0].url, 'http://x');
    expect(u.searchParams.get('maxResults')).toBe('1'); expect(u.searchParams.get('q')).toBe('from:netflix.com');
    const items = out(r, 'Gmail Trigger');
    expect(items).toHaveLength(2); expect(items.map((i) => i.json.id).sort()).toEqual(['m1', 'm2']); expect(items.find((i) => i.json.id === 'm1')!.json).toMatchObject({ Subject: expect.any(String), text: expect.any(String) });
  });
  it('elle çalıştırma: ileti yoksa anlaşılır hata verir', async () => {
    reply = () => ({ json: {} });
    const r = await run([['Gmail Trigger', 'gmailTrigger', {}, creds('gmailOAuth2Api')]], []);
    expect(r.status).toBe('error'); expect(r.error?.message).toBe('No emails found');
  });
  it('yoklama: yalnız sinceMs sonrası gelenleri verir, taslakları atlar, eskiden yeniye sıralar', async () => {
    const all: Record<string, any> = { // eslint-disable-line @typescript-eslint/no-explicit-any
      a: { id: 'a', labelIds: ['INBOX'], internalDate: '2000000', payload: { headers: [] } }, b: { id: 'b', labelIds: ['INBOX'], internalDate: '5000000', payload: { headers: [] } },
      c: { id: 'c', labelIds: ['DRAFT'], internalDate: '6000000', payload: { headers: [] } }, d: { id: 'd', labelIds: ['INBOX'], internalDate: '4000000', payload: { headers: [] } },
    };
    reply = (r) => { const u = new URL(r.url, 'http://x'); const m = u.pathname.match(/messages\/(\w+)$/); return m ? { json: all[m[1]] } : { json: { messages: [{ id: 'b' }, { id: 'c' }, { id: 'a' }, { id: 'd' }] } }; };
    const got = await pollGmail({ httpRequest: defaultHttp }, { accessToken: 'AT', baseUrl: base }, { sinceMs: 3_000_000, maxResults: 5, filters: { readStatus: 'unread' } });
    expect(got.map((m) => m.id)).toEqual(['d', 'b']);
    const list = new URL(seen[0].url, 'http://x');
    expect(list.searchParams.get('q')).toBe('is:unread after:3000'); expect(list.searchParams.get('maxResults')).toBe('5');
    const withDrafts = await pollGmail({ httpRequest: defaultHttp }, { accessToken: 'AT', baseUrl: base }, { sinceMs: 3_000_000, filters: { includeDrafts: true } });
    expect(withDrafts.map((m) => m.id)).toEqual(['d', 'b', 'c']);
  });
});

describe('Gmail: Draft, Label, Thread ve Delete', () => {
  const G = (p: Record<string, unknown>) => run([['Trigger', 'manualTrigger'], ['Gmail', 'gmail', p, creds('gmailOAuth2Api')]], [['Trigger', 'Gmail']]);
  const last = () => seen[seen.length - 1];
  it('Message → Delete: DELETE atar ve { success: true } verir', async () => {
    reply = () => ({ json: {} });
    const r = await G({ resource: 'message', operation: 'delete', messageId: 'm9' });
    expect(r.status).toBe('success'); expect(last()).toMatchObject({ method: 'DELETE', url: '/gmail/v1/users/me/messages/m9' }); expect(out(r, 'Gmail')[0].json).toEqual({ success: true });
  });
  it('Label → Create / Get / Delete', async () => {
    reply = (r) => ({ json: r.method === 'POST' ? { id: 'Label_9', name: r.body.name } : { id: 'Label_9', name: 'Makbuz' } });
    const c = await G({ resource: 'label', operation: 'create', name: 'Faturalar', options: { messageListVisibility: 'hide' } });
    expect(last().body).toEqual({ name: 'Faturalar', labelListVisibility: 'labelShow', messageListVisibility: 'hide' }); expect(out(c, 'Gmail')[0].json.id).toBe('Label_9');
    await G({ resource: 'label', operation: 'get', labelId: 'Label_9' }); expect(last()).toMatchObject({ method: 'GET', url: '/gmail/v1/users/me/labels/Label_9' });
    const d = await G({ resource: 'label', operation: 'delete', labelId: 'Label_9' }); expect(last().method).toBe('DELETE'); expect(out(d, 'Gmail')[0].json).toEqual({ success: true });
  });
  it('Draft → Create: raw MIME POST /drafts; Get Many sadeleştirir', async () => {
    reply = (r) => {
      if (r.method === 'POST') return { json: { id: 'd1', message: { id: 'dm1', threadId: 'dt1' } } };
      if (r.url.startsWith('/gmail/v1/users/me/drafts/')) return { json: { id: 'd1', message: { ...MSGS.m2 } } };
      return { json: { drafts: [{ id: 'd1' }] } };
    };
    const c = await G({ resource: 'draft', operation: 'create', sendTo: 'a@b.com', subject: 'Taslak ğ', emailType: 'text', message: 'Merhaba', options: { threadId: 'T1', ccList: 'c@d.com' } });
    expect(c.status).toBe('success'); const body = last().body.message;
    expect(body.threadId).toBe('T1'); const mimeText = Buffer.from(body.raw, 'base64url').toString('utf8');
    expect(mimeText).toContain('To: a@b.com'); expect(mimeText).toContain('Cc: c@d.com'); expect(mimeText).toContain('Subject: =?UTF-8?B?'); expect(mimeText).toContain('text/plain');
    const l = await G({ resource: 'draft', operation: 'getAll', returnAll: true });
    expect(out(l, 'Gmail')[0].json).toMatchObject({ id: 'm2', Subject: 'Spotify receipt' });
  });
  it('Thread → Get / Trash / Add Label', async () => {
    reply = (r) => (r.url.includes('/threads/') && r.method === 'GET' ? { json: { id: 't1', historyId: '9', messages: [MSGS.m1, MSGS.m2] } } : { json: { id: 't1' } });
    const g = await G({ resource: 'thread', operation: 'get', threadId: 't1' });
    expect(out(g, 'Gmail')[0].json).toMatchObject({ id: 't1', messages: [{ id: 'm1' }, { id: 'm2' }] });
    await G({ resource: 'thread', operation: 'trash', threadId: 't1' }); expect(last()).toMatchObject({ method: 'POST', url: '/gmail/v1/users/me/threads/t1/trash' });
    await G({ resource: 'thread', operation: 'addLabels', threadId: 't1', labelIds: 'Label_1, STARRED' }); expect(last().body).toEqual({ addLabelIds: ['Label_1', 'STARRED'] });
    const e = await G({ resource: 'thread', operation: 'addLabels', threadId: 't1', labelIds: '' }); expect(e.status).toBe('error');
  });
  it('Reply: varsayılan tüm alıcılara (kendisi hariç), "Reply to Sender Only" yalnız göndericiye; aynı konuya gider', async () => {
    const orig = { id: 'o1', threadId: 'T7', labelIds: [], payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: 'Ali <ali@x.com>' }, { name: 'To', value: 'ben@y.com, Veli <veli@x.com>' }, { name: 'Cc', value: 'can@x.com' }, { name: 'Subject', value: 'Plan' }, { name: 'Message-ID', value: '<abc@x>' }], body: { data: b64('gövde') } } };
    reply = (r) => (r.url.endsWith('/profile') ? { json: { emailAddress: 'ben@y.com' } } : r.url.endsWith('/send') ? { json: { id: 's1' } } : r.url.includes('/threads/') ? { json: { id: 'T7', messages: [orig] } } : { json: orig });
    await G({ resource: 'message', operation: 'reply', messageId: 'o1', emailType: 'text', message: 'Tamam' });
    let m = Buffer.from(last().body.raw, 'base64url').toString('utf8');
    expect(last().body.threadId).toBe('T7'); expect(m).toContain('To: Ali <ali@x.com>'); expect(m).toContain('Cc: Veli <veli@x.com>, can@x.com'); expect(m).not.toContain('ben@y.com'); expect(m).toContain('Subject: Re: Plan'); expect(m).toContain('In-Reply-To: <abc@x>');
    await G({ resource: 'message', operation: 'reply', messageId: 'o1', emailType: 'text', message: 'Tamam', options: { replyToSenderOnly: true } });
    m = Buffer.from(last().body.raw, 'base64url').toString('utf8'); expect(m).not.toContain('Cc:');
    await G({ resource: 'thread', operation: 'reply', threadId: 'T7', emailType: 'text', message: 'Evet', messageSnippet: '' }); expect(last().url).toBe('/gmail/v1/users/me/messages/send');
  });
});
