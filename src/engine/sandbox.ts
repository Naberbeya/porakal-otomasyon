// İfade ve Code düğümü sandbox'ı. vm bağlamına ana süreçten yalnız JSON dizgeleri girer (bkz. sandbox-bootstrap.js).
// Not: vm modülü kötü niyetli kod için tam bir güvenlik sınırı değildir; kapsam, bağlamdaki nesnelerin ana süreç gerçeğine ulaşamamasıyla sınırlıdır (SPEC "bilinen sınırlar").
import vm from 'node:vm';
import { BOOTSTRAP_SOURCE, LUXON_SOURCE } from './luxon-src';
import type { Item, RunData, SourceInfo } from './types';

export class ExpressionError extends Error {
  constructor(message: string, public description?: string) { super(message); this.name = 'ExpressionError'; }
}

export interface SandboxMeta {
  workflow: { id?: string; name?: string; active?: boolean };
  execution: { id?: string; mode: 'test' | 'production'; resumeUrl?: string; customData?: Record<string, unknown> };
  vars: Record<string, string>;
  env: Record<string, string>;
  timezone?: string;
}

export interface SandboxNode {
  name: string;
  runIndex: number;
  position?: [number, number];
  input: Item[];
  inputSources: Array<SourceInfo | null>;
  params: Record<string, unknown>;
}

const decode = (r: unknown): unknown => {
  if (r === 'U') return undefined;
  if (typeof r === 'string' && r[0] === 'J') return JSON.parse(r.slice(1));
  throw new ExpressionError('Sandbox returned an unexpected value');
};

/** Bağlamdan fırlayan hatalar başka bir gerçekten gelir; yalnız ileti/ad okunur. */
const wrap = (e: unknown): ExpressionError => {
  const msg = typeof e === 'object' && e !== null && 'message' in e ? String((e as { message: unknown }).message) : String(e);
  const name = typeof e === 'object' && e !== null && 'name' in e ? String((e as { name: unknown }).name) : '';
  if (/timed out/i.test(msg)) return new ExpressionError('Expression timed out');
  return new ExpressionError(name === 'SyntaxError' ? `Invalid syntax: ${msg}` : msg);
};

export class Sandbox {
  private ctx: vm.Context & Record<string, unknown>;
  private tplScript = new vm.Script('__tpl(__a, __b)');
  private codeScript = new vm.Script('__code(__a, __b, __c)');
  private logsScript = new vm.Script('__takeLogs()');

  constructor(private timeoutMs = 5000) {
    this.ctx = vm.createContext(Object.create(null), { codeGeneration: { strings: true, wasm: false } }) as vm.Context & Record<string, unknown>;
    new vm.Script(LUXON_SOURCE).runInContext(this.ctx);
    new vm.Script(BOOTSTRAP_SOURCE).runInContext(this.ctx);
  }

  private call(name: string, arg: string) { new vm.Script(`${name}(__a)`).runInContext(Object.assign(this.ctx, { __a: arg }), { timeout: this.timeoutMs }); }
  setMeta(meta: SandboxMeta) { this.call('__setMeta', JSON.stringify(meta)); }
  setRun(run: RunData, params: Record<string, Record<string, unknown>> = {}) {
    const shaped: Record<string, { params?: unknown; runs: Array<{ main: Array<Item[] | null>; source: Array<SourceInfo | null> }> }> = {};
    for (const [name, runs] of Object.entries(run)) shaped[name] = { params: params[name], runs: runs.map((r) => ({ main: r.data.main, source: r.source })) };
    this.call('__setRun', JSON.stringify(shaped));
  }
  setNode(node: SandboxNode) { this.call('__setNode', JSON.stringify(node)); }

  /** `={{ … }}` içindeki başında "=" olmayan şablonu çözer. */
  evalTemplate(template: string, itemIndex: number): unknown {
    try {
      Object.assign(this.ctx, { __a: template, __b: itemIndex });
      return decode(this.tplScript.runInContext(this.ctx, { timeout: this.timeoutMs }));
    } catch (e) { throw wrap(e); }
  }

  /** Code düğümü gövdesini çalıştırır; dönüş değeri JSON olarak geri verilir. */
  async runCode(code: string, itemIndex = 0): Promise<{ value: unknown; logs: string }> {
    try {
      Object.assign(this.ctx, { __a: code, __b: 'all', __c: itemIndex });
      const promise = this.codeScript.runInContext(this.ctx, { timeout: this.timeoutMs }) as Promise<unknown>;
      const value = decode(await promise);
      return { value, logs: String(this.logsScript.runInContext(this.ctx)) };
    } catch (e) {
      const logs = String(this.logsScript.runInContext(this.ctx));
      const err = wrap(e) as ExpressionError & { logs?: string };
      err.logs = logs;
      throw err;
    }
  }
}
