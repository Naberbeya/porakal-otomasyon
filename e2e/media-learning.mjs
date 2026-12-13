// Uçtan uca: Video/Repo Öğrenme. Gerçek araçlar ve ağ: GitHub deposu (git), README bağlantısı (web), kısa kamuya açık YouTube
// videosu (yt-dlp + altyazı + ffmpeg), yerelde `say` ile üretilmiş konuşma (yt-dlp + ffmpeg + mlx_whisper), yerel OmniRoute modeli
// (Assistant ayarları; anahtar OMNIROUTE_API_KEY dosyasından). Ağ / OmniRoute yoksa ilgili adımlar AÇIKÇA atlanır (çıkış 2).
// Anahtar değeri hiçbir zaman yazdırılmaz; yalnız çıktılarda/veritabanında geçmediği denetlenir.
import { _electron as electron } from 'playwright';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'e2e', 'out');
await mkdir(out, { recursive: true });
const results = [];
let skipped = 0;
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`); };
const skip = (name, why) => { skipped++; console.log(`- ATLANDI: ${name} — ${why}`); };

// --- Ön koşullar ---
const OMNI = (process.env.OMNIROUTE_URL ?? 'http://localhost:20128/v1').replace(/\/+$/, '');
const hermesKey = process.env.OMNIROUTE_API_KEY?.trim() || (await Promise.resolve('').catch(() => '')).trim();
const omniOk = await fetch(`${OMNI}/models`, { headers: hermesKey ? { authorization: `Bearer ${hermesKey}` } : {}, signal: AbortSignal.timeout(8000) }).then((r) => r.ok).catch(() => false);
const netOk = await fetch('https://github.com', { method: 'HEAD', signal: AbortSignal.timeout(10000) }).then(() => true).catch(() => false);
console.log(`OmniRoute: ${omniOk ? 'erişilebilir' : 'YOK'} · ağ: ${netOk ? 'var' : 'YOK'} · OmniRoute anahtarı: ${hermesKey ? 'bulundu' : 'yok'}`);
if (!omniOk) { console.log('ATLANDI: OmniRoute modeline erişilemiyor; model gerektiren tüm adımlar atlandı'); process.exit(2); }

const learningTmp = async () => (await readdir(tmpdir())).filter((n) => n.startsWith('n8n-masaustu-learning-'));
const tmpBefore = new Set(await learningTmp());

const dataDir = await mkdtemp(path.join(tmpdir(), 'n8nmasaustu-learn-'));
const app = await electron.launch({ args: [root], cwd: root, env: { ...process.env, N8N_MASAUSTU_DATA: dataDir, N8N_MASAUSTU_PORT: '0', N8N_MASAUSTU_NO_TRAY: '1' } });
const page = await app.firstWindow();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.waitForSelector('[data-test-id=app-shell]');
if (process.env.OMNIROUTE_MODEL) await page.evaluate((m) => window.n8n.settings.set('assistantModel', m), process.env.OMNIROUTE_MODEL);
const db = () => new DatabaseSync(path.join(dataDir, 'n8n-masaustu.db'), { readOnly: true });
const query = (sql, ...a) => { const d = db(); try { return d.prepare(sql).all(...a); } finally { d.close(); } };
const lastLearn = (wfId) => {
  const row = query('SELECT data FROM executions WHERE workflow_id = ? ORDER BY id DESC LIMIT 1', wfId)[0];
  const data = row ? JSON.parse(row.data) : null;
  return data?.runData?.['Media Learning']?.at(-1)?.data?.main?.[0]?.[0]?.json ?? null;
};

// --- Şablon içe aktarılır (uygulama boş açılır; şablon otomatik eklenmez) ---
check('uygulama boş açılır', (await page.evaluate(() => window.n8n.workflows.list())).length === 0);
const tpl = JSON.parse(await readFile(path.join(root, 'templates', 'media-learning.json'), 'utf8'));
const wfId = await page.evaluate(async (t) => (await window.n8n.workflows.create({ name: t.name, nodes: t.nodes, connections: t.connections, settings: t.settings, pinData: {} })).id, tpl);
await page.evaluate((id) => { location.hash = `#/workflow/${id}`; }, wfId);
await page.waitForSelector('[data-test-id=canvas-node][data-node-name="Media Learning"]');
check('Media Learning düğümü tuvalde', await page.locator('[data-test-id=canvas-node][data-node-name="Media Learning"]').count() === 1);
await page.locator('[data-test-id=canvas-node][data-node-name="Media Learning"]').dblclick();
await page.waitForSelector('[data-test-id=ndv]');
const ndvText = await page.locator('[data-test-id=ndv]').innerText();
check('NDV parametreleri: Source URL, Source Type, Language, Output Mode, Max Duration, Keep Downloaded Files',
  ['Source URL', 'Source Type', 'Language', 'Output Mode', 'Max Duration (Seconds)', 'Keep Downloaded Files'].every((t) => ndvText.includes(t)));
await page.screenshot({ path: path.join(out, 'media-learning-01-ndv.png') });
await page.keyboard.press('Escape');
await page.waitForSelector('[data-test-id=ndv]', { state: 'detached' });
await page.screenshot({ path: path.join(out, 'media-learning-02-canvas.png') });

const pub = await page.evaluate((id) => window.n8n.workflows.publish(id), wfId);
check('şablon yayınlanır (webhook + chat tetikleyici)', pub.ok === true, pub.ok ? '' : pub.message);
const { production } = await page.evaluate(() => window.n8n.triggers.urls('POST', 'ogren'));
const ask = async (url) => {
  const t = Date.now();
  const r = await fetch(production, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }), signal: AbortSignal.timeout(900_000) });
  return { status: r.status, json: await r.json().catch(() => ({})), s: Math.round((Date.now() - t) / 1000) };
};
const stepStr = (j) => (j?.steps ?? []).map((s) => `${s.step}:${s.status}`).join(' ');

// --- 1) GitHub deposu ---
if (netOk) {
  const r = await ask('https://github.com/octocat/Hello-World');
  const j = lastLearn(wfId);
  check('repo: webhook yanıtı Türkçe metin (📚 GitHub deposu)', r.status === 200 && /^📚 GitHub deposu: octocat\/Hello-World/.test(r.json.output ?? ''), `${r.s} sn, HTTP ${r.status}: ${String(r.json.output ?? JSON.stringify(r.json)).slice(0, 160)}`);
  check('repo: klon + README + ağaç, kod çalıştırılmadı, geçici klon silindi', !!j && ['repo.clone:ok', 'repo.tree:ok', 'repo.readme:ok'].every((s) => stepStr(j).includes(s)) && j.artifactsDeleted === true && /README/.test(j.sourceText), stepStr(j));
  check('repo: özet + ne öğrendim + notlar', !!j?.summary && j.learned.length > 0 && j.actionNotes.length > 0, `model ${j?.model}; ${j?.learned?.length} öğrenme, ${j?.actionNotes?.length} not`);
} else skip('GitHub deposu', 'ağ erişimi yok');

// --- 2) README / doküman bağlantısı (GitHub blob → ham dosya, web yolu) ---
if (netOk) {
  const r = await ask('https://github.com/octocat/Hello-World/blob/master/README');
  const j = lastLearn(wfId);
  check('web: README bağlantısı ham metinle okunur', r.status === 200 && j?.sourceType === 'web' && j.sourceUrl === 'https://raw.githubusercontent.com/octocat/Hello-World/master/README' && /Hello World/i.test(j.sourceText), `${r.s} sn; ${stepStr(j)}`);
} else skip('README bağlantısı', 'ağ erişimi yok');

// --- 3) Kısa kamuya açık video (YouTube "Me at the zoo", 19 sn, elle yazılmış altyazı) ---
if (netOk) {
  const r = await ask('https://www.youtube.com/watch?v=jNQXAC9IVRw');
  const j = lastLearn(wfId);
  if (j && j.steps?.some((s) => s.step === 'video.metadata' && s.status === 'error')) skip('YouTube videosu', `yt-dlp okuyamadı: ${j.steps.find((s) => s.step === 'video.metadata').detail}`);
  else {
    check('video: yt-dlp meta + altyazı + indirme + ffmpeg ses', !!j && ['video.metadata:ok', 'video.subtitles:ok', 'video.download:ok', 'video.audio:ok'].every((s) => stepStr(j).includes(s)), `${r.s} sn; ${stepStr(j)}`);
    check('video: transkript altyazıdan, başlık ve süre doğru', j?.transcript?.status === 'subtitles' && j.title === 'Me at the zoo' && j.metadata?.durationSec === 19 && /elephant/i.test(j.sourceText), JSON.stringify(j?.transcript));
    check('video: indirilen medya silindi', j?.artifactsDeleted === true && !j.artifactPath);
    check('video: yanıt metni (📚 Video)', /^📚 Video: Me at the zoo/.test(r.json.output ?? ''), String(r.json.output ?? '').slice(0, 120));
  }
} else skip('YouTube videosu', 'ağ erişimi yok');

// --- 4) Altyazısız konuşma: macOS `say` → yerel sunucu → yt-dlp → ffmpeg → mlx_whisper (çevrimdışı) ---
const mediaDir = await mkdtemp(path.join(tmpdir(), 'n8nmasaustu-say-'));
let haveSpeech = false;
try {
  execFileSync('/usr/bin/say', ['-o', path.join(mediaDir, 'speech.aiff'), 'Hello. This is a speech recognition test. The secret word is giraffe.']);
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', path.join(mediaDir, 'speech.aiff'), '-c:a', 'aac', path.join(mediaDir, 'speech.m4a')]);
  haveSpeech = existsSync(path.join(mediaDir, 'speech.m4a'));
} catch (e) { skip('konuşma tanıma', `ses dosyası üretilemedi: ${e.message}`); }
if (haveSpeech) {
  const audio = await readFile(path.join(mediaDir, 'speech.m4a'));
  const srv = http.createServer((req, res) => { if (req.url === '/speech.m4a') { res.setHeader('content-type', 'audio/mp4'); res.setHeader('content-length', audio.length); res.end(audio); } else { res.statusCode = 404; res.end(); } });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/speech.m4a`;
  const learn = tpl.nodes.find((n) => n.name === 'Media Learning');
  const nodes = [
    { id: 'm1', name: 'Start', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 0], parameters: {} },
    { ...learn, parameters: { ...learn.parameters, sourceUrl: url, options: { allowLocalNetwork: true } } },
  ];
  const connections = { Start: { main: [[{ node: 'Media Learning', type: 'main', index: 0 }]] } };
  const sttId = await page.evaluate(async (a) => (await window.n8n.workflows.create(a)).id, { name: 'STT', nodes, connections, settings: { executionOrder: 'v1' } });
  const t = Date.now();
  const { result } = await page.evaluate(async (a) => window.n8n.executions.run(a), { workflowId: sttId, workflow: { name: 'STT', nodes, connections, settings: { executionOrder: 'v1' }, pinData: {} } });
  srv.close();
  const j = result.runData['Media Learning']?.at(-1)?.data.main[0]?.[0]?.json;
  const tr = j?.steps?.find((s) => s.step === 'video.transcribe');
  if (tr?.status === 'missing') skip('konuşma tanıma', `mlx_whisper yok: ${tr.detail}`);
  else {
    check('stt: altyazı yok → mlx_whisper ile gerçek transkripsiyon', result.status === 'success' && j?.transcript?.status === 'transcribed' && /giraffe/i.test(j.sourceText), `${Math.round((Date.now() - t) / 1000)} sn; ${stepStr(j)}; ${result.error?.message ?? ''}; ${String(j?.sourceText ?? '').match(/\[transcript[^\]]*\]\n[^\n]*/)?.[0] ?? ''}`);
    check('stt: geçici klasör silindi', j?.artifactsDeleted === true);
  }
}
await rm(mediaDir, { recursive: true, force: true });

// --- 5) Güvenlik ve geçmiş ---
const bad = await ask('http://127.0.0.1:20128/v1/models');
const badErr = JSON.parse(query("SELECT data FROM executions WHERE workflow_id = ? AND status = 'error' ORDER BY id DESC LIMIT 1", wfId)[0]?.data ?? '{}').error?.message ?? '';
check('yerel ağ bağlantısı varsayılan olarak reddedilir (indirme/model çağrısı yok)', bad.status === 500 && /local network/.test(badErr), `HTTP ${bad.status}; ${badErr}`);
const hist = await page.evaluate(() => window.n8n.learning.list());
check('öğrenme geçmişi SQLite\'ta (en yeni önce, Hermes kaydı biçimli)', hist.length >= (netOk ? 2 : 0) && hist.every((h) => /^\d{4}-\d{2}-\d{2} öğrenme \(/.test(h.hermesMemory) && h.replyText.startsWith('📚')), `${hist.length} kayıt`);
if (hermesKey) {
  const dump = JSON.stringify(query('SELECT data FROM executions')) + JSON.stringify(query('SELECT * FROM learning_history'));
  check('anahtar çalıştırma verisinde ve geçmişte yok', !dump.includes(hermesKey));
}
const leftover = (await learningTmp()).filter((n) => !tmpBefore.has(n));
check('geçici indirme/klon klasörü kalmadı', leftover.length === 0, leftover.join(', '));
check('konsol hatası yok', errors.length === 0, errors.slice(0, 3).join(' | '));

await app.close();
await rm(dataDir, { recursive: true, force: true });
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} geçti${skipped ? `, ${skipped} atlandı` : ''}`);
process.exit(failed ? 1 : skipped && !results.length ? 2 : 0);
