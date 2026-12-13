import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { getNodeType } from '../../nodes/registry';
import type { Connections, WorkflowNode } from '../../shared/types';
import { executeWorkflow } from '../executor';
import { NODE_IMPLS } from '.';
import type { Item } from '../types';

// Yerel sahte Telegram/Slack/Discord uçları (gerçek HTTP). Gerçek hizmetlere istek atılmaz.
interface Req { method: string; url: string; headers: http.IncomingHttpHeaders; body: any } // eslint-disable-line @typescript-eslint/no-explicit-any
let server: http.Server; let base = '';
const seen: Req[] = [];
let reply: (r: Req) => { status?: number; json: unknown } = () => ({ json: {} });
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
const run = async (type: string, parameters: Record<string, unknown>, cred: Record<string, string>, extra: Partial<WorkflowNode> = {}, items: unknown[] = [{}]) => {
  const nodes: WorkflowNode[] = [
    { id: '1', name: 'Seed', type: B + 'code', typeVersion: 2, position: [0, 0], parameters: { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: `return ${JSON.stringify(items)}.map((j) => ({ json: j }));` } },
    { id: '2', name: 'App', type: B + type, typeVersion: getNodeType(B + type)?.typeVersion ?? 1, position: [200, 0], parameters, ...extra },
  ];
  const t: Connections = { Seed: { main: [[{ node: 'App', type: 'main', index: 0 }]] } };
  const trig: WorkflowNode = { id: '0', name: 'T', type: B + 'manualTrigger', typeVersion: 1, position: [-200, 0], parameters: {} };
  t.T = { main: [[{ node: 'Seed', type: 'main', index: 0 }]] };
  // getCredential her türe aynı veriyi döner; düğümde seçili kimlik bilgisi `withCred` ile verilir
  const r = await executeWorkflow({ workflow: { name: 't', nodes: [trig, ...nodes], connections: t }, mode: 'manual', impls: NODE_IMPLS, getCredential: async () => cred });
  const last = r.runData.App?.at(-1);
  return { r, items: (last?.data.main[0] ?? []) as Item[] };
};
const withCred = (type: string) => ({ credentials: { [type]: { id: 'c', name: 'c' } } });

describe('Telegram', () => {
  it('sendMessage: URL, gövde ve çıktı (result)', async () => {
    reply = () => ({ json: { ok: true, result: { message_id: 7, chat: { id: 42 }, text: 'selam' } } });
    const { r, items } = await run('telegram', { operation: 'sendMessage', chatId: '42', text: '={{ "se" + "lam" }}', additionalFields: { parse_mode: 'HTML', disable_notification: true } }, { accessToken: 'TOK', baseUrl: base }, withCred('telegramApi'));
    expect(r.status).toBe('success');
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/botTOK/sendMessage', body: { chat_id: '42', text: 'selam', parse_mode: 'HTML', disable_notification: true } });
    expect(items[0].json).toEqual({ message_id: 7, chat: { id: 42 }, text: 'selam' });
  });
  it('Telegram hatası açıklamayı taşır', async () => {
    reply = () => ({ status: 400, json: { ok: false, error_code: 400, description: 'Bad Request: chat not found' } });
    const { r } = await run('telegram', { operation: 'sendMessage', chatId: '1', text: 'x' }, { accessToken: 'T', baseUrl: base }, withCred('telegramApi'));
    expect(r.status).toBe('error');
    expect(r.error!.message).toBe('Bad Request: chat not found');
    expect(r.error!.description).toBe('Telegram error code 400');
  });
  it('editMessageText ve deleteMessage doğru yöntemi çağırır; boş metin reddedilir', async () => {
    reply = () => ({ json: { ok: true, result: true } });
    await run('telegram', { operation: 'editMessageText', chatId: '1', messageId: '5', text: 'yeni' }, { accessToken: 'T', baseUrl: base }, withCred('telegramApi'));
    const del = await run('telegram', { operation: 'deleteMessage', chatId: '1', messageId: '5' }, { accessToken: 'T', baseUrl: base }, withCred('telegramApi'));
    expect(seen.map((s) => s.url)).toEqual(['/botT/editMessageText', '/botT/deleteMessage']);
    expect(seen[0].body.message_id).toBe(5);
    expect(del.items[0].json).toEqual({ ok: true, result: true });
    const empty = await run('telegram', { operation: 'sendMessage', chatId: '1', text: '' }, { accessToken: 'T', baseUrl: base }, withCred('telegramApi'));
    expect(empty.r.error!.message).toBe('The "Text" parameter is required');
  });
  it('öğe başına bir ileti; continueOnFail hatayı öğeye yazar', async () => {
    let n = 0;
    reply = () => (++n === 2 ? { status: 403, json: { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' } } : { json: { ok: true, result: { message_id: n } } });
    const { r, items } = await run('telegram', { chatId: '1', text: '={{ $json.t }}' }, { accessToken: 'T', baseUrl: base }, { ...withCred('telegramApi'), onError: 'continueRegularOutput' }, [{ t: 'a' }, { t: 'b' }, { t: 'c' }]);
    expect(r.status).toBe('success');
    expect(seen.map((s) => s.body.text)).toEqual(['a', 'b', 'c']);
    expect(items.map((i) => i.json.error ?? i.json.message_id)).toEqual([1, 'Forbidden: bot was blocked by the user', 3]);
  });
});

describe('Slack', () => {
  it('post: Bearer başlığı, kanal+metin+thread; çıktı Slack yanıtı', async () => {
    reply = () => ({ json: { ok: true, channel: 'C1', ts: '1.2', message: { text: 'merhaba' } } });
    const { items } = await run('slack', { operation: 'post', channelId: 'C1', text: 'merhaba', otherOptions: { thread_ts: '9.9' } }, { accessToken: 'xoxb-t', baseUrl: base }, withCred('slackApi'));
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/chat.postMessage', body: { channel: 'C1', text: 'merhaba', thread_ts: '9.9' } });
    expect(seen[0].headers.authorization).toBe('Bearer xoxb-t');
    expect(items[0].json).toEqual({ ok: true, channel: 'C1', ts: '1.2', message: { text: 'merhaba' } });
  });
  it('ok:false → n8n biçimli hata; update/delete yöntemleri', async () => {
    reply = () => ({ json: { ok: false, error: 'not_in_channel' } });
    const e = await run('slack', { channelId: 'C1', text: 'x' }, { accessToken: 't', baseUrl: base }, withCred('slackApi'));
    expect(e.r.error!.message).toBe('Slack error response: "not_in_channel"');
    expect(e.r.error!.description).toContain('Invite the bot');
    reply = () => ({ json: { ok: true } });
    await run('slack', { operation: 'update', channelId: 'C1', ts: '1.2', text: 'yeni' }, { accessToken: 't', baseUrl: base }, withCred('slackApi'));
    await run('slack', { operation: 'delete', channelId: 'C1', ts: '1.2' }, { accessToken: 't', baseUrl: base }, withCred('slackApi'));
    expect(seen.slice(1).map((s) => [s.url, s.body])).toEqual([['/chat.update', { channel: 'C1', text: 'yeni', ts: '1.2' }], ['/chat.delete', { channel: 'C1', ts: '1.2' }]]);
  });
});

describe('Discord', () => {
  it('webhook: wait=true, kullanıcı adı, çıktı ileti nesnesi', async () => {
    reply = () => ({ json: { id: '99', content: 'merhaba', channel_id: '5' } });
    const { items } = await run('discord', { authentication: 'webhook', content: 'merhaba', options: { username: 'Bot', tts: true } }, { webhookUri: `${base}/api/webhooks/1/abc` }, withCred('discordWebhookApi'));
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/api/webhooks/1/abc?wait=true', body: { content: 'merhaba', username: 'Bot', tts: true } });
    expect(items[0].json).toEqual({ id: '99', content: 'merhaba', channel_id: '5' });
  });
  it('bot: "Bot <token>" başlığı ve kanal yolu; API hatası iletisi', async () => {
    reply = () => ({ status: 403, json: { message: 'Missing Access', code: 50001 } });
    const { r } = await run('discord', { authentication: 'botToken', channelId: '123', content: 'x' }, { token: 'BT', baseUrl: base }, withCred('discordBotApi'));
    expect(seen[0].url).toBe('/channels/123/messages');
    expect(seen[0].headers.authorization).toBe('Bot BT');
    expect(r.error!.message).toBe('Missing Access');
    expect(r.error!.description).toBe('Discord error code 50001');
  });
  it('2000 karakterden uzun ileti reddedilir (istek atılmaz)', async () => {
    const { r } = await run('discord', { authentication: 'webhook', content: 'a'.repeat(2001) }, { webhookUri: `${base}/api/webhooks/1/abc` }, withCred('discordWebhookApi'));
    expect(r.error!.message).toBe('The message is too long');
    expect(seen).toHaveLength(0);
  });
});

describe('Telegram Trigger (getUpdates yoklaması)', () => {
  const cred = () => ({ accessToken: 'BOT', baseUrl: base });
  const upd = (id: number, chat: number, user: number, text: string) => ({ update_id: id, message: { message_id: id, chat: { id: chat }, from: { id: user }, text } });
  it('elle çalıştırma: en son güncellemeyi (offset -1, limit 1) getirir; yoksa yönlendirici hata', async () => {
    reply = () => ({ json: { ok: true, result: [upd(7, 1, 2, 'merhaba')] } });
    const { r, items } = await run('telegramTrigger', { updates: ['message'] }, cred(), withCred('telegramApi'));
    expect(r.status).toBe('success'); expect(items[0].json.update_id).toBe(7);
    expect(seen[0].url).toBe('/botBOT/getUpdates'); expect(seen[0].body).toMatchObject({ offset: -1, limit: 1, allowed_updates: ['message'] });
    reply = () => ({ json: { ok: true, result: [] } });
    const none = await run('telegramTrigger', { updates: ['message'] }, cred(), withCred('telegramApi'));
    expect(none.r.error?.message).toBe('No updates found');
  });
  it('yoklama: offset ile çağırır, sohbet/kullanıcı süzgeci uygular, sonraki offset süzülenleri de geçer', async () => {
    const { pollTelegram } = await import('./apps');
    const { defaultHttp } = await import('../executor');
    reply = () => ({ json: { ok: true, result: [upd(10, 1, 2, 'a'), upd(11, 5, 2, 'b'), upd(12, 1, 9, 'c')] } });
    const r = await pollTelegram({ httpRequest: defaultHttp }, cred(), { offset: 10, chatIds: '1', userIds: '2' });
    expect(seen[0].body).toMatchObject({ offset: 10, limit: 100 });
    expect(r.updates.map((u) => u.update_id)).toEqual([10]); expect(r.next).toBe(13);
    reply = () => ({ json: { ok: true, result: [] } });
    expect((await pollTelegram({ httpRequest: defaultHttp }, cred(), { offset: 13 })).next).toBeNull();
  });
  it('409 (webhook kurulu) anlaşılır iletiyle hata verir', async () => {
    const { pollTelegram } = await import('./apps');
    const { defaultHttp } = await import('../executor');
    reply = () => ({ status: 409, json: { ok: false, error_code: 409, description: 'Conflict: can\'t use getUpdates method while webhook is active' } });
    await expect(pollTelegram({ httpRequest: defaultHttp }, cred(), { offset: 1 })).rejects.toThrow(/webhook is active/);
  });
});
