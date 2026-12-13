// Abonelik ve ödeme kanıtı çekirdeği (saf: ağ ve disk yok). Gmail makbuzları (.eml ya da Gmail API ileti JSON'u), Google Drive
// fatura kayıtları ve Google Play makbuzları tek bir PaymentEvidence biçimine indirgenir; tekrarlar ayıklanır, abonelikler,
// aylık toplamlar, yaklaşan/başarısız ödemeler ve uyarılar buradan türetilir.
// Kurallar: tahmin edilen her şey güven düzeyi + "doğrulama bekliyor" gerekçesiyle işaretlenir; iptal/yönetim bağlantısı ASLA
// e-posta içeriğinden alınmaz (oltalama riski) — yalnız aşağıdaki resmi katalogdan, alan adı izin listesiyle doğrulanarak verilir.
import { createHash } from 'node:crypto';
import { htmlToText } from './learning';

// ---------------------------------------------------------------------------------------------------------------------------
// Veri şeması
// ---------------------------------------------------------------------------------------------------------------------------
export type EvidenceSource = 'gmail' | 'drive' | 'googlePlay';
export type EvidenceKind = 'payment' | 'renewal' | 'failed' | 'trial' | 'refund' | 'cancellation';
export type Cadence = 'weekly' | 'monthly' | 'yearly' | 'unknown';
export type Confidence = 'high' | 'medium' | 'low';
export type BilledVia = 'direct' | 'googlePlay' | 'appStore';

export interface PaymentEvidence {
  /** Kararlı kimlik: kaynak + kaynak kimliği (ileti/dosya) özeti. Aynı makbuz iki kez içe aktarılırsa aynı kimliği alır. */
  id: string;
  source: EvidenceSource;
  /** Gmail ileti kimliği / RFC 822 Message-ID / Drive dosya kimliği / dosya adı. */
  refId: string;
  /** Ödeme (ya da olay) tarihi, ISO 8601. */
  date: string | null;
  amount: number | null;
  currency: string | null;
  kind: EvidenceKind;
  /** Katalog anahtarı; tanınmadıysa null. */
  provider: string | null;
  name: string;
  category: string;
  billedVia: BilledVia;
  cadenceHint: Cadence | null;
  /** Makbuzda yazan sonraki ödeme/yenileme tarihi (varsa). */
  nextBillingHint: string | null;
  /** Kaynağa geri dönüş: Gmail/Drive web bağlantısı (yalnız Google alan adları), yoksa null. */
  link: string | null;
  rawRef: { subject?: string; from?: string; fileName?: string; messageId?: string; gmailId?: string; driveId?: string; mimeType?: string };
  confidence: Confidence;
  needsReview: boolean;
  reviewReasons: string[];
}

export type SubscriptionStatus = 'active' | 'upcoming' | 'failed' | 'needs_review' | 'canceled' | 'trial';

export interface Subscription {
  id: string;
  provider: string | null;
  name: string;
  category: string;
  amount: number | null;
  currency: string | null;
  cadence: Cadence;
  firstPaidAt: string | null;
  lastPaidAt: string | null;
  nextBillingAt: string | null;
  status: SubscriptionStatus;
  billedVia: BilledVia;
  /** Kanıtların geldiği kaynaklar. */
  source: EvidenceSource[];
  /** Resmi yönetim/iptal bağlantısı (katalogdan, doğrulanmış); bilinmiyorsa null. */
  managementUrl: string | null;
  cancellationUrl: string | null;
  manageHint: string | null;
  evidenceIds: string[];
  paymentCount: number;
  confidence: Confidence;
  reviewReasons: string[];
  /** Ödenen tutarın aylık eşdeğeri (yıllık/12, haftalık×52/12); hesaplanamazsa null. */
  monthlyEquivalent: number | null;
}

export interface CurrencyTotal { currency: string; paid: number; paidCount: number; monthlyEquivalent: number; subscriptions: number }
export interface ReportItem { evidenceId: string; subscriptionId: string; name: string; date: string; amount: number | null; currency: string | null; kind: EvidenceKind; source: EvidenceSource; link: string | null; needsReview: boolean }
export interface UpcomingItem { subscriptionId: string; name: string; nextBillingAt: string; daysLeft: number; amount: number | null; currency: string | null }
export interface Report {
  period: string;
  generatedAt: string;
  totals: CurrencyTotal[];
  items: ReportItem[];
  upcoming: UpcomingItem[];
  failed: Array<{ subscriptionId: string; name: string; date: string | null; amount: number | null; currency: string | null }>;
  needsReview: number;
  subscriptions: number;
  /** Bağlı olmadığı için verisi alınamayan kaynaklar (rapor eksik olabilir). */
  missingSources: string[];
  text: string;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Resmi sağlayıcı kataloğu. Bağlantılar sağlayıcıların kendi hesap/abonelik sayfalarıdır; uygulama yalnızca bu sayfayı açar,
// iptal adımını kullanıcı sağlayıcının sitesinde kendisi onaylar.
// ---------------------------------------------------------------------------------------------------------------------------
export interface ProviderInfo {
  key: string; name: string; category: string;
  /** İzinli alan adları: gönderen adresi eşleşmesi ve bağlantı doğrulaması. */
  domains: string[];
  names: RegExp;
  managementUrl: string;
  cancellationUrl?: string;
  manageHint?: string;
}

export const PROVIDERS: ProviderInfo[] = [
  { key: 'youtube', name: 'YouTube Premium', category: 'Video', domains: ['youtube.com'], names: /youtube\s*(premium|music)/i, managementUrl: 'https://www.youtube.com/paid_memberships' },
  { key: 'googleOne', name: 'Google One', category: 'Bulut depolama', domains: ['one.google.com'], names: /google\s*one/i, managementUrl: 'https://one.google.com/settings' },
  { key: 'netflix', name: 'Netflix', category: 'Video', domains: ['netflix.com'], names: /\bnetflix\b/i, managementUrl: 'https://www.netflix.com/account', cancellationUrl: 'https://www.netflix.com/cancelplan' },
  { key: 'spotify', name: 'Spotify', category: 'Müzik', domains: ['spotify.com'], names: /\bspotify\b/i, managementUrl: 'https://www.spotify.com/account/subscription/' },
  { key: 'disneyPlus', name: 'Disney+', category: 'Video', domains: ['disneyplus.com'], names: /disney\s*(\+|plus)/i, managementUrl: 'https://www.disneyplus.com/account' },
  { key: 'amazonPrime', name: 'Amazon Prime', category: 'Video', domains: ['amazon.com.tr', 'amazon.com'], names: /amazon\s*prime|prime\s*video/i, managementUrl: 'https://www.amazon.com.tr/gp/primecentral' },
  { key: 'claude', name: 'Claude', category: 'Yapay zekâ', domains: ['claude.ai', 'anthropic.com'], names: /\bclaude\b|anthropic/i, managementUrl: 'https://claude.ai/settings/billing' },
  { key: 'chatgpt', name: 'ChatGPT', category: 'Yapay zekâ', domains: ['chatgpt.com', 'openai.com'], names: /chatgpt|openai/i, managementUrl: 'https://chatgpt.com/', manageHint: 'Profil → Ayarlar → Hesap → Abonelik' },
  { key: 'github', name: 'GitHub', category: 'Geliştirici', domains: ['github.com'], names: /\bgithub\b/i, managementUrl: 'https://github.com/settings/billing' },
  { key: 'adobe', name: 'Adobe Creative Cloud', category: 'Tasarım', domains: ['adobe.com'], names: /adobe|creative\s*cloud/i, managementUrl: 'https://account.adobe.com/plans' },
  { key: 'microsoft365', name: 'Microsoft 365', category: 'Verimlilik', domains: ['microsoft.com'], names: /microsoft\s*365|office\s*365|xbox\s*game\s*pass/i, managementUrl: 'https://account.microsoft.com/services' },
  { key: 'dropbox', name: 'Dropbox', category: 'Bulut depolama', domains: ['dropbox.com'], names: /\bdropbox\b/i, managementUrl: 'https://www.dropbox.com/account/plan' },
  { key: 'apple', name: 'Apple', category: 'Uygulama', domains: ['apple.com'], names: /apple\s*(music|tv\+?|one|arcade)|icloud\+?/i, managementUrl: 'https://apps.apple.com/account/subscriptions' },
];

/** Mağaza üzerinden faturalanan aboneliklerin iptali mağazada yapılır (sağlayıcının sitesinde değil). */
export const STORE_MANAGEMENT: Record<Exclude<BilledVia, 'direct'>, { name: string; domains: string[]; url: string }> = {
  googlePlay: { name: 'Google Play', domains: ['play.google.com'], url: 'https://play.google.com/store/account/subscriptions' },
  appStore: { name: 'App Store', domains: ['apps.apple.com'], url: 'https://apps.apple.com/account/subscriptions' },
};

const byKey = new Map(PROVIDERS.map((p) => [p.key, p]));
export const providerInfo = (key: string | null | undefined) => (key ? byKey.get(key) ?? null : null);

const hostMatches = (host: string, domains: string[]) => domains.some((d) => host === d || host.endsWith('.' + d));

/** Resmi bağlantı doğrulaması: yalnız https, kimlik/port yok, ana bilgisayar izin listesindeki alan adında (punycode/benzer harf hileleri eşleşmez). */
export function safeOfficialUrl(url: string | null | undefined, domains: string[]): string | null {
  if (!url || typeof url !== 'string') return null;
  let u: URL;
  try { u = new URL(url.trim()); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  if (!host || host.startsWith('xn--') || host.includes('.xn--') || !hostMatches(host, domains)) return null;
  return u.toString();
}

/** Aboneliğin açılacak resmi sayfası. Kaynak her zaman katalog; kanıttaki bağlantılar kullanılmaz. */
export function managementTarget(sub: Pick<Subscription, 'provider' | 'billedVia'>): { url: string; host: string; kind: 'cancel' | 'manage'; label: string; hint: string | null } | null {
  if (sub.billedVia !== 'direct') {
    const s = STORE_MANAGEMENT[sub.billedVia];
    const url = safeOfficialUrl(s.url, s.domains);
    return url ? { url, host: new URL(url).hostname, kind: 'manage', label: `${s.name} abonelikleri`, hint: `${s.name} → Abonelikler → ilgili abonelik → İptal et` } : null;
  }
  const p = providerInfo(sub.provider);
  if (!p) return null;
  const cancel = safeOfficialUrl(p.cancellationUrl, p.domains);
  const url = cancel ?? safeOfficialUrl(p.managementUrl, p.domains);
  return url ? { url, host: new URL(url).hostname, kind: cancel ? 'cancel' : 'manage', label: `${p.name} hesap sayfası`, hint: p.manageHint ?? null } : null;
}

/** Kaynağa geri dönüş bağlantısı: yalnız Gmail / Drive / Docs alan adları. */
export const safeSourceLink = (url: string | null | undefined) => safeOfficialUrl(url, ['mail.google.com', 'drive.google.com', 'docs.google.com']);

// ---------------------------------------------------------------------------------------------------------------------------
// Metin ayrıştırma: tutar, para birimi, tarih, tür, sıklık
// ---------------------------------------------------------------------------------------------------------------------------
const CUR: Record<string, string> = { '₺': 'TRY', tl: 'TRY', try: 'TRY', '$': 'USD', 'us$': 'USD', usd: 'USD', '€': 'EUR', eur: 'EUR', '£': 'GBP', gbp: 'GBP' };
const NUM = String.raw`\d{1,3}(?:[.,  ]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
const SYM = String.raw`US\$|[₺$€£]|(?<![A-Za-z])(?:TL|TRY|USD|EUR|GBP)(?![A-Za-z])`;
const AMOUNT_RE = new RegExp(String.raw`(${SYM})\s?(${NUM})|(${NUM})\s?(${SYM})`, 'gi');

/** "1.234,56" / "1,234.56" / "57,99" / "1.234" → sayı. Tek ayırıcıdan sonra 3 hane binlik sayılır. */
export function parseNumber(s: string): number | null {
  const t = s.replace(/[   ]/g, '');
  const lastDot = t.lastIndexOf('.'), lastComma = t.lastIndexOf(',');
  let norm: string;
  if (lastDot >= 0 && lastComma >= 0) norm = lastDot > lastComma ? t.replace(/,/g, '') : t.replace(/\./g, '').replace(',', '.');
  else {
    const sep = lastDot >= 0 ? '.' : lastComma >= 0 ? ',' : '';
    if (!sep) norm = t;
    else {
      const parts = t.split(sep);
      norm = parts.length > 2 || parts[parts.length - 1].length === 3 ? parts.join('') : parts.slice(0, -1).join('') + '.' + parts[parts.length - 1];
    }
  }
  const n = Number(norm);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

export interface FoundAmount { amount: number; currency: string; line: string; index: number }
export function findAmounts(text: string): FoundAmount[] {
  const out: FoundAmount[] = [];
  for (const m of text.matchAll(AMOUNT_RE)) {
    const sym = (m[1] ?? m[4] ?? '').toLowerCase();
    const n = parseNumber(m[2] ?? m[3] ?? '');
    const currency = CUR[sym];
    if (n === null || !currency || n <= 0) continue;
    const start = text.lastIndexOf('\n', m.index) + 1, end = text.indexOf('\n', m.index);
    out.push({ amount: n, currency, line: text.slice(start, end < 0 ? undefined : end), index: m.index });
  }
  return out;
}

const TOTAL_RE = /(?<!\p{L})(genel toplam|toplam|total|grand total|amount (?:paid|charged|due)|charged|ödenen|ödeme tutarı|tahsil edilen|tutar)(?!\p{L})/iu;
const PRICE_RE = /(?<!\p{L})(price|fiyat|plan|amount|ücret)(?!\p{L})/iu;

/** Makbuzdaki ödenen tutar: "Toplam/Total" satırı > fiyat satırı > tek tutar > (birden çoksa) en büyüğü + doğrulama gerekçesi. */
export function pickAmount(text: string): { amount: number | null; currency: string | null; reasons: string[] } {
  const all = findAmounts(text);
  if (!all.length) {
    const bare = /\b(?:toplam|total|tutar|amount)\b[^\d\n]{0,12}(\d[\d.,]*)/i.exec(text);
    const n = bare ? parseNumber(bare[1]) : null;
    return n ? { amount: n, currency: null, reasons: ['Para birimi belirsiz'] } : { amount: null, currency: null, reasons: ['Tutar bulunamadı'] };
  }
  const totals = all.filter((a) => TOTAL_RE.test(a.line));
  if (totals.length) { const a = totals[totals.length - 1]; return { amount: a.amount, currency: a.currency, reasons: [] }; }
  const priced = all.filter((a) => PRICE_RE.test(a.line));
  if (priced.length === 1) return { amount: priced[0].amount, currency: priced[0].currency, reasons: [] };
  const distinct = new Map(all.map((a) => [`${a.currency}${a.amount}`, a]));
  if (distinct.size === 1) return { amount: all[0].amount, currency: all[0].currency, reasons: [] };
  const max = [...distinct.values()].sort((x, y) => y.amount - x.amount)[0];
  return { amount: max.amount, currency: max.currency, reasons: ['Birden çok tutar var; en büyüğü seçildi'] };
}

const MONTHS: Record<string, number> = {
  ocak: 1, oca: 1, şubat: 2, şub: 2, mart: 3, mar: 3, nisan: 4, nis: 4, mayıs: 5, may: 5, haziran: 6, haz: 6, temmuz: 7, tem: 7, ağustos: 8, ağu: 8,
  eylül: 9, eyl: 9, ekim: 10, eki: 10, kasım: 11, kas: 11, aralık: 12, ara: 12,
  january: 1, jan: 1, february: 2, feb: 2, march: 3, april: 4, apr: 4, june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8,
  september: 9, sep: 9, sept: 9, october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12,
};
const iso = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null;
};
const MONTH_ALT = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');

/** Metindeki ilk tarih (gün önce yorumlanır: 05.11.2026 = 5 Kasım). ISO tarih (YYYY-AA-GG) döner. */
export function parseLooseDate(s: string): string | null {
  let m = /(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = /\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b/.exec(s);
  if (m) return iso(+m[3], +m[2], +m[1]);
  m = new RegExp(String.raw`\b(\d{1,2})\.?\s+(${MONTH_ALT})\.?,?\s+(\d{4})`, 'i').exec(s);
  if (m) return iso(+m[3], MONTHS[m[2].toLocaleLowerCase('tr')] ?? MONTHS[m[2].toLowerCase()], +m[1]);
  m = new RegExp(String.raw`\b(${MONTH_ALT})\.?\s+(\d{1,2}),?\s+(\d{4})`, 'i').exec(s);
  if (m) return iso(+m[3], MONTHS[m[1].toLocaleLowerCase('tr')] ?? MONTHS[m[1].toLowerCase()], +m[2]);
  return null;
}

const NEXT_RE = /(next (?:billing|payment|renewal|charge)(?: date)?|renews on|will renew on|renewal date|sonraki (?:ödeme|fatura|yenileme)(?: tarihi(?:niz)?)?|yenileme tarihi|bir sonraki ödeme(?: tarihi)?|yenilenecek)[^\n]{0,60}/i;
export function nextBillingFrom(text: string): string | null {
  const m = NEXT_RE.exec(text);
  return m ? parseLooseDate(m[0]) : null;
}

export function detectKind(text: string): EvidenceKind | null {
  if (/payment (?:failed|declined|was declined|unsuccessful)|couldn['’]t (?:process|complete) (?:your )?payment|could not (?:process|charge)|card (?:was )?declined|update your payment (?:method|details)|ödeme(?:niz)? (?:başarısız|alınamadı|reddedildi|gerçekleştirilemedi)|tahsil edilemedi|kartınız reddedildi/i.test(text)) return 'failed';
  if (/\brefund(?:ed)?\b|iade edildi|para iadesi/i.test(text)) return 'refund';
  if (/(?:subscription|membership|plan)[^\n]{0,30}(?:has been |was )?cancel+ed|abonel(?:iğiniz|ik) iptal edildi|üyeliğiniz iptal/i.test(text)) return 'cancellation';
  if (/free trial|ücretsiz deneme/i.test(text)) return 'trial';
  if (/renew(?:ed|al)|yenilendi|yenileme/i.test(text)) return 'renewal';
  if (/receipt|makbuz|invoice|fatura|payment|ödeme|order|sipariş|charged|tahsil|billing|faturalandırma/i.test(text)) return 'payment';
  return null;
}

export function detectCadence(text: string): Cadence | null {
  if (/\/\s*(?:yr|year|yıl)\b|\b(?:yearly|annual(?:ly)?|per year|yıllık|her yıl)\b/i.test(text)) return 'yearly';
  if (/\/\s*(?:wk|week|hafta)\b|\b(?:weekly|per week|haftalık)\b/i.test(text)) return 'weekly';
  if (/\/\s*(?:mo|month|ay)\b|\b(?:monthly|per month|aylık|her ay)\b/i.test(text)) return 'monthly';
  return null;
}

const RECEIPT_RE = /receipt|makbuz|invoice|fatura|payment|ödeme|order|sipariş|subscription|abonelik|üyelik|membership|renew|yenile|charged|billing|tahsil/i;

// ---------------------------------------------------------------------------------------------------------------------------
// E-posta ayrıştırma (.eml / RFC 822) ve Gmail API ileti JSON'u
// ---------------------------------------------------------------------------------------------------------------------------
export interface MailLike { from: string; subject: string; date: string | null; text: string; messageId?: string; gmailId?: string; fileName?: string }

const decode = (bytes: Buffer, charset = 'utf-8') => {
  try { return new TextDecoder(charset.trim().toLowerCase() || 'utf-8').decode(bytes); } catch { return bytes.toString('utf8'); }
};
const qpBytes = (s: string) => {
  const t = s.replace(/=\r?\n/g, ''); const out: number[] = [];
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(t.slice(i + 1, i + 3))) { out.push(parseInt(t.slice(i + 1, i + 3), 16)); i += 2; }
    else out.push(...Buffer.from(t[i], 'utf8'));
  }
  return Buffer.from(out);
};
/** RFC 2047 kodlu sözcükler: =?UTF-8?B?...?= / =?ISO-8859-9?Q?...?= */
export const decodeWords = (v: string) => v.replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=(\s+(?==\?))?/g, (_, cs: string, enc: string, data: string) =>
  decode(enc.toUpperCase() === 'B' ? Buffer.from(data, 'base64') : qpBytes(data.replace(/_/g, ' ')), cs));

function parseHeaders(block: string): Map<string, string> {
  const h = new Map<string, string>();
  for (const line of block.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i > 0) { const k = line.slice(0, i).trim().toLowerCase(); if (!h.has(k)) h.set(k, line.slice(i + 1).trim()); }
  }
  return h;
}
const param = (header: string | undefined, name: string) => new RegExp(`${name}\\s*=\\s*"?([^";]+)"?`, 'i').exec(header ?? '')?.[1];

function walkMime(raw: string, acc: { plain: string[]; html: string[] }, depth = 0) {
  const sep = /\r?\n\r?\n/.exec(raw);
  const head = parseHeaders(sep ? raw.slice(0, sep.index) : raw);
  const body = sep ? raw.slice(sep.index + sep[0].length) : '';
  const ct = (head.get('content-type') ?? 'text/plain').toLowerCase();
  if (ct.startsWith('multipart/') && depth < 8) {
    const boundary = param(head.get('content-type'), 'boundary');
    if (!boundary) return;
    for (const part of body.split(`--${boundary}`).slice(1)) { if (part.startsWith('--')) break; walkMime(part.replace(/^\r?\n/, ''), acc, depth + 1); }
    return;
  }
  if (!ct.startsWith('text/plain') && !ct.startsWith('text/html')) return;
  if (/attachment/i.test(head.get('content-disposition') ?? '')) return;
  const cte = (head.get('content-transfer-encoding') ?? '').toLowerCase();
  const bytes = cte === 'base64' ? Buffer.from(body.replace(/\s+/g, ''), 'base64') : cte === 'quoted-printable' ? qpBytes(body) : Buffer.from(body, 'binary');
  const text = decode(bytes, param(head.get('content-type'), 'charset') ?? 'utf-8');
  (ct.startsWith('text/html') ? acc.html : acc.plain).push(text);
}

const mailDate = (v: string | undefined | null): string | null => { if (!v) return null; const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };

/** .eml dosyası (Gmail "İletiyi indir") → MailLike. Gövde 8 bit olarak (latin1) okunur, karakter kümesi parça başlığından çözülür. */
export function parseEml(raw: Buffer | string, fileName?: string): MailLike {
  const s = (typeof raw === 'string' ? Buffer.from(raw, 'utf8') : raw).toString('latin1');
  // Kodlanmamış 8 bit başlıklar (RFC 2047 dışı) çoğunlukla UTF-8'dir.
  const hdr = (v: string) => decodeWords(/[\x80-\xff]/.test(v) ? Buffer.from(v, 'latin1').toString('utf8') : v);
  const sep = /\r?\n\r?\n/.exec(s);
  const head = parseHeaders(sep ? s.slice(0, sep.index) : s);
  const acc = { plain: [] as string[], html: [] as string[] };
  walkMime(s, acc);
  const text = acc.plain.join('\n').trim() || acc.html.map((h) => htmlToText(h).text).join('\n');
  return {
    from: hdr(head.get('from') ?? ''), subject: hdr(head.get('subject') ?? ''), date: mailDate(head.get('date')),
    text, messageId: head.get('message-id')?.replace(/^<|>$/g, ''), fileName,
  };
}

interface GmailPart { mimeType?: string; filename?: string; headers?: Array<{ name: string; value: string }>; body?: { data?: string }; parts?: GmailPart[] }
export interface GmailMessage { id: string; threadId?: string; internalDate?: string; snippet?: string; payload?: GmailPart }

export const isGmailMessage = (x: unknown): x is GmailMessage => !!x && typeof x === 'object' && typeof (x as GmailMessage).id === 'string' && typeof (x as GmailMessage).payload === 'object';

/** Gmail API users.messages.get (format=full) yanıtı → MailLike. */
export function gmailToMail(m: GmailMessage): MailLike {
  const headers = new Map((m.payload?.headers ?? []).map((h) => [h.name.toLowerCase(), h.value]));
  const plain: string[] = [], html: string[] = [];
  const walk = (p: GmailPart | undefined, depth = 0) => {
    if (!p || depth > 8) return;
    if (p.body?.data && !p.filename) {
      const text = Buffer.from(p.body.data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      if (p.mimeType?.startsWith('text/plain')) plain.push(text); else if (p.mimeType?.startsWith('text/html')) html.push(text);
    }
    for (const c of p.parts ?? []) walk(c, depth + 1);
  };
  walk(m.payload);
  const text = plain.join('\n').trim() || html.map((h) => htmlToText(h).text).join('\n') || m.snippet || '';
  const date = m.internalDate ? new Date(Number(m.internalDate)).toISOString() : mailDate(headers.get('date'));
  return { from: headers.get('from') ?? '', subject: headers.get('subject') ?? '', date, text, gmailId: m.id, messageId: headers.get('message-id')?.replace(/^<|>$/g, '') };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Normalizasyon
// ---------------------------------------------------------------------------------------------------------------------------
const hash = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 16);
export const slug = (s: string) => s.toLocaleLowerCase('tr').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'bilinmeyen';
const senderAddress = (from: string) => (/<([^>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase();
const senderName = (from: string) => from.replace(/<[^>]*>/, '').replace(/"/g, '').trim();

function providerFrom(from: string, text: string): ProviderInfo | null {
  const host = senderAddress(from).split('@')[1] ?? '';
  return PROVIDERS.find((p) => host && hostMatches(host, p.domains)) ?? PROVIDERS.find((p) => p.names.test(text)) ?? null;
}

const isPlayReceipt = (m: MailLike) => /googleplay-noreply@google\.com/i.test(m.from) || (/google play/i.test(m.subject) && /(receipt|makbuz|sipariş|order)/i.test(m.subject));
const isAppStoreReceipt = (m: MailLike) => /@(?:email\.)?apple\.com/i.test(senderAddress(m.from)) && /(receipt|makbuz|fatura|invoice)/i.test(m.subject);

/** Play makbuzundaki ürün adı: katalogdaki bir ad, yoksa "Ürün/Item" satırı. */
function playItemName(text: string): string | null {
  const known = PROVIDERS.find((p) => p.key !== 'apple' && p.names.test(text));
  if (known) return known.name;
  const m = /(?:^|\n)\s*(?:item|ürün|öğe|abonelik)\s*[:\n]\s*([^\n]{2,80})/i.exec(text);
  return m ? m[1].replace(/\s*[₺$€£].*$/, '').replace(/\s+\d[\d.,]*\s*(TL|TRY|USD|EUR).*$/i, '').trim() || null : null;
}

function finalize(e: Omit<PaymentEvidence, 'confidence' | 'needsReview'>): PaymentEvidence {
  const r = [...new Set(e.reviewReasons)];
  const severe = r.some((x) => /Tutar bulunamadı|Tarih bulunamadı|PDF/.test(x));
  const confidence: Confidence = !r.length ? 'high' : severe || r.length > 1 ? 'low' : 'medium';
  return { ...e, reviewReasons: r, confidence, needsReview: r.length > 0 };
}

export type NormalizeResult = { evidence: PaymentEvidence } | { skipped: string };

/** E-posta (Gmail / Google Play makbuzu) → kanıt. Makbuz/ödeme iletisi değilse atlanır. */
export function normalizeMail(m: MailLike): NormalizeResult {
  const text = `${m.subject}\n${m.text}`;
  const play = isPlayReceipt(m);
  const apple = !play && isAppStoreReceipt(m);
  // Tür önce konudan: makbuz gövdelerindeki "ödeme başarısız olursa…" gibi genel cümleler yanlış "başarısız" saydırmasın.
  const kind = detectKind(m.subject) ?? detectKind(m.text);
  if (!kind || !RECEIPT_RE.test(text)) return { skipped: `Makbuz/ödeme iletisi değil: ${m.subject || m.fileName || 'konu yok'}` };
  const reasons: string[] = [];
  const { amount, currency, reasons: amountReasons } = pickAmount(m.text || m.subject);
  if (kind !== 'failed' && kind !== 'cancellation') reasons.push(...amountReasons);
  // Tutarsız ileti yalnız konusu açıkça makbuz/yenileme ise kanıt sayılır (doğrulama bekler); değilse (bülten vb.) atlanır.
  if (amount === null && (kind === 'payment' || kind === 'renewal') && !/receipt|makbuz|invoice|fatura|payment|ödeme|renew|yenilen|subscription|abonelik|üyelik/i.test(m.subject)) return { skipped: `Tutar içermeyen ileti: ${m.subject || m.fileName || ''}`.trim() };

  let provider: ProviderInfo | null;
  let name: string;
  if (play) {
    const item = playItemName(m.text);
    provider = item ? PROVIDERS.find((p) => p.name === item) ?? null : null;
    name = item ?? 'Google Play aboneliği';
    if (!item) reasons.push('Google Play ürün adı okunamadı');
  } else {
    provider = providerFrom(m.from, text);
    name = provider?.name ?? (senderName(m.from) || senderAddress(m.from).split('@')[1] || 'Bilinmeyen sağlayıcı');
    if (!provider) reasons.push('Sağlayıcı tanınmadı');
  }
  if (!m.date) reasons.push('Tarih bulunamadı');
  const source: EvidenceSource = play ? 'googlePlay' : 'gmail';
  const refId = m.messageId || m.gmailId || m.fileName || hash(text);
  const link = m.gmailId && /^[0-9a-f]{8,24}$/i.test(m.gmailId)
    ? `https://mail.google.com/mail/u/0/#all/${m.gmailId}`
    : m.messageId ? `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(`rfc822msgid:${m.messageId}`)}` : null;
  return {
    evidence: finalize({
      id: hash(`${source}|${refId}`), source, refId, date: m.date, amount, currency, kind, provider: provider?.key ?? null, name,
      category: provider?.category ?? (play || apple ? 'Uygulama' : 'Diğer'), billedVia: play ? 'googlePlay' : apple ? 'appStore' : 'direct',
      cadenceHint: detectCadence(text), nextBillingHint: nextBillingFrom(m.text), link: safeSourceLink(link),
      rawRef: { subject: m.subject, from: m.from, ...(m.fileName ? { fileName: m.fileName } : {}), ...(m.messageId ? { messageId: m.messageId } : {}), ...(m.gmailId ? { gmailId: m.gmailId } : {}) },
      reviewReasons: reasons,
    }),
  };
}

/** Google Drive dosya kaydı (files.list alanları; isteğe bağlı çıkarılmış `text`). PDF metni yoksa yalnız dosya adından okunur → doğrulama bekler. */
export interface DriveFile { id?: string; name: string; mimeType?: string; createdTime?: string; modifiedTime?: string; webViewLink?: string; text?: string }
export const isDriveFile = (x: unknown): x is DriveFile => !!x && typeof x === 'object' && typeof (x as DriveFile).name === 'string' && ('mimeType' in (x as object) || 'webViewLink' in (x as object) || 'modifiedTime' in (x as object)) && !('payload' in (x as object));

export function normalizeDriveFile(f: DriveFile): NormalizeResult {
  const text = `${f.name.replace(/_+/g, ' ')}\n${f.text ?? ''}`;
  if (!/fatura|invoice|receipt|makbuz|ödeme|payment|abonelik|subscription/i.test(text)) return { skipped: `Fatura/makbuz dosyası değil: ${f.name}` };
  const reasons: string[] = [];
  const provider = PROVIDERS.find((p) => p.names.test(text)) ?? null;
  const picked = f.text ? pickAmount(f.text) : pickAmount(f.name.replace(/[_]+/g, ' '));
  if (!f.text) reasons.push('PDF/dosya metni okunamadı (yalnız dosya adı)');
  reasons.push(...picked.reasons);
  if (!provider) reasons.push('Sağlayıcı tanınmadı');
  const date = parseLooseDate(f.text ?? '') ?? parseLooseDate(f.name.replace(/_/g, ' ')) ?? (f.createdTime ? mailDate(f.createdTime) : f.modifiedTime ? mailDate(f.modifiedTime) : null);
  if (!date) reasons.push('Tarih bulunamadı');
  const kind = detectKind(text) ?? 'payment';
  const link = safeSourceLink(f.webViewLink) ?? (f.id && /^[\w-]{10,}$/.test(f.id) ? `https://drive.google.com/file/d/${f.id}/view` : null);
  const refId = f.id || f.name;
  return {
    evidence: finalize({
      id: hash(`drive|${refId}`), source: 'drive', refId, date: date && date.length === 10 ? `${date}T00:00:00.000Z` : date, amount: picked.amount, currency: picked.currency,
      kind: kind === 'renewal' || kind === 'payment' || kind === 'failed' || kind === 'refund' ? kind : 'payment',
      provider: provider?.key ?? null, name: provider?.name ?? f.name.replace(/\.[a-z0-9]+$/i, ''), category: provider?.category ?? 'Diğer', billedVia: 'direct',
      cadenceHint: detectCadence(text), nextBillingHint: f.text ? nextBillingFrom(f.text) : null, link,
      rawRef: { fileName: f.name, ...(f.id ? { driveId: f.id } : {}), ...(f.mimeType ? { mimeType: f.mimeType } : {}) }, reviewReasons: reasons,
    }),
  };
}

/** Elle yazılmış/başka araçtan gelen kayıt: {name|provider, amount, currency, date, source?, kind?, cadence?}. */
function normalizeManual(r: Record<string, unknown>): NormalizeResult {
  const name = String(r.name ?? r.provider ?? r.service ?? '').trim();
  if (!name) return { skipped: 'Kayıtta servis adı yok' };
  const provider = PROVIDERS.find((p) => p.key === r.provider || p.names.test(name)) ?? null;
  const amount = typeof r.amount === 'number' ? r.amount : typeof r.amount === 'string' ? parseNumber(r.amount) : null;
  const currency = typeof r.currency === 'string' && /^[A-Z]{3}$/.test(r.currency.toUpperCase()) ? r.currency.toUpperCase() : null;
  const date = typeof r.date === 'string' ? mailDate(r.date) : null;
  const reasons: string[] = [];
  if (amount === null) reasons.push('Tutar bulunamadı');
  if (amount !== null && !currency) reasons.push('Para birimi belirsiz');
  if (!date) reasons.push('Tarih bulunamadı');
  if (!provider) reasons.push('Sağlayıcı tanınmadı');
  const source = (['gmail', 'drive', 'googlePlay'] as const).find((s) => s === r.source) ?? 'gmail';
  const kinds: EvidenceKind[] = ['payment', 'renewal', 'failed', 'trial', 'refund', 'cancellation'];
  const refId = String(r.id ?? r.refId ?? hash(JSON.stringify([name, amount, currency, date])));
  return {
    evidence: finalize({
      id: hash(`${source}|${refId}`), source, refId, date, amount, currency, kind: kinds.find((k) => k === r.kind) ?? 'payment', provider: provider?.key ?? null,
      name: provider?.name ?? name, category: String(r.category ?? provider?.category ?? 'Diğer'), billedVia: source === 'googlePlay' ? 'googlePlay' : 'direct',
      cadenceHint: (['weekly', 'monthly', 'yearly'] as const).find((c) => c === r.cadence) ?? null, nextBillingHint: typeof r.nextBillingAt === 'string' ? parseLooseDate(r.nextBillingAt) : null,
      link: safeSourceLink(typeof r.link === 'string' ? r.link : null), rawRef: {}, reviewReasons: reasons,
    }),
  };
}

/** Herhangi bir JSON kaydı: Gmail API iletisi, Drive dosyası, MailLike ({from, subject, text}) ya da elle kayıt. */
export function normalizeRecord(rec: unknown): NormalizeResult {
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return { skipped: 'Nesne olmayan kayıt' };
  const r = rec as Record<string, unknown>;
  if (isGmailMessage(r)) return normalizeMail(gmailToMail(r));
  if (isDriveFile(r)) return normalizeDriveFile(r);
  if (typeof r.subject === 'string' && (typeof r.text === 'string' || typeof r.body === 'string' || typeof r.html === 'string')) {
    const text = typeof r.text === 'string' ? r.text : typeof r.body === 'string' ? r.body : htmlToText(String(r.html)).text;
    return normalizeMail({ from: String(r.from ?? ''), subject: r.subject, date: mailDate(String(r.date ?? '')), text, messageId: typeof r.messageId === 'string' ? r.messageId : undefined, gmailId: typeof r.gmailId === 'string' ? r.gmailId : undefined });
  }
  return normalizeManual(r);
}

/** İçe aktarılan dosya: .eml, .json (dizi ya da {messages|files|items}), .txt/.html fatura metni, .pdf (yalnız dosya adı). */
export function parseImportFile(fileName: string, data: Buffer): { results: NormalizeResult[]; error?: string } {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  if (ext === 'eml') return { results: [normalizeMail(parseEml(data, base))] };
  if (ext === 'json') {
    let j: unknown;
    try { j = JSON.parse(data.toString('utf8')); } catch (e) { return { results: [], error: `${base}: geçersiz JSON (${(e as Error).message})` }; }
    const o = j as Record<string, unknown>;
    const list = Array.isArray(j) ? j : Array.isArray(o?.messages) ? o.messages : Array.isArray(o?.files) ? o.files : Array.isArray(o?.items) ? o.items : [j];
    return { results: (list as unknown[]).map(normalizeRecord) };
  }
  if (ext === 'txt' || ext === 'html' || ext === 'htm') {
    const text = ext === 'txt' ? data.toString('utf8') : htmlToText(data.toString('utf8')).text;
    return { results: [normalizeDriveFile({ name: base, text })] };
  }
  if (ext === 'pdf') return { results: [normalizeDriveFile({ name: base, mimeType: 'application/pdf' })] };
  return { results: [], error: `${base}: desteklenmeyen dosya türü (.eml, .json, .txt, .html, .pdf)` };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Tekrar ayıklama ve abonelik çıkarımı
// ---------------------------------------------------------------------------------------------------------------------------
export const subscriptionKey = (e: Pick<PaymentEvidence, 'provider' | 'name' | 'billedVia'>) => e.provider ?? `${e.billedVia === 'googlePlay' ? 'play' : 'x'}:${slug(e.name)}`;
const DAY = 86_400_000;
const t = (d: string | null) => (d ? new Date(d).getTime() : NaN);
const group = (k: EvidenceKind) => (k === 'payment' || k === 'renewal' ? 'paid' : k);
const rank: Record<Confidence, number> = { high: 3, medium: 2, low: 1 };

/** Aynı ödeme birden çok kaynakta (ör. Gmail makbuzu + Drive faturası, ya da aynı ileti iki kez) → biri tutulur. */
export function dedupeEvidence(list: PaymentEvidence[]): { unique: PaymentEvidence[]; duplicates: Array<{ id: string; duplicateOf: string }> } {
  const byId = new Map<string, PaymentEvidence>();
  const duplicates: Array<{ id: string; duplicateOf: string }> = [];
  for (const e of list) { if (byId.has(e.id)) duplicates.push({ id: e.id, duplicateOf: e.id }); else byId.set(e.id, e); }
  const sorted = [...byId.values()].sort((a, b) => rank[b.confidence] - rank[a.confidence] || (a.source === 'drive' ? 1 : 0) - (b.source === 'drive' ? 1 : 0));
  const unique: PaymentEvidence[] = [];
  for (const e of sorted) {
    const twin = unique.find((u) => subscriptionKey(u) === subscriptionKey(e) && group(u.kind) === group(e.kind)
      && Math.abs(t(u.date) - t(e.date)) <= 3 * DAY
      && (u.amount === null || e.amount === null || (Math.abs(u.amount - e.amount) < 0.01 && (u.currency === e.currency || !u.currency || !e.currency))));
    if (twin) duplicates.push({ id: e.id, duplicateOf: twin.id }); else unique.push(e);
  }
  unique.sort((a, b) => (t(a.date) || 0) - (t(b.date) || 0));
  return { unique, duplicates };
}

export function addCadence(dateIso: string, c: Cadence): string | null {
  const d = new Date(dateIso);
  if (Number.isNaN(d.getTime()) || c === 'unknown') return null;
  if (c === 'weekly') return new Date(d.getTime() + 7 * DAY).toISOString();
  const months = c === 'monthly' ? 1 : 12;
  const day = d.getUTCDate();
  const n = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1, d.getUTCHours(), d.getUTCMinutes()));
  const last = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + 1, 0)).getUTCDate();
  n.setUTCDate(Math.min(day, last));
  return n.toISOString();
}

function inferCadence(paid: PaymentEvidence[]): Cadence {
  for (let i = paid.length - 1; i >= 0; i--) if (paid[i].cadenceHint) return paid[i].cadenceHint!;
  if (paid.length < 2) return 'unknown';
  const gaps = paid.slice(1).map((e, i) => (t(e.date) - t(paid[i].date)) / DAY).filter((g) => g > 0).sort((a, b) => a - b);
  const g = gaps[Math.floor(gaps.length / 2)];
  if (g >= 5 && g <= 9) return 'weekly';
  if (g >= 25 && g <= 35) return 'monthly';
  if (g >= 350 && g <= 380) return 'yearly';
  return 'unknown';
}

export const monthlyOf = (amount: number | null, c: Cadence) => (amount === null ? null : c === 'monthly' ? amount : c === 'yearly' ? Math.round((amount / 12) * 100) / 100 : c === 'weekly' ? Math.round(((amount * 52) / 12) * 100) / 100 : null);
export const daysUntil = (iso: string, now: Date) => Math.ceil((new Date(iso).getTime() - now.getTime()) / DAY);

export function deriveSubscriptions(evidence: PaymentEvidence[], opts: { now?: Date; upcomingDays?: number } = {}): Subscription[] {
  const now = opts.now ?? new Date();
  const upcomingDays = opts.upcomingDays ?? 7;
  const { unique } = dedupeEvidence(evidence);
  const groups = new Map<string, PaymentEvidence[]>();
  for (const e of unique) { const k = subscriptionKey(e); groups.set(k, [...(groups.get(k) ?? []), e]); }
  const subs: Subscription[] = [];
  for (const [id, list] of groups) {
    const paid = list.filter((e) => e.kind === 'payment' || e.kind === 'renewal');
    const failed = list.filter((e) => e.kind === 'failed');
    const cancels = list.filter((e) => e.kind === 'cancellation');
    const trials = list.filter((e) => e.kind === 'trial');
    const latest = list[list.length - 1];
    const lastPaid = paid[paid.length - 1] ?? null;
    const ref = lastPaid ?? latest;
    const cadence = inferCadence(paid.length ? paid : list);
    const lastPaidAt = lastPaid?.date ?? null;
    const hinted = [...list].reverse().find((e) => e.nextBillingHint)?.nextBillingHint ?? null;
    const nextBillingAt = hinted && (!lastPaidAt || t(hinted) > t(lastPaidAt)) ? `${hinted}T00:00:00.000Z`.slice(0, 24) : lastPaidAt ? addCadence(lastPaidAt, cadence) : null;
    const reasons = [...ref.reviewReasons];
    if (cadence === 'unknown' && paid.length) reasons.push('Yenileme sıklığı bilinmiyor');
    const lastFailedAt = failed.length ? t(failed[failed.length - 1].date) : NaN;
    const canceledAt = cancels.length ? t(cancels[cancels.length - 1].date) : NaN;
    if (nextBillingAt && t(nextBillingAt) < now.getTime() - 7 * DAY && !(canceledAt >= t(lastPaidAt))) reasons.push('Beklenen yenileme makbuzu gelmedi');

    let status: SubscriptionStatus;
    if (cancels.length && (!lastPaidAt || canceledAt >= t(lastPaidAt))) status = 'canceled';
    else if (failed.length && (!lastPaidAt || lastFailedAt > t(lastPaidAt))) status = 'failed';
    else if (!paid.length && trials.length) status = 'trial';
    else if (reasons.length) status = 'needs_review';
    else if (nextBillingAt && daysUntil(nextBillingAt, now) <= upcomingDays && daysUntil(nextBillingAt, now) >= 0) status = 'upcoming';
    else status = 'active';
    // Doğrulama beklese de yaklaşan ödeme ayrıca bantta görünür (Report.upcoming).
    const p = providerInfo(ref.provider);
    const billedVia = ref.billedVia;
    const target = managementTarget({ provider: ref.provider, billedVia });
    const confidence: Confidence = !reasons.length ? 'high' : ref.confidence === 'low' ? 'low' : 'medium';
    subs.push({
      id, provider: ref.provider, name: ref.name, category: p?.category ?? ref.category, amount: ref.amount, currency: ref.currency, cadence,
      firstPaidAt: paid[0]?.date ?? null, lastPaidAt, nextBillingAt: status === 'canceled' ? null : nextBillingAt, status, billedVia,
      source: [...new Set(list.map((e) => e.source))], managementUrl: target?.url ?? null, cancellationUrl: target?.kind === 'cancel' ? target.url : null,
      manageHint: target?.hint ?? null, evidenceIds: list.map((e) => e.id), paymentCount: paid.length, confidence, reviewReasons: reasons,
      monthlyEquivalent: status === 'canceled' ? null : monthlyOf(ref.amount, cadence),
    });
  }
  const order: Record<SubscriptionStatus, number> = { failed: 0, upcoming: 1, needs_review: 2, active: 3, trial: 4, canceled: 5 };
  return subs.sort((a, b) => order[a.status] - order[b.status] || (t(a.nextBillingAt) || Infinity) - (t(b.nextBillingAt) || Infinity) || a.name.localeCompare(b.name, 'tr'));
}

// ---------------------------------------------------------------------------------------------------------------------------
// Rapor, uyarılar, metin
// ---------------------------------------------------------------------------------------------------------------------------
export function formatMoney(amount: number | null, currency: string | null): string {
  if (amount === null) return 'tutar yok';
  if (!currency) return amount.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  try { return new Intl.NumberFormat('tr-TR', { style: 'currency', currency }).format(amount); } catch { return `${amount.toFixed(2)} ${currency}`; }
}
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '—');
export const currentPeriod = (now = new Date()) => now.toISOString().slice(0, 7);

export function buildReport(evidence: PaymentEvidence[], opts: { period?: string; now?: Date; upcomingDays?: number; missingSources?: string[] } = {}): Report {
  const now = opts.now ?? new Date();
  const period = opts.period && /^\d{4}-\d{2}$/.test(opts.period) ? opts.period : currentPeriod(now);
  const upcomingDays = opts.upcomingDays ?? 14;
  const subs = deriveSubscriptions(evidence, { now, upcomingDays });
  const subOf = new Map(subs.flatMap((s) => s.evidenceIds.map((id) => [id, s] as const)));
  const { unique } = dedupeEvidence(evidence);
  const items: ReportItem[] = unique.filter((e) => e.date?.startsWith(period)).map((e) => ({
    evidenceId: e.id, subscriptionId: subOf.get(e.id)?.id ?? subscriptionKey(e), name: e.name, date: e.date!, amount: e.amount, currency: e.currency, kind: e.kind, source: e.source, link: e.link, needsReview: e.needsReview,
  }));
  const totals = new Map<string, CurrencyTotal>();
  const tot = (c: string) => totals.get(c) ?? (totals.set(c, { currency: c, paid: 0, paidCount: 0, monthlyEquivalent: 0, subscriptions: 0 }), totals.get(c)!);
  for (const it of items) if ((it.kind === 'payment' || it.kind === 'renewal') && it.amount !== null && it.currency) { const x = tot(it.currency); x.paid = Math.round((x.paid + it.amount) * 100) / 100; x.paidCount++; }
  for (const s of subs) if (s.monthlyEquivalent !== null && s.currency && s.status !== 'canceled') { const x = tot(s.currency); x.monthlyEquivalent = Math.round((x.monthlyEquivalent + s.monthlyEquivalent) * 100) / 100; x.subscriptions++; }
  const upcoming: UpcomingItem[] = subs.filter((s) => s.nextBillingAt && s.status !== 'canceled' && daysUntil(s.nextBillingAt, now) >= 0 && daysUntil(s.nextBillingAt, now) <= upcomingDays)
    .map((s) => ({ subscriptionId: s.id, name: s.name, nextBillingAt: s.nextBillingAt!, daysLeft: daysUntil(s.nextBillingAt!, now), amount: s.amount, currency: s.currency }))
    .sort((a, b) => a.daysLeft - b.daysLeft || a.name.localeCompare(b.name, 'tr'));
  const failed = subs.filter((s) => s.status === 'failed').map((s) => {
    const last = unique.filter((e) => subscriptionKey(e) === s.id && e.kind === 'failed').pop();
    return { subscriptionId: s.id, name: s.name, date: last?.date ?? null, amount: last?.amount ?? s.amount, currency: last?.currency ?? s.currency };
  });
  const report: Report = {
    period, generatedAt: now.toISOString(), totals: [...totals.values()].sort((a, b) => b.monthlyEquivalent - a.monthlyEquivalent), items, upcoming, failed,
    needsReview: subs.filter((s) => s.status === 'needs_review' || s.reviewReasons.length).length, subscriptions: subs.filter((s) => s.status !== 'canceled').length,
    missingSources: opts.missingSources ?? [], text: '',
  };
  report.text = reportText(report);
  return report;
}

const SOURCE_TR: Record<string, string> = { gmail: 'Gmail', drive: 'Google Drive', googlePlay: 'Google Play' };
export function reportText(r: Report): string {
  const lines = [`💳 Ödeme raporu — ${r.period}`];
  if (!r.totals.length && !r.items.length) lines.push('Bu dönem için kanıt yok.');
  for (const x of r.totals) lines.push(`• ${x.currency}: bu ay ödenen ${formatMoney(x.paid, x.currency)} (${x.paidCount} ödeme) · aylık eşdeğer ${formatMoney(x.monthlyEquivalent, x.currency)}`);
  if (r.upcoming.length) { lines.push('', '⏰ Yaklaşan ödemeler'); for (const u of r.upcoming) lines.push(`• ${u.name} — ${fmtDate(u.nextBillingAt)} (${u.daysLeft === 0 ? 'bugün' : `${u.daysLeft} gün`}) · ${formatMoney(u.amount, u.currency)}`); }
  if (r.failed.length) { lines.push('', '⚠️ Başarısız ödemeler'); for (const f of r.failed) lines.push(`• ${f.name} — ${fmtDate(f.date)}`); }
  if (r.needsReview) lines.push('', `🔎 ${r.needsReview} abonelik doğrulama bekliyor`);
  if (r.missingSources.length) lines.push('', `Bağlanması bekleniyor: ${r.missingSources.map((s) => SOURCE_TR[s] ?? s).join(', ')} — rapor yalnız içe aktarılan kanıtlarla hazırlandı.`);
  return lines.join('\n');
}

export type AlertType = 'new' | 'upcoming' | 'failed';
export interface SubscriptionAlert { key: string; type: AlertType; subscriptionId: string; name: string; date: string | null; amount: number | null; currency: string | null; daysLeft: number | null; managementUrl: string | null; text: string }

/** Yeni abonelik, yaklaşan yenileme ve başarısız ödeme uyarıları. `notified` içindeki anahtarlar yeniden üretilmez. */
export function computeAlerts(evidence: PaymentEvidence[], opts: { now?: Date; upcomingDays?: number; types?: AlertType[]; seen?: Set<string>; notified?: Set<string> } = {}): { alerts: SubscriptionAlert[]; subscriptions: Subscription[] } {
  const now = opts.now ?? new Date();
  const upcomingDays = opts.upcomingDays ?? 3;
  const types = new Set(opts.types ?? ['new', 'upcoming', 'failed']);
  const subs = deriveSubscriptions(evidence, { now, upcomingDays });
  const { unique } = dedupeEvidence(evidence);
  const alerts: SubscriptionAlert[] = [];
  const base = (s: Subscription) => ({ subscriptionId: s.id, name: s.name, amount: s.amount, currency: s.currency, managementUrl: s.managementUrl });
  for (const s of subs) {
    if (types.has('new') && opts.seen && !opts.seen.has(s.id) && s.status !== 'canceled') {
      alerts.push({ ...base(s), key: `new:${s.id}`, type: 'new', date: s.firstPaidAt ?? s.lastPaidAt, daysLeft: null,
        text: `🆕 Yeni abonelik algılandı: ${s.name} — ${formatMoney(s.amount, s.currency)}${s.cadence !== 'unknown' ? ` / ${{ weekly: 'hafta', monthly: 'ay', yearly: 'yıl' }[s.cadence]}` : ''}. İlk ödeme: ${fmtDate(s.firstPaidAt)}${s.nextBillingAt ? `, sonraki yenileme: ${fmtDate(s.nextBillingAt)}` : ''}.${s.reviewReasons.length ? ` (Doğrulama bekliyor: ${s.reviewReasons.join('; ')})` : ''}` });
    }
    if (types.has('upcoming') && s.nextBillingAt && s.status !== 'canceled' && s.status !== 'failed') {
      const d = daysUntil(s.nextBillingAt, now);
      if (d >= 0 && d <= upcomingDays) alerts.push({ ...base(s), key: `upcoming:${s.id}:${s.nextBillingAt.slice(0, 10)}`, type: 'upcoming', date: s.nextBillingAt, daysLeft: d,
        text: `⏰ ${s.name} ${d === 0 ? 'bugün' : `${d} gün sonra`} yenileniyor (${fmtDate(s.nextBillingAt)}) — ${formatMoney(s.amount, s.currency)}.` });
    }
    if (types.has('failed') && s.status === 'failed') {
      const f = unique.filter((e) => subscriptionKey(e) === s.id && e.kind === 'failed').pop()!;
      alerts.push({ ...base(s), key: `failed:${s.id}:${f.id}`, type: 'failed', date: f.date, daysLeft: null,
        text: `⚠️ ${s.name} ödemesi başarısız (${fmtDate(f.date)}). Ödeme yöntemini sağlayıcının resmi sayfasından kontrol edin${s.managementUrl ? `: ${s.managementUrl}` : ''}.` });
    }
  }
  return { alerts: alerts.filter((a) => !opts.notified?.has(a.key)), subscriptions: subs };
}

/** Kaynak bağlantı durumu: bu sürümde Google OAuth yok → Gmail/Drive "bağlanması bekleniyor"; Google Play yalnız Gmail makbuzları üzerinden. */
export interface SourceStatus { key: EvidenceSource | 'import'; label: string; state: 'awaiting' | 'via-gmail' | 'ready'; stateLabel: string; detail: string; evidence: number }
export function sourceStatuses(counts: Partial<Record<EvidenceSource, number>>, imported: number): SourceStatus[] {
  return [
    { key: 'gmail', label: 'Gmail', state: 'awaiting', stateLabel: 'Bağlanması bekleniyor', evidence: counts.gmail ?? 0,
      detail: 'Bu sürümde Gmail OAuth bağlantısı yok. Gmail’de makbuz iletisini açıp ⋮ → “İletiyi indir” ile .eml olarak kaydedin ve “Makbuz içe aktar” ile yükleyin; Gmail API ileti JSON’u da kabul edilir.' },
    { key: 'drive', label: 'Google Drive', state: 'awaiting', stateLabel: 'Bağlanması bekleniyor', evidence: counts.drive ?? 0,
      detail: 'Bu sürümde Drive OAuth bağlantısı yok. Faturaları indirip (.pdf/.txt/.html) ya da Drive files.list JSON’u olarak içe aktarın. PDF metni okunmaz; tutar dosya adından alınamazsa “doğrulama bekliyor” olarak işaretlenir.' },
    { key: 'googlePlay', label: 'Google Play', state: 'via-gmail', stateLabel: 'Gmail makbuzları üzerinden', evidence: counts.googlePlay ?? 0,
      detail: 'Kişisel Google Play ödeme geçmişi için genel bir API yok. Play makbuzları Gmail’e gelen googleplay-noreply@google.com e-postalarından okunur; Gmail bağlanana kadar .eml içe aktarın.' },
    { key: 'import', label: 'Yerel içe aktarma', state: 'ready', stateLabel: imported ? `${imported} kanıt` : 'Hazır', evidence: imported,
      detail: 'Dosyalar yalnız bu bilgisayarda okunur ve SQLite’ta saklanır; hiçbir sağlayıcıya istek gönderilmez.' },
  ];
}
export const MISSING_SOURCES: EvidenceSource[] = ['gmail', 'drive', 'googlePlay'];
