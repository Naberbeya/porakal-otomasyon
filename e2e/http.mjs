// Uçtan uca: Manual Trigger → Edit Fields → HTTP Request (yerel sunucuya) → NDV çıktısı. Gerçek ağ yok, yalnız 127.0.0.1.
import { _electron as electron } from 'playwright';
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = await mkdtemp(path.join(tmpdir(), 'n8nmasaustu-http-'));
const results = [];
const check = (n, ok, d = '') => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${n}${d ? ` — ${d}` : ''}`); };

const seen = [];
const server = http.createServer((req, res) => { seen.push(req.method + ' ' + req.url); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ merhaba: 'dünya', url: req.url })); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const closed = http.createServer(); await new Promise((r) => closed.listen(0, '127.0.0.1', r)); const deadPort = closed.address().port; await new Promise((r) => closed.close(r));

const app = await electron.launch({ args: [root], cwd: root, env: { ...process.env, N8N_MASAUSTU_DATA: dataDir } });
const page = await app.firstWindow();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.waitForSelector('[data-test-id=app-shell]');

await page.evaluate(() => { location.hash = '#/workflow/new'; });
await page.locator('[data-test-id=canvas-add-first-step-button]').click();
await page.locator('[data-node-type="n8n-nodes-base.manualTrigger"]').click();
await page.waitForSelector('[data-test-id=ndv]');
await page.keyboard.press('Escape');
await page.waitForSelector('[data-test-id=ndv]', { state: 'detached' });
await page.locator('[data-test-id=canvas-node]').first().hover();
await page.locator('[data-test-id=canvas-node-output-plus]').first().click();
await page.locator('[data-test-id=node-creator-search-bar]').fill('http request');
await page.keyboard.press('Enter');
await page.waitForSelector('[data-test-id=ndv]');
await page.locator('[data-test-id=input-url]').fill(`http://127.0.0.1:${port}/ping?x=1`);
await page.locator('[data-test-id=ndv-execute-step]').click();
await page.waitForSelector('[data-test-id=ndv-output-count]');
const out = await page.locator('[data-test-id=ndv-output-panel] [data-test-id=data-table]').innerText();
check('HTTP Request yerel sunucudan yanıt alır ve tabloda gösterir', out.includes('dünya') && out.includes('/ping?x=1'), out.replace(/\s+/g, ' '));
check('sunucu tam bir GET aldı', seen.length === 1 && seen[0] === 'GET /ping?x=1', seen.join(','));

// Hata yolu: kapalı porta bağlanma
await page.locator('[data-test-id=input-url]').fill(`http://127.0.0.1:${deadPort}/`);
await page.locator('[data-test-id=ndv-execute-step]').click();
await page.waitForSelector('[data-test-id=ndv-error]');
check('kapalı porta bağlanma n8n iletisiyle gösterilir', (await page.locator('[data-test-id=ndv-error]').innerText()).includes('The service refused the connection'), (await page.locator('[data-test-id=ndv-error]').innerText()).split('\n')[0]);
check('konsol hatası yok', errors.length === 0, errors.join(' | '));

await app.close(); server.close();
await rm(dataDir, { recursive: true, force: true });
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} geçti`);
process.exit(bad ? 1 : 0);
