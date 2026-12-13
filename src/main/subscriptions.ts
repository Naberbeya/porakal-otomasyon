// Abonelikler ekranının ana süreç tarafı: yerel içe aktarma (dosya diyaloğu → ayrıştırma → SQLite), türetilmiş görünüm ve
// resmi sağlayıcı sayfasını açma. Açılacak adres arayüzden ALINMAZ; abonelik kimliğinden yeniden türetilir ve izin listesiyle
// doğrulanır. Uygulama hiçbir sağlayıcıya istek göndermez, iptal/ödeme değişikliği yapmaz; yalnız sayfayı tarayıcıda açar.
import { appendFile, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { dialog, shell, type BrowserWindow, type IpcMain } from 'electron';
import type { Store } from '../store/db';
import {
  buildReport, dedupeEvidence, deriveSubscriptions, managementTarget, MISSING_SOURCES, parseImportFile, safeSourceLink, sourceStatuses, subscriptionKey,
  type PaymentEvidence,
} from '../engine/lib/subscriptions';

const MAX_FILE = 25 * 1024 * 1024;
const UPCOMING_DAYS = 14;

/** Testlerde (N8N_MASAUSTU_OPEN_LOG) tarayıcı açılmaz, adres dosyaya yazılır. */
async function openExternal(url: string) {
  const log = process.env.N8N_MASAUSTU_OPEN_LOG;
  if (log) await appendFile(log, url + '\n', 'utf8');
  else await shell.openExternal(url);
}

export interface ImportSummary { files: number; found: number; added: number; alreadyStored: number; duplicates: number; skipped: string[]; errors: string[] }

export async function importFiles(store: Store, files: string[]): Promise<ImportSummary> {
  const sum: ImportSummary = { files: files.length, found: 0, added: 0, alreadyStored: 0, duplicates: 0, skipped: [], errors: [] };
  const evidence: PaymentEvidence[] = [];
  for (const f of files) {
    try {
      if ((await stat(f)).size > MAX_FILE) { sum.errors.push(`${path.basename(f)}: dosya 25 MB'tan büyük`); continue; }
      const r = parseImportFile(path.basename(f), await readFile(f));
      if (r.error) sum.errors.push(r.error);
      for (const x of r.results) if ('evidence' in x) evidence.push(x.evidence); else sum.skipped.push(x.skipped);
    } catch (e) { sum.errors.push(`${path.basename(f)}: ${(e as Error).message}`); }
  }
  sum.found = evidence.length;
  // Aynı içe aktarmadaki tekrar kimlikler (aynı ileti iki dosyada) depoda zaten tekilleşir; ayrıca sayılır.
  const ids = new Set<string>();
  const unique = evidence.filter((e) => (ids.has(e.id) ? (sum.duplicates++, false) : (ids.add(e.id), true)));
  const r = store.saveEvidence(unique, 'import');
  sum.added = r.added; sum.alreadyStored = r.existing;
  return sum;
}

export function overview(store: Store, now = new Date()) {
  const evidence = store.listEvidence();
  const counts = store.evidenceCounts();
  const subscriptions = deriveSubscriptions(evidence, { now, upcomingDays: UPCOMING_DAYS });
  const report = buildReport(evidence, { now, upcomingDays: UPCOMING_DAYS, missingSources: [...MISSING_SOURCES] });
  return { now: now.toISOString(), upcomingDays: UPCOMING_DAYS, subscriptions, report, sources: sourceStatuses(counts.bySource, counts.imported), evidenceTotal: counts.total };
}

export function registerSubscriptionIpc(ipc: IpcMain, store: Store, win: () => BrowserWindow | null) {
  ipc.handle('subscriptions:overview', () => overview(store));
  ipc.handle('subscriptions:import', async () => {
    const w = win();
    const opts = { properties: ['openFile', 'multiSelections'] as Array<'openFile' | 'multiSelections'>, filters: [{ name: 'Makbuz ve faturalar', extensions: ['eml', 'json', 'txt', 'html', 'htm', 'pdf'] }] };
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
    if (r.canceled || !r.filePaths.length) return null;
    return importFiles(store, r.filePaths);
  });
  ipc.handle('subscriptions:evidence', (_e, subscriptionId: string) => {
    const id = String(subscriptionId);
    const all = store.listEvidence();
    const dup = new Map(dedupeEvidence(all).duplicates.filter((d) => d.id !== d.duplicateOf).map((d) => [d.id, d.duplicateOf]));
    return all.filter((e) => subscriptionKey(e) === id).map((e) => ({ ...e, duplicateOf: dup.get(e.id) ?? null })).reverse();
  });
  ipc.handle('subscriptions:open-management', async (_e, subscriptionId: string) => {
    const sub = deriveSubscriptions(store.listEvidence()).find((s) => s.id === String(subscriptionId));
    if (!sub) return { ok: false as const, message: 'Abonelik bulunamadı' };
    const target = managementTarget(sub);
    if (!target) return { ok: false as const, message: 'Bu sağlayıcı için doğrulanmış resmi yönetim bağlantısı yok' };
    await openExternal(target.url);
    return { ok: true as const, url: target.url };
  });
  ipc.handle('subscriptions:open-source', async (_e, evidenceId: string) => {
    const ev = store.listEvidence().find((e) => e.id === String(evidenceId));
    const url = safeSourceLink(ev?.link);
    if (!url) return { ok: false as const, message: 'Bu kanıtın Gmail/Drive bağlantısı yok' };
    await openExternal(url);
    return { ok: true as const, url };
  });
}
