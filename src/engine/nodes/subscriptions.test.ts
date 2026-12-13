import { describe, expect, it } from 'vitest';
import { getNodeType } from '../../nodes/registry';
import type { WorkflowNode } from '../../shared/types';
import type { SubscriptionStore } from '../context';
import { executeWorkflow } from '../executor';
import type { PaymentEvidence } from '../lib/subscriptions';
import type { Item } from '../types';
import { NODE_IMPLS } from '.';

const B = 'n8n-nodes-base.';
const node = (name: string, type: string, parameters: Record<string, unknown> = {}, i = 0): WorkflowNode => ({ id: name, name, type: B + type, typeVersion: getNodeType(B + type)?.typeVersion ?? 1, position: [i * 224, 0], parameters });

/** Bellek içi depo (SQLite yerine; davranış Store.subscriptionStore() ile aynı sözleşme). */
function memStore(): SubscriptionStore & { evidence: Map<string, PaymentEvidence>; seenIds: Set<string>; keys: Set<string> } {
  const evidence = new Map<string, PaymentEvidence>(), seenIds = new Set<string>(), keys = new Set<string>();
  return {
    evidence, seenIds, keys,
    saveEvidence: (list) => { let added = 0; for (const e of list) if (!evidence.has(e.id)) { evidence.set(e.id, e); added++; } return { added, existing: list.length - added }; },
    listEvidence: () => [...evidence.values()],
    seen: () => new Set(seenIds), markSeen: (ids) => ids.forEach((i) => seenIds.add(i)),
    notified: () => new Set(keys), markNotified: (k) => k.forEach((x) => keys.add(x)),
  };
}

const eml = (from: string, subject: string, date: string, body: string, id: string) =>
  [`From: ${from}`, `Subject: ${subject}`, `Date: ${date}`, `Message-ID: <${id}@t>`, 'Content-Type: text/plain; charset=UTF-8', '', body].join('\r\n');
const bin = (name: string, text: string) => ({ json: {}, binary: { data: { data: Buffer.from(text, 'utf8').toString('base64'), mimeType: 'message/rfc822', fileName: name } } });

async function run(type: string, params: Record<string, unknown>, input: Item[], store?: SubscriptionStore) {
  const r = await executeWorkflow({
    workflow: { id: 'wf', name: 'abonelik', nodes: [node('Start', 'manualTrigger'), node('N', type, params, 1)], connections: { Start: { main: [[{ node: 'N', type: 'main', index: 0 }]] } } },
    mode: 'manual', impls: NODE_IMPLS, triggerItems: input, startNodes: ['Start'], subscriptionStore: store,
  });
  if (r.status !== 'success') throw new Error(r.error?.message);
  return (r.runData.N[0].data.main[0] ?? []).map((i) => i.json);
}

const REF = { options: { referenceDate: '2026-10-28T09:00:00Z' } };
const receipts = [
  bin('netflix-eylul.eml', eml('Netflix <info@account.netflix.com>', 'Netflix makbuzunuz', 'Sun, 6 Sep 2026 09:00:00 +0300', 'Toplam: ₺229,99', 'nf9')),
  bin('netflix-ekim.eml', eml('Netflix <info@account.netflix.com>', 'Netflix makbuzunuz', 'Tue, 6 Oct 2026 09:00:00 +0300', 'Toplam: ₺229,99\nSonraki ödeme tarihi: 6 Kasım 2026', 'nf10')),
  bin('netflix-ekim-kopya.eml', eml('Netflix <info@account.netflix.com>', 'Netflix makbuzunuz', 'Tue, 6 Oct 2026 09:00:00 +0300', 'Toplam: ₺229,99', 'nf10')),
  bin('spotify.eml', eml('Spotify <no-reply@spotify.com>', 'Your Spotify Premium receipt', 'Sat, 31 Oct 2026 08:00:00 +0000', 'Premium Individual $11.99/month\nTotal $11.99', 'sp10')),
];

describe('Payment Report düğümü', () => {
  it('ikili .eml girdilerinden rapor; tekrar ayıklanır; kanıtlar depoya yazılır', async () => {
    const store = memStore();
    const [r] = await run('paymentReport', { period: '2026-10', ...REF }, receipts, store);
    expect(r.input).toMatchObject({ evidence: 4, added: 3, alreadyStored: 1, skipped: [] });
    expect(store.evidence.size).toBe(3);
    expect((r.totals as Array<{ currency: string; paid: number }>).map((x) => [x.currency, x.paid]).sort()).toEqual([['TRY', 229.99], ['USD', 11.99]]);
    expect(r.missingSources).toEqual(['gmail', 'drive', 'googlePlay']);
    expect(String(r.text)).toContain('Ödeme raporu — 2026-10');
    // İkinci çalıştırma girdisiz: depodaki kanıtla aynı rapor.
    const [again] = await run('paymentReport', { period: '2026-10', ...REF }, [{ json: {} }], store);
    expect((again.items as unknown[]).length).toBe((r.items as unknown[]).length);
  });

  it('abonelik ve kanıt çıktı kipleri; deposuz çalışır', async () => {
    const subs = await run('paymentReport', { output: 'subscriptions', ...REF }, receipts);
    expect(subs.map((s) => [s.id, s.cadence, s.nextBillingAt])).toEqual(expect.arrayContaining([['netflix', 'monthly', '2026-11-06T00:00:00.000Z'], ['spotify', 'monthly', '2026-11-30T08:00:00.000Z']]));
    const ev = await run('paymentReport', { output: 'evidence', ...REF }, receipts);
    expect(ev).toHaveLength(3);
  });

  it('webhook gövdesindeki Gmail ileti listesi okunur; tetikleyici öğesi yok sayılır; geçersiz dönem hata', async () => {
    const [r] = await run('paymentReport', { period: '2026-10', ...REF }, [{ json: { headers: {}, body: { messages: [{ from: 'Netflix <info@account.netflix.com>', subject: 'Netflix makbuzunuz', date: '2026-10-06T06:00:00Z', text: 'Toplam: ₺229,99' }] } } }, { json: { timestamp: 'x' } }]);
    expect(r.input).toMatchObject({ evidence: 1, skipped: [] });
    await expect(run('paymentReport', { period: 'Ekim', ...REF }, [{ json: {} }])).rejects.toThrow(/Invalid period/);
  });
});

describe('Subscription Tracker düğümü', () => {
  it('ilk çalıştırma temel çizgi; yaklaşan + yeni + başarısız uyarılar; tekrarlanmaz', async () => {
    const store = memStore();
    // Spotify 31 Ekim'de ödendi → 30 Kasım; Netflix 6 Kasım (9 gün). Eşik 10 gün: Netflix yaklaşan.
    const first = await run('subscriptionTracker', { upcomingDays: 10, ...REF }, receipts, store);
    expect(first.map((a) => a.key)).toEqual(['upcoming:netflix:2026-11-06']);
    expect(String(first[0].text)).toMatch(/Netflix 9 gün sonra yenileniyor/);
    expect(first[0].baseline).toBe(true);
    expect([...store.seenIds].sort()).toEqual(['netflix', 'spotify']);

    const second = await run('subscriptionTracker', { upcomingDays: 10, ...REF }, [{ json: {} }], store);
    expect(second).toEqual([]);

    // Yeni abonelik + başarısız ödeme belirir.
    const later = [
      bin('claude.eml', eml('Claude <billing@mail.anthropic.com>', 'Claude Pro faturanız', 'Mon, 26 Oct 2026 08:00:00 +0000', 'Claude Pro aylık\nToplam: US$20.00', 'cl10')),
      bin('netflix-hata.eml', eml('Netflix <info@account.netflix.com>', 'Ödemeniz alınamadı', 'Tue, 27 Oct 2026 08:00:00 +0000', 'Kartınız reddedildi. Ödeme yönteminizi güncelleyin.', 'nfx')),
    ];
    const third = await run('subscriptionTracker', { upcomingDays: 10, ...REF }, later, store);
    expect(third.map((a) => a.type).sort()).toEqual(['failed', 'new']);
    const failed = third.find((a) => a.type === 'failed')!;
    expect(failed).toMatchObject({ subscriptionId: 'netflix', managementUrl: 'https://www.netflix.com/cancelplan' });
    expect(String(third.find((a) => a.type === 'new')!.text)).toMatch(/Yeni abonelik algılandı: Claude/);
  });
});
