// Gelişmiş yapay zekâ düğümleri: Chat Trigger, AI Agent, Basic LLM Chain; alt düğümler (sohbet modelleri, Simple Memory, araçlar).
// Alt düğümler `supply` ile bir nesne sağlar; ana düğüm `ctx.aiChildren(kind)` ile onları alır (n8n: getInputConnectionData).
import { NodeOperationError, type ChatMemory, type ChatMessage, type ChatModel, type ExecCtx, type NodeImpl, type ToolSpec } from '../context';
import { anthropicChat, openAiChat, safeJson, type LlmConfig } from '../lib/llm';
import type { Item } from '../types';

const notDirect = (what: string): NodeImpl['execute'] => async () => { throw new NodeOperationError(`${what} cannot be run on its own`, 'Connect it to an AI Agent or Basic LLM Chain and run that node.'); };

// ---------- Sohbet modelleri ----------
const modelOf = (ctx: ExecCtx, defaultModel: string): string => {
  const raw = ctx.param<unknown>('model', 0, defaultModel);
  const v = raw && typeof raw === 'object' ? (raw as { value?: unknown }).value : raw; // kaynak bulucu biçimi
  const name = String(v ?? '').trim();
  if (!name) throw new NodeOperationError('The "Model" parameter is required', 'Type the name of the model to use.');
  return name;
};
const optNum = (ctx: ExecCtx, path: string): number | undefined => { const v = ctx.param<unknown>(path, 0); return v === undefined || v === '' ? undefined : Number(v); };

function chatModelImpl(kind: 'openai' | 'anthropic' | 'ollama'): NodeImpl {
  return {
    execute: notDirect('A chat model'),
    supply: async (ctx): Promise<ChatModel> => {
      const credType = kind === 'openai' ? 'openAiApi' : kind === 'anthropic' ? 'anthropicApi' : 'ollamaApi';
      const cred = await ctx.getCredential(credType);
      const model = modelOf(ctx, kind === 'openai' ? 'gpt-4o-mini' : kind === 'anthropic' ? 'claude-sonnet-4-5' : '');
      const optBase = String(ctx.param('options.baseURL', 0, '') ?? '').trim();
      const defBase = kind === 'openai' ? 'https://api.openai.com/v1' : kind === 'anthropic' ? 'https://api.anthropic.com' : 'http://localhost:11434';
      let baseUrl = optBase || String(cred.baseUrl || '').trim() || defBase;
      if (kind === 'ollama') baseUrl = `${baseUrl.replace(/\/+$/, '')}/v1`; // Ollama OpenAI uyumlu uç noktası
      const cfg: LlmConfig = { http: (o) => ctx.httpRequest(o), baseUrl, apiKey: cred.apiKey, model, temperature: optNum(ctx, 'options.temperature'), maxTokens: optNum(ctx, 'options.maxTokens') };
      return { name: model, complete: (messages, o) => (kind === 'anthropic' ? anthropicChat(cfg, messages, o?.tools) : openAiChat(cfg, messages, o?.tools)) };
    },
  };
}

// ---------- Simple Memory (süreç içi, oturum anahtarına göre) ----------
const memories = new Map<string, ChatMessage[]>();
export const clearMemories = () => memories.clear();

const memoryImpl: NodeImpl = {
  execute: notDirect('Simple Memory'),
  supply: async (ctx): Promise<ChatMemory> => {
    const windowLen = Math.max(1, Number(ctx.param('contextWindowLength', 0, 5)));
    const keyFor = (i: number) => {
      const fromInput = ctx.param<string>('sessionIdType', 0, 'fromInput') === 'fromInput';
      const id = fromInput ? ctx.inputItems()[i]?.json.sessionId : ctx.param('sessionKey', i, '');
      if (id === undefined || id === null || id === '') {
        throw new NodeOperationError('No session ID found', fromInput ? 'Run the workflow with a Chat Trigger, or set the Session ID to "Define below".' : 'Set the "Key" parameter.');
      }
      return `${ctx.workflow.id ?? ctx.workflow.name}:${ctx.node.name}:${String(id)}`;
    };
    return {
      load: async (i) => memories.get(keyFor(i)) ?? [],
      save: async (i, user, assistant) => {
        const k = keyFor(i);
        const next = [...(memories.get(k) ?? []), { role: 'user' as const, content: user }, { role: 'assistant' as const, content: assistant }];
        memories.set(k, next.slice(-windowLen * 2));
      },
    };
  },
};

// ---------- Araçlar ----------
const toolName = (ctx: ExecCtx, explicit?: string) => (explicit?.trim() || ctx.node.name).replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64) || 'tool';
const limit = (s: string, n = 20_000) => (s.length > n ? `${s.slice(0, n)}… [truncated]` : s);
const QUERY_SCHEMA = { type: 'object', properties: { query: { type: 'string', description: 'Input for the tool' } }, required: ['query'] };

const toolCodeImpl: NodeImpl = {
  execute: notDirect('A tool'),
  supply: async (ctx): Promise<ToolSpec> => {
    const code = String(ctx.param('jsCode', 0, ''));
    const description = String(ctx.param('description', 0, '')).trim();
    if (!description) throw new NodeOperationError('The "Description" parameter is required', 'The model uses the description to decide when to call the tool.');
    return {
      name: toolName(ctx, ctx.param<string>('name', 0, '')), description, parameters: QUERY_SCHEMA,
      call: async (args) => {
        const query = typeof args.query === 'string' ? args.query : JSON.stringify(args.query ?? args);
        try {
          const r = await ctx.runCode(`const query = ${JSON.stringify(query)};\n${code}`, 0);
          return typeof r.value === 'string' ? r.value : JSON.stringify(r.value ?? null);
        } catch (e) { return `Error: ${(e as Error).message}`; }
      },
    };
  },
};

const toolHttpImpl: NodeImpl = {
  execute: notDirect('A tool'),
  supply: async (ctx): Promise<ToolSpec> => {
    const description = String(ctx.param('toolDescription', 0, '')).trim();
    if (!description) throw new NodeOperationError('The "Description" parameter is required', 'The model uses the description to decide when to call the tool.');
    const urlT = String(ctx.param('url', 0, ''));
    if (!urlT) throw new NodeOperationError('The "URL" parameter is required');
    const method = String(ctx.param('method', 0, 'GET')).toUpperCase();
    const bodyT = ctx.param<boolean>('sendBody', 0, false) ? String(ctx.param('jsonBody', 0, '')) : '';
    const defs = (ctx.param<{ values?: Array<{ name: string; description?: string }> }>('placeholderDefinitions', 0, {})?.values ?? []).filter((d) => d.name);
    const found = new Set<string>(); for (const m of `${urlT}\n${bodyT}`.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) found.add(m[1]);
    const names = [...new Set([...defs.map((d) => d.name), ...found])];
    const properties = Object.fromEntries(names.map((n) => [n, { type: 'string', description: defs.find((d) => d.name === n)?.description ?? n }]));
    return {
      name: toolName(ctx), description, parameters: names.length ? { type: 'object', properties, required: names } : QUERY_SCHEMA,
      call: async (args) => {
        const fill = (t: string, enc: boolean) => t.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, n: string) => (n in args ? (enc ? encodeURIComponent(String(args[n])) : String(args[n])) : `{${n}}`));
        try {
          const res = await ctx.httpRequest({ method, url: fill(urlT, true), body: bodyT ? safeBody(fill(bodyT, false)) : undefined, timeoutMs: 30_000 });
          const text = res.body.toString('utf8');
          return res.statusCode >= 400 ? `Error: HTTP ${res.statusCode} ${limit(text, 500)}` : limit(text);
        } catch (e) { return `Error: ${(e as Error).message}`; }
      },
    };
  },
};
const safeBody = (s: string): unknown => { try { return JSON.parse(s); } catch { return s; } };

const toolWorkflowImpl: NodeImpl = {
  execute: notDirect('A tool'),
  supply: async (ctx): Promise<ToolSpec> => {
    const raw = ctx.param<unknown>('workflowId', 0, '');
    const id = String((raw && typeof raw === 'object' ? (raw as { value?: unknown }).value : raw) ?? '').trim();
    if (!id) throw new NodeOperationError('The "Workflow" parameter is required');
    const description = String(ctx.param('description', 0, '')).trim();
    if (!description) throw new NodeOperationError('The "Description" parameter is required', 'The model uses the description to decide when to call the tool.');
    return {
      name: toolName(ctx, ctx.param<string>('name', 0, '')), description, parameters: QUERY_SCHEMA,
      call: async (args) => {
        try { return JSON.stringify((await ctx.executeWorkflow(id, [{ json: args }])).map((i) => i.json)); } catch (e) { return `Error: ${(e as Error).message}`; }
      },
    };
  },
};

// ---------- Çıkarım döngüsü ----------
export interface AgentStep { tool: string; input: Record<string, unknown>; observation: string }

export async function runAgent(model: ChatModel, tools: ToolSpec[], messages: ChatMessage[], maxIterations: number, onStep?: (s: AgentStep) => void): Promise<string> {
  const convo = [...messages];
  const byName = new Map(tools.map((t) => [t.name, t]));
  for (let i = 0; i < maxIterations; i++) {
    const r = await model.complete(convo, { tools });
    if (!r.toolCalls.length) return r.content;
    convo.push({ role: 'assistant', content: r.content, toolCalls: r.toolCalls });
    for (const call of r.toolCalls) {
      const tool = byName.get(call.name);
      const args = safeJson(call.arguments);
      const observation = tool ? await tool.call(args) : `Error: the tool "${call.name}" does not exist. Available tools: ${[...byName.keys()].join(', ') || 'none'}`;
      onStep?.({ tool: call.name, input: args, observation });
      convo.push({ role: 'tool', content: observation, toolCallId: call.id });
    }
  }
  throw new NodeOperationError('Agent stopped due to max iterations', `The agent did not finish within ${maxIterations} iterations. Increase "Max Iterations" in the options.`);
}

const one = async <T,>(ctx: ExecCtx, kind: 'ai_languageModel' | 'ai_memory' | 'ai_tool', required: boolean, label: string): Promise<T | undefined> => {
  const list = await ctx.aiChildren<T>(kind);
  if (!list.length && required) throw new NodeOperationError(`A ${label} sub-node must be connected`, `Connect a ${label} to the "${ctx.node.name}" node and run it again.`);
  return list[0]?.value;
};

function promptFor(ctx: ExecCtx, i: number): string {
  const type = ctx.param<string>('promptType', i, 'auto');
  if (type === 'define') {
    const t = String(ctx.param('text', i, '')).trim();
    if (!t) throw new NodeOperationError('The "Prompt (User Message)" parameter is empty', undefined, i);
    return t;
  }
  const t = ctx.inputItems()[i]?.json.chatInput;
  if (typeof t !== 'string' || !t) {
    throw new NodeOperationError('No prompt specified', "Expected to find the prompt in an input field called 'chatInput' (this is what the chat trigger node outputs). To use something else, change the 'Prompt' parameter", i);
  }
  return t;
}

const agentImpl: NodeImpl = {
  execute: async (ctx) => {
    const model = (await one<ChatModel>(ctx, 'ai_languageModel', true, 'Chat Model'))!;
    const memory = await one<ChatMemory>(ctx, 'ai_memory', false, 'Memory');
    const tools = (await ctx.aiChildren<ToolSpec>('ai_tool')).map((t) => t.value);
    const out: Item[] = [];
    const items = ctx.inputItems();
    for (let i = 0; i < items.length; i++) {
      try {
        const prompt = promptFor(ctx, i);
        const system = String(ctx.param('options.systemMessage', i, 'You are a helpful assistant'));
        const history = memory ? await memory.load(i) : [];
        const steps: AgentStep[] = [];
        const text = await runAgent(model, tools, [{ role: 'system', content: system }, ...history, { role: 'user', content: prompt }], Math.max(1, Number(ctx.param('options.maxIterations', i, 10))), (s) => steps.push(s));
        await memory?.save(i, prompt, text);
        const json: Record<string, unknown> = { output: text };
        if (ctx.param<boolean>('options.returnIntermediateSteps', i, false)) json.intermediateSteps = steps;
        out.push({ json, pairedItem: { item: i } });
      } catch (e) { if (!ctx.continueOnFail()) throw e; out.push({ json: { error: (e as Error).message }, pairedItem: { item: i } }); }
    }
    return [out];
  },
};

const chainImpl: NodeImpl = {
  execute: async (ctx) => {
    const model = (await one<ChatModel>(ctx, 'ai_languageModel', true, 'Chat Model'))!;
    const out: Item[] = [];
    const items = ctx.inputItems();
    for (let i = 0; i < items.length; i++) {
      try {
        const prompt = promptFor(ctx, i);
        const msgs: ChatMessage[] = [];
        const sys = String(ctx.param('systemMessage', i, '')).trim();
        if (sys) msgs.push({ role: 'system', content: sys });
        msgs.push({ role: 'user', content: prompt });
        const r = await model.complete(msgs);
        out.push({ json: { text: r.content }, pairedItem: { item: i } });
      } catch (e) { if (!ctx.continueOnFail()) throw e; out.push({ json: { error: (e as Error).message }, pairedItem: { item: i } }); }
    }
    return [out];
  },
};


type Attr = { name?: string; type?: string; description?: string; required?: boolean };
/** Bilgi çıkarıcı: metinden şemaya uyan nesne çıkarır (n8n "Information Extractor"). Sohbet modeli alt düğümü gerekir. */
function extractionSchema(ctx: ExecCtx, i: number): { schema: Record<string, unknown>; required: string[]; types: Record<string, string> } {
  const kind = ctx.param<string>('schemaType', i, 'fromAttributes');
  const types: Record<string, string> = {};
  if (kind === 'manual') {
    const raw = ctx.param<unknown>('inputSchema', i, '');
    let schema: Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    try { schema = typeof raw === 'string' ? JSON.parse(raw) : (raw as Record<string, any>); } catch { throw new NodeOperationError('The "Input Schema" is not valid JSON', undefined, i); } // eslint-disable-line @typescript-eslint/no-explicit-any
    if (!schema || typeof schema !== 'object') throw new NodeOperationError('The "Input Schema" is empty', undefined, i);
    for (const [k, v] of Object.entries(schema.properties ?? {})) types[k] = String((v as { type?: string }).type ?? 'string');
    return { schema, required: Array.isArray(schema.required) ? schema.required.map(String) : [], types };
  }
  if (kind === 'fromJson') {
    const raw = ctx.param<unknown>('jsonSchemaExample', i, '');
    let ex: Record<string, unknown>;
    try { ex = typeof raw === 'string' ? JSON.parse(raw) : (raw as Record<string, unknown>); } catch { throw new NodeOperationError('The "JSON Example" is not valid JSON', undefined, i); }
    const properties: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(ex ?? {})) { const t = typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : Array.isArray(v) ? 'array' : typeof v === 'object' && v ? 'object' : 'string'; properties[k] = { type: t }; types[k] = t; }
    return { schema: { type: 'object', properties }, required: [], types };
  }
  const list = (ctx.param<{ attributes?: Attr[] }>('attributes', i, {}) ?? {}).attributes ?? [];
  if (!list.length) throw new NodeOperationError('Add at least one attribute to extract', 'Open the node and add attributes under “Attributes”.', i);
  const properties: Record<string, unknown> = {}; const required: string[] = [];
  for (const a of list) {
    const name = String(a.name ?? '').trim();
    if (!name) throw new NodeOperationError('Every attribute needs a name', undefined, i);
    const t = a.type === 'date' ? 'string' : String(a.type || 'string');
    types[name] = a.type === 'date' ? 'date' : t;
    properties[name] = { type: t, ...(a.type === 'date' ? { format: 'date', description: `${a.description ?? ''} (ISO 8601 date, YYYY-MM-DD)`.trim() } : a.description ? { description: a.description } : {}) };
    if (a.required) required.push(name);
  }
  return { schema: { type: 'object', properties, required }, required, types };
}

function parseJsonLoose(text: string): Record<string, unknown> | null {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = (fence ? fence[1] : text).trim();
  const start = body.indexOf('{'); const end = body.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  try { const v = JSON.parse(body.slice(start, end + 1)); return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null; } catch { return null; }
}

const extractorImpl: NodeImpl = {
  execute: async (ctx) => {
    const model = (await one<ChatModel>(ctx, 'ai_languageModel', true, 'Chat Model'))!;
    const out: Item[] = [];
    const items = ctx.inputItems();
    for (let i = 0; i < items.length; i++) {
      try {
        const text = String(ctx.param('text', i, '')).trim();
        if (!text) throw new NodeOperationError('The "Text" parameter is empty', 'Map the text to extract from, e.g. {{ $json.text }}', i);
        const { schema, required, types } = extractionSchema(ctx, i);
        const opts = ctx.param<{ systemPromptTemplate?: string }>('options', i, {}) ?? {};
        const system = String(opts.systemPromptTemplate ?? '').trim() || 'You are an expert extraction algorithm. Only extract relevant information from the text. If you do not know the value of an attribute, use null; never invent values.';
        const r = await model.complete([
          { role: 'system', content: `${system}\nRespond with ONLY one JSON object that matches this JSON schema, with no commentary:\n${JSON.stringify(schema)}` },
          { role: 'user', content: text },
        ]);
        const obj = parseJsonLoose(r.content);
        if (!obj) throw new NodeOperationError('The model did not return a JSON object', `Model reply: ${r.content.slice(0, 200)}`, i);
        for (const [k, t] of Object.entries(types)) {
          const v = obj[k];
          if (v === undefined || v === null || v === '') { obj[k] = null; continue; }
          if (t === 'number' && typeof v !== 'number') { const n = Number(String(v).replace(/[^0-9.,-]/g, '').replace(/,(?=\d{3}\b)/g, '').replace(',', '.')); obj[k] = Number.isFinite(n) ? n : null; }
          else if (t === 'boolean' && typeof v !== 'boolean') obj[k] = /^(true|yes|1|evet)$/i.test(String(v));
        }
        const missing = required.filter((k) => obj[k] === null || obj[k] === undefined);
        if (missing.length) throw new NodeOperationError(`Failed to extract required attribute${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`, 'The text did not contain the value. Make the attribute optional or improve the description.', i);
        out.push({ json: { output: obj }, pairedItem: { item: i } });
      } catch (e) { if (!ctx.continueOnFail()) throw e; out.push({ json: { error: (e as Error).message }, pairedItem: { item: i } }); }
    }
    return [out];
  },
};

const chatTriggerImpl: NodeImpl = {
  // Sohbet iletisi çalıştırıcıya triggerItems ile gelir; doğrudan çalıştırmada boş ileti üretir.
  execute: async () => [[{ json: { sessionId: `manual-${Date.now()}`, action: 'sendMessage', chatInput: '' } }]],
};

export const aiImpls: Record<string, NodeImpl> = {
  'n8n-nodes-base.chatTrigger': chatTriggerImpl,
  'n8n-nodes-base.agent': agentImpl,
  'n8n-nodes-base.chainLlm': chainImpl,
  'n8n-nodes-base.informationExtractor': extractorImpl,
  'n8n-nodes-base.lmChatOpenAi': chatModelImpl('openai'),
  'n8n-nodes-base.lmChatAnthropic': chatModelImpl('anthropic'),
  'n8n-nodes-base.lmChatOllama': chatModelImpl('ollama'),
  'n8n-nodes-base.memoryBufferWindow': memoryImpl,
  'n8n-nodes-base.toolCode': toolCodeImpl,
  'n8n-nodes-base.toolHttpRequest': toolHttpImpl,
  'n8n-nodes-base.toolWorkflow': toolWorkflowImpl,
};
