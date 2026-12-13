import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { getNodeType } from '../../nodes/registry';
import type { Connections, WorkflowNode } from '../../shared/types';
import { executeWorkflow, type WorkflowDefinition } from '../executor';
import { NODE_IMPLS } from '.';
import { clearMemories } from './ai';
import type { Item } from '../types';

// Gerçek HTTP üzerinden konuşan yerel sahte model sunucusu (OpenAI /chat/completions ve Anthropic /v1/messages biçimleri).
interface Req { url: string; headers: http.IncomingHttpHeaders; body: any } // eslint-disable-line @typescript-eslint/no-explicit-any
let server: http.Server; let base = '';
const seen: Req[] = [];
let script: Array<(r: Req) => { status?: number; json: unknown }> = [];
const fallback = (): { status?: number; json: unknown } => ({ json: { choices: [{ message: { role: 'assistant', content: 'varsayılan' } }] } });
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = ''; req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const r: Req = { url: req.url ?? '', headers: req.headers, body: raw ? JSON.parse(raw) : null };
      seen.push(r);
      if (r.url.startsWith('/hello')) { res.end('selam-dunya'); return; }
      const out = (script.shift() ?? fallback)(r);
      res.statusCode = out.status ?? 200; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(out.json));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });
beforeEach(() => { seen.length = 0; script = []; clearMemories(); });

const B = 'n8n-nodes-base.';
type Spec = [name: string, type: string, params?: Record<string, unknown>, extra?: Partial<WorkflowNode>];
const mkNodes = (specs: Spec[]): WorkflowNode[] => specs.map(([name, type, parameters = {}, extra = {}], i) => ({ id: String(i), name, type: B + type, typeVersion: getNodeType(B + type)?.typeVersion ?? 1, position: [i * 224, 0], parameters, ...extra }));
const cred = (type: string): Partial<WorkflowNode> => ({ credentials: { [type]: { id: 'c1', name: 'test' } } });
const ai = (conns: Connections, from: string, kind: string, to: string) => { ((conns[from] ??= {})[kind] ??= [[]])[0]!.push({ node: to, type: kind, index: 0 }); };
const run = (nodes: Spec[], links: Array<[string, string, string?]>, extra = {}) => {
  const connections: Connections = {};
  for (const [from, to, kind = 'main'] of links) ai(connections, from, kind, to);
  const wf: WorkflowDefinition = { id: 'wf1', name: 'ai', nodes: mkNodes(nodes), connections };
  return executeWorkflow({ workflow: wf, mode: 'manual', impls: NODE_IMPLS, getCredential: async (_id, type): Promise<Record<string, string>> => (type === 'ollamaApi' ? { baseUrl: base } : { apiKey: 'test-key', baseUrl: `${base}/v1` }), ...extra });
};
const out = (r: { runData: Record<string, Array<{ data: { main: Array<Item[] | null> } }>> }, node: string): Item[] => (r.runData[node].at(-1)!.data.main[0] ?? []) as Item[];
const say = (content: string) => () => ({ json: { choices: [{ message: { role: 'assistant', content } }] } });
const callTool = (name: string, args: unknown) => () => ({ json: { choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] } });
const chat = (text: string, sessionId = 's1') => ({ triggerItems: [{ json: { sessionId, action: 'sendMessage', chatInput: text } }], startNodes: ['Chat'] });
const MODEL: Spec = ['Model', 'lmChatOpenAi', { model: 'test-model', options: { temperature: 0.2 } }, cred('openAiApi')];
const CHAT_AGENT: [Spec[], Array<[string, string, string?]>] = [[['Chat', 'chatTrigger'], ['Agent', 'agent'], MODEL], [['Chat', 'Agent'], ['Model', 'Agent', 'ai_languageModel']]];

describe('Basic LLM Chain', () => {
  it('OpenAI uyumlu isteği doğru biçimde yollar; çıktı {text}', async () => {
    script.push(say('Merhaba Dünya'));
    const r = await run([['Trigger', 'manualTrigger'], ['Seed', 'set', { assignments: { assignments: [{ id: '1', name: 'konu', value: 'kedi', type: 'string' }] } }], ['Chain', 'chainLlm', { promptType: 'define', text: '={{ $json.konu }} hakkında yaz', systemMessage: 'Kısa yaz' }], MODEL],
      [['Trigger', 'Seed'], ['Seed', 'Chain'], ['Model', 'Chain', 'ai_languageModel']]);
    expect(r.status).toBe('success');
    expect(out(r, 'Chain')[0].json).toEqual({ text: 'Merhaba Dünya' });
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe('/v1/chat/completions');
    expect(seen[0].headers.authorization).toBe('Bearer test-key');
    expect(seen[0].body).toMatchObject({ model: 'test-model', temperature: 0.2, messages: [{ role: 'system', content: 'Kısa yaz' }, { role: 'user', content: 'kedi hakkında yaz' }] });
    expect(r.runData.Model).toBeUndefined(); // alt düğüm ana akışta yürütülmez
  });
  it('model alt düğümü yoksa anlaşılır hata', async () => {
    const r = await run([['Trigger', 'manualTrigger'], ['Chain', 'chainLlm', { promptType: 'define', text: 'x' }]], [['Trigger', 'Chain']]);
    expect(r.status).toBe('error');
    expect(r.error!.message).toBe('A Chat Model sub-node must be connected');
  });
  it('sohbet girdisi yoksa "No prompt specified"', async () => {
    const r = await run(...CHAT_AGENT);
    expect(r.error!.message).toBe('No prompt specified');
  });
});

describe('model hataları', () => {
  it('HTTP 401 gövdesindeki iletiyi taşır', async () => {
    script.push(() => ({ status: 401, json: { error: { message: 'Incorrect API key provided' } } }));
    const r = await run(CHAT_AGENT[0], CHAT_AGENT[1], chat('selam'));
    expect(r.status).toBe('error');
    expect(r.error!.message).toBe('The model request failed (HTTP 401): Incorrect API key provided');
    expect(r.error!.description).toContain('API key');
  });
  it('sunucu kapalıysa bağlantı hatası', async () => {
    const dead = http.createServer(); await new Promise<void>((r) => dead.listen(0, '127.0.0.1', r));
    const port = (dead.address() as AddressInfo).port; await new Promise((r) => dead.close(r));
    const r = await run(CHAT_AGENT[0], CHAT_AGENT[1], { ...chat('selam'), getCredential: async () => ({ apiKey: 'k', baseUrl: `http://127.0.0.1:${port}/v1` }) });
    expect(r.error!.message).toBe('The service refused the connection - perhaps it is offline');
  });
  it('kimlik bilgisi seçilmemişse bildirir', async () => {
    const specs: Spec[] = [['Chat', 'chatTrigger'], ['Agent', 'agent'], ['Model', 'lmChatOpenAi', { model: 'm' }]];
    const r = await run(specs, CHAT_AGENT[1], chat('selam'));
    expect(r.error!.message).toBe('Node does not have any credentials set for "openAiApi"');
  });
});

describe('AI Agent', () => {
  it('Chat Trigger → Agent: sistem iletisi + kullanıcı iletisi, çıktı {output}', async () => {
    script.push(say('Selam!'));
    const r = await run(CHAT_AGENT[0], CHAT_AGENT[1], chat('merhaba'));
    expect(r.status).toBe('success');
    expect(out(r, 'Agent')[0].json).toEqual({ output: 'Selam!' });
    expect(seen[0].body.messages).toEqual([{ role: 'system', content: 'You are a helpful assistant' }, { role: 'user', content: 'merhaba' }]);
    expect(seen[0].body.tools).toBeUndefined();
  });
  it('araç döngüsü: Code Tool çağrılır, sonuç modele döner, ara adımlar kaydedilir', async () => {
    script.push(callTool('Buyuk_Harf', { query: 'kedi' }), say('Sonuç: KEDİ'));
    const specs: Spec[] = [['Chat', 'chatTrigger'], ['Agent', 'agent', { options: { returnIntermediateSteps: true } }], MODEL, ['Buyuk Harf', 'toolCode', { description: 'Metni büyük harfe çevirir', jsCode: 'return query.toLocaleUpperCase("tr");' }]];
    const r = await run(specs, [['Chat', 'Agent'], ['Model', 'Agent', 'ai_languageModel'], ['Buyuk Harf', 'Agent', 'ai_tool']], chat('kediyi büyüt'));
    expect(r.status).toBe('success');
    expect(seen[0].body.tools).toEqual([{ type: 'function', function: { name: 'Buyuk_Harf', description: 'Metni büyük harfe çevirir', parameters: { type: 'object', properties: { query: { type: 'string', description: 'Input for the tool' } }, required: ['query'] } } }]);
    const second = seen[1].body.messages;
    expect(second.at(-2)).toMatchObject({ role: 'assistant', tool_calls: [{ id: 'call_1', function: { name: 'Buyuk_Harf' } }] });
    expect(second.at(-1)).toEqual({ role: 'tool', tool_call_id: 'call_1', content: 'KEDİ' });
    expect(out(r, 'Agent')[0].json).toEqual({ output: 'Sonuç: KEDİ', intermediateSteps: [{ tool: 'Buyuk_Harf', input: { query: 'kedi' }, observation: 'KEDİ' }] });
  });
  it('olmayan araç adı modele hata olarak döner, döngü sürer', async () => {
    script.push(callTool('yok', {}), say('tamam'));
    const r = await run(CHAT_AGENT[0], CHAT_AGENT[1], chat('x'));
    expect(r.status).toBe('success');
    expect(seen[1].body.messages.at(-1).content).toContain('the tool "yok" does not exist');
  });
  it('en fazla yineleme aşılınca hata', async () => {
    for (let i = 0; i < 3; i++) script.push(callTool('yok', {}));
    const specs: Spec[] = [['Chat', 'chatTrigger'], ['Agent', 'agent', { options: { maxIterations: 2 } }], MODEL];
    const r = await run(specs, CHAT_AGENT[1], chat('x'));
    expect(r.error!.message).toBe('Agent stopped due to max iterations');
    expect(seen).toHaveLength(2);
  });
  it('HTTP Request Tool: yer tutucuları doldurur ve yanıtı modele verir', async () => {
    script.push(callTool('Selam', { ad: 'a b' }), say('bitti'));
    const specs: Spec[] = [['Chat', 'chatTrigger'], ['Agent', 'agent'], MODEL, ['Selam', 'toolHttpRequest', { toolDescription: 'selam getirir', method: 'GET', url: `${base}/hello?ad={ad}` }]];
    const r = await run(specs, [['Chat', 'Agent'], ['Model', 'Agent', 'ai_languageModel'], ['Selam', 'Agent', 'ai_tool']], chat('x'));
    expect(r.status).toBe('success');
    expect(seen[1].url).toBe('/hello?ad=a%20b');
    expect(seen[2].body.messages.at(-1)).toEqual({ role: 'tool', tool_call_id: 'call_1', content: 'selam-dunya' });
    expect(seen[0].body.tools[0].function.parameters.required).toEqual(['ad']);
  });
  it('Simple Memory: aynı oturumda geçmiş gelir, farklı oturumda gelmez; oturum yoksa hata', async () => {
    const specs: Spec[] = [['Chat', 'chatTrigger'], ['Agent', 'agent'], MODEL, ['Memory', 'memoryBufferWindow', { contextWindowLength: 1 }]];
    const links: Array<[string, string, string?]> = [['Chat', 'Agent'], ['Model', 'Agent', 'ai_languageModel'], ['Memory', 'Agent', 'ai_memory']];
    script.push(say('bir'), say('iki'), say('üç'), say('dört'));
    await run(specs, links, chat('ilk', 'A'));
    await run(specs, links, chat('ikinci', 'A'));
    expect(seen[1].body.messages.map((m: { role: string; content: string }) => `${m.role}:${m.content}`)).toEqual(['system:You are a helpful assistant', 'user:ilk', 'assistant:bir', 'user:ikinci']);
    await run(specs, links, chat('üçüncü', 'A'));
    expect(seen[2].body.messages.map((m: { content: string }) => m.content)).toEqual(['You are a helpful assistant', 'ikinci', 'iki', 'üçüncü']); // pencere uzunluğu 1
    await run(specs, links, chat('başka', 'B'));
    expect(seen[3].body.messages).toHaveLength(2);
    const noSession = await run(specs, links, { triggerItems: [{ json: { chatInput: 'x' } }], startNodes: ['Chat'] });
    expect(noSession.error!.message).toBe('No session ID found');
  });
  it('kısmi yürütme: Agent hedefken alt düğümler ana akışa katılmaz', async () => {
    script.push(say('ok'));
    const r = await run(CHAT_AGENT[0], CHAT_AGENT[1], { ...chat('x'), destinationNode: 'Agent' });
    expect(r.status).toBe('success');
    expect(Object.keys(r.runData).sort()).toEqual(['Agent', 'Chat']);
  });
});

describe('diğer modeller', () => {
  it('Anthropic: Messages API biçimi, araç kullanımı', async () => {
    script.push(() => ({ json: { content: [{ type: 'tool_use', id: 'tu_1', name: 'Buyuk', input: { query: 'a' } }] } }), () => ({ json: { content: [{ type: 'text', text: 'A!' }] } }));
    const specs: Spec[] = [['Chat', 'chatTrigger'], ['Agent', 'agent', { options: { systemMessage: 'sistem' } }], ['Model', 'lmChatAnthropic', { model: 'claude-x' }, cred('anthropicApi')], ['Buyuk', 'toolCode', { description: 'd', jsCode: 'return query.toUpperCase();' }]];
    const r = await run(specs, [['Chat', 'Agent'], ['Model', 'Agent', 'ai_languageModel'], ['Buyuk', 'Agent', 'ai_tool']], { ...chat('x'), getCredential: async () => ({ apiKey: 'ak', baseUrl: base }) });
    expect(r.status).toBe('success');
    expect(out(r, 'Agent')[0].json.output).toBe('A!');
    expect(seen[0].url).toBe('/v1/messages');
    expect(seen[0].headers['x-api-key']).toBe('ak');
    expect(seen[0].body).toMatchObject({ model: 'claude-x', system: 'sistem', messages: [{ role: 'user', content: 'x' }], tools: [{ name: 'Buyuk', input_schema: { type: 'object' } }] });
    expect(seen[1].body.messages.slice(1)).toEqual([{ role: 'assistant', content: [{ type: 'tool_use', id: 'tu_1', name: 'Buyuk', input: { query: 'a' } }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: 'A' }] }]);
  });
  it('Ollama: taban adres + /v1, anahtarsız', async () => {
    script.push(say('yerel'));
    const specs: Spec[] = [['Chat', 'chatTrigger'], ['Agent', 'agent'], ['Model', 'lmChatOllama', { model: 'llama3' }, cred('ollamaApi')]];
    const r = await run(specs, CHAT_AGENT[1], chat('x'));
    expect(out(r, 'Agent')[0].json.output).toBe('yerel');
    expect(seen[0].url).toBe('/v1/chat/completions');
    expect(seen[0].headers.authorization).toBeUndefined();
  });
});
