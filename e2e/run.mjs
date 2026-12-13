// Uçtan uca: Electron'u gerçek veri klasörüyle başlatır, kabuk/tema/yönlendirme/kalıcılığı doğrular.
import { _electron as electron } from 'playwright';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'e2e', 'out');
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
const dataDir = await mkdtemp(path.join(tmpdir(), 'n8nmasaustu-e2e-'));

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
};

const bundle = process.env.APP; // APP=/yol/Porakal Otomasyon.app → paketlenmiş uygulama
const launch = () => electron.launch({
  ...(bundle
    ? { executablePath: path.join(bundle, 'Contents/MacOS/Porakal Otomasyon') }
    : { args: [root], cwd: root }),
  env: { ...process.env, N8N_MASAUSTU_DATA: dataDir },
});

async function open() {
  const app = await launch();
  const page = await app.firstWindow();
  const errors = [];
  const network = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => { if (!/^(file|data|blob|devtools):/.test(r.url())) network.push(r.url()); });
  await page.waitForSelector('[data-test-id=app-shell]');
  return { app, page, errors, network };
}
const text = (page, sel) => page.locator(sel).innerText();
const width = (page, sel) => page.locator(sel).evaluate((e) => Math.round(e.getBoundingClientRect().width));

let { app, page, errors, network } = await open();
console.log(`Test edilen: ${bundle ?? 'geliştirme sürümü'}  veri: ${dataDir}`);
await page.waitForTimeout(400);

// 1) Kabuk ve boş durum
check('uygulama kabuğu açılır', await page.locator('[data-test-id=main-sidebar]').isVisible());
check('boş veritabanı: 0 workflow gösterilir (sahte veri yok)', (await text(page, '[data-test-id=strip-workflow-count]')).trim() === '0 workflows');
check('boş durum başlığı', (await text(page, '[data-test-id=empty-workflows]')).includes("Let's build your first automation"));
const strip = await text(page, '[data-test-id=insights-summary]');
check('istatistik şeridi sıfırlar', /Prod\. executions\s*0/.test(strip) && /Failure rate\s*0\s*%/.test(strip));
check('kenar çubuğu 1440 px pencerede 200 px', (await width(page, '[data-test-id=main-sidebar]')) === 200);
const sysDark = await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
check(`sistem teması izlenir (${sysDark ? 'koyu' : 'açık'} → n8n zemini)`, bg.startsWith(sysDark ? 'oklch(0.2046' : 'oklch(0.9851'), bg);
const font = await page.evaluate(async () => { await document.fonts.ready; return { ok: document.fonts.check('16px Geist'), fam: getComputedStyle(document.body).fontFamily.split(',')[0] }; });
check('Geist yazı tipi yerelden yüklenir', font.ok, font.fam);
await page.screenshot({ path: path.join(out, '01-overview-1440.png') });

// 2) Sekmeler
await page.locator('[data-test-id=tab-credentials]').click();
check('Credentials boş durumu', (await text(page, '[data-test-id=empty-credentials]')).includes('Create your first credential'));
await page.locator('[data-test-id=tab-executions]').click();
check('Executions boş durumu', (await text(page, '[data-test-id=empty-executions]')).includes('No executions yet'));
await page.locator('[data-test-id=tab-variables]').click();
check('Variables boş durumu', (await text(page, '[data-test-id=empty-variables]')).includes('Create your first variable'));

// 3) Komut paleti
await page.locator('[data-test-id=command-bar-open]').click();
await page.locator('[data-test-id=command-bar-input]').fill('assistant');
await page.screenshot({ path: path.join(out, '02-komut-paleti.png') });
await page.keyboard.press('Enter');
await page.waitForSelector('[data-test-id=assistant-page]');
check('komut paleti: "assistant" → Assistant sayfası', page.url().endsWith('#/assistant'));
await page.screenshot({ path: path.join(out, '03-assistant-1440.png') });

// 4) + menüsü
await page.locator('[data-test-id=universal-add]').click();
const menu = await text(page, '[data-test-id=add-menu]');
check('"+" menüsü n8n ile aynı sekiz öğe', ['New workflow', 'New agent', 'New credential', 'New folder', 'New variable', 'New data table', 'New project', 'New AI chat'].every((t) => menu.includes(t)));
await page.screenshot({ path: path.join(out, '04-ekle-menusu.png') });
await page.locator('[data-test-id=add-menu] >> text=New workflow').click();
await page.waitForSelector('[data-test-id=editor-page]');
check('New workflow → editör kabuğu ("Add first step…")', (await text(page, '[data-test-id=canvas-choice-prompt]')).includes('Add first step…'));
check('/workflow/new hiçbir kayıt oluşturmaz', await page.evaluate(async () => (await window.n8n.workflows.list()).length) === 0);
await page.screenshot({ path: path.join(out, '05-editor-bos.png') });

// 5) Tema
await page.locator('[data-test-id=main-sidebar-settings]').click();
await page.waitForSelector('[data-test-id=settings-page]');
await page.locator('[data-test-id=theme-select]').selectOption('light');
await page.waitForTimeout(150);
const lightBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
check('açık tema zemini n8n ile aynı (oklch 0.9851)', /oklch\(0\.9851/.test(lightBg), lightBg);
await page.screenshot({ path: path.join(out, '06-ayarlar-acik.png') });
await page.locator('[data-test-id=theme-select]').selectOption('dark');
await page.waitForTimeout(150);
const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
check('koyu tema zemini n8n ile aynı (oklch 0.2046)', /oklch\(0\.2046/.test(darkBg), darkBg);

// 6) Kenar çubuğu daraltma + 856 px otomatik daralma
await page.locator('[data-test-id=sidebar-toggle]').click();
await page.waitForTimeout(350);
check('kenar çubuğu daralınca 42 px', (await width(page, '[data-test-id=main-sidebar]')) === 42);
await page.locator('[data-test-id=sidebar-toggle]').click();
await page.waitForTimeout(350);
check('tekrar açılınca 200 px', (await width(page, '[data-test-id=main-sidebar]')) === 200);
await page.locator('[data-test-id=sidebar-toggle]').click(); // kalıcılık testi için daraltılmış bırak
await page.waitForTimeout(350);

// 7) Kalıcılık: kapat → yeniden aç
check('konsol hatası yok', errors.length === 0, errors.join(' | '));
check('ağ isteği yok (internetsiz çalışır)', network.length === 0, network.join(', '));
await app.close();

({ app, page, errors, network } = await open());
await page.waitForTimeout(400);
check('yeniden başlatınca kenar çubuğu daraltılmış kalır', (await width(page, '[data-test-id=main-sidebar]')) === 42);
check('yeniden başlatınca koyu tema kalır', await page.evaluate(() => document.body.getAttribute('data-theme') === 'dark'));

// 8) 856×553 içerik (n8n referans ekranlarıyla aynı boyut): taze veride kenar çubuğu kendiliğinden 42 px
await app.close();
const dataDir2 = await mkdtemp(path.join(tmpdir(), 'n8nmasaustu-e2e-'));
const app2 = await electron.launch({ ...(bundle ? { executablePath: path.join(bundle, 'Contents/MacOS/Porakal Otomasyon') } : { args: [root], cwd: root }), env: { ...process.env, N8N_MASAUSTU_DATA: dataDir2 } });
const page2 = await app2.firstWindow();
const errors2 = [];
page2.on('console', (m) => { if (m.type() === 'error') errors2.push(m.text()); });
page2.on('pageerror', (e) => errors2.push(String(e)));
await page2.waitForSelector('[data-test-id=app-shell]');
await app2.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(856, 553));
await page2.waitForTimeout(500);
check('856 px pencerede kenar çubuğu otomatik 42 px ikon çubuğu', (await width(page2, '[data-test-id=main-sidebar]')) === 42);
const overflow = await page2.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
check('856 px pencerede yatay taşma yok', overflow <= 0, `${overflow}px`);
await page2.screenshot({ path: path.join(out, '07-overview-856.png') });
check('konsol hatası yok (3. oturum)', errors2.length === 0, errors2.join(' | '));
await app2.close();
await rm(dataDir2, { recursive: true, force: true });
check('konsol hatası yok (2. oturum)', errors.length === 0, errors.join(' | '));

await rm(dataDir, { recursive: true, force: true });
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} geçti`);
process.exit(failed.length ? 1 : 0);
