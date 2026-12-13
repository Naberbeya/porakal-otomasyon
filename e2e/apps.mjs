// Uçtan uca (Faz 7): Telegram / Slack / Discord düğümleri arayüzden; yerel sahte API sunucusuna (gerçek hizmete istek yok).
import { _electron as electron } from 'playwright';
import http from 'node:http';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'e2e', 'out');
await mkdir(out, { recursive: true });
const dataDir = await mkdtemp(path.join(tmpdir(), 'n8nmasaustu-apps-'));
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`); };
const B = 'n8n-nodes-base.';

const seen = [];
const server = http.createServer((req, res) => {
  let raw = ''; req.on('data', (c) => (raw += c));
  req.on('end', () => {
    seen.push({ url: req.url, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : null });
    res.setHeader('content-type', 'application/json');
    if (req.url.includes('/sendMessage')) return res.end(JSON.stringify({ ok: true, result: { message_id: 11, text: seen.at(-1).body.text } }));
    if (req.url === '/chat.postMessage') return res.end(JSON.stringify({ ok: false, error: 'channel_not_found' }));
    if (req.url.startsWith('/api/webhooks')) return res.end(JSON.stringify({ id: '77', content: seen.at(-1).body.content }));
    res.statusCode = 404; res.end('{}');
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const app = await electron.launch({ args: [root], cwd: root, env: { ...process.env, N8N_MASAUSTU_DATA: dataDir, N8N_MASAUSTU_PORT: '0', N8N_MASAUSTU_NO_TRAY: '1' } });
const page = await app.firstWindow();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.waitForSelector('[data-test-id=app-shell]');
const mkCred = (name, type, data) => page.evaluate(async (a) => await window.n8n.credentials.create(...a), [name, type, data]);
const tg = await mkCred('Bot', 'telegramApi', { accessToken: 'TESTTOKEN', baseUrl: base });
const sl = await mkCred('Slack', 'slackApi', { accessToken: 'xoxb-test', baseUrl: base });
const dc = await mkCred('Hook', 'discordWebhookApi', { webhookUri: `${base}/api/webhooks/1/abc` });
const n = (id, name, type, parameters, x, credentials) => ({ id, name, type: B + type, typeVersion: 1, position: [x, 0], parameters, ...(credentials ? { credentials } : {}) });
const nodes = [
  n('1', 'Trigger', 'manualTrigger', {}, 0),
  n('2', 'Telegram', 'telegram', { operation: 'sendMessage', chatId: '42', text: 'merhaba dünya' }, 224, { telegramApi: { id: tg, name: 'Bot' } }),
  n('3', 'Slack', 'slack', { operation: 'post', channelId: 'C404', text: 'selam' }, 448, { slackApi: { id: sl, name: 'Slack' } }),
  n('4', 'Discord', 'discord', { authentication: 'webhook', content: 'hey' }, 672, { discordWebhookApi: { id: dc, name: 'Hook' } }),
];
const conn = (a, b) => ({ [a]: { main: [[{ node: b, type: 'main', index: 0 }]] } });
const wid = await page.evaluate(async (a) => (await window.n8n.workflows.create(a)).id, { name: 'Uygulamalar', nodes, connections: { ...conn('Trigger', 'Telegram'), ...conn('Telegram', 'Slack'), ...conn('Slack', 'Discord') }, settings: { executionOrder: 'v1' } });
await page.evaluate((id) => { location.hash = `#/workflow/${id}`; }, wid);
await page.waitForSelector('[data-test-id=canvas-node]');

// Düğüm paneli
await page.locator('[data-test-id=canvas-node][data-node-name="Discord"] [data-test-id=canvas-node-output-plus]').first().click();
await page.locator('[data-test-id=node-creator-search-bar]').fill('telegram');
check('düğüm panelinde Telegram bulunur ("Apps" bölümü)', (await page.locator('[data-test-id=node-creator-item]').allInnerTexts()).some((t) => t.includes('Telegram')));
await page.keyboard.press('Escape');

// Telegram adımı tek başına
await page.locator('[data-test-id=canvas-node][data-node-name="Telegram"]').dblclick();
await page.waitForSelector('[data-test-id=ndv]');
check('Telegram NDV: kimlik bilgisi seçili görünür', (await page.locator('[data-test-id=credential-select-telegramApi]').inputValue()) === tg);
await page.locator('[data-test-id=ndv-execute-step]').click();
await page.waitForSelector('[data-test-id=ndv-output-count]');
const o1 = await page.locator('[data-test-id=ndv-output-panel] [data-test-id=data-table]').innerText();
check('Telegram adımı: sahte API çıktısı tabloda (message_id 11)', o1.includes('message_id') && o1.includes('11'), o1.replace(/\s+/g, ' '));
check('istek /bot<token>/sendMessage ve doğru gövde', seen[0]?.url === '/botTESTTOKEN/sendMessage' && seen[0].body.chat_id === '42' && seen[0].body.text === 'merhaba dünya');
await page.keyboard.press('Escape');
await page.waitForSelector('[data-test-id=ndv]', { state: 'detached' });

// Tüm iş akışı: Slack hata verir → Discord çalışmaz
await page.locator('[data-test-id=execute-workflow-pill]').click();
await page.waitForSelector('[data-test-id=canvas-node-status-error]');
check('Slack hatası canvas rozetinde, Discord çalışmadı', (await page.locator('[data-test-id=canvas-node][data-node-name="Slack"][data-status=error]').count()) === 1 && !seen.some((s) => s.url.startsWith('/api/webhooks')));
await page.locator('[data-test-id=canvas-node][data-node-name="Slack"]').dblclick();
await page.waitForSelector('[data-test-id=ndv]');
const errText = await page.locator('[data-test-id=ndv]').innerText();
check('NDV hata iletisi n8n biçiminde', errText.includes('Slack error response: "channel_not_found"'));
await page.screenshot({ path: path.join(out, 'apps-01-slack-error.png') });
await page.keyboard.press('Escape');

// Slack "continue" ile ikinci iş akışı → akış Discord'a ulaşır
const wid2 = await page.evaluate(async (a) => (await window.n8n.workflows.create(a)).id, { name: 'Uygulamalar 2', nodes: nodes.map((x) => (x.name === 'Slack' ? { ...x, onError: 'continueRegularOutput' } : x)), connections: { ...conn('Trigger', 'Telegram'), ...conn('Telegram', 'Slack'), ...conn('Slack', 'Discord') }, settings: { executionOrder: 'v1' } });
await page.evaluate((id) => { location.hash = `#/workflow/${id}`; }, wid2);
await page.waitForSelector('[data-test-id=execute-workflow-pill]');
await page.locator('[data-test-id=execute-workflow-pill]').click();
await page.waitForSelector('[data-test-id=canvas-node][data-node-name="Discord"][data-status=success]', { timeout: 15000 });
check('Slack "continue" iken akış Discord\'a ulaşır; Discord webhook çağrıldı', seen.some((s) => s.url === '/api/webhooks/1/abc?wait=true' && s.body.content === 'hey'));
check('konsol hatası yok', errors.length === 0, errors.join(' | '));

await app.close();
server.close();
await rm(dataDir, { recursive: true, force: true });
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} geçti`);
process.exit(bad ? 1 : 0);
