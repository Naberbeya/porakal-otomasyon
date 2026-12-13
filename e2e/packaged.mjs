// Paketlenmiş uygulama duman testi: ~/Desktop/Uygulamalar/Porakal Otomasyon.app açılır, iş akışı çalışır (Code + HTML + Markdown), yeniden başlatınca veri kalır.
import { _electron as electron } from 'playwright';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import os from 'node:os';

const exe = process.argv[2] ?? path.join(os.homedir(), 'Desktop', 'Porakal Otomasyon.app', 'Contents', 'MacOS', 'Porakal Otomasyon');
const dataDir = await mkdtemp(path.join(tmpdir(), 'n8nmasaustu-pkg-'));
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`); };
const launch = () => electron.launch({ executablePath: exe, env: { ...process.env, N8N_MASAUSTU_DATA: dataDir, N8N_MASAUSTU_PORT: '0', N8N_MASAUSTU_NO_TRAY: '1' } });
const B = 'n8n-nodes-base.';
const n = (id, name, type, parameters, x) => ({ id, name, type: B + type, typeVersion: 1, position: [x, 0], parameters });

let app = await launch();
let page = await app.firstWindow();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.waitForSelector('[data-test-id=app-shell]');
check('paketlenmiş uygulama açılır, boş başlar (sahte veri yok)', (await page.evaluate(() => window.n8n.workflows.list())).length === 0);
const nodes = [
  n('1', 'Trigger', 'manualTrigger', {}, 0),
  n('2', 'Code', 'code', { mode: 'runOnceForAllItems', language: 'javaScript', jsCode: 'return [{ json: { html: "<ul><li>bir</li><li>iki</li></ul>", md: "# Başlık" } }];' }, 224),
  n('3', 'HTML', 'html', { sourceData: 'json', dataPropertyName: 'html', extractionValues: { values: [{ key: 'maddeler', cssSelector: 'li', returnValue: 'text', returnArray: true }] }, options: {} }, 448),
  n('4', 'Markdown', 'markdown', { mode: 'markdownToHtml', markdown: '# Selam', destinationKey: 'data' }, 672),
];
const c = (a, b) => ({ [a]: { main: [[{ node: b, type: 'main', index: 0 }]] } });
const wf = await page.evaluate(async (a) => await window.n8n.workflows.create(a), { name: 'Paket testi', nodes, connections: { ...c('Trigger', 'Code'), ...c('Code', 'HTML'), ...c('HTML', 'Markdown') }, settings: { executionOrder: 'v1' } });
const r = await page.evaluate(async (w) => (await window.n8n.executions.run({ workflowId: w.id, workflow: { name: w.name, nodes: w.nodes, connections: w.connections, settings: w.settings, pinData: {} } })).result, wf);
const j = (name) => r.runData[name]?.at(-1)?.data.main[0]?.[0]?.json;
check('iş akışı paketten çalışır: Code → HTML (cheerio) → Markdown', r.status === 'success' && JSON.stringify(j('HTML').maddeler) === '["bir","iki"]' && j('Markdown').data === '<h1>Selam</h1>', r.error?.message ?? '');
const cred = await page.evaluate(async () => { const id = await window.n8n.credentials.create('Paket', 'httpBearerAuth', { token: 'gizli' }); const got = await window.n8n.credentials.get(id); return { id, token: got.data.token }; });
check('kimlik bilgisi kasası (safeStorage) paketten çalışır; değer maskeli döner', cred.token !== 'gizli');
await app.close();

app = await launch();
page = await app.firstWindow();
await page.waitForSelector('[data-test-id=app-shell]');
const after = await page.evaluate(async () => ({ wfs: (await window.n8n.workflows.list()).map((w) => w.name), execs: (await window.n8n.executions.list()).length, creds: (await window.n8n.credentials.list()).length }));
check('yeniden başlatınca iş akışı, çalıştırma kaydı ve kimlik bilgisi kalır', after.wfs[0] === 'Paket testi' && after.execs === 1 && after.creds === 1, JSON.stringify(after));
check('konsol hatası yok', errors.length === 0, errors.join(' | '));
await app.close();
await rm(dataDir, { recursive: true, force: true });
const bad = results.filter((x) => !x).length;
console.log(`\n${results.length - bad}/${results.length} geçti`);
process.exit(bad ? 1 : 0);
