// Uçtan uca (Faz 2): editör tuvali. Gerçek fare/klavye, gerçek SQLite dosyası okunarak doğrulanır.
import { _electron as electron } from 'playwright';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'e2e', 'out');
await mkdir(out, { recursive: true });
const dataDir = await mkdtemp(path.join(tmpdir(), 'n8nmasaustu-ed-'));
const exportFile = path.join(dataDir, 'export.json');

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const bundle = process.env.APP;
const launch = () => electron.launch({
  ...(bundle ? { executablePath: path.join(bundle, 'Contents/MacOS/Porakal Otomasyon') } : { args: [root], cwd: root }),
  env: { ...process.env, N8N_MASAUSTU_DATA: dataDir },
});

async function open() {
  const app = await launch();
  const page = await app.firstWindow();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.waitForSelector('[data-test-id=app-shell]');
  return { app, page, errors };
}

// Test sürecinden doğrudan veritabanı dosyasını okur (kaydın gerçekten yazıldığını kanıtlar).
const rows = () => {
  const db = new DatabaseSync(path.join(dataDir, 'n8n-masaustu.db'), { readOnly: true });
  try {
    return db.prepare('SELECT id, name, nodes, connections FROM workflows WHERE is_archived = 0').all()
      .map((r) => ({ ...r, nodes: JSON.parse(r.nodes), connections: JSON.parse(r.connections) }));
  } finally { db.close(); }
};
const settle = (page) => page.waitForTimeout(800); // otomatik kayıt gecikmesi 400 ms
const MANUAL = 'When clicking ‘Execute workflow’';
const node = (page, name) => page.locator(`[data-test-id=canvas-node][data-node-name="${name}"]`);
const nodeCount = (page) => page.locator('[data-test-id=canvas-node]').count();

let { app, page, errors } = await open();
await page.waitForTimeout(300);

// 1) Boş editör → ilk adım paneli
await page.evaluate(() => { location.hash = '#/workflow/new'; });
await page.waitForSelector('[data-test-id=canvas-choice-prompt]');
check('yeni iş akışı açılınca DB boş (sahte veri yok)', rows().length === 0);
await page.locator('[data-test-id=canvas-add-first-step-button]').click();
check('panel başlığı gözlenen n8n metni', (await page.locator('[data-test-id=node-creator-title]').innerText()) === 'What triggers this workflow?');
const triggerItems = await page.locator('[data-test-id=node-creator-item]').allInnerTexts();
check('n8n gibi tetikleyici kök listesi (Trigger manually … On app event … Other ways…)', triggerItems.length === 7 && triggerItems[0].includes('Trigger manually') && triggerItems.some((t) => t.includes('On a schedule')) && triggerItems.at(-1).includes('Other ways'), triggerItems.map((t) => t.split('\n')[0]).join(', '));
await page.locator('[data-test-id=node-creator-search-bar]').fill('sched');
check('arama: "sched" → Schedule Trigger', (await page.locator('[data-test-id=node-creator-item]').first().innerText()).includes('Schedule Trigger'));
await page.locator('[data-test-id=node-creator-search-bar]').fill('');
await page.waitForTimeout(400); // panel geçiş animasyonu bitsin
await page.screenshot({ path: path.join(out, 'ed-01-node-creator.png') });

// 2) İlk düğüm: iş akışı bu anda oluşur
await page.locator('[data-node-type="n8n-nodes-base.manualTrigger"]').click();
await page.waitForSelector('[data-test-id=ndv]');
check('düğüm eklenince NDV açılır', (await page.locator('[data-test-id=ndv-title]').inputValue()) === MANUAL);
await page.keyboard.press('Escape');
await page.waitForSelector('[data-test-id=ndv]', { state: 'detached' });
await page.waitForSelector(`[data-node-name="${MANUAL}"]`);
await settle(page);
let r = rows();
check('ilk düğümle iş akışı DB\'de oluşur', r.length === 1 && r[0].nodes.length === 1, `${r.length} iş akışı`);
check('adres /workflow/<id> olur', /#\/workflow\/[0-9a-f]{16}$/.test(page.url()));
check('ilk düğüm [0,0], n8n varsayılan adı ve typeVersion 1', JSON.stringify(r[0].nodes[0].position) === '[0,0]' && r[0].nodes[0].name === MANUAL && r[0].nodes[0].typeVersion === 1);

// 3) + ile sonraki adım → Edit Fields
await node(page, MANUAL).hover();
await page.locator('[data-test-id=canvas-node-output-plus]').first().click();
check('"What happens next?" paneli', (await page.locator('[data-test-id=node-creator-title]').innerText()) === 'What happens next?');
await page.locator('[data-test-id=node-creator-search-bar]').fill('edit fields');
await page.keyboard.press('Enter');
await page.waitForSelector('[data-test-id=ndv]');
await page.keyboard.press('Escape');
await page.waitForSelector('[data-test-id=ndv]', { state: 'detached' });
await page.waitForSelector('[data-node-name="Edit Fields"]');
await settle(page);
r = rows();
const ef = r[0].nodes.find((n) => n.name === 'Edit Fields');
check('Edit Fields v3.5, [224,0], bağlantı oluşur', ef?.typeVersion === 3.5 && JSON.stringify(ef.position) === '[224,0]' && r[0].connections[MANUAL]?.main?.[0]?.[0]?.node === 'Edit Fields');
check('tuvalde bir bağlantı çizilir', (await page.locator('.vue-flow__edge').count()) === 1);
await page.screenshot({ path: path.join(out, 'ed-02-iki-dugum.png') });

// 4) Sürükle → kaydedilir → geri al
// fitView animasyonu bitmeden sürüklemeyi başlatma: kutu konumu iki ölçümde aynı olana dek bekle
let box = await node(page, 'Edit Fields').locator('.box').boundingBox();
for (let k = 0; k < 40; k++) { await page.waitForTimeout(100); const b2 = await node(page, 'Edit Fields').locator('.box').boundingBox(); const same = Math.abs(b2.x - box.x) < 0.5 && Math.abs(b2.y - box.y) < 0.5; box = b2; if (same) break; }
await page.mouse.move(box.x + 48, box.y + 48);
await page.mouse.down();
await page.mouse.move(box.x + 48 + 60, box.y + 48 + 140, { steps: 8 });
await page.mouse.up();
await settle(page);
let moved = rows()[0].nodes.find((n) => n.name === 'Edit Fields').position;
check('sürükleme konumu kaydeder', moved[1] > 100 && moved[0] > 224, JSON.stringify(moved));
await page.keyboard.press('Control+z');
await settle(page);
moved = rows()[0].nodes.find((n) => n.name === 'Edit Fields').position;
check('Ctrl+Z konumu geri alır', JSON.stringify(moved) === '[224,0]', JSON.stringify(moved));
await page.keyboard.press('Control+Shift+z');
await settle(page);
moved = rows()[0].nodes.find((n) => n.name === 'Edit Fields').position;
check('Ctrl+Shift+Z yineler', moved[1] > 100, JSON.stringify(moved));
await page.keyboard.press('Control+z');
await settle(page);

// 5) Kopyala / yapıştır / çoğalt (n8n pano biçimi)
const b2 = await node(page, 'Edit Fields').locator('.box').boundingBox();
await page.mouse.click(b2.x + 48, b2.y + 48);
await page.keyboard.press('Control+c');
const clipText = await page.evaluate(() => window.n8n.clipboard.readText());
const clip = JSON.parse(clipText);
check('Ctrl+C panoya n8n biçiminde nodes/connections yazar', Array.isArray(clip.nodes) && clip.nodes.length === 1 && clip.nodes[0].name === 'Edit Fields' && 'connections' in clip);
await page.keyboard.press('Control+v');
await page.waitForSelector('[data-node-name="Edit Fields1"]');
await settle(page);
check('Ctrl+V yeni kimlik ve benzersiz ad verir ("Edit Fields1")', rows()[0].nodes.length === 3 && new Set(rows()[0].nodes.map((n) => n.id)).size === 3);

// 6) Silme + geri al + yinele
await page.keyboard.press('Backspace');
await page.waitForTimeout(200);
check('Backspace seçili düğümü siler', (await nodeCount(page)) === 2);
await page.keyboard.press('Control+z');
await page.waitForTimeout(200);
check('silmeyi geri alır', (await nodeCount(page)) === 3);
await page.keyboard.press('Control+Shift+z');
await page.waitForTimeout(200);
check('silmeyi yineler', (await nodeCount(page)) === 2);

// 7) Sticky note
await page.locator('[data-test-id=add-sticky-button]').click();
await page.waitForSelector('[data-test-id=sticky]');
await page.locator('[data-test-id=sticky]').dblclick();
await page.locator('[data-test-id=sticky-textarea]').fill('## Merhaba **not**');
await page.locator('[data-test-id=sticky-textarea]').blur();
await settle(page);
check('sticky markdown render eder (h2 + kalın)', (await page.locator('[data-test-id=sticky] h2 strong').count()) === 1);
const stickyDb = rows()[0].nodes.find((n) => n.type === 'n8n-nodes-base.stickyNote');
check('sticky DB\'de n8n biçiminde (content/width/height)', stickyDb?.parameters.content === '## Merhaba **not**' && stickyDb.parameters.width === 240 && stickyDb.parameters.height === 160);
const xss = await page.evaluate(() => window.n8n.clipboard.writeText(JSON.stringify({ nodes: [{ id: 'x', name: 'Not', type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position: [0, 400], parameters: { content: '<img src=x onerror="window.__xss=1"> [t](javascript:window.__xss=2)', width: 200, height: 120 } }] })));
await page.keyboard.press('Control+v');
await page.waitForTimeout(500);
check('sticky ham HTML/javascript: bağlantısını çalıştırmaz', await page.evaluate(() => !window.__xss && document.querySelectorAll('[data-test-id=sticky] img').length === 0 && ![...document.querySelectorAll('[data-test-id=sticky] a')].some((a) => a.getAttribute('href')?.startsWith('javascript'))));

// 8) Tidy up
await page.locator('[data-test-id=tidy-up-button]').click();
await settle(page);
const tidy = rows()[0].nodes.filter((n) => n.type !== 'n8n-nodes-base.stickyNote').map((n) => `${n.name}:${n.position}`);
check('Tidy up sütunlara dizer', tidy.includes(`${MANUAL}:0,0`) && tidy.includes('Edit Fields:224,0'), tidy.join(' | '));

// 9) Dışa aktar (Download) → içe aktar (Import from File)
await app.evaluate(({ dialog }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, exportFile);
await page.locator('[data-test-id=workflow-menu]').click();
await page.locator('[data-test-id=workflow-menu-download]').click();
await page.waitForTimeout(500);
const exported = JSON.parse(await readFile(exportFile, 'utf8'));
check('Download: n8n biçimi (name,nodes,connections,pinData,settings)', ['name', 'nodes', 'connections', 'pinData', 'settings'].every((k) => k in exported) && exported.nodes.length === 4);
const before = await nodeCount(page);
await page.locator('[data-test-id=workflow-menu]').click();
await page.locator('[data-test-id=workflow-menu-import]').click();
await page.waitForTimeout(700);
// Dışa aktarılan dosyada 2 gerçek düğüm var; "Edit Fields1" önceki adımda silinmişti, bu yüzden kopya "Edit Fields1" adını alır.
check('Import from File: düğümler eklenir, adlar çakışmaz', (await nodeCount(page)) === before + 2 && (await page.locator('[data-node-name="Edit Fields1"]').count()) === 1 && (await page.locator(`[data-node-name="${MANUAL}1"]`).count()) === 1);
await page.screenshot({ path: path.join(out, 'ed-03-tam-tuval.png') });

// 10) Geçersiz pano
await page.evaluate(() => window.n8n.clipboard.writeText('merhaba'));
await page.keyboard.press('Control+v');
await page.waitForSelector('[data-test-id=editor-toast]');
check('geçersiz pano reddedilir ve bildirim gösterir', (await page.locator('[data-test-id=editor-toast]').innerText()).includes('does not contain a workflow'));

await settle(page);
const finalDb = rows()[0];
const finalNodes = finalDb.nodes.filter((n) => n.type !== 'n8n-nodes-base.stickyNote').length;
check('konsol hatası yok', errors.length === 0, errors.join(' | '));
await app.close();

// 11) Yeniden başlat → iş akışı listede, açınca aynen yüklenir
({ app, page, errors } = await open());
await page.waitForTimeout(400);
check('yeniden başlatınca iş akışı listelenir', (await page.locator('[data-test-id=resources-list-item]').count()) === 1);
await page.locator('[data-test-id=resources-list-item]').click();
await page.waitForSelector('[data-test-id=canvas-node]');
await page.waitForTimeout(600);
check('düğümler ve bağlantı aynen yüklenir', (await nodeCount(page)) === finalNodes && (await page.locator('.vue-flow__edge').count()) >= 2, `${await nodeCount(page)}/${finalNodes} düğüm, ${await page.locator('.vue-flow__edge').count()} bağlantı`);
// 12) Arşivle → listeden kalkar
await page.locator('[data-test-id=workflow-menu]').click();
await page.locator('[data-test-id=workflow-menu-archive]').click();
await page.waitForSelector('[data-test-id=overview-page]');
check('Archive listeden kaldırır', (await page.locator('[data-test-id=empty-workflows]').count()) === 1);
check('konsol hatası yok (2. oturum)', errors.length === 0, errors.join(' | '));
await app.close();

await rm(dataDir, { recursive: true, force: true });
const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} geçti`);
process.exit(failed.length ? 1 : 0);
