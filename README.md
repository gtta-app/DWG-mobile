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
- GPS helymeghatározás (felső sáv célkereszt gombja): saját pozíció EOV rajzon, pontossági körrel és haladási iránnyal. 1. érintés: be + követés; elhúzás után érintés: újra középre; követés közben érintés: ki. Rajzoló eszközöknél a parancssor „GPS” gombja a pontot az aktuális pozícióra teszi. Androidon az app közvetlenül a GPS-chipet olvassa (LocationManager + GnssStatus): kiírja a használt/látható műholdak számát, és jelzi, ha kétfrekvenciás (L5) mérés is van; a weben (iPhone) a böngésző helymeghatározását használja.
- GPS pontátlagolás (Menü → GPS pontátlagolás, vagy a parancssor „GPS⌀” gombja): egy ponton állva 30/60/120 mp-ig (vagy kézi leállításig) gyűjti a méréseket, elveti a beállított határnál (±5…30 m) vagy a legjobbnál jóval rosszabb méréseket és a kiugró pontokat, a többit 1/pontosság² súllyal átlagolja. Kiírja az átlagot, a szórást és a mérésszámot; az eredmény pontként a rajzba tehető, az aktuális parancs pontjaként használható, vágólapra másolható, és 15 percig az AFL EOV/GPS kitöltése is ezt használja. A véletlen ugrálást csökkenti, a telefon rendszeres hibáját (pl. épület melletti jelvisszaverődés) nem.
- Frissítés az alkalmazáson belül (Menü → Frissítés keresése → Frissítés): az új APK-t a böngésző tölti le, a letöltés végén a „Megnyitás” gombbal telepíthető a meglévő fölé. 1.11.0-tól az alkalmazás nem kér csomagtelepítő / -törlő engedélyt (a Play Protect ezek miatt jelezte kártékonynak). Minden kiadás ugyanazzal a kulccsal van aláírva és ugyanaz a csomagneve (hu.gtta.dwgmobile), ezért nem kerül fel második példány.
- Fotó helyadattal (Menü → Fotó helyadattal): a telefon kamerájával készült kép EXIF adataiba (GPS IFD) beíródik a készítés helye – szélesség, hosszúság, magasság, pontosság, időpont –, így a Galéria, Google Fotók, iOS Fotók, Google Earth a helyén mutatja. A helyet a natív GPS adja (vagy a 2 percen belüli GPS pontátlagolás eredménye); a lap élőben mutatja a pontosságot. Igény szerint a kép bal alsó sarkába ráírja a dátumot, EOV és WGS84 koordinátát, pontosságot, megjegyzést és a rajz nevét; a megjegyzés Unicode-ban az EXIF-be is bekerül. Androidon mentés a Galériába (Képek / DWG Mobile), weben megosztás lapon „Kép mentése”; fotópont + felirat a rajzba a FOTO rétegre.
- Fotók KML/KMZ exportja (Menü → Fotók listája / KML-KMZ export): a helyadattal készült fotók listája (bélyegkép, idő, megjegyzés, pontosság) a telefonon tárolódik; kiválasztás (mind / mai / ennek a rajznak), export **KMZ**-be a képekkel együtt (Google Earth: a fotópontra koppintva megjelenik a kép és az adatok) vagy **KML**-be képek nélkül (My Maps-be is importálható). A rajz KML exportjában „Fotók is” opció: a rajz területén (±500 m) vagy a rajzhoz készült fotók KMZ-ként kerülnek a nyomvonal mellé.
- Fotó a rajzban: a fotópontra vagy a feliratára koppintva megnyílik a kép (teljes képernyő, idő, EOV/WGS84, pontosság, megjegyzés, „Térképen”, „Navigáció ide”). A kép tömörítve (≤14 KB, jellemzően 600×800 px) **a rajzba ágyazódik** – a pont kiegészítő adataiban (xdata, DWGMOBILE_FOTO) –, így DWG/DXF mentés után más telefonon, iPaden is megnyílik. A pont és a felirat AutoCAD-hivatkozást (hyperlink) is kap: AutoCAD-ben Ctrl+kattintásra a Google Térkép a fotó helyén nyílik meg. Régebbi fotópontnál a „Beágyazás a rajzba” gomb utólag beteszi a képet. A telefonon tárolt másolat ≤1600 px; az eredeti a Galériában marad.
- Fotó iránya: a fotó lapon élő iránytű mutatja, merre néz a kamera (a mágneses elhajlással földrajzi északra korrigálva), a „Rögzítés” gombbal rögzíthető, vagy kézzel beírható (0° = észak, 90° = kelet). Az irány bekerül a kép EXIF adataiba (GPSImgDirection – a Google Fotók / Earth így mutatja), a képre írt szövegbe, a rajzba iránynyílként (a FOTO rétegen), és a KMZ-be (irányvonal, a Google Earth a fotó irányába nézve repül a pontra). A rajzban utólag is módosítható: fotópont → „Irány…” → szám, vagy koppintás arra a pontra, amerre a kép néz. A képre (ha a ráírás be van kapcsolva) a jobb felső sarokba északjel kerül: az É nyíl a kép nézési irányához képest mutatja északot. A felirat (és a ZIP-csomagban a kép) mindig az iránynyíllal ellentétes oldalra kerül; a pont bal oldalán jobbra igazítva, így a CAD-program betűszélességétől függetlenül nem lóg a pontba, így nem takarják egymást; irány módosításakor a felirat is átkerül.
- DWG + fotók számítógépre (Mentés másként → „DWG + fotók (ZIP)”): a csomagban a DWG, mellette a képfájlok; a DWG-ben a fotók IMAGE elemként a fotópontok mellett, a FOTO_KEP rétegen. Kicsomagolás után az AutoCAD / BricsCAD / ZWCAD a rajz mappájában megtalálja és a helyükön mutatja őket (a DWG formátum a raszterképet nem tárolja magában – az AutoCAD eTransmit csomagja is így működik). A megnyitott rajz nem változik.
- Pont lerakása: koppintásra a pont pontosan az ujj alá kerül, és az alkalmazás megkérdezi, jó helyen van-e: „Igen, jó” / „Áthelyezem” (vagy egyszerűen koppints máshová) / „Törlés”. Hosszan nyomva és húzva a célkereszt az ujj fölött jelenik meg a pontos célzáshoz. A pontok jól látható jelet kapnak (kör + kereszt); a rajzba mentve a CAD-programok is így mutatják (ha a rajzban a pont addig csak egy képpont volt, a pontstílus $PDMODE 34, mérete rajzi egységben a felirat magasságának 60%-a).
- Ceruza (iPad: Apple Pencil, Android: S Pen / aktív toll): ceruzás módban a ceruza rajzol, kijelöl és fogópontot húz, az ujj csak mozgat és nagyít (tenyérkizárás). A pont pontosan a hegy alá kerül; lebegtetéskor célkereszt és illesztés-előnézet; üres helyen húzva ablakos kijelölés; **Szabadkéz** eszköz (kézi vonal egyszerűsített vonalláncként); S Pen oldalgomb + húzás: mozgatás; radír vég: törlés. Beállítások → Ceruza: automatikus / mindig / ki.
- GNSS korrekció (Menü → GNSS korrekció): GNSSnet.hu és CORRIGO egy panelen. CORRIGO: I95 ionoszféra-index az utolsó 24 órára (portal.corrigo.hu – a webes változatban a böngésző nem engedi, ott gombbal nyitható), legközelebbi állomások távolsággal/iránnyal és adatlap-linkkel, hírek, csatlakozási típusok (Autoswitch, Autoswitch MSM, CMR+), ügyfélszolgálat; az állomások a rajzon kék négyzettel (GNSSnet: narancs háromszög).
- AFL – aknafelvételi lap (Menü → AFL lap): táblázatos adatbevitelből megrajzolja az AFL lapot a sablon blokkjaival (kék keret, fejléc, aknaadatok, kiterített akna A/B/C/D fallal). Megadható az északra néző fal (a falak égtáját a lapra is kiírja), falanként a mérés kezdő sarka, a csőköteg távolsága a saroktól és mélysége az akna tetejétől (valódi méretvonalakkal), a csövek átmérője/jele, LPE alcsövek, kábel a csőben, felirat/cél (szaggatott keret + mutatóvonal), és a fenéken átmenő kábelek kötés vagy tartalék jellel. Az összesítő („3 m Ø105”, „3 LPE Ø32”) automatikus. Az adatok a lapba mentődnek, a lap később szerkeszthető és újrarajzolható; ha nincs megnyitott AFL rajz, a beépített sablonból (`web/templates/afl_sablon.dxf`) indít újat. EOV/GPS a telefon helyéből kitölthető.
- Navigáció (kijelölés sáv → Navig., vagy Menü → Navigáció ide): útvonal a kijelölt elemhez (blokknál a beszúrási ponthoz) vagy a nézet közepéhez a Google Térképpel – autó, gyalog vagy kerékpár.
- Nyomvonal exportálása KML-be (Menü → Nyomvonal exportálása KML-be…): választható rétegek vagy csak a kijelölt elemek, blokkok pontként (attribútumokkal), EOV → WGS84 átszámítás. Megnyitás Google Earth-ben, megosztás, mentés fájlba. A Google Térkép app KML-t közvetlenül nem nyit meg: a My Maps-be (google.com/maps/d) importálva a Térkép appban a Mentett → Térképek alatt jelenik meg.
- Frissítés keresése: az alkalmazás naponta egyszer magától is ellenőrzi.
- Mentés: DXF (veszteségmentes – az eredeti fájl minden adata megmarad) vagy DWG (2000–2018).

## Új verzió kiadása
1. `web/js/version.js`: `APP_VERSION` és `APP_VERSION_CODE` növelése, `download/version.json` (version, versionCode, notes) frissítése, commit + push a `main` ágra.
2. A GitHub Actions (`.github/workflows/release.yml`) ilyenkor magától megépíti és aláírja az APK-t, feltölti a `download/dwg-mobile.apk`-t, és kiteszi a webes változatot a `gh-pages` ágra. Kézzel is indítható: Actions → „Kiadás” → Run workflow.
3. Kézi kiadás (ha kell): `cd android && ./gradlew assembleRelease`, majd `DWGM_KEYSTORE=… DWGM_KEYSTORE_PASSWORD=… tools/sign-apk.sh android/app/build/outputs/apk/release/app-release.apk download/dwg-mobile.apk`; web: `node tools/build-pwa.mjs` és `git subtree split --prefix web -b gh-pages-tmp && git push -f origin gh-pages-tmp:gh-pages`.

### Aláíró kulcs
- 1.6.0-tól az APK kulcsrotációval van aláírva: Android 9+ az **új, titkos** kulcsot (`dwgmobile-release.p12`, CN=DWG Mobile) ismeri, a régi kulccsal aláírt csomagot már nem fogadja el frissítésként. Android 7–8 a régi kulcsot (`android/keystore/cadnezo.jks`) látja – ez sajnos nyilvános, mert korábban a tárolóba került.
- Az új kulcs **nincs** a tárolóban. A GitHub Actions a `DWGM_KEYSTORE_B64` (a .p12 base64-ben) és `DWGM_KEYSTORE_PASSWORD` titkokból használja (Settings → Secrets and variables → Actions). A kulcsot és a jelszót őrizd meg biztos helyen: elvesztése után Android 9+ telefonokon csak újratelepítéssel lehet frissíteni.
- `android/keystore/lineage.bin`: a régi → új kulcs átadási igazolása (nyilvános, nem titok).

## Felépítés
- `web/` – az alkalmazás (JS): `dxf.js` (olvasás/írás), `model.js` (geometria), `render.js` (Canvas), `edit.js` (szerkesztés), `app.js` (UI), `worker.js` (DWG↔DXF), `proj.js` (EOV↔WGS84), `basemap.js` (légifotó).
- `web/sw.js`, `web/manifest.webmanifest`, `web/icons/` – webes (PWA) változat: offline gyorsítótár, telepíthetőség. `web/js/store.js` – legutóbbi rajzok másolata (IndexedDB).
- `android/` – natív héj (Java, WebView, fájlkezelés). Build: `cd android && ./gradlew assembleRelease`.
- Könyvtárak: acad-ts (MIT) DWG olvasás/írás; LibreDWG WebAssembly (GPL-3.0) tartalék DWG olvasó.
- Aláírás: lásd fent (Aláíró kulcs). `tools/sign-apk.sh` – aláírás kulcsrotációval; `tools/make-afl-template.mjs` – AFL sablon készítése egy kitöltött AFL rajzból.

## Korlátok
- Csak a modelltér jelenik meg (papírtér-elrendezések nem); 3D testek, képek, OLE tartalma nem látszik, de mentéskor megmarad.
- Vonaltípusok (szaggatott) és vonalvastagságok nem jelennek meg.
- DWG mentés DXF-ből átalakítással készül; összetett objektumok egyszerűsödhetnek – a DXF mentés a biztos.
