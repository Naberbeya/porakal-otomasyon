// Gmail (K4): Gmail REST API v1 üzerinden ileti okuma/gönderme/etiketleme. Kimlik bilgisi: gmailOAuth2Api (kullanıcının kendi Google OAuth istemcisi).
// "API Base URL" alanı kök adresi değiştirir (varsayılan resmi adres); testler yerel sahte sunucuyla yapılır. Parametre/çıktı adları n8n'in Gmail düğümüne benzetilmiştir.
import { NodeOperationError, type ExecCtx, type NodeImpl } from '../context';
import type { Item } from '../types';

const trim = (u: string) => u.replace(/\/+$/, '');
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const b64urlDecode = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
const b64urlEncode = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
/** RFC 2047: ASCII dışı başlık değerleri UTF-8 base64 kodlanır. */
const encodeHeader = (v: string) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, 'utf8').toString('base64')}?=`);

function bodies(part: Json | undefined, out: { text: string; html: string }) {
  if (!part) return;
  if (part.mimeType === 'text/plain' && part.body?.data) out.text += b64urlDecode(part.body.data);
  else if (part.mimeType === 'text/html' && part.body?.data) out.html += b64urlDecode(part.body.data);
  for (const p of part.parts ?? []) bodies(p, out);
}

/** "Simplify" açıkken n8n'deki gibi: kimlik, etiketler, özet, üst bilgiler ve metin/HTML gövdesi. */
export function simplifyMessage(m: Json): Json {
  const headers: Record<string, string> = {};
  for (const h of m.payload?.headers ?? []) headers[String(h.name)] = String(h.value);
  const out = { text: '', html: '' };
  bodies(m.payload, out);
  if (!out.text && !out.html && m.payload?.body?.data) out.text = b64urlDecode(m.payload.body.data);
  const r: Json = { id: m.id, threadId: m.threadId, labelIds: m.labelIds ?? [], snippet: m.snippet ?? '' };
  for (const k of ['From', 'To', 'Cc', 'Bcc', 'Subject', 'Date', 'Message-ID', 'Reply-To']) if (headers[k] !== undefined) r[k] = headers[k];
  if (m.internalDate) r.internalDate = m.internalDate;
  r.text = out.text; r.html = out.html;
  return r;
}

const toEpoch = (v: string, what: string): number => {
  const t = Date.parse(v);
  if (Number.isNaN(t)) throw new NodeOperationError(`The "${what}" date is not valid`, 'Use a date like 2026-10-01 or 2026-10-01T09:00:00Z');
  return Math.floor(t / 1000);
};

function buildQuery(f: Json): { q: string; labelIds: string[]; includeSpamTrash: boolean } {
  const parts: string[] = [];
  if (String(f.q ?? '').trim()) parts.push(String(f.q).trim());
  if (String(f.sender ?? '').trim()) parts.push(`from:${String(f.sender).trim()}`);
  if (f.readStatus === 'unread') parts.push('is:unread'); else if (f.readStatus === 'read') parts.push('is:read');
  if (String(f.receivedAfter ?? '').trim()) parts.push(`after:${toEpoch(String(f.receivedAfter), 'Received After')}`);
  if (String(f.receivedBefore ?? '').trim()) parts.push(`before:${toEpoch(String(f.receivedBefore), 'Received Before')}`);
  return { q: parts.join(' '), labelIds: String(f.labelIds ?? '').split(',').map((s) => s.trim()).filter(Boolean), includeSpamTrash: !!f.includeSpamTrash };
}

async function gmail(ctx: Pick<ExecCtx, 'httpRequest'>, cred: Record<string, string>, method: string, path: string, opts: { qs?: Record<string, unknown>; body?: unknown } = {}): Promise<Json> {
  const base = trim(cred.baseUrl || 'https://gmail.googleapis.com');
  const res = await ctx.httpRequest({ method, url: `${base}/gmail/v1/users/me${path}`, headers: { authorization: `Bearer ${cred.accessToken}`, accept: 'application/json' }, qs: opts.qs, body: opts.body, timeoutMs: 30_000 });
  let j: Json = {};
  try { j = res.body.length ? JSON.parse(res.body.toString('utf8')) : {}; } catch { j = { raw: res.body.toString('utf8') }; }
  if (res.statusCode >= 400) {
    const e = j.error ?? {};
    throw new NodeOperationError(String(e.message ?? `Gmail request failed (HTTP ${res.statusCode})`), `Gmail error ${e.code ?? res.statusCode}${e.status ? ` (${e.status})` : ''}`);
  }
  return j;
}

function mime(opts: { to: string; subject: string; html: boolean; body: string; cc?: string; bcc?: string; from?: string; replyTo?: string; inReplyTo?: string; references?: string }): string {
  const h: string[] = [];
  if (opts.from) h.push(`From: ${opts.from}`);
  h.push(`To: ${opts.to}`);
  if (opts.cc) h.push(`Cc: ${opts.cc}`);
  if (opts.bcc) h.push(`Bcc: ${opts.bcc}`);
  if (opts.replyTo) h.push(`Reply-To: ${opts.replyTo}`);
  if (opts.inReplyTo) { h.push(`In-Reply-To: ${opts.inReplyTo}`); h.push(`References: ${opts.references ?? opts.inReplyTo}`); }
  h.push(`Subject: ${encodeHeader(opts.subject)}`, 'MIME-Version: 1.0', `Content-Type: text/${opts.html ? 'html' : 'plain'}; charset="UTF-8"`, 'Content-Transfer-Encoding: base64');
  return `${h.join('\r\n')}\r\n\r\n${Buffer.from(opts.body, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n')}`;
}

export async function perItem(ctx: ExecCtx, fn: (i: number) => Promise<Item[]>): Promise<Array<Item[] | null>> {
  const out: Item[] = [];
  const n = Math.max(ctx.inputItems().length, 1);
  for (let i = 0; i < n; i++) {
    try { out.push(...(await fn(i)).map((it) => ({ ...it, pairedItem: { item: i } }))); }
    catch (e) { if (!ctx.continueOnFail()) throw e; out.push({ json: { error: (e as Error).message }, pairedItem: { item: i } }); }
  }
  return [out];
}

export const need = (v: unknown, label: string, i: number) => { const s = String(v ?? '').trim(); if (!s) throw new NodeOperationError(`The "${label}" parameter is required`, undefined, i); return s; };

/** Gmail Trigger: Gmail Trigger süzgeçleriyle (Search, Sender, Read Status, Label IDs, Spam/Drafts) en yeni iletileri okur.
 *  `sinceMs` verilirse yalnız o andan sonra gelenler (yayın yoklaması); verilmezse son ileti (elle çalıştırma: n8n de tek ileti getirir). */
export async function pollGmail(ctx: Pick<ExecCtx, 'httpRequest'>, cred: Record<string, string>, p: { filters?: Json; simple?: boolean; maxResults?: number; sinceMs?: number }): Promise<Json[]> {
  const f = p.filters ?? {};
  const q = buildQuery({ ...f, receivedAfter: '', receivedBefore: '' });
  const qs: Record<string, unknown> = { maxResults: p.sinceMs === undefined ? 1 : Math.max(1, Math.min(Number(p.maxResults ?? 10), 100)), includeSpamTrash: q.includeSpamTrash };
  const parts = [q.q, p.sinceMs === undefined ? '' : `after:${Math.floor(p.sinceMs / 1000)}`].filter(Boolean);
  if (parts.length) qs.q = parts.join(' ');
  if (q.labelIds.length) qs.labelIds = q.labelIds;
  const list = await gmail(ctx, cred, 'GET', '/messages', { qs });
  const out: Json[] = [];
  for (const m of list.messages ?? []) {
    const full = await gmail(ctx, cred, 'GET', `/messages/${encodeURIComponent(String(m.id))}`, { qs: { format: 'full' } });
    if (!f.includeDrafts && (full.labelIds ?? []).includes('DRAFT')) continue;
    if (p.sinceMs !== undefined && Number(full.internalDate ?? 0) <= p.sinceMs) continue; // `after:` saniye çözünürlüklü; kesin süzgeç burada
    out.push(full);
  }
  return out.sort((a, b) => Number(a.internalDate ?? 0) - Number(b.internalDate ?? 0));
}

const gmailTriggerImpl: NodeImpl = {
  execute: async (ctx) => {
    const cred = await ctx.getCredential('gmailOAuth2Api');
    const msgs = await pollGmail(ctx, cred, { filters: ctx.param<Json>('filters', 0, {}) ?? {}, maxResults: 1 });
    if (!msgs.length) throw new NodeOperationError('No emails found', 'Check the Filters (for example set Read Status to “Unread and read emails”) or send yourself a message, then run the step again.');
    const simple = ctx.param<boolean>('simple', 0, true);
    return [msgs.map((m) => ({ json: simple ? simplifyMessage(m) : m }))];
  },
};

/** Kullanıcının kendi adresi (yanıt-tümüne yanıtta kendimizi alıcıdan çıkarmak için). */
async function myAddress(ctx: ExecCtx, cred: Record<string, string>): Promise<string> {
  try { return String((await gmail(ctx, cred, 'GET', '/profile')).emailAddress ?? '').toLowerCase(); } catch { return ''; }
}
const addrs = (v: unknown) => String(v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const bare = (a: string) => (a.match(/<([^>]+)>/)?.[1] ?? a).trim().toLowerCase();

/** Gelen iletiyi yanıtlar (n8n: varsayılan tüm alıcılara; "Reply to Sender Only" yalnız göndericiye). Aynı konuya (threadId) gider. */
async function replyTo(ctx: ExecCtx, cred: Record<string, string>, orig: Json, i: number): Promise<Json> {
  const o = ctx.param<Json>('options', i, {}) ?? {};
  const subj = String(orig.Subject ?? '');
  const sender = String(orig['Reply-To'] ?? orig.From ?? '');
  let cc = addrs(o.ccList);
  if (!o.replyToSenderOnly) {
    const me = await myAddress(ctx, cred);
    const others = [...addrs(orig.To), ...addrs(orig.Cc)].filter((a) => bare(a) !== me && bare(a) !== bare(sender));
    cc = [...new Set([...others, ...cc])];
  }
  const raw = mime({
    to: sender, subject: /^re:/i.test(subj) ? subj : `Re: ${subj}`, html: ctx.param<string>('emailType', i, 'html') === 'html', body: String(ctx.param('message', i, '')),
    cc: cc.join(', ') || undefined, bcc: o.bccList || undefined, replyTo: o.replyTo || undefined, from: o.fromAlias ? String(o.fromAlias) : o.senderName ? `${encodeHeader(String(o.senderName))} <me>` : undefined,
    inReplyTo: orig['Message-ID'],
  });
  return gmail(ctx, cred, 'POST', '/messages/send', { body: { raw: b64urlEncode(raw), threadId: orig.threadId } });
}

/** Gönderilecek/taslak ileti gövdesi (Send ve Draft Create ortak). */
function composed(ctx: ExecCtx, i: number): string {
  const o = ctx.param<Json>('options', i, {}) ?? {};
  return mime({
    to: need(ctx.param('sendTo', i), 'To', i), subject: String(ctx.param('subject', i, '')), html: ctx.param<string>('emailType', i, 'html') === 'html', body: String(ctx.param('message', i, '')),
    cc: o.ccList, bcc: o.bccList, replyTo: o.replyTo, from: o.fromAlias ? String(o.fromAlias) : o.senderName ? `${encodeHeader(String(o.senderName))} <me>` : undefined,
  });
}

const csv = (v: unknown) => String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/** Sayfalı liste: `all` ise bitene kadar, değilse `limit` kadar. */
async function paged(ctx: ExecCtx, cred: Record<string, string>, path: string, key: string, all: boolean, limit: number, base: Record<string, unknown> = {}): Promise<Json[]> {
  const out: Json[] = [];
  let pageToken: string | undefined;
  do {
    const qs: Record<string, unknown> = { ...base, maxResults: all ? 100 : Math.min(limit - out.length, 100) };
    if (pageToken) qs.pageToken = pageToken;
    const j = await gmail(ctx, cred, 'GET', path, { qs });
    out.push(...(j[key] ?? []));
    pageToken = j.nextPageToken as string | undefined;
  } while (pageToken && (all || out.length < limit));
  return all ? out : out.slice(0, limit);
}

const gmailImpl: NodeImpl = {
  execute: async (ctx) => {
    const cred = await ctx.getCredential('gmailOAuth2Api');
    return perItem(ctx, async (i) => {
      const resource = ctx.param<string>('resource', i, 'message');
      const op = ctx.param<string>('operation', i, resource === 'message' ? 'send' : resource === 'draft' ? 'create' : 'getAll');
      const all = () => ctx.param<boolean>('returnAll', i, false);
      const limit = () => Math.max(1, Number(ctx.param('limit', i, 50)));
      const simple = () => ctx.param<boolean>('simple', i, true);
      const ok = { success: true };
      const unsupported = () => new NodeOperationError(`The operation "${op}" is not supported for ${resource}`, undefined, i);

      if (resource === 'label') {
        if (op === 'getAll') {
          const labels: Json[] = (await gmail(ctx, cred, 'GET', '/labels')).labels ?? [];
          return (all() ? labels : labels.slice(0, limit())).map((l) => ({ json: l }));
        }
        if (op === 'create') {
          const o = ctx.param<Json>('options', i, {}) ?? {};
          const body: Json = { name: need(ctx.param('name', i), 'Name', i), labelListVisibility: o.labelListVisibility ?? 'labelShow', messageListVisibility: o.messageListVisibility ?? 'show' };
          return [{ json: await gmail(ctx, cred, 'POST', '/labels', { body }) }];
        }
        const id = need(ctx.param('labelId', i), 'Label ID', i);
        if (op === 'get') return [{ json: await gmail(ctx, cred, 'GET', `/labels/${encodeURIComponent(id)}`) }];
        if (op === 'delete') { await gmail(ctx, cred, 'DELETE', `/labels/${encodeURIComponent(id)}`); return [{ json: ok }]; }
        throw unsupported();
      }

      if (resource === 'draft') {
        if (op === 'create') {
          const o = ctx.param<Json>('options', i, {}) ?? {};
          const message: Json = { raw: b64urlEncode(composed(ctx, i)) };
          if (o.threadId) message.threadId = o.threadId;
          return [{ json: await gmail(ctx, cred, 'POST', '/drafts', { body: { message } }) }];
        }
        if (op === 'getAll') {
          const drafts = await paged(ctx, cred, '/drafts', 'drafts', all(), limit());
          const out: Item[] = [];
          for (const d of drafts) { const full = await gmail(ctx, cred, 'GET', `/drafts/${encodeURIComponent(String(d.id))}`, { qs: { format: 'full' } }); out.push({ json: simple() ? { id: full.id, ...simplifyMessage(full.message ?? {}) } : full }); }
          return out;
        }
        const id = need(ctx.param('messageId', i), 'Draft ID', i);
        if (op === 'get') { const full = await gmail(ctx, cred, 'GET', `/drafts/${encodeURIComponent(id)}`, { qs: { format: 'full' } }); return [{ json: simple() ? { id: full.id, ...simplifyMessage(full.message ?? {}) } : full }]; }
        if (op === 'delete') { await gmail(ctx, cred, 'DELETE', `/drafts/${encodeURIComponent(id)}`); return [{ json: ok }]; }
        throw unsupported();
      }

      if (resource === 'thread') {
        if (op === 'getAll') {
          const f = buildQuery(ctx.param<Json>('filters', i, {}) ?? {});
          const base: Record<string, unknown> = { includeSpamTrash: f.includeSpamTrash };
          if (f.q) base.q = f.q;
          if (f.labelIds.length) base.labelIds = f.labelIds;
          const threads = await paged(ctx, cred, '/threads', 'threads', all(), limit(), base);
          return threads.map((t) => ({ json: t }));
        }
        const id = need(ctx.param('threadId', i), 'Thread ID', i);
        const path = `/threads/${encodeURIComponent(id)}`;
        if (op === 'get') {
          const t = await gmail(ctx, cred, 'GET', path, { qs: { format: 'full' } });
          return [{ json: simple() ? { id: t.id, historyId: t.historyId, messages: (t.messages ?? []).map(simplifyMessage) } : t }];
        }
        if (op === 'delete') { await gmail(ctx, cred, 'DELETE', path); return [{ json: ok }]; }
        if (op === 'trash' || op === 'untrash') return [{ json: await gmail(ctx, cred, 'POST', `${path}/${op}`) }];
        if (op === 'addLabels' || op === 'removeLabels') {
          const labels = csv(ctx.param('labelIds', i, ''));
          if (!labels.length) throw new NodeOperationError('The "Label Names or IDs" parameter is required', undefined, i);
          return [{ json: await gmail(ctx, cred, 'POST', `${path}/modify`, { body: op === 'addLabels' ? { addLabelIds: labels } : { removeLabelIds: labels } }) }];
        }
        if (op === 'reply') {
          const t = await gmail(ctx, cred, 'GET', path, { qs: { format: 'full' } });
          const snippet = String(ctx.param('messageSnippet', i, '')).trim();
          const msgs: Json[] = t.messages ?? [];
          const target = (snippet && msgs.find((m) => String(m.snippet ?? '').startsWith(snippet.slice(0, 40)))) || msgs.at(-1);
          if (!target) throw new NodeOperationError('The thread has no messages to reply to', undefined, i);
          return [{ json: await replyTo(ctx, cred, simplifyMessage(target), i) }];
        }
        throw unsupported();
      }

      if (op === 'getAll') {
        const f = buildQuery(ctx.param<Json>('filters', i, {}) ?? {});
        const base: Record<string, unknown> = { includeSpamTrash: f.includeSpamTrash };
        if (f.q) base.q = f.q;
        if (f.labelIds.length) base.labelIds = f.labelIds;
        const ids = await paged(ctx, cred, '/messages', 'messages', all(), limit(), base);
        const out: Item[] = [];
        for (const m of ids) {
          const full = await gmail(ctx, cred, 'GET', `/messages/${encodeURIComponent(String(m.id))}`, { qs: { format: 'full' } });
          out.push({ json: simple() ? simplifyMessage(full) : full });
        }
        return out;
      }

      if (op === 'send') return [{ json: await gmail(ctx, cred, 'POST', '/messages/send', { body: { raw: b64urlEncode(composed(ctx, i)) } }) }];

      const id = need(ctx.param('messageId', i), 'Message ID', i);
      const path = `/messages/${encodeURIComponent(id)}`;
      if (op === 'get') { const m = await gmail(ctx, cred, 'GET', path, { qs: { format: 'full' } }); return [{ json: simple() ? simplifyMessage(m) : m }]; }
      if (op === 'delete') { await gmail(ctx, cred, 'DELETE', path); return [{ json: ok }]; }
      if (op === 'reply') return [{ json: await replyTo(ctx, cred, simplifyMessage(await gmail(ctx, cred, 'GET', path, { qs: { format: 'full' } })), i) }];
      const labels = csv(ctx.param('labelIds', i, ''));
      const modify = op === 'markAsRead' ? { removeLabelIds: ['UNREAD'] } : op === 'markAsUnread' ? { addLabelIds: ['UNREAD'] } : op === 'addLabels' ? { addLabelIds: labels } : op === 'removeLabels' ? { removeLabelIds: labels } : null;
      if (!modify) throw unsupported();
      if ((op === 'addLabels' || op === 'removeLabels') && !labels.length) throw new NodeOperationError('The "Label Names or IDs" parameter is required', undefined, i);
      return [{ json: await gmail(ctx, cred, 'POST', `${path}/modify`, { body: modify }) }];
    });
  },
};

export const gmailImpls: Record<string, NodeImpl> = { 'n8n-nodes-base.gmail': gmailImpl, 'n8n-nodes-base.gmailTrigger': gmailTriggerImpl };
