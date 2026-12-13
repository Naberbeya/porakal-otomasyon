// Tetikleyici yöneticisi: yayınlı iş akışlarının Schedule/Webhook tetikleyicilerini dinler, test webhook'unu bir kez dinler,
// üretim çalıştırmaları hata verirse "Error Workflow" ayarındaki iş akışını Error Trigger ile çalıştırır.
// Webhook sunucusu yalnız 127.0.0.1'e bağlanır (dışarıya açılmaz) ve uygulama açıkken çalışır.
import http from 'node:http';
import { existsSync, statSync, watch, readdirSync, type FSWatcher, type Stats } from 'node:fs';
import path from 'node:path';
import { DateTime } from 'luxon';
import { cronMatches, parseCron, pollCronsOf, schedulesOf, type ParsedCron } from '../engine/schedule';
import { pollGmail, simplifyMessage } from '../engine/nodes/gmail';
import { pollTelegram } from '../engine/nodes/apps';
import { resolveGoogle } from './oauth';
import { scheduleItem } from '../engine/nodes/flow';
import { defaultHttp } from '../engine/executor';
import type { ExecutionResult, Item } from '../engine/types';
import type { PublishedVersion, RunRequest, WorkflowNode } from '../shared/types';
import type { Store } from '../store/db';
import type { Runner } from './runner';
import type { Vault } from './vault';
import { timingSafeEqual } from 'node:crypto';

const B = 'n8n-nodes-base.';
const MAX_BODY = 16 * 1024 * 1024;

interface WebhookRoute { workflowId: string; workflowName: string; node: string; method: string; path: string; responseMode: string; responseCode: number; snapshot: PublishedVersion }
interface ScheduleEntry { workflowId: string; node: string; expr: string; cron: ParsedCron; snapshot: PublishedVersion; /** Gmail Trigger yoklaması (zamanlama aynı tik döngüsünü kullanır) */ gmail?: WorkflowNode; /** Telegram Trigger yoklaması (getUpdates) */ telegram?: WorkflowNode }
interface TestListener {
  workflowId: string | null; req: RunRequest; node: string; route: { method: string; path: string };
  done: (r: { executionId: number; result: ExecutionResult } | { canceled: true }) => void;
}

const normPath = (p: unknown) => String(p ?? '').trim().replace(/^\/+|\/+$/g, '');
const key = (method: string, path: string) => `${method.toUpperCase()} ${path}`;
const live = (n: WorkflowNode) => !n.disabled;

export interface ValidationIssue { message: string }

export class TriggerManager {
  private server: http.Server | null = null;
  private serverStarting: Promise<void> | null = null;
  private routes = new Map<string, WebhookRoute>();
  private schedules: ScheduleEntry[] = [];
  private tests = new Map<string, TestListener>();
  private ticker: ReturnType<typeof setInterval> | null = null;
  private watchers: FSWatcher[] = [];
  /** Gmail Trigger: son yoklama zamanı (ms); yayınla birlikte "şimdi" ile başlar, yalnız sonradan gelen iletiler çalıştırır. */
  private gmailSince = new Map<string, number>();
  private gmailBusy = new Set<string>();
  private lastTick = 0;
  /** Zamanlayıcı tetiklenmelerini ve hataları dinleyen dış kanca (arayüz bildirimi, test). */
  onActivity: (e: { kind: 'schedule' | 'webhook' | 'error'; workflowId: string; executionId?: number; message?: string }) => void = () => {};
  port = 0;
  issues: string[] = [];

  constructor(private store: Store, private runner: Runner, private preferredPort: number, private vault?: Vault) {}

  // ---- Yaşam döngüsü ----
  async start() { await this.sync(); }

  async stop() {
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
    this.closeWatchers();
    for (const t of this.tests.values()) t.done({ canceled: true });
    this.tests.clear();
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
    this.server = null;
  }

  /** Adres gösterimi için sunucuyu (henüz yoksa) başlatır. */
  listenTestPort() { return this.ensureServer(); }

  hasActive() { return this.schedules.length > 0 || this.routes.size > 0 || this.watchers.length > 0; }
  private closeWatchers() { for (const w of this.watchers) w.close(); this.watchers = []; }
  info() { return { port: this.port, baseUrl: this.port ? `http://127.0.0.1:${this.port}` : null, schedules: this.schedules.length, webhooks: this.routes.size, watchers: this.watchers.length, issues: this.issues }; }

  /** Yayınlı sürümlerden zamanlayıcı ve webhook tablolarını yeniden kurar. */
  async sync() {
    this.routes.clear(); this.schedules = []; this.issues = []; this.closeWatchers();
    for (const v of this.store.listPublished()) {
      const problems = this.validate(v, true);
      for (const p of problems) this.issues.push(`${v.name}: ${p.message}`);
      if (problems.length) continue;
      for (const n of v.nodes.filter(live)) {
        if (n.type === B + 'scheduleTrigger') for (const expr of schedulesOf(n.parameters)) this.schedules.push({ workflowId: v.workflowId, node: n.name, expr, cron: parseCron(expr), snapshot: v });
        if (n.type === B + 'localFileTrigger') this.watchPath(v, n);
        if (n.type === B + 'gmailTrigger') {
          const k = `${v.workflowId}:${n.name}`, sk = `gmailSince:${n.name}`;
          if (!this.gmailSince.has(k)) { // yeniden başlatmada kalınan yerden (n8n: workflow static data); ilk yayında "şimdi"
            const saved = Number(this.store.getStaticData(v.workflowId)[sk]);
            const since = Number.isFinite(saved) && saved > 0 ? saved : Date.now();
            this.gmailSince.set(k, since);
            if (!(saved > 0)) this.store.setStaticData(v.workflowId, { [sk]: since });
          }
          for (const expr of pollCronsOf(n.parameters)) this.schedules.push({ workflowId: v.workflowId, node: n.name, expr, cron: parseCron(expr), snapshot: v, gmail: n });
        }
        if (n.type === B + 'telegramTrigger') this.schedules.push({ workflowId: v.workflowId, node: n.name, expr: '*/3 * * * * *', cron: parseCron('*/3 * * * * *'), snapshot: v, telegram: n });
        if (n.type === B + 'webhook') {
          const method = String(n.parameters.httpMethod ?? 'GET').toUpperCase(), path = normPath(n.parameters.path);
          const opts = (n.parameters.options ?? {}) as { responseCode?: number };
          this.routes.set(key(method, path), { workflowId: v.workflowId, workflowName: v.name, node: n.name, method, path, responseMode: String(n.parameters.responseMode ?? 'onReceived'), responseCode: Number(opts.responseCode ?? 200), snapshot: v });
        }
      }
    }
    if (this.schedules.length && !this.ticker) { this.lastTick = Math.floor(Date.now() / 1000); this.ticker = setInterval(() => this.tick(), 500); }
    if (!this.schedules.length && this.ticker) { clearInterval(this.ticker); this.ticker = null; }
    if (this.routes.size) await this.ensureServer();
  }

  /** Yayınlamadan önce denetim (n8n: tetikleyici yoksa / yol çakışıyorsa / cron geçersizse yayınlanmaz). */
  validate(wf: { workflowId?: string; name?: string; nodes: WorkflowNode[] }, ignoreConflicts = false): ValidationIssue[] {
    const out: ValidationIssue[] = [];
    const triggers = wf.nodes.filter((n) => live(n) && [B + 'scheduleTrigger', B + 'webhook', B + 'errorTrigger', B + 'executeWorkflowTrigger', B + 'localFileTrigger', B + 'gmailTrigger', B + 'telegramTrigger'].includes(n.type));
    if (!triggers.length) return [{ message: 'The workflow has no trigger node that can be published. Add a Schedule Trigger, Gmail Trigger, Telegram Trigger, Webhook, Error Trigger or ‘When Executed by Another Workflow’ node.' }];
    for (const n of triggers) {
      if (n.type === B + 'scheduleTrigger') { try { schedulesOf(n.parameters); } catch (e) { out.push({ message: `Node ‘${n.name}’: ${(e as Error).message}` }); } }
      if (n.type === B + 'gmailTrigger') {
        try { pollCronsOf(n.parameters); } catch (e) { out.push({ message: `Node ‘${n.name}’: ${(e as Error).message}` }); }
        if (!n.credentials?.gmailOAuth2Api?.id) out.push({ message: `Node ‘${n.name}’: select a Gmail credential (Credential to connect with)` });
      }
      if (n.type === B + 'telegramTrigger' && !n.credentials?.telegramApi?.id) out.push({ message: `Node ‘${n.name}’: select a Telegram credential (Credential to connect with)` });
      if (n.type === B + 'localFileTrigger') {
        const p = String(n.parameters.path ?? '').trim();
        if (!p) out.push({ message: `Node ‘${n.name}’: the path to watch is required` });
        else if (!existsSync(p)) out.push({ message: `Node ‘${n.name}’: the path to watch does not exist (${p})` });
      }
      if (n.type === B + 'webhook') {
        const path = normPath(n.parameters.path);
        if (!path) out.push({ message: `Node ‘${n.name}’: the Path parameter is required` });
        else if (!ignoreConflicts) {
          const k = key(String(n.parameters.httpMethod ?? 'GET'), path);
          const other = [...this.routes.entries()].find(([rk, r]) => rk === k && r.workflowId !== wf.workflowId);
          if (other) out.push({ message: `The URL path ‘${path}’ (${k.split(' ')[0]}) is already in use by the workflow ‘${other[1].workflowName}’` });
        }
      }
    }
    return out;
  }

  urls(method: string, path: string) {
    const p = normPath(path), base = this.port ? `http://127.0.0.1:${this.port}` : null;
    return { test: base && `${base}/webhook-test/${p}`, production: base && `${base}/webhook/${p}`, method: method.toUpperCase() };
  }

  // ---- Zamanlayıcı ----
  private tick() {
    const nowSec = Math.floor(Date.now() / 1000);
    // Olay döngüsü gecikirse atlanan saniyeleri de yakala (en çok 5 sn geriye)
    for (let s = Math.max(this.lastTick + 1, nowSec - 5); s <= nowSec; s++) {
      const d = new Date(s * 1000);
      const fired = new Set<string>();
      for (const e of this.schedules) {
        const id = `${e.workflowId}:${e.node}`;
        if (fired.has(id) || !cronMatches(e.cron, d)) continue; // aynı düğümün birden çok kuralı aynı saniyede tek çalıştırma
        fired.add(id);
        void this.fire(e, DateTime.fromJSDate(d));
      }
    }
    this.lastTick = nowSec;
  }

  /** Gmail Trigger yoklaması: son yoklamadan beri gelen iletileri tek çalıştırmada (öğe başına ileti) iş akışına verir. */
  private async pollGmailTrigger(e: ScheduleEntry) {
    const n = e.gmail!, k = `${e.workflowId}:${e.node}`;
    if (this.gmailBusy.has(k) || !this.vault) return;
    this.gmailBusy.add(k);
    try {
      const credId = n.credentials?.gmailOAuth2Api?.id;
      const cred = credId ? await resolveGoogle(this.vault, credId) : null;
      if (!cred) throw new Error('Gmail credential not found');
      const since = this.gmailSince.get(k) ?? Date.now();
      const f = (n.parameters.filters ?? {}) as Record<string, unknown>;
      const msgs = await pollGmail({ httpRequest: defaultHttp }, cred, { filters: f, simple: n.parameters.simple !== false, maxResults: Number(n.parameters.maxResults ?? 10), sinceMs: since });
      if (!msgs.length) return;
      const latest = Math.max(...msgs.map((m) => Number(m.internalDate ?? since)));
      this.gmailSince.set(k, latest); this.store.setStaticData(e.workflowId, { [`gmailSince:${e.node}`]: latest });
      const simple = n.parameters.simple !== false;
      const r = await this.production(e.workflowId, e.snapshot, 'trigger', e.node, msgs.map((m) => ({ json: simple ? simplifyMessage(m) : m })));
      this.onActivity({ kind: 'schedule', workflowId: e.workflowId, executionId: r.executionId });
    } catch (err) {
      const msg = `${this.store.getWorkflow(e.workflowId)?.name ?? e.workflowId}: Gmail Trigger ‘${e.node}’ could not poll: ${(err as Error).message}`;
      if (!this.issues.includes(msg)) this.issues.push(msg);
    } finally { this.gmailBusy.delete(k); }
  }

  /** Telegram Trigger yoklaması: ilk yoklamada birikmiş güncellemeler atlanır (n8n webhook'u da yalnız yenileri alır); sonra her yeni güncelleme öğe olarak tek çalıştırmada gelir. Offset kalıcıdır. */
  private async pollTelegramTrigger(e: ScheduleEntry) {
    const n = e.telegram!, k = `${e.workflowId}:${e.node}`, sk = `telegramOffset:${e.node}`;
    if (this.gmailBusy.has(k) || !this.vault) return;
    this.gmailBusy.add(k);
    try {
      const credId = n.credentials?.telegramApi?.id;
      const cred = credId ? this.vault.resolve(credId, 'telegramApi')?.data : null;
      if (!cred) throw new Error('Telegram credential not found');
      const saved = Number(this.store.getStaticData(e.workflowId)[sk]);
      const f = (n.parameters.additionalFields ?? {}) as Record<string, unknown>;
      const updates = (Array.isArray(n.parameters.updates) && n.parameters.updates.length ? n.parameters.updates : ['message']) as string[];
      const allowed = updates.includes('*') ? undefined : updates;
      if (!(saved > 0)) { const first = await pollTelegram({ httpRequest: defaultHttp }, cred, { updates: allowed }); this.store.setStaticData(e.workflowId, { [sk]: first.next ?? 1 }); return; }
      const r = await pollTelegram({ httpRequest: defaultHttp }, cred, { offset: saved, updates: allowed, chatIds: String(f.chatIds ?? ''), userIds: String(f.userIds ?? '') });
      if (r.next !== null) this.store.setStaticData(e.workflowId, { [sk]: r.next });
      if (!r.updates.length) return;
      const run = await this.production(e.workflowId, e.snapshot, 'trigger', e.node, r.updates.map((u) => ({ json: u })));
      this.onActivity({ kind: 'schedule', workflowId: e.workflowId, executionId: run.executionId });
    } catch (err) {
      const msg = `${this.store.getWorkflow(e.workflowId)?.name ?? e.workflowId}: Telegram Trigger ‘${e.node}’ could not poll: ${(err as Error).message}`;
      if (!this.issues.includes(msg)) this.issues.push(msg);
    } finally { this.gmailBusy.delete(k); }
  }

  private async fire(e: ScheduleEntry, at: DateTime) {
    if (e.telegram) { await this.pollTelegramTrigger(e); return; }
    if (e.gmail) { await this.pollGmailTrigger(e); return; }
    const r = await this.production(e.workflowId, e.snapshot, 'trigger', e.node, [scheduleItem(at)]);
    this.onActivity({ kind: 'schedule', workflowId: e.workflowId, executionId: r.executionId });
  }

  // ---- Local File Trigger ----
  /** Dosya/klasör değişikliklerini dinler; ilk durum yok sayılır (n8n: ignoreInitial). Olaylar: add, change, unlink, addDir, unlinkDir. */
  private watchPath(v: PublishedVersion & { name?: string }, n: WorkflowNode) {
    const target = path.resolve(String(n.parameters.path));
    const isFolder = n.parameters.triggerOn === 'folder';
    const wanted = new Set(Array.isArray(n.parameters.events) ? (n.parameters.events as string[]) : []);
    const known = new Map<string, { dir: boolean; sig: string }>(); // yol → klasör mü + değişiklik imzası (macOS değişiklikleri 'rename' diye bildirebilir)
    const sigOf = (st: Stats) => `${st.mtimeMs}:${st.size}`;
    const scan = (dir: string, depth = 0) => { if (depth > 8) return; try { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); let sig = ''; try { sig = sigOf(statSync(p)); } catch { /* yarış */ } known.set(p, { dir: e.isDirectory(), sig }); if (e.isDirectory()) scan(p, depth + 1); } } catch { /* okunamayan dizin */ } };
    if (isFolder) scan(target); else { let sig = ''; try { sig = sigOf(statSync(target)); } catch { /* henüz yok */ } known.set(target, { dir: false, sig }); }
    const recent = new Map<string, number>();
    const emit = (event: string, p: string) => {
      if (wanted.size && !wanted.has(event)) return;
      const k = `${event}:${p}`, t = Date.now();
      if ((recent.get(k) ?? 0) > t - 150) return; // fs.watch aynı olayı birkaç kez bildirir
      recent.set(k, t);
      void this.production(v.workflowId, v, 'trigger', n.name, [{ json: { event, path: p } }]).then((r) => this.onActivity({ kind: 'schedule', workflowId: v.workflowId, executionId: r.executionId }));
    };
    try {
      const w = watch(target, { recursive: isFolder, persistent: false }, (type, name) => {
        const full = isFolder ? (name ? path.join(target, String(name)) : target) : target;
        let st: Stats | null = null;
        try { st = statSync(full); } catch { st = null; }
        void type;
        if (!st) { const was = known.get(full); if (was) { known.delete(full); emit(was.dir ? 'unlinkDir' : 'unlink', full); } return; }
        const prev = known.get(full), sig = sigOf(st);
        if (!prev) { known.set(full, { dir: st.isDirectory(), sig }); emit(st.isDirectory() ? 'addDir' : 'add', full); return; }
        if (st.isFile() && prev.sig !== sig) { prev.sig = sig; emit('change', full); }
      });
      w.on('error', () => { /* hedef silinirse izleme sona erer */ });
      this.watchers.push(w);
    } catch (e) { this.issues.push(`${v.name ?? v.workflowId}: ${(e as Error).message}`); }
  }

  // ---- Çalıştırma yardımcıları ----
  private async production(workflowId: string, snap: PublishedVersion, mode: 'trigger' | 'webhook', node: string, items: Item[]) {
    const w = this.store.getWorkflow(workflowId);
    const r = await this.runner.run({ workflowId, workflow: { name: w?.name ?? workflowId, nodes: snap.nodes, connections: snap.connections, settings: snap.settings, pinData: {} } }, mode, items, [node]);
    if (r.result.status === 'error') await this.reportError(workflowId, w?.name ?? workflowId, snap.settings, r.executionId, r.result);
    return r;
  }

  /** `settings.errorWorkflow` bir iş akışı kimliği ise onun Error Trigger'ını gerçek hata verisiyle çalıştırır. */
  private async reportError(workflowId: string, name: string, settings: Record<string, unknown>, executionId: number, result: ExecutionResult) {
    this.onActivity({ kind: 'error', workflowId, executionId, message: result.error?.message });
    const target = typeof settings.errorWorkflow === 'string' ? this.store.getWorkflow(settings.errorWorkflow) : null;
    if (!target || target.isArchived) return;
    const trig = target.nodes.find((n) => n.type === B + 'errorTrigger' && live(n));
    if (!trig) return;
    const item: Item = { json: { execution: { id: String(executionId), error: { message: result.error?.message ?? '', stack: result.error?.stack ?? '' }, lastNodeExecuted: result.lastNodeExecuted ?? '', mode: 'trigger' }, workflow: { id: workflowId, name } } };
    await this.runner.run({ workflowId: target.id, workflow: { name: target.name, nodes: target.nodes, connections: target.connections, settings: target.settings, pinData: {} } }, 'error', [item], [trig.name]);
  }

  // ---- Test webhook'u (editörden "Listen for test event") ----
  /** Webhook düğümü için bir kez çağrı bekler; çağrı gelince editördeki iş akışı o düğümden elle çalıştırılır. */
  async listenTest(req: RunRequest, node: string): Promise<{ executionId: number; result: ExecutionResult } | { canceled: true }> {
    const n = req.workflow.nodes.find((x) => x.name === node && x.type === B + 'webhook');
    if (!n) throw new Error(`Node ‘${node}’ is not a Webhook node`);
    const path = normPath(n.parameters.path), method = String(n.parameters.httpMethod ?? 'GET').toUpperCase();
    if (!path) throw new Error('The Path parameter is required');
    await this.ensureServer();
    const k = key(method, path);
    this.tests.get(k)?.done({ canceled: true });
    return new Promise((resolve) => {
      this.tests.set(k, { workflowId: req.workflowId, req, node, route: { method, path }, done: (r) => { this.tests.delete(k); resolve(r); } });
    });
  }

  stopListening() { for (const t of [...this.tests.values()]) t.done({ canceled: true }); }
  listening() { return [...this.tests.values()].map((t) => ({ workflowId: t.workflowId, node: t.node, ...t.route })); }

  // ---- HTTP sunucusu ----
  private ensureServer(): Promise<void> {
    if (this.server?.listening) return Promise.resolve();
    if (this.serverStarting) return this.serverStarting;
    this.serverStarting = new Promise<void>((resolve, reject) => {
      const srv = http.createServer((req, res) => { void this.handle(req, res).catch((e) => this.send(res, 500, { message: String((e as Error).message) })); });
      const listen = (port: number) => {
        srv.once('error', (err: NodeJS.ErrnoException) => {
          if (err.code === 'EADDRINUSE' && port !== 0) listen(0); // tercih edilen port doluysa boş port
          else reject(err);
        });
        srv.listen(port, '127.0.0.1', () => { this.server = srv; this.port = (srv.address() as { port: number }).port; resolve(); });
      };
      listen(this.preferredPort);
    }).finally(() => { this.serverStarting = null; });
    return this.serverStarting;
  }

  private send(res: http.ServerResponse, code: number, body: unknown, headers: Record<string, string> = {}) {
    if (res.headersSent) return;
    const isStr = typeof body === 'string';
    res.writeHead(code, { 'content-type': isStr ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8', ...headers });
    res.end(isStr ? body : JSON.stringify(body));
  }

  private async readBody(req: http.IncomingMessage): Promise<{ raw: Buffer; tooLarge: boolean }> {
    const chunks: Buffer[] = []; let size = 0;
    for await (const c of req) { size += (c as Buffer).length; if (size > MAX_BODY) return { raw: Buffer.alloc(0), tooLarge: true }; chunks.push(c as Buffer); }
    return { raw: Buffer.concat(chunks), tooLarge: false };
  }

  /** Webhook düğümü kimlik doğrulaması; geçerse null, değilse gönderilecek yanıt. */
  private checkAuth(node: WorkflowNode | undefined, req: http.IncomingMessage): { code: number; body: unknown; headers?: Record<string, string> } | null {
    const kind = String(node?.parameters.authentication ?? 'none');
    if (!node || kind === 'none') return null;
    const type = kind === 'basicAuth' ? 'httpBasicAuth' : 'httpHeaderAuth';
    const ref = node.credentials?.[type];
    const cred = ref?.id ? this.vault?.resolve(ref.id, type)?.data : undefined;
    if (!cred) return { code: 500, body: { code: 500, message: 'Credentials are not set up for this webhook' } };
    const eq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
    if (kind === 'basicAuth') {
      const h = String(req.headers.authorization ?? '');
      if (!h) return { code: 401, body: { message: 'Authorization is required!' }, headers: { 'WWW-Authenticate': 'Basic realm="Webhook"' } };
      const m = /^Basic\s+(.+)$/i.exec(h);
      const [u, ...rest] = m ? Buffer.from(m[1], 'base64').toString('utf8').split(':') : [];
      return u !== undefined && eq(u, cred.user) && eq(rest.join(':'), cred.password) ? null : { code: 403, body: { message: 'Authorization data is wrong!' } };
    }
    const got = req.headers[cred.name.toLowerCase()];
    return typeof got === 'string' && eq(got, cred.value) ? null : { code: 403, body: { message: 'Authorization data is wrong!' } };
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const method = (req.method ?? 'GET').toUpperCase();
    const m = /^\/(webhook-test|webhook)\/(.*)$/.exec(url.pathname);
    if (!m) return this.send(res, 404, { code: 404, message: 'Not Found' });
    const isTest = m[1] === 'webhook-test';
    const path = normPath(decodeURIComponent(m[2]));
    const k = key(method, path);
    const test = isTest ? this.tests.get(k) : undefined;
    const prod = isTest ? undefined : this.routes.get(k);
    if (!test && !prod) {
      const hint = isTest
        ? "Click the 'Execute workflow' button on the canvas, then try again. (In test mode, the webhook only works for one call after you click this button)"
        : "The workflow must be published for a production URL to run successfully. Note that unlike test URL calls, production URL calls aren't shown on the canvas (only in the executions list)";
      return this.send(res, 404, { code: 404, message: `The requested webhook "${method} ${path}" is not registered.`, hint });
    }
    const authNode = test ? test.req.workflow.nodes.find((n) => n.name === test.node) : prod!.snapshot.nodes.find((n) => n.name === prod!.node);
    const denied = this.checkAuth(authNode, req);
    if (denied) return this.send(res, denied.code, denied.body as never, denied.headers);
    const { raw, tooLarge } = await this.readBody(req);
    if (tooLarge) return this.send(res, 413, { message: 'Payload is too large' });
    const ct = String(req.headers['content-type'] ?? '');
    let body: unknown = {};
    if (raw.length) {
      const text = raw.toString('utf8');
      if (/json/i.test(ct)) { try { body = JSON.parse(text); } catch { return this.send(res, 400, { code: 400, message: 'Invalid JSON in request body' }); } }
      else if (/x-www-form-urlencoded/i.test(ct)) body = Object.fromEntries(new URLSearchParams(text));
      else body = /^text\//i.test(ct) ? text : text;
    }
    const item: Item = { json: {
      headers: { ...req.headers }, params: {}, query: Object.fromEntries(url.searchParams), body,
      webhookUrl: `http://127.0.0.1:${this.port}${url.pathname}`, executionMode: isTest ? 'test' : 'production',
    } };

    if (test) {
      const node = test.req.workflow.nodes.find((n) => n.name === test.node)!;
      const responseMode = String(node.parameters.responseMode ?? 'onReceived');
      const code = Number(((node.parameters.options ?? {}) as { responseCode?: number }).responseCode ?? 200);
      const run = this.runner.run(test.req, 'manual', [item], [test.node]);
      if (responseMode === 'onReceived') this.send(res, code, { message: 'Workflow was started' });
      const out = await run;
      if (responseMode !== 'onReceived') this.respondWith(res, responseMode, code, out.result);
      test.done(out);
      return;
    }

    const route = prod!;
    const run = this.production(route.workflowId, route.snapshot, 'webhook', route.node, [item]);
    this.onActivity({ kind: 'webhook', workflowId: route.workflowId });
    if (route.responseMode === 'onReceived') { this.send(res, route.responseCode, { message: 'Workflow was started' }); void run; return; }
    const out = await run;
    this.respondWith(res, route.responseMode, route.responseCode, out.result);
  }

  private respondWith(res: http.ServerResponse, mode: string, code: number, result: ExecutionResult) {
    if (result.status === 'error') return this.send(res, 500, { message: 'Error in workflow' });
    if (mode === 'responseNode') {
      const r = result.webhookResponse;
      if (!r) return this.send(res, 500, { code: 500, message: 'No Respond to Webhook node found in the workflow' });
      return this.send(res, r.statusCode, r.body as never, r.headers);
    }
    // lastNode: son çalışan düğümün ilk öğesi (n8n varsayılanı "First Entry JSON")
    const last = result.lastNodeExecuted ? result.runData[result.lastNodeExecuted] : undefined;
    const first = last?.[last.length - 1]?.data.main.flat()[0];
    this.send(res, code, first?.json ?? { message: 'Workflow executed successfully' });
  }
}
