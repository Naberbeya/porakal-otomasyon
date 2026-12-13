---
version: alpha
name: N8N Masaüstü — Abonelikler (Monitor + Operate)
description: Abonelik ve ödeme yüzeyinin tasarım sistemi. Apple'ın tasarım ilkelerinden (sistem yazı tipi, geniş boşluk, siyah/açık ritim, malzeme derinliği) esinlenen özgün bir yüzey; hiçbir Apple ekranının kopyası değildir. Uygulamanın geri kalanı n8n jetonlarını kullanır, bu jetonlar yalnız Abonelikler ekranına uygulanır.
colors:
  primary: "#1D1D1F"
  on-primary: "#FFFFFF"
  ink: "#000000"
  ink-raised: "#1C1C1E"
  ink-line: "#38383A"
  on-ink: "#F5F5F7"
  on-ink-muted: "#A1A1A6"
  paper: "#F5F5F7"
  surface: "#FFFFFF"
  line: "#D2D2D7"
  text: "#1D1D1F"
  text-muted: "#6E6E73"
  cyan: "#0071A4"
  cyan-bright: "#64D2FF"
  amber: "#8A5A00"
  amber-bright: "#FFD60A"
  coral: "#C0362C"
  coral-bright: "#FF6961"
  green: "#1B7F3B"
  green-bright: "#30D158"
  glass-light: "rgba(255, 255, 255, 0.72)"
  glass-dark: "rgba(28, 28, 30, 0.72)"
  scrim: "rgba(0, 0, 0, 0.48)"
typography:
  display:
    fontFamily: system-ui
    fontSize: 56px
    fontWeight: 700
    lineHeight: 1.05
    letterSpacing: -0.03em
    fontFeature: '"tnum"'
  headline:
    fontFamily: system-ui
    fontSize: 28px
    fontWeight: 600
    lineHeight: 1.14
    letterSpacing: -0.02em
  title:
    fontFamily: system-ui
    fontSize: 17px
    fontWeight: 600
    lineHeight: 1.29
    letterSpacing: -0.01em
  body:
    fontFamily: system-ui
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.47
    letterSpacing: 0em
  number:
    fontFamily: system-ui
    fontSize: 15px
    fontWeight: 600
    lineHeight: 1.33
    letterSpacing: 0em
    fontFeature: '"tnum"'
  caption:
    fontFamily: system-ui
    fontSize: 12px
    fontWeight: 500
    lineHeight: 1.33
    letterSpacing: 0.01em
  eyebrow:
    fontFamily: system-ui
    fontSize: 12px
    fontWeight: 600
    lineHeight: 1.33
    letterSpacing: 0.06em
rounded:
  sm: 8px
  md: 12px
  lg: 18px
  xl: 24px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  2xl: 32px
  3xl: 48px
  4xl: 64px
  detail-width: 400px
  list-max: 1120px
components:
  hero-band:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.on-ink}"
    typography: "{typography.display}"
    padding: 48px
  glass-bar:
    backgroundColor: "{colors.glass-light}"
    textColor: "{colors.text}"
    height: 56px
  glass-bar-dark:
    backgroundColor: "{colors.glass-dark}"
    textColor: "{colors.on-ink}"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg}"
    padding: 16px
  upcoming-chip:
    backgroundColor: "{colors.ink-raised}"
    textColor: "{colors.on-ink}"
    rounded: "{rounded.md}"
    padding: 12px
  filter-chip:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.full}"
    height: 32px
  filter-chip-active:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
  status-active:
    textColor: "{colors.cyan}"
  status-upcoming:
    textColor: "{colors.amber}"
  status-failed:
    textColor: "{colors.coral}"
  status-paid:
    textColor: "{colors.green}"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.full}"
    height: 40px
  detail-panel:
    backgroundColor: "{colors.glass-light}"
    textColor: "{colors.text}"
    width: 400px
  page:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.text}"
  row-meta:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text-muted}"
  divider:
    backgroundColor: "{colors.line}"
    height: 1px
  band-meta:
    backgroundColor: "{colors.ink-line}"
    textColor: "{colors.on-ink-muted}"
  modal-scrim:
    backgroundColor: "{colors.scrim}"
---

# N8N Masaüstü — Abonelikler

## Overview

Abonelikler ekranı **Monitor + Operate** düzenidir: önce izlenir (bu ay ne ödendi, yakında ne ödenecek, ne başarısız oldu), sonra
tek bir aboneliğe inilip işlem başlatılır (kaynaklara bakma, resmi iptal/yönetim sayfasını açma). Duygu: **sakin ve güvenli** —
para konusu olduğu için hiçbir şey abartılmaz, hiçbir şey gizlenmez. Belirsiz çıkarımlar açıkça "Doğrulama bekliyor" yazar,
bağlı olmayan kaynaklar açıkça "Bağlanması bekleniyor" yazar; boş durum boştur, örnek veri yoktur.

Esin kaynağı Apple'ın tasarım ilkeleridir (sistem yazı tipi, cömert boşluk, siyah/açık bölüm ritmi, translucent malzeme, güçlü
tipografi). Apple ürün ekranları kopyalanmaz; logo, ürün görseli ya da Apple'a özgü bileşen kullanılmaz.

## Colors

Karşıt **siyah / açık** yüzeyler yapıyı taşır; renk yalnız **durum** içindir ve her zaman bir metin etiketiyle birlikte gelir
(renk körlüğünde de okunur).

- **Ink (#000000) / Ink Raised (#1C1C1E):** üstteki izleme bandı. Büyük toplam ve yaklaşan ödemeler burada.
- **Paper (#F5F5F7) / Surface (#FFFFFF):** liste ve detay. Koyu temada Paper → #000000, Surface → #1C1C1E olur.
- **Primary (#1D1D1F):** tek birincil eylem ("Makbuz içe aktar") ve etkin süzgeç çipi.
- **Cyan (#0071A4 / #64D2FF):** aktif abonelik, bilgi.
- **Amber (#8A5A00 / #FFD60A):** yaklaşan yenileme, doğrulama bekleyen veri, bağlanması bekleyen kaynak.
- **Coral (#C0362C / #FF6961):** başarısız ödeme.
- **Green (#1B7F3B / #30D158):** ödenmiş, hazır.

Koyu ("-bright") tonlar yalnız siyah/koyu yüzeyde, açık tonlar yalnız beyaz/açık yüzeyde metin rengi olarak kullanılır; her
çift kendi zemininde en az 4.5:1 kontrast verir.

## Typography

Sistem yazı tipi (`system-ui`, macOS'ta SF Pro): optik boyutlama ve izleme tabloları hazır gelir. İzleme (letter-spacing) boyuta
göre değişir: büyük toplam −0.03em, başlık −0.02em, gövde 0, küçük etiket +0.01em, üst etiket (eyebrow) +0.06em. Tutarlar her
yerde tablo rakamı (`tnum`) ile hizalanır. Hiyerarşi boyut + ağırlık + satır aralığı birlikte kurulur.

## Layout

- Masaüstü: üstte tam genişlik izleme bandı; altında yapışkan, translucent araç çubuğu (arama + süzgeçler); solda liste
  (en çok 1120px), sağda 400px detay paneli. Detay paneli liste ile birlikte görünür, akışı kesmez (scrim yok).
- Dar pencere (< 980px): detay paneli sağdan kayan bir sayfa olur ve scrim ile odaklanır; giriş/çıkış aynı yoldan (sağ).
- Boşluk ölçeği 4/8/12/16/24/32/48/64. Bölümler arası 32–48px; kart içi 16px.

## Elevation & Depth

Derinlik malzemeyle verilir: yapışkan araç çubuğu ve detay paneli `backdrop-filter: blur(20px) saturate(180%)` ile translucent
katmandır; içerik altından akar. Translucent bir yüzey başka bir translucent yüzeyin üstüne konmaz. Büyük yüzey (detay) küçük
yüzeyden (çip) daha kalın gölge alır. `prefers-reduced-transparency` → katmanlar opak olur, bulanıklık kalkar;
`prefers-contrast: more` → belirgin kenarlık.

## Shapes

Yumuşak ama mimari: kartlar 18px, bant içi çipler 12px, süzgeç çipleri ve düğmeler tam yuvarlak (hap). Aynı görünümde keskin ve
yuvarlak köşe karıştırılmaz.

## Components

- **İzleme bandı:** "Aylık eşdeğer" büyük rakam (para birimi başına; kur çevrimi yapılmaz, uydurma kur yok), altında "Bu ay
  ödenen", ardından yatay kaydırılan yaklaşan ödeme çipleri (gün sayısı amber).
- **Kaynak şeridi:** Gmail / Google Drive / Google Play / Yerel içe aktarma; her biri durum etiketi + kurulum yönergesi.
- **Abonelik satırı:** ad, kategori, durum hapı (renk + metin), sonraki yenileme, tutar/sıklık. Basınca anında (pointer-down)
  hafif küçülme; seçili satır sol kenarda koyu çubuk.
- **Detay paneli:** özet, güven düzeyi ve doğrulama gerekçeleri, kaynaklar (Gmail/Drive bağlantısı yalnız Google alan adına),
  ödeme geçmişi, "İptal akışını aç".
- **İptal onayı:** modal; resmi alan adını büyük yazar, uygulamanın iptal etmediğini ve hiçbir ödeme/hesap bilgisini
  değiştirmediğini söyler; "Vazgeç" varsayılan odakta, "Resmi sayfayı aç" ikincil vurguda.

## Do's and Don'ts

- Do her durum rengini bir metin etiketiyle birlikte kullan.
- Do iptal için yalnız katalogdaki resmi, https, izinli alan adlı bağlantıyı aç; e-posta içindeki bağlantıyı asla açma.
- Do bağlı olmayan kaynağı "Bağlanması bekleniyor" diye açıkça yaz; sahte satır ya da örnek veri gösterme.
- Don't "otomatik iptal" ya da "tek tıkla iptal" deme; son onay her zaman sağlayıcının sitesinde kullanıcıdadır.
- Don't farklı para birimlerini tek toplamda topla.
- Don't hareketi zorunlu kıl: `prefers-reduced-motion` altında kayma yerine kısa saydamlık geçişi.
