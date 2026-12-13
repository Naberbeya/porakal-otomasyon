// Uçtan uca (Faz 5b): dosya/veri düğümleri arayüzden + Local File Trigger (gerçek dosya sistemi olayları).
import { _electron as electron } from 'playwright';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, mkdtemp, rm, writeFile, appendFile, unlink, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'e2e', 'out');
await mkdir(out, { recursive: true });
const dataDir = await mkdtemp(path.join(tmpdir(), 'n8nmasaustu-files-'));
const work = await realpath(await mkdtemp(path.join(tmpdir(), 'n8nmasaustu-work-')));
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const B = 'n8n-nodes-base.';
async function until(fn, ms = 8000) { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(150); } return null; }

const app = await electron.launch({ args: [root], cwd: root, env: { ...process.env, N8N_MASAUSTU_DATA: dataDir, N8N_MASAUSTU_PORT: '0', N8N_MASAUSTU_NO_TRAY: '1' } });
const page = await app.firstWindow();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.waitForSelector('[data-test-id=app-shell]');
const db = () => new DatabaseSync(path.join(dataDir, 'n8n-masaustu.db'), { readOnly: true });
const query = (sql, ...a) => { const d = db(); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const mk = (name, nodes, connections) => page.evaluate(async (a) => (await window.n8n.workflows.create(a)).id, { name, nodes, connections, settings: { executionOrder: 'v1' } });
const node = (name, type, parameters, pos = [0, 0]) => ({ id: name, name, type: B + type, typeVersion: 1, position: pos, parameters });
const closeNdv = async () => { await page.keyboard.press('Escape'); await page.waitForSelector('[data-test-id=ndv]', { state: 'detached' }); };
const addFromOutput = async (from, search) => {
  await page.locator(`[data-test-id=canvas-node][data-node-name="${from}"]`).hover();
  await page.locator(`[data-test-id=canvas-node][data-node-name="${from}"] [data-test-id=canvas-node-output-plus]`).first().click();
  await page.locator('[data-test-id=node-creator-search-bar]').fill(search);
  return page.locator('[data-test-id=node-creator-item]');
};

// --- Düğüm paneli yeni düğümleri listeler ---
await page.evaluate(() => { location.hash = '#/workflow/new'; });
await page.locator('[data-test-id=canvas-add-first-step-button]').click();
await page.locator('[data-node-type="n8n-nodes-base.manualTrigger"]').click();
await page.waitForSelector('[data-test-id=ndv]');
await closeNdv();
let items = await addFromOutput('When clicking ‘Execute workflow’', 'csv');
const names = await items.allInnerTexts();
check('"csv" araması Convert to File ve Extract from File bulur', names.some((n) => n.includes('Convert to File')) && names.some((n) => n.includes('Extract from File')), names.map((n) => n.split('\n')[0]).join(' | '));

// --- Execute Command (arayüzden) ---
await page.locator('[data-test-id=node-creator-search-bar]').fill('execute command');
await page.keyboard.press('Enter');
await page.waitForSelector('[data-test-id=ndv]');
await page.locator('[data-test-id=ndv-parameters] textarea').fill('echo selam-test');
await page.locator('[data-test-id=ndv-execute-step]').click();
await page.waitForSelector('[data-test-id=ndv-output-count]');
const cmdOut = await page.locator('[data-test-id=ndv-output-panel] [data-test-id=data-table]').innerText();
check('Execute Command çıktısı (stdout/exitCode)', cmdOut.includes('selam-test') && cmdOut.includes('exitCode'), cmdOut.replace(/\s+/g, ' '));
await closeNdv();

// --- Convert to File → Read/Write → Binary sekmesi ---
const f = path.join(work, 'cikti.csv');
await writeFile(path.join(work, 'veri.csv'), 'ad,yas\nAli,3\nVeli,4\n');
await addFromOutput('Execute Command', 'read/write');
await page.keyboard.press('Enter');
await page.waitForSelector('[data-test-id=ndv]');
await page.locator('[data-test-id=ndv-parameters] [data-test-id=input-fileSelector]').fill(path.join(work, '*.csv'));
await page.locator('[data-test-id=ndv-execute-step]').click();
await page.waitForSelector('[data-test-id=output-view-binary]');
await page.locator('[data-test-id=output-view-binary]').click();
const card = await page.locator('[data-test-id=ndv-output-panel] [data-test-id=binary-card]').innerText();
check('Read/Write Files: Binary sekmesi dosya adı, tür ve boyut gösterir', card.includes('veri.csv') && card.includes('text/csv'), card.replace(/\s+/g, ' '));
check('seçenek kolonu: "Put Output File in Field" yalnız read modunda eklenebilir', (await page.locator('[data-test-id=collection-add-options] option').allInnerTexts()).some((t) => t.includes('Put Output File in Field')) && !(await page.locator('[data-test-id=collection-add-options] option').allInnerTexts()).some((t) => t === 'Append'));
await page.screenshot({ path: path.join(out, 'fs-01-binary.png') });
await closeNdv();

await addFromOutput('Read/Write Files from Disk', 'extract from file');
await page.keyboard.press('Enter');
await page.waitForSelector('[data-test-id=ndv]');
await page.locator('[data-test-id=ndv-execute-step]').click();
await page.waitForSelector('[data-test-id=ndv-output-count]');
const csvOut = await page.locator('[data-test-id=ndv-output-panel] [data-test-id=data-table]').innerText();
check('Extract from File (CSV varsayılan) satırları öğe yapar', (await page.locator('[data-test-id=ndv-output-count]').innerText()) === '2 items' && csvOut.includes('Veli'), csvOut.replace(/\s+/g, ' '));
await closeNdv();

// --- Local File Trigger ---
const watchDir = path.join(work, 'izle');
await mkdir(watchDir);
const lft = node('Local File Trigger', 'localFileTrigger', { triggerOn: 'folder', path: watchDir, events: ['add', 'change', 'unlink'] });
const wid = await mk('Dosya izle', [lft, node('Edit Fields', 'set', { assignments: { assignments: [{ id: 'a', name: 'g', value: 'ok', type: 'string' }] }, options: {} }, [224, 0])], { 'Local File Trigger': { main: [[{ node: 'Edit Fields', type: 'main', index: 0 }]] } });
const missing = await mk('Yol yok', [node('Local File Trigger', 'localFileTrigger', { triggerOn: 'folder', path: path.join(work, 'yok-klasor'), events: ['add'] })], {});
const badPub = await page.evaluate((id) => window.n8n.workflows.publish(id), missing);
check('olmayan yol yayınlanamaz', badPub.ok === false && /does not exist/.test(badPub.message), badPub.message);
const pub = await page.evaluate((id) => window.n8n.workflows.publish(id), wid);
check('Local File Trigger iş akışı yayınlanır, izleyici kurulur', pub.ok && (await page.evaluate(() => window.n8n.triggers.info())).watchers === 1);
await sleep(300);
const events = () => query('SELECT data FROM executions WHERE workflow_id = ? ORDER BY id', wid).map((r) => JSON.parse(r.data).runData['Local File Trigger'][0].data.main[0][0].json);
const target = path.join(watchDir, 'yeni.txt');
await writeFile(target, 'bir');
const e1 = await until(() => events().find((e) => e.event === 'add'));
check('yeni dosya "add" olayı üretir ({event, path})', !!e1 && e1.path === target, JSON.stringify(e1));
await sleep(400);
await appendFile(target, ' iki');
const e2 = await until(() => events().find((e) => e.event === 'change'));
check('değişiklik "change" olayı üretir', !!e2 && e2.path === target);
await sleep(400);
await unlink(target);
const e3 = await until(() => events().find((e) => e.event === 'unlink'));
check('silme "unlink" olayı üretir', !!e3 && e3.path === target);
const all = query('SELECT mode, status FROM executions WHERE workflow_id = ?', wid);
check('çalıştırmalar "trigger" kipinde ve başarılı', all.length >= 3 && all.every((e) => e.mode === 'trigger' && e.status === 'success'), `${all.length} kayıt`);
await mkdir(path.join(watchDir, 'altklasor'));
await sleep(700);
check('seçilmeyen olay (addDir) tetiklemez', !events().some((e) => e.event === 'addDir'));
await page.evaluate((id) => window.n8n.workflows.unpublish(id), wid);
const countBefore = events().length;
await writeFile(path.join(watchDir, 'sonra.txt'), 'x');
await sleep(1000);
check('Unpublish izleyiciyi kapatır', events().length === countBefore && (await page.evaluate(() => window.n8n.triggers.info())).watchers === 0);
check('konsol hatası yok', errors.length === 0, errors.join(' | '));

await app.close();
await rm(dataDir, { recursive: true, force: true });
await rm(work, { recursive: true, force: true });
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} geçti`);
process.exit(bad ? 1 : 0);
