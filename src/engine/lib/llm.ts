// Sohbet modeli istemcileri: OpenAI uyumlu (/chat/completions — OpenAI, OmniRoute, Ollama /v1) ve Anthropic Messages API.
// HTTP çağrısı bağlamdan gelir (iptal/zaman aşımı yürütücüde); burada yalnız istek/yanıt biçimleri vardır.
import { NodeOperationError, type ChatMessage, type HttpRequestOptions, type HttpResponse, type ToolCall, type ToolSpec } from '../context';

type Http = (o: HttpRequestOptions) => Promise<HttpResponse>;
export interface LlmResult { content: string; toolCalls: ToolCall[] }
export interface LlmConfig { http: Http; baseUrl: string; apiKey?: string; model: string; temperature?: number; maxTokens?: number; timeoutMs?: number }

const trimUrl = (u: string) => u.replace(/\/+$/, '');

function parseBody(res: HttpResponse): Record<string, any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const text = res.body.toString('utf8');
  try { return JSON.parse(text) as Record<string, any>; } catch { return { raw: text }; } // eslint-disable-line @typescript-eslint/no-explicit-any
}

function fail(res: HttpResponse, body: Record<string, any>): never { // eslint-disable-line @typescript-eslint/no-explicit-any
  const msg = body.error?.message ?? body.message ?? (typeof body.error === 'string' ? body.error : undefined) ?? body.raw?.slice?.(0, 300) ?? res.statusMessage;
  throw new NodeOperationError(`The model request failed (HTTP ${res.statusCode}): ${String(msg)}`, res.statusCode === 401 || res.statusCode === 403 ? 'Check the API key of the credential.' : undefined);
}

function connectError(e: unknown, baseUrl: string): never {
  if (e instanceof NodeOperationError) throw e;
  const err = e as { message?: string; cause?: { code?: string } };
  const code = err.cause?.code;
  if (code === 'ECONNREFUSED') throw new NodeOperationError('The model server refused the connection', `Is the server at ${baseUrl} running?`);
  if (code === 'ENOTFOUND') throw new NodeOperationError('The model server host could not be found', `Check the base URL: ${baseUrl}`);
  throw new NodeOperationError(`The model request failed: ${err.message ?? String(e)}`);
}

export async function openAiChat(cfg: LlmConfig, messages: ChatMessage[], tools?: ToolSpec[]): Promise<LlmResult> {
  const body: Record<string, unknown> = {
    model: cfg.model,
    messages: messages.map((m) => {
      if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
      if (m.role === 'assistant' && m.toolCalls?.length) return { role: 'assistant', content: m.content || null, tool_calls: m.toolCalls.map((t) => ({ id: t.id, type: 'function', function: { name: t.name, arguments: t.arguments } })) };
      return { role: m.role, content: m.content };
    }),
  };
  if (cfg.temperature !== undefined) body.temperature = cfg.temperature;
  if (cfg.maxTokens) body.max_tokens = cfg.maxTokens;
  if (tools?.length) body.tools = tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
  let res: HttpResponse;
  try { res = await cfg.http({ method: 'POST', url: `${trimUrl(cfg.baseUrl)}/chat/completions`, headers, body, timeoutMs: cfg.timeoutMs ?? 120_000 }); } catch (e) { return connectError(e, cfg.baseUrl); }
  const json = parseBody(res);
  if (res.statusCode >= 400) fail(res, json);
  const msg = json.choices?.[0]?.message;
  if (!msg) throw new NodeOperationError('The model returned no message', JSON.stringify(json).slice(0, 300));
  const toolCalls: ToolCall[] = (msg.tool_calls ?? []).map((t: any, i: number) => ({ id: String(t.id ?? `call_${i}`), name: String(t.function?.name ?? ''), arguments: String(t.function?.arguments ?? '{}') })); // eslint-disable-line @typescript-eslint/no-explicit-any
  return { content: typeof msg.content === 'string' ? msg.content : Array.isArray(msg.content) ? msg.content.map((c: any) => c.text ?? '').join('') : '', toolCalls }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** Anthropic Messages API: sistem iletisi ayrı alan, araç çağrıları tool_use / tool_result blokları. */
export async function anthropicChat(cfg: LlmConfig, messages: ChatMessage[], tools?: ToolSpec[]): Promise<LlmResult> {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const out: Array<{ role: 'user' | 'assistant'; content: unknown }> = [];
  for (const m of messages) {
    if (m.role === 'system') continue;
    if (m.role === 'tool') {
      const block = { type: 'tool_result', tool_use_id: m.toolCallId, content: m.content };
      const last = out[out.length - 1];
      if (last?.role === 'user' && Array.isArray(last.content)) (last.content as unknown[]).push(block); else out.push({ role: 'user', content: [block] });
    } else if (m.role === 'assistant' && m.toolCalls?.length) {
      out.push({ role: 'assistant', content: [...(m.content ? [{ type: 'text', text: m.content }] : []), ...m.toolCalls.map((t) => ({ type: 'tool_use', id: t.id, name: t.name, input: safeJson(t.arguments) }))] });
    } else out.push({ role: m.role as 'user' | 'assistant', content: m.content });
  }
  const body: Record<string, unknown> = { model: cfg.model, max_tokens: cfg.maxTokens ?? 4096, messages: out };
  if (system) body.system = system;
  if (cfg.temperature !== undefined) body.temperature = cfg.temperature;
  if (tools?.length) body.tools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
  let res: HttpResponse;
  try { res = await cfg.http({ method: 'POST', url: `${trimUrl(cfg.baseUrl)}/v1/messages`, headers: { 'content-type': 'application/json', 'x-api-key': cfg.apiKey ?? '', 'anthropic-version': '2023-06-01' }, body, timeoutMs: cfg.timeoutMs ?? 120_000 }); } catch (e) { return connectError(e, cfg.baseUrl); }
  const json = parseBody(res);
  if (res.statusCode >= 400) fail(res, json);
  const blocks: any[] = Array.isArray(json.content) ? json.content : []; // eslint-disable-line @typescript-eslint/no-explicit-any
  return {
    content: blocks.filter((b) => b.type === 'text').map((b) => b.text).join(''),
    toolCalls: blocks.filter((b) => b.type === 'tool_use').map((b) => ({ id: String(b.id), name: String(b.name), arguments: JSON.stringify(b.input ?? {}) })),
  };
}

export function safeJson(s: string): Record<string, unknown> {
  try { const v = JSON.parse(s || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : { input: v }; } catch { return { input: s }; }
}
