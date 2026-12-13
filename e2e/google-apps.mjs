// Google Sheets + Google Drive düğümleri arayüzden: kimlik bilgisi türleri, "Action in an app" → uygulama → eylem, NDV'de çalıştırma.
// Yerel sahte Google sunucusu; gerçek hizmete istek yok.
import { _electron as electron } from 'playwright';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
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

const seen = [];
const server = http.createServer((req, res) => {
  let raw = ''; req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const u = new URL(req.url, 'http://x'); const p = decodeURIComponent(u.pathname);
    const send = (status, json) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(json)); };
    if (p === '/token') return send(200, { access_token: `AT-${seen.length}`, refresh_token: 'RT', expires_in: 3600 });
    seen.push({ method: req.method, path: p, qs: u.searchParams, auth: req.headers.authorization });
    if (p === '/v4/spreadsheets/DOC1') return send(200, { sheets: [{ properties: { sheetId: 0, title: 'Ödemeler' } }] });
    if (p === "/v4/spreadsheets/DOC1/values/'Ödemeler'") return send(200, { values: [['Servis', 'Tutar'], ['Netflix', 199.99], ['Spotify', 59.99]] });
    if (p === '/drive/v3/files') return send(200, { files: [{ id: 'f1', name: 'Netflix faturası.pdf', mimeType: 'application/pdf' }] });
    return send(404, { error: { code: 404, message: `bilinmeyen uç: ${p}` } });
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const dataDir = await mkdtemp(path.join(tmpdir(), 'porakal-gapps-'));
const urlFile = path.join(dataDir, 'oauth-url.txt');
const app = await electron.launch({ args: [root], cwd: root, env: { ...process.env, N8N_MASAUSTU_DATA: dataDir, N8N_MASAUSTU_PORT: '0', N8N_MASAUSTU_NO_TRAY: '1', N8N_MASAUSTU_OAUTH_URL_FILE: urlFile } });
const page = await app.firstWindow();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.waitForSelector('[data-test-id=app-shell]');
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
const closeNdv = async () => { await page.keyboard.press('Escape'); await page.waitForSelector('[data-test-id=ndv]', { state: 'detached' }); };
const nodeBox = (name) => page.locator(`[data-test-id=canvas-node][data-node-name="${name}"]`);
const plusAfter = async (name) => { await nodeBox(name).hover(); await nodeBox(name).locator('[data-test-id=canvas-node-output-plus]').first().click(); };

// ---------- kimlik bilgisi türleri + Google girişi ----------
await page.evaluate(() => { location.hash = '#/home/credentials'; });
await page.locator('[data-test-id=resources-list-add]').click();
await page.locator('[data-test-id=credential-type-search]').fill('google');
const typeIds = await page.locator('[data-test-id^=credential-type-]').evaluateAll((els) => els.map((e) => e.getAttribute('data-test-id')));
check('kimlik türleri: Google Sheets ve Google Drive OAuth2 API', typeIds.includes('credential-type-googleSheetsOAuth2Api') && typeIds.includes('credential-type-googleDriveOAuth2Api'), typeIds.join(','));
await page.keyboard.press('Escape');
const mkCred = async (type, name) => {
  const id = await page.evaluate(([t, n, b]) => window.n8n.credentials.create(n, t, { clientId: 'c.apps.googleusercontent.com', clientSecret: 'GOCSPX-sir', authUri: `${b}/auth`, tokenUri: `${b}/token`, baseUrl: b }), [type, name, base]);
  const connecting = page.evaluate((cid) => window.n8n.credentials.oauthConnect(cid), id);
  let url = ''; await (await import('node:fs/promises')).rm(urlFile, { force: true });
  for (let i = 0; i < 50 && !url; i++) { url = (await readFile(urlFile, 'utf8').catch(() => '')).trim(); if (!url) await sleep(100); }
  const au = new URL(url || 'http://x'); await fetch(`${au.searchParams.get('redirect_uri')}?code=K&state=${au.searchParams.get('state')}`);
  return { id, ok: (await connecting) === true, scope: au.searchParams.get('scope') };
};
const sheetsCred = await mkCred('googleSheetsOAuth2Api', 'Sheets hesabım');
check('Sheets için Google girişi; varsayılan kapsam tablolar', sheetsCred.ok && /auth\/spreadsheets/.test(sheetsCred.scope ?? ''), sheetsCred.scope ?? '');
const driveCred = await mkCred('googleDriveOAuth2Api', 'Drive hesabım');
check('Drive için Google girişi; varsayılan kapsam Drive', driveCred.ok && /auth\/drive$/.test(driveCred.scope ?? ''), driveCred.scope ?? '');

// ---------- Google Sheets: arayüzden ekleme + çalıştırma ----------
await page.evaluate(() => { location.hash = '#/workflow/new'; });
await page.locator('[data-test-id=canvas-add-first-step-button]').click();
await page.locator('[data-entry="n8n-nodes-base.manualTrigger"]').click();
await page.waitForSelector('[data-test-id=ndv]'); await closeNdv();
await plusAfter('When clicking ‘Execute workflow’');
await page.locator('[data-entry=cat-app]').click();
const apps = (await page.locator('[data-test-id=node-creator-item]').allInnerTexts()).map((t) => t.split('\n')[0]);
check('"Action in an app" listesinde Google Sheets ve Google Drive', apps.includes('Google Sheets') && apps.includes('Google Drive'), apps.join('|'));
await page.locator('[data-entry="n8n-nodes-base.googleSheets"]').click();
const sheetActions = await page.locator('[data-test-id=node-creator-list]').innerText();
check('Sheets eylemleri n8n adlarıyla (Append row in sheet, Get row(s) in sheet…)', ['Append row in sheet', 'Append or update row in sheet', 'Get row(s) in sheet', 'Update row in sheet', 'Create spreadsheet', 'Delete rows or columns from sheet'].every((t) => sheetActions.includes(t)));
await page.screenshot({ path: path.join(out, 'ga-01-sheets-eylemleri.png') });
await page.locator('[data-entry="n8n-nodes-base.googleSheets:Get row(s) in sheet"]').click();
await page.waitForSelector('[data-test-id=ndv]');
await page.locator('[data-test-id=credential-select-googleSheetsOAuth2Api]').selectOption(sheetsCred.id);
await page.locator('[data-test-id=input-documentId]').fill('https://docs.google.com/spreadsheets/d/DOC1/edit');
await page.locator('[data-test-id=input-sheetName]').fill('Ödemeler');
await page.locator('[data-test-id=ndv-execute-step]').click();
await page.waitForSelector('[data-test-id=ndv-output-count]');
check('Get row(s): 2 satır, tabloda değerler', (await page.locator('[data-test-id=ndv-output-count]').innerText()).startsWith('2') && (await page.locator('[data-test-id=ndv-output-panel] [data-test-id=data-table]').innerText()).includes('Netflix'));
const sheetReq = seen.find((s) => s.path.includes('/values/'));
check('istek Bearer belirteciyle gider', /^Bearer AT-/.test(sheetReq?.auth ?? ''), sheetReq?.auth);
await page.screenshot({ path: path.join(out, 'ga-02-sheets-ndv.png') });
await page.locator('[data-test-id=ndv-tab-settings]').click().catch(() => {});
await closeNdv();

// ---------- Google Drive ----------
await plusAfter('Get row(s) in sheet');
await page.locator('[data-entry=cat-app]').click();
await page.locator('[data-entry="n8n-nodes-base.googleDrive"]').click();
const driveActions = await page.locator('[data-test-id=node-creator-list]').innerText();
check('Drive eylemleri (Upload file, Download file, Search files and folders, Create folder…)', ['Upload file', 'Download file', 'Search files and folders', 'Create folder', 'Move file'].every((t) => driveActions.includes(t)));
await page.locator('[data-entry="n8n-nodes-base.googleDrive:Search files and folders"]').click();
await page.waitForSelector('[data-test-id=ndv]');
await page.locator('[data-test-id=credential-select-googleDriveOAuth2Api]').selectOption(driveCred.id);
await page.locator('[data-test-id=input-queryString]').fill('Netflix');
await page.locator('[data-test-id=ndv-execute-step]').click();
await page.waitForSelector('[data-test-id=ndv-output-count]');
check('Search: girişteki her öğe için bir arama (2 öğe → 2 sonuç, Netflix faturası.pdf)', (await page.locator('[data-test-id=ndv-output-count]').innerText()).startsWith('2') && (await page.locator('[data-test-id=ndv-output-panel] [data-test-id=data-table]').innerText()).includes('Netflix faturası'));
const dq = seen.find((s) => s.path === '/drive/v3/files')?.qs.get('q');
check('arama sorgusu Drive q biçiminde', dq === "name contains 'Netflix' and trashed = false", dq);
await page.screenshot({ path: path.join(out, 'ga-03-drive-ndv.png') });
await closeNdv();

check('konsol hatası yok', errors.length === 0, errors.join(' | ').slice(0, 200));
await app.close(); server.close();
const ok = results.filter(Boolean).length;
console.log(`${ok}/${results.length} geçti`);
process.exit(ok === results.length ? 0 : 1);
