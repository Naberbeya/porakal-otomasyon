// İş akışı yürütücüsü — n8n "v1" yürütme sırası: her dal tamamlanmadan bir sonrakine geçilmez (en üst çıkıştan başlayarak),
// çok girişli düğümler (Merge) tüm bağlı girişler dolunca çalışır, döngüler runIndex artırır. Davranışlar SPEC §6'ya dayanır.
import { getNodeType, isTrigger, outputsFor } from '../nodes/registry';
import type { Connections, WorkflowNode } from '../shared/types';
import { NodeOperationError, type ExecCtx, type HttpRequestOptions, type HttpResponse, type LearningRecord, type NodeImpl, type SubscriptionStore } from './context';
import { openAiChat } from './lib/llm';
import { Sandbox, type SandboxMeta } from './sandbox';
import type { ExecutionMode, ExecutionResult, Item, MainOutput, NodeErrorInfo, RunData, SourceInfo, TaskData } from './types';
import { defaultFor } from '../nodes/properties';
import { normalizePin } from '../shared/pin';

export interface WorkflowDefinition {
  id?: string; name: string; active?: boolean;
  nodes: WorkflowNode[]; connections: Connections;
  settings?: Record<string, unknown>; pinData?: Record<string, unknown[]>;
}

export interface ExecuteOptions {
  workflow: WorkflowDefinition;
  mode: ExecutionMode;
  impls: Record<string, NodeImpl>;
  /** Başlangıç düğümleri; verilmezse tetikleyiciler (elle çalıştırmada ilk tetikleyici). */
  startNodes?: string[];
  /** Bu düğümü (ve atalarını) çalıştırıp dur — "Execute step". */
  destinationNode?: string;
  /** Tetikleyici düğümün üreteceği öğeler (webhook gövdesi vb.); yoksa düğümün kendi çıktısı. */
  triggerItems?: Item[];
  /** Önceki çalıştırmanın verisi (kısmi yürütmede ata düğümler yeniden çalıştırılmaz). */
  runData?: RunData;
  vars?: Record<string, string>;
  env?: Record<string, string>;
  executionId?: string;
  signal?: AbortSignal;
  http?: (o: HttpRequestOptions) => Promise<HttpResponse>;
  /** Kimlik bilgisi kimliğini çözer (ana süreçte kasadan); tür uyuşmazsa/yoksa null. */
  getCredential?: (id: string, type: string) => Promise<Record<string, string> | null>;
  loadWorkflow?: (id: string) => Promise<WorkflowDefinition | null>;
  onNodeStart?: (name: string) => void;
  onNodeDone?: (name: string, task: TaskData) => void;
  /** Uygulamanın varsayılan sohbet modeli yapılandırması (OpenAI uyumlu; ör. OmniRoute). */
  defaultModel?: (model?: string) => Promise<{ baseUrl: string; apiKey?: string; model: string } | null>;
  saveLearning?: (rec: LearningRecord) => Promise<number | null> | number | null;
  subscriptionStore?: SubscriptionStore;
  depth?: number;
  maxNodeRuns?: number;
}

interface Pending { node: WorkflowNode; inputs: MainOutput; source: Array<SourceInfo | null> }

const clone = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const errInfo = (e: unknown, node?: string): NodeErrorInfo => {
  const err = e as { message?: unknown; description?: unknown; stack?: unknown };
  return { message: String(err?.message ?? e), description: err?.description ? String(err.description) : undefined, node, stack: err?.stack ? String(err.stack) : undefined };
};

export { normalizePin };

export function parentsOf(connections: Connections, name: string): string[] {
  const out: string[] = [];
  for (const [from, types] of Object.entries(connections)) {
    for (const g of types.main ?? []) if (g?.some((t) => t.node === name)) { if (!out.includes(from)) out.push(from); }
  }
  return out;
}
export function ancestorsOf(connections: Connections, name: string): Set<string> {
  const seen = new Set<string>(); const q = [name];
  while (q.length) for (const p of parentsOf(connections, q.pop()!)) if (!seen.has(p)) { seen.add(p); q.push(p); }
  return seen;
}

/** Kurulum hataları (tetikleyici yok, bilinmeyen başlangıç düğümü…) da sonuç olarak döner; çağıran her zaman ExecutionResult alır. */
export async function executeWorkflow(opts: ExecuteOptions): Promise<ExecutionResult> {
  const startedAt = Date.now();
  try { return await runWorkflow(opts); }
  catch (e) { return { status: 'error', runData: opts.runData ?? {}, startedAt, finishedAt: Date.now(), mode: opts.mode, error: errInfo(e) }; }
}

async function runWorkflow(opts: ExecuteOptions): Promise<ExecutionResult> {
  const { workflow, mode, impls } = opts;
  const byName = new Map(workflow.nodes.map((n) => [n.name, n]));
  const pin = mode === 'manual' ? workflow.pinData ?? {} : {};
  const runData: RunData = clone(opts.runData ?? {});
  const result: ExecutionResult = { status: 'success', runData, startedAt: Date.now(), finishedAt: 0, mode };
  const maxRuns = opts.maxNodeRuns ?? 100000;
  const nodeContexts = new Map<string, Record<string, unknown>>();
  const sandbox = new Sandbox();
  const abort = opts.signal ?? new AbortController().signal;
  let executionIndex = 0;
  let webhookResponse: ExecutionResult['webhookResponse'];

  const meta: SandboxMeta = {
    workflow: { id: workflow.id, name: workflow.name, active: workflow.active ?? false },
    execution: { id: opts.executionId, mode: mode === 'manual' ? 'test' : 'production' },
    vars: opts.vars ?? {}, env: opts.env ?? {}, timezone: String(workflow.settings?.timezone ?? 'system'),
  };
  sandbox.setMeta(meta);

  // --- Başlangıç yığını ---
  const stack: Pending[] = [];
  const waiting = new Map<string, Pending>();

  const inputSlotsWithConnections = (name: string): Set<number> => {
    const s = new Set<number>();
    for (const types of Object.values(workflow.connections)) for (const g of types.main ?? []) g?.forEach((t) => { if (t.node === name) s.add(t.index); });
    return s;
  };

  const dest = opts.destinationNode;
  let scope: Set<string> | null = null;
  if (dest) {
    if (!byName.has(dest)) throw new NodeOperationError(`Node '${dest}' not found`);
    scope = ancestorsOf(workflow.connections, dest); scope.add(dest);
  }

  if (dest) {
    // Kısmi yürütme: kapsam içinde olup verisi olmayan düğümler çalışır; sınırdaki düğümler verili atalardan beslenir.
    const hasData = (n: string) => !!runData[n]?.length || !!pin[n];
    const needs = [...scope!].filter((n) => !hasData(n) || n === dest);
    const needSet = new Set(needs);
    for (const n of needs) {
      const node = byName.get(n)!;
      const parents = parentsOf(workflow.connections, n);
      if (parents.every((p) => !needSet.has(p) || p === n)) {
        if (isTrigger(node.type) || parents.length === 0) stack.push({ node, inputs: [], source: [] });
        else {
          const inputs: MainOutput = []; const source: Array<SourceInfo | null> = [];
          for (const p of parents) {
            const last = runData[p]?.length ? runData[p].length - 1 : -1;
            if (last < 0 && !pin[p]) continue;
            const main = last >= 0 ? runData[p][last].data.main : [normalizePin(pin[p])];
            const conns = workflow.connections[p]?.main ?? [];
            conns.forEach((g, oi) => g?.forEach((t) => { if (t.node === n) { inputs[t.index] = main[oi] ?? []; source[t.index] = { previousNode: p, previousNodeOutput: oi, previousNodeRun: Math.max(last, 0) }; } }));
          }
          stack.push({ node, inputs, source });
        }
      }
    }
  } else {
    const starts = opts.startNodes ?? (() => {
      const triggers = workflow.nodes.filter((n) => isTrigger(n.type) && !n.disabled);
      return mode === 'manual' ? triggers.slice(0, 1).map((n) => n.name) : triggers.map((n) => n.name);
    })();
    for (const s of starts) {
      const node = byName.get(s);
      if (!node) throw new NodeOperationError(`Start node '${s}' not found`);
      stack.push({ node, inputs: [], source: [] });
    }
    if (!stack.length) throw new NodeOperationError('Workflow could not be started!', 'No trigger node found. Add a trigger node to start the workflow.');
  }

  // --- Çalıştırma yardımcıları ---
  const makeCtx = (p: Pending, runIndex: number): ExecCtx => {
    const node = p.node;
    const rawParam = (path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), node.parameters);
    const resolve = (v: unknown, i: number): unknown => {
      if (typeof v === 'string') return v.startsWith('=') ? sandbox.evalTemplate(v.slice(1), i) : v;
      if (Array.isArray(v)) return v.map((x) => resolve(x, i));
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x, i)]));
      return v;
    };
    if (!nodeContexts.has(node.name)) nodeContexts.set(node.name, {});
    return {
      node, mode, runIndex,
      workflow: { id: workflow.id, name: workflow.name, active: workflow.active ?? false },
      inputItems: (i = 0) => p.inputs[i] ?? [],
      allInputs: () => p.inputs,
      rawParam,
      param: <T,>(path: string, itemIndex = 0, fallback?: T): T => {
        let v = rawParam(path);
        if (v === undefined) v = path.includes('.') ? undefined : defaultFor(node.type, path, node.typeVersion);
        if (v === undefined) return fallback as T;
        return resolve(v, itemIndex) as T;
      },
      continueOnFail: () => node.onError === 'continueRegularOutput' || node.onError === 'continueErrorOutput',
      context: nodeContexts.get(node.name)!,
      runCode: (code, itemIndex) => sandbox.runCode(code, itemIndex),
      httpRequest: (o) => (opts.http ?? defaultHttp)({ ...o, signal: abort }),
      sleep: (ms) => new Promise<void>((resolveSleep, reject) => {
        const t = setTimeout(resolveSleep, ms);
        abort.addEventListener('abort', () => { clearTimeout(t); reject(new NodeOperationError('Execution canceled')); }, { once: true });
      }),
      getCredential: async (type) => {
        const ref = node.credentials?.[type];
        if (!ref?.id) throw new NodeOperationError(`Node does not have any credentials set for "${type}"`, 'Select or create a credential in the node settings.');
        const data = await opts.getCredential?.(ref.id, type);
        if (!data) throw new NodeOperationError(`Credential "${ref.name || ref.id}" could not be found`, 'It may have been deleted. Select another credential.');
        return data;
      },
      signal: abort,
      executeWorkflow: async (id, items) => {
        if ((opts.depth ?? 0) >= 10) throw new NodeOperationError('Sub-workflow nesting too deep');
        const sub = await opts.loadWorkflow?.(id);
        if (!sub) throw new NodeOperationError(`Workflow ${id} not found`);
        const trig = sub.nodes.find((n) => n.type === 'n8n-nodes-base.executeWorkflowTrigger');
        if (!trig) throw new NodeOperationError('Sub-workflow has no "When Executed by Another Workflow" trigger node');
        const r = await executeWorkflow({ ...opts, workflow: sub, mode: 'integrated', startNodes: [trig.name], triggerItems: items, runData: undefined, destinationNode: undefined, depth: (opts.depth ?? 0) + 1 });
        if (r.status !== 'success') throw new NodeOperationError(r.error?.message ?? 'Sub-workflow failed', r.error?.description);
        const last = r.lastNodeExecuted ? r.runData[r.lastNodeExecuted] : undefined;
        return last?.[last.length - 1]?.data.main[0] ?? [];
      },
      aiChildren: async <T,>(kind: 'ai_languageModel' | 'ai_memory' | 'ai_tool') => {
        const subs: WorkflowNode[] = [];
        for (const [from, types] of Object.entries(workflow.connections)) {
          if ((types[kind] ?? []).some((g) => g?.some((t) => t.node === node.name))) { const sub = byName.get(from); if (sub && !sub.disabled) subs.push(sub); }
        }
        const res: Array<{ node: WorkflowNode; value: T }> = [];
        for (const sub of subs) {
          const supplier = impls[sub.type]?.supply;
          if (!supplier) throw new NodeOperationError(`The node '${sub.name}' cannot be used as a sub-node`, 'This node type has not been implemented yet.');
          res.push({ node: sub, value: (await supplier(makeCtx({ node: sub, inputs: p.inputs, source: p.source }, 0))) as T });
        }
        return res;
      },
      setWebhookResponse: (r) => { webhookResponse = r; },
      log: (t) => { void t; },
      defaultChatModel: async (model) => {
        const cfg = await opts.defaultModel?.(model);
        if (!cfg?.baseUrl || !cfg.model) return null;
        const llm = { http: (o: HttpRequestOptions) => (opts.http ?? defaultHttp)({ ...o, signal: abort }), baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, timeoutMs: 300_000 };
        return { name: cfg.model, complete: (messages, o) => openAiChat(llm, messages, o?.tools) };
      },
      saveLearning: async (rec) => (opts.saveLearning ? (await opts.saveLearning(rec)) ?? null : null),
      subscriptionStore: () => opts.subscriptionStore ?? null,
    };
  };

  const setSandboxNode = (p: Pending, runIndex: number) => {
    const params: Record<string, Record<string, unknown>> = {};
    for (const n of workflow.nodes) params[n.name] = n.parameters;
    sandbox.setRun(runData, params);
    sandbox.setNode({ name: p.node.name, runIndex, position: p.node.position, input: p.inputs[0] ?? [], inputSources: p.source, params: p.node.parameters });
  };

  const withPairing = (items: Item[], input: Item[]): Item[] => {
    const same = items.length === input.length;
    return items.map((it, i) => (it.pairedItem !== undefined ? it : same ? { ...it, pairedItem: { item: i } } : it));
  };

  const runNode = async (p: Pending): Promise<{ main: MainOutput; error?: NodeErrorInfo; threw?: unknown }> => {
    const node = p.node;
    const runIndex = runData[node.name]?.length ?? 0;
    const outs = outputsFor(node).length;
    const normalOuts = node.onError === 'continueErrorOutput' ? outs - 1 : outs;

    if (pin[node.name]) return { main: [normalizePin(pin[node.name])] };
    if (node.disabled) return { main: [p.inputs[0] ?? []] };
    if (isTrigger(node.type) && opts.triggerItems && p.source.length === 0) {
      return { main: [opts.triggerItems.map((it, i) => ({ ...it, pairedItem: it.pairedItem ?? { item: i } }))] };
    }
    const impl = impls[node.type];
    if (!impl) throw new NodeOperationError(`The node type '${node.type}' is not supported in this build`, 'This node type has not been implemented yet.');

    const attempts = node.retryOnFail ? Math.min(Math.max(node.maxTries ?? 3, 2), 5) : 1;
    let lastError: unknown;
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt > 0) await new Promise<void>((r) => setTimeout(r, Math.min(node.waitBetweenTries ?? 1000, 5000)));
      try {
        const run = { ...p, inputs: p.inputs.map((x) => x) };
        if (node.executeOnce && run.inputs[0]) run.inputs[0] = run.inputs[0].slice(0, 1);
        setSandboxNode(run, runIndex);
        const raw = await impl.execute(makeCtx(run, runIndex));
        const main: MainOutput = [];
        for (let i = 0; i < Math.max(raw.length, normalOuts); i++) {
          const items = raw[i];
          main.push(items ? withPairing(items, run.inputs[0] ?? []) : null);
        }
        if (node.onError === 'continueErrorOutput') {
          // n8n çekirdeği: düğümün continueOnFail ile ürettiği `json.error` öğeleri ek hata çıkışına taşınır
          const failedItems: Item[] = [];
          for (let i = 0; i < normalOuts; i++) {
            if (!main[i]) continue;
            main[i] = main[i]!.filter((it) => (it.json.error !== undefined && it.json.error !== null ? (failedItems.push(it), false) : true));
          }
          while (main.length < outs) main.push(null);
          main[outs - 1] = failedItems.length ? failedItems : null;
        }
        if (node.alwaysOutputData && (!main[0] || main[0].length === 0)) main[0] = [{ json: {} }];
        if (node.duplicateItem && Number(node.duplicateCount) > 0) {
          const extra = Math.min(Math.floor(Number(node.duplicateCount)), 100);
          for (let i = 0; i < main.length; i++) if (main[i]) main[i] = main[i]!.flatMap((it) => Array.from({ length: extra + 1 }, () => ({ ...it, json: structuredClone(it.json) })));
        }
        return { main };
      } catch (e) { lastError = e; if (abort.aborted) break; }
    }

    // Hata kipleri
    const input = p.inputs[0] ?? [];
    const failed = (): Item[] => (input.length ? input : [{ json: {} }]).map((_, i) => ({ json: { error: errInfo(lastError).message }, pairedItem: { item: i } }));
    if (node.onError === 'continueRegularOutput') return { main: [failed()], error: errInfo(lastError, node.name) };
    if (node.onError === 'continueErrorOutput') { const m: MainOutput = Array.from({ length: outs }, () => null); m[outs - 1] = failed(); return { main: m, error: errInfo(lastError, node.name) }; }
    return { main: [], threw: lastError, error: errInfo(lastError, node.name) };
  };

  const enqueueChildren = (node: WorkflowNode, runIdx: number, main: MainOutput) => {
    const fresh: Pending[] = [];
    (workflow.connections[node.name]?.main ?? []).forEach((group, outputIndex) => {
      const items = main[outputIndex];
      for (const t of group ?? []) {
        const child = byName.get(t.node);
        if (!child) continue;
        if (scope && !scope.has(child.name)) continue;
        // n8n: veri yoksa çocuk çalışmaz — istisna: 0'dan büyük girişe giden boş veri (Merge'ün beklemesi için)
        if (!items || (items.length === 0 && t.index === 0)) continue;
        const info: SourceInfo = { previousNode: node.name, previousNodeOutput: outputIndex, previousNodeRun: runIdx };
        const slots = inputSlotsWithConnections(child.name);
        const needsAll = (getNodeType(child.type)?.inputs ?? 1) > 1 && slots.size > 1;
        if (!needsAll) { fresh.push({ node: child, inputs: [items], source: [info] }); continue; }
        const w = waiting.get(child.name) ?? { node: child, inputs: [], source: [] };
        w.inputs[t.index] = items; w.source[t.index] = info;
        waiting.set(child.name, w);
        if ([...slots].every((s) => w.inputs[s] !== undefined)) { waiting.delete(child.name); fresh.push(w); }
      }
    });
    stack.unshift(...fresh); // ilk dal tamamen bitmeden ikincisine geçilmez
  };

  // --- Ana döngü ---
  let runs = 0;
  try {
    for (;;) {
      if (abort.aborted) { result.status = 'canceled'; break; }
      let next = stack.shift();
      if (!next) {
        // Yığın bitti; kısmi girişli bekleyen düğüm (ör. Merge'ün diğer dalı hiç veri üretmedi) varsa onu çalıştır
        const key = [...waiting.keys()][0];
        if (key === undefined) break;
        next = waiting.get(key)!; waiting.delete(key);
      }
      if (++runs > maxRuns) throw new NodeOperationError('Maximum number of node executions exceeded', 'The workflow may contain an infinite loop.');
      const node = next.node;
      const runIndex = runData[node.name]?.length ?? 0;
      opts.onNodeStart?.(node.name);
      const startTime = Date.now();
      const out = await runNode(next);
      const task: TaskData = {
        startTime, executionTime: Date.now() - startTime, executionIndex: executionIndex++,
        executionStatus: out.threw ? 'error' : 'success', source: next.source, data: { main: out.main }, error: out.error,
      };
      (runData[node.name] ??= []).push(task);
      result.lastNodeExecuted = node.name;
      opts.onNodeDone?.(node.name, task);
      if (out.threw) { result.status = 'error'; result.error = out.error; break; }
      if (dest && node.name === dest) continue; // hedefte dur; çocukları kapsam dışı
      enqueueChildren(node, runIndex, out.main);
    }
  } catch (e) {
    result.status = 'error'; result.error = errInfo(e);
  }
  result.finishedAt = Date.now();
  result.webhookResponse = webhookResponse;
  return result;
}

export async function defaultHttp(o: HttpRequestOptions): Promise<HttpResponse> {
  const url = new URL(o.url);
  for (const [k, v] of Object.entries(o.qs ?? {})) { if (Array.isArray(v)) for (const x of v) url.searchParams.append(k, String(x)); else if (v !== undefined) url.searchParams.append(k, String(v)); }
  const headers = { ...(o.headers ?? {}) };
  let body: BodyInit | undefined;
  if (o.body !== undefined && !['GET', 'HEAD'].includes(o.method.toUpperCase())) {
    if (typeof o.body === 'string' || o.body instanceof Uint8Array || o.body instanceof URLSearchParams || o.body instanceof FormData) body = o.body as BodyInit;
    else { body = JSON.stringify(o.body); headers['content-type'] ??= 'application/json'; }
  }
  const ctl = new AbortController();
  const timer = o.timeoutMs ? setTimeout(() => ctl.abort(), o.timeoutMs) : undefined;
  o.signal?.addEventListener('abort', () => ctl.abort(), { once: true });
  try {
    const res = await fetch(url, { method: o.method, headers, body, redirect: o.followRedirects === false ? 'manual' : 'follow', signal: ctl.signal });
    const buf = Buffer.from(await res.arrayBuffer());
    return { statusCode: res.status, statusMessage: res.statusText, headers: Object.fromEntries(res.headers.entries()), body: buf, url: res.url };
  } catch (e) {
    const err = e as { name?: string; message?: string; cause?: { code?: string; message?: string } };
    const code = err.cause?.code;
    // n8n HTTP Request düğümünün bağlantı hata iletileri (bellekten; doğrulanmadı → SPEC)
    const msg = err.name === 'AbortError' ? 'The connection timed out'
      : code === 'ECONNREFUSED' ? 'The service refused the connection - perhaps it is offline'
      : code === 'ENOTFOUND' || code === 'EAI_AGAIN' ? 'The connection cannot be established, this usually occurs due to an incorrect host(domain) value'
      : code ? `${code}: ${err.cause?.message ?? err.message}` : String(err.cause?.message ?? err.message);
    throw new NodeOperationError(msg, 'Check the URL and your network connection.');
  } finally { if (timer) clearTimeout(timer); }
}
