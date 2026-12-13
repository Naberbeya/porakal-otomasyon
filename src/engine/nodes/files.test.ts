import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { getNodeType } from '../../nodes/registry';
import type { Connections, WorkflowNode } from '../../shared/types';
import { executeWorkflow, type WorkflowDefinition } from '../executor';
import { NODE_IMPLS } from '.';
import { rssItems } from './files';
import type { Item } from '../types';

type Spec = [name: string, type: string, params?: Record<string, unknown>, extra?: Partial<WorkflowNode>];
const T = (t: string) => `n8n-nodes-base.${t}`;
const wf = (specs: Spec[], links: Array<[string, string]>): WorkflowDefinition => {
  const nodes: WorkflowNode[] = specs.map(([name, type, parameters = {}, extra = {}], i) => ({ id: String(i), name, type: T(type), typeVersion: getNodeType(T(type))?.typeVersion ?? 1, position: [i * 224, 0], parameters, ...extra }));
  const connections: Connections = {};
  for (const [from, to] of links) ((connections[from] ??= {}).main ??= [[]])[0]!.push({ node: to, type: 'main', index: 0 });
  return { name: 'test', nodes, connections };
};
const run = (w: WorkflowDefinition, extra = {}) => executeWorkflow({ workflow: w, mode: 'manual', impls: NODE_IMPLS, ...extra });
const out = (r: { runData: Record<string, Array<{ data: { main: Array<Item[] | null> } }>> }, node: string): Item[] => (r.runData[node].at(-1)!.data.main[0] ?? []) as Item[];
const code = (js: string) => ({ mode: 'runOnceForAllItems', language: 'javaScript', jsCode: js });
const seed = (items: unknown[]): Spec => ['Seed', 'code', code(`return ${JSON.stringify(items)}.map((j) => ({ json: j }));`)];
const TRIG: Spec = ['Trigger', 'manualTrigger'];
const chain = (...specs: Spec[]) => wf([TRIG, ...specs], [['Trigger', specs[0][0]], ...specs.slice(1).map((s, i): [string, string] => [specs[i][0], s[0]])]);

let dir: string;
beforeAll(async () => { dir = await mkdtemp(path.join(tmpdir(), 'n8nmasaustu-files-')); });
afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

describe('Read/Write Files', () => {
  it('yazar, ekler, okur; ikili alan adı ve meta', async () => {
    const f = path.join(dir, 'a', 'b.txt');
    const r = await run(chain(
      seed([{ t: 'merhaba' }]),
      ['ToFile', 'convertToFile', { operation: 'text', sourceProperty: 't', options: { fileName: 'x.txt' } }],
      ['Write', 'readWriteFile', { operation: 'write', fileName: f }],
      ['Write2', 'readWriteFile', { operation: 'write', fileName: f, options: { append: true } }],
      ['Read', 'readWriteFile', { operation: 'read', fileSelector: f }],
    ));
    expect(r.status).toBe('success');
    expect(await readFile(f, 'utf8')).toBe('merhabamerhaba');
    const b = out(r, 'Read')[0].binary!.data;
    expect(b).toMatchObject({ fileName: 'b.txt', fileExtension: 'txt', mimeType: 'text/plain', fileSize: '14 B' });
    expect(Buffer.from(b.data, 'base64').toString()).toBe('merhabamerhaba');
  });
  it('kalıpla birden çok dosya okur (sıralı), eksik dosya anlaşılır hata verir', async () => {
    await mkdir(path.join(dir, 'g/sub'), { recursive: true });
    for (const n of ['g/1.csv', 'g/2.csv', 'g/sub/3.csv', 'g/x.txt']) await writeFile(path.join(dir, n), n);
    const r = await run(chain(['Read', 'readWriteFile', { operation: 'read', fileSelector: path.join(dir, 'g/*.csv') }]));
    expect(out(r, 'Read').map((i) => i.binary!.data.fileName)).toEqual(['1.csv', '2.csv']);
    const deep = await run(chain(['Read', 'readWriteFile', { operation: 'read', fileSelector: path.join(dir, 'g/**/*.csv') }]));
    expect(out(deep, 'Read')).toHaveLength(3);
    const miss = await run(chain(['Read', 'readWriteFile', { operation: 'read', fileSelector: path.join(dir, 'yok.txt') }]));
    expect(miss.status).toBe('error');
    expect(miss.error!.message).toContain('could not be found');
  });
  it('ikili alan yoksa yazma hata verir', async () => {
    const r = await run(chain(['Write', 'readWriteFile', { operation: 'write', fileName: path.join(dir, 'z.bin') }]));
    expect(r.status).toBe('error');
    expect(r.error!.message).toContain("no binary field 'data'");
  });
});

describe('Convert to File / Extract from File', () => {
  it('CSV: dönüştür → çıkar gidiş-dönüş; sayılar metne döner (CSV doğası)', async () => {
    const r = await run(chain(
      seed([{ ad: 'Ali', not: 3 }, { ad: 'Veli, Jr.', not: 4 }]),
      ['ToCsv', 'convertToFile', { operation: 'csv' }],
      ['FromCsv', 'extractFromFile', { operation: 'csv' }],
    ));
    const csv = Buffer.from(out(r, 'ToCsv')[0].binary!.data.data, 'base64').toString();
    expect(csv).toBe('ad,not\nAli,3\n"Veli, Jr.",4');
    expect(out(r, 'FromCsv').map((i) => i.json)).toEqual([{ ad: 'Ali', not: '3' }, { ad: 'Veli, Jr.', not: '4' }]);
    expect(out(r, 'ToCsv')[0].binary!.data.fileName).toBe('file.csv');
  });
  it('JSON: tek dosya / öğe başına dosya; fromJson hedef alanı', async () => {
    const once = await run(chain(seed([{ a: 1 }, { a: 2 }]), ['ToJson', 'convertToFile', { operation: 'json' }], ['From', 'extractFromFile', { operation: 'fromJson', destinationKey: 'liste' }]));
    expect(out(once, 'ToJson')).toHaveLength(1);
    expect(out(once, 'From')[0].json).toEqual({ liste: [{ a: 1 }, { a: 2 }] });
    const each = await run(chain(seed([{ a: 1 }, { a: 2 }]), ['ToJson', 'convertToFile', { operation: 'json', mode: 'each' }]));
    expect(out(each, 'ToJson')).toHaveLength(2);
  });
  it('base64 ↔ ikili; metin dosyası', async () => {
    const r = await run(chain(
      seed([{ b64: Buffer.from('ham veri').toString('base64') }]),
      ['Bin', 'convertToFile', { operation: 'toBinary', sourceProperty: 'b64', options: { fileName: 'v.bin', mimeType: 'application/x-test' } }],
      ['Back', 'extractFromFile', { operation: 'binaryToPropery', destinationKey: 'geri' }],
      ['Txt', 'extractFromFile', { operation: 'text' }],
    ));
    expect(out(r, 'Bin')[0].binary!.data).toMatchObject({ fileName: 'v.bin', mimeType: 'application/x-test' });
    expect(out(r, 'Back')[0].json.geri).toBe(Buffer.from('ham veri').toString('base64'));
  });
  it('geçersiz JSON/CSV dosyası anlaşılır hata; continueOnFail öğeye yazar', async () => {
    const bad = await run(chain(seed([{ b64: Buffer.from('{bozuk').toString('base64') }]), ['Bin', 'convertToFile', { operation: 'toBinary', sourceProperty: 'b64' }], ['From', 'extractFromFile', { operation: 'fromJson' }]));
    expect(bad.error!.message).toBe('The file is not valid JSON');
    const soft = await run(chain(seed([{ b64: Buffer.from('{bozuk').toString('base64') }]), ['Bin', 'convertToFile', { operation: 'toBinary', sourceProperty: 'b64' }], ['From', 'extractFromFile', { operation: 'fromJson' }, { onError: 'continueRegularOutput' }]));
    expect(soft.status).toBe('success');
    expect(String(out(soft, 'From')[0].json.error)).toContain('not valid JSON');
  });
});

describe('XML', () => {
  it('xmlToJson ve jsonToXml', async () => {
    const r = await run(chain(
      seed([{ data: '<kitap id="1"><ad>Dune</ad><yazar>A</yazar><yazar>B</yazar></kitap>' }]),
      ['ToJson', 'xml', { mode: 'xmlToJson' }],
      ['ToXml', 'xml', { mode: 'jsonToXml', options: { headless: true } }],
    ));
    expect(out(r, 'ToJson')[0].json).toEqual({ kitap: { $: { id: '1' }, ad: 'Dune', yazar: ['A', 'B'] } });
    expect(out(r, 'ToXml')[0].json.data).toBe('<kitap id="1">\n  <ad>Dune</ad>\n  <yazar>A</yazar>\n  <yazar>B</yazar>\n</kitap>');
  });
  it('bozuk XML ve eksik alan anlaşılır hata', async () => {
    const bad = await run(chain(seed([{ data: '<a><b></a>' }]), ['X', 'xml', { mode: 'xmlToJson' }]));
    expect(bad.error!.message).toBe('Invalid XML');
    const none = await run(chain(seed([{ x: 1 }]), ['X', 'xml', { mode: 'xmlToJson' }]));
    expect(none.error!.message).toContain("No XML string found in the field 'data'");
  });
});

describe('HTML', () => {
  const page = '<html><body><h1> Başlık  </h1><ul><li class="u" data-id="1">Bir <b>kalın</b></li><li class="u" data-id="2">İki</li></ul><a href="/x">Link</a><input id="i" value="v"><p>Metin<span class="ad">reklam</span></p></body></html>';
  const ex = (values: unknown[], options = {}) => chain(seed([{ data: page }]), ['H', 'html', { sourceData: 'json', dataPropertyName: 'data', extractionValues: { values }, options }]);
  it('metin, öznitelik, html, değer; tek/çok/dizi', async () => {
    const r = await run(ex([
      { key: 'baslik', cssSelector: 'h1', returnValue: 'text' },
      { key: 'ilk', cssSelector: 'li.u', returnValue: 'text' },
      { key: 'liste', cssSelector: 'li.u', returnValue: 'text', returnArray: true },
      { key: 'idler', cssSelector: 'li', returnValue: 'attribute', attribute: 'data-id', returnArray: true },
      { key: 'link', cssSelector: 'a', returnValue: 'attribute', attribute: 'href' },
      { key: 'kalin', cssSelector: 'li', returnValue: 'html', returnArray: true },
      { key: 'girdi', cssSelector: '#i', returnValue: 'value' },
      { key: 'yok', cssSelector: '.olmayan', returnValue: 'text' },
      { key: 'p', cssSelector: 'p', returnValue: 'text', skipSelectors: '.ad' },
    ]));
    const j = out(r, 'H')[0].json;
    expect(j).toMatchObject({ baslik: 'Başlık', ilk: 'Bir kalın\nİki', liste: ['Bir kalın', 'İki'], idler: ['1', '2'], link: '/x', girdi: 'v', yok: null, p: 'Metin' });
    expect(j.kalin).toEqual(['Bir <b>kalın</b>', 'İki']);
  });
  it('geçersiz seçici ve eksik HTML alanı hata verir', async () => {
    const bad = await run(ex([{ key: 'x', cssSelector: '[[', returnValue: 'text' }]));
    expect(bad.status).toBe('error');
    const none = await run(chain(seed([{ y: 1 }]), ['H', 'html', { sourceData: 'json', dataPropertyName: 'data', extractionValues: { values: [] } }]));
    expect(none.error!.message).toContain("No HTML found in the field 'data'");
  });
});

describe('Markdown', () => {
  it('markdown → html ve html → markdown', async () => {
    const r = await run(chain(
      ['MD', 'markdown', { mode: 'markdownToHtml', markdown: '# Selam\n\n- bir\n- iki' }],
      ['HTML', 'markdown', { mode: 'htmlToMarkdown', html: '<h2>Başlık</h2><p>Metin <strong>kalın</strong></p><ul><li>a</li></ul>', destinationKey: 'md' }],
    ));
    expect(out(r, 'MD')[0].json.data).toBe('<h1>Selam</h1>\n<ul>\n<li>bir</li>\n<li>iki</li>\n</ul>');
    expect(out(r, 'HTML')[0].json.md).toBe('## Başlık\n\nMetin **kalın**\n\n-   a');
  });
});

describe('RSS', () => {
  const rss = '<?xml version="1.0"?><rss version="2.0" xmlns:dc="x"><channel><title>K</title><item><title>Bir</title><link>http://a/1</link><pubDate>Tue, 27 Oct 2026 10:00:00 GMT</pubDate><dc:creator>Ali</dc:creator><description><![CDATA[<p>Merhaba <b>dünya</b></p>]]></description><guid>g1</guid><category>x</category><category>y</category></item><item><title>İki</title></item></channel></rss>';
  const atom = '<feed><entry><title>A</title><link href="http://a/e"/><updated>2026-10-27T10:00:00Z</updated><id>i1</id><content>içerik</content></entry></feed>';
  it('RSS 2.0 maddeleri rss-parser alanlarıyla', () => {
    const l = rssItems(rss);
    expect(l).toHaveLength(2);
    expect(l[0]).toMatchObject({ title: 'Bir', link: 'http://a/1', creator: 'Ali', guid: 'g1', categories: ['x', 'y'], isoDate: '2026-10-27T10:00:00.000Z', contentSnippet: 'Merhaba dünya', content: '<p>Merhaba <b>dünya</b></p>' });
    expect(l[1]).toEqual({ title: 'İki' });
  });
  it('Atom', () => { expect(rssItems(atom)[0]).toMatchObject({ title: 'A', link: 'http://a/e', id: 'i1', isoDate: '2026-10-27T10:00:00.000Z' }); });
  it('besleme olmayan içerik hata verir; düğüm HTTP\'yi ctx üzerinden çağırır', async () => {
    expect(() => rssItems('<html/>')).toThrow(/valid RSS or Atom/);
    const r = await run(chain(['RSS', 'rssFeedRead', { url: 'http://feed.test/rss' }]), { http: async () => ({ statusCode: 200, statusMessage: 'OK', headers: {}, body: Buffer.from(rss), url: '' }) });
    expect(out(r, 'RSS').map((i) => i.json.title)).toEqual(['Bir', 'İki']);
    const e = await run(chain(['RSS', 'rssFeedRead', { url: 'http://feed.test/rss' }]), { http: async () => ({ statusCode: 404, statusMessage: 'Not Found', headers: {}, body: Buffer.from(''), url: '' }) });
    expect(e.error!.message).toBe('Status code 404');
  });
});

describe('Execute Command', () => {
  it('stdout/stderr/exitCode; bir kez / öğe başına', async () => {
    const r = await run(chain(seed([{ n: 1 }, { n: 2 }]), ['Cmd', 'executeCommand', { executeOnce: true, command: 'echo selam; echo uyari 1>&2' }]));
    expect(out(r, 'Cmd').map((i) => i.json)).toEqual([{ exitCode: 0, stderr: 'uyari', stdout: 'selam' }]);
    const each = await run(chain(seed([{ n: 1 }, { n: 2 }]), ['Cmd', 'executeCommand', { executeOnce: false, command: '={{ "echo n" + $json.n }}' }]));
    expect(out(each, 'Cmd').map((i) => i.json.stdout)).toEqual(['n1', 'n2']);
  });
  it('sıfır olmayan çıkış kodu hata değildir (n8n): exitCode döner', async () => {
    const r = await run(chain(['Cmd', 'executeCommand', { command: 'exit 3' }]));
    expect(r.status).toBe('success');
    expect(out(r, 'Cmd')[0].json.exitCode).toBe(3);
  });
  it('boş komut hata verir', async () => {
    const r = await run(chain(['Cmd', 'executeCommand', { command: '  ' }]));
    expect(r.error!.message).toContain('"Command" has to be set');
  });
});
