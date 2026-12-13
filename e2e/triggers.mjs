// Uçtan uca (Faz 4): Publish/Unpublish, üretim webhook'u, test webhook'u (bir kez), Schedule Trigger, Error Workflow, yeniden başlatma.
import { _electron as electron } from 'playwright';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'e2e', 'out');
await mkdir(out, { recursive: true });
const dataDir = await mkdtemp(path.join(tmpdir(), 'n8nmasaustu-trg-'));
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const B = 'n8n-nodes-base.';

const launch = (extra = {}) => electron.launch({ args: [root], cwd: root, env: { ...process.env, N8N_MASAUSTU_DATA: dataDir, N8N_MASAUSTU_PORT: '0', ...extra } });
const db = () => new DatabaseSync(path.join(dataDir, 'n8n-masaustu.db'), { readOnly: true });
const query = (sql, ...a) => { const d = db(); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const execs = (wfId) => query('SELECT id, mode, status, data FROM executions WHERE workflow_id = ? ORDER BY id', wfId);
async function until(fn, ms = 8000) { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(150); } return null; }

let app = await launch({ N8N_MASAUSTU_NO_TRAY: '1' });
let page = await app.firstWindow();
const errors = [];
const watchErrors = (p) => { p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); p.on('pageerror', (e) => errors.push(String(e))); };
watchErrors(page);
await page.waitForSelector('[data-test-id=app-shell]');

const mk = (name, nodes, connections, settings = { executionOrder: 'v1' }) => page.evaluate(async (a) => (await window.n8n.workflows.create(a)).id, { name, nodes, connections, settings });
const node = (name, type, parameters, pos = [0, 0]) => ({ id: crypto.randomUUID?.() ?? name, name, type: B + type, typeVersion: 1, position: pos, parameters });
const set = (name, field, value, pos) => node(name, 'set', { assignments: { assignments: [{ id: 'a1', name: field, value, type: 'string' }] }, options: {} }, pos);
const conn = (a, b) => ({ [a]: { main: [[{ node: b, type: 'main', index: 0 }]] } });

// --- Hazırlık: webhook iş akışı ---
const hookId = await mk('Selamla', [node('Webhook', 'webhook', { httpMethod: 'POST', path: 'e2e-hook', responseMode: 'lastNode', options: {} }), set('Edit Fields', 'selam', '={{ $json.body.ad }}', [224, 0])], conn('Webhook', 'Edit Fields'));
await page.evaluate((id) => { location.hash = `#/workflow/${id}`; }, hookId);
await page.waitForSelector('[data-test-id=canvas-node]');
check('yayınlanmamışken düğme "Publish"', (await page.locator('[data-test-id=workflow-open-publish-modal-button]').innerText()).trim() === 'Publish');

// NDV: webhook adresleri
await page.locator('[data-test-id=canvas-node][data-node-name=Webhook]').dblclick();
await page.waitForSelector('[data-test-id=webhook-url]');
const testUrl = (await page.locator('[data-test-id=webhook-url]').innerText()).trim();
await page.locator('[data-test-id=webhook-url-production-tab]').click();
const prodUrl = (await page.locator('[data-test-id=webhook-url]').innerText()).trim();
check('NDV test ve üretim adresleri gösterilir', /^http:\/\/127\.0\.0\.1:\d+\/webhook-test\/e2e-hook$/.test(testUrl) && /^http:\/\/127\.0\.0\.1:\d+\/webhook\/e2e-hook$/.test(prodUrl), `${testUrl} | ${prodUrl}`);
check('webhook düğmesi "Listen for test event"', (await page.locator('[data-test-id=ndv-execute-step]').innerText()).includes('Listen for test event'));
await page.keyboard.press('Escape');
await page.waitForSelector('[data-test-id=ndv]', { state: 'detached' });

// Yayınlanmadan üretim adresi kayıtsız
let r = await fetch(prodUrl, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
let j = await r.json();
check('yayınlanmamış webhook 404 ve n8n iletisi', r.status === 404 && j.message === 'The requested webhook "POST e2e-hook" is not registered.', JSON.stringify(j));

// Publish
await page.locator('[data-test-id=workflow-open-publish-modal-button]').click();
await page.waitForFunction(() => document.querySelector('[data-test-id=workflow-open-publish-modal-button]')?.textContent?.includes('Published'));
check('Publish → "Published" ve DB\'de active=1 + anlık görüntü', query('SELECT active FROM workflows WHERE id=?', hookId)[0].active === 1 && query('SELECT count(*) c FROM published_versions WHERE workflow_id=?', hookId)[0].c === 1);
r = await fetch(prodUrl, { method: 'POST', body: JSON.stringify({ ad: 'Kullanici' }), headers: { 'content-type': 'application/json' } });
j = await r.json();
check('üretim webhook\'u iş akışını çalıştırır ve son düğüm çıktısını döner', r.status === 200 && j.selam === 'Kullanici', JSON.stringify(j));
const run1 = execs(hookId);
check('çalıştırma "webhook" kipinde kaydedilir', run1.length === 1 && run1[0].mode === 'webhook' && run1[0].status === 'success');
await fetch(prodUrl + '?x=1', { method: 'POST', body: 'a=b', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
const lastRun = JSON.parse(execs(hookId).at(-1).data);
const hookItem = lastRun.runData.Webhook[0].data.main[0][0].json;
check('form gövdesi + sorgu çözülür; öğe n8n alanlarına sahip (headers/params/query/body)', hookItem.query.x === '1' && hookItem.body.a === 'b' && 'headers' in hookItem && 'params' in hookItem, Object.keys(hookItem).join(','));

// Unpublish
await page.locator('[data-test-id=publish-menu]').click();
await page.locator('[data-test-id=workflow-unpublish]').click();
await page.waitForFunction(() => document.querySelector('[data-test-id=workflow-open-publish-modal-button]')?.textContent?.trim() === 'Publish');
r = await fetch(prodUrl, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
check('Unpublish sonrası üretim adresi 404', r.status === 404 && query('SELECT active FROM workflows WHERE id=?', hookId)[0].active === 0);

// --- Test webhook'u: bir kez dinler ---
await page.locator('[data-test-id=execute-workflow-button]').click();
await page.waitForSelector('[data-test-id=stop-execution-button]');
check('Execute workflow → "Stop listening"', (await page.locator('[data-test-id=stop-execution-button]').innerText()).includes('Stop listening'));
r = await fetch(testUrl, { method: 'POST', body: JSON.stringify({ ad: 'Test' }), headers: { 'content-type': 'application/json' } });
j = await r.json();
check('test adresi çağrıyı alır ve yanıtlar', r.status === 200 && j.selam === 'Test', JSON.stringify(j));
await page.waitForSelector('[data-test-id=canvas-node-status-success]');
check('tuvalde iki düğüm de başarılı (test çalıştırması canlı görünür)', (await page.locator('[data-test-id=canvas-node-status-success]').count()) === 2);
r = await fetch(testUrl, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
check('test adresi yalnız bir çağrı için çalışır (ikincisi 404)', r.status === 404);
check('test çalıştırması "manual" kipinde', execs(hookId).at(-1).mode === 'manual');
// Dinlemeyi durdurma
await page.locator('[data-test-id=execute-workflow-button]').click();
await page.waitForSelector('[data-test-id=stop-execution-button]');
await page.locator('[data-test-id=stop-execution-button]').click();
await page.waitForSelector('[data-test-id=execute-workflow-button]');
r = await fetch(testUrl, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
check('"Stop listening" sonrası test adresi kapanır', r.status === 404);

// --- Schedule ---
const schedId = await mk('Her saniye', [node('Schedule Trigger', 'scheduleTrigger', { rule: { interval: [{ field: 'seconds', secondsInterval: 1 }] } }), set('Edit Fields', 'x', 'tik', [224, 0])], conn('Schedule Trigger', 'Edit Fields'));
const pub = await page.evaluate((id) => window.n8n.workflows.publish(id), schedId);
check('Schedule iş akışı yayınlanır', pub.ok === true);
const ticks = await until(() => { const e = execs(schedId); return e.length >= 2 ? e : null; }, 8000);
check('zamanlayıcı kendiliğinden çalıştırır ("trigger" kipi, ≥2 kayıt)', !!ticks && ticks.every((e) => e.mode === 'trigger' && e.status === 'success'), ticks ? `${ticks.length} kayıt` : 'kayıt yok');
const tickItem = JSON.parse(ticks[0].data).runData['Schedule Trigger'][0].data.main[0][0].json;
check('Schedule öğesi n8n alanlarını taşır', 'timestamp' in tickItem && 'Readable date' in tickItem && 'Day of week' in tickItem, Object.keys(tickItem).slice(0, 4).join(','));
await page.evaluate((id) => window.n8n.workflows.unpublish(id), schedId);
await sleep(1500);
const countAfter = execs(schedId).length;
await sleep(2500);
check('Unpublish zamanlayıcıyı durdurur', execs(schedId).length === countAfter);

// --- Yayın doğrulamaları ---
const manualOnly = await mk('Yalnız manuel', [node('Manual', 'manualTrigger', {})], {});
const bad = await page.evaluate((id) => window.n8n.workflows.publish(id), manualOnly);
check('yalnız manuel tetikleyicili iş akışı yayınlanamaz', bad.ok === false && /trigger/i.test(bad.message), bad.message);
const dup = await mk('Aynı yol', [node('Webhook', 'webhook', { httpMethod: 'POST', path: 'e2e-hook', responseMode: 'onReceived', options: {} })], {});
await page.evaluate((id) => window.n8n.workflows.publish(id), hookId);
const dupRes = await page.evaluate((id) => window.n8n.workflows.publish(id), dup);
check('aynı yol + yöntem başka iş akışında kullanılıyorsa yayınlanamaz', dupRes.ok === false && /already in use/.test(dupRes.message), dupRes.message);
const badCron = await mk('Bozuk cron', [node('Schedule Trigger', 'scheduleTrigger', { rule: { interval: [{ field: 'cronExpression', expression: 'bozuk' }] } })], {});
const badCronRes = await page.evaluate((id) => window.n8n.workflows.publish(id), badCron);
check('geçersiz cron yayınlanamaz', badCronRes.ok === false && /Invalid cron/.test(badCronRes.message), badCronRes.message);

// --- Error Workflow ---
const errWf = await mk('Hata yakalayıcı', [node('Error Trigger', 'errorTrigger', {}), set('Edit Fields', 'haber', '={{ $json.workflow.name }}: {{ $json.execution.error.message }}', [224, 0])], conn('Error Trigger', 'Edit Fields'));
const boomId = await mk('Patlayan', [node('Webhook', 'webhook', { httpMethod: 'GET', path: 'boom', responseMode: 'onReceived', options: {} }), node('Stop and Error', 'stopAndError', { errorMessage: 'Bilerek hata' }, [224, 0])], conn('Webhook', 'Stop and Error'), { executionOrder: 'v1', errorWorkflow: errWf });
await page.evaluate((id) => window.n8n.workflows.publish(id), boomId);
const info = await page.evaluate(() => window.n8n.triggers.info());
r = await fetch(`${info.baseUrl}/webhook/boom`);
check('onReceived: hemen "Workflow was started" döner', r.status === 200 && (await r.json()).message === 'Workflow was started');
const errRun = await until(() => { const e = execs(errWf); return e.length ? e : null; });
check('hata iş akışı Error Trigger ile çalışır ("error" kipi, başarılı)', !!errRun && errRun[0].mode === 'error' && errRun[0].status === 'success');
const errItem = errRun && JSON.parse(errRun[0].data).runData['Edit Fields'][0].data.main[0][0].json;
check('Error Trigger gerçek hata verisini taşır', errItem?.haber === 'Patlayan: Bilerek hata', JSON.stringify(errItem));
check('asıl çalıştırma "error" durumunda kaydedilir', execs(boomId).at(-1).status === 'error');
const errUi = await page.evaluate((id) => window.n8n.workflows.get(id), boomId);
check('settings.errorWorkflow saklanır', errUi.settings.errorWorkflow === errWf);

// --- Ayarlar penceresi ---
await page.evaluate((id) => { location.hash = `#/workflow/${id}`; }, schedId);
await page.waitForSelector('[data-test-id=canvas-node]');
await page.locator('[data-test-id=workflow-menu]').click();
await page.locator('[data-test-id=workflow-menu-settings]').click();
await page.waitForSelector('[data-test-id=workflow-settings-modal]');
await page.waitForFunction(() => !document.querySelector('[data-test-id=workflow-settings-error-workflow]').disabled);
await page.locator('[data-test-id=workflow-settings-error-workflow]').selectOption(errWf);
await sleep(900);
check('ayar penceresinden Error workflow seçilir ve kaydedilir', JSON.parse(query('SELECT settings FROM workflows WHERE id=?', schedId)[0].settings).errorWorkflow === errWf);
await page.screenshot({ path: path.join(out, 'tr-01-ayarlar.png') });
check('konsol hatası yok', errors.length === 0, errors.join(' | '));

// --- Yeniden başlatma: yayın kalıcı, webhook yeniden kurulur, menü çubuğu simgesi çökmez ---
await app.close();
app = await launch();
page = await app.firstWindow();
watchErrors(page);
await page.waitForSelector('[data-test-id=app-shell]');
const info2 = await until(async () => { const i = await page.evaluate(() => window.n8n.triggers.info()); return i.webhooks >= 2 ? i : null; });
check('yeniden başlatınca yayınlı webhook\'lar kendiliğinden kurulur', !!info2 && info2.webhooks === 2, JSON.stringify(info2));
const r2 = await fetch(`${info2.baseUrl}/webhook/e2e-hook`, { method: 'POST', body: JSON.stringify({ ad: 'Sonra' }), headers: { 'content-type': 'application/json' } });
check('yeniden başlattıktan sonra üretim webhook\'u yanıtlar', r2.status === 200 && (await r2.json()).selam === 'Sonra');
check('yeniden başlatma sonrası konsol hatası yok', errors.length === 0, errors.join(' | '));
await app.close();
await rm(dataDir, { recursive: true, force: true });
const bad2 = results.filter((x) => !x).length;
console.log(`\n${results.length - bad2}/${results.length} geçti`);
process.exit(bad2 ? 1 : 0);
