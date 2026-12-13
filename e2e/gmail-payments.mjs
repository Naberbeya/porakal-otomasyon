// "Gmail'den ödemelerim" otomasyonu, n8n'deki adım adım akışla: Google ile giriş → Manual → Gmail (Action in an app → Gmail → Get many messages)
// → Information Extractor (+ Chat Model alt düğümü) → Summarize → Telegram. Yerel sahte Google/Gmail/model/Telegram sunucuları; gerçek hizmete istek yok.
import { _electron as electron } from 'playwright';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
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
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64url');

// ---------- sahte hizmetler ----------
const MAILS = {
  m1: { id: 'm1', threadId: 't1', labelIds: ['INBOX'], snippet: 'Netflix', payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: 'Netflix <info@netflix.com>' }, { name: 'Subject', value: 'Ödemeniz alındı' }, { name: 'Date', value: 'Tue, 20 Oct 2026 10:00:00 +0000' }], body: { data: b64('Netflix aboneliği: 149,99 TRY tahsil edildi.') } } },
  m2: { id: 'm2', threadId: 't2', labelIds: ['INBOX'], snippet: 'Spotify', payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: 'no-reply@spotify.com' }, { name: 'Subject', value: 'Spotify receipt' }, { name: 'Date', value: 'Wed, 21 Oct 2026 10:00:00 +0000' }], body: { data: b64('Spotify Premium: 59.99 TRY') } } },
  m3: { id: 'm3', threadId: 't3', labelIds: ['INBOX'], snippet: 'Netflix', payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: 'Netflix <info@netflix.com>' }, { name: 'Subject', value: 'Yenileme' }, { name: 'Date', value: 'Thu, 22 Oct 2026 10:00:00 +0000' }], body: { data: b64('Netflix yenileme: 50,00 TRY') } } },
};
const seen = [];
let tokenForm = null;
const server = http.createServer((req, res) => {
  let raw = ''; req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const send = (status, json) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(json)); };
    if (u.pathname === '/token') { tokenForm = Object.fromEntries(new URLSearchParams(raw)); return send(200, { access_token: 'AT-gizli-1', refresh_token: 'RT-gizli-1', expires_in: 3600 }); }
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : null });
    if (u.pathname === '/gmail/v1/users/me/messages') return send(200, { messages: Object.keys(MAILS).map((id) => ({ id })) });
    const m = u.pathname.match(/^\/gmail\/v1\/users\/me\/messages\/(\w+)$/);
    if (m && MAILS[m[1]]) return send(200, MAILS[m[1]]);
    if (u.pathname === '/v1/chat/completions') {
      const user = JSON.parse(raw).messages.at(-1).content;
      const service = /Netflix/.test(user) ? 'Netflix' : 'Spotify';
      const amount = (user.match(/(\d+[.,]\d{2})/) ?? [])[1] ?? '0';
      return send(200, { choices: [{ message: { role: 'assistant', content: JSON.stringify({ service, amount, currency: 'TRY' }) } }] });
    }
    if (u.pathname.startsWith('/bottg-token/sendMessage')) return send(200, { ok: true, result: { message_id: 1, text: JSON.parse(raw).text } });
    return send(404, { error: { message: `bilinmeyen uç: ${u.pathname}` } });
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

// ---------- uygulama ----------
const dataDir = await mkdtemp(path.join(tmpdir(), 'porakal-gmail-'));
const urlFile = path.join(dataDir, 'oauth-url.txt');
const app = await electron.launch({ args: [root], cwd: root, env: { ...process.env, N8N_MASAUSTU_DATA: dataDir, N8N_MASAUSTU_PORT: '0', N8N_MASAUSTU_NO_TRAY: '1', N8N_MASAUSTU_OAUTH_URL_FILE: urlFile } });
const page = await app.firstWindow();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.waitForSelector('[data-test-id=app-shell]');
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
const query = (sql, ...a) => { const d = new DatabaseSync(path.join(dataDir, 'n8n-masaustu.db'), { readOnly: true }); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const closeNdv = async () => { await page.keyboard.press('Escape'); await page.waitForSelector('[data-test-id=ndv]', { state: 'detached' }); };
const nodeBox = (name) => page.locator(`[data-test-id=canvas-node][data-node-name="${name}"]`);
const plusAfter = async (name) => { await nodeBox(name).hover(); await nodeBox(name).locator('[data-test-id=canvas-node-output-plus]').first().click(); };

// ---------- 1) Google ile giriş (kimlik bilgisi) ----------
await page.evaluate(() => { location.hash = '#/home/credentials'; });
await page.locator('[data-test-id=resources-list-add]').click();
await page.locator('[data-test-id=credential-type-search]').fill('gmail');
check('kimlik türü listesinde Gmail OAuth2 API', (await page.locator('[data-test-id=credential-type-gmailOAuth2Api]').count()) === 1);
await page.locator('[data-test-id=credential-type-gmailOAuth2Api]').click();
check('bağlanma yönergesi ve "Sign in with Google" düğmesi görünür', (await page.locator('[data-test-id=credential-help]').innerText()).includes('OAuth client') && (await page.locator('[data-test-id=credential-signin]').count()) === 1);
check('belirteç alanları formda gizli', (await page.locator('[data-test-id=credential-field-accessToken]').count()) === 0 && (await page.locator('[data-test-id=credential-field-refreshToken]').count()) === 0);
await page.locator('[data-test-id=credential-name]').fill('Gmail hesabım');
await page.locator('[data-test-id=credential-field-clientId]').fill('test-client.apps.googleusercontent.com');
await page.locator('[data-test-id=credential-field-clientSecret]').fill('GOCSPX-gizli-istemci');
await page.locator('[data-test-id=credential-field-authUri]').fill(`${base}/auth`);
await page.locator('[data-test-id=credential-field-tokenUri]').fill(`${base}/token`);
await page.locator('[data-test-id=credential-field-baseUrl]').fill(base);
await page.locator('[data-test-id=credential-signin]').click();
await page.waitForFunction(async () => true);
let authUrl = '';
for (let i = 0; i < 50 && !authUrl; i++) { authUrl = (await readFile(urlFile, 'utf8').catch(() => '')).trim(); if (!authUrl) await sleep(100); }
const au = new URL(authUrl || 'http://x');
check('Google yetkilendirme adresi: istemci, kapsam, PKCE(S256), çevrimdışı erişim, yerel geri dönüş', au.origin === base && au.pathname === '/auth' && au.searchParams.get('client_id') === 'test-client.apps.googleusercontent.com'
  && au.searchParams.get('scope') === 'https://www.googleapis.com/auth/gmail.readonly' && au.searchParams.get('code_challenge_method') === 'S256' && au.searchParams.get('access_type') === 'offline' && /^http:\/\/127\.0\.0\.1:\d+\/oauth2\/callback$/.test(au.searchParams.get('redirect_uri') ?? ''), authUrl.replace(/state=[^&]+/, 'state=…'));
// "Google" kullanıcıyı geri yönlendirir
const cb = await fetch(`${au.searchParams.get('redirect_uri')}?code=KOD-123&state=${au.searchParams.get('state')}`);
check('geri dönüş sayfası "Bağlandı" der', (await cb.text()).includes('Bağlandı'));
await page.waitForSelector('[data-test-id=credential-connected]', { timeout: 15000 }).catch(async () => { await page.screenshot({ path: path.join(out, 'gm-debug.png') }); console.log('modal sayısı:', await page.locator('[data-test-id=credential-modal]').count(), 'HATA metni:', await page.locator('[data-test-id=credential-error]').innerText({ timeout: 1000 }).catch(() => '(yok)'), '| durum:', await page.locator('[data-test-id=credential-oauth]').innerText({ timeout: 1000 }).catch(() => '')); });
check('belirteç isteği: kod, PKCE doğrulayıcı, istemci sırrı, yeniden yönlendirme', tokenForm?.grant_type === 'authorization_code' && tokenForm.code === 'KOD-123' && tokenForm.client_secret === 'GOCSPX-gizli-istemci' && (tokenForm.code_verifier ?? '').length >= 43 && tokenForm.redirect_uri === au.searchParams.get('redirect_uri'));
check('pencerede "Connected" durumu', (await page.locator('[data-test-id=credential-oauth]').innerText()).includes('Connected'));
await page.locator('[data-test-id=credential-save]').click();
await page.waitForSelector('[data-test-id=credential-row]');
const credRow = query('SELECT id, type, data FROM credentials')[0];
check('kayıtlı kimlik bilgisi şifreli (belirteç/sır düz metin değil)', credRow.type === 'gmailOAuth2Api' && !/AT-gizli|RT-gizli|GOCSPX/.test(String(credRow.data)));
const editView = await page.evaluate((id) => window.n8n.credentials.get(id), credRow.id);
check('arayüze belirteç/sır geri gelmez; bağlı bilgisi gelir', !JSON.stringify(editView).includes('AT-gizli') && !JSON.stringify(editView).includes('GOCSPX') && editView.connected === true);
await page.screenshot({ path: path.join(out, 'gm-01-kimlik.png') });

// Telegram + model kimlik bilgileri (test değerleri; yalnız yerel sahte sunucuya gider)
const modelCred = await page.evaluate(([b]) => window.n8n.credentials.create('Model', 'openAiApi', { apiKey: 'test-model-key', baseUrl: `${b}/v1` }), [base]);
const tgCred = await page.evaluate(([b]) => window.n8n.credentials.create('Bot', 'telegramApi', { accessToken: 'tg-token', baseUrl: b }), [base]);

// ---------- 2) İş akışını adım adım kur ----------
await page.evaluate(() => { location.hash = '#/workflow/new'; });
await page.locator('[data-test-id=canvas-add-first-step-button]').click();
check('1. adım: "What triggers this workflow?" ve "Trigger manually"', (await page.locator('[data-test-id=node-creator-item]').first().innerText()).includes('Trigger manually'));
await page.locator('[data-entry="n8n-nodes-base.manualTrigger"]').click();
await page.waitForSelector('[data-test-id=ndv]'); await closeNdv();

await plusAfter('When clicking ‘Execute workflow’');
const cats = (await page.locator('[data-test-id=node-creator-item]').allInnerTexts()).map((t) => t.split('\n')[0]);
check('2. adım: "What happens next?" kategorileri (AI, Action in an app, Data transformation, Flow, Core, Add another trigger)', cats.join('|') === 'AI|Action in an app|Data transformation|Flow|Core|Add another trigger', cats.join('|'));
await page.locator('[data-entry=cat-app]').click();
const apps = (await page.locator('[data-test-id=node-creator-item]').allInnerTexts()).map((t) => t.split('\n')[0]);
check('"Action in an app" uygulama listesi Gmail içerir', apps.includes('Gmail') && apps.includes('Telegram'), apps.join('|'));
await page.locator('[data-entry="n8n-nodes-base.gmail"]').click();
check('Gmail girince başlıkta uygulama adı; "Message actions" grubu', (await page.locator('[data-test-id=node-creator-title]').innerText()).includes('Gmail') && (await page.locator('[data-test-id=node-creator-list]').innerText()).toLowerCase().includes('message actions'));
await page.screenshot({ path: path.join(out, 'gm-02-eylemler.png') });
await page.locator('[data-entry="n8n-nodes-base.gmail:Get many messages"]').click();
await page.waitForSelector('[data-test-id=ndv]');
check('düğüm eylemin adını alır ("Get many messages") ve Message → Get Many hazır', (await page.locator('[data-test-id=ndv-title]').innerText().catch(() => '')).includes('Get many messages') || (await page.locator('[data-test-id=canvas-node][data-node-name="Get many messages"]').count()) === 1);
await page.locator('[data-test-id=credential-select-gmailOAuth2Api]').selectOption(credRow.id);
await page.locator('[data-test-id=input-limit]').fill('5');
await page.locator('[data-test-id=collection-add-filters]').selectOption('q');
await page.locator('[data-test-id=parameter-input-q] input').fill('subject:(makbuz OR receipt OR ödeme)');
await page.locator('[data-test-id=ndv-execute-step]').click();
await page.waitForSelector('[data-test-id=ndv-output-count]');
check('Gmail adımı çalışır: 3 ileti', (await page.locator('[data-test-id=ndv-output-count]').innerText()).startsWith('3'));
const listReq = seen.find((s) => s.url.startsWith('/gmail/v1/users/me/messages?'));
check('istek Bearer belirteciyle ve aramayla gider', listReq?.auth === 'Bearer AT-gizli-1' && new URL(listReq.url, 'http://x').searchParams.get('q') === 'subject:(makbuz OR receipt OR ödeme)' && listReq.url.includes('maxResults=5'), listReq?.url);
await page.screenshot({ path: path.join(out, 'gm-03-gmail-cikti.png') });
await closeNdv();

// Information Extractor + Chat Model alt düğümü
await plusAfter('Get many messages');
await page.locator('[data-entry=cat-ai]').click();
check('AI kategorisi Information Extractor listeler', (await page.locator('[data-test-id=node-creator-list]').innerText()).includes('Information Extractor'));
await page.locator('[data-entry="n8n-nodes-base.informationExtractor"]').click();
await page.waitForSelector('[data-test-id=ndv]');
await page.locator('[data-test-id=parameter-input-text]').hover();
await page.locator('[data-test-id=parameter-input-text] [data-test-id=parameter-mode-expression]').click();
await page.locator('[data-test-id=parameter-input-text] .cm-content').click();
await page.keyboard.type('{{ $json.Subject }} {{ $json.text }}', { delay: 5 });
for (const [name, type] of [['service', 'string'], ['amount', 'number'], ['currency', 'string']]) {
  await page.locator('[data-test-id=fixed-add-attributes]').click();
  const entry = page.locator('[data-test-id=fixed-entry-attributes]').last();
  await entry.locator('[data-test-id=input-name]').fill(name);
  await entry.locator('[data-test-id=select-type]').selectOption(type);
}
await closeNdv();
await nodeBox('Information Extractor').hover();
await page.locator('[data-test-id=canvas-node-ai-plus-ai_languageModel]').click();
await page.locator('[data-entry="n8n-nodes-base.lmChatOpenAi"]').click();
await page.waitForSelector('[data-test-id=ndv]');
await page.locator('[data-test-id=credential-select-openAiApi]').selectOption(modelCred);
await page.locator('[data-test-id=input-model]').fill('test-model');
await closeNdv();
check('Chat Model Information Extractor\'a bağlandı (AI kenarı)', (await page.locator('.vue-flow__edge.ai').count()) === 1);

// Summarize ve Telegram
await plusAfter('Information Extractor');
await page.locator('[data-test-id=node-creator-search-bar]').fill('summarize');
await page.locator('[data-entry="n8n-nodes-base.summarize"]').click();
await page.waitForSelector('[data-test-id=ndv]'); await closeNdv();
await plusAfter('Summarize');
await page.locator('[data-entry=cat-app]').click();
await page.locator('[data-entry="n8n-nodes-base.telegram"]').click();
await page.locator('[data-entry="n8n-nodes-base.telegram:Send a text message"]').click();
await page.waitForSelector('[data-test-id=ndv]');
await page.locator('[data-test-id=credential-select-telegramApi]').selectOption(tgCred);
await page.locator('[data-test-id=input-chatId]').fill('42');
await closeNdv();
const names = await page.locator('[data-test-id=canvas-node]').evaluateAll((els) => els.map((e) => e.dataset.nodeName));
check('beş düğümlü akış tuvalde: tetikleyici → Gmail → Extractor → Summarize → Telegram (+ model)', ['Get many messages', 'Information Extractor', 'Summarize', 'Send a text message', 'OpenAI Chat Model'].every((n) => names.includes(n)), names.join(' | '));
await page.screenshot({ path: path.join(out, 'gm-04-akis.png') });

// Telegram metni ve Summarize alanlarını doğrudan akışa yaz (ifade/alan düzenleyicileri başka testlerde sınanıyor), sonra tüm akışı çalıştır
await sleep(800);
const wfId = query('SELECT id FROM workflows')[0].id;
await page.evaluate(async (id) => {
  const w = await window.n8n.workflows.get(id);
  const nodes = w.nodes.map((n) => {
    if (n.name === 'Summarize') return { ...n, parameters: { fieldsToSummarize: { values: [{ aggregation: 'sum', field: 'output.amount' }] }, fieldsToSplitBy: 'output.service', options: {} } };
    if (n.name === 'Send a text message') return { ...n, parameters: { ...n.parameters, text: '={{ $json.output.service }}: {{ $json["sum_output.amount"] }} TRY' } };
    return n;
  });
  await window.n8n.workflows.update(id, { nodes });
}, wfId);
await page.reload(); await page.waitForSelector('[data-test-id=canvas-node]');
await page.locator('[data-test-id=execute-workflow-button]').click();
await page.waitForFunction(() => document.querySelectorAll('[data-test-id=canvas-node].st-success, [data-test-id=canvas-node][class*="st-success"]').length >= 5, null, { timeout: 60000 }).catch(() => {});
await sleep(800);
const ex = query("SELECT status FROM executions ORDER BY id DESC LIMIT 1")[0];
check('tüm akış başarıyla çalışır (çalıştırma kaydı)', ex?.status === 'success', JSON.stringify(ex));
const tg = seen.filter((s) => s.url.startsWith('/bottg-token/sendMessage'));
check('Telegram\'a her hizmet için bir özet gider (Netflix 199.99, Spotify 59.99)', tg.length === 2 && tg.some((t) => /Netflix: 199\.99/.test(t.body.text)) && tg.some((t) => /Spotify: 59\.99/.test(t.body.text)), tg.map((t) => t.body.text).join(' | '));
await page.screenshot({ path: path.join(out, 'gm-05-calisti.png') });

// Alt "Logs" paneli: kapalıyken özet, açınca düğüm sırası ve seçilen düğümün çıktısı
check('Logs çubuğunda çalıştırma özeti ("Success in …")', /^Success in /.test(await page.locator('[data-test-id=logs-summary]').innerText()));
await page.locator('[data-test-id=logs-toggle]').click();
await page.waitForSelector('[data-test-id=logs-row]');
const logRows = await page.locator('[data-test-id=logs-row]').evaluateAll((els) => els.map((e) => e.getAttribute('data-node-name')));
check('Logs paneli düğümleri çalışma sırasıyla listeler', logRows.slice(0, 3).join('|') === "When clicking ‘Execute workflow’|Get many messages|Information Extractor", logRows.join('|'));
await page.locator('[data-test-id=logs-row][data-node-name="Get many messages"]').click();
check('satır seçilince çıktı: 3 item', (await page.locator('[data-test-id=logs-output]').innerText()).includes('3 items'));
await page.locator('[data-test-id=logs-mode-json]').click();
check('JSON görünümü ileti alanlarını gösterir', (await page.locator('[data-test-id=logs-output]').innerText()).includes('"Subject"'));
await page.screenshot({ path: path.join(out, 'gm-06-logs.png') });
await page.locator('[data-test-id=logs-row][data-node-name="Summarize"]').dblclick();
await page.waitForSelector('[data-test-id=ndv]'); await closeNdv();
await page.locator('[data-test-id=logs-toggle]').click();
check('Logs paneli kapanır', (await page.locator('[data-test-id=logs-body]').count()) === 0);

check('konsol hatası yok', errors.length === 0, errors.join(' | '));
await app.close(); server.close();
await rm(dataDir, { recursive: true, force: true });
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} geçti`);
process.exit(bad ? 1 : 0);
