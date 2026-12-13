// Uçtan uca (Faz 6): Assistant (akışlı sohbet + araçlar, geçmiş, hata durumları) ve AI düğümleri (Chat Trigger → AI Agent + alt düğümler).
// Model sunucusu: yerel sahte OpenAI uyumlu uç nokta (gerçek HTTP). Gerçek OmniRoute anahtarı gerekmediği için ona istek atılmaz.
import { _electron as electron } from 'playwright';
import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'e2e', 'out');
await mkdir(out, { recursive: true });
const dataDir = await mkdtemp(path.join(tmpdir(), 'n8nmasaustu-ai-'));
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const B = 'n8n-nodes-base.';
const KEY = 'mock-key-123';

// ---- sahte model sunucusu ----
const calls = [];
const server = http.createServer((req, res) => {
  let raw = ''; req.on('data', (c) => (raw += c));
  req.on('end', async () => {
    const body = raw ? JSON.parse(raw) : null;
    calls.push({ url: req.url, auth: req.headers.authorization, body });
    const json = (status, o) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
    if (req.headers.authorization !== `Bearer ${KEY}`) return json(401, { error: { message: 'Authentication required' } });
    if (req.url === '/v1/models') return json(200, { data: [{ id: 'mock-model' }, { id: 'mock-model-2' }] });
    if (req.url !== '/v1/chat/completions') return json(404, { error: { message: 'not found' } });
    const msgs = body.messages;
    const toolMsgs = msgs.filter((m) => m.role === 'tool');
    const lastUser = [...msgs].reverse().find((m) => m.role === 'user')?.content ?? '';
    if (!body.stream) {
      // AI Agent düğümü (akışsız)
      if (body.tools?.length && !toolMsgs.length) return json(200, { choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: body.tools[0].function.name, arguments: '{"query":"kedi"}' } }] } }] });
      const t = toolMsgs.at(-1);
      return json(200, { choices: [{ message: { role: 'assistant', content: t ? `Araç dedi: ${t.content}` : `Cevap: ${lastUser}` } }] });
    }
    // Assistant (akışlı)
    res.setHeader('content-type', 'text/event-stream');
    const send = (d) => res.write(`data: ${JSON.stringify({ choices: [{ delta: d }] })}\n\n`);
    const toolCall = (name, args) => { send({ tool_calls: [{ index: 0, id: 'call_' + name, function: { name, arguments: '' } }] }); const s = JSON.stringify(args); send({ tool_calls: [{ index: 0, function: { arguments: s.slice(0, 20) } }] }); send({ tool_calls: [{ index: 0, function: { arguments: s.slice(20) } }] }); };
    const good = { name: 'Günlük rapor', nodes: [{ name: 'Start', type: B + 'manualTrigger' }, { name: 'Edit Fields', type: B + 'set', parameters: { assignments: { assignments: [{ id: 'a', name: 'rapor', value: 'hazır', type: 'string' }] } } }], connections: { Start: { main: [[{ node: 'Edit Fields', type: 'main', index: 0 }]] } } };
    const bad = { ...good, name: 'Bozuk', nodes: [{ name: 'Start', type: B + 'manualTrigger' }, { name: 'X', type: B + 'yokBoyleDugum' }] };
    if (lastUser.includes('yavaş')) { for (const w of ['Bir ', 'iki ', 'üç ']) { send({ content: w }); await sleep(350); } }
    else if (!toolMsgs.length) {
      send({ content: 'Tamam, kuruyorum. ' }); await sleep(150);
      toolCall('create_workflow', lastUser.includes('bozuk') ? bad : good);
    } else if (toolMsgs.at(-1).content.startsWith('Error')) {
      toolCall('create_workflow', good);
    } else send({ content: 'İş akışı hazır.' });
    res.write('data: [DONE]\n\n'); res.end();
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/v1`;

const app = await electron.launch({ args: [root], cwd: root, env: { ...process.env, N8N_MASAUSTU_DATA: dataDir, N8N_MASAUSTU_PORT: '0', N8N_MASAUSTU_NO_TRAY: '1' } });
const page = await app.firstWindow();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.waitForSelector('[data-test-id=app-shell]');
const db = () => new DatabaseSync(path.join(dataDir, 'n8n-masaustu.db'), { readOnly: true });
const query = (sql, ...a) => { const d = db(); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const go = async (hash) => { await page.evaluate((h) => { location.hash = h; }, hash); };
const ask = async (t) => { await page.locator('[data-test-id=assistant-input]').fill(t); await page.locator('[data-test-id=assistant-send]').click(); };

// ---------- Assistant: yapılandırma yokken gerçek hata ----------
await go('#/assistant');
await page.waitForSelector('[data-test-id=assistant-page]');
check('Assistant varsayılan modeli Sonnet 5.5; gönder düğmesi boş metinle kapalı', await page.locator('[data-test-id=assistant-send]').isDisabled() && (await page.locator('[data-test-id=assistant-page]').innerText()).includes('claude-sonnet-5-5'));
// uç nokta ulaşılamazken de sahte yanıt yok: gerçek bağlantı hatası
await page.evaluate(async () => { await window.n8n.settings.set('assistantBaseUrl', 'http://127.0.0.1:9/v1'); });
await page.reload();
await go('#/assistant');
await page.waitForSelector('[data-test-id=assistant-page]');
await ask('merhaba');
await page.waitForSelector('[data-test-id=assistant-msg-assistant].err');
const err1 = await page.locator('[data-test-id=assistant-msg-assistant]').innerText();
check('uç nokta ulaşılamazken sahte yanıt yok, net hata', err1.trim().length > 0 && !/merhaba! nasıl/i.test(err1), err1);
check('hata hiçbir model çağrısı yapmadan verilir', calls.length === 0);

// ---------- Model menüsü ----------
await page.locator('[data-test-id=assistant-new-chat]').click();
const credId = await page.evaluate(async (k) => await window.n8n.credentials.create('OmniRoute test', 'openAiApi', { apiKey: k[0], baseUrl: k[1] }), [KEY, base]);
await page.locator('[data-test-id=assistant-model-button]').click();
await page.locator('[data-test-id=assistant-base-url]').fill(base);
await page.locator('[data-test-id=assistant-model-input]').fill('mock-model');
await page.locator('[data-test-id=assistant-load-models]').click();
await page.waitForFunction(() => document.querySelector('[data-test-id=assistant-models-msg]')?.textContent?.includes('HTTP 401'));
check('anahtar seçilmeden modeller yüklenemez: sunucunun 401 iletisi gösterilir', /Authentication required/.test(await page.locator('[data-test-id=assistant-models-msg]').innerText()));
await page.locator('[data-test-id=assistant-credential]').selectOption(credId);
await page.locator('[data-test-id=assistant-load-models]').click();
await page.waitForFunction(() => document.querySelector('[data-test-id=assistant-models-msg]')?.textContent === '2 models');
check('kimlik bilgisi seçilince modeller yüklenir (2 models)', true);
await page.screenshot({ path: path.join(out, 'ai-01-model-menu.png') });
await page.locator('[data-test-id=assistant-save-model]').click();
check('seçilen model hap üzerinde görünür', (await page.locator('[data-test-id=assistant-model-pill]').innerText()).includes('mock-model'));

// ---------- Akışlı sohbet + create_workflow ----------
await ask('yavaş yaz');
await page.waitForFunction(() => document.querySelector('[data-test-id=assistant-msg-assistant] .tbody')?.textContent?.trim() === 'Bir', null, { timeout: 5000 });
const midStop = await page.locator('[data-test-id=assistant-stop]').isVisible();
check('yanıt akış sırasında parça parça gelir ve Durdur düğmesi görünür', midStop);
await page.waitForSelector('[data-test-id=assistant-send]');
check('akış bitince tam metin', (await page.locator('[data-test-id=assistant-msg-assistant] .tbody').innerText()).trim() === 'Bir iki üç');
check('istek yetkili ve akışlı yollandı', calls.some((c) => c.url === '/v1/chat/completions' && c.auth === `Bearer ${KEY}` && c.body.stream === true && c.body.model === 'mock-model' && c.body.tools?.length === 5));

await ask('günlük rapor iş akışı kur');
await page.waitForSelector('[data-test-id=assistant-open-workflow]');
const tools1 = await page.locator('[data-test-id=assistant-tool]').allInnerTexts();
check('araç çağrısı gösterilir (create_workflow ✓)', tools1.some((t) => t.includes('create_workflow') && t.includes('Created')), tools1.join(' | '));
const wfs = query("SELECT id, name, nodes, connections FROM workflows WHERE name = 'Günlük rapor'");
check('iş akışı veritabanında gerçek düğümlerle oluştu', wfs.length === 1 && JSON.parse(wfs[0].nodes).length === 2 && JSON.parse(wfs[0].nodes)[1].typeVersion === 3.5, wfs.length ? wfs[0].connections : 'yok');
await page.screenshot({ path: path.join(out, 'ai-02-assistant-thread.png') });
await page.locator('[data-test-id=assistant-open-workflow]').click();
await page.waitForSelector('[data-test-id=canvas-node]');
check('"Open" iş akışını editörde açar (2 düğüm)', (await page.locator('[data-test-id=canvas-node]').count()) === 2);

// ---------- Doğrulama hatası: model düzeltir ----------
await go('#/assistant');
await page.waitForSelector('[data-test-id=assistant-page]');
await page.locator('[data-test-id=assistant-history]').click();
const items = await page.locator('[data-test-id=assistant-history-item]').allInnerTexts();
check('sohbet geçmişinde iki konuşma', items.length === 2, items.join(' | '));
await page.locator('[data-test-id=assistant-history-item]').filter({ hasText: 'yavaş yaz' }).click();
await page.waitForSelector('[data-test-id=assistant-open-workflow]');
check('geçmişten sohbet açılınca mesajlar ve iş akışı kartı geri gelir', (await page.locator('[data-test-id=assistant-msg-user]').count()) >= 1);
await page.locator('[data-test-id=assistant-new-chat]').click();
await ask('bozuk bir iş akışı kur');
await page.waitForFunction(() => document.querySelectorAll('[data-test-id=assistant-tool]').length >= 2, null, { timeout: 8000 });
await page.waitForSelector('[data-test-id=assistant-open-workflow]');
const tools2 = await page.locator('[data-test-id=assistant-tool]').allInnerTexts();
check('geçersiz düğüm türü reddedilir, model düzeltip tekrar dener', tools2.length === 2 && /unknown type/.test(tools2[0]) && tools2[1].includes('Created'), tools2.join(' | '));
check('reddedilen iş akışı kaydedilmedi (yalnız "Bozuk" yok)', query("SELECT COUNT(*) AS c FROM workflows WHERE name = 'Bozuk'")[0].c === 0);

// ---------- AI düğümleri: Chat Trigger → AI Agent ----------
const mkId = (n) => n;
const nodes = [
  { id: mkId('1'), name: 'When chat message received', type: B + 'chatTrigger', typeVersion: 1.1, position: [0, 0], parameters: {} },
  { id: mkId('2'), name: 'AI Agent', type: B + 'agent', typeVersion: 2.2, position: [300, 0], parameters: {} },
  { id: mkId('3'), name: 'OpenAI Chat Model', type: B + 'lmChatOpenAi', typeVersion: 1.2, position: [220, 200], parameters: { model: 'mock-model' }, credentials: { openAiApi: { id: credId, name: 'OmniRoute test' } } },
  { id: mkId('4'), name: 'Buyuk Harf', type: B + 'toolCode', typeVersion: 1.3, position: [380, 200], parameters: { description: 'Metni büyük harfe çevirir', jsCode: 'return query.toLocaleUpperCase("tr");' } },
];
const connections = {
  'When chat message received': { main: [[{ node: 'AI Agent', type: 'main', index: 0 }]] },
  'OpenAI Chat Model': { ai_languageModel: [[{ node: 'AI Agent', type: 'ai_languageModel', index: 0 }]] },
  'Buyuk Harf': { ai_tool: [[{ node: 'AI Agent', type: 'ai_tool', index: 0 }]] },
};
const agentWf = await page.evaluate(async (a) => (await window.n8n.workflows.create(a)).id, { name: 'Ajan', nodes, connections, settings: { executionOrder: 'v1' } });
await go(`#/workflow/${agentWf}`);
await page.waitForSelector('[data-test-id=canvas-node]');
await sleep(400);
check('tuvalde 4 düğüm ve 2 kesikli AI kenarı', (await page.locator('[data-test-id=canvas-node]').count()) === 4 && (await page.locator('.vue-flow__edge.ai').count()) === 2, `${await page.locator('.vue-flow__edge.ai').count()} AI kenarı`);
const labels = await page.locator('.ai-label').allInnerTexts();
check('AI Agent altında Chat Model*, Memory, Tool girişleri', labels.join('|').replace(/\s+/g, '') === 'ChatModel*|Memory|Tool', labels.join(' | '));
await page.screenshot({ path: path.join(out, 'ai-03-agent-canvas.png') });
await page.locator('[data-test-id=open-chat-pill]').click();
await page.waitForSelector('[data-test-id=canvas-chat]');
const before = calls.length;
await page.locator('[data-test-id=chat-input]').fill('kediyi büyüt');
await page.locator('[data-test-id=chat-send]').click();
await page.waitForSelector('[data-test-id=chat-message-assistant], [data-test-id=chat-message-error]', { timeout: 15000 });
const reply = await page.locator('[data-test-id=chat-message-assistant], [data-test-id=chat-message-error]').first().innerText();
check('sohbet paneli: Agent aracı çağırır, yanıt araç çıktısını içerir', reply === 'Araç dedi: KEDİ', reply);
const agentCalls = calls.slice(before).filter((c) => !c.body.stream);
check('Agent iki model çağrısı yaptı (araç → son yanıt), sistem iletisi ve kullanıcı iletisi doğru', agentCalls.length === 2 && agentCalls[0].body.messages[1].content === 'kediyi büyüt' && agentCalls[0].body.tools[0].function.name === 'Buyuk_Harf');
check('çalıştırma sonrası Chat Trigger ve Agent başarı rozeti', (await page.locator('[data-test-id=canvas-node-status-success]').count()) === 2);
await page.screenshot({ path: path.join(out, 'ai-04-chat-panel.png') });
const execs = query('SELECT mode, status FROM executions WHERE workflow_id = ?', agentWf);
check('çalıştırma "chat" kipinde kaydedildi', execs.length === 1 && execs[0].mode === 'chat' && execs[0].status === 'success', JSON.stringify(execs));

// Hata durumu: model sunucusu 401 → sohbet panelinde gerçek hata
await page.evaluate(async ([c, b]) => { await window.n8n.credentials.update(c, 'OmniRoute test', { apiKey: 'yanlis', baseUrl: b }); }, [credId, base]);
await page.locator('[data-test-id=chat-input]').fill('tekrar');
await page.locator('[data-test-id=chat-send]').click();
await page.waitForSelector('[data-test-id=chat-message-error]');
check('yanlış anahtarla sohbet panelinde model hatası gösterilir', /HTTP 401\): Authentication required/.test(await page.locator('[data-test-id=chat-message-error]').innerText()));
await page.evaluate(async ([c, b]) => { await window.n8n.credentials.update(c, 'OmniRoute test', { apiKey: 'mock-key-123', baseUrl: b }); }, [credId, base]);

// "+" ile bellek alt düğümü ekle
await page.locator('[data-test-id=chat-close]').click();
await page.locator('[data-test-id=canvas-node][data-node-name="AI Agent"]').hover();
await page.locator('[data-test-id=canvas-node-ai-plus-ai_memory]').click();
await page.waitForSelector('[data-test-id=node-creator]');
const memTitle = await page.locator('[data-test-id=node-creator-title]').innerText();
const memItems = await page.locator('[data-test-id=node-creator-item]').allInnerTexts();
check('bellek "+" yalnız bellek düğümlerini listeler', memTitle === 'Memory' && memItems.length === 1 && memItems[0].includes('Simple Memory'), `${memTitle}: ${memItems.map((x) => x.split('\n')[0]).join(',')}`);
await page.locator('[data-test-id=node-creator-item]').click();
await page.waitForSelector('[data-test-id=ndv]');
await page.keyboard.press('Escape');
await page.waitForSelector('[data-test-id=ndv]', { state: 'detached' });
check('Simple Memory eklendi ve Agent\'a bağlandı (3 AI kenarı)', (await page.locator('.vue-flow__edge.ai').count()) === 3);
check('Memory girişi dolunca "+" kalkar, Tool girişinde kalır', (await page.locator('[data-test-id=canvas-node-ai-plus-ai_memory]').count()) === 0 && (await page.locator('[data-test-id=canvas-node-ai-plus-ai_tool]').count()) === 1);
await sleep(700);
const saved = query('SELECT connections FROM workflows WHERE id = ?', agentWf);
check('bağlantı n8n biçiminde kaydedildi (ai_memory)', JSON.parse(saved[0].connections)['Simple Memory']?.ai_memory?.[0]?.[0]?.node === 'AI Agent', saved[0].connections.slice(0, 160));

// Alt düğümde "Execute step" yok
await page.locator('[data-test-id=canvas-node][data-node-name="OpenAI Chat Model"]').hover();
check('alt düğümde "Execute step" düğmesi yok', (await page.locator('[data-test-id=canvas-node][data-node-name="OpenAI Chat Model"] [data-test-id=canvas-node-execute]').count()) === 0);
check('konsol hatası yok', errors.length === 0, errors.join(' | '));

await app.close();
server.close();
await rm(dataDir, { recursive: true, force: true });
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} geçti`);
process.exit(bad ? 1 : 0);
