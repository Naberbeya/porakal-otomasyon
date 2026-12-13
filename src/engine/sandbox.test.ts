import { beforeAll, describe, expect, it } from 'vitest';
import { ExpressionError, Sandbox } from './sandbox';
import type { RunData } from './types';

const meta = { workflow: { id: 'w1', name: 'Deneme', active: false }, execution: { id: 'e1', mode: 'test' as const }, vars: { SITE: 'x.com' }, env: {}, timezone: 'UTC' };
const item = (json: Record<string, unknown>, pairedItem?: number) => ({ json, ...(pairedItem === undefined ? {} : { pairedItem: { item: pairedItem } }) });
const task = (items: unknown[], source: RunData[string][number]['source'] = []) =>
  ({ startTime: 0, executionTime: 0, executionIndex: 0, executionStatus: 'success', source, data: { main: [items] } }) as unknown as RunData[string][number];

// Trigger → Veri (2 öğe) → Edit Fields (şu anki düğüm; girdi: Veri çıktısı)
const run: RunData = {
  Trigger: [task([item({})])],
  Veri: [task([item({ ad: 'ali', yas: 30, etiketler: ['a', 'b'] }, 0), item({ ad: 'veli', yas: 41, etiketler: [] }, 0)], [{ previousNode: 'Trigger', previousNodeOutput: 0, previousNodeRun: 0 }])],
};
let sb: Sandbox;
const ev = (e: string, i = 0) => sb.evalTemplate(e, i);

beforeAll(() => {
  sb = new Sandbox();
  sb.setMeta(meta);
  sb.setRun(run);
  sb.setNode({ name: 'Edit Fields', runIndex: 0, input: run.Veri[0].data.main[0] as never, inputSources: [{ previousNode: 'Veri', previousNodeOutput: 0, previousNodeRun: 0 }], params: {} });
});

describe('şablon çözümü', () => {
  it('düz metin olduğu gibi döner', () => expect(ev('merhaba')).toBe('merhaba'));
  it('tek ifade ham tür döner (sayı/nesne/dizi)', () => {
    expect(ev('{{ $json.yas }}')).toBe(30);
    expect(ev('{{ $json.etiketler }}')).toEqual(['a', 'b']);
    expect(ev('{{ { a: 1 } }}')).toEqual({ a: 1 });
    expect(ev('{{ $json.yok }}')).toBeUndefined();
  });
  it('karışık metin dizge olur; her öğe kendi $json değerini görür', () => {
    expect(ev('Merhaba {{ $json.ad }}!')).toBe('Merhaba ali!');
    expect(ev('Merhaba {{ $json.ad }}!', 1)).toBe('Merhaba veli!');
    expect(ev('{{ $json.yas }}{{ $json.ad }}')).toBe('30ali');
  });
  it('$itemIndex, $runIndex, $input, $items', () => {
    expect(ev('{{ $itemIndex }}', 1)).toBe(1);
    expect(ev('{{ $runIndex }}')).toBe(0);
    expect(ev('{{ $input.all().length }}')).toBe(2);
    expect(ev('{{ $input.first().json.ad }}', 1)).toBe('ali');
    expect(ev('{{ $items("Veri").length }}')).toBe(2);
    expect(ev('{{ $prevNode.name }}')).toBe('Veri');
  });
  it('$("Düğüm") ve $node, pairedItem zincirini izler', () => {
    expect(ev('{{ $("Veri").item.json.ad }}', 1)).toBe('veli');
    expect(ev('{{ $("Veri").first().json.ad }}', 1)).toBe('ali');
    expect(ev('{{ $("Veri").all().length }}')).toBe(2);
    expect(ev('{{ $("Trigger").item.json }}', 1)).toEqual({});
    expect(ev('{{ $node["Veri"].json.ad }}')).toBe('ali');
    expect(ev('{{ $("Veri").isExecuted }}')).toBe(true);
  });
  it('çalışmamış düğüm başvurusu n8n gibi hata verir', () => {
    expect(() => ev('{{ $("Yok").first() }}')).toThrow(/unexecuted/);
  });
  it('$vars, $workflow, $execution, $env', () => {
    expect(ev('{{ $vars.SITE }}')).toBe('x.com');
    expect(ev('{{ $workflow.name }}')).toBe('Deneme');
    expect(ev('{{ $execution.mode }}')).toBe('test');
    expect(ev('{{ $env.HOME }}')).toBeUndefined();
  });
  it('$now/$today Luxon DateTime; format ve toplama çalışır', () => {
    expect(ev('{{ $now.toFormat("yyyy") }}')).toMatch(/^20\d\d$/);
    expect(ev('{{ $today.hour }}')).toBe(0);
    expect(ev('{{ DateTime.fromISO("2026-03-01").plus({ days: 2 }).toFormat("yyyy-MM-dd") }}')).toBe('2026-03-03');
    expect(ev('{{ "2026-03-01".toDateTime().format("dd.MM.yyyy") }}')).toBe('01.03.2026');
  });
  it('$if, $min, $max, $ifEmpty', () => {
    expect(ev('{{ $if($json.yas > 35, "büyük", "küçük") }}', 1)).toBe('büyük');
    expect(ev('{{ $min(3, 1, 2) }} {{ $max(3, 1, 2) }}')).toBe('1 3');
    expect(ev('{{ $ifEmpty($json.yok, "varsayılan") }}')).toBe('varsayılan');
  });
});

describe('veri dönüştürme işlevleri', () => {
  it('dize', () => {
    expect(ev('{{ "merhaba dünya".toTitleCase() }}')).toBe('Merhaba Dünya');
    expect(ev('{{ "a@b.com".isEmail() }}')).toBe(true);
    expect(ev('{{ "iletişim: ali@x.com yaz".extractEmail() }}')).toBe('ali@x.com');
    expect(ev('{{ "Hello World".toSnakeCase() }}')).toBe('hello_world');
    expect(ev('{{ "é".replaceSpecialChars() }}')).toBe('e');
    expect(ev('{{ "çay".base64Encode().base64Decode() }}')).toBe('çay');
  });
  it('sayı ve dizi', () => {
    expect(ev('{{ (3.14159).round(2) }}')).toBe(3.14);
    expect(ev('{{ [1,2,3,4].sum() }}')).toBe(10);
    expect(ev('{{ [1,1,2].unique() }}')).toEqual([1, 2]);
    expect(ev('{{ [[1,2],[3]].flat().last() }}')).toBe(3);
    expect(ev('{{ [{a:1},{a:2}].pluck("a") }}')).toEqual([1, 2]);
    expect(ev('{{ [1,2,3,4,5].chunk(2) }}')).toEqual([[1, 2], [3, 4], [5]]);
  });
  it('nesne', () => {
    expect(ev('{{ $json.hasField("ad") }}')).toBe(true);
    expect(ev('{{ $json.removeField("yas") }}')).toEqual({ ad: 'ali', etiketler: ['a', 'b'] });
    expect(ev('{{ ({}).isEmpty() }}')).toBe(true);
  });
});

describe('hata ve güvenlik', () => {
  it('sözdizimi ve çalışma zamanı hataları ExpressionError olur', () => {
    expect(() => ev('{{ $json. }}')).toThrow(ExpressionError);
    expect(() => ev('{{ $json.yok.derin }}')).toThrow(/Cannot read properties of undefined/);
  });
  it('sonsuz döngü zaman aşımına uğrar', () => {
    const fast = new Sandbox(200);
    expect(() => fast.evalTemplate('{{ (() => { while (true) {} })() }}', 0)).toThrow(/timed out/);
  });
  it('ana sürece erişemez (process/require yok; constructor kaçışı bağlam içinde kalır)', () => {
    expect(ev('{{ typeof process }}')).toBe('undefined');
    expect(ev('{{ typeof require }}')).toBe('undefined');
    expect(ev('{{ this.constructor.constructor("return typeof process")() }}')).toBe('undefined');
    expect(ev('{{ $json.constructor.constructor("return typeof require")() }}')).toBe('undefined');
  });
});

describe('Code düğümü gövdesi', () => {
  it('async çalışır, $input.all() okur, console.log yakalanır', async () => {
    sb.setNode({ name: 'Code', runIndex: 0, input: run.Veri[0].data.main[0] as never, inputSources: [{ previousNode: 'Veri', previousNodeOutput: 0, previousNodeRun: 0 }], params: {} });
    const r = await sb.runCode('console.log("selam", 1); const x = await Promise.resolve(2); return $input.all().map((i) => ({ json: { ad: i.json.ad, x } }));');
    expect(r.value).toEqual([{ json: { ad: 'ali', x: 2 } }, { json: { ad: 'veli', x: 2 } }]);
    expect(r.logs).toBe('selam 1');
  });
  it('atılan hata ileti ve günlükle yakalanır', async () => {
    await expect(sb.runCode('console.log("önce"); throw new Error("patladı");')).rejects.toMatchObject({ message: 'patladı', logs: 'önce' });
  });
});

describe('ifade önizlemesi', () => {
  it('seçili düğümün ata çıktısını girdi sayar', async () => {
    const { previewExpression } = await import('./preview');
    const base = { nodeName: 'B', nodes: [{ name: 'A', parameters: {} }, { name: 'B', parameters: {} }], connections: { A: { main: [[{ node: 'B', type: 'main', index: 0 }]] } }, runData: { A: [task([item({ ad: 'ali' })])] } };
    expect(previewExpression({ ...base, template: 'Merhaba {{ $json.ad }}' })).toEqual({ ok: true, value: 'Merhaba ali', hasInput: true });
    const none = previewExpression({ ...base, runData: {}, template: '{{ $json.ad }}' });
    expect(none.ok).toBe(false);
    expect(none.hasInput).toBe(false);
  });
});
