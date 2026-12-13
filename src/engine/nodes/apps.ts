// Uygulama düğümleri (K4): Telegram, Slack, Discord — yalnız ileti gönderme/düzenleme/silme.
// Kimlik bilgisindeki "Base URL" alanı API kök adresini değiştirir (varsayılan resmi adres); testler yerel sahte sunucuyla yapılır.
import { NodeOperationError, type ExecCtx, type NodeImpl } from '../context';
import type { Item } from '../types';

const trim = (u: string) => u.replace(/\/+$/, '');
const parse = (b: Buffer): Record<string, any> => { try { return JSON.parse(b.toString('utf8')) as Record<string, any>; } catch { return { raw: b.toString('utf8') }; } }; // eslint-disable-line @typescript-eslint/no-explicit-any

async function perItem(ctx: ExecCtx, fn: (i: number) => Promise<Item[]>): Promise<Array<Item[] | null>> {
  const out: Item[] = [];
  const n = Math.max(ctx.inputItems().length, 1);
  for (let i = 0; i < n; i++) {
    try { out.push(...(await fn(i)).map((it) => ({ ...it, pairedItem: { item: i } }))); }
    catch (e) { if (!ctx.continueOnFail()) throw e; out.push({ json: { error: (e as Error).message }, pairedItem: { item: i } }); }
  }
  return [out];
}

const telegram: NodeImpl = {
  execute: async (ctx) => {
    const cred = await ctx.getCredential('telegramApi');
    const base = trim(cred.baseUrl || 'https://api.telegram.org');
    return perItem(ctx, async (i) => {
      const op = ctx.param<string>('operation', i, 'sendMessage');
      const chat = String(ctx.param('chatId', i, '')).trim();
      if (!chat) throw new NodeOperationError('The "Chat ID" parameter is required', undefined, i);
      const body: Record<string, unknown> = { chat_id: chat };
      let method = 'sendMessage';
      if (op === 'deleteMessage') { method = 'deleteMessage'; body.message_id = Number(ctx.param('messageId', i)); }
      else {
        const text = String(ctx.param('text', i, ''));
        if (!text) throw new NodeOperationError('The "Text" parameter is required', undefined, i);
        body.text = text;
        const extra = ctx.param<Record<string, unknown>>('additionalFields', i, {}) ?? {};
        for (const [k, v] of Object.entries(extra)) if (v !== '' && v !== 0 && v !== false) body[k] = v;
        if (op === 'editMessageText') { method = 'editMessageText'; body.message_id = Number(ctx.param('messageId', i)); }
      }
      const res = await ctx.httpRequest({ method: 'POST', url: `${base}/bot${cred.accessToken}/${method}`, body, timeoutMs: 30_000 });
      const j = parse(res.body);
      if (!j.ok) throw new NodeOperationError(String(j.description ?? `Telegram request failed (HTTP ${res.statusCode})`), `Telegram error code ${j.error_code ?? res.statusCode}`, i);
      return [{ json: typeof j.result === 'object' && j.result !== null ? (j.result as Record<string, unknown>) : { ok: true, result: j.result } }];
    });
  },
};

const slack: NodeImpl = {
  execute: async (ctx) => {
    const cred = await ctx.getCredential('slackApi');
    const base = trim(cred.baseUrl || 'https://slack.com/api');
    return perItem(ctx, async (i) => {
      const op = ctx.param<string>('operation', i, 'post');
      const channel = String(ctx.param('channelId', i, '')).trim();
      if (!channel) throw new NodeOperationError('The "Channel" parameter is required', undefined, i);
      const body: Record<string, unknown> = { channel };
      let method = 'chat.postMessage';
      if (op === 'delete') { method = 'chat.delete'; body.ts = String(ctx.param('ts', i)); }
      else {
        body.text = String(ctx.param('text', i, ''));
        if (op === 'update') { method = 'chat.update'; body.ts = String(ctx.param('ts', i)); }
        else {
          const o = ctx.param<Record<string, unknown>>('otherOptions', i, {}) ?? {};
          if (o.thread_ts) body.thread_ts = String(o.thread_ts);
          if (o.mrkdwn === false) body.mrkdwn = false;
        }
      }
      const res = await ctx.httpRequest({ method: 'POST', url: `${base}/${method}`, headers: { authorization: `Bearer ${cred.accessToken}` }, body, timeoutMs: 30_000 });
      const j = parse(res.body);
      if (!j.ok) throw new NodeOperationError(`Slack error response: "${String(j.error ?? res.statusMessage)}"`, j.error === 'not_in_channel' ? 'Invite the bot to the channel first.' : undefined, i);
      return [{ json: j }];
    });
  },
};

const discord: NodeImpl = {
  execute: async (ctx) => {
    const bot = ctx.param<string>('authentication', 0, 'webhook') === 'botToken';
    const cred = await ctx.getCredential(bot ? 'discordBotApi' : 'discordWebhookApi');
    return perItem(ctx, async (i) => {
      const content = String(ctx.param('content', i, ''));
      if (!content) throw new NodeOperationError('The "Message" parameter is required', undefined, i);
      if (content.length > 2000) throw new NodeOperationError('The message is too long', 'Discord allows at most 2000 characters.', i);
      const o = ctx.param<Record<string, unknown>>('options', i, {}) ?? {};
      const body: Record<string, unknown> = { content };
      if (o.tts) body.tts = true;
      let url: string; const headers: Record<string, string> = {};
      if (bot) {
        const channel = String(ctx.param('channelId', i, '')).trim();
        if (!channel) throw new NodeOperationError('The "Channel ID" parameter is required', undefined, i);
        url = `${trim(cred.baseUrl || 'https://discord.com/api/v10')}/channels/${encodeURIComponent(channel)}/messages`;
        headers.authorization = `Bot ${cred.token}`;
      } else {
        if (o.username) body.username = String(o.username);
        const hook = new URL(String(cred.webhookUri ?? ''));
        hook.searchParams.set('wait', 'true');
        url = hook.toString();
      }
      const res = await ctx.httpRequest({ method: 'POST', url, headers, body, timeoutMs: 30_000 });
      const j = parse(res.body);
      if (res.statusCode >= 400) throw new NodeOperationError(String(j.message ?? `Discord request failed (HTTP ${res.statusCode})`), j.code !== undefined ? `Discord error code ${j.code}` : undefined, i);
      return [{ json: j }];
    });
  },
};

/** Telegram Trigger yoklaması: getUpdates (n8n webhook kullanır; masaüstünde genel adres olmadığı için yoklama). `offset` verilmezse yalnız en son güncelleme (elle çalıştırma);
 *  `next` = sonraki offset (süzgeçten geçmeyenler dahil son update_id + 1). Bot'ta webhook kuruluysa Telegram 409 döner (bu uç iki yöntemi birlikte kabul etmez). */
export async function pollTelegram(ctx: Pick<ExecCtx, 'httpRequest'>, cred: Record<string, string>, p: { offset?: number; updates?: string[]; chatIds?: string; userIds?: string }): Promise<{ updates: Array<Record<string, any>>; next: number | null }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const base = trim(cred.baseUrl || 'https://api.telegram.org');
  const body: Record<string, unknown> = { offset: p.offset ?? -1, limit: p.offset === undefined ? 1 : 100, timeout: 0 };
  if (p.updates?.length) body.allowed_updates = p.updates;
  const res = await ctx.httpRequest({ method: 'POST', url: `${base}/bot${cred.accessToken}/getUpdates`, body, timeoutMs: 30_000 });
  const j = parse(res.body);
  if (!j.ok) {
    const conflict = j.error_code === 409;
    throw new NodeOperationError(String(j.description ?? `Telegram request failed (HTTP ${res.statusCode})`), conflict ? 'This bot has a webhook set (for example by n8n Cloud). Remove it with deleteWebhook, or use a different bot, to poll updates here.' : `Telegram error code ${j.error_code ?? res.statusCode}`);
  }
  const all = (j.result as Array<Record<string, any>>) ?? []; // eslint-disable-line @typescript-eslint/no-explicit-any
  const ids = (v?: string) => new Set(String(v ?? '').split(',').map((x) => x.trim()).filter(Boolean));
  const chats = ids(p.chatIds), users = ids(p.userIds);
  const kept = all.filter((u) => {
    const m = Object.values(u).find((v) => v && typeof v === 'object') as Record<string, any> | undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
    const chatOk = !chats.size || chats.has(String(m?.chat?.id ?? m?.message?.chat?.id ?? ''));
    const userOk = !users.size || users.has(String(m?.from?.id ?? ''));
    return chatOk && userOk;
  });
  return { updates: kept, next: all.length ? Math.max(...all.map((u) => Number(u.update_id))) + 1 : null };
}

const telegramTrigger: NodeImpl = {
  execute: async (ctx) => {
    const cred = await ctx.getCredential('telegramApi');
    const f = ctx.param<Record<string, unknown>>('additionalFields', 0, {}) ?? {};
    const { updates } = await pollTelegram(ctx, cred, { updates: ctx.param<string[]>('updates', 0, ['message']), chatIds: String(f.chatIds ?? ''), userIds: String(f.userIds ?? '') });
    if (!updates.length) throw new NodeOperationError('No updates found', 'Send a message to your bot in Telegram, then run the step again.');
    return [updates.map((u) => ({ json: u }))];
  },
};

export const appImpls: Record<string, NodeImpl> = {
  'n8n-nodes-base.telegramTrigger': telegramTrigger,
  'n8n-nodes-base.telegram': telegram,
  'n8n-nodes-base.slack': slack,
  'n8n-nodes-base.discord': discord,
};
