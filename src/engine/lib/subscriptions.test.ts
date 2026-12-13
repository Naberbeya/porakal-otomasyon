import { describe, expect, it } from 'vitest';
import {
  buildReport, computeAlerts, dedupeEvidence, deriveSubscriptions, findAmounts, managementTarget, normalizeDriveFile, normalizeMail, normalizeRecord,
  parseEml, parseImportFile, parseLooseDate, parseNumber, PROVIDERS, safeOfficialUrl, STORE_MANAGEMENT, type PaymentEvidence,
} from './subscriptions';

// Test girdileri: biçimleri gerçek makbuz yapısına benzeyen, elle yazılmış örnekler (gerçek kişisel veri değil).
const eml = (o: { from: string; subject: string; date: string; body: string; id?: string; html?: boolean; qp?: boolean; b64?: boolean }) => [
  `From: ${o.from}`, `To: kullanici@example.com`, `Subject: ${o.subject}`, `Date: ${o.date}`, `Message-ID: <${o.id ?? Math.random().toString(36).slice(2)}@mail.example>`,
  'MIME-Version: 1.0', `Content-Type: ${o.html ? 'text/html' : 'text/plain'}; charset="UTF-8"`,
  `Content-Transfer-Encoding: ${o.b64 ? 'base64' : o.qp ? 'quoted-printable' : '8bit'}`, '',
  o.b64 ? Buffer.from(o.body, 'utf8').toString('base64') : o.body,
].join('\r\n');

const NETFLIX = eml({ from: 'Netflix <info@account.netflix.com>', subject: 'Netflix makbuzunuz', date: 'Tue, 6 Oct 2026 09:12:00 +0300', id: 'nf-oct',
  body: 'Merhaba,\nÖdemeniz alındı.\nPlan: Standart\nToplam: ₺229,99\nSonraki ödeme tarihi: 6 Kasım 2026\nNetflix' });

const ev = (r: ReturnType<typeof normalizeMail>) => { if (!('evidence' in r)) throw new Error(`atlandı: ${r.skipped}`); return r.evidence; };

describe('tutar ve tarih ayrıştırma', () => {
  it('TR/EN sayı biçimleri', () => {
    expect(parseNumber('229,99')).toBe(229.99);
    expect(parseNumber('1.234,56')).toBe(1234.56);
    expect(parseNumber('1,234.56')).toBe(1234.56);
    expect(parseNumber('9.99')).toBe(9.99);
    expect(parseNumber('1.234')).toBe(1234);
  });
  it('sembol/kod önce ya da sonra', () => {
    expect(findAmounts('₺57,99 / $9.99 / 10,99 € / USD 20.00 / 149,99 TL').map((a) => [a.amount, a.currency])).toEqual([[57.99, 'TRY'], [9.99, 'USD'], [10.99, 'EUR'], [20, 'USD'], [149.99, 'TRY']]);
  });
  it('boşluk binlik ayırıcı sayılmaz (tarih + tutar birleşmez)', () => {
    expect(findAmounts('Netflix Fatura 2026-10 149,99TL').map((a) => a.amount)).toEqual([149.99]);
  });
  it('tarihler: ISO, gün.ay.yıl, Türkçe ve İngilizce ay adları', () => {
    expect(parseLooseDate('2026-11-06')).toBe('2026-11-06');
    expect(parseLooseDate('Yenileme 06.11.2026')).toBe('2026-11-06');
    expect(parseLooseDate('6 Kasım 2026')).toBe('2026-11-06');
    expect(parseLooseDate('November 6, 2026')).toBe('2026-11-06');
    expect(parseLooseDate('31.02.2026')).toBeNull();
  });
});

describe('ödeme normalizasyonu', () => {
  it('Gmail .eml makbuzu (Türkçe, düz metin)', () => {
    const e = ev(normalizeMail(parseEml(NETFLIX, 'netflix.eml')));
    expect(e).toMatchObject({ source: 'gmail', provider: 'netflix', name: 'Netflix', amount: 229.99, currency: 'TRY', kind: 'payment', category: 'Video', nextBillingHint: '2026-11-06', confidence: 'high', needsReview: false, refId: 'nf-oct@mail.example' });
    expect(e.date).toBe('2026-10-06T06:12:00.000Z');
    expect(e.link).toBe('https://mail.google.com/mail/u/0/#search/rfc822msgid%3Anf-oct%40mail.example');
  });

  it('.eml: base64 gövde + RFC 2047 kodlu konu + HTML', () => {
    const raw = eml({ from: '=?UTF-8?B?U3BvdGlmeQ==?= <no-reply@spotify.com>', subject: '=?UTF-8?Q?Spotify_Premium_=C3=B6demeniz?=', date: 'Wed, 14 Oct 2026 10:00:00 +0000', html: true, b64: true,
      body: '<html><body><h1>Teşekkürler</h1><table><tr><td>Premium Individual</td><td>$11.99/month</td></tr><tr><td>Total</td><td>$11.99</td></tr></table></body></html>' });
    const m = parseEml(raw);
    expect(m.subject).toBe('Spotify Premium ödemeniz');
    const e = ev(normalizeMail(m));
    expect(e).toMatchObject({ provider: 'spotify', amount: 11.99, currency: 'USD', cadenceHint: 'monthly', confidence: 'high' });
  });

  it('.eml: quoted-printable gövde (Türkçe karakter)', () => {
    const raw = eml({ from: 'Claude <billing@mail.anthropic.com>', subject: 'Claude Pro faturanız', date: 'Thu, 1 Oct 2026 08:00:00 +0000', qp: true,
      body: 'Faturan=C4=B1z haz=C4=B1r.\r\nClaude Pro (ayl=C4=B1k)\r\nToplam: US$20.00' });
    const e = ev(normalizeMail(parseEml(raw)));
    expect(e).toMatchObject({ provider: 'claude', amount: 20, currency: 'USD', cadenceHint: 'monthly' });
  });

  it('Gmail API ileti JSON\'u (users.messages.get, format=full)', () => {
    const data = Buffer.from('Your receipt\nYouTube Premium\nAmount charged: ₺57,99\nNext billing date: Nov 12, 2026').toString('base64url');
    const r = normalizeRecord({ id: '18f2a9c4d5e6f701', threadId: 't1', internalDate: String(Date.UTC(2026, 9, 12, 7)), payload: {
      mimeType: 'multipart/alternative', headers: [{ name: 'From', value: 'YouTube <noreply@youtube.com>' }, { name: 'Subject', value: 'Your YouTube Premium receipt' }],
      parts: [{ mimeType: 'text/plain', body: { data } }],
    } });
    const e = ev(r as never);
    expect(e).toMatchObject({ source: 'gmail', provider: 'youtube', amount: 57.99, currency: 'TRY', nextBillingHint: '2026-11-12', link: 'https://mail.google.com/mail/u/0/#all/18f2a9c4d5e6f701' });
  });

  it('Google Play makbuzu: kaynak googlePlay, mağaza üzerinden faturalama, ürün adı', () => {
    const raw = eml({ from: 'Google Play <googleplay-noreply@google.com>', subject: 'Google Play sipariş makbuzunuz (12 Eki 2026)', date: 'Mon, 12 Oct 2026 07:00:00 +0000',
      body: 'Sipariş numarası: GPA.3312-0000-0000-00000\nÜrün: Duolingo Super (Duolingo)\nAbonelik: ₺179,99/ay\nToplam: ₺179,99/ay\nSonraki ödeme tarihi: 12 Kas 2026' });
    const e = ev(normalizeMail(parseEml(raw)));
    expect(e).toMatchObject({ source: 'googlePlay', billedVia: 'googlePlay', name: 'Duolingo Super (Duolingo)', provider: null, amount: 179.99, currency: 'TRY', cadenceHint: 'monthly', category: 'Uygulama' });
    // Tanınmayan uygulama ama Play üzerinden: iptal yolu resmi Play abonelik sayfası.
    const [sub] = deriveSubscriptions([e], { now: new Date('2026-10-20T00:00:00Z') });
    expect(sub.managementUrl).toBe(STORE_MANAGEMENT.googlePlay.url);
  });

  it('Drive fatura kaydı: metinli ve yalnız dosya adlı (PDF) hâller', () => {
    const withText = normalizeDriveFile({ id: '1AbCdEfGhIjKlMnOp', name: 'GitHub fatura Ekim.txt', mimeType: 'text/plain', createdTime: '2026-10-03T00:00:00Z', webViewLink: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view',
      text: 'GitHub, Inc. Invoice\nDate: 2026-10-03\nGitHub Pro (yearly)\nTotal: $48.00' });
    expect(ev(withText as never)).toMatchObject({ source: 'drive', provider: 'github', amount: 48, currency: 'USD', cadenceHint: 'yearly', confidence: 'high', link: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view' });
    const pdf = ev(normalizeDriveFile({ id: '1ZzYyXxWwVvUuTtSs', name: 'Netflix_Fatura_2026-10-06.pdf', mimeType: 'application/pdf' }) as never);
    expect(pdf).toMatchObject({ amount: null, needsReview: true, confidence: 'low', provider: 'netflix', date: '2026-10-06T00:00:00.000Z' });
    expect(pdf.reviewReasons).toContain('PDF/dosya metni okunamadı (yalnız dosya adı)');
  });

  it('makbuz olmayan ileti atlanır; kötü niyetli Drive bağlantısı saklanmaz', () => {
    const r = normalizeMail(parseEml(eml({ from: 'Bülten <news@example.com>', subject: 'Haftalık haberler', date: 'Mon, 5 Oct 2026 07:00:00 +0000', body: 'Bu hafta neler oldu' })));
    expect('skipped' in r).toBe(true);
    const d = ev(normalizeDriveFile({ name: 'Spotify fatura.txt', text: 'Spotify invoice 2026-10-01 Total: $11.99', webViewLink: 'https://drive.google.com.evil.example/x' }) as never);
    expect(d.link).toBeNull();
  });

  it('içe aktarma dosyaları: .json (Gmail listesi), desteklenmeyen tür, bozuk JSON', () => {
    const j = parseImportFile('gmail.json', Buffer.from(JSON.stringify({ messages: [{ from: 'Netflix <info@account.netflix.com>', subject: 'Netflix makbuzunuz', date: '2026-09-06T06:00:00Z', text: 'Toplam: ₺229,99' }] })));
    expect(j.results).toHaveLength(1);
    expect(parseImportFile('x.docx', Buffer.from('')).error).toMatch(/desteklenmeyen/);
    expect(parseImportFile('x.json', Buffer.from('{')).error).toMatch(/geçersiz JSON/);
  });
});

describe('eksik / belirsiz veri', () => {
  it('tutarsız yenileme bildirimi kanıt olur ama doğrulama bekler', () => {
    const e = ev(normalizeMail(parseEml(eml({ from: 'Dropbox <no-reply@dropbox.com>', subject: 'Dropbox aboneliğiniz yenilendi', date: 'Fri, 2 Oct 2026 07:00:00 +0000', body: 'Planınız yenilendi. Ayrıntılar hesabınızda.' }))));
    expect(e).toMatchObject({ kind: 'renewal', amount: null, needsReview: true, confidence: 'low' });
    expect(e.reviewReasons).toContain('Tutar bulunamadı');
  });
  it('birden çok tutar: en büyüğü + gerekçe; tanınmayan sağlayıcı', () => {
    const e = ev(normalizeMail(parseEml(eml({ from: 'Acme Cloud <billing@acme.example>', subject: 'Payment receipt', date: 'Fri, 2 Oct 2026 07:00:00 +0000', body: 'Storage $3.00\nCompute $7.50' }))));
    expect(e).toMatchObject({ amount: 7.5, provider: null, name: 'Acme Cloud', needsReview: true });
    expect(e.reviewReasons).toEqual(expect.arrayContaining(['Birden çok tutar var; en büyüğü seçildi', 'Sağlayıcı tanınmadı']));
    const [sub] = deriveSubscriptions([e], { now: new Date('2026-10-10T00:00:00Z') });
    expect(sub).toMatchObject({ status: 'needs_review', managementUrl: null, cadence: 'unknown' });
    expect(sub.reviewReasons).toContain('Yenileme sıklığı bilinmiyor');
  });
  it('para birimi yoksa belirsiz', () => {
    const e = ev(normalizeRecord({ name: 'Spotify', amount: '11,99', date: '2026-10-01' }) as never);
    expect(e.reviewReasons).toContain('Para birimi belirsiz');
  });
});

const NOW = new Date('2026-10-28T09:00:00Z');
const mk = (o: Partial<PaymentEvidence> & Pick<PaymentEvidence, 'id' | 'date'>): PaymentEvidence => ({
  source: 'gmail', refId: o.id, amount: 229.99, currency: 'TRY', kind: 'payment', provider: 'netflix', name: 'Netflix', category: 'Video', billedVia: 'direct',
  cadenceHint: null, nextBillingHint: null, link: null, rawRef: {}, confidence: 'high', needsReview: false, reviewReasons: [], ...o,
  date: o.date ? new Date(o.date).toISOString() : null, // normalizasyon çıktısı her zaman tam ISO
});

describe('tekrar ayıklama', () => {
  it('aynı ödeme Gmail + Drive (±3 gün) ve aynı ileti iki kez → tek kanıt', () => {
    const a = mk({ id: 'a', date: '2026-10-06T06:00:00Z' });
    const b = mk({ id: 'b', date: '2026-10-07T00:00:00Z', source: 'drive', confidence: 'low', amount: null, needsReview: true, reviewReasons: ['PDF/dosya metni okunamadı (yalnız dosya adı)'] });
    const { unique, duplicates } = dedupeEvidence([b, a, a]);
    expect(unique.map((e) => e.id)).toEqual(['a']);
    expect(duplicates).toEqual(expect.arrayContaining([{ id: 'a', duplicateOf: 'a' }, { id: 'b', duplicateOf: 'a' }]));
  });
  it('ardışık aylık ödemeler ayıklanmaz; farklı tutar ayıklanmaz', () => {
    const { unique } = dedupeEvidence([mk({ id: 'sep', date: '2026-09-06T06:00:00Z' }), mk({ id: 'oct', date: '2026-10-06T06:00:00Z' }), mk({ id: 'oct2', date: '2026-10-06T07:00:00Z', amount: 99 })]);
    expect(unique).toHaveLength(3);
  });
});

describe('abonelik çıkarımı, aylık toplam, eşik uyarıları', () => {
  const evidence = [
    mk({ id: 'nf1', date: '2026-08-06T06:00:00Z' }), mk({ id: 'nf2', date: '2026-09-06T06:00:00Z' }), mk({ id: 'nf3', date: '2026-10-06T06:00:00Z' }),
    mk({ id: 'sp1', date: '2026-10-01T06:00:00Z', provider: 'spotify', name: 'Spotify', category: 'Müzik', amount: 11.99, currency: 'USD', cadenceHint: 'monthly' }),
    mk({ id: 'gh1', date: '2025-11-01T06:00:00Z', provider: 'github', name: 'GitHub', category: 'Geliştirici', amount: 48, currency: 'USD', cadenceHint: 'yearly' }),
    mk({ id: 'cl1', date: '2026-09-25T06:00:00Z', provider: 'claude', name: 'Claude', category: 'Yapay zekâ', amount: 20, currency: 'USD', cadenceHint: 'monthly' }),
    mk({ id: 'cl2', date: '2026-10-25T06:00:00Z', provider: 'claude', name: 'Claude', category: 'Yapay zekâ', amount: 20, currency: 'USD', kind: 'failed' }),
  ];

  it('sıklık aralıktan çıkarılır, sonraki yenileme hesaplanır, durumlar', () => {
    const subs = deriveSubscriptions(evidence, { now: NOW, upcomingDays: 7 });
    const by = Object.fromEntries(subs.map((s) => [s.id, s]));
    expect(by.netflix).toMatchObject({ cadence: 'monthly', firstPaidAt: '2026-08-06T06:00:00.000Z', lastPaidAt: '2026-10-06T06:00:00.000Z', nextBillingAt: '2026-11-06T06:00:00.000Z', paymentCount: 3, status: 'active', monthlyEquivalent: 229.99 });
    expect(by.github).toMatchObject({ cadence: 'yearly', nextBillingAt: '2026-11-01T06:00:00.000Z', status: 'upcoming', monthlyEquivalent: 4 });
    expect(by.claude.status).toBe('failed');
    expect(subs[0].id).toBe('claude'); // başarısız en üstte
    expect(by.netflix.managementUrl).toBe('https://www.netflix.com/cancelplan');
  });

  it('aylık rapor: dönem toplamı para birimi başına, aylık eşdeğer, yaklaşanlar, eksik kaynaklar', () => {
    const r = buildReport(evidence, { now: NOW, period: '2026-10', upcomingDays: 14, missingSources: ['gmail', 'drive', 'googlePlay'] });
    const try_ = r.totals.find((x) => x.currency === 'TRY')!;
    const usd = r.totals.find((x) => x.currency === 'USD')!;
    expect(try_).toMatchObject({ paid: 229.99, paidCount: 1, monthlyEquivalent: 229.99 });
    expect(usd).toMatchObject({ paid: 11.99, paidCount: 1, monthlyEquivalent: 35.99 }); // 11.99 + 48/12 + 20 (başarısız da aktif sayılır)
    expect(r.items.map((i) => i.evidenceId)).toEqual(['sp1', 'nf3', 'cl2']);
    expect(r.upcoming.map((u) => [u.name, u.daysLeft])).toEqual([['GitHub', 4], ['Spotify', 4], ['Netflix', 9]]);
    expect(r.failed.map((f) => f.name)).toEqual(['Claude']);
    expect(r.text).toContain('Bağlanması bekleniyor: Gmail, Google Drive, Google Play');
  });

  it('uyarılar: eşik içi yenileme, başarısız ödeme, yeni abonelik; bildirilenler tekrarlanmaz', () => {
    const first = computeAlerts(evidence, { now: NOW, upcomingDays: 3, seen: new Set(['netflix', 'github', 'claude']) });
    expect(first.alerts.map((a) => a.key).sort()).toEqual(['failed:claude:cl2', 'new:spotify'].sort());
    const wider = computeAlerts(evidence, { now: NOW, upcomingDays: 5, seen: new Set(['netflix', 'github', 'claude', 'spotify']) });
    expect(wider.alerts.map((a) => a.key).sort()).toEqual(['failed:claude:cl2', 'upcoming:github:2026-11-01', 'upcoming:spotify:2026-11-01']);
    expect(wider.alerts.find((a) => a.type === 'upcoming')!.text).toMatch(/4 gün sonra yenileniyor/);
    const again = computeAlerts(evidence, { now: NOW, upcomingDays: 5, seen: new Set(['netflix', 'github', 'claude', 'spotify']), notified: new Set(wider.alerts.map((a) => a.key)) });
    expect(again.alerts).toEqual([]);
  });

  it('iptal sonrası abonelik iptal edildi sayılır, toplamlara girmez', () => {
    const subs = deriveSubscriptions([...evidence, mk({ id: 'nfx', date: '2026-10-10T00:00:00Z', kind: 'cancellation', amount: null })], { now: NOW });
    const nf = subs.find((s) => s.id === 'netflix')!;
    expect(nf).toMatchObject({ status: 'canceled', nextBillingAt: null, monthlyEquivalent: null });
  });

  it('beklenen yenileme gelmediyse doğrulama bekler', () => {
    const [s] = deriveSubscriptions([mk({ id: 'old', date: '2026-08-01T00:00:00Z', cadenceHint: 'monthly' })], { now: NOW });
    expect(s.status).toBe('needs_review');
    expect(s.reviewReasons).toContain('Beklenen yenileme makbuzu gelmedi');
  });
});

describe('iptal / yönetim URL güvenliği', () => {
  const d = ['netflix.com'];
  it('yalnız https + izinli alan adı', () => {
    expect(safeOfficialUrl('https://www.netflix.com/cancelplan', d)).toBe('https://www.netflix.com/cancelplan');
    expect(safeOfficialUrl('https://netflix.com/account', d)).toBe('https://netflix.com/account');
    for (const bad of [
      'http://www.netflix.com/cancelplan', 'https://netflix.com.evil.example/', 'https://evilnetflix.com/', 'https://user:pw@www.netflix.com/',
      'https://www.netflix.com:8443/', 'javascript:alert(1)', 'file:///etc/passwd', 'https://xn--netflx-yta.com/', 'https://www.nеtflix.com/', '', null,
    ]) expect(safeOfficialUrl(bad as string, d), String(bad)).toBeNull();
  });
  it('katalogdaki her resmi bağlantı kendi izin listesinden geçer', () => {
    for (const p of PROVIDERS) {
      expect(safeOfficialUrl(p.managementUrl, p.domains), p.key).toBe(p.managementUrl);
      if (p.cancellationUrl) expect(safeOfficialUrl(p.cancellationUrl, p.domains), p.key).toBe(p.cancellationUrl);
    }
    for (const s of Object.values(STORE_MANAGEMENT)) expect(safeOfficialUrl(s.url, s.domains)).toBe(s.url);
  });
  it('hedef her zaman katalogdan; e-postadaki bağlantı kullanılmaz; bilinmeyen sağlayıcıda yok', () => {
    const phish = ev(normalizeMail(parseEml(eml({ from: 'Netflix <info@account.netflix.com>', subject: 'Netflix makbuzunuz', date: 'Tue, 6 Oct 2026 09:12:00 +0300', body: 'Toplam: ₺229,99\nİptal için: https://netflix-cancel.example/login' }))));
    const [sub] = deriveSubscriptions([phish], { now: new Date('2026-10-10T00:00:00Z') });
    expect(sub.managementUrl).toBe('https://www.netflix.com/cancelplan');
    expect(managementTarget({ provider: null, billedVia: 'direct' })).toBeNull();
    expect(managementTarget({ provider: 'spotify', billedVia: 'direct' })).toMatchObject({ kind: 'manage', host: 'www.spotify.com' });
    expect(managementTarget({ provider: 'netflix', billedVia: 'appStore' })).toMatchObject({ host: 'apps.apple.com' });
  });
});
