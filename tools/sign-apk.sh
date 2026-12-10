#!/usr/bin/env bash
# APK aláírása kulcsrotációval.
#  - v1/v2 aláírás: a régi kulcs (android/keystore/cadnezo.jks) – Android 7–8 miatt
#  - v3 aláírás: az új, titkos kulcs + lineage (régi → új), Android 9-től ez érvényes,
#    és a régi kulccsal aláírt csomagot már nem fogadja el frissítésként.
# Használat: DWGM_KEYSTORE=/út/dwgmobile-release.p12 DWGM_KEYSTORE_PASSWORD=... tools/sign-apk.sh be.apk ki.apk
set -euo pipefail
IN="$1"; OUT="$2"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
: "${DWGM_KEYSTORE:?Add meg az új kulcs útvonalát (DWGM_KEYSTORE)}"
: "${DWGM_KEYSTORE_PASSWORD:?Add meg az új kulcs jelszavát (DWGM_KEYSTORE_PASSWORD)}"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/opt/android-sdk}}"
BT="$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)"
"$BT/apksigner" sign \
  --ks "$ROOT/android/keystore/cadnezo.jks" --ks-key-alias cadnezo --ks-pass pass:cadnezo123 \
  --next-signer --ks "$DWGM_KEYSTORE" --ks-key-alias dwgmobile --ks-pass env:DWGM_KEYSTORE_PASSWORD \
  --lineage "$ROOT/android/keystore/lineage.bin" --rotation-min-sdk-version 28 \
  --v4-signing-enabled false --out "$OUT" "$IN"
"$BT/apksigner" verify --min-sdk-version 24 "$OUT"
echo "Aláírva: $OUT"
