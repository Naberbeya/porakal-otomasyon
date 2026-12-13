#!/bin/zsh
# Paketler (npm run dist), ~/Applications/Porakal Otomasyon.app olarak kopyalar ve ad-hoc imzalar.
# İç çalıştırılabilir ad ASCII olmalı (ü'lü ad Electron 45'te açılışta çöküyor); görünen ad Info.plist'ten gelir.
set -e
cd "$(dirname "$0")/.."
npm run dist
APP="$HOME/Applications/Porakal Otomasyon.app"
rm -rf "$APP"
cp -R "release/mac-arm64/Porakal Otomasyon.app" "$APP"
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP" && echo "imza tamam: $APP"
