// Schedule Trigger: kural → cron dönüşümü ve saniye çözünürlüklü cron eşleştirme.
// Alan sırası (6 alan): saniye dakika saat ayınGünü ay haftanınGünü. 5 alan verilirse saniye 0 sayılır.

export interface IntervalRule {
  field: 'seconds' | 'minutes' | 'hours' | 'days' | 'weeks' | 'months' | 'cronExpression';
  secondsInterval?: number; minutesInterval?: number; hoursInterval?: number; daysInterval?: number; weeksInterval?: number; monthsInterval?: number;
  triggerAtDay?: number[]; triggerAtDayOfMonth?: number; triggerAtHour?: number; triggerAtMinute?: number; expression?: string;
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** n8n'in kural → cron çevirisi. */
export function ruleToCron(r: IntervalRule): string {
  const min = num(r.triggerAtMinute, 0), hour = num(r.triggerAtHour, 0);
  switch (r.field) {
    case 'seconds': return `*/${num(r.secondsInterval, 30)} * * * * *`;
    case 'minutes': return `0 */${num(r.minutesInterval, 5)} * * * *`;
    case 'hours': return `0 ${min} */${num(r.hoursInterval, 1)} * * *`;
    case 'days': return `0 ${min} ${hour} */${num(r.daysInterval, 1)} * *`;
    case 'weeks': return `0 ${min} ${hour} * * ${(r.triggerAtDay?.length ? r.triggerAtDay : [0]).join(',')}`;
    case 'months': return `0 ${min} ${hour} ${num(r.triggerAtDayOfMonth, 1)} */${num(r.monthsInterval, 1)} *`;
    case 'cronExpression': return String(r.expression ?? '').trim();
    default: throw new Error(`Unknown trigger interval '${String(r.field)}'`);
  }
}

export interface ParsedCron { sec: Set<number>; min: Set<number>; hour: Set<number>; dom: Set<number>; mon: Set<number>; dow: Set<number>; domAny: boolean; dowAny: boolean }

const NAMES: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12, sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

function field(src: string, lo: number, hi: number, label: string): Set<number> {
  const out = new Set<number>();
  for (const part of src.split(',')) {
    const [range, stepRaw] = part.split('/');
    const step = stepRaw === undefined ? 1 : Number(stepRaw);
    if (!Number.isInteger(step) || step < 1) throw new Error(`Invalid cron ${label}: '${src}'`);
    const val = (t: string) => { const n = t.toLowerCase() in NAMES ? NAMES[t.toLowerCase()] : Number(t); if (!Number.isInteger(n)) throw new Error(`Invalid cron ${label}: '${src}'`); return n; };
    let a: number, b: number;
    if (range === '*' || range === '?') { a = lo; b = hi; }
    else if (range.includes('-')) { const [x, y] = range.split('-'); a = val(x); b = val(y); }
    else { a = val(range); b = stepRaw === undefined ? a : hi; }
    if (label === 'day of week') { if (a === 7) a = 0; if (b === 7 && a !== 0) b = 6; }
    if (a < lo || b > hi || a > b) throw new Error(`Cron ${label} out of range: '${src}'`);
    for (let n = a; n <= b; n += step) out.add(n);
  }
  return out;
}

export function parseCron(expr: string): ParsedCron {
  const f = expr.trim().split(/\s+/);
  if (f.length === 5) f.unshift('0');
  if (f.length !== 6) throw new Error(`Invalid cron expression '${expr}': expected 5 or 6 fields`);
  return {
    sec: field(f[0], 0, 59, 'second'), min: field(f[1], 0, 59, 'minute'), hour: field(f[2], 0, 23, 'hour'),
    dom: field(f[3], 1, 31, 'day of month'), mon: field(f[4], 1, 12, 'month'), dow: field(f[5], 0, 7, 'day of week'),
    domAny: f[3] === '*' || f[3] === '?', dowAny: f[5] === '*' || f[5] === '?',
  };
}

export function cronMatches(c: ParsedCron, d: Date): boolean {
  if (!c.sec.has(d.getSeconds()) || !c.min.has(d.getMinutes()) || !c.hour.has(d.getHours()) || !c.mon.has(d.getMonth() + 1)) return false;
  const domOk = c.dom.has(d.getDate()), dowOk = c.dow.has(d.getDay());
  // Standart cron: ikisi de kısıtlıysa biri yeterli
  return c.domAny || c.dowAny ? domOk && dowOk : domOk || dowOk;
}

/** Gmail Trigger "Poll Times" (n8n: Every Minute/Hour/Day/Week/Month, Every X, Custom) → cron listesi. */
const pn = (v: unknown, d: number) => { const x = Number(v); return v !== '' && v != null && Number.isFinite(x) ? x : d; }; // seçenek değerleri metin gelebilir ("1")
export function pollCronsOf(params: Record<string, unknown>): string[] {
  const items = ((params.pollTimes as { item?: Array<Record<string, unknown>> } | undefined)?.item ?? [{ mode: 'everyMinute' }]);
  return items.map((i) => {
    const min = pn(i.minute, 0), hour = pn(i.hour, 14);
    let c: string;
    switch (String(i.mode ?? 'everyMinute')) {
      case 'everyMinute': c = '0 * * * * *'; break;
      case 'everyHour': c = `0 ${min} * * * *`; break;
      case 'everyDay': c = `0 ${min} ${hour} * * *`; break;
      case 'everyWeek': c = `0 ${min} ${hour} * * ${pn(i.weekday, 1)}`; break;
      case 'everyMonth': c = `0 ${min} ${hour} ${pn(i.dayOfMonth, 1)} * *`; break;
      case 'everyX': c = String(i.unit ?? 'hours') === 'minutes' ? `0 */${Math.max(1, pn(i.value, 2))} * * * *` : `0 0 */${Math.max(1, pn(i.value, 2))} * * *`; break;
      case 'custom': c = String(i.cronExpression ?? '').trim(); break;
      default: throw new Error(`Unknown poll mode '${String(i.mode)}'`);
    }
    parseCron(c);
    return c;
  });
}

/** Bir Schedule Trigger düğümünün parametrelerinden cron listesi. Geçersiz kural hata verir. */
export function schedulesOf(params: Record<string, unknown>): string[] {
  const rules = ((params.rule as { interval?: IntervalRule[] } | undefined)?.interval ?? [{ field: 'days' } as IntervalRule]);
  return rules.map((r) => { const c = ruleToCron(r); parseCron(c); return c; });
}

/** Cron'un `from`'dan sonraki ilk tetiklenme zamanı (en çok 366 gün ileri). */
export function nextRun(expr: string, from: Date): Date | null {
  const c = parseCron(expr);
  const t = new Date(from.getTime()); t.setMilliseconds(0); t.setSeconds(t.getSeconds() + 1);
  for (let i = 0; i < 366 * 86400; i++) {
    if (cronMatches(c, t)) return t;
    // Dakika eşleşmiyorsa saniyeler boyunca bakmak gereksiz: dakikanın sonuna atla
    if (!c.min.has(t.getMinutes()) || !c.hour.has(t.getHours())) { t.setSeconds(60, 0); i += 59; } else t.setSeconds(t.getSeconds() + 1);
  }
  return null;
}
