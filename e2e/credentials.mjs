// Uçtan uca (Faz 5a): kimlik bilgileri (şifreli saklama, maskeleme, HTTP/Webhook kimlik doğrulaması) ve değişkenler.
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
const dataDir = await mkdtemp(path.join(tmpdir(), 'n8nmasaustu-cred-'));
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`); };
const B = 'n8n-nodes-base.';
const SECRET = 'gizli-deger-12345';

const seen = [];
const server = http.createServer((req, res) => { seen.push({ url: req.url, headers: req.headers }); res.setHeader('content-type', 'application/json'); res.end('{"ok":true}'); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const sport = server.address().port;

const app = await electron.launch({ args: [root], cwd: root, env: { ...process.env, N8N_MASAUSTU_DATA: dataDir, N8N_MASAUSTU_PORT: '0', N8N_MASAUSTU_NO_TRAY: '1' } });
const page = await app.firstWindow();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.waitForSelector('[data-test-id=app-shell]');
const db = () => new DatabaseSync(path.join(dataDir, 'n8n-masaustu.db'), { readOnly: true });
const query = (sql, ...a) => { const d = db(); try { return d.prepare(sql).all(...a); } finally { d.close(); } };

// --- Credentials sekmesi ---
await page.evaluate(() => { location.hash = '#/home/credentials'; });
await page.waitForSelector('[data-test-id=empty-credentials]');
check('kimlik bilgisi yokken boş durum ve etkin "Create credential"', !(await page.locator('[data-test-id=resources-list-add]').isDisabled()));
check('kasa kullanılabilir (safeStorage)', await page.evaluate(() => window.n8n.credentials.available()));
await page.locator('[data-test-id=resources-list-add]').click();
await page.locator('[data-test-id=credential-type-search]').fill('header');
await page.locator('[data-test-id=credential-type-httpHeaderAuth]').click();
await page.locator('[data-test-id=credential-name]').fill('Anahtar');
await page.locator('[data-test-id=credential-field-name]').fill('X-Test-Key');
await page.locator('[data-test-id=credential-field-value]').fill(SECRET);
await page.screenshot({ path: path.join(out, 'cr-01-form.png') });
await page.locator('[data-test-id=credential-save]').click();
await page.waitForSelector('[data-test-id=credential-row]');
check('liste satırı ad ve tür gösterir', (await page.locator('[data-test-id=credential-row]').innerText()).includes('Header Auth'));
const row = query('SELECT id, data FROM credentials')[0];
check('veritabanında gizli değer düz metin DEĞİL (şifreli)', !row.data.includes(SECRET) && !Buffer.from(row.data, 'base64').toString('latin1').includes(SECRET) && !row.data.includes('X-Test-Key'));
const edit = await page.evaluate((id) => window.n8n.credentials.get(id), row.id);
check('düzenleme verisinde gizli alan maskeli, gizli olmayan açık', edit.data.value !== SECRET && edit.data.value.startsWith('__n8n_BLANK_VALUE') && edit.data.name === 'X-Test-Key', JSON.stringify(edit.data));
await page.locator('[data-test-id=credential-row]').click();
await page.waitForSelector('[data-test-id=credential-field-value]');
check('düzenleme formunda gizli alan "kayıtlı" gösterir', ((await page.locator('[data-test-id=credential-field-value]').getAttribute('placeholder')) ?? '').includes('saved'));
await page.locator('[data-test-id=credential-name]').fill('Anahtar 2');
await page.locator('[data-test-id=credential-save]').click();
await page.waitForFunction(() => document.querySelector('[data-test-id=credential-row]')?.textContent?.includes('Anahtar 2'));
check('gizli alana dokunmadan kaydetmek gizli değeri korur', (await page.evaluate(async (id) => (await window.n8n.credentials.get(id)).name, row.id)) === 'Anahtar 2');

// --- HTTP Request: Header Auth ---
const node = (name, type, parameters, pos = [0, 0], extra = {}) => ({ id: name, name, type: B + type, typeVersion: 1, position: pos, parameters, ...extra });
const mk = (name, nodes, connections, settings = { executionOrder: 'v1' }) => page.evaluate(async (a) => (await window.n8n.workflows.create(a)).id, { name, nodes, connections, settings });
const run = (id, wf) => page.evaluate(async ({ id, wf }) => (await window.n8n.executions.run({ workflowId: id, workflow: wf })).result, { id, wf });
const httpNode = (extra = {}) => node('HTTP Request', 'httpRequest', { url: `http://127.0.0.1:${sport}/auth`, authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth' }, [224, 0], extra);
const wfDef = (nodes) => ({ name: 'x', nodes, connections: { Manual: { main: [[{ node: 'HTTP Request', type: 'main', index: 0 }]] } }, settings: {}, pinData: {} });
const manual = node('Manual', 'manualTrigger', {});
const hid = await mk('Kimlikli istek', [manual, httpNode({ credentials: { httpHeaderAuth: { id: row.id, name: 'Anahtar 2' } } })], { Manual: { main: [[{ node: 'HTTP Request', type: 'main', index: 0 }]] } });
let res = await run(hid, wfDef([manual, httpNode({ credentials: { httpHeaderAuth: { id: row.id, name: 'Anahtar 2' } } })]));
check('HTTP Request kayıtlı başlığı gönderir', res.status === 'success' && seen.at(-1)?.headers['x-test-key'] === SECRET, `${res.status} ${seen.at(-1)?.headers['x-test-key']}`);
res = await run(hid, wfDef([manual, httpNode()]));
check('kimlik bilgisi seçilmemişse anlaşılır hata', res.status === 'error' && res.error.message.includes('does not have any credentials'), res.error?.message);
res = await run(hid, wfDef([manual, httpNode({ credentials: { httpHeaderAuth: { id: 'yok', name: 'Silindi' } } })]));
check('silinmiş kimlik bilgisi anlaşılır hata', res.status === 'error' && res.error.message.includes('could not be found'), res.error?.message);

// NDV'de seçici
await page.evaluate((id) => { location.hash = `#/workflow/${id}`; }, hid);
await page.waitForSelector('[data-test-id=canvas-node]');
await page.locator('[data-test-id=canvas-node][data-node-name="HTTP Request"]').dblclick();
await page.waitForSelector('[data-test-id=credential-select-httpHeaderAuth]');
const optText = await page.locator('[data-test-id=credential-select-httpHeaderAuth] option').allInnerTexts();
check('NDV kimlik seçicisi kayıtlıları ve "Create new" seçeneğini listeler', optText.some((t) => t.includes('Anahtar 2')) && optText.some((t) => t.includes('Create new credential')), optText.join(' / '));
check('seçili kimlik bilgisi gösterilir', (await page.locator('[data-test-id=credential-select-httpHeaderAuth]').inputValue()) === row.id);
await page.screenshot({ path: path.join(out, 'cr-02-ndv.png') });
await page.keyboard.press('Escape');
await page.waitForSelector('[data-test-id=ndv]', { state: 'detached' });

// --- Webhook Basic Auth ---
const bid = await page.evaluate(() => window.n8n.credentials.create('Webhook kullanıcı', 'httpBasicAuth', { user: 'kullanici', password: 'p@ss:word' }));
const hook = node('Webhook', 'webhook', { httpMethod: 'GET', path: 'korumali', authentication: 'basicAuth', responseMode: 'lastNode', options: {} }, [0, 0], { credentials: { httpBasicAuth: { id: bid, name: 'Webhook kullanıcı' } } });
const set = node('Edit Fields', 'set', { assignments: { assignments: [{ id: 'a', name: 'gizli', value: 'içeri girdin', type: 'string' }] }, options: {} }, [224, 0]);
const wid = await mk('Korumalı', [hook, set], { Webhook: { main: [[{ node: 'Edit Fields', type: 'main', index: 0 }]] } });
const pub = await page.evaluate((id) => window.n8n.workflows.publish(id), wid);
const base = (await page.evaluate(() => window.n8n.triggers.info())).baseUrl;
let r = await fetch(`${base}/webhook/korumali`);
check('kimliksiz çağrı 401 + WWW-Authenticate', pub.ok && r.status === 401 && r.headers.get('www-authenticate')?.startsWith('Basic'));
r = await fetch(`${base}/webhook/korumali`, { headers: { authorization: 'Basic ' + Buffer.from('kullanici:yanlis').toString('base64') } });
check('yanlış parola 403', r.status === 403);
r = await fetch(`${base}/webhook/korumali`, { headers: { authorization: 'Basic ' + Buffer.from('kullanici:p@ss:word').toString('base64') } });
check('doğru kimlik bilgisiyle 200 ve veri (":" içeren parola dahil)', r.status === 200 && (await r.json()).gizli === 'içeri girdin');

// --- Credentials silme ---
await page.evaluate(() => { location.hash = '#/home/credentials'; });
await page.waitForSelector('[data-test-id=credential-row]');
const before = await page.locator('[data-test-id=credential-row]').count();
await page.locator('[data-test-id=credential-row]').first().locator('[data-test-id=credential-delete]').click();
await page.waitForFunction((n) => document.querySelectorAll('[data-test-id=credential-row]').length === n - 1, before);
check('kimlik bilgisi silinir', query('SELECT count(*) c FROM credentials')[0].c === before - 1);

// --- Değişkenler ---
await page.evaluate(() => { location.hash = '#/home/variables'; });
await page.waitForSelector('[data-test-id=empty-variables]');
await page.locator('[data-test-id=resources-list-add]').click();
await page.locator('[data-test-id=variable-key]').fill('1kotu anahtar');
await page.locator('[data-test-id=variable-value]').fill('x');
await page.locator('[data-test-id=variable-save]').click();
await page.waitForSelector('[data-test-id=variable-error]');
check('geçersiz değişken anahtarı reddedilir', (await page.locator('[data-test-id=variable-error]').innerText()).includes('letters, numbers and underscores'));
await page.locator('[data-test-id=variable-key]').fill('API_URL');
await page.locator('[data-test-id=variable-value]').fill('http://ornek.test');
await page.locator('[data-test-id=variable-save]').click();
await page.waitForSelector('[data-test-id=variable-row]');
check('değişken eklenir; kullanım sözdizimi gösterilir', (await page.locator('[data-test-id=variable-row]').innerText()).includes('$vars.API_URL'));
await page.locator('[data-test-id=resources-list-add]').click();
await page.locator('[data-test-id=variable-key]').fill('API_URL');
await page.locator('[data-test-id=variable-value]').fill('baska');
await page.locator('[data-test-id=variable-save]').click();
await page.waitForSelector('[data-test-id=variable-error]');
check('aynı anahtar reddedilir', (await page.locator('[data-test-id=variable-error]').innerText()).includes('already exists'));
const vm = node('Edit Fields', 'set', { assignments: { assignments: [{ id: 'v', name: 'adres', value: '={{ $vars.API_URL }}/x', type: 'string' }] }, options: {} }, [224, 0]);
const vres = await run(null, { name: 'v', nodes: [manual, vm], connections: { Manual: { main: [[{ node: 'Edit Fields', type: 'main', index: 0 }]] } }, settings: {}, pinData: {} });
check('$vars ifadesi çalışırken çözülür', vres.runData['Edit Fields'][0].data.main[0][0].json.adres === 'http://ornek.test/x', JSON.stringify(vres.runData['Edit Fields']?.[0]?.data.main[0][0].json));
await page.locator('[data-test-id=variable-edit]').click();
await page.locator('[data-test-id=variable-value]').fill('http://yeni.test');
await page.locator('[data-test-id=variable-save]').click();
await page.waitForFunction(() => document.querySelector('[data-test-id=variable-row]')?.textContent?.includes('yeni.test'));
check('değişken düzenlenir', query('SELECT value FROM variables')[0].value === 'http://yeni.test');
await page.locator('[data-test-id=variable-delete]').click();
await page.waitForSelector('[data-test-id=empty-variables]');
check('değişken silinir', query('SELECT count(*) c FROM variables')[0].c === 0);
check('konsol hatası yok', errors.length === 0, errors.join(' | '));

await app.close(); server.close();
await rm(dataDir, { recursive: true, force: true });
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} geçti`);
process.exit(bad ? 1 : 0);
