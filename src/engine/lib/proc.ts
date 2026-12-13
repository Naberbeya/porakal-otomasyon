// Yerel araç çalıştırma (yt-dlp, ffmpeg, git, mlx_whisper): kabuk YOK — argümanlar dizi olarak verilir, URL hiçbir zaman
// komut dizesine eklenmez. Zaman aşımı, iptal (AbortSignal) ve çıktı sınırı vardır.
import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface ToolResult { code: number; stdout: string; stderr: string }
export interface ToolOptions { timeoutMs: number; signal?: AbortSignal; cwd?: string; env?: Record<string, string>; maxOutput?: number }

export class ToolError extends Error {
  constructor(message: string, public result?: ToolResult, public reason: 'exit' | 'timeout' | 'canceled' | 'spawn' = 'exit') { super(message); this.name = 'ToolError'; }
}

/** Finder'dan açılan uygulamada PATH kısadır; Homebrew ve ~/.local/bin de aranır. */
export function findTool(name: string, extraDirs: string[] = []): string | null {
  const dirs = [...extraDirs, ...(process.env.PATH ?? '').split(path.delimiter), path.join(os.homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'];
  for (const d of dirs) {
    if (!d) continue;
    const p = path.join(d, name);
    try { accessSync(p, constants.X_OK); return p; } catch { /* sonraki */ }
  }
  return null;
}

export function runTool(bin: string, args: string[], o: ToolOptions): Promise<ToolResult> {
  const max = o.maxOutput ?? 8 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    if (o.signal?.aborted) return reject(new ToolError(`${path.basename(bin)} was canceled`, undefined, 'canceled'));
    const env = { ...process.env, PATH: [path.dirname(bin), process.env.PATH ?? '', '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].join(path.delimiter), ...o.env };
    const child = spawn(bin, args, { cwd: o.cwd, env, shell: false, stdio: ['ignore', 'pipe', 'pipe'], detached: false });
    let out = '', err = '', done = false, reason: ToolError['reason'] | null = null;
    const cap = (s: string, add: string) => (s.length >= max ? s : s + add.slice(0, max - s.length));
    child.stdout.setEncoding('utf8').on('data', (d: string) => { out = cap(out, d); });
    child.stderr.setEncoding('utf8').on('data', (d: string) => { err = cap(err, d); });
    const kill = (why: 'timeout' | 'canceled') => { if (done) return; reason = why; child.kill('SIGTERM'); setTimeout(() => { if (!done) child.kill('SIGKILL'); }, 3000).unref(); };
    const timer = setTimeout(() => kill('timeout'), o.timeoutMs);
    const onAbort = () => kill('canceled');
    o.signal?.addEventListener('abort', onAbort, { once: true });
    const finish = () => { done = true; clearTimeout(timer); o.signal?.removeEventListener('abort', onAbort); };
    child.on('error', (e) => { finish(); reject(new ToolError(`Could not start ${path.basename(bin)}: ${e.message}`, undefined, 'spawn')); });
    child.on('close', (code) => {
      finish();
      const r = { code: code ?? -1, stdout: out, stderr: err };
      if (reason === 'timeout') return reject(new ToolError(`${path.basename(bin)} timed out after ${Math.round(o.timeoutMs / 1000)} s`, r, 'timeout'));
      if (reason === 'canceled') return reject(new ToolError(`${path.basename(bin)} was canceled`, r, 'canceled'));
      if (code !== 0) return reject(new ToolError(`${path.basename(bin)} exited with code ${code}: ${lastLines(err || out)}`, r, 'exit'));
      resolve(r);
    });
  });
}

/** Hata iletisi için son anlamlı satırlar (yt-dlp "ERROR:" satırını öne alır). */
export function lastLines(s: string, n = 3): string {
  const lines = s.split('\n').map((l) => l.trim()).filter(Boolean);
  const errs = lines.filter((l) => /^ERROR:|^fatal:|error/i.test(l));
  return (errs.length ? errs : lines).slice(-n).join(' | ').slice(0, 600);
}
