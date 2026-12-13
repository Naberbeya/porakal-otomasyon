# Porakal Otomasyon

Masaüstünde yerel olarak çalışan, görsel düğüm tabanlı iş akışı ve otomasyon uygulaması (Electron + Vue 3 + TypeScript + SQLite).

## Özellikler

- **Görsel iş akışı editörü:** Vue Flow tabanlı düğüm tuvali, ifade (expression) motoru, koşullu dallanma, zamanlayıcı (Cron) ve Webhook tetikleyicileri.
- **Yerel çalışma ve güvenli kasa:** Kimlik bilgileri işletim sistemi anahtarlığında (`safeStorage`), iş akışları ve çalıştırma geçmişi yerel SQLite veritabanında tutulur.
- **Zengin düğüm desteği:** HTTP İsteği, Kod/Sandbox (Luxon destekli), Dosya/CSV/XML/HTML/Markdown/RSS işleme, Gmail, Google Sheets/Drive, Telegram/Slack/Discord, Yapay Zekâ Ajanı ve Sohbet Zinciri (OpenAI uyumlu & Anthropic uç noktaları), Abonelik & Ödeme analizi.

## Kurulum ve Çalıştırma

```bash
npm install
npm start          # Derler ve masaüstü uygulamasını başlatır
```

## Test ve Paketleme

```bash
npm test           # Vitest birim testleri
npm run dist       # macOS uygulama paketi (release/)
```
