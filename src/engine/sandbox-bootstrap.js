// Sandbox bağlamının İÇİNDE çalışır (vm.createContext). Ana süreçten hiçbir nesne/işlev bu bağlama verilmez; veri yalnız JSON dizgesi olarak girer.
// Böylece ifadeler `this.constructor.constructor('return process')()` ile ana sürece ulaşamaz.
(function (g) {
  'use strict';
  const { DateTime, Duration, Settings } = g.luxon;
  let RUN = {}, NODE = { name: '', runIndex: 0, input: [], inputSources: [], params: {} }, WF = {}, EXEC = {}, VARS = {}, ENV = {};
  let IDX = 0;
  const LOGS = [];

  g.console = {
    log: (...a) => { LOGS.push(a.map((x) => (typeof x === 'string' ? x : safeJson(x))).join(' ')); },
  };
  g.console.info = g.console.warn = g.console.error = g.console.debug = g.console.log;
  g.__takeLogs = () => LOGS.splice(0, LOGS.length).join('\n');

  function safeJson(v) { try { return JSON.stringify(v); } catch (e) { return String(v); } }
  const arr = (x) => (Array.isArray(x) ? x : []);

  g.__setRun = (j) => { RUN = JSON.parse(j); };
  g.__setNode = (j) => { NODE = JSON.parse(j); };
  g.__setMeta = (j) => {
    const m = JSON.parse(j);
    WF = m.workflow || {}; EXEC = m.execution || {}; VARS = m.vars || {}; ENV = m.env || {};
    Settings.defaultZone = m.timezone || 'system';
  };

  // ---- n8n değişkenleri ----
  const inputItems = () => NODE.input || [];
  const prevSource = () => (NODE.inputSources && NODE.inputSources[0]) || null;

  function normPaired(p) {
    if (p === undefined || p === null) return [];
    if (typeof p === 'number') return [{ item: p, input: 0 }];
    if (Array.isArray(p)) return p;
    return [p];
  }

  /** Geçerli girdi öğesinden başlayıp pairedItem zincirini geri izleyerek `target` düğümünün çıktı öğesini bulur. */
  function pairedItem(target, itemIndex) {
    let cur = inputItems()[itemIndex];
    let src = prevSource();
    if (!cur) throw new Error('Paired item data for item ' + itemIndex + ' is unavailable');
    for (let guard = 0; guard < 500 && cur && src; guard++) {
      if (src.previousNode === target) return cur;
      const prevRun = RUN[src.previousNode] && RUN[src.previousNode].runs[src.previousNodeRun || 0];
      const links = normPaired(cur.pairedItem);
      if (!prevRun || !links.length) {
        throw new Error("Paired item data for item from node '" + src.previousNode + "' is unavailable. Ensure 'Add Node' output items carry paired item information.");
      }
      const link = links[0];
      const nextSrc = prevRun.source[link.input || 0];
      if (!nextSrc) break;
      const out = RUN[nextSrc.previousNode] && RUN[nextSrc.previousNode].runs[nextSrc.previousNodeRun || 0];
      const group = out && arr(out.main[nextSrc.previousNodeOutput || 0]);
      cur = group && group[link.item];
      src = nextSrc;
    }
    throw new Error("Can't get data for expression: referenced node '" + target + "' is not connected to the current item (paired item data unavailable)");
  }

  function runOf(name, runIndex) {
    const nd = RUN[name];
    if (!nd || !nd.runs.length) throw new Error("Referenced node '" + name + "' is unexecuted");
    const r = nd.runs[runIndex === undefined || runIndex < 0 ? nd.runs.length - 1 : runIndex];
    if (!r) throw new Error("Node '" + name + "' has no run with index " + runIndex);
    return r;
  }
  function itemsOf(name, branch, runIndex) { return arr(runOf(name, runIndex).main[branch || 0]); }

  function nodeRef(name) {
    return {
      all: (branch, run) => itemsOf(name, branch, run),
      first: (branch, run) => itemsOf(name, branch, run)[0],
      last: (branch, run) => { const a = itemsOf(name, branch, run); return a[a.length - 1]; },
      get item() { return pairedItem(name, IDX); },
      itemMatching: (i) => pairedItem(name, i),
      get isExecuted() { return !!(RUN[name] && RUN[name].runs.length); },
      get params() { return (RUN[name] && RUN[name].params) || {}; },
      context: {},
    };
  }

  const $node = new Proxy({}, {
    get(_t, name) {
      if (typeof name !== 'string') return undefined;
      const r = runOf(name);
      const first = arr(r.main[0])[0] || {};
      return { json: first.json, binary: first.binary, parameter: (RUN[name] && RUN[name].params) || {}, runIndex: RUN[name].runs.length - 1, context: {} };
    },
  });

  const vars = {
    '$': (name) => nodeRef(name),
    '$node': $node,
    '$items': (name, outputIndex, runIndex) => {
      const n = name || (prevSource() && prevSource().previousNode);
      return itemsOf(n, outputIndex || 0, runIndex === undefined ? -1 : runIndex);
    },
    '$if': (c, a, b) => (c ? a : b),
    '$min': (...n) => Math.min(...n.flat()),
    '$max': (...n) => Math.max(...n.flat()),
    '$ifEmpty': (v, fb) => (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && v && !Array.isArray(v) && !Object.keys(v).length) ? fb : v),
  };
  const NAMES = ['$', '$json', '$binary', '$input', '$node', '$items', '$now', '$today', '$workflow', '$execution', '$env', '$vars', '$runIndex', '$itemIndex', '$prevNode', '$parameter', '$position', '$if', '$min', '$max', '$ifEmpty', 'DateTime', 'Duration'];

  function scope() {
    const cur = inputItems()[IDX] || {};
    const now = DateTime.now();
    const src = prevSource();
    return [
      vars['$'], cur.json, cur.binary,
      { all: () => inputItems(), first: () => inputItems()[0], last: () => inputItems()[inputItems().length - 1], item: cur, params: NODE.params || {}, context: {} },
      vars['$node'], vars['$items'], now, now.startOf('day'), WF, EXEC, ENV, VARS,
      NODE.runIndex || 0, IDX, src ? { name: src.previousNode, outputIndex: src.previousNodeOutput || 0, runIndex: src.previousNodeRun || 0 } : undefined,
      NODE.params || {}, NODE.position || [0, 0], vars['$if'], vars['$min'], vars['$max'], vars['$ifEmpty'], DateTime, Duration,
    ];
  }

  const compiled = new Map();
  function compile(expr) {
    let fn = compiled.get(expr);
    if (!fn) { fn = new Function(...NAMES, 'return (' + expr + '\n);'); compiled.set(expr, fn); }
    return fn;
  }
  const evalOne = (expr) => compile(expr).apply(undefined, scope());

  const str = (v) => (typeof v === 'object' && v !== null && !Array.isArray(v) ? '[object Object]' : String(v));

  /** "=Merhaba {{ $json.ad }}" (başındaki "=" ana süreçte atılır). Tek bir {{ }} ise ham değer, karışıksa dizge döner. */
  g.__tpl = (tpl, idx) => {
    IDX = idx;
    const re = /\{\{([\s\S]*?)\}\}/g;
    const ms = [...tpl.matchAll(re)];
    if (!ms.length) return out(tpl);
    if (ms.length === 1 && ms[0][0] === tpl) return out(evalOne(ms[0][1]));
    let res = '', last = 0;
    for (const m of ms) { res += tpl.slice(last, m.index) + str(evalOne(m[1])); last = m.index + m[0].length; }
    return out(res + tpl.slice(last));
  };

  function out(v) {
    if (v === undefined) return 'U';
    if (typeof v === 'function') throw new Error('Expression returned a function');
    return 'J' + JSON.stringify(v);
  }

  // ---- Code düğümü ----
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  g.__code = async (code, mode, idx) => {
    IDX = idx || 0;
    const sc = scope();
    const fn = new AsyncFunction(...NAMES, code);
    if (mode === 'each') return out(await fn.apply(undefined, sc));
    return out(await fn.apply(undefined, sc));
  };

  // ---- Veri dönüştürme işlevleri (n8n "Data transformation functions" alt kümesi) ----
  const def = (proto, name, fn) => Object.defineProperty(proto, name, { value: fn, writable: true, configurable: true, enumerable: false });
  const defs = (proto, o) => Object.keys(o).forEach((k) => def(proto, k, o[k]));
  const toDT = (v, fmt) => {
    if (DateTime.isDateTime(v)) return v;
    if (v instanceof Date) return DateTime.fromJSDate(v);
    if (typeof v === 'number') return DateTime.fromMillis(v);
    const s = String(v);
    const d = fmt ? DateTime.fromFormat(s, fmt) : DateTime.fromISO(s, { setZone: true });
    return d.isValid ? d : DateTime.fromJSDate(new Date(s));
  };
  const words = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[\s_\-]+/).filter(Boolean);

  defs(String.prototype, {
    isEmpty() { return this.length === 0; },
    isNotEmpty() { return this.length > 0; },
    toTitleCase() { return String(this).replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase()); },
    toSentenceCase() { return String(this).replace(/\w\S*/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).replace(/\s+/g, ' ').replace(/(^\w|[.!?]\s+\w)/g, (c) => c.toUpperCase()); },
    toSnakeCase() { return words(String(this)).map((w) => w.toLowerCase()).join('_'); },
    toInt(radix) { const n = parseInt(this, radix || 10); if (isNaN(n)) throw new Error('Cannot convert "' + this + '" to a number'); return n; },
    toFloat() { const n = parseFloat(this); if (isNaN(n)) throw new Error('Cannot convert "' + this + '" to a number'); return n; },
    toDecimalNumber() { return String(this).toFloat(); },
    toWholeNumber() { return Math.round(String(this).toFloat()); },
    toBoolean() { const s = String(this).trim().toLowerCase(); if (['true', '1', 'yes', 'y', 't'].includes(s)) return true; if (['false', '0', 'no', 'n', 'f', ''].includes(s)) return false; throw new Error('Cannot convert "' + this + '" to a boolean'); },
    toDateTime(fmt) { const d = toDT(String(this), fmt); if (!d.isValid) throw new Error('Cannot convert "' + this + '" to a date'); return d; },
    extractEmail() { const m = String(this).match(/[^\s<>()\[\],;:"']+@[^\s<>()\[\],;:"']+\.[a-z]{2,}/i); return m ? m[0] : undefined; },
    extractDomain() { const m = String(this).match(/^(?:[a-z]+:\/\/)?(?:[^@\/]*@)?([^\/:?#]+)/i); return m ? m[1] : undefined; },
    extractUrl() { const m = String(this).match(/https?:\/\/[^\s]+/i); return m ? m[0] : undefined; },
    extractUrlPath() { const m = String(this).match(/^(?:[a-z]+:\/\/)?[^\/?#]*(\/[^?#]*)?/i); return m && m[1] ? m[1] : ''; },
    isEmail() { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(this)); },
    isUrl() { return /^[a-z][a-z0-9+.-]*:\/\/[^\s]+$/i.test(String(this)); },
    isDomain() { return /^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(String(this)); },
    isNumeric() { return String(this).trim() !== '' && !isNaN(Number(this)); },
    removeTags() { return String(this).replace(/<[^>]*>/g, ''); },
    removeMarkdown() { return String(this).replace(/(\*\*|__|\*|_|`|~~)/g, '').replace(/^#{1,6}\s+/gm, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1'); },
    replaceSpecialChars() { return String(this).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/ı/g, 'i').replace(/İ/g, 'I'); },
    urlEncode(all) { return all ? encodeURIComponent(this) : encodeURI(this); },
    urlDecode(all) { return all ? decodeURIComponent(this) : decodeURI(this); },
    base64Encode() { return btoaUtf8(String(this)); },
    base64Decode() { return atobUtf8(String(this)); },
    quote(mark) { const q = mark || '"'; return q + String(this).replace(new RegExp(q, 'g'), '\\' + q) + q; },
    parseJson() { return JSON.parse(this); },
    toJsonString() { return JSON.stringify(String(this)); },
  });
  const btoaUtf8 = (s) => { const b = unescape(encodeURIComponent(s)); return typeof btoa === 'function' ? btoa(b) : b; };
  const atobUtf8 = (s) => decodeURIComponent(escape(typeof atob === 'function' ? atob(s) : s));

  defs(Number.prototype, {
    abs() { return Math.abs(this); }, ceil() { return Math.ceil(this); }, floor() { return Math.floor(this); },
    round(d) { const f = Math.pow(10, d || 0); return Math.round(Number(this) * f) / f; },
    isEven() { return Number(this) % 2 === 0; }, isOdd() { return Math.abs(Number(this) % 2) === 1; },
    isInteger() { return Number.isInteger(Number(this)); },
    toBoolean() { return Number(this) !== 0; },
    toInt() { return Math.trunc(Number(this)); }, toFloat() { return Number(this); },
    format(locale, opts) { return new Intl.NumberFormat(locale || 'en-US', opts).format(Number(this)); },
    toDateTime(fmt) { const n = Number(this); return fmt === 's' ? DateTime.fromSeconds(n) : fmt === 'excel' ? DateTime.fromMillis(Math.round((n - 25569) * 86400000)) : DateTime.fromMillis(n); },
  });
  defs(Boolean.prototype, { toNumber() { return this.valueOf() ? 1 : 0; }, toBoolean() { return this.valueOf(); } });

  const uniq = (a) => { const seen = new Set(); return a.filter((x) => { const k = typeof x === 'object' ? JSON.stringify(x) : typeof x + String(x); if (seen.has(k)) return false; seen.add(k); return true; }); };
  defs(Array.prototype, {
    first() { return this[0]; }, last() { return this[this.length - 1]; },
    isEmpty() { return this.length === 0; }, isNotEmpty() { return this.length > 0; },
    unique(...keys) { if (!keys.length) return uniq(this); const seen = new Set(); return this.filter((x) => { const k = JSON.stringify(keys.map((kk) => (x || {})[kk])); if (seen.has(k)) return false; seen.add(k); return true; }); },
    removeDuplicates(...keys) { return this.unique(...keys); },
    sum() { return this.reduce((a, b) => a + Number(b), 0); },
    average() { return this.length ? this.sum() / this.length : NaN; },
    min() { return Math.min(...this.map(Number)); }, max() { return Math.max(...this.map(Number)); },
    compact() { return this.filter((x) => x !== null && x !== undefined && x !== '' && !(typeof x === 'number' && isNaN(x))); },
    pluck(...keys) { return this.map((x) => (keys.length === 1 ? (x || {})[keys[0]] : keys.map((k) => (x || {})[k]))); },
    chunk(n) { const r = []; for (let i = 0; i < this.length; i += n) r.push(this.slice(i, i + n)); return r; },
    randomItem() { return this[Math.floor(Math.random() * this.length)]; },
    union(b) { return uniq(this.concat(b)); },
    intersection(b) { const s = new Set(b.map((x) => JSON.stringify(x))); return uniq(this).filter((x) => s.has(JSON.stringify(x))); },
    difference(b) { const s = new Set(b.map((x) => JSON.stringify(x))); return uniq(this).filter((x) => !s.has(JSON.stringify(x))); },
    append(...items) { return this.concat(items); },
    toJsonString() { return JSON.stringify(this); },
    smartJoin(keyField, nameField) { const o = {}; this.forEach((e) => { o[e[keyField]] = e[nameField]; }); return o; },
    count() { return this.length; },
  });

  defs(Object.prototype, {
    isEmpty() { return Object.keys(this).length === 0; },
    isNotEmpty() { return Object.keys(this).length > 0; },
    hasField(f) { return Object.prototype.hasOwnProperty.call(this, f); },
    removeField(f) { const o = Object.assign({}, this); delete o[f]; return o; },
    removeFieldsContaining(v) { const o = {}; Object.keys(this).forEach((k) => { if (!(typeof this[k] === 'string' && this[k].includes(v))) o[k] = this[k]; }); return o; },
    keepFieldsContaining(v) { const o = {}; Object.keys(this).forEach((k) => { if (typeof this[k] === 'string' && this[k].includes(v)) o[k] = this[k]; }); return o; },
    compact() { const o = {}; Object.keys(this).forEach((k) => { const v = this[k]; if (v !== null && v !== undefined && v !== '') o[k] = v; }); return o; },
    toJsonString() { return JSON.stringify(this); },
    urlEncode() { return Object.keys(this).map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(this[k])).join('&'); },
    keys() { return Object.keys(this); }, values() { return Object.values(this); },
  });

  defs(Date.prototype, {
    format(f) { return DateTime.fromJSDate(this).toFormat(f); },
    plus(n, unit) { return DateTime.fromJSDate(this).plus({ [unit || 'days']: n }); },
    minus(n, unit) { return DateTime.fromJSDate(this).minus({ [unit || 'days']: n }); },
    beginningOf(unit) { return DateTime.fromJSDate(this).startOf(unit || 'day'); },
    endOfMonth() { return DateTime.fromJSDate(this).endOf('month'); },
    isWeekend() { return DateTime.fromJSDate(this).weekday > 5; },
    toDateTime() { return DateTime.fromJSDate(this); },
  });
  defs(DateTime.prototype, {
    format(f) { return this.toFormat(f); },
    beginningOf(unit) { return this.startOf(unit || 'day'); },
    endOfMonth() { return this.endOf('month'); },
    isWeekend() { return this.weekday > 5; },
    extract(unit) { return this.get(unit === 'week' ? 'weekNumber' : unit || 'day'); },
    diffTo(other, unit) { return this.diff(toDT(other), unit || 'days').get(unit || 'days'); },
    isInLast(n, unit) { const now = DateTime.now(); return this <= now && this >= now.minus({ [unit || 'minutes']: n }); },
    toDate() { return this.toJSDate(); },
  });
})(this);
