// Telegram Trigger (n8n: Triggers → "On app event" → Telegram → "On message"): arayüzden ekleme, yayın ve getUpdates yoklaması.
// Yerel sahte Telegram sunucusu; gerçek hizmete istek yok. Yoklama her 3 sn çalışır.
import { _electron as electron } from 'playwright';
import { mkdtemp } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- sahte Telegram: update kuyruğu, offset ile onaylama ----------
const queue = [{ update_id: 100, message: { message_id: 1, chat: { id: 5 }, from: { id: 9 }, text: 'eski mesaj' } }];
let calls = 0; const bodies = [];
const server = http.createServer((req, res) => {
  let raw = ''; req.on('data', (c) => (raw += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url !== '/botTG-TOKEN/getUpdates') { res.statusCode = 404; return res.end(JSON.stringify({ ok: false, error_code: 404, description: 'Not Found' })); }
    calls++; const b = raw ? JSON.parse(raw) : {}; bodies.push(b);
    const result = b.offset === -1 ? queue.slice(-1) : queue.filter((u) => u.update_id >= b.offset);
    res.end(JSON.stringify({ ok: true, result }));
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const dataDir = await mkdtemp(path.join(tmpdir(), 'porakal-tgtrig-'));
const app = await electron.launch({ args: [root], cwd: root, env: { ...process.env, N8N_MASAUSTU_DATA: dataDir, N8N_MASAUSTU_PORT: '0', N8N_MASAUSTU_NO_TRAY: '1' } });
const page = await app.firstWindow();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.waitForSelector('[data-test-id=app-shell]');
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
const query = (sql, ...a) => { const d = new DatabaseSync(path.join(dataDir, 'n8n-masaustu.db'), { readOnly: true }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const closeNdv = async () => { await page.keyboard.press('Escape'); await page.waitForSelector('[data-test-id=ndv]', { state: 'detached' }); };

const credId = await page.evaluate(([b]) => window.n8n.credentials.create('Telegram botum', 'telegramApi', { accessToken: 'TG-TOKEN', baseUrl: b }), [base]);

// ---------- arayüz: On app event → Telegram → On message ----------
await page.evaluate(() => { location.hash = '#/workflow/new'; });
await page.waitForSelector('[data-test-id=canvas-add-first-step-button]');
await page.locator('[data-test-id=canvas-add-first-step-button]').click();
await page.locator('[data-entry=app-events]').click();
check('"On app event" listesi Telegram gösterir', (await page.locator('[data-test-id=node-creator-list]').innerText()).includes('Telegram'));
await page.locator('[data-entry="n8n-nodes-base.telegramTrigger"]').click();
await page.locator('[data-entry="n8n-nodes-base.telegramTrigger:On message"]').click();
await page.waitForSelector('[data-test-id=ndv]');
check('düğüm "Telegram Trigger" adıyla eklenir', (await page.locator('[data-test-id=canvas-node][data-node-name="Telegram Trigger"]').count()) === 1);
await page.locator('[data-test-id=credential-select-telegramApi]').selectOption(credId);
check('parametreler: Trigger On, Additional Fields', await page.evaluate(() => ['Trigger On', 'Additional Fields'].every((t) => document.body.innerText.includes(t))));
await closeNdv();

// ---------- yayın + yoklama ----------
const wfId = await page.evaluate(() => location.hash.match(/workflow\/([^/?]+)/)?.[1]);
await sleep(1500);
const wf = await page.evaluate((id) => window.n8n.workflows.get(id), wfId);
const trig = wf.nodes.find((n) => n.type === 'n8n-nodes-base.telegramTrigger');
check('düğüm kimlik bilgisini taşır', trig.credentials?.telegramApi?.id === credId);
const unset = await page.evaluate(async (a) => (await window.n8n.workflows.create(a)).id, { name: 'Kimliksiz', nodes: [{ ...trig, credentials: {}, id: 'x1' }], connections: {}, settings: { executionOrder: 'v1' } });
const bad = await page.evaluate((id) => window.n8n.workflows.publish(id), unset);
check('kimlik bilgisi seçilmemiş Telegram Trigger yayınlanamaz', JSON.stringify(bad).includes('Telegram credential'), JSON.stringify(bad).slice(0, 160));
const pub = await page.evaluate((id) => window.n8n.workflows.publish(id), wfId);
check('yayın başarılı', !JSON.stringify(pub).includes('error') && query('SELECT active FROM workflows WHERE id=?', wfId)[0].active === 1, JSON.stringify(pub).slice(0, 160));
const execs = () => query("SELECT id, status, data FROM executions WHERE workflow_id = ? AND mode != 'manual' ORDER BY id", wfId);
await sleep(7000);
check('birikmiş eski güncelleme çalıştırma başlatmaz; offset kalıcı', execs().length === 0 && Number(JSON.parse(query('SELECT static_data FROM workflows WHERE id=?', wfId)[0].static_data ?? '{}')['telegramOffset:Telegram Trigger']) === 101, `çağrı=${calls}`);
check('ilk istek offset -1; sonrakiler offset 101', bodies[0]?.offset === -1 && bodies.slice(1).every((b) => b.offset === 101));

queue.push({ update_id: 101, message: { message_id: 2, chat: { id: 5 }, from: { id: 9 }, text: 'Netflix ödemesi' } }, { update_id: 102, message: { message_id: 3, chat: { id: 5 }, from: { id: 9 }, text: 'Spotify' } });
let rows = [];
for (let i = 0; i < 40 && !rows.length; i++) { await sleep(500); rows = execs(); }
check('yeni güncellemeler gelince tek çalıştırma başlar', rows.length === 1 && rows[0].status === 'success', `çalıştırma=${rows.length} ${rows[0]?.status}`);
const items = rows[0] ? (JSON.parse(rows[0].data)?.runData?.['Telegram Trigger']?.[0]?.data?.main?.[0] ?? []) : [];
check('çıktı: 2 güncelleme, n8n biçimi (message.text), sırayla', items.length === 2 && items[0].json.message.text === 'Netflix ödemesi' && items[1].json.update_id === 102);
await sleep(7000);
check('aynı güncellemeler ikinci kez çalıştırmaz', execs().length === 1);
const info = await page.evaluate(() => window.n8n.triggers.info());
check('tetikleyici bilgisinde sorun yok', (info.issues ?? []).length === 0, JSON.stringify(info.issues));
await page.evaluate((id) => window.n8n.workflows.unpublish(id), wfId);
const after = calls; await sleep(6500);
check('Unpublish yoklamayı durdurur', calls === after);
check('konsol hatası yok', errors.length === 0, errors.join(' | ').slice(0, 200));
await app.close(); server.close();
const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} geçti`);
process.exit(ok === results.length ? 0 : 1);
