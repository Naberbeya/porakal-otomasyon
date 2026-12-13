// Ödeme raporu ve abonelik takibi düğümleri. Kanıtlar giriş öğelerinden (Gmail API iletisi / .eml ikili / Drive dosya kaydı /
// elle kayıt) ve uygulamanın yerel kanıt deposundan (SQLite, "Abonelikler" ekranından içe aktarılanlar) gelir.
// Dış sisteme hiçbir şey yazılmaz: e-posta gönderilmez, Drive değişmez, abonelik iptal edilmez. Bildirim metni `text` alanında
// üretilir; gönderimi (ör. Telegram düğümü) kullanıcı iş akışında bağlar.
import { NodeOperationError, type ExecCtx, type NodeImpl } from '../context';
import type { Item } from '../types';
import {
  buildReport, computeAlerts, dedupeEvidence, deriveSubscriptions, MISSING_SOURCES, normalizeRecord, parseImportFile,
  type AlertType, type NormalizeResult, type PaymentEvidence,
} from '../lib/subscriptions';

const EVIDENCE_KEYS = ['subject', 'payload', 'name', 'provider', 'service', 'amount', 'mimeType'];

/** Giriş öğelerinden kanıt çıkarır. Tetikleyici öğeleri (boş, zaman damgası, webhook başlıkları) sessizce yok sayılır. */
function collect(ctx: ExecCtx): { evidence: PaymentEvidence[]; skipped: string[] } {
  const evidence: PaymentEvidence[] = [], skipped: string[] = [];
  const take = (r: NormalizeResult) => { if ('evidence' in r) evidence.push(r.evidence); else skipped.push(r.skipped); };
  const items = ctx.inputItems();
  items.forEach((item, i) => {
    const prop = String(ctx.param('options.binaryPropertyName', i, 'data'));
    const bin = item.binary?.[prop];
    if (bin) {
      const parsed = parseImportFile(bin.fileName ?? `dosya.${bin.fileExtension ?? 'eml'}`, Buffer.from(bin.data, 'base64'));
      if (parsed.error) skipped.push(parsed.error);
      parsed.results.forEach(take);
      return;
    }
    const j = item.json;
    const body = (j.body ?? null) as unknown;
    const lists = [j.messages, j.files, Array.isArray(body) ? body : (body as Record<string, unknown> | null)?.messages, (body as Record<string, unknown> | null)?.files].filter(Array.isArray) as unknown[][];
    if (lists.length) { for (const l of lists) l.map(normalizeRecord).forEach(take); return; }
    if (EVIDENCE_KEYS.some((k) => k in j)) take(normalizeRecord(j));
  });
  return { evidence, skipped };
}

function referenceDate(ctx: ExecCtx): Date {
  const v = String(ctx.param('options.referenceDate', 0, '') ?? '').trim();
  if (!v) return new Date();
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new NodeOperationError(`Invalid reference date: ${v}`, 'Use an ISO date such as 2026-10-28.');
  return d;
}

/** Girişten gelen kanıtları kaydeder (isteğe bağlı) ve depodakilerle birleştirir. */
function gather(ctx: ExecCtx, includeStored: boolean, save: boolean) {
  const { evidence, skipped } = collect(ctx);
  const store = ctx.subscriptionStore();
  let saved = { added: 0, existing: 0 };
  if (save && store && evidence.length) saved = store.saveEvidence(evidence, 'workflow');
  const all = includeStored && store ? [...store.listEvidence(), ...evidence] : evidence;
  return { all, fromInput: evidence.length, saved, skipped, store };
}

const paymentReport: NodeImpl = {
  execute: async (ctx) => {
    const includeStored = Boolean(ctx.param('includeStored', 0, true));
    const { all, fromInput, saved, skipped } = gather(ctx, includeStored, Boolean(ctx.param('saveEvidence', 0, true)));
    const now = referenceDate(ctx);
    const upcomingDays = Math.max(0, Number(ctx.param('upcomingDays', 0, 14)) || 0);
    const period = String(ctx.param('period', 0, '') ?? '').trim();
    if (period && !/^\d{4}-\d{2}$/.test(period)) throw new NodeOperationError(`Invalid period: ${period}`, 'Use the YYYY-MM format, e.g. 2026-10. Leave empty for the current month.');
    const output = ctx.param<string>('output', 0, 'report');
    const pairedItem = ctx.inputItems().map((_, i) => ({ item: i }));
    if (output === 'subscriptions') return [deriveSubscriptions(all, { now, upcomingDays }).map((s) => ({ json: { ...s }, pairedItem }))];
    if (output === 'evidence') return [dedupeEvidence(all).unique.map((e) => ({ json: { ...e }, pairedItem }))];
    const report = buildReport(all, { now, period: period || undefined, upcomingDays, missingSources: [...MISSING_SOURCES] });
    return [[{ json: { ...report, input: { evidence: fromInput, added: saved.added, alreadyStored: saved.existing, skipped } }, pairedItem }]];
  },
};

const subscriptionTracker: NodeImpl = {
  execute: async (ctx) => {
    const { all, skipped, store } = gather(ctx, true, true);
    const now = referenceDate(ctx);
    const types = (ctx.param<AlertType[]>('alertTypes', 0, ['new', 'upcoming', 'failed']) ?? []).filter((x): x is AlertType => ['new', 'upcoming', 'failed'].includes(x));
    const upcomingDays = Math.max(0, Number(ctx.param('upcomingDays', 0, 3)) || 0);
    const skipNotified = Boolean(ctx.param('skipNotified', 0, true));
    const seen = store?.seen() ?? new Set<string>();
    // İlk çalıştırma: mevcut abonelikler "bilinen" kabul edilir; yalnız sonradan beliren abonelik "yeni" sayılır.
    const baseline = Boolean(ctx.param('options.baselineOnFirstRun', 0, true)) && seen.size === 0;
    const { alerts, subscriptions } = computeAlerts(all, { now, upcomingDays, types: baseline ? types.filter((x) => x !== 'new') : types, seen, notified: skipNotified ? store?.notified() : undefined });
    if (store) {
      store.markSeen(subscriptions.map((s) => s.id));
      if (ctx.param('markNotified', 0, true)) store.markNotified(alerts.map((a) => a.key));
    }
    if (skipped.length) ctx.log(`[${ctx.node.name}] atlanan: ${skipped.join(' | ')}`);
    const out: Item[] = alerts.map((a) => ({ json: { ...a, baseline } }));
    return [out];
  },
};

export const subscriptionImpls: Record<string, NodeImpl> = {
  'n8n-nodes-base.paymentReport': paymentReport,
  'n8n-nodes-base.subscriptionTracker': subscriptionTracker,
};
