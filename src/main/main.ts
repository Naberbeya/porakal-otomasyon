import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, shell, nativeTheme, Tray } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import fs from 'node:fs';
import { connectGoogle } from './oauth';
import path from 'node:path';
import { Store } from '../store/db';
import type { AppSettings, NodeProgress, WorkflowRecord } from '../shared/types';

let win: BrowserWindow | null = null;
import { Runner } from './runner';
import { TriggerManager } from './triggers';
import { Vault } from './vault';
import { previewExpression, type PreviewRequest } from '../engine/preview';
import type { RunRequest } from '../shared/types';
import { Assistant } from './assistant';
import { registerSubscriptionIpc } from './subscriptions';
let runner: Runner;
let triggers: TriggerManager;
let vault: Vault;
let assistant: Assistant;
let tray: Tray | null = null;
let store: Store;

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 760,
    minHeight: 520,
    title: 'Porakal Otomasyon',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 16 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1a1a1a' : '#fafafa',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.loadFile(path.join(__dirname, '../dist/index.html'));
  win.once('ready-to-show', () => win?.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:')) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

function buildMenu() {
  const send = (cmd: string) => () => win?.webContents.send('menu', cmd);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu', label: 'Porakal Otomasyon' },
    {
      label: 'Dosya',
      submenu: [
        { label: 'Yeni İş Akışı', click: send('new-workflow'), accelerator: 'CmdOrCtrl+Alt+N' },
        { type: 'separator' },
        { role: 'close', label: 'Pencereyi Kapat' },
      ],
    },
    { role: 'editMenu', label: 'Düzen' },
    {
      label: 'Görünüm',
      submenu: [
        { label: 'Komut Paleti', click: send('command-palette'), accelerator: 'CmdOrCtrl+K' },
        { label: 'Kenar Çubuğunu Aç/Kapa', click: send('toggle-sidebar'), accelerator: 'CmdOrCtrl+B' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Tam Ekran' },
        { role: 'toggleDevTools', label: 'Geliştirici Araçları' },
      ],
    },
    { role: 'windowMenu', label: 'Pencere' },
  ]));
}

// ---- Menü çubuğu simgesi: pencere kapalıyken de yayınlı iş akışları çalışır ----
function trayIcon() {
  // 32x32 şablon simge (siyah + alfa): üç düğümü birleştiren çizgi. macOS rengi temaya göre kendisi verir.
  const W = 32, buf = Buffer.alloc(W * W * 4);
  const dot = (cx: number, cy: number, r: number, x: number, y: number) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const on = dot(5, 16, 4.2, x, y) || dot(16, 16, 4.2, x, y) || dot(27, 16, 4.2, x, y) || (y >= 15 && y <= 17 && x >= 5 && x <= 27);
    const o = (y * W + x) * 4; buf[o + 3] = on ? 255 : 0;
  }
  const img = nativeImage.createFromBitmap(buf, { width: W, height: W, scaleFactor: 2 });
  img.setTemplateImage(true);
  return img;
}
function showWindow() { if (!win || win.isDestroyed()) createWindow(); else { win.show(); win.focus(); } }
function createTray() {
  if (process.env.N8N_MASAUSTU_NO_TRAY) return;
  tray = new Tray(trayIcon());
  tray.on('click', showWindow);
  refreshTray();
}
function refreshTray() {
  if (!tray) return;
  const info = triggers?.info();
  const n = store ? store.listPublished().length : 0;
  tray.setToolTip(`Porakal Otomasyon — ${n} yayınlı iş akışı`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Porakal Otomasyon’u Aç', click: showWindow },
    { type: 'separator' },
    { label: `${n} yayınlı iş akışı`, enabled: false },
    { label: info ? `${info.schedules} zamanlayıcı · ${info.webhooks} webhook${info.port ? ` · :${info.port}` : ''}` : '—', enabled: false },
    ...(info?.issues.length ? [{ label: `${info.issues.length} uyarı (ayrıntı Executions)`, enabled: false }] : []),
    { type: 'separator' },
    { label: 'Çık', role: 'quit' },
  ]));
}

const JSON_FILTER = [{ name: 'JSON', extensions: ['json'] }];

function registerIpc() {
  ipcMain.handle('clipboard:read', () => clipboard.readText());
  ipcMain.handle('clipboard:write', (_e, text: string) => { clipboard.writeText(String(text)); });
  ipcMain.handle('files:save-json', async (_e, suggested: string, text: string) => {
    const r = await dialog.showSaveDialog(win!, { defaultPath: suggested, filters: JSON_FILTER });
    if (r.canceled || !r.filePath) return null;
    await writeFile(r.filePath, text, 'utf8');
    return r.filePath;
  });
  ipcMain.handle('files:save-binary', async (_e, suggested: string, base64: string) => {
    const r = await dialog.showSaveDialog(win!, { defaultPath: path.basename(String(suggested)) });
    if (r.canceled || !r.filePath) return null;
    await writeFile(r.filePath, Buffer.from(String(base64), 'base64'));
    return r.filePath;
  });
  ipcMain.handle('files:open-json', async () => {
    const r = await dialog.showOpenDialog(win!, { properties: ['openFile'], filters: JSON_FILTER });
    if (r.canceled || !r.filePaths[0]) return null;
    return { path: r.filePaths[0], text: await readFile(r.filePaths[0], 'utf8') };
  });
  ipcMain.handle('workflows:list', () => store.listWorkflows());
  ipcMain.handle('workflows:get', (_e, id: string) => store.getWorkflow(id));
  ipcMain.handle('workflows:create', (_e, input?: Partial<WorkflowRecord>) => store.createWorkflow(input));
  ipcMain.handle('workflows:update', async (_e, id: string, patch: Partial<WorkflowRecord>) => {
    const w = store.updateWorkflow(id, patch);
    if (patch.isArchived) { store.unpublishWorkflow(id); await triggers.sync(); refreshTray(); }
    return w;
  });
  ipcMain.handle('workflows:publish', async (_e, id: string): Promise<{ ok: true; workflow: WorkflowRecord } | { ok: false; message: string }> => {
    const w = store.getWorkflow(id);
    if (!w || w.isArchived) return { ok: false, message: 'Workflow not found' };
    const problems = triggers.validate({ workflowId: id, name: w.name, nodes: w.nodes });
    if (problems.length) return { ok: false, message: problems.map((p) => p.message).join('\n') };
    store.publishWorkflow(id);
    await triggers.sync(); refreshTray();
    return { ok: true, workflow: store.getWorkflow(id)! };
  });
  ipcMain.handle('workflows:unpublish', async (_e, id: string) => {
    store.unpublishWorkflow(id);
    await triggers.sync(); refreshTray();
    return store.getWorkflow(id);
  });
  ipcMain.handle('triggers:info', () => triggers.info());
  ipcMain.handle('triggers:urls', async (_e, method: string, p: string) => {
    if (!triggers.port) { try { await triggers.sync(); await triggers.listenTestPort(); } catch { /* port açılamazsa url null kalır */ } }
    return triggers.urls(method, p);
  });
  ipcMain.handle('triggers:listen-test', (_e, req: RunRequest, node: string) => triggers.listenTest(req, node));
  ipcMain.handle('triggers:stop-listen', () => triggers.stopListening());
  ipcMain.handle('triggers:listening', () => triggers.listening());
  ipcMain.handle('workflows:delete', (_e, id: string) => store.deleteWorkflow(id));
  ipcMain.handle('executions:run', async (_e, req: RunRequest) => {
    const { executionId, result } = await runner.run(req, 'manual');
    return { executionId, result };
  });
  ipcMain.handle('executions:chat', async (_e, req: RunRequest, node: string, sessionId: string, text: string) => {
    const { executionId, result } = await runner.run(req, 'chat', [{ json: { sessionId, action: 'sendMessage', chatInput: text } }], [node]);
    return { executionId, result };
  });
  ipcMain.handle('assistant:send', (_e, chatId: string, text: string) => assistant.send(String(chatId), String(text)));
  ipcMain.handle('assistant:cancel', (_e, chatId: string) => assistant.cancel(String(chatId)));
  ipcMain.handle('assistant:chats', () => store.listChats());
  ipcMain.handle('assistant:chat', (_e, id: string) => store.getChat(String(id)));
  ipcMain.handle('learning:list', (_e, limit?: number) => store.listLearning(Math.min(Math.max(Number(limit) || 50, 1), 500)));
  ipcMain.handle('assistant:delete-chat', (_e, id: string) => { store.deleteChat(String(id)); });
  ipcMain.handle('assistant:models', async () => { try { return { ok: true as const, models: await assistant.listModels() }; } catch (e) { return { ok: false as const, message: (e as Error).message }; } });
  ipcMain.handle('expression:preview', (_e, req: PreviewRequest) => previewExpression({ ...req, vars: store.variablesMap() }));
  ipcMain.handle('executions:cancel', (_e, id: number) => runner.cancel(id));
  ipcMain.handle('executions:list', (_e, filter?: { workflowId?: string; status?: string; limit?: number }) => store.listExecutions(filter));
  ipcMain.handle('executions:get', (_e, id: number) => store.getExecution(id));
  ipcMain.handle('executions:delete', (_e, ids: number[]) => { store.deleteExecutions(ids); });
  ipcMain.handle('credentials:list', () => vault.list());
  ipcMain.handle('credentials:get', (_e, id: string) => vault.getForEdit(id));
  ipcMain.handle('credentials:create', (_e, name: string, type: string, data: Record<string, string>) => vault.create(name, type, data));
  ipcMain.handle('credentials:update', (_e, id: string, name: string, data: Record<string, string>) => { vault.update(id, name, data); });
  ipcMain.handle('credentials:delete', (_e, id: string) => vault.remove(id));
  ipcMain.handle('credentials:available', () => vault.available());
  // Google ile giriş: sistem tarayıcısı açılır (testlerde adres bir dosyaya yazılır), belirteçler kasaya girer.
  ipcMain.handle('credentials:oauth-connect', async (_e, id: string) => {
    await connectGoogle(vault, id, async (url) => {
      const file = process.env.N8N_MASAUSTU_OAUTH_URL_FILE;
      if (file) await fs.promises.writeFile(file, url); else await shell.openExternal(url);
    });
    return vault.getForEdit(id)?.connected ?? false;
  });
  ipcMain.handle('variables:list', () => store.listVariables());
  ipcMain.handle('variables:create', (_e, key: string, value: string) => store.createVariable(key, value));
  ipcMain.handle('variables:update', (_e, id: string, key: string, value: string) => store.updateVariable(id, key, value));
  ipcMain.handle('variables:delete', (_e, id: string) => store.deleteVariable(id));
  ipcMain.handle('stats:overview', () => store.overviewStats());
  ipcMain.handle('settings:get', () => store.getSettings());
  ipcMain.handle('settings:set', (_e, key: keyof AppSettings, value: AppSettings[keyof AppSettings]) => {
    store.setSetting(key, value as never);
    return store.getSettings();
  });
}

/** Ad "N8N Masaüstü"nden "Porakal Otomasyon"a değişti: eski kullanıcı verisi varsa ve yenisi yoksa kopyalanır (eski klasör silinmez). */
function migrateLegacyData(dataDir: string) {
  const dbFile = path.join(dataDir, 'n8n-masaustu.db');
  if (fs.existsSync(dbFile)) return;
  for (const name of ['N8N Masaüstü', 'N8N Masaustu']) {
    const old = path.join(app.getPath('appData'), name);
    if (!fs.existsSync(path.join(old, 'n8n-masaustu.db'))) continue;
    fs.mkdirSync(dataDir, { recursive: true });
    fs.cpSync(old, dataDir, { recursive: true });
    return;
  }
}

app.whenReady().then(() => {
  // E2E testleri izole bir veri klasörü verebilir; aksi hâlde kullanıcı verisi klasörü kullanılır.
  const dataDir = process.env.N8N_MASAUSTU_DATA ?? app.getPath('userData');
  if (!process.env.N8N_MASAUSTU_DATA) migrateLegacyData(dataDir);
  store = new Store(path.join(dataDir, 'n8n-masaustu.db'));
  store.closeStaleExecutions();
  vault = new Vault(store);
  assistant = new Assistant(store, vault, (e) => win?.webContents.send('assistant:event', e));
  runner = new Runner(store, (p: NodeProgress) => win?.webContents.send('execution:progress', p), vault);
  triggers = new TriggerManager(store, runner, Number(process.env.N8N_MASAUSTU_PORT ?? 5678), vault);
  triggers.onActivity = (e) => { win?.webContents.send('triggers:activity', e); refreshTray(); };
  registerIpc();
  registerSubscriptionIpc(ipcMain, store, () => win);
  buildMenu();
  createWindow();
  createTray();
  void triggers.start().then(refreshTray).catch((e) => console.error('Tetikleyiciler başlatılamadı:', e));
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin' && !triggers?.hasActive()) app.quit(); });
app.on('before-quit', () => { runner?.cancelAll(); void triggers?.stop(); tray?.destroy(); store?.close(); });
