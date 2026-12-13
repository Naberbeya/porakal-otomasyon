// Uçtan uca (Faz 3): çalıştırma, NDV, ifade, pin verisi, If dalları, Code düğümü, hata görünümü, çalıştırma kayıtları.
import { _electron as electron } from 'playwright';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'e2e', 'out');
await mkdir(out, { recursive: true });
const dataDir = await mkdtemp(path.join(tmpdir(), 'n8nmasaustu-ex-'));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`); };

const bundle = process.env.APP;
const app = await electron.launch({
  ...(bundle ? { executablePath: path.join(bundle, 'Contents/MacOS/N8N Masaüstü') } : { args: [root], cwd: root }),
  env: { ...process.env, N8N_MASAUSTU_DATA: dataDir },
});
const page = await app.firstWindow();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.waitForSelector('[data-test-id=app-shell]');

const db = () => new DatabaseSync(path.join(dataDir, 'n8n-masaustu.db'), { readOnly: true });
const query = (sql, ...a) => { const d = db(); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const wfRow = () => { const r = query('SELECT * FROM workflows')[0]; return { ...r, nodes: JSON.parse(r.nodes), connections: JSON.parse(r.connections), pin: JSON.parse(r.pin_data) }; };
const settle = () => page.waitForTimeout(800);
const MANUAL = 'When clicking ‘Execute workflow’';
const node = (name) => page.locator(`[data-test-id=canvas-node][data-node-name="${name}"]`);
const addFromOutput = async (from, search, outputIndex = 0) => {
  await node(from).hover();
  await node(from).locator('[data-test-id=canvas-node-output-plus]').nth(outputIndex).click();
  await page.locator('[data-test-id=node-creator-search-bar]').fill(search);
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-test-id=ndv]');
};
const closeNdv = async () => { await page.keyboard.press('Escape'); await page.waitForSelector('[data-test-id=ndv]', { state: 'detached' }); };

// --- 1) Tetikleyici ekle; NDV iki sütun (girdi paneli yok) ---
await page.evaluate(() => { location.hash = '#/workflow/new'; });
await page.locator('[data-test-id=canvas-add-first-step-button]').click();
await page.locator('[data-node-type="n8n-nodes-base.manualTrigger"]').click();
await page.waitForSelector('[data-test-id=ndv]');
check('tetikleyici NDV: girdi paneli yok, çıktı ve parametreler var', (await page.locator('[data-test-id=ndv-input-panel]').count()) === 0 && (await page.locator('[data-test-id=ndv-output-panel]').count()) === 1);
check('boş çıktı durumu ve "Execute step" düğmesi', (await page.locator('[data-test-id=ndv-output-empty]').innerText()).includes('No output data'));
await closeNdv();
check('"Execute workflow" hapı tetikleyicinin yanında', (await page.locator('[data-test-id=execute-workflow-pill]').count()) === 1);

// --- 2) Edit Fields: atama ekle, adım çalıştır ---
await addFromOutput(MANUAL, 'edit fields');
check('girdi paneli: çalışmadan "No input data"', (await page.locator('[data-test-id=ndv-input-empty]').innerText()).includes('No input data'));
await page.locator('[data-test-id=assignment-add]').click();
await page.locator('[data-test-id=assignment-name]').fill('ad');
await page.locator('[data-test-id=assignment-value]').fill('deneme');
await settle();
const ef = wfRow().nodes.find((n) => n.name === 'Edit Fields');
check('atama n8n biçiminde kaydedilir {assignments:{assignments:[{id,name,value,type}]}}', ef.parameters.assignments?.assignments?.[0]?.name === 'ad' && ef.parameters.assignments.assignments[0].value === 'deneme' && ef.parameters.assignments.assignments[0].type === 'string' && /^[0-9a-f-]{36}$/.test(ef.parameters.assignments.assignments[0].id), JSON.stringify(ef.parameters));
await page.locator('[data-test-id=ndv-execute-step]').click();
await page.waitForSelector('[data-test-id=ndv-output-count]');
check('çıktı: "1 item" ve tabloda değer', (await page.locator('[data-test-id=ndv-output-count]').innerText()) === '1 item' && (await page.locator('[data-test-id=ndv-output-panel] [data-test-id=data-table]').innerText()).includes('deneme'));
check('çıktı başlığında yeşil onay', (await page.locator('[data-test-id=ndv-output-ok]').count()) === 1);
check('girdi paneli: tetikleyicinin 1 öğesi', (await page.locator('[data-test-id=ndv-input-count]').innerText()) === '1 item');
await page.locator('[data-test-id=output-view-json]').click();
check('JSON görünümü', (await page.locator('[data-test-id=ndv-output-panel] [data-test-id=data-json]').innerText()).includes('"ad": "deneme"'));
await page.locator('[data-test-id=output-view-schema]').click();
check('Schema görünümü', (await page.locator('[data-test-id=ndv-output-panel] [data-test-id=data-schema]').innerText()).includes('ad'));
await page.screenshot({ path: path.join(out, 'ex-01-ndv.png') });

// --- 3) İfade: otomatik ifade kipi + canlı sonuç ---
await page.locator('[data-test-id=assignment-value]').fill('Toplam {{ 1 + 2 }} ve {{ $json.yok ? 1 : 2 }}');
await page.waitForSelector('[data-test-id=expression-result]');
await page.waitForTimeout(500);
const res = await page.locator('[data-test-id=expression-result]').first().innerText();
check('ifade önizlemesi sonucu', /Toplam 3 ve 2/.test(res), res.replace(/\n/g, ' '));
await page.locator('[data-test-id=ndv-execute-step]').click();
await page.waitForFunction(() => document.querySelector('[data-test-id=ndv-output-panel] [data-test-id=data-schema]')?.innerText.includes('Toplam 3 ve 2'));
check('ifade çalıştırmada çözülür', true);

// --- 4) Pin ---
await page.locator('[data-test-id=ndv-pin]').click();
await settle();
check('pin: afiş görünür ve DB\'ye yazılır', (await page.locator('[data-test-id=ndv-pinned-banner]').count()) === 1 && JSON.stringify(wfRow().pin['Edit Fields']) === '[{"json":{"ad":"Toplam 3 ve 2"}}]', JSON.stringify(wfRow().pin));
await page.locator('[data-test-id=ndv-pin]').click();
await settle();
check('unpin: DB\'den kalkar', Object.keys(wfRow().pin).length === 0);
await page.locator('[data-test-id=ndv-tab-settings]').click();
await page.locator('[data-test-id=setting-always-output]').click();
await settle();
check('Settings: alwaysOutputData yalnız etkinse yazılır', wfRow().nodes.find((n) => n.name === 'Edit Fields').alwaysOutputData === true);
await page.locator('[data-test-id=setting-always-output]').click();
await settle();
check('Settings: kapatınca anahtar silinir (varsayılan yazılmaz)', !('alwaysOutputData' in wfRow().nodes.find((n) => n.name === 'Edit Fields')));

const settingsText = await page.locator('[data-test-id=ndv-settings]').innerText();
check('Settings sırası n8n gibi: Duplicate Item, Always Output Data, Execute Once, Retry On Fail', ['Duplicate Item', 'Always Output Data', 'Execute Once', 'Retry On Fail'].map((t) => settingsText.indexOf(t)).every((v, i, a) => v >= 0 && (i === 0 || v > a[i - 1])));
await page.locator('[data-test-id=setting-duplicate-item]').click();
await page.locator('[data-test-id=setting-duplicate-count]').fill('2');
await settle();
const dn = wfRow().nodes.find((n) => n.name === 'Edit Fields');
check('Duplicate Item: duplicateItem + duplicateCount yazılır', dn.duplicateItem === true && dn.duplicateCount === 2);
await page.locator('[data-test-id=setting-duplicate-item]').click();
await settle();
check('Duplicate Item kapatınca anahtar silinir', !('duplicateItem' in wfRow().nodes.find((n) => n.name === 'Edit Fields')));

// --- 5) Yeniden adlandırma ---
await page.locator('[data-test-id=ndv-title]').fill('Alanlar');
await page.keyboard.press('Enter');
await settle();
check('yeniden adlandırma: DB ve bağlantı anahtarı güncellenir', wfRow().nodes.some((n) => n.name === 'Alanlar') && wfRow().connections[MANUAL].main[0][0].node === 'Alanlar');
await closeNdv();

// --- 6) Tuval rozetleri ve "1 item" kenar etiketi ---
check('tuval: çalışan düğümlerde başarı rozeti', (await page.locator('[data-test-id=canvas-node-status-success]').count()) === 2);
check('kenar etiketi "1 item"', (await page.locator('.vue-flow__edge-text').first().textContent())?.trim() === '1 item');
await page.screenshot({ path: path.join(out, 'ex-02-canvas-calisti.png') });
await page.locator('[data-test-id=clear-execution-button]').click();
check('Clear execution rozetleri temizler', (await page.locator('[data-test-id=canvas-node-status-success]').count()) === 0);

// --- 7) If: koşul + iki çıkış sekmesi ---
await addFromOutput('Alanlar', 'if');
await page.locator('[data-test-id=filter-left]').fill('{{ $json.ad }}');
await page.waitForSelector('[data-test-id=expression-editor]');
await page.locator('[data-test-id=filter-right]').fill('Toplam 3 ve 2');
await page.locator('[data-test-id=ndv-execute-step]').click();
await page.waitForSelector('[data-test-id=ndv-output-branch-0]');
// koşul alanı gecikmeli kaydedilir; sonuç sekmesi önceki/yeni çalıştırma arasında kısa süre değişebilir
await page.waitForFunction(() => document.querySelector('[data-test-id=ndv-output-branch-0]')?.textContent?.includes('(1)'), null, { timeout: 4000 }).catch(() => {});
check('If: true dalında 1, false dalında 0 öğe', (await page.locator('[data-test-id=ndv-output-branch-0]').innerText()).includes('(1)') && (await page.locator('[data-test-id=ndv-output-branch-1]').innerText()).includes('(0)'));
await page.screenshot({ path: path.join(out, 'ex-03-if.png') });
await closeNdv();

// --- 8) Code düğümü ---
await addFromOutput('If', 'code', 0);
await page.locator('[data-test-id=code-editor] .cm-content').click();
await page.keyboard.insertText('return [{ json: { x: 41 + 1, ad: $("Alanlar").first().json.ad } }];');
await settle();
check('Code gövdesi n8n biçiminde jsCode olarak kaydedilir', wfRow().nodes.find((n) => n.type === 'n8n-nodes-base.code').parameters.jsCode === 'return [{ json: { x: 41 + 1, ad: $("Alanlar").first().json.ad } }];');
await page.locator('[data-test-id=ndv-execute-step]').click();
await page.waitForFunction(() => document.querySelector('[data-test-id=ndv-output-panel] [data-test-id=data-table]')?.innerText.includes('42'));
check('Code çıktısı', (await page.locator('[data-test-id=ndv-output-panel] [data-test-id=data-table]').innerText()).includes('Toplam 3 ve 2'));
await closeNdv();

// --- 9) Hata: Stop and Error ---
await addFromOutput('Code', 'stop and error');
await closeNdv();
await page.locator('[data-test-id=execute-workflow-button]').click();
await page.waitForSelector('[data-test-id=canvas-node-status-error]');
check('hata: düğümde kırmızı rozet ve toast', (await page.locator('[data-test-id=editor-toast]').innerText()).includes('Problem in node ‘Stop and Error’'));
await node('Stop and Error').dblclick();
await page.waitForSelector('[data-test-id=ndv-error]');
check('hata iletisi NDV çıktısında', (await page.locator('[data-test-id=ndv-error]').innerText()).includes('An error occurred!'));
await closeNdv();
check('önceki düğümler başarılı kalır', (await page.locator('[data-test-id=canvas-node][data-status=success]').count()) === 4, `${await page.locator('[data-test-id=canvas-node][data-status=success]').count()} başarılı`);

// --- 10) Çalıştırma kayıtları (SQLite) ---
const ex = query('SELECT id, mode, status FROM executions ORDER BY id');
check('çalıştırmalar kaydedilir; durumlar doğru', ex.length === 5 && ex[ex.length - 1].status === 'error' && ex.some((e) => e.status === 'success'), ex.map((e) => e.status).join(','));
const lastData = JSON.parse(query('SELECT data FROM executions ORDER BY id DESC LIMIT 1')[0].data);
check('kayıtta runData, hata ve iş akışı anlık görüntüsü var', Object.keys(lastData.runData).length === 5 && lastData.error?.message === 'An error occurred!' && lastData.workflow.nodes.length === 5);


// --- 11) Executions sekmesi: liste, salt-okunur görüntüleme, editöre kopyalama ---
const wfId = wfRow().id;
await page.locator('[data-test-id=radio-button-executions]').click();
await page.waitForSelector('[data-test-id=executions-sidebar] li');
check('Executions kenar çubuğu 5 kayıt listeler', (await page.locator('[data-test-id=executions-sidebar] li').count()) === 5);
await page.locator('[data-test-id=executions-sidebar] li').first().locator('button.ep-item').click();
await page.waitForSelector('[data-test-id=execution-banner]');
check('kayıt açılınca salt-okunur başlık ve hata rozeti', (await page.locator('[data-test-id=execution-banner]').innerText()).includes('read-only') && (await page.locator('[data-test-id=canvas-node-status-error]').count()) === 1);
check('salt-okunur: ekleme araçları ve Execute hapı yok', (await page.locator('[data-test-id=node-creator-plus-button]').count()) === 0 && (await page.locator('[data-test-id=execute-workflow-button]').count()) === 0);
await node('Code').dblclick();
await page.waitForSelector('[data-test-id=ndv-output-count]');
check('kayıttaki düğüm çıktısı NDV\'de görünür', (await page.locator('[data-test-id=ndv-output-panel] [data-test-id=data-table]').innerText()).includes('42'));
await closeNdv();
const before = JSON.stringify(wfRow().nodes.map((n) => n.name));
await page.locator('[data-test-id=ndv-close]').count();
await page.keyboard.press('Delete');
await settle();
check('salt-okunur: Delete tuşu iş akışını değiştirmez', JSON.stringify(wfRow().nodes.map((n) => n.name)) === before);
await page.locator('[data-test-id=radio-button-workflow]').click();
await page.waitForSelector('[data-test-id=execution-banner]', { state: 'detached' });
check('Editor\'e dönünce canlı iş akışı geri gelir', (await page.locator('[data-test-id=canvas-node]').count()) === 5 && (await page.locator('[data-test-id=canvas-node-status-error]').count()) === 1);
await page.screenshot({ path: path.join(out, 'ex-04-executions.png') });

await page.evaluate(() => { location.hash = '#/home/executions'; });
await page.waitForSelector('[data-test-id=executions-list]');
check('Genel bakış Executions sekmesi 5 satır', (await page.locator('[data-test-id=execution-row]').count()) === 5);
await page.locator('[data-test-id=executions-filter-status]').selectOption('error');
await page.waitForFunction(() => document.querySelectorAll('[data-test-id=execution-row]').length === 1);
check('durum süzgeci (Error → 1 kayıt)', true);
await page.locator('[data-test-id=execution-row]').first().click();
await page.waitForSelector('[data-test-id=execution-banner]');
check('satıra tıklayınca editörde o kayıt açılır', page.url().includes(wfId) || (await page.locator('[data-test-id=execution-banner]').innerText()).includes('Error'));
await page.locator('[data-test-id=execution-copy-to-editor]').click();
await page.waitForSelector('[data-test-id=execution-banner]', { state: 'detached' });
check('Copy to editor: kayıt düzenlenebilir hâle gelir', (await page.locator('[data-test-id=node-creator-plus-button]').count()) === 1);
await page.screenshot({ path: path.join(out, 'ex-05-executions-genel.png') });

check('konsol hatası yok', errors.length === 0, errors.join(' | '));
await app.close();
await rm(dataDir, { recursive: true, force: true });
const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} geçti`);
process.exit(failed.length ? 1 : 0);
