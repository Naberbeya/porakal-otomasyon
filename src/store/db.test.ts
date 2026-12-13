import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from './db';
import type { PaymentEvidence } from '../engine/lib/subscriptions';

let dir: string;
let store: Store;
const open = (file?: string) => {
  dir ??= mkdtempSync(path.join(tmpdir(), 'n8nmasaustu-'));
  store = new Store(file ?? path.join(dir, 'test.db'));
  return store;
};
afterEach(() => { store?.close(); if (dir) rmSync(dir, { recursive: true, force: true }); dir = undefined as never; });

describe('Store', () => {
  it('boş açılır: sahte veri yok', () => {
    const s = open();
    expect(s.listWorkflows()).toEqual([]);
    expect(s.overviewStats()).toEqual({ prodExecutions: 0, failedProdExecutions: 0, failureRate: 0, runTimeAvgMs: 0 });
    expect(s.getSettings()).toEqual({ theme: 'system', sidebarCollapsed: null, assistantBaseUrl: 'http://localhost:20128/v1', assistantModel: 'claude-sonnet-5-5', assistantCredentialId: null });
  });

  it('iş akışı oluşturur, günceller, listeler, siler', () => {
    const s = open();
    const w = s.createWorkflow();
    expect(w.name).toBe('My workflow');
    expect(w.settings).toEqual({ executionOrder: 'v1' });
    expect(w.id).toHaveLength(16);
    const u = s.updateWorkflow(w.id, { name: 'Akış 1', active: true })!;
    expect(u.name).toBe('Akış 1');
    expect(u.active).toBe(true);
    expect(u.versionId).not.toBe(w.versionId);
    expect(s.listWorkflows().map((x) => x.name)).toEqual(['Akış 1']);
    expect(s.deleteWorkflow(w.id)).toBe(true);
    expect(s.listWorkflows()).toEqual([]);
    expect(s.updateWorkflow('yok', { name: 'x' })).toBeNull();
  });

  it('veri yeniden açılışta kalır (kalıcılık)', () => {
    const file = path.join((dir = mkdtempSync(path.join(tmpdir(), 'n8nmasaustu-'))), 'p.db');
    const a = new Store(file);
    const w = a.createWorkflow({ name: 'Kalıcı', nodes: [{ id: '1', name: 'Manual', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 0], parameters: {} }] });
    a.setSetting('theme', 'dark');
    a.close();
    const b = open(file);
    expect(b.getWorkflow(w.id)!.nodes).toHaveLength(1);
    expect(b.getSettings().theme).toBe('dark');
  });

  it('arşivlenen iş akışı listede görünmez', () => {
    const s = open();
    const w = s.createWorkflow();
    s.updateWorkflow(w.id, { isArchived: true });
    expect(s.listWorkflows()).toEqual([]);
  });
  it('değişken anahtarı kuralları ve benzersizlik', () => {
    const s = open();
    const v = s.createVariable('API_URL', 'x');
    expect(s.listVariables()).toEqual([v]);
    expect(() => s.createVariable('1kotu', 'x')).toThrow(/letters, numbers and underscores/);
    expect(() => s.createVariable('a'.repeat(51), 'x')).toThrow(/at most 50/);
    expect(() => s.createVariable('API_URL', 'y')).toThrow(/already exists/);
    expect(s.updateVariable(v.id, 'API_URL', 'z').value).toBe('z'); // kendi anahtarıyla güncelleme çakışma sayılmaz
    expect(s.variablesMap()).toEqual({ API_URL: 'z' });
    expect(s.deleteVariable(v.id)).toBe(true);
  });

  it('yayın: anlık görüntü saklanır, değişiklik sonrası sürüm farkı görünür, unpublish temizler', () => {
    const s = open();
    const w = s.createWorkflow({ name: 'A', nodes: [{ id: '1', name: 'Webhook', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [0, 0], parameters: { path: 'a' } }] });
    expect(w.publishedVersionId).toBeNull();
    const p = s.publishWorkflow(w.id)!;
    expect(p.nodes[0].name).toBe('Webhook');
    expect(s.getWorkflow(w.id)).toMatchObject({ active: true, publishedVersionId: w.versionId });
    s.updateWorkflow(w.id, { name: 'B', nodes: [] });
    const after = s.getWorkflow(w.id)!;
    expect(after.publishedVersionId).toBe(w.versionId);
    expect(after.versionId).not.toBe(w.versionId);
    expect(s.getPublished(w.id)!.nodes).toHaveLength(1); // üretim eski anlık görüntüyle çalışır
    expect(s.listPublished().map((x) => x.name)).toEqual(['B']);
    s.unpublishWorkflow(w.id);
    expect(s.getWorkflow(w.id)).toMatchObject({ active: false, publishedVersionId: null });
  });

  it('kimlik bilgisi: şifreli metin olduğu gibi saklanır, listede veri yok', () => {
    const s = open();
    const id = s.createCredential('K', 'httpHeaderAuth', 'sifreli-blob');
    expect(JSON.stringify(s.listCredentials())).not.toContain('sifreli-blob');
    expect(s.getCredentialRaw(id)!.data).toBe('sifreli-blob');
    expect(s.updateCredential(id, { name: 'K2' })).toBe(true);
    expect(s.getCredentialRaw(id)).toMatchObject({ name: 'K2', data: 'sifreli-blob' });
    expect(s.deleteCredential(id)).toBe(true);
  });
  it('öğrenme geçmişi: kaydeder, yeniden açınca kalır, en yeni önce', () => {
    const s = open();
    expect(s.listLearning()).toEqual([]);
    const rec = { sourceUrl: 'https://github.com/a/b', sourceType: 'repo', title: 'a/b', status: 'complete', summary: 'S', learned: ['l'], actionNotes: ['n'], tags: ['t'], replyText: 'R', hermesMemory: 'H', model: 'm', transcriptStatus: 'not_applicable', missing: [] };
    expect(s.saveLearning(rec)).toBe(1);
    expect(s.saveLearning({ ...rec, title: 'ikinci' })).toBe(2);
    const file = path.join(dir, 'test.db');
    s.close();
    const s2 = open(file);
    const list = s2.listLearning();
    expect(list.map((r) => r.title)).toEqual(['ikinci', 'a/b']);
    expect(list[1]).toMatchObject({ ...rec, id: 1 });
  });
  it('ödeme kanıtları: boş başlar, aynı kimlik ikinci kez eklenmez, uyarı/görülme durumu kalıcı', () => {
    const s = open();
    expect(s.listEvidence()).toEqual([]);
    expect(s.evidenceCounts()).toEqual({ bySource: {}, imported: 0, total: 0 });
    const e = { id: 'e1', source: 'gmail', refId: 'm1', date: '2026-10-06T06:00:00.000Z', amount: 229.99, currency: 'TRY', kind: 'payment', provider: 'netflix', name: 'Netflix', category: 'Video', billedVia: 'direct', cadenceHint: null, nextBillingHint: null, link: null, rawRef: {}, confidence: 'high', needsReview: false, reviewReasons: [] as string[] } satisfies PaymentEvidence;
    expect(s.saveEvidence([e, { ...e, id: 'e2', source: 'googlePlay' }], 'import')).toEqual({ added: 2, existing: 0 });
    expect(s.saveEvidence([e], 'workflow')).toEqual({ added: 0, existing: 1 });
    const sub = s.subscriptionStore();
    sub.markSeen(['netflix']); sub.markNotified(['upcoming:netflix:2026-11-06']);
    const file = path.join(dir, 'test.db');
    s.close();
    const s2 = open(file);
    expect(s2.listEvidence().map((x) => x.id)).toEqual(['e1', 'e2']);
    expect(s2.evidenceCounts()).toEqual({ bySource: { gmail: 1, googlePlay: 1 }, imported: 2, total: 2 });
    expect([...s2.subscriptionStore().seen()]).toEqual(['netflix']);
    expect([...s2.subscriptionStore().notified()]).toEqual(['upcoming:netflix:2026-11-06']);
  });
});
