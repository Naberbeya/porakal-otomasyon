// Gmail Trigger (n8n: Triggers → "On app event" → Gmail → "On message received"): arayüzden ekleme, Poll Times, yayın ve yoklama.
// Yerel sahte Google/Gmail sunucusu; gerçek hizmete istek yok. Yoklama her 2 sn (custom cron) çalışır.
import { _electron as electron } from 'playwright';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'e2e', 'out');
await mkdir(out, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64url');

// ---------- sahte Google + Gmail ----------
const mail = (id, subject, internalDate, labels = ['INBOX', 'UNREAD']) => ({ id, threadId: `t-${id}`, labelIds: labels, snippet: subject, internalDate: String(internalDate), payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: 'Netflix <info@netflix.com>' }, { name: 'Subject', value: subject }], body: { data: b64(`${subject} gövdesi`) } } });
const inbox = { eski: mail('eski', 'Eski makbuz', Date.now() - 3_600_000) };
let listCalls = 0; let lastList = null; let authSeen = '';
const server = http.createServer((req, res) => {
  let raw = ''; req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const send = (status, json) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(json)); };
    if (u.pathname === '/token') return send(200, { access_token: 'AT-trig', refresh_token: 'RT-trig', expires_in: 3600 });
    authSeen = req.headers.authorization ?? authSeen;
    if (u.pathname === '/gmail/v1/users/me/messages') { listCalls++; lastList = u; return send(200, { messages: Object.keys(inbox).map((id) => ({ id })) }); }
    const m = u.pathname.match(/^\/gmail\/v1\/users\/me\/messages\/(\w+)$/);
    if (m && inbox[m[1]]) return send(200, inbox[m[1]]);
    return send(404, { error: { message: 'yok' } });
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

// ---------- uygulama ----------
const dataDir = await mkdtemp(path.join(tmpdir(), 'porakal-gtrig-'));
const urlFile = path.join(dataDir, 'oauth-url.txt');
const app = await electron.launch({ args: [root], cwd: root, env: { ...process.env, N8N_MASAUSTU_DATA: dataDir, N8N_MASAUSTU_PORT: '0', N8N_MASAUSTU_NO_TRAY: '1', N8N_MASAUSTU_OAUTH_URL_FILE: urlFile } });
const page = await app.firstWindow();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.waitForSelector('[data-test-id=app-shell]');
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
const query = (sql, ...a) => { const d = new DatabaseSync(path.join(dataDir, 'n8n-masaustu.db'), { readOnly: true }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const closeNdv = async () => { await page.keyboard.press('Escape'); await page.waitForSelector('[data-test-id=ndv]', { state: 'detached' }); };

// ---------- 1) kimlik bilgisi: Google girişi API ile ----------
const credId = await page.evaluate((b) => window.n8n.credentials.create('Gmail hesabım', 'gmailOAuth2Api', { clientId: 'c.apps.googleusercontent.com', clientSecret: 'GOCSPX-sir', authUri: `${b}/auth`, tokenUri: `${b}/token`, baseUrl: b }), base);
const connecting = page.evaluate((id) => window.n8n.credentials.oauthConnect(id), credId);
let authUrl = '';
for (let i = 0; i < 50 && !authUrl; i++) { authUrl = (await readFile(urlFile, 'utf8').catch(() => '')).trim(); if (!authUrl) await sleep(100); }
const au = new URL(authUrl || 'http://x');
await fetch(`${au.searchParams.get('redirect_uri')}?code=K&state=${au.searchParams.get('state')}`);
check('Google girişi tamamlanır', (await connecting) === true);

// ---------- 2) düğüm ekleme paneli: Triggers → On app event → Gmail → On message received ----------
await page.evaluate(() => { location.hash = '#/workflow/new'; });
await page.waitForSelector('[data-test-id=canvas-add-first-step-button]');
check('sağ araç çubuğunda 5 düğme (ekle, arama, yapışkan not, Logs, AI)', (await page.locator('.tools .tool').count()) === 5);
await page.locator('[data-test-id=canvas-add-first-step-button]').click();
const roots = (await page.locator('[data-test-id=node-creator-item]').allInnerTexts()).map((t) => t.split('\n')[0]);
check('kökte "On app event" var', roots.includes('On app event'), roots.join('|'));
await page.locator('[data-entry=app-events]').click();
check('"On app event" listesi Gmail gösterir', (await page.locator('[data-test-id=node-creator-list]').innerText()).includes('Gmail'));
await page.locator('[data-entry="n8n-nodes-base.gmailTrigger"]').click();
check('Gmail içinde "Triggers" grubu ve "On message received"', (await page.locator('[data-test-id=node-creator-list]').innerText()).toLowerCase().includes('triggers') && (await page.locator('[data-test-id=node-creator-list]').innerText()).includes('On message received'));
await page.screenshot({ path: path.join(out, 'gt-01-olaylar.png') });
await page.locator('[data-entry="n8n-nodes-base.gmailTrigger:On message received"]').click();
await page.waitForSelector('[data-test-id=ndv]');
check('düğüm "Gmail Trigger" adıyla eklenir', (await page.locator('[data-test-id=canvas-node][data-node-name="Gmail Trigger"]').count()) === 1);
await page.locator('[data-test-id=credential-select-gmailOAuth2Api]').selectOption(credId);
check('parametreler n8n gibi: Poll Times, Event, Simplify, Max Emails per Poll, Filters', await page.evaluate(() => ['Poll Times', 'Event', 'Simplify', 'Max Emails per Poll', 'Filters'].every((t) => document.querySelector('[data-test-id=ndv]').innerText.includes(t))));
check('NDV başlığında n8n belgeleri bağlantısı (Docs)', (await page.locator('[data-test-id=ndv-docs-link]').getAttribute('href')) === 'https://docs.n8n.io/integrations/builtin/trigger-nodes/n8n-nodes-base.gmailtrigger/');
await page.screenshot({ path: path.join(out, 'gt-02-ndv.png') });
await closeNdv();

// ---------- 3) yayın + yoklama ----------
const wfId = await page.evaluate(() => location.hash.match(/workflow\/([^/?]+)/)?.[1]);
await sleep(1500); // otomatik kayıt
const wf = await page.evaluate((id) => window.n8n.workflows.get(id), wfId);
const trig = wf.nodes.find((n) => n.type === 'n8n-nodes-base.gmailTrigger');
check('düğüm kimlik bilgisini taşır', trig.credentials?.gmailOAuth2Api?.id === credId);
const unset = await page.evaluate(async (a) => (await window.n8n.workflows.create(a)).id, { name: 'Kimliksiz', nodes: [{ ...trig, credentials: {}, id: 'x1' }], connections: {}, settings: { executionOrder: 'v1' } });
const bad = await page.evaluate((id) => window.n8n.workflows.publish(id), unset);
check('kimlik bilgisi seçilmemiş Gmail Trigger yayınlanamaz', JSON.stringify(bad).includes('Gmail credential'), JSON.stringify(bad).slice(0, 160));
await page.evaluate(async (a) => { await window.n8n.workflows.update(a.id, { nodes: a.nodes }); }, { id: wfId, nodes: wf.nodes.map((n) => (n.id === trig.id ? { ...n, parameters: { ...n.parameters, pollTimes: { item: [{ mode: 'custom', cronExpression: '*/2 * * * * *' }] }, filters: { readStatus: 'both' }, maxResults: 5 } } : n)) });
const pub = await page.evaluate((id) => window.n8n.workflows.publish(id), wfId);
check('yayın başarılı', !JSON.stringify(pub).includes('error') && query('SELECT active FROM workflows WHERE id=?', wfId)[0].active === 1, JSON.stringify(pub).slice(0, 160));
const execs = () => query("SELECT id, status, data FROM executions WHERE workflow_id = ? AND mode != 'manual' ORDER BY id", wfId);
await sleep(5000);
check('son yoklama zamanı kalıcı (workflow static data)', Number(JSON.parse(query('SELECT static_data FROM workflows WHERE id=?', wfId)[0].static_data ?? '{}')['gmailSince:Gmail Trigger']) > 0);
check('yayın öncesinden kalan ileti çalıştırma başlatmaz', execs().length === 0 && listCalls >= 1, `yoklama=${listCalls}`);
check('yoklama Bearer belirteciyle ve süzgeçle gider', authSeen === 'Bearer AT-trig' && lastList.searchParams.get('q')?.includes('after:') && lastList.searchParams.get('maxResults') === '5', `${authSeen} ${lastList?.search}`);

inbox.yeni1 = mail('yeni1', 'Netflix ödemeniz alındı', Date.now() + 500);
inbox.yeni2 = mail('yeni2', 'Spotify makbuzu', Date.now() + 800);
let rows = [];
for (let i = 0; i < 40 && !rows.length; i++) { await sleep(500); rows = execs(); }
check('yeni iletiler gelince tek çalıştırma başlar', rows.length === 1 && rows[0].status === 'success', `çalıştırma=${rows.length} ${rows[0]?.status}`);
const data = rows[0] ? JSON.parse(rows[0].data) : null;
const items = data?.runData?.['Gmail Trigger']?.[0]?.data?.main?.[0] ?? [];
check('çıktı: 2 ileti, sadeleştirilmiş (Subject, From, text), eskiden yeniye', items.length === 2 && items[0].json.id === 'yeni1' && items[1].json.Subject === 'Spotify makbuzu' && /Netflix/.test(items[0].json.From) && /gövdesi/.test(items[0].json.text), JSON.stringify(items.map((i) => i.json.id)));
await sleep(5000);
check('aynı iletiler ikinci kez çalıştırmaz', execs().length === 1);
const info = await page.evaluate(() => window.n8n.triggers.info());
check('tetikleyici bilgisinde sorun yok', (info.issues ?? []).length === 0, JSON.stringify(info.issues));

// unpublish yoklamayı durdurur
await page.evaluate((id) => window.n8n.workflows.unpublish(id), wfId);
const callsAfter = listCalls; await sleep(4500);
check('Unpublish yoklamayı durdurur', listCalls === callsAfter);

check('konsol hatası yok', errors.length === 0, errors.join(' | ').slice(0, 200));
await app.close(); server.close();
const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} geçti`);
process.exit(ok === results.length ? 0 : 1);
