// Uçtan uca: Abonelikler (Monitor + Operate) + Ödeme raporu / Abonelik takibi şablonları.
// Veri: bu betiğin geçici klasöre ürettiği TEST makbuzları (.eml / Drive files.list JSON) — tarihleri bugüne göredir, gerçek kişisel
// veri değildir. Gerçek Gmail/Drive/Google Play entegrasyon testi bu sürümde Google OAuth olmadığından ATLANIR (neden yazdırılır).
// Dış sistem: hiçbir sağlayıcıya istek gönderilmez; "resmi sayfayı aç" N8N_MASAUSTU_OPEN_LOG ile dosyaya yazılır, tarayıcı açılmaz.
import { _electron as electron } from 'playwright';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'e2e', 'out');
await mkdir(out, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Test makbuzları (bugüne göre) ----------
const DAY = 86_400_000;
const now = Date.now();
const at = (d, h = 9) => { const x = new Date(now + d * DAY); x.setUTCHours(h, 0, 0, 0); return x; };
const rfc = (d) => d.toUTCString().replace('GMT', '+0000');
const trLong = (d) => d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const enLong = (d) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const iso = (d) => d.toISOString().slice(0, 10);
const eml = ({ from, subject, date, id, body, html = false, b64 = false }) => [
  `From: ${from}`, 'To: test@example.com', `Subject: ${subject}`, `Date: ${rfc(date)}`, `Message-ID: <${id}@e2e.test>`, 'MIME-Version: 1.0',
  `Content-Type: ${html ? 'text/html' : 'text/plain'}; charset="UTF-8"`, `Content-Transfer-Encoding: ${b64 ? 'base64' : '8bit'}`, '',
  b64 ? Buffer.from(body, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n') : body,
].join('\r\n');

const fx = await mkdtemp(path.join(tmpdir(), 'n8nmasaustu-subs-fx-'));
const files = {
  'netflix-1.eml': eml({ from: 'Netflix <info@account.netflix.com>', subject: 'Netflix makbuzunuz', date: at(-52), id: 'nf1', body: `Ödemeniz alındı.\nPlan: Standart\nToplam: ₺229,99` }),
  'netflix-2.eml': eml({ from: 'Netflix <info@account.netflix.com>', subject: 'Netflix makbuzunuz', date: at(-22), id: 'nf2', body: `Ödemeniz alındı.\nToplam: ₺229,99\nSonraki ödeme tarihi: ${trLong(at(8))}` }),
  'netflix-2-kopya.eml': eml({ from: 'Netflix <info@account.netflix.com>', subject: 'Netflix makbuzunuz', date: at(-22), id: 'nf2', body: `Ödemeniz alındı.\nToplam: ₺229,99` }),
  'spotify.eml': eml({ from: 'Spotify <no-reply@spotify.com>', subject: 'Your Spotify Premium receipt', date: at(-28, 10), id: 'sp1', html: true, b64: true,
    body: `<html><body><h1>Thanks for your payment</h1><table><tr><td>Premium Individual</td><td>$11.99/month</td></tr><tr><td>Total</td><td>$11.99</td></tr></table><p>Next billing date: ${enLong(at(2))}</p><p><a href="https://spotify-cancel.example/login">Cancel</a></p></body></html>` }),
  'google-play-duolingo.eml': eml({ from: 'Google Play <googleplay-noreply@google.com>', subject: 'Google Play sipariş makbuzunuz', date: at(-20, 7), id: 'gp1',
    body: `Sipariş numarası: GPA.0000-0000-0000-00000\nÜrün: Duolingo Super (Duolingo)\nAbonelik: ₺179,99/ay\nToplam: ₺179,99/ay\nSonraki ödeme tarihi: ${trLong(at(10))}` }),
  'claude-ekim.eml': eml({ from: 'Anthropic <billing@mail.anthropic.com>', subject: 'Claude Pro faturanız', date: at(-35, 8), id: 'cl1', body: 'Claude Pro (aylık)\nToplam: US$20.00' }),
  'claude-hata.eml': eml({ from: 'Anthropic <billing@mail.anthropic.com>', subject: 'Ödemeniz alınamadı', date: at(-3, 8), id: 'cl2', body: 'Kartınız reddedildi. Lütfen ödeme yönteminizi güncelleyin.' }),
  'acme.eml': eml({ from: 'Acme Cloud <billing@acme.example>', subject: 'Payment receipt', date: at(-12), id: 'ac1', body: 'Storage $3.00\nCompute $7.50' }),
  'bulten.eml': eml({ from: 'Haber <news@example.com>', subject: 'Haftalık bülten', date: at(-2), id: 'nw1', body: 'Bu hafta neler oldu?' }),
  'drive-faturalar.json': JSON.stringify({ files: [
    { id: '1E2eGitHubInvoice01', name: 'GitHub fatura.txt', mimeType: 'text/plain', createdTime: at(-300).toISOString(), webViewLink: 'https://drive.google.com/file/d/1E2eGitHubInvoice01/view',
      text: `GitHub, Inc. Invoice\nDate: ${iso(at(-300))}\nGitHub Pro (yearly)\nTotal: $48.00` },
    { id: '1E2eNetflixPdf0001', name: `Netflix_Fatura_${iso(at(-22))}.pdf`, mimeType: 'application/pdf', createdTime: at(-22).toISOString() },
  ] }),
};
for (const [n, c] of Object.entries(files)) await writeFile(path.join(fx, n), c, 'utf8');
const fixturePaths = Object.keys(files).map((n) => path.join(fx, n));

// ---------- Uygulama ----------
const dataDir = await mkdtemp(path.join(tmpdir(), 'n8nmasaustu-subs-'));
const openLog = path.join(dataDir, 'opened-urls.txt');
const app = await electron.launch({ args: [root], cwd: root, env: { ...process.env, N8N_MASAUSTU_DATA: dataDir, N8N_MASAUSTU_PORT: '0', N8N_MASAUSTU_NO_TRAY: '1', N8N_MASAUSTU_OPEN_LOG: openLog } });
const page = await app.firstWindow();
const errors = [];
const external = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('request', (r) => { if (/^https?:/.test(r.url())) external.push(r.url()); });
await page.waitForSelector('[data-test-id=app-shell]');
const db = () => new DatabaseSync(path.join(dataDir, 'n8n-masaustu.db'), { readOnly: true });
const count = (sql) => { const d = db(); try { return d.prepare(sql).get().n; } finally { d.close(); } };
const opened = async () => (existsSync(openLog) ? (await readFile(openLog, 'utf8')).split('\n').filter(Boolean) : []);
const text = (sel) => page.locator(sel).innerText();
const rows = () => page.locator('[data-test-id=subs-row]');
const rowOf = (id) => page.locator(`[data-test-id=subs-row][data-sub-id="${id}"]`);

// ---------- 1) Boş durum ve bağlantı bekliyor ----------
await page.locator('[data-test-id=main-sidebar-subscriptions]').click();
await page.waitForSelector('[data-test-id=subs-empty]');
check('boş durum: abonelik yok, satır yok, sahte veri yok', (await rows().count()) === 0 && count('SELECT COUNT(*) AS n FROM payment_evidence') === 0 && (await text('[data-test-id=subs-empty]')).includes('Henüz abonelik yok'));
check('boş durum: toplam "—", "Henüz ödeme kanıtı yok"', (await text('[data-test-id=subs-total]')).includes('—') && (await text('[data-test-id=subs-total]')).includes('Henüz ödeme kanıtı yok'));
const src = async (k) => page.locator(`[data-test-id=subs-sources] [data-source=${k}] summary`).innerText();
check('Gmail: Bağlanması bekleniyor', (await src('gmail')).includes('Bağlanması bekleniyor'));
check('Google Drive: Bağlanması bekleniyor', (await src('drive')).includes('Bağlanması bekleniyor'));
check('Google Play: Gmail makbuzları üzerinden (genel API yok)', (await src('googlePlay')).includes('Gmail makbuzları üzerinden'));
await page.locator('[data-test-id=subs-sources] [data-source=googlePlay] summary').click();
check('Google Play kurulum yönergesi: genel API olmadığı açıkça yazılı', (await page.locator('[data-test-id=subs-sources] [data-source=googlePlay]').innerText()).includes('genel bir API yok'));
await sleep(450); await page.screenshot({ path: path.join(out,'subs-01-bos.png') });

// Gerçek dış entegrasyon: kasada Google kimlik bilgisi türü yok (bu sürümde OAuth yok) → atlanır.
const creds = await page.evaluate(() => window.n8n.credentials.list());
const googleCred = creds.find((c) => /google|gmail|drive/i.test(c.type));
if (!googleCred) console.log('- ATLANDI: gerçek Gmail/Drive/Google Play entegrasyonu — bu sürümde Google OAuth kimlik bilgisi türü yok; kanıtlar yalnız yerel içe aktarmayla (test makbuzları) doğrulandı');

// ---------- 2) Yerel içe aktarma (dosya diyaloğu test makbuzlarıyla yanıtlanır) ----------
await app.evaluate(({ dialog }, fp) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: fp }); }, fixturePaths);
await page.locator('[data-test-id=subs-band] [data-test-id=subs-import]').click();
await page.waitForSelector('[data-test-id=subs-toast]');
const toast1 = await text('[data-test-id=subs-toast]');
check('içe aktarma özeti: 9 kanıt, 1 tekrar ayıklandı, 1 ileti atlandı', /9 kanıt eklendi/.test(toast1) && /1 tekrar ayıklandı/.test(toast1) && /1 ileti atlandı/.test(toast1), toast1.split('\n')[0]);
check('SQLite: 9 kanıt (aynı Message-ID tek)', count('SELECT COUNT(*) AS n FROM payment_evidence') === 9);
await page.waitForFunction(() => document.querySelectorAll('[data-test-id=subs-row]').length === 6);
check('6 abonelik listelenir (Netflix kopyası + Drive PDF tekrar ayıklandı)', (await rows().count()) === 6);
const status = async (id) => rowOf(id).locator('[data-test-id=subs-status]').innerText();
check('durumlar: Claude başarısız, Spotify/Netflix/Duolingo yaklaşan, Acme doğrulama bekliyor, GitHub aktif',
  (await status('claude')) === 'Başarısız' && (await status('spotify')) === 'Yaklaşan' && (await status('netflix')) === 'Yaklaşan' && (await status('play:duolingo-super-duolingo')) === 'Yaklaşan'
  && (await status('x:acme-cloud')) === 'Doğrulama bekliyor' && (await status('github')) === 'Aktif');
const total = await text('[data-test-id=subs-total]');
check('aylık eşdeğer para birimi başına: ₺409,98 (Netflix + Duolingo) ve $35,99 (Spotify + GitHub/12 + Claude)', total.includes('409,98') && total.includes('35,99'), total.replace(/\n/g, ' | '));
const strip = await text('[data-test-id=subs-upcoming]');
check('yaklaşan bandı: Spotify (2 gün), Netflix, Duolingo; 1 başarısız ödeme', /2 gün\s*Spotify/.test(strip) && strip.includes('Netflix') && strip.includes('Duolingo') && strip.includes('1 başarısız ödeme'), strip.replace(/\n/g, ' '));
await sleep(450); await page.screenshot({ path: path.join(out,'subs-02-liste.png') });

await page.locator('[data-test-id=subs-band] [data-test-id=subs-import]').click();
await page.waitForFunction(() => /zaten vardı/.test(document.querySelector('[data-test-id=subs-toast]')?.textContent ?? ''));
check('aynı dosyalar yeniden içe aktarılınca eklenmez (idempotent)', count('SELECT COUNT(*) AS n FROM payment_evidence') === 9 && /0 kanıt eklendi · 9 zaten vardı/.test(await text('[data-test-id=subs-toast]')));

// ---------- 3) Arama ve süzgeçler ----------
await page.fill('[data-test-id=subs-search]', 'spot');
check('arama "spot" → yalnız Spotify', (await rows().count()) === 1 && (await rows().first().getAttribute('data-sub-id')) === 'spotify');
await page.fill('[data-test-id=subs-search]', 'google play');
check('arama "google play" → Play üzerinden faturalanan Duolingo', (await rows().count()) === 1 && (await rows().first().getAttribute('data-sub-id')) === 'play:duolingo-super-duolingo');
await page.fill('[data-test-id=subs-search]', 'yokböyleservis');
check('eşleşme yoksa açık ileti', await page.locator('[data-test-id=subs-no-results]').isVisible());
await page.fill('[data-test-id=subs-search]', '');
await page.locator('[data-filter=failed]').click();
check('süzgeç Başarısız → Claude', (await rows().count()) === 1 && (await rows().first().getAttribute('data-sub-id')) === 'claude');
await page.locator('[data-filter=needs_review]').click();
check('süzgeç Doğrulama bekliyor → Acme', (await rows().count()) === 1 && (await rows().first().getAttribute('data-sub-id')) === 'x:acme-cloud');
await page.locator('[data-filter=all]').click();
await page.selectOption('[data-test-id=subs-category]', 'Müzik');
check('kategori Müzik → Spotify', (await rows().count()) === 1 && (await rows().first().getAttribute('data-sub-id')) === 'spotify');
await page.selectOption('[data-test-id=subs-category]', '');

// ---------- 4) Detay: kaynaklar, ödeme geçmişi, tekrar şeffaflığı ----------
await rowOf('netflix').click();
await page.waitForSelector('[data-test-id=subs-detail]');
const detail = await text('[data-test-id=subs-detail]');
check('detay: Netflix, sonraki yenileme, güven, iptal bölümü', detail.includes('Netflix') && detail.includes('Sonraki yenileme') && detail.includes(at(8).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })) && detail.includes('İptal akışını aç'));
await page.waitForFunction(() => document.querySelectorAll('[data-test-id=subs-history] li').length > 0);
check('ödeme geçmişi tekil: 2 ödeme', (await page.locator('[data-test-id=subs-history] li').count()) === 2);
const srcList = await text('[data-test-id=subs-sources-list]');
check('kaynaklar: Gmail (Message-ID) + Google Drive PDF "kopyası (tekrar ayıklandı)" + doğrulama gerekçesi', srcList.includes('Gmail') && srcList.includes('Message-ID: nf2@e2e.test') && srcList.includes('Google Drive') && srcList.includes('tekrar ayıklandı') && srcList.includes('PDF/dosya metni okunamadı'));
await sleep(450); await page.screenshot({ path: path.join(out,'subs-03-detay.png') });

// ---------- 5) İptal akışı: onay, vazgeç, resmi sayfa ----------
await page.locator('[data-test-id=subs-cancel-flow]').click();
await page.waitForSelector('[data-test-id=subs-cancel-confirm]');
const modal = await text('[data-test-id=subs-cancel-confirm]');
check('onay: resmi alan adı www.netflix.com, "iptal etmez", "son onayı … siz"', (await text('[data-test-id=subs-cancel-host]')) === 'www.netflix.com' && modal.includes('iptal etmez') && modal.includes('Son onayı sağlayıcının sitesinde siz verirsiniz'));
check('onayda varsayılan odak "Vazgeç"', await page.evaluate(() => document.activeElement?.getAttribute('data-test-id') === 'subs-cancel-dismiss'));
await sleep(450); await page.screenshot({ path: path.join(out,'subs-04-iptal-onay.png') });
await page.locator('[data-test-id=subs-cancel-dismiss]').click();
await page.waitForSelector('[data-test-id=subs-cancel-confirm]', { state: 'detached' });
check('Vazgeç → hiçbir sayfa açılmaz', (await opened()).length === 0);
await page.locator('[data-test-id=subs-cancel-flow]').click();
await page.locator('[data-test-id=subs-cancel-open]').click();
await page.waitForFunction(() => /Resmi sayfa tarayıcıda açıldı/.test(document.querySelector('[data-test-id=subs-toast]')?.textContent ?? ''));
check('Resmi sayfayı aç → yalnız katalogdaki https://www.netflix.com/cancelplan', JSON.stringify(await opened()) === JSON.stringify(['https://www.netflix.com/cancelplan']));
await page.locator('[data-test-id=subs-sources-list] .link-btn').first().click();
await sleep(300);
const gmailLink = (await opened())[1] ?? '';
check('kaynak bağlantısı Gmail aramasına (rfc822msgid) gider', gmailLink.startsWith('https://mail.google.com/mail/u/0/#search/rfc822msgid'), gmailLink);

await rowOf('spotify').click();
await page.locator('[data-test-id=subs-cancel-flow]').click();
check('Spotify: e-postadaki iptal bağlantısı (spotify-cancel.example) değil, resmi www.spotify.com', (await text('[data-test-id=subs-cancel-host]')) === 'www.spotify.com');
await page.locator('[data-test-id=subs-cancel-dismiss]').click();
await rowOf('play:duolingo-super-duolingo').click();
await page.locator('[data-test-id=subs-cancel-flow]').click();
check('Google Play aboneliği: iptal yolu play.google.com abonelikleri', (await text('[data-test-id=subs-cancel-host]')) === 'play.google.com');
await page.keyboard.press('Escape');
await page.waitForSelector('[data-test-id=subs-cancel-confirm]', { state: 'detached' });
await rowOf('x:acme-cloud').click();
check('tanınmayan sağlayıcı: iptal düğmesi pasif + "doğrulanmış resmi bağlantı yok"', await page.locator('[data-test-id=subs-cancel-flow]').isDisabled() && await page.locator('[data-test-id=subs-no-official]').isVisible());
check('Acme detayında doğrulama gerekçeleri', (await text('[data-test-id=subs-review]')).includes('Birden çok tutar'));
const bogus = await page.evaluate(() => window.n8n.subscriptions.openManagement('x:acme-cloud'));
const bogus2 = await page.evaluate(() => window.n8n.subscriptions.openManagement('javascript:alert(1)'));
check('IPC: resmi bağlantısı olmayan/var olmayan abonelik açılmaz', !bogus.ok && !bogus2.ok && (await opened()).length === 2);

// ---------- 6) Dar pencere + koyu tema ----------
await page.keyboard.press('Escape'); // masaüstü detay paneli kapanır
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(760, 720));
await sleep(400);
await rowOf('netflix').click();
await sleep(400);
const narrow = await page.evaluate(() => {
  const s = document.querySelector('.subs-scroll'); const d = document.querySelector('[data-test-id=subs-detail]');
  return { overflow: document.documentElement.scrollWidth > window.innerWidth || s.scrollWidth > s.clientWidth + 1, sheet: getComputedStyle(d).position, scrim: !!document.querySelector('.sheet-scrim') && getComputedStyle(document.querySelector('.sheet-scrim')).display !== 'none' };
});
check('dar pencere (760 px): yatay taşma yok, detay sayfa + scrim', !narrow.overflow && narrow.sheet === 'absolute' && narrow.scrim, JSON.stringify(narrow));
await sleep(450); await page.screenshot({ path: path.join(out,'subs-05-dar.png') });
await page.keyboard.press('Escape');
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 900));
await page.evaluate(() => document.body.setAttribute('data-theme', 'dark'));
await sleep(300);
const darkBg = await page.evaluate(() => getComputedStyle(document.querySelector('.subs')).backgroundColor);
check('koyu tema: zemin siyah, bant ayrışır', darkBg === 'rgb(0, 0, 0)', darkBg);
await sleep(450); await page.screenshot({ path: path.join(out,'subs-06-koyu.png') });
await page.evaluate(() => document.body.removeAttribute('data-theme'));

// ---------- 7) Şablonlar: Ödeme raporu + Abonelik takibi ----------
const tpl = async (f) => JSON.parse(await readFile(path.join(root, 'templates', f), 'utf8'));
const mk = (t) => page.evaluate(async (t) => (await window.n8n.workflows.create({ name: t.name, nodes: t.nodes, connections: t.connections, settings: t.settings, pinData: {} })).id, t);
const run = (id, t) => page.evaluate(async ({ id, t }) => (await window.n8n.executions.run({ workflowId: id, workflow: { name: t.name, nodes: t.nodes, connections: t.connections, settings: t.settings, pinData: {} } })).result, { id, t });
const pr = await tpl('payment-report.json');
const prId = await mk(pr);
const r1 = await run(prId, pr);
const rep = r1.runData['Payment Report']?.[0]?.data?.main?.[0]?.[0]?.json;
check('Ödeme raporu şablonu çalışır: TRY/USD toplamları, eksik kaynaklar, Telegram düğümü kapalı (geçiş)', r1.status === 'success' && rep?.totals?.some((x) => x.currency === 'TRY' && x.monthlyEquivalent === 409.98) && rep?.missingSources?.length === 3 && r1.runData["Telegram'a gönder"]?.[0]?.data?.main?.[0]?.[0]?.json?.text === rep.text, r1.error?.message ?? '');
check('rapor metni Türkçe ve bağlantı bekliyor notlu', /Ödeme raporu — \d{4}-\d{2}/.test(rep?.text ?? '') && rep.text.includes('Bağlanması bekleniyor: Gmail, Google Drive, Google Play'));
const pub = await page.evaluate((id) => window.n8n.workflows.publish(id), prId);
const { production } = await page.evaluate(() => window.n8n.triggers.urls('GET', 'odeme-raporu'));
const wh = pub.ok && production ? await fetch(production, { signal: AbortSignal.timeout(20000) }).then(async (r) => ({ status: r.status, json: await r.json() })) : null;
check('Webhook için GET /webhook/odeme-raporu → rapor JSON', wh?.status === 200 && typeof wh.json?.text === 'string' && wh.json.text.startsWith('💳 Ödeme raporu'), pub.ok ? `HTTP ${wh?.status}` : pub.message);
await page.evaluate((id) => window.n8n.workflows.unpublish(id), prId);

const tr = await tpl('subscription-tracker.json');
const trId = await mk(tr);
const t1 = await run(trId, tr);
const alerts = (t1.runData['Subscription Tracker']?.[0]?.data?.main?.[0] ?? []).map((i) => i.json);
check('Abonelik takibi: ilk çalıştırma temel çizgi; yaklaşan Spotify (≤3 gün) + başarısız Claude uyarısı', t1.status === 'success' && alerts.map((a) => a.key.split(':').slice(0, 2).join(':')).sort().join(',') === 'failed:claude,upcoming:spotify', alerts.map((a) => a.key).join(', ') || t1.error?.message);
check('uyarı metinleri Türkçe, resmi yönetim bağlantılı', alerts.some((a) => /Spotify 2 gün sonra yenileniyor/.test(a.text)) && alerts.some((a) => a.text.includes('ödemesi başarısız') && a.text.includes('https://claude.ai/settings/billing')));
const t2 = await run(trId, tr);
check('ikinci çalıştırma: aynı uyarılar tekrarlanmaz', t2.status === 'success' && (t2.runData['Subscription Tracker']?.[0]?.data?.main?.[0] ?? []).length === 0);
// Yeni abonelik sonradan belirir → "yeni" uyarısı.
const newFile = path.join(fx, 'dropbox.eml');
await writeFile(newFile, eml({ from: 'Dropbox <no-reply@dropbox.com>', subject: 'Dropbox makbuzunuz', date: at(-1), id: 'db1', body: 'Dropbox Plus (yıllık)\nToplam: €119,88' }), 'utf8');
await app.evaluate(({ dialog }, fp) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: fp }); }, [newFile]);
await page.locator('[data-test-id=subs-band] [data-test-id=subs-import]').click();
await page.waitForFunction(() => /1 kanıt eklendi/.test(document.querySelector('[data-test-id=subs-toast]')?.textContent ?? ''));
const t3 = await run(trId, tr);
const a3 = (t3.runData['Subscription Tracker']?.[0]?.data?.main?.[0] ?? []).map((i) => i.json);
check('yeni abonelik algılanır: Dropbox (EUR, yıllık)', a3.length === 1 && a3[0].key === 'new:dropbox' && /Yeni abonelik algılandı: Dropbox/.test(a3[0].text), a3.map((a) => a.key).join(','));
check('SQLite: görülen abonelik ve bildirilen uyarılar kalıcı', count('SELECT COUNT(*) AS n FROM subscription_seen') === 7 && count('SELECT COUNT(*) AS n FROM subscription_alerts') === 3);

// ---------- 8) Genel ----------
check('arayüz hiçbir dış adrese istek göndermedi', external.length === 0, external.slice(0, 3).join(', '));
check('konsol hatası yok', errors.length === 0, errors.slice(0, 3).join(' | '));

await app.close();
// Yeniden başlatınca veriler kalır.
const app2 = await electron.launch({ args: [root], cwd: root, env: { ...process.env, N8N_MASAUSTU_DATA: dataDir, N8N_MASAUSTU_PORT: '0', N8N_MASAUSTU_NO_TRAY: '1', N8N_MASAUSTU_OPEN_LOG: openLog } });
const p2 = await app2.firstWindow();
await p2.waitForSelector('[data-test-id=app-shell]');
await p2.evaluate(() => { location.hash = '#/subscriptions'; });
await p2.waitForFunction(() => document.querySelectorAll('[data-test-id=subs-row]').length === 7);
check('yeniden başlatınca 7 abonelik kalır', true);
await app2.close();
await rm(dataDir, { recursive: true, force: true });
await rm(fx, { recursive: true, force: true });

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} geçti`);
process.exit(passed === results.length ? 0 : 1);
