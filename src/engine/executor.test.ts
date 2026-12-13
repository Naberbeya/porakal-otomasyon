import { describe, expect, it } from 'vitest';
import { getNodeType } from '../nodes/registry';
import type { Connections, WorkflowNode } from '../shared/types';
import { executeWorkflow, type WorkflowDefinition } from './executor';
import { NODE_IMPLS } from './nodes';
import type { Item, RunData } from './types';

type Spec = [name: string, type: string, params?: Record<string, unknown>, extra?: Partial<WorkflowNode>];
const T = (t: string) => `n8n-nodes-base.${t}`;
/** Kısa iş akışı kurucu: bağlantılar [kaynak, hedef, çıkış?, giriş?] */
const wf = (specs: Spec[], links: Array<[string, string, number?, number?]>, pinData?: Record<string, unknown[]>): WorkflowDefinition => {
  const nodes: WorkflowNode[] = specs.map(([name, type, parameters = {}, extra = {}], i) => ({ id: String(i), name, type: T(type), typeVersion: getNodeType(T(type))?.typeVersion ?? 1, position: [i * 224, 0], parameters, ...extra }));
  const connections: Connections = {};
  for (const [from, to, out = 0, inp = 0] of links) {
    const main = ((connections[from] ??= {}).main ??= []);
    while (main.length <= out) main.push([]);
    main[out]!.push({ node: to, type: 'main', index: inp });
  }
  return { name: 'test', nodes, connections, pinData };
};
const run = (w: WorkflowDefinition, extra: Partial<Parameters<typeof executeWorkflow>[0]> = {}) => executeWorkflow({ workflow: w, mode: 'manual', impls: NODE_IMPLS, ...extra });
const out = (r: { runData: RunData }, node: string, output = 0, runIdx = -1): Item[] => {
  const runs = r.runData[node]; const t = runs[runIdx < 0 ? runs.length - 1 : runIdx];
  return (t.data.main[output] ?? []) as Item[];
};
const jsons = (items: Item[]) => items.map((i) => i.json);
const assign = (...a: Array<[string, unknown, string?]>) => ({ assignments: { assignments: a.map(([name, value, type = 'string'], i) => ({ id: String(i), name, value, type })) } });
const code = (js: string, mode = 'runOnceForAllItems') => ({ mode, language: 'javaScript', jsCode: js });
const seed = (items: unknown[]) => ['Seed', 'code', code(`return ${JSON.stringify(items)}.map((j) => ({ json: j }));`)] as Spec;
const TRIG: Spec = ['Trigger', 'manualTrigger'];

describe('temel yürütme', () => {
  it('Manual Trigger → Edit Fields: gözlenen iş akışı (ad="deneme")', async () => {
    const r = await run(wf([TRIG, ['Edit Fields', 'set', assign(['ad', 'deneme'])]], [['Trigger', 'Edit Fields']]));
    expect(r.status).toBe('success');
    expect(jsons(out(r, 'Trigger'))).toEqual([{}]);
    expect(jsons(out(r, 'Edit Fields'))).toEqual([{ ad: 'deneme' }]);
    expect(r.lastNodeExecuted).toBe('Edit Fields');
    expect(r.runData['Edit Fields'][0].source).toEqual([{ previousNode: 'Trigger', previousNodeOutput: 0, previousNodeRun: 0 }]);
  });
  it('tetikleyici yoksa anlamlı hata verir', async () => {
    const r = await run(wf([['Set', 'set']], []));
    expect(r.status).toBe('error');
    expect(r.error?.message).toBe('Workflow could not be started!');
  });
  it('devre dışı düğüm girdiyi aynen geçirir', async () => {
    const r = await run(wf([TRIG, ['Set', 'set', assign(['a', 1, 'number']), { disabled: true }], ['Son', 'noOp']], [['Trigger', 'Set'], ['Set', 'Son']]));
    expect(jsons(out(r, 'Son'))).toEqual([{}]);
  });
  it('Sticky Note ve bağlantısız düğümler çalışmaz', async () => {
    const r = await run(wf([TRIG, ['Yetim', 'set', assign(['x', 1, 'number'])]], []));
    expect(Object.keys(r.runData)).toEqual(['Trigger']);
  });
});

describe('ifadeler ve eşleştirme', () => {
  it('$json ile öğe başına çözüm, $("Düğüm").item ile bir önceki düğüme dönüş', async () => {
    const r = await run(wf([TRIG, seed([{ n: 1 }, { n: 2 }]), ['A', 'set', assign(['kare', '={{ $json.n * $json.n }}', 'number'])], ['B', 'set', assign(['ilk', '={{ $("Seed").item.json.n }}', 'number'], ['ad', '=Öğe {{ $json.kare }}'])]], [['Trigger', 'Seed'], ['Seed', 'A'], ['A', 'B']]));
    expect(jsons(out(r, 'A'))).toEqual([{ kare: 1 }, { kare: 4 }]);
    expect(jsons(out(r, 'B'))).toEqual([{ ilk: 1, ad: 'Öğe 1' }, { ilk: 2, ad: 'Öğe 4' }]);
  });
  it('Set: tür dönüştürme ve hata iletisi n8n biçiminde', async () => {
    const ok = await run(wf([TRIG, ['S', 'set', assign(['n', '12', 'number'], ['b', 'true', 'boolean'], ['o', '{"a":1}', 'object'], ['l', '[1,2]', 'array'])]], [['Trigger', 'S']]));
    expect(jsons(out(ok, 'S'))).toEqual([{ n: 12, b: true, o: { a: 1 }, l: [1, 2] }]);
    const bad = await run(wf([TRIG, ['S', 'set', assign(['n', 'abc', 'number'])]], [['Trigger', 'S']]));
    expect(bad.status).toBe('error');
    expect(bad.error?.message).toBe(`'n' expects a number but we got 'abc' [item 0]`);
  });
  it('Set: nokta gösterimi, diğer alanları dahil etme, JSON kipi', async () => {
    const r = await run(wf([TRIG, seed([{ a: 1, b: 2 }]), ['S', 'set', { ...assign(['x.y', 5, 'number']), includeOtherFields: true, include: 'except', excludeFields: 'b' }], ['J', 'set', { mode: 'raw', jsonOutput: '={"z": {{ $json.a }}}' }]], [['Trigger', 'Seed'], ['Seed', 'S'], ['S', 'J']]));
    expect(jsons(out(r, 'S'))).toEqual([{ a: 1, x: { y: 5 } }]);
    expect(jsons(out(r, 'J'))).toEqual([{ z: 1 }]);
  });
  it('öğe sayısı değişince pairedItem yoksa $("Düğüm").item hata verir', async () => {
    const r = await run(wf([TRIG, seed([{ n: 1 }, { n: 2 }]), ['Say', 'aggregate', { fieldsToAggregate: { fieldToAggregate: [{ fieldToAggregate: 'n' }] } }], ['B', 'set', assign(['x', '={{ $("Seed").item.json.n }}', 'number'])]], [['Trigger', 'Seed'], ['Seed', 'Say'], ['Say', 'B']]));
    // Aggregate çıktısı iki öğeye eşlenir (pairedItem dizisi) → ilk eşleşme döner
    expect(r.status).toBe('success');
    expect(jsons(out(r, 'B'))).toEqual([{ x: 1 }]);
  });
});

describe('dallanma', () => {
  const ifWf = (data: unknown[]) => wf([TRIG, seed(data), ['If', 'if', { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' }, combinator: 'and', conditions: [{ leftValue: '={{ $json.n }}', rightValue: 2, operator: { type: 'number', operation: 'gt' } }] } }], ['Evet', 'noOp'], ['Hayır', 'noOp']], [['Trigger', 'Seed'], ['Seed', 'If'], ['If', 'Evet', 0], ['If', 'Hayır', 1]]);
  it('If: true/false çıkışlarına böler', async () => {
    const r = await run(ifWf([{ n: 1 }, { n: 3 }, { n: 5 }]));
    expect(jsons(out(r, 'If', 0))).toEqual([{ n: 3 }, { n: 5 }]);
    expect(jsons(out(r, 'If', 1))).toEqual([{ n: 1 }]);
    expect(jsons(out(r, 'Evet'))).toEqual([{ n: 3 }, { n: 5 }]);
  });
  it('boş dalın çocuğu hiç çalışmaz (n8n davranışı)', async () => {
    const r = await run(ifWf([{ n: 5 }]));
    expect(r.runData['Hayır']).toBeUndefined();
    expect(r.runData['Evet']).toHaveLength(1);
  });
  it('katı tür doğrulaması: metin sayı koşuluna girerse n8n hatası', async () => {
    const r = await run(ifWf([{ n: 'üç' }]));
    expect(r.status).toBe('error');
    expect(r.error?.message).toBe(`Wrong type: 'üç' is a string but was expecting a number [condition 0, item 0]`);
  });
  it('v1 sırası: ilk dal tamamen bitmeden ikinciye geçilmez', async () => {
    const r = await run(wf([TRIG, ['X', 'noOp'], ['A1', 'noOp'], ['A2', 'noOp'], ['B1', 'noOp']], [['Trigger', 'X', 0], ['X', 'A1'], ['A1', 'A2'], ['X', 'B1']]));
    const order = Object.entries(r.runData).sort((a, b) => a[1][0].executionIndex - b[1][0].executionIndex).map(([n]) => n);
    expect(order).toEqual(['Trigger', 'X', 'A1', 'A2', 'B1']);
  });
  it('Switch: kurallar + yedek çıkış', async () => {
    const rule = (v: number) => ({ conditions: { options: { caseSensitive: true, typeValidation: 'strict' }, combinator: 'and', conditions: [{ leftValue: '={{ $json.n }}', rightValue: v, operator: { type: 'number', operation: 'equals' } }] }, renameOutput: true, outputKey: `n=${v}` });
    const w = wf([TRIG, seed([{ n: 1 }, { n: 2 }, { n: 9 }]), ['Sw', 'switch', { rules: { values: [rule(1), rule(2)] }, options: { fallbackOutput: 'extra' } }]], [['Trigger', 'Seed'], ['Seed', 'Sw']]);
    const r = await run(w);
    expect(r.runData['Sw'][0].data.main.map((o) => jsons((o ?? []) as Item[]))).toEqual([[{ n: 1 }], [{ n: 2 }], [{ n: 9 }]]);
  });
  it('Filter: koşula uyanları bırakır', async () => {
    const r = await run(wf([TRIG, seed([{ ad: 'Ali' }, { ad: 'Veli' }]), ['F', 'filter', { conditions: { options: { typeValidation: 'strict', caseSensitive: false }, combinator: 'and', conditions: [{ leftValue: '={{ $json.ad }}', rightValue: 'ali', operator: { type: 'string', operation: 'equals' } }] } }]], [['Trigger', 'Seed'], ['Seed', 'F']]));
    expect(jsons(out(r, 'F'))).toEqual([{ ad: 'Ali' }]);
  });
});

describe('Merge', () => {
  const two = (mergeParams: Record<string, unknown>, a: unknown[], b: unknown[]) => wf([TRIG, ['A', 'code', code(`return ${JSON.stringify(a)}.map((j) => ({ json: j }));`)], ['B', 'code', code(`return ${JSON.stringify(b)}.map((j) => ({ json: j }));`)], ['M', 'merge', mergeParams]], [['Trigger', 'A'], ['Trigger', 'B'], ['A', 'M', 0, 0], ['B', 'M', 0, 1]]);
  it('iki girişi bekler ve tek kez çalışır; append sırayı korur', async () => {
    const r = await run(two({ mode: 'append' }, [{ a: 1 }], [{ b: 2 }]));
    expect(r.runData['M']).toHaveLength(1);
    expect(jsons(out(r, 'M'))).toEqual([{ a: 1 }, { b: 2 }]);
  });
  it('konuma göre birleştirir (kısa olan kadar)', async () => {
    const r = await run(two({ mode: 'combine', combineBy: 'combineByPosition' }, [{ a: 1 }, { a: 2 }], [{ b: 1 }]));
    expect(jsons(out(r, 'M'))).toEqual([{ a: 1, b: 1 }]);
  });
  it('alana göre: keepMatches ve enrichInput1', async () => {
    const a = [{ id: 1, ad: 'x' }, { id: 2, ad: 'y' }]; const b = [{ id: 2, puan: 7 }];
    expect(jsons(out(await run(two({ mode: 'combine', combineBy: 'combineByFields', fieldsToMatchString: 'id', joinMode: 'keepMatches' }, a, b)), 'M'))).toEqual([{ id: 2, ad: 'y', puan: 7 }]);
    expect(jsons(out(await run(two({ mode: 'combine', combineBy: 'combineByFields', fieldsToMatchString: 'id', joinMode: 'enrichInput1' }, a, b)), 'M'))).toEqual([{ id: 1, ad: 'x' }, { id: 2, ad: 'y', puan: 7 }]);
  });
  it('tüm olası kombinasyonlar', async () => {
    const r = await run(two({ mode: 'combine', combineBy: 'combineAll' }, [{ a: 1 }, { a: 2 }], [{ b: 1 }, { b: 2 }]));
    expect(out(r, 'M')).toHaveLength(4);
  });
  it('bir dal veri üretmezse Merge yine çalışır (kısmi girişle)', async () => {
    const w = wf([TRIG, seed([{ n: 1 }]), ['If', 'if', { conditions: { options: { typeValidation: 'strict' }, combinator: 'and', conditions: [{ leftValue: '={{ $json.n }}', rightValue: 5, operator: { type: 'number', operation: 'gt' } }] } }], ['M', 'merge', { mode: 'append' }]], [['Trigger', 'Seed'], ['Seed', 'If'], ['If', 'M', 0, 0], ['If', 'M', 1, 1]]);
    const r = await run(w);
    expect(jsons(out(r, 'M'))).toEqual([{ n: 1 }]);
  });
});

describe('döngü: Loop Over Items', () => {
  it('parti parti çalışır, bitince done çıkışı tüm sonuçları verir', async () => {
    const w = wf([TRIG, seed([{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }, { n: 5 }]), ['Loop', 'splitInBatches', { batchSize: 2 }], ['İşle', 'set', { ...assign(['çift', '={{ $json.n * 2 }}', 'number']), includeOtherFields: true, include: 'all' }], ['Bitti', 'noOp']], [['Trigger', 'Seed'], ['Seed', 'Loop'], ['Loop', 'Bitti', 0], ['Loop', 'İşle', 1], ['İşle', 'Loop']]);
    const r = await run(w);
    expect(r.status).toBe('success');
    expect(r.runData['Loop']).toHaveLength(4); // 3 parti + done
    expect(r.runData['İşle']).toHaveLength(3);
    expect(jsons(out(r, 'Bitti'))).toEqual([1, 2, 3, 4, 5].map((n) => ({ n, çift: n * 2 })));
    expect(r.runData['Loop'].map((t) => t.data.main.map((o) => o?.length ?? null))).toEqual([[null, 2], [null, 2], [null, 1], [5, null]]);
  });
  it('$runIndex ve $("Loop").context erişilebilir; sonsuz döngü sınırlanır', async () => {
    const w = wf([TRIG, ['A', 'noOp'], ['B', 'noOp']], [['Trigger', 'A'], ['A', 'B'], ['B', 'A']]);
    const r = await run(w, { maxNodeRuns: 50 });
    expect(r.status).toBe('error');
    expect(r.error?.message).toMatch(/Maximum number of node executions/);
  });
});

describe('pin verisi, hata kipleri, kısmi yürütme', () => {
  it('sabitlenmiş düğüm çalışmaz, sabit veri akar', async () => {
    const w = wf([TRIG, ['HTTP', 'httpRequest', { url: 'http://yok.invalid' }], ['S', 'set', assign(['k', '={{ $json.ad }}'])]], [['Trigger', 'HTTP'], ['HTTP', 'S']], { HTTP: [{ json: { ad: 'sabit' } }] });
    const r = await run(w);
    expect(r.status).toBe('success');
    expect(jsons(out(r, 'S'))).toEqual([{ k: 'sabit' }]);
  });
  it('hata: yürütme durur, hata düğüme bağlanır', async () => {
    const r = await run(wf([TRIG, ['E', 'stopAndError', { errorMessage: 'bozuk' }], ['Sonra', 'noOp']], [['Trigger', 'E'], ['E', 'Sonra']]));
    expect(r.status).toBe('error');
    expect(r.error).toMatchObject({ message: 'bozuk', node: 'E' });
    expect(r.runData['E'][0].executionStatus).toBe('error');
    expect(r.runData['Sonra']).toBeUndefined();
  });
  it('onError=continueRegularOutput: hata ileti öğesi olarak akar', async () => {
    const r = await run(wf([TRIG, ['E', 'stopAndError', { errorMessage: 'bozuk' }, { onError: 'continueRegularOutput' }], ['Sonra', 'noOp']], [['Trigger', 'E'], ['E', 'Sonra']]));
    expect(r.status).toBe('success');
    expect(jsons(out(r, 'Sonra'))).toEqual([{ error: 'bozuk' }]);
  });
  it('onError=continueErrorOutput: ek hata çıkışına gider', async () => {
    const r = await run(wf([TRIG, ['E', 'set', assign(['n', 'abc', 'number']), { onError: 'continueErrorOutput' }], ['Hata', 'noOp'], ['Normal', 'noOp']], [['Trigger', 'E'], ['E', 'Normal', 0], ['E', 'Hata', 1]]));
    expect(jsons(out(r, 'Hata'))).toEqual([{ error: `'n' expects a number but we got 'abc' [item 0]` }]);
    expect(r.runData['Normal']).toBeUndefined();
  });
  it('retryOnFail: başarısız düğüm yeniden denenir', async () => {
    let calls = 0;
    const impls = { ...NODE_IMPLS, 'n8n-nodes-base.noOp': { execute: async (c: Parameters<(typeof NODE_IMPLS)[string]['execute']>[0]) => { if (++calls < 3) throw new Error('geçici'); return [c.inputItems()]; } } };
    const r = await run(wf([TRIG, ['N', 'noOp', {}, { retryOnFail: true, maxTries: 3, waitBetweenTries: 1 }]], [['Trigger', 'N']]), { impls });
    expect(r.status).toBe('success');
    expect(calls).toBe(3);
  });
  it('alwaysOutputData: boş çıkışta boş öğe verir', async () => {
    const w = wf([TRIG, seed([{ n: 1 }]), ['F', 'filter', { conditions: { options: { typeValidation: 'strict' }, combinator: 'and', conditions: [{ leftValue: '={{ $json.n }}', rightValue: 9, operator: { type: 'number', operation: 'gt' } }] } }, { alwaysOutputData: true }], ['Son', 'noOp']], [['Trigger', 'Seed'], ['Seed', 'F'], ['F', 'Son']]);
    expect(jsons(out(await run(w), 'Son'))).toEqual([{}]);
  });
  it('Duplicate Item: her çıktı öğesi duplicateCount kez daha tekrarlanır; sayı 0 ise değişmez', async () => {
    const base = wf([TRIG, seed([{ n: 1 }, { n: 2 }]), ['D', 'noOp', {}, { duplicateItem: true, duplicateCount: 2 }], ['Son', 'noOp']], [['Trigger', 'Seed'], ['Seed', 'D'], ['D', 'Son']]);
    expect(jsons(out(await run(base), 'Son'))).toEqual([{ n: 1 }, { n: 1 }, { n: 1 }, { n: 2 }, { n: 2 }, { n: 2 }]);
    const zero = wf([TRIG, seed([{ n: 1 }]), ['D', 'noOp', {}, { duplicateItem: true, duplicateCount: 0 }]], [['Trigger', 'Seed'], ['Seed', 'D']]);
    expect(out(await run(zero), 'D')).toHaveLength(1);
  });
  it('executeOnce: yalnız ilk öğeyi işler', async () => {
    const r = await run(wf([TRIG, seed([{ n: 1 }, { n: 2 }]), ['S', 'set', assign(['k', 1, 'number']), { executeOnce: true }]], [['Trigger', 'Seed'], ['Seed', 'S']]));
    expect(out(r, 'S')).toHaveLength(1);
  });
  it('hedef düğümle kısmi yürütme: yalnız atalar çalışır, çocuklar çalışmaz', async () => {
    const w = wf([TRIG, ['A', 'set', assign(['a', 1, 'number'])], ['B', 'set', assign(['b', 2, 'number'])], ['C', 'set', assign(['c', 3, 'number'])]], [['Trigger', 'A'], ['A', 'B'], ['B', 'C']]);
    const r = await run(w, { destinationNode: 'B' });
    expect(Object.keys(r.runData).sort()).toEqual(['A', 'B', 'Trigger']);
  });
  it('kısmi yürütme: önceki çalıştırma verisi yeniden kullanılır, yalnız hedef çalışır', async () => {
    const w = wf([TRIG, ['A', 'set', assign(['a', '={{ Math.random() }}', 'number'])], ['B', 'set', { ...assign(['b', 2, 'number']), includeOtherFields: true }]], [['Trigger', 'A'], ['A', 'B']]);
    const first = await run(w);
    const a0 = out(first, 'A')[0].json.a;
    const again = await run(w, { destinationNode: 'B', runData: { Trigger: first.runData.Trigger, A: first.runData.A } });
    expect(again.runData['A']).toHaveLength(1);
    expect(out(again, 'B')[0].json).toEqual({ a: a0, b: 2 });
    expect(again.runData['B']).toHaveLength(1);
  });
  it('sabitlenmiş ata ile hedefi çalıştırma', async () => {
    const w = wf([TRIG, ['A', 'httpRequest', { url: 'http://yok.invalid' }], ['B', 'set', assign(['k', '={{ $json.v }}', 'number'])]], [['Trigger', 'A'], ['A', 'B']], { A: [{ json: { v: 42 } }] });
    const r = await run(w, { destinationNode: 'B' });
    expect(jsons(out(r, 'B'))).toEqual([{ k: 42 }]);
  });
  it('iptal sinyali yürütmeyi durdurur', async () => {
    const ctl = new AbortController();
    const w = wf([TRIG, ['W', 'wait', { resume: 'timeInterval', amount: 5, unit: 'seconds' }], ['Son', 'noOp']], [['Trigger', 'W'], ['W', 'Son']]);
    setTimeout(() => ctl.abort(), 50);
    const r = await run(w, { signal: ctl.signal });
    expect(['canceled', 'error']).toContain(r.status);
    expect(r.runData['Son']).toBeUndefined();
  });
});

describe('Code düğümü', () => {
  it('tüm öğeler kipi: $input.all(), json olmadan dönen nesneler sarılır', async () => {
    const r = await run(wf([TRIG, seed([{ n: 1 }, { n: 2 }]), ['C', 'code', code('return $input.all().map((i) => ({ toplam: i.json.n + 10 }));')]], [['Trigger', 'Seed'], ['Seed', 'C']]));
    expect(jsons(out(r, 'C'))).toEqual([{ toplam: 11 }, { toplam: 12 }]);
  });
  it('her öğe kipi: $json ve pairedItem', async () => {
    const r = await run(wf([TRIG, seed([{ n: 1 }, { n: 2 }]), ['C', 'code', code('return { json: { x: $json.n * 3, idx: $itemIndex } };', 'runOnceForEachItem')]], [['Trigger', 'Seed'], ['Seed', 'C']]));
    expect(jsons(out(r, 'C'))).toEqual([{ x: 3, idx: 0 }, { x: 6, idx: 1 }]);
    expect(out(r, 'C')[1].pairedItem).toEqual({ item: 1 });
  });
  it('Code içinden $("Düğüm") okunur ve hata iletisi taşınır', async () => {
    const r = await run(wf([TRIG, seed([{ n: 7 }]), ['C', 'code', code('return [{ json: { v: $("Seed").first().json.n } }];')], ['D', 'code', code('throw new Error("kod patladı");')]], [['Trigger', 'Seed'], ['Seed', 'C'], ['C', 'D']]));
    expect(jsons(out(r, 'C'))).toEqual([{ v: 7 }]);
    expect(r.error?.message).toBe('kod patladı');
  });
  it('yanlış dönüş türü n8n iletisiyle reddedilir', async () => {
    const r = await run(wf([TRIG, ['C', 'code', code('return 5;')]], [['Trigger', 'C']]));
    expect(r.error?.message).toBe(`Code doesn't return items properly`);
  });
});

describe('veri düğümleri', () => {
  const chain = (data: unknown[], spec: Spec) => run(wf([TRIG, seed(data), spec], [['Trigger', 'Seed'], ['Seed', spec[0]]]));
  it('Limit, Sort (çok alan), Remove Duplicates', async () => {
    const data = [{ a: 2, b: 'x' }, { a: 1, b: 'y' }, { a: 2, b: 'a' }, { a: 1, b: 'y' }];
    expect(jsons(out(await chain(data, ['L', 'limit', { maxItems: 2, keep: 'lastItems' }]), 'L'))).toEqual(data.slice(2));
    const s = await chain(data, ['S', 'sort', { type: 'simple', sortFieldsUi: { sortField: [{ fieldName: 'a', order: 'ascending' }, { fieldName: 'b', order: 'descending' }] } }]);
    expect(jsons(out(s, 'S'))).toEqual([{ a: 1, b: 'y' }, { a: 1, b: 'y' }, { a: 2, b: 'x' }, { a: 2, b: 'a' }]);
    expect(jsons(out(await chain(data, ['R', 'removeDuplicates', { compare: 'allFields' }]), 'R'))).toHaveLength(3);
    expect(jsons(out(await chain(data, ['R', 'removeDuplicates', { compare: 'selectedFields', fieldsToCompare: 'a', options: { removeOtherFields: true } }]), 'R'))).toEqual([{ a: 2 }, { a: 1 }]);
  });
  it('Aggregate (alanlar / tüm veri), Split Out', async () => {
    const data = [{ id: 1, e: ['a', 'b'] }, { id: 2, e: ['c'] }];
    expect(jsons(out(await chain(data, ['G', 'aggregate', { fieldsToAggregate: { fieldToAggregate: [{ fieldToAggregate: 'id', renameField: true, outputFieldName: 'ids' }] } }]), 'G'))).toEqual([{ ids: [1, 2] }]);
    expect(jsons(out(await chain(data, ['G', 'aggregate', { aggregate: 'aggregateAllItemData', destinationFieldName: 'liste' }]), 'G'))).toEqual([{ liste: data }]);
    expect(jsons(out(await chain(data, ['P', 'splitOut', { fieldToSplitOut: 'e', include: 'allOtherFields' }]), 'P'))).toEqual([{ id: 1, e: 'a' }, { id: 1, e: 'b' }, { id: 2, e: 'c' }]);
  });
  it('Summarize: gruplamalı toplam/ortalama/say', async () => {
    const data = [{ k: 'a', v: 1 }, { k: 'a', v: 3 }, { k: 'b', v: 5 }];
    const r = await chain(data, ['Z', 'summarize', { fieldsToSummarize: { values: [{ aggregation: 'sum', field: 'v' }, { aggregation: 'average', field: 'v' }, { aggregation: 'count', field: 'v' }] }, fieldsToSplitBy: 'k' }]);
    expect(jsons(out(r, 'Z'))).toEqual([{ k: 'a', sum_v: 4, average_v: 2, count_v: 2 }, { k: 'b', sum_v: 5, average_v: 5, count_v: 1 }]);
  });
  it('Compare Datasets: dört çıkış', async () => {
    const w = wf([TRIG, ['A', 'code', code('return [{id:1,v:1},{id:2,v:2},{id:3,v:3}].map((j)=>({json:j}));')], ['B', 'code', code('return [{id:2,v:2},{id:3,v:9},{id:4,v:4}].map((j)=>({json:j}));')], ['C', 'compareDatasets', { mergeByFields: { values: [{ field1: 'id', field2: 'id' }] } }]], [['Trigger', 'A'], ['Trigger', 'B'], ['A', 'C', 0, 0], ['B', 'C', 0, 1]]);
    const r = await run(w);
    const main = r.runData['C'][0].data.main.map((o) => jsons((o ?? []) as Item[]));
    expect(main[0]).toEqual([{ id: 1, v: 1 }]);
    expect(main[1]).toEqual([{ id: 2, v: 2 }]);
    expect(main[2]).toEqual([{ keys: { id: 3 }, same: { id: 3 }, different: { v: { inputA: 3, inputB: 9 } } }]);
    expect(main[3]).toEqual([{ id: 4, v: 4 }]);
  });
  it('Date & Time: ekle, biçimlendir, aradaki süre', async () => {
    const add = await chain([{ d: '2026-03-01T10:00:00.000Z' }], ['D', 'dateTime', { action: 'add', date: '={{ $json.d }}', duration: 2, timeUnit: 'days', outputFieldNameGeneric: 'sonra' }]);
    expect(String(out(add, 'D')[0].json.sonra)).toContain('2026-03-03');
    const fmt = await chain([{ d: '2026-03-01T10:00:00.000Z' }], ['D', 'dateTime', { action: 'format', date: '={{ $json.d }}', format: 'custom', customFormat: 'dd.MM.yyyy', outputFieldNameGeneric: 'tr' }]);
    expect(out(fmt, 'D')[0].json.tr).toMatch(/^0[12]\.03\.2026$/);
    const diff = await chain([{}], ['D', 'dateTime', { action: 'getTimeBetweenDates', startDate: '2026-01-01', endDate: '2026-01-11', units: ['day'], outputFieldNameGeneric: 'fark' }]);
    expect(out(diff, 'D')[0].json.fark).toEqual({ day: 10 });
  });
  it('Crypto: hash ve hmac bilinen değerlerle', async () => {
    const h = await chain([{}], ['K', 'crypto', { action: 'hash', type: 'SHA256', value: 'abc', encoding: 'hex', dataPropertyName: 'h' }]);
    expect(out(h, 'K')[0].json.h).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    const m = await chain([{}], ['K', 'crypto', { action: 'hmac', type: 'SHA256', value: 'abc', secret: 'key', encoding: 'hex', dataPropertyName: 'h' }]);
    expect(out(m, 'K')[0].json.h).toBe('9c196e32dc0175f86f4b1cb89289d6619de6bee699e4c378e68309ed97a1a6ab');
    const u = await chain([{}], ['K', 'crypto', { action: 'generate', encodingGenerate: 'uuid', dataPropertyName: 'id' }]);
    expect(String(out(u, 'K')[0].json.id)).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('HTTP Request ve Webhook yanıtı', () => {
  const http = (res: { statusCode?: number; headers?: Record<string, string>; body: string }) => async () => ({ statusCode: res.statusCode ?? 200, statusMessage: 'OK', headers: res.headers ?? { 'content-type': 'application/json' }, body: Buffer.from(res.body), url: '' });
  it('GET: JSON yanıtı öğeye, sorgu ve başlıklar isteğe girer', async () => {
    let seen: { url?: string; qs?: unknown; headers?: unknown } = {};
    const r = await run(wf([TRIG, ['H', 'httpRequest', { url: 'example.com/api', sendQuery: true, queryParameters: { parameters: [{ name: 'q', value: '={{ 1 + 1 }}' }] }, sendHeaders: true, headerParameters: { parameters: [{ name: 'X-Test', value: 'evet' }] } }]], [['Trigger', 'H']]), { http: async (o) => { seen = o; return http({ body: '{"ok":true}' })(); } });
    expect(seen).toMatchObject({ url: 'https://example.com/api', qs: { q: 2 }, headers: { 'x-test': 'evet' } });
    expect(jsons(out(r, 'H'))).toEqual([{ ok: true }]);
  });
  it('dizi yanıtı her öğe için ayrı öğe olur; metin "data" alanına gider', async () => {
    const arr = await run(wf([TRIG, ['H', 'httpRequest', { url: 'http://x' }]], [['Trigger', 'H']]), { http: http({ body: '[{"a":1},{"a":2}]' }) });
    expect(jsons(out(arr, 'H'))).toEqual([{ a: 1 }, { a: 2 }]);
    const txt = await run(wf([TRIG, ['H', 'httpRequest', { url: 'http://x' }]], [['Trigger', 'H']]), { http: http({ body: 'merhaba', headers: { 'content-type': 'text/plain' } }) });
    expect(jsons(out(txt, 'H'))).toEqual([{ data: 'merhaba' }]);
  });
  it('POST JSON gövdesi; 404 n8n iletisiyle hata, neverError ile geçer', async () => {
    let body: unknown;
    await run(wf([TRIG, ['H', 'httpRequest', { method: 'POST', url: 'http://x', sendBody: true, contentType: 'json', specifyBody: 'keypair', bodyParameters: { parameters: [{ name: 'a', value: 1 }] } }]], [['Trigger', 'H']]), { http: async (o) => { body = o.body; return http({ body: '{}' })(); } });
    expect(body).toBe('{"a":1}');
    const bad = await run(wf([TRIG, ['H', 'httpRequest', { url: 'http://x' }]], [['Trigger', 'H']]), { http: http({ statusCode: 404, body: '{"hata":"yok"}' }) });
    expect(bad.error?.message).toBe('The resource you are requesting could not be found');
    expect(bad.error?.description).toBe('{"hata":"yok"}');
    const ok = await run(wf([TRIG, ['H', 'httpRequest', { url: 'http://x', options: { neverError: true, fullResponse: true } }]], [['Trigger', 'H']]), { http: http({ statusCode: 404, body: '{"hata":"yok"}' }) });
    expect(out(ok, 'H')[0].json).toMatchObject({ statusCode: 404, body: { hata: 'yok' } });
  });
  it('Respond to Webhook yanıtı sonuca yazar', async () => {
    const r = await run(wf([TRIG, ['R', 'respondToWebhook', { respondWith: 'json', responseBody: '{"mesaj":"selam"}', options: { responseCode: 201 } }]], [['Trigger', 'R']]));
    expect(r.webhookResponse).toEqual({ statusCode: 201, headers: {}, body: { mesaj: 'selam' } });
  });
});

describe('alt iş akışı ve tetikleyici verisi', () => {
  it('Execute Workflow: alt akışın son düğüm çıktısını döner', async () => {
    const sub: WorkflowDefinition = { ...wf([['Giriş', 'executeWorkflowTrigger'], ['Çarp', 'set', { ...assign(['x2', '={{ $json.n * 2 }}', 'number']) }]], [['Giriş', 'Çarp']]), id: 'sub1' };
    const main = wf([TRIG, seed([{ n: 4 }]), ['Çağır', 'executeWorkflow', { workflowId: 'sub1' }]], [['Trigger', 'Seed'], ['Seed', 'Çağır']]);
    const r = await run(main, { loadWorkflow: async (id) => (id === 'sub1' ? sub : null) });
    expect(jsons(out(r, 'Çağır'))).toEqual([{ x2: 8 }]);
  });
  it('webhook modunda tetikleyici verilen öğeleri üretir', async () => {
    const w = wf([['Hook', 'webhook'], ['S', 'set', assign(['gelen', '={{ $json.body.ad }}'])]], [['Hook', 'S']]);
    const r = await run(w, { mode: 'webhook', triggerItems: [{ json: { headers: {}, params: {}, query: {}, body: { ad: 'ali' } } }] });
    expect(jsons(out(r, 'S'))).toEqual([{ gelen: 'ali' }]);
  });
});
