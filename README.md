# DWG Mobile – DWG/DXF néző és szerkesztő Androidra és iPhone-ra

## ⬇️ [Letöltés (Android APK)](https://github.com/gtta-app/dwg-mobile/raw/main/download/dwg-mobile.apk)

Aktuális verzió: lásd [`download/version.json`](download/version.json). Android 7.0 vagy újabb kell.
Telepítéskor engedélyezni kell az „ismeretlen forrásból” telepítést. Frissítéskor elég az új APK-t
a régi fölé telepíteni – vagy az alkalmazásban: **Menü → Frissítés keresése**.

## 📱 iPhone / iPad (webes alkalmazás): https://gtta-app.github.io/DWG-mobile/

Telepítés: nyisd meg a fenti címet **Safariban** → **Megosztás** gomb → **Hozzáadás a főképernyőhöz**.
Ezután ikonról indul, teljes képernyőn, és az első megnyitás után **internet nélkül is működik**
(megnyitás, rajzolás, mérés, szerkesztés, mentés, DWG átalakítás, GPS). Internet kell a légifotóhoz,
az időjáráshoz, a Kp-indexhez és a frissítéshez. Mentés: a megosztás lapon „Mentés a Fájlokba”.
A legutóbbi rajzokról másolatot tart az eszközön. A GNSSnet.hu élő állomás-/ionoszféra-adatai
csak az Android változatban jelennek meg (a szerverek nem engedik a böngészőből való lekérést);
a webes változat a GNSSnet.hu Monitort nyitja meg. Az iOS hosszabb használaton kívüli idő után
törölheti a webes alkalmazás tárolt adatait – a fontos rajzokat mentsd a Fájlokba.
Androidon is használható Chrome-ból („Alkalmazás telepítése”), de ott az APK a teljesebb.

## Funkciók
- Megnyitás: DXF (ASCII, bináris, R12–2018), DWG (R13–2018; tartalék olvasó: LibreDWG). Fájlkezelőből „Megnyitás ezzel…” is működik.
- Megjelenítés: vonal, vonallánc, kör, ív, ellipszis, spline, szöveg/MTEXT (ékezetekkel, ANSI_1250 is), blokkok attribútumokkal, sraffozás, méretezés, pont.
- Navigáció: csippentős nagyítás, húzás, teljes nézet, szövegkeresés (pl. hrsz).
- Mérés: távolság, terület/kerület, elem adatai (hossz, terület).
- Szerkesztés: kijelölés (koppintás, ablak), mozgatás, másolás, forgatás, törlés, csúcspont húzás, réteg/szín csere, szöveg és blokkattribútum szerkesztés, visszavonás/újra.
- Pontos érintés: rajzolásnál és mérésnél a pont pontosan az ujj alá kerül; az ujj fölött megjelenő nagyító (2×) mutatja, mi van alatta. A nagyító és a régi „kurzor az ujj fölött” eltolás a Beállításokban állítható.
- Rajzolás: vonal, vonallánc, téglalap, kör, 3 pontos ív, szöveg, pont – tárgyraszterrel, ortho móddal, koordináta-bevitellel (`x,y`, `@dx,dy`, `@táv<szög`).
- Rétegek: be/ki, izolálás, szín, aktuális réteg, új réteg.
- Légifotó aláfestés EOV (EPSG:23700) rajzokhoz egy gombnyomásra: Esri műholdkép (kulcs nélkül), Google műholdkép (saját Map Tiles API kulccsal), OpenStreetMap. Átlátszóság állítható.
- Megnyitás Google Earth-ben / Google Térképen (műhold nézet) az aktuális nézet helyén.
- Legutóbbi rajzok az előlapon és a menüben (Menü → Legutóbbi rajzok): egy érintéssel újranyithatók. A tallózóval megnyitott fájlokhoz tartós hozzáférést kér; a más alkalmazásból (e-mail, Viber) megnyitottakról belső másolatot tart (max. 60 MB / fájl).
- Koordináta-rendszer (Menü → Koordináta-rendszer…): automatikus felismerés vagy kézi választás fájlonként: EOV (EPSG:23700), UTM 33N/34N (ETRS89/WGS84), WGS84 fok, Web Mercator, vagy „nincs georeferencia”. A légifotó, GPS, KML, Google Earth, időjárás és GNSSnet funkciók ezt használják.
- Időjárás a rajz helyén (Menü → Időjárás a rajz helyén): aktuális idő, 12 órás és 7 napos előrejelzés, szél/széllökés, csapadék, terepi figyelmeztetések, településnévvel (Open-Meteo, CC BY 4.0; településnév: OpenStreetMap Nominatim). A hely a GPS pozíció, ha be van kapcsolva, különben a nézet közepe.
- GNSSnet.hu adatok (Menü → GNSSnet.hu adatok): ionoszféra-hatás a GNSSnet.hu Monitorból (NET1/NET2 RMS, 6 órás grafikon, a Monitor küszöbei szerint minősítve) és a NOAA Kp-index előrejelzéssel; legközelebbi referenciaállomások élő állapottal, műholdszámokkal, távolsággal és iránnyal (GNSSnet.hu Monitor, tartalékként a casterek NTRIP forrástáblázata), állomások megjelenítése a rajzon, tervezett karbantartások (www.gnssnet.hu), NTRIP szerverek és korrekciótípusok, ügyfélszolgálat, a GNSSnet.hu Monitor megnyitása.
- GPS helymeghatározás (felső sáv célkereszt gombja): saját pozíció EOV rajzon, pontossági körrel és haladási iránnyal. 1. érintés: be + követés; elhúzás után érintés: újra középre; követés közben érintés: ki. Rajzoló eszközöknél a parancssor „GPS” gombja a pontot az aktuális pozícióra teszi.
- Frissítés az alkalmazáson belül (Menü → Frissítés keresése → Frissítés): letölti az új APK-t és az Android telepítővel felülírja a meglévő alkalmazást; az első alkalommal engedélyezni kell az „Ismeretlen alkalmazások telepítése” opciót a DWG Mobile-nak. Minden kiadás ugyanazzal a kulccsal van aláírva és ugyanaz a csomagneve (hu.gtta.dwgmobile), ezért nem kerül fel második példány.
- Nyomvonal exportálása KML-be (Menü → Nyomvonal exportálása KML-be…): választható rétegek vagy csak a kijelölt elemek, blokkok pontként (attribútumokkal), EOV → WGS84 átszámítás. Megnyitás Google Earth-ben, megosztás, mentés fájlba. A Google Térkép app KML-t közvetlenül nem nyit meg: a My Maps-be (google.com/maps/d) importálva a Térkép appban a Mentett → Térképek alatt jelenik meg.
- Frissítés keresése: az alkalmazás naponta egyszer magától is ellenőrzi.
- Mentés: DXF (veszteségmentes – az eredeti fájl minden adata megmarad) vagy DWG (2000–2018).

## Új verzió kiadása
1. `web/js/version.js`: `APP_VERSION` és `APP_VERSION_CODE` növelése (az Android build innen veszi).
2. `cd android && ./gradlew assembleRelease`, majd az APK másolása: `download/dwg-mobile.apk`.
3. `download/version.json` frissítése (version, versionCode, notes), commit + push a `main` ágra.
A telepített alkalmazások a `version.json` alapján jelzik az új verziót.
4. Webes változat: `node tools/build-pwa.mjs` (újragenerálja a `web/sw.js` offline gyorsítótár-listáját), commit, majd a `web/` tartalmát a `gh-pages` ágra kell tenni:
   `git subtree split --prefix web -b gh-pages-tmp && git push -f origin gh-pages-tmp:gh-pages && git branch -D gh-pages-tmp`.

## Felépítés
- `web/` – az alkalmazás (JS): `dxf.js` (olvasás/írás), `model.js` (geometria), `render.js` (Canvas), `edit.js` (szerkesztés), `app.js` (UI), `worker.js` (DWG↔DXF), `proj.js` (EOV↔WGS84), `basemap.js` (légifotó).
- `web/sw.js`, `web/manifest.webmanifest`, `web/icons/` – webes (PWA) változat: offline gyorsítótár, telepíthetőség. `web/js/store.js` – legutóbbi rajzok másolata (IndexedDB).
- `android/` – natív héj (Java, WebView, fájlkezelés). Build: `cd android && ./gradlew assembleRelease`.
- Könyvtárak: acad-ts (MIT) DWG olvasás/írás; LibreDWG WebAssembly (GPL-3.0) tartalék DWG olvasó.
- Aláíró kulcs: `android/keystore/cadnezo.jks` (jelszó: cadnezo123) – őrizd meg, a frissítésekhez ugyanez kell.

## Korlátok
- Csak a modelltér jelenik meg (papírtér-elrendezések nem); 3D testek, képek, OLE tartalma nem látszik, de mentéskor megmarad.
- Vonaltípusok (szaggatott) és vonalvastagságok nem jelennek meg.
- DWG mentés DXF-ből átalakítással készül; összetett objektumok egyszerűsödhetnek – a DXF mentés a biztos.
