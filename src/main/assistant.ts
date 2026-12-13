// Assistant: OpenAI uyumlu bir uç noktaya (varsayılan yerel OmniRoute) akışlı sohbet + iş akışı araçları.
// Sahte yanıt yoktur: uç nokta/anahtar/model eksik ya da sunucu hata verirse hata olduğu gibi arayüze iletilir.
import { getNodeType, NODE_TYPES } from '../nodes/registry';
import { PROPERTIES, type PropDef } from '../nodes/properties';
import { connect, createNode, findNode, type WorkflowDoc } from '../shared/workflow-ops';
import type { AssistantEvent, AssistantMessage, Connections, WorkflowNode } from '../shared/types';
import type { Store } from '../store/db';
import type { Vault } from './vault';

const SYSTEM = `You are the assistant built into Porakal Otomasyon, a desktop workflow automation app that works like n8n.
You help the user build, edit and understand workflows. You can act with tools; never claim to have created or changed a workflow unless a tool call succeeded.
Rules:
- Before creating a workflow, call list_node_types to see which node types exist, and get_node_schema for the nodes you use so parameter names are exact. Only use node types from that list.
- Workflows need a trigger node (e.g. n8n-nodes-base.manualTrigger, scheduleTrigger, webhook, chatTrigger).
- connections use the n8n export format: {"Source Node": {"main": [[{"node": "Target Node", "type": "main", "index": 0}]]}}. AI sub-nodes (chat model, memory, tools) connect to the AI Agent / chain with their own type, e.g. {"OpenAI Chat Model": {"ai_languageModel": [[{"node": "AI Agent", "type": "ai_languageModel", "index": 0}]]}}.
- Credentials cannot be set by you; tell the user which credential to select in the node afterwards.
- Reply in the user's language, briefly. After a tool succeeds, say what was built and what the user still has to do (credentials, values).`;

interface ToolDef { name: string; description: string; parameters: Record<string, unknown> }
const TOOLS: ToolDef[] = [
  { name: 'list_node_types', description: 'List every node type available in this app with a one-line description.', parameters: { type: 'object', properties: {} } },
  { name: 'get_node_schema', description: 'Get the parameters (names, types, defaults, options) of one node type.', parameters: { type: 'object', properties: { type: { type: 'string', description: 'Node type, e.g. n8n-nodes-base.httpRequest' } }, required: ['type'] } },
  { name: 'create_workflow', description: 'Create a new workflow and open it for the user. Returns the workflow id or a list of validation problems to fix.', parameters: { type: 'object', properties: {
    name: { type: 'string' },
    nodes: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, type: { type: 'string' }, parameters: { type: 'object' }, position: { type: 'array', items: { type: 'number' } } }, required: ['name', 'type'] } },
    connections: { type: 'object', description: 'n8n connections object' },
  }, required: ['name', 'nodes', 'connections'] } },
  { name: 'edit_workflow', description: 'Replace the nodes and connections of an existing workflow (pass the complete new lists). Use explain_node first to read the current workflow.', parameters: { type: 'object', properties: {
    id: { type: 'string' }, name: { type: 'string' },
    nodes: { type: 'array', items: { type: 'object' } }, connections: { type: 'object' },
  }, required: ['id', 'nodes', 'connections'] } },
  { name: 'explain_node', description: 'Read a workflow: its nodes (type, parameters) and connections, optionally just one node. Also lists workflows when id is omitted.', parameters: { type: 'object', properties: { id: { type: 'string', description: 'Workflow id; omit to list workflows' }, node: { type: 'string', description: 'Node name' } } } },
];

const sch = (d: PropDef, depth = 0): Record<string, unknown> => ({
  name: d.name, type: d.type, default: d.default, description: d.description,
  options: Array.isArray(d.options) && d.options.length && depth < 3
    ? (d.options as Array<{ value?: unknown; name: string; values?: PropDef[] }>).map((x) => (x.values ? { name: x.name, values: x.values.map((v) => sch(v, depth + 1)) } : 'value' in x ? x.value : sch(x as unknown as PropDef, depth + 1)))
    : undefined,
  showWhen: d.displayOptions?.show,
});

interface RawNode { name?: unknown; type?: unknown; parameters?: unknown; position?: unknown }

/** Modelin verdiği düğüm/bağlantı listesini doğrular ve gerçek WorkflowNode'lara çevirir; sorun listesi modele geri verilir. */
export function buildWorkflow(rawNodes: unknown, rawConns: unknown): { nodes: WorkflowNode[]; connections: Connections; problems: string[] } {
  const problems: string[] = [];
  const nodes: WorkflowNode[] = [];
  const doc: WorkflowDoc = { name: '', nodes, connections: {}, settings: {}, pinData: {} };
  if (!Array.isArray(rawNodes) || !rawNodes.length) return { nodes, connections: {}, problems: ['"nodes" must be a non-empty array'] };
  (rawNodes as RawNode[]).forEach((r, i) => {
    const name = typeof r?.name === 'string' ? r.name.trim() : '';
    const type = typeof r?.type === 'string' ? r.type : '';
    if (!name) { problems.push(`nodes[${i}]: "name" is required`); return; }
    if (nodes.some((n) => n.name === name)) { problems.push(`nodes[${i}]: duplicate node name "${name}"`); return; }
    const t = getNodeType(type);
    if (!t) { problems.push(`node "${name}": unknown type "${type}" (call list_node_types)`); return; }
    const n = createNode(t, [0, 0], []);
    n.name = name;
    n.parameters = r.parameters && typeof r.parameters === 'object' && !Array.isArray(r.parameters) ? { ...n.parameters, ...(r.parameters as Record<string, unknown>) } : n.parameters;
    const known = new Set((PROPERTIES[type] ?? []).map((d) => d.name));
    if (known.size) for (const k of Object.keys((r.parameters as object) ?? {})) if (!known.has(k)) problems.push(`node "${name}": unknown parameter "${k}" (valid: ${[...known].join(', ')})`);
    const pos = Array.isArray(r.position) && r.position.length === 2 && r.position.every((x) => typeof x === 'number') ? (r.position as [number, number]) : null;
    n.position = pos ?? [(nodes.length) * 224, t.aiOutput ? 176 : 0];
    nodes.push(n);
  });
  if (!nodes.some((n) => getNodeType(n.type)?.group === 'trigger')) problems.push('the workflow needs at least one trigger node');
  if (rawConns && typeof rawConns === 'object') {
    for (const [from, types] of Object.entries(rawConns as Record<string, Record<string, unknown>>)) {
      if (!findNode(doc, from)) { problems.push(`connections: unknown source node "${from}"`); continue; }
      for (const [kind, groups] of Object.entries(types ?? {})) {
        if (!['main', 'ai_languageModel', 'ai_memory', 'ai_tool'].includes(kind)) { problems.push(`connections: unknown connection type "${kind}"`); continue; }
        (Array.isArray(groups) ? groups : []).forEach((g, oi) => {
          for (const t of Array.isArray(g) ? (g as Array<{ node?: string; index?: number }>) : []) {
            if (!t?.node || !findNode(doc, t.node)) { problems.push(`connections: "${from}" points to unknown node "${t?.node}"`); continue; }
            if (!connect(doc, from, t.node, oi, t.index ?? 0, kind as 'main')) problems.push(`connections: cannot connect "${from}" → "${t.node}" as ${kind} (output ${oi}, input ${t.index ?? 0}); check that the node types accept this connection`);
          }
        });
      }
    }
  }
  return { nodes, connections: doc.connections, problems };
}

interface StreamResult { content: string; toolCalls: Array<{ id: string; name: string; arguments: string }> }

export class Assistant {
  private active = new Map<string, AbortController>();
  constructor(private store: Store, private vault: Vault, private emit: (e: AssistantEvent) => void) {}

  cancel(chatId: string) { this.active.get(chatId)?.abort(); }

  private config() {
    const s = this.store.getSettings();
    const baseUrl = s.assistantBaseUrl.trim().replace(/\/+$/, '');
    let apiKey = '';
    if (s.assistantCredentialId) {
      const c = this.vault.resolve(s.assistantCredentialId, 'openAiApi');
      if (!c) throw new Error('The selected assistant credential could not be found. Choose another one in the assistant settings.');
      apiKey = c.data.apiKey ?? '';
    }
    if (!baseUrl) throw new Error('No endpoint configured. Open the model menu and set the base URL.');
    if (!s.assistantModel.trim()) throw new Error('No model selected. Open the model menu and choose or type a model name.');
    return { baseUrl, apiKey, model: s.assistantModel.trim() };
  }

  /** Mevcut modelleri uç noktadan okur (model menüsü için). */
  async listModels(): Promise<string[]> {
    const s = this.store.getSettings();
    const base = s.assistantBaseUrl.trim().replace(/\/+$/, '');
    const key = s.assistantCredentialId ? this.vault.resolve(s.assistantCredentialId, 'openAiApi')?.data.apiKey : undefined;
    const res = await fetch(`${base}/models`, { headers: key ? { authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(10_000) });
    const json = await res.json().catch(() => ({})) as { data?: Array<{ id?: string }>; error?: { message?: string } };
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${json.error?.message ?? res.statusText}`);
    return (json.data ?? []).map((m) => String(m.id)).filter(Boolean);
  }

  async send(chatId: string, text: string): Promise<void> {
    const ctl = new AbortController();
    this.active.set(chatId, ctl);
    const chat = this.store.getChat(chatId) ?? { id: chatId, title: text.trim().slice(0, 48) || 'New chat', messages: [] as AssistantMessage[] };
    chat.messages.push({ role: 'user', content: text });
    const reply: AssistantMessage = { role: 'assistant', content: '', workflows: [], tools: [] };
    this.store.saveChat(chatId, chat.title, chat.messages);
    try {
      const cfg = this.config();
      const convo: Array<Record<string, unknown>> = [{ role: 'system', content: SYSTEM }, ...chat.messages.map((m) => ({ role: m.role, content: m.content }))];
      for (let round = 0; round < 8; round++) {
        const r = await this.stream(cfg, convo, ctl.signal, (d) => { reply.content += d; this.emit({ chatId, type: 'delta', text: d }); });
        if (!r.toolCalls.length) break;
        convo.push({ role: 'assistant', content: r.content || null, tool_calls: r.toolCalls.map((t) => ({ id: t.id, type: 'function', function: { name: t.name, arguments: t.arguments } })) });
        for (const call of r.toolCalls) {
          const out = this.runTool(call.name, call.arguments, (w) => { reply.workflows!.push(w); this.emit({ chatId, type: 'workflow', ...w }); });
          reply.tools!.push({ name: call.name, ok: out.ok, summary: out.summary });
          this.emit({ chatId, type: 'tool', name: call.name, ok: out.ok, summary: out.summary });
          convo.push({ role: 'tool', tool_call_id: call.id, content: out.content });
        }
        if (round === 7) throw new Error('The assistant used too many tool rounds without finishing.');
      }
      this.emit({ chatId, type: 'done' });
    } catch (e) {
      const aborted = ctl.signal.aborted;
      const message = aborted ? 'Stopped' : (e as Error).message;
      reply.error = !aborted;
      if (!aborted) this.emit({ chatId, type: 'error', message });
      else this.emit({ chatId, type: 'done' });
      if (!reply.content && !aborted) reply.content = message;
    } finally {
      this.active.delete(chatId);
      chat.messages.push(reply);
      this.store.saveChat(chatId, chat.title, chat.messages);
    }
  }

  private async stream(cfg: { baseUrl: string; apiKey: string; model: string }, messages: Array<Record<string, unknown>>, signal: AbortSignal, onDelta: (t: string) => void): Promise<StreamResult> {
    let res: Response;
    try {
      res = await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: 'POST', signal,
        headers: { 'content-type': 'application/json', ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}) },
        body: JSON.stringify({ model: cfg.model, messages, stream: true, tools: TOOLS.map((t) => ({ type: 'function', function: t })) }),
      });
    } catch (e) {
      if (signal.aborted) throw e;
      const code = (e as { cause?: { code?: string } }).cause?.code;
      throw new Error(code === 'ECONNREFUSED' ? `Could not reach ${cfg.baseUrl} — is the model server running?` : `Request failed: ${(e as Error).message}`);
    }
    if (!res.ok) {
      const body = await res.text();
      let msg = body.slice(0, 300);
      try { const j = JSON.parse(body) as { error?: { message?: string } | string }; msg = typeof j.error === 'string' ? j.error : j.error?.message ?? msg; } catch { /* düz metin */ }
      throw new Error(`The model server answered HTTP ${res.status}: ${msg}${res.status === 401 ? ' — select a credential with an API key in the model menu.' : ''}`);
    }
    if (!res.body) throw new Error('The model server sent no response body');
    const dec = new TextDecoder();
    let buf = ''; let content = '';
    const calls: Array<{ id: string; name: string; arguments: string }> = [];
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      buf += dec.decode(chunk, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        let j: { choices?: Array<{ delta?: { content?: string; tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }> } }>; error?: { message?: string } };
        try { j = JSON.parse(data); } catch { continue; }
        if (j.error) throw new Error(j.error.message ?? 'The model server reported an error');
        const d = j.choices?.[0]?.delta;
        if (d?.content) { content += d.content; onDelta(d.content); }
        for (const t of d?.tool_calls ?? []) {
          const i = t.index ?? 0;
          const c = (calls[i] ??= { id: t.id ?? `call_${i}`, name: '', arguments: '' });
          if (t.id) c.id = t.id;
          if (t.function?.name) c.name += t.function.name;
          if (t.function?.arguments) c.arguments += t.function.arguments;
        }
      }
    }
    return { content, toolCalls: calls.filter((c) => c.name) };
  }

  private runTool(name: string, rawArgs: string, onWorkflow: (w: { id: string; name: string; action: 'created' | 'edited' }) => void): { ok: boolean; content: string; summary: string } {
    let args: Record<string, unknown>;
    try { args = JSON.parse(rawArgs || '{}') as Record<string, unknown>; } catch { return { ok: false, content: 'Error: the tool arguments are not valid JSON', summary: 'Invalid arguments' }; }
    const fail = (m: string) => ({ ok: false, content: `Error: ${m}`, summary: m.split('\n')[0].slice(0, 120) });
    try {
      if (name === 'list_node_types') {
        return { ok: true, summary: `${NODE_TYPES.length} node types`, content: JSON.stringify(NODE_TYPES.map((t) => ({ type: t.type, name: t.displayName, description: t.description, role: t.group === 'trigger' ? 'trigger' : t.aiOutput ? `sub-node (${t.aiOutput})` : t.aiInputs ? `AI root (accepts ${t.aiInputs.map((i) => i.type).join(', ')})` : 'node' }))) };
      }
      if (name === 'get_node_schema') {
        const type = String(args.type ?? '');
        const t = getNodeType(type);
        if (!t) return fail(`unknown node type "${type}"`);
        return { ok: true, summary: t.displayName, content: JSON.stringify({ type, typeVersion: t.typeVersion, inputs: t.inputs, outputs: t.outputs.length, parameters: (PROPERTIES[type] ?? []).map((d) => sch(d)) }) };
      }
      if (name === 'create_workflow' || name === 'edit_workflow') {
        const { nodes, connections, problems } = buildWorkflow(args.nodes, args.connections);
        if (problems.length) return { ok: false, content: `Error: The workflow was NOT saved. Fix these problems and call the tool again:\n- ${problems.join('\n- ')}`, summary: `Not saved: ${problems[0]}`.slice(0, 160) };
        if (name === 'create_workflow') {
          const wfName = String(args.name ?? '').trim() || 'My workflow';
          const w = this.store.createWorkflow({ name: wfName, nodes, connections });
          onWorkflow({ id: w.id, name: w.name, action: 'created' });
          return { ok: true, summary: `Created “${w.name}”`, content: JSON.stringify({ ok: true, id: w.id, name: w.name, nodes: nodes.length }) };
        }
        const id = String(args.id ?? '');
        const cur = this.store.getWorkflow(id);
        if (!cur) return fail(`workflow "${id}" not found`);
        const w = this.store.updateWorkflow(id, { name: typeof args.name === 'string' && args.name.trim() ? args.name.trim() : cur.name, nodes, connections })!;
        onWorkflow({ id: w.id, name: w.name, action: 'edited' });
        return { ok: true, summary: `Edited “${w.name}”`, content: JSON.stringify({ ok: true, id: w.id, name: w.name, nodes: nodes.length }) };
      }
      if (name === 'explain_node') {
        if (!args.id) return { ok: true, summary: 'Listed workflows', content: JSON.stringify(this.store.listWorkflows().map((w) => ({ id: w.id, name: w.name, active: w.active }))) };
        const w = this.store.getWorkflow(String(args.id));
        if (!w) return fail(`workflow "${String(args.id)}" not found`);
        const pick = typeof args.node === 'string' ? w.nodes.filter((n) => n.name === args.node) : w.nodes;
        if (!pick.length) return fail(`node "${String(args.node)}" not found in "${w.name}"`);
        return { ok: true, summary: `Read “${w.name}”`, content: JSON.stringify({ name: w.name, nodes: pick.map((n) => ({ name: n.name, type: n.type, parameters: n.parameters, description: getNodeType(n.type)?.description })), connections: w.connections }) };
      }
      return fail(`unknown tool "${name}"`);
    } catch (e) { return fail((e as Error).message); }
  }
}
