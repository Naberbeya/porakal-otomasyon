import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type {
  AppSettings, AssistantChatSummary, AssistantMessage, CredentialListItem, ExecutionListItem, PublishedVersion, VariableRecord, ExecutionMode, ExecutionStatus, OverviewStats, WorkflowListItem, WorkflowRecord,
} from '../shared/types';
import type { LearningRecord, SubscriptionStore } from '../engine/context';
import type { EvidenceSource, PaymentEvidence } from '../engine/lib/subscriptions';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS workflows (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 0,
  is_archived INTEGER NOT NULL DEFAULT 0,
  nodes TEXT NOT NULL DEFAULT '[]',
  connections TEXT NOT NULL DEFAULT '{}',
  settings TEXT NOT NULL DEFAULT '{}',
  pin_data TEXT NOT NULL DEFAULT '{}',
  static_data TEXT,
  meta TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  version_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS executions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workflow_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  stopped_at TEXT,
  data TEXT
);
CREATE INDEX IF NOT EXISTS executions_workflow ON executions(workflow_id);
CREATE TABLE IF NOT EXISTS published_versions (
  workflow_id TEXT PRIMARY KEY,
  version_id TEXT NOT NULL,
  nodes TEXT NOT NULL,
  connections TEXT NOT NULL,
  settings TEXT NOT NULL,
  published_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS credentials (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS variables (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  value TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'string'
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS assistant_chats (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  messages TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS learning_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_type TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  summary TEXT NOT NULL,
  learned TEXT NOT NULL,
  action_notes TEXT NOT NULL,
  tags TEXT NOT NULL,
  reply_text TEXT NOT NULL,
  hermes_memory TEXT NOT NULL,
  model TEXT NOT NULL,
  transcript_status TEXT NOT NULL,
  missing TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payment_evidence (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  event_date TEXT,
  origin TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS subscription_seen (
  id TEXT PRIMARY KEY,
  first_seen_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS subscription_alerts (
  key TEXT PRIMARY KEY,
  notified_at TEXT NOT NULL
);
`;

const SCHEMA_VERSION = 5;

const DEFAULT_SETTINGS: AppSettings = { theme: 'system', sidebarCollapsed: null, assistantBaseUrl: 'http://localhost:20128/v1', assistantModel: 'claude-sonnet-5-5', assistantCredentialId: null };

type Row = Record<string, unknown>;
const now = () => new Date().toISOString();

function toWorkflow(r: Row): WorkflowRecord {
  return {
    id: r.id as string,
    name: r.name as string,
    active: r.active === 1,
    isArchived: r.is_archived === 1,
    nodes: JSON.parse(r.nodes as string),
    connections: JSON.parse(r.connections as string),
    settings: JSON.parse(r.settings as string),
    pinData: JSON.parse(r.pin_data as string),
    staticData: r.static_data ? JSON.parse(r.static_data as string) : null,
    meta: r.meta ? JSON.parse(r.meta as string) : null,
    tags: JSON.parse(r.tags as string),
    versionId: r.version_id as string,
    publishedVersionId: (r.published_version_id as string) ?? null,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

function toPublished(r: Row): PublishedVersion {
  return { workflowId: r.workflow_id as string, versionId: r.version_id as string, nodes: JSON.parse(r.nodes as string), connections: JSON.parse(r.connections as string), settings: JSON.parse(r.settings as string), publishedAt: r.published_at as string };
}

export class Store {
  private db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate() {
    const current = (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    if (current >= SCHEMA_VERSION) return;
    this.db.exec(SCHEMA);
    this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  }

  close() { this.db.close(); }

  // --- İş akışları ---
  listWorkflows(): WorkflowListItem[] {
    const rows = this.db.prepare(
      'SELECT id, name, active, created_at, updated_at FROM workflows WHERE is_archived = 0 ORDER BY updated_at DESC',
    ).all() as Row[];
    return rows.map((r) => ({
      id: r.id as string, name: r.name as string, active: r.active === 1,
      createdAt: r.created_at as string, updatedAt: r.updated_at as string,
    }));
  }

  getWorkflow(id: string): WorkflowRecord | null {
    const r = this.db.prepare('SELECT w.*, (SELECT version_id FROM published_versions WHERE workflow_id = w.id) AS published_version_id FROM workflows w WHERE w.id = ?').get(id) as Row | undefined;
    return r ? toWorkflow(r) : null;
  }

  /** n8n'deki "workflow static data": tetikleyicilerin yeniden başlatmadan etkilenmeyen küçük durumu (ör. Gmail Trigger son yoklama zamanı). */
  getStaticData(id: string): Record<string, unknown> {
    const r = this.db.prepare('SELECT static_data FROM workflows WHERE id = ?').get(id) as { static_data: string | null } | undefined;
    try { return r?.static_data ? (JSON.parse(r.static_data) as Record<string, unknown>) : {}; } catch { return {}; }
  }
  setStaticData(id: string, patch: Record<string, unknown>) {
    const cur = this.getStaticData(id);
    this.db.prepare('UPDATE workflows SET static_data = ? WHERE id = ?').run(JSON.stringify({ ...cur, ...patch }), id);
  }

  createWorkflow(input: Partial<Pick<WorkflowRecord, 'name' | 'nodes' | 'connections' | 'settings' | 'pinData' | 'tags'>> = {}): WorkflowRecord {
    const id = randomUUID().replace(/-/g, '').slice(0, 16);
    const t = now();
    this.db.prepare(
      `INSERT INTO workflows (id, name, nodes, connections, settings, pin_data, tags, version_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, input.name ?? 'My workflow',
      JSON.stringify(input.nodes ?? []), JSON.stringify(input.connections ?? {}),
      JSON.stringify(input.settings ?? { executionOrder: 'v1' }), JSON.stringify(input.pinData ?? {}),
      JSON.stringify(input.tags ?? []), randomUUID(), t, t,
    );
    return this.getWorkflow(id)!;
  }

  updateWorkflow(id: string, patch: Partial<Pick<WorkflowRecord, 'name' | 'active' | 'nodes' | 'connections' | 'settings' | 'pinData' | 'tags' | 'isArchived'>>): WorkflowRecord | null {
    const cur = this.getWorkflow(id);
    if (!cur) return null;
    const next = { ...cur, ...patch };
    this.db.prepare(
      `UPDATE workflows SET name=?, active=?, is_archived=?, nodes=?, connections=?, settings=?, pin_data=?, tags=?, version_id=?, updated_at=? WHERE id=?`,
    ).run(
      next.name, next.active ? 1 : 0, next.isArchived ? 1 : 0,
      JSON.stringify(next.nodes), JSON.stringify(next.connections), JSON.stringify(next.settings),
      JSON.stringify(next.pinData), JSON.stringify(next.tags), randomUUID(), now(), id,
    );
    return this.getWorkflow(id);
  }

  /** Yayınla: o anki kayıtlı sürümün anlık görüntüsü üretimde çalışır (v2 "Publish" modeli). */
  publishWorkflow(id: string): PublishedVersion | null {
    const w = this.getWorkflow(id);
    if (!w || w.isArchived) return null;
    this.db.prepare(
      `INSERT INTO published_versions (workflow_id, version_id, nodes, connections, settings, published_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(workflow_id) DO UPDATE SET version_id=excluded.version_id, nodes=excluded.nodes, connections=excluded.connections, settings=excluded.settings, published_at=excluded.published_at`,
    ).run(id, w.versionId, JSON.stringify(w.nodes), JSON.stringify(w.connections), JSON.stringify(w.settings), now());
    this.db.prepare('UPDATE workflows SET active = 1 WHERE id = ?').run(id);
    return this.getPublished(id);
  }

  unpublishWorkflow(id: string) {
    this.db.prepare('DELETE FROM published_versions WHERE workflow_id = ?').run(id);
    this.db.prepare('UPDATE workflows SET active = 0 WHERE id = ?').run(id);
  }

  getPublished(id: string): PublishedVersion | null {
    const r = this.db.prepare('SELECT * FROM published_versions WHERE workflow_id = ?').get(id) as Row | undefined;
    return r ? toPublished(r) : null;
  }

  listPublished(): Array<PublishedVersion & { name: string }> {
    const rows = this.db.prepare('SELECT p.*, w.name AS wname FROM published_versions p JOIN workflows w ON w.id = p.workflow_id WHERE w.is_archived = 0').all() as Row[];
    return rows.map((r) => ({ ...toPublished(r), name: r.wname as string }));
  }

  deleteWorkflow(id: string): boolean {
    this.db.prepare('DELETE FROM published_versions WHERE workflow_id = ?').run(id);
    this.db.prepare('DELETE FROM executions WHERE workflow_id = ?').run(id);
    return this.db.prepare('DELETE FROM workflows WHERE id = ?').run(id).changes > 0;
  }

  // --- Çalıştırmalar ---
  createExecution(workflowId: string, mode: ExecutionMode): number {
    const r = this.db.prepare(`INSERT INTO executions (workflow_id, mode, status, started_at) VALUES (?, ?, 'running', ?)`).run(workflowId, mode, now());
    return Number(r.lastInsertRowid);
  }

  finishExecution(id: number, status: ExecutionStatus, data: unknown) {
    this.db.prepare('UPDATE executions SET status = ?, stopped_at = ?, data = ? WHERE id = ?').run(status, now(), JSON.stringify(data), id);
  }

  /** Uygulama kapanırken yarım kalan "running" kayıtlar bir sonraki açılışta iptal edilmiş sayılır. */
  closeStaleExecutions() {
    this.db.prepare(`UPDATE executions SET status = 'canceled', stopped_at = started_at WHERE status = 'running'`).run();
  }

  listExecutions(filter: { workflowId?: string; status?: string; limit?: number } = {}): ExecutionListItem[] {
    const where: string[] = []; const args: Array<string | number> = [];
    if (filter.workflowId) { where.push('e.workflow_id = ?'); args.push(filter.workflowId); }
    if (filter.status) { where.push('e.status = ?'); args.push(filter.status); }
    const rows = this.db.prepare(
      `SELECT e.id, e.workflow_id, e.mode, e.status, e.started_at, e.stopped_at, COALESCE(w.name, '(deleted workflow)') AS workflow_name
         FROM executions e LEFT JOIN workflows w ON w.id = e.workflow_id
         ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY e.id DESC LIMIT ?`,
    ).all(...args, filter.limit ?? 200) as Row[];
    return rows.map((r) => ({
      id: r.id as number, workflowId: r.workflow_id as string, workflowName: r.workflow_name as string,
      mode: r.mode as ExecutionMode, status: r.status as ExecutionStatus, startedAt: r.started_at as string, stoppedAt: (r.stopped_at as string) ?? null,
      durationMs: r.stopped_at ? Math.round(new Date(r.stopped_at as string).getTime() - new Date(r.started_at as string).getTime()) : null,
    }));
  }

  getExecution(id: number): (ExecutionListItem & { data: unknown }) | null {
    const r = this.db.prepare('SELECT id, data FROM executions WHERE id = ?').get(id) as Row | undefined;
    if (!r) return null;
    const item = this.listExecutions({ limit: 100000 }).find((x) => x.id === id);
    return item ? { ...item, data: r.data ? JSON.parse(r.data as string) : null } : null;
  }

  deleteExecutions(ids: number[]) {
    const st = this.db.prepare('DELETE FROM executions WHERE id = ?');
    for (const id of ids) st.run(id);
  }

  // --- Kimlik bilgileri (data = şifreli metin; şifreleme ana süreçte, burada yalnız saklanır) ---
  listCredentials(): CredentialListItem[] {
    return (this.db.prepare('SELECT id, name, type, created_at, updated_at FROM credentials ORDER BY updated_at DESC').all() as Row[])
      .map((r) => ({ id: r.id as string, name: r.name as string, type: r.type as string, createdAt: r.created_at as string, updatedAt: r.updated_at as string }));
  }
  getCredentialRaw(id: string): { id: string; name: string; type: string; data: string } | null {
    const r = this.db.prepare('SELECT id, name, type, data FROM credentials WHERE id = ?').get(id) as Row | undefined;
    return r ? { id: r.id as string, name: r.name as string, type: r.type as string, data: r.data as string } : null;
  }
  createCredential(name: string, type: string, data: string): string {
    const id = randomUUID().slice(0, 16), t = now();
    this.db.prepare('INSERT INTO credentials (id, name, type, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, name, type, data, t, t);
    return id;
  }
  updateCredential(id: string, patch: { name?: string; data?: string }) {
    const cur = this.getCredentialRaw(id);
    if (!cur) return false;
    this.db.prepare('UPDATE credentials SET name = ?, data = ?, updated_at = ? WHERE id = ?').run(patch.name ?? cur.name, patch.data ?? cur.data, now(), id);
    return true;
  }
  deleteCredential(id: string) { return this.db.prepare('DELETE FROM credentials WHERE id = ?').run(id).changes > 0; }

  // --- Değişkenler ---
  listVariables(): VariableRecord[] {
    return (this.db.prepare('SELECT id, key, value FROM variables ORDER BY key').all() as Row[]).map((r) => ({ id: r.id as string, key: r.key as string, value: r.value as string }));
  }
  /** Anahtar kuralı (n8n): harf, rakam, alt çizgi; rakamla başlamaz; en çok 50 karakter; benzersiz. */
  private checkVariableKey(key: string, exceptId?: string) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,49}$/.test(key)) throw new Error('Variable key can only contain letters, numbers and underscores, must not start with a number, and must be at most 50 characters');
    const dup = this.db.prepare('SELECT id FROM variables WHERE key = ?').get(key) as Row | undefined;
    if (dup && dup.id !== exceptId) throw new Error(`A variable with the key "${key}" already exists`);
  }
  createVariable(key: string, value: string): VariableRecord {
    this.checkVariableKey(key);
    const id = randomUUID().slice(0, 16);
    this.db.prepare("INSERT INTO variables (id, key, value, type) VALUES (?, ?, ?, 'string')").run(id, key, value);
    return { id, key, value };
  }
  updateVariable(id: string, key: string, value: string): VariableRecord {
    this.checkVariableKey(key, id);
    if (!this.db.prepare('UPDATE variables SET key = ?, value = ? WHERE id = ?').run(key, value, id).changes) throw new Error('Variable not found');
    return { id, key, value };
  }
  deleteVariable(id: string) { return this.db.prepare('DELETE FROM variables WHERE id = ?').run(id).changes > 0; }

  variablesMap(): Record<string, string> {
    return Object.fromEntries((this.db.prepare('SELECT key, value FROM variables').all() as Array<{ key: string; value: string }>).map((r) => [r.key, r.value]));
  }

  // --- Genel bakış istatistikleri (üretim = manuel olmayan çalıştırmalar) ---
  overviewStats(): OverviewStats {
    const r = this.db.prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS failed,
              AVG(CASE WHEN stopped_at IS NOT NULL
                       THEN (julianday(stopped_at) - julianday(started_at)) * 86400000 END) AS avg_ms
         FROM executions WHERE mode != 'manual'`,
    ).get() as { total: number; failed: number | null; avg_ms: number | null };
    const failed = r.failed ?? 0;
    return {
      prodExecutions: r.total,
      failedProdExecutions: failed,
      failureRate: r.total ? Math.round((failed / r.total) * 1000) / 10 : 0,
      runTimeAvgMs: Math.round(r.avg_ms ?? 0),
    };
  }

  // --- Ayarlar ---
  // --- Assistant sohbetleri ---
  listChats(): AssistantChatSummary[] {
    return (this.db.prepare('SELECT id, title, updated_at FROM assistant_chats ORDER BY updated_at DESC').all() as Row[]).map((r) => ({ id: r.id as string, title: r.title as string, updatedAt: r.updated_at as string }));
  }
  getChat(id: string): { id: string; title: string; messages: AssistantMessage[] } | null {
    const r = this.db.prepare('SELECT id, title, messages FROM assistant_chats WHERE id = ?').get(id) as Row | undefined;
    return r ? { id: r.id as string, title: r.title as string, messages: JSON.parse(r.messages as string) as AssistantMessage[] } : null;
  }
  saveChat(id: string, title: string, messages: AssistantMessage[]) {
    this.db.prepare('INSERT INTO assistant_chats (id, title, messages, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title = excluded.title, messages = excluded.messages, updated_at = excluded.updated_at')
      .run(id, title, JSON.stringify(messages), now());
  }
  deleteChat(id: string) { this.db.prepare('DELETE FROM assistant_chats WHERE id = ?').run(id); }

  // --- Öğrenme geçmişi (Media Learning düğümü) ---
  saveLearning(r: LearningRecord): number {
    const res = this.db.prepare('INSERT INTO learning_history (created_at, source_url, source_type, title, status, summary, learned, action_notes, tags, reply_text, hermes_memory, model, transcript_status, missing) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(now(), r.sourceUrl, r.sourceType, r.title, r.status, r.summary, JSON.stringify(r.learned), JSON.stringify(r.actionNotes), JSON.stringify(r.tags), r.replyText, r.hermesMemory, r.model, r.transcriptStatus, JSON.stringify(r.missing));
    return Number(res.lastInsertRowid);
  }
  listLearning(limit = 50): Array<LearningRecord & { id: number; createdAt: string }> {
    return (this.db.prepare('SELECT * FROM learning_history ORDER BY id DESC LIMIT ?').all(limit) as Row[]).map((r) => ({
      id: Number(r.id), createdAt: r.created_at as string, sourceUrl: r.source_url as string, sourceType: r.source_type as string, title: r.title as string, status: r.status as string,
      summary: r.summary as string, learned: JSON.parse(r.learned as string), actionNotes: JSON.parse(r.action_notes as string), tags: JSON.parse(r.tags as string),
      replyText: r.reply_text as string, hermesMemory: r.hermes_memory as string, model: r.model as string, transcriptStatus: r.transcript_status as string, missing: JSON.parse(r.missing as string),
    }));
  }

  // --- Abonelik / ödeme kanıtları (yalnız yerel; kaynak bağlantıları kanıt içinde) ---
  /** Aynı kimlikli kanıt yeniden eklenmez (aynı makbuz iki kez içe aktarılırsa). */
  saveEvidence(list: PaymentEvidence[], origin: 'import' | 'workflow'): { added: number; existing: number } {
    const st = this.db.prepare('INSERT INTO payment_evidence (id, source, event_date, origin, imported_at, data) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING');
    let added = 0;
    const t = now();
    for (const e of list) added += Number(st.run(e.id, e.source, e.date, origin, t, JSON.stringify(e)).changes);
    return { added, existing: list.length - added };
  }
  listEvidence(): PaymentEvidence[] {
    return (this.db.prepare('SELECT data FROM payment_evidence ORDER BY event_date, id').all() as Row[]).map((r) => JSON.parse(r.data as string) as PaymentEvidence);
  }
  evidenceCounts(): { bySource: Partial<Record<EvidenceSource, number>>; imported: number; total: number } {
    const rows = this.db.prepare('SELECT source, origin, COUNT(*) AS n FROM payment_evidence GROUP BY source, origin').all() as Array<{ source: EvidenceSource; origin: string; n: number }>;
    const bySource: Partial<Record<EvidenceSource, number>> = {};
    let imported = 0, total = 0;
    for (const r of rows) { bySource[r.source] = (bySource[r.source] ?? 0) + r.n; total += r.n; if (r.origin === 'import') imported += r.n; }
    return { bySource, imported, total };
  }
  /** Yürütücüye verilen dar arayüz (Payment Report / Subscription Tracker düğümleri). */
  subscriptionStore(): SubscriptionStore {
    return {
      saveEvidence: (list, origin) => this.saveEvidence(list, origin),
      listEvidence: () => this.listEvidence(),
      seen: () => new Set((this.db.prepare('SELECT id FROM subscription_seen').all() as Row[]).map((r) => r.id as string)),
      markSeen: (ids) => { const st = this.db.prepare('INSERT INTO subscription_seen (id, first_seen_at) VALUES (?, ?) ON CONFLICT(id) DO NOTHING'); const t = now(); for (const id of ids) st.run(id, t); },
      notified: () => new Set((this.db.prepare('SELECT key FROM subscription_alerts').all() as Row[]).map((r) => r.key as string)),
      markNotified: (keys) => { const st = this.db.prepare('INSERT INTO subscription_alerts (key, notified_at) VALUES (?, ?) ON CONFLICT(key) DO NOTHING'); const t = now(); for (const k of keys) st.run(k, t); },
    };
  }

  getSettings(): AppSettings {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
    const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    for (const { key, value } of rows) out[key] = JSON.parse(value);
    if (!String(out.assistantModel ?? '').trim()) out.assistantModel = DEFAULT_SETTINGS.assistantModel;
    return out as unknown as AppSettings;
  }

  setSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]) {
    this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value));
  }
}
