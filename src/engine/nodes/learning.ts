// Media Learning: kullanıcının verdiği video / GitHub deposu / web bağlantısını inceleyip Türkçe özet, "ne öğrendim" ve
// uygulanabilir notlar üretir. Video: yt-dlp (meta + altyazı + ses) → ffmpeg (16 kHz mono wav + bilgi) → altyazı yoksa yerel
// mlx_whisper (çevrimdışı, önbellekteki model). Depo: git sığ + blob'suz klon, çalışma ağacı YAZILMAZ (kod diske çıkmaz, çalıştırılmaz);
// README/manifest yalnız `git show` ile okunur. Web: HTTP GET + temiz metin. Geçici klasör iş bitince silinir (keepArtifact hariç).
// Güvenlik: araçlar kabuksuz, argüman dizisiyle çalışır; URL doğrulanır; kaynak içeriği modele "güvenilmeyen veri" olarak verilir.
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { NodeOperationError, type ChatModel, type ExecCtx, type NodeImpl } from '../context';
import type { Item } from '../types';
import {
  assertSafeUrl, buildMessages, classifyUrl, clip, extractUrl, fileTree, hermesMemory, htmlToText, MANIFESTS, parseFfmpegInfo, parseLearning,
  pickSubtitle, README_RE, replyText, vttToText, type Classified, type OutputMode, type SourceType, type VideoMeta,
} from '../lib/learning';
import { findTool, runTool, ToolError } from '../lib/proc';

type StepStatus = 'ok' | 'skipped' | 'missing' | 'error';
interface Step { step: string; status: StepStatus; detail?: string; ms: number }

interface Gathered {
  title?: string;
  metadata: Record<string, unknown>;
  content: string;
  transcript: { status: 'subtitles' | 'transcribed' | 'missing' | 'not_applicable'; language?: string; chars: number };
}

const DEFAULT_WHISPER = 'mlx-community/whisper-large-v3-turbo';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) N8N-Masaustu/0.1';

class Steps {
  list: Step[] = [];
  constructor(private ctx: ExecCtx) {}
  async run<T>(step: string, fn: () => Promise<T>, onError?: (e: Error) => T): Promise<T> {
    const t = Date.now();
    try {
      const v = await fn();
      this.add(step, 'ok', undefined, t);
      return v;
    } catch (e) {
      if (this.ctx.signal.aborted) throw new NodeOperationError('Execution canceled');
      if (!onError) { this.add(step, 'error', (e as Error).message, t); throw e; }
      this.add(step, 'error', (e as Error).message, t);
      return onError(e as Error);
    }
  }
  add(step: string, status: StepStatus, detail?: string, start = Date.now()) {
    this.list.push({ step, status, ...(detail ? { detail: detail.slice(0, 500) } : {}), ms: Date.now() - start });
    this.ctx.log(`[${this.ctx.node.name}] ${step}: ${status}${detail ? ` — ${detail}` : ''}`);
  }
}

const tool = (name: string, why: string): string => {
  const p = findTool(name);
  if (!p) throw new NodeOperationError(`${name} was not found on this computer`, `${why} Install it (e.g. with Homebrew) and run the node again.`);
  return p;
};

// ---------- Video ----------
async function gatherVideo(ctx: ExecCtx, src: Classified, i: number, tmp: string, steps: Steps, missing: string[]): Promise<Gathered> {
  const ytdlp = tool('yt-dlp', 'It is needed to read videos.');
  const ffmpeg = findTool('ffmpeg');
  const maxDur = Math.max(1, Number(ctx.param('maxDurationSec', i, 900)) || 900);
  const maxMb = Math.max(1, Number(ctx.param('options.maxDownloadMB', i, 300)) || 300);
  const lang = String(ctx.param('language', i, 'tr'));
  const base = ['--ignore-config', '--no-playlist', '--no-warnings', '--no-progress', '--no-cache-dir', '--socket-timeout', '30'];
  const opts = (timeoutMs: number) => ({ timeoutMs, signal: ctx.signal, cwd: tmp });

  let meta: VideoMeta;
  try {
    meta = await steps.run('video.metadata', async () => {
      const r = await runTool(ytdlp, [...base, '--dump-single-json', '--skip-download', '--', src.url], { ...opts(120_000), maxOutput: 32 * 1024 * 1024 });
      let j = JSON.parse(r.stdout) as VideoMeta & { entries?: VideoMeta[] };
      if (j._type === 'playlist' && Array.isArray(j.entries)) j = { ...j.entries.find((e) => e && e.duration) ?? j.entries[0], title: j.entries[0]?.title ?? j.title };
      return j;
    });
  } catch (e) {
    // yt-dlp bağlantıyı okuyamadı (ör. giriş isteyen Instagram gönderisi): sayfanın kendi başlık/açıklamasıyla devam et, eksik bildir.
    missing.push(`video okunamadı (yt-dlp: ${(e as Error).message.slice(0, 200)})`, 'ses transkripsiyonu yok');
    const web = await steps.run('video.pageFallback', () => gatherWeb(ctx, { type: 'web', url: src.url }, i, steps, missing, true), () => null);
    if (!web || (!web.content.trim() && !web.title)) throw new NodeOperationError('The video could not be read', (e as Error).message, i);
    return { ...web, transcript: { status: 'missing', chars: 0 } };
  }
  if (meta.is_live) throw new NodeOperationError('Live streams are not supported', 'Send the link again after the stream has ended.', i);
  if (meta.duration && meta.duration > maxDur) {
    throw new NodeOperationError(`The video is too long (${Math.round(meta.duration)} s)`, `"Max Duration (Seconds)" is ${maxDur}. Increase it to process longer videos.`, i);
  }

  // Altyazı (ayrı çağrı: altyazı hatası indirmeyi durdurmasın)
  let transcriptText = '';
  let transcript: Gathered['transcript'] = { status: 'missing', chars: 0 };
  const pick = pickSubtitle(meta, lang);
  if (pick) {
    transcriptText = await steps.run('video.subtitles', async () => {
      await runTool(ytdlp, [...base, '--skip-download', pick.auto ? '--write-auto-subs' : '--write-subs', '--sub-langs', pick.lang, '--sub-format', 'vtt/srt/best', '-o', path.join(tmp, 'sub.%(ext)s'), '--', src.url], opts(120_000));
      const f = (await readdir(tmp)).find((n) => n.startsWith('sub.') && /\.(vtt|srt)$/i.test(n));
      if (!f) throw new Error('no subtitle file was written');
      return vttToText(await readFile(path.join(tmp, f), 'utf8'));
    }, () => '');
    if (transcriptText) transcript = { status: 'subtitles', language: pick.lang, chars: transcriptText.length };
  } else steps.add('video.subtitles', 'missing', 'the video has no subtitles');

  // Medya indirme (en küçük uygun ses, yoksa düşük çözünürlüklü video)
  const media = await steps.run('video.download', async () => {
    const fmt = `bestaudio[filesize<?${maxMb}M]/best[height<=480][filesize<?${maxMb}M]/worst`;
    await runTool(ytdlp, [...base, '-f', fmt, '--max-filesize', `${maxMb}M`, ...(ffmpeg ? ['--ffmpeg-location', ffmpeg] : []), '-o', path.join(tmp, 'media.%(ext)s'), '--', src.url], opts(15 * 60_000));
    const f = (await readdir(tmp)).find((n) => n.startsWith('media.') && !n.endsWith('.part') && !n.endsWith('.ytdl'));
    if (!f) throw new Error(`no media file was downloaded (larger than ${maxMb} MB?)`);
    return path.join(tmp, f);
  }, () => null);

  // ffmpeg: ses (16 kHz mono wav) + akış bilgisi
  let wav: string | null = null;
  let mediaInfo: ReturnType<typeof parseFfmpegInfo> = {};
  if (media && ffmpeg) {
    wav = await steps.run('video.audio', async () => {
      const out = path.join(tmp, 'audio.wav');
      const r = await runTool(ffmpeg, ['-hide_banner', '-nostdin', '-y', '-i', media, '-vn', '-ac', '1', '-ar', '16000', '-t', String(maxDur), '-f', 'wav', out], opts(10 * 60_000));
      mediaInfo = parseFfmpegInfo(r.stderr);
      if (!mediaInfo.audio) throw new Error('the media has no audio stream');
      return out;
    }, () => null);
  } else steps.add('video.audio', media ? 'missing' : 'skipped', media ? 'ffmpeg was not found' : 'no media file');

  // Altyazı yoksa yerel konuşma tanıma (mlx_whisper, model önbellekte değilse indirmez → eksik)
  if (!transcriptText) {
    const wantStt = ctx.param<boolean>('options.transcribe', i, true) !== false;
    const whisper = findTool('mlx_whisper');
    if (!wantStt) steps.add('video.transcribe', 'skipped', 'disabled in the options');
    else if (!wav) steps.add('video.transcribe', 'skipped', 'no audio');
    else if (!whisper) steps.add('video.transcribe', 'missing', 'mlx_whisper was not found');
    else {
      const model = String(ctx.param('options.whisperModel', i, DEFAULT_WHISPER) || DEFAULT_WHISPER);
      const dur = meta.duration ?? mediaInfo.durationSec ?? maxDur;
      transcriptText = await steps.run('video.transcribe', async () => {
        const origLang = (meta.language ?? '').split('-')[0];
        await runTool(whisper, [wav!, '--model', model, '--output-format', 'txt', '--output-dir', tmp, '--output-name', 'transcript', '--verbose', 'False', '--condition-on-previous-text', 'False', ...(origLang ? ['--language', origLang] : [])],
          { ...opts(Math.min(45 * 60_000, Math.max(180_000, dur * 3000))), env: { HF_HUB_OFFLINE: '1', HF_HUB_DISABLE_TELEMETRY: '1', TOKENIZERS_PARALLELISM: 'false' } });
        return (await readFile(path.join(tmp, 'transcript.txt'), 'utf8')).trim();
      }, () => '');
      if (transcriptText) transcript = { status: 'transcribed', language: meta.language, chars: transcriptText.length };
    }
  }
  if (!transcriptText) missing.push('ses transkripsiyonu yok (altyazı bulunamadı ve konuşma tanıma yapılamadı); özet başlık/açıklama/meta verisine dayanıyor');

  const maxChars = Math.max(2000, Number(ctx.param('options.maxContentChars', i, 24000)) || 24000);
  const desc = clip(String(meta.description ?? '').trim(), 4000).text;
  const chapters = (meta.chapters ?? []).slice(0, 40).map((c) => `${Math.round(c.start_time ?? 0)}s ${c.title ?? ''}`).join('\n');
  const tr = clip(transcriptText, maxChars);
  if (tr.truncated) missing.push(`transkript ${maxChars} karakterde kesildi`);
  const content = [desc && `[description]\n${desc}`, chapters && `[chapters]\n${chapters}`, transcriptText ? `[transcript${transcript.status === 'transcribed' ? ' (speech recognition)' : ' (subtitles)'}]\n${tr.text}` : ''].filter(Boolean).join('\n\n');
  return {
    title: meta.title,
    metadata: {
      platform: meta.extractor_key, uploader: meta.uploader ?? meta.channel, durationSec: meta.duration ?? mediaInfo.durationSec, uploadDate: meta.upload_date,
      language: meta.language, tags: meta.tags?.slice(0, 15), audio: mediaInfo.audio, video: mediaInfo.video, url: meta.webpage_url,
    },
    content,
    transcript,
  };
}

// ---------- GitHub deposu ----------
const GIT_CFG = ['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.file.allow=never', '-c', 'protocol.ext.allow=never', '-c', 'core.symlinks=false', '-c', 'core.fsmonitor=false', '-c', 'credential.helper=', '-c', 'advice.detachedHead=false'];
const GIT_ENV = { GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1', GIT_ASKPASS: '', SSH_ASKPASS: '', GIT_CONFIG_NOSYSTEM: '1' };

async function gatherRepo(ctx: ExecCtx, src: Classified, i: number, tmp: string, steps: Steps, missing: string[]): Promise<Gathered> {
  const git = tool('git', 'It is needed to download repositories.');
  const gh = src.github!;
  const dir = path.join(tmp, 'repo');
  const g = (args: string[], timeoutMs = 60_000, maxOutput?: number) => runTool(git, [...GIT_CFG, '-C', dir, ...args], { timeoutMs, signal: ctx.signal, env: GIT_ENV, maxOutput });

  // Ağaçlar gelir, dosya içerikleri (blob) yalnız istenince; --no-checkout: çalışma ağacı yazılmaz.
  await steps.run('repo.clone', () => runTool(git, [...GIT_CFG, 'clone', '--depth', '1', '--filter=blob:none', '--no-checkout', '--single-branch', '--no-tags', ...(gh.ref ? ['--branch', gh.ref] : []), '--', `https://github.com/${gh.owner}/${gh.repo}.git`, dir],
    { timeoutMs: 180_000, signal: ctx.signal, env: GIT_ENV }).catch((e: ToolError) => {
    const msg = e.result?.stderr ?? e.message;
    if (/not found|Repository not found|could not read Username|Authentication failed/i.test(msg)) throw new NodeOperationError(`The repository ${gh.owner}/${gh.repo} could not be found`, 'Only public repositories can be read.', i);
    throw e;
  }));
  const commitLines = (await g(['log', '-1', '--format=%H%n%cI%n%s'])).stdout.split('\n');
  const files = await steps.run('repo.tree', async () => (await g(['ls-tree', '-r', '-z', '--name-only', 'HEAD'], 60_000, 64 * 1024 * 1024)).stdout.split('\0').filter(Boolean));
  const rootFiles = files.filter((f) => !f.includes('/'));
  const readme = rootFiles.filter((f) => README_RE.test(f)).sort((a, b) => (/\.md$/i.test(b) ? 1 : 0) - (/\.md$/i.test(a) ? 1 : 0))[0];
  const show = async (f: string, n: number) => clip((await g(['show', `HEAD:${f}`], 90_000, 4 * 1024 * 1024)).stdout, n).text;
  const maxChars = Math.max(2000, Number(ctx.param('options.maxContentChars', i, 24000)) || 24000);
  let readmeText = '';
  if (readme) readmeText = await steps.run('repo.readme', () => show(readme, maxChars), () => '');
  else steps.add('repo.readme', 'missing', 'the repository has no README in its root folder');
  if (!readmeText) missing.push('README bulunamadı/okunamadı');
  const manifests: string[] = [];
  for (const m of MANIFESTS.filter((x) => rootFiles.includes(x)).slice(0, 4)) {
    const t = await show(m, 3000).catch(() => '');
    if (t) manifests.push(`[${m}]\n${t}`);
  }

  // GitHub API üst verisi (isteğe bağlı; oran sınırında atlanır)
  const api = await steps.run('repo.metadata', async () => {
    const r = await ctx.httpRequest({ method: 'GET', url: `https://api.github.com/repos/${gh.owner}/${gh.repo}`, headers: { 'user-agent': UA, accept: 'application/vnd.github+json' }, timeoutMs: 20_000 });
    if (r.statusCode !== 200) throw new Error(`GitHub API HTTP ${r.statusCode}`);
    return JSON.parse(r.body.toString('utf8')) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  }, () => ({} as Record<string, any>)); // eslint-disable-line @typescript-eslint/no-explicit-any

  const content = [readmeText && `[README: ${readme}]\n${readmeText}`, `[file tree, ${files.length} files]\n${fileTree(files)}`, ...manifests].filter(Boolean).join('\n\n');
  return {
    title: `${gh.owner}/${gh.repo}`,
    metadata: {
      description: api.description, stars: api.stargazers_count, language: api.language, topics: api.topics, license: api.license?.spdx_id,
      homepage: api.homepage || undefined, defaultBranch: api.default_branch ?? gh.ref, lastPush: api.pushed_at,
      commit: commitLines[0], commitDate: commitLines[1], commitMessage: commitLines[2], fileCount: files.length,
    },
    content,
    transcript: { status: 'not_applicable', chars: 0 },
  };
}

// ---------- Genel web ----------
async function gatherWeb(ctx: ExecCtx, src: Classified, i: number, steps: Steps, missing: string[], quiet = false): Promise<Gathered> {
  const fetchIt = async () => {
    const res = await ctx.httpRequest({ method: 'GET', url: src.url, headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,text/plain,text/markdown;q=0.9,*/*;q=0.5', 'accept-language': 'tr,en;q=0.8' }, timeoutMs: 30_000 });
    if (res.statusCode >= 400) throw new NodeOperationError(`The page returned HTTP ${res.statusCode}`, res.statusMessage, i);
    try { assertSafeUrl(res.url || src.url, ctx.param<boolean>('options.allowLocalNetwork', i, false)); } // yönlendirme sonrası da yerel ağ yok
    catch (e) { throw new NodeOperationError(`Redirect blocked: ${(e as Error).message}`, undefined, i); }
    return res;
  };
  const res = quiet ? await fetchIt() : await steps.run('web.fetch', fetchIt);
  const type = (res.headers['content-type'] ?? '').toLowerCase();
  const body = res.body.subarray(0, 8 * 1024 * 1024).toString('utf8');
  const maxChars = Math.max(2000, Number(ctx.param('options.maxContentChars', i, 24000)) || 24000);
  let title = '', description = '', text = '';
  if (type.includes('html') || (!type && /^\s*<(!doctype|html)/i.test(body))) ({ title, description, text } = htmlToText(body));
  else if (type.startsWith('text/') || type.includes('json') || type.includes('markdown') || type.includes('xml')) text = body;
  else if (type.includes('pdf')) { missing.push('PDF metin çıkarma desteklenmiyor'); }
  else throw new NodeOperationError(`Unsupported content type "${type || 'unknown'}"`, 'Only HTML and text pages can be read.', i);
  if (!quiet) steps.add('web.extract', text.trim() ? 'ok' : 'missing', `${text.length} characters`);
  const c = clip(text, maxChars);
  if (c.truncated) missing.push(`sayfa metni ${maxChars} karakterde kesildi`);
  if (!text.trim() && !quiet) missing.push('sayfadan metin çıkarılamadı');
  return { title: title || undefined, metadata: { description, contentType: type || undefined, finalUrl: res.url !== src.url ? res.url : undefined }, content: c.text, transcript: { status: 'not_applicable', chars: 0 } };
}

// ---------- Düğüm ----------
async function resolveModel(ctx: ExecCtx, i: number): Promise<ChatModel> {
  const sub = (await ctx.aiChildren<ChatModel>('ai_languageModel'))[0]?.value;
  if (sub) return sub;
  const m = await ctx.defaultChatModel(String(ctx.param('options.model', i, '') ?? '').trim() || undefined);
  if (!m) throw new NodeOperationError('No chat model is available', 'Connect a Chat Model sub-node, or set the endpoint and model in the Assistant settings (OmniRoute).', i);
  return m;
}

async function processItem(ctx: ExecCtx, i: number): Promise<Record<string, unknown>> {
  const steps = new Steps(ctx);
  const p = ctx.param<unknown>('sourceUrl', i, '');
  const rawUrl = p === undefined || p === null || p === 'undefined' || p === 'null' ? '' : String(p).trim();
  const url = extractUrl(rawUrl);
  if (!url) throw new NodeOperationError('No URL found', rawUrl ? `"${rawUrl.slice(0, 120)}" does not contain an http(s) link.` : 'Set "Source URL", or send an item with a "url" field (or a chat message containing a link).', i);
  const allowLocal = ctx.param<boolean>('options.allowLocalNetwork', i, false);
  try { assertSafeUrl(url, allowLocal); } catch (e) { throw new NodeOperationError((e as Error).message, undefined, i); }
  const forced = String(ctx.param('sourceType', i, 'auto')) as 'auto' | SourceType;
  let src: Classified;
  try { src = classifyUrl(url, forced); } catch (e) { throw new NodeOperationError((e as Error).message, undefined, i); }
  steps.add('detect', 'ok', `${src.type}: ${src.url}`);
  const language = String(ctx.param('language', i, 'tr') || 'tr');
  const mode = String(ctx.param('outputMode', i, 'summary')) as OutputMode;
  const model = await resolveModel(ctx, i);

  const keep = ctx.param<boolean>('keepArtifact', i, false) === true;
  const missing: string[] = [];
  const tmp = src.type === 'web' ? null : await mkdtemp(path.join(os.tmpdir(), 'n8n-masaustu-learning-'));
  let g: Gathered;
  try {
    g = src.type === 'video' ? await gatherVideo(ctx, src, i, tmp!, steps, missing)
      : src.type === 'repo' ? await gatherRepo(ctx, src, i, tmp!, steps, missing)
        : await gatherWeb(ctx, src, i, steps, missing);
  } finally {
    if (tmp && !keep) await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
  const artifactsDeleted = tmp ? !keep && !(await stat(tmp).then(() => true, () => false)) : true;

  const text = await steps.run('model', async () => (await model.complete(buildMessages({ type: src.type, url: src.url, title: g.title, language, mode, metadata: g.metadata, content: g.content, missing }))).content);
  const learning = parseLearning(text);
  if (!learning.parsed) missing.push('model yanıtı beklenen JSON biçiminde değildi; özet ham metindir');
  const date = new Date().toISOString();
  const output = replyText({ type: src.type, url: src.url, title: g.title, learning, missing });
  const memory = hermesMemory({ type: src.type, url: src.url, title: g.title, learning, date });
  const status = missing.length ? 'partial' : 'complete';

  let historyId: number | null = null;
  if (ctx.param<boolean>('options.saveToHistory', i, true) !== false) {
    historyId = await steps.run('history', () => ctx.saveLearning({
      sourceUrl: src.url, sourceType: src.type, title: g.title ?? '', status, summary: learning.summary, learned: learning.learned, actionNotes: learning.actionNotes,
      tags: learning.tags, replyText: output, hermesMemory: memory, model: model.name, transcriptStatus: g.transcript.status, missing,
    }), () => null);
  }
  return {
    output, status, sourceUrl: src.url, sourceType: src.type, title: g.title ?? null, language, outputMode: mode,
    summary: learning.summary, learned: learning.learned, actionNotes: learning.actionNotes, tags: learning.tags,
    transcript: g.transcript, metadata: Object.fromEntries(Object.entries(g.metadata).filter(([, v]) => v !== undefined && v !== '')),
    missing, steps: steps.list, model: model.name, hermesMemory: memory, historyId,
    artifactsDeleted, ...(keep && tmp ? { artifactPath: tmp } : {}), sourceText: g.content,
  };
}

const mediaLearning: NodeImpl = {
  execute: async (ctx) => {
    const items = ctx.inputItems().length ? ctx.inputItems() : [{ json: {} }];
    const out: Item[] = [];
    for (let i = 0; i < items.length; i++) {
      try { out.push({ json: await processItem(ctx, i), pairedItem: { item: i } }); }
      catch (e) {
        const err = e instanceof NodeOperationError ? e : new NodeOperationError((e as Error).message, undefined, i);
        if (!ctx.continueOnFail()) throw err;
        out.push({ json: { error: err.message, ...(err.description ? { description: err.description } : {}) }, pairedItem: { item: i } });
      }
    }
    return [out];
  },
};

export const learningImpls: Record<string, NodeImpl> = { 'n8n-nodes-base.mediaLearning': mediaLearning };
