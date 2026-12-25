# gallery_ai — project guide for Codex

Skeuomorficzna **galeria zdjęć na Androida** z funkcjami AI. Interfejs inspirowany aparatami
cyfrowymi (viewfinder, mode dial, spust migawki), ale nowoczesny w użyciu, mocno customizowalny,
z motywami. Zbudowana na tym samym design systemie co siostrzany projekt `rec_ai` (dyktafon).

Stack: Expo SDK 56 (RN 0.85, React 19, TypeScript) — te same wersje co rec_ai, żeby portowany
kod działał bez zmian. **Zawsze sprawdzaj wersjonowane docsy: https://docs.expo.dev/versions/v56.0.0/**

## ⭐ NAJPIERW przeczytaj `DESIGN_SYSTEM.md`
To przenośne notatki całego skeuomorficznego systemu (obudowa, ekran, klawiatura kontekstowa,
knob, settings, listy, tryb device/fullscreen) + **§11 = adaptacja pod galerię-aparat**
(rozjazdy vs dyktafon, decyzje, kolejność startu). To jest mapa drogowa tego projektu.

## Co jest już w repo (Warstwa 0 — fundament, przeniesione 1:1 z rec_ai)
- `src/theme/tokens.ts` — kolory, `Gradient`, konwencja bevela RAISED/RECESSED, palety motywów,
  `dims`, `font`, cienie. Serce systemu.
- `src/theme/{ThemeContext,BlinkContext,TiltContext}.tsx` — konteksty.
- `src/lib/haptics.ts` — haptyka (PWM na Vibration).
- `src/hooks/useTilt.ts` — parallax (akcelerometr/mysz).
- `src/components/chrome/primitives.tsx` — `Bevel`, `MicGrille`.
- `assets/figma/{body_texture.png, screen_matrix.png}` — tekstura metalu + matryca (jedyne binaria,
  których nie da się odtworzyć z kodu).
- `App.tsx` — **stub** (płytka testowa: dowodzi, że tokeny+prymitywy+fonty działają). Do wymiany.

## Pierwsze uruchomienie
```
npm install
npm run web        # podgląd w przeglądarce (http://localhost:8081)
```
Realny skeuomorfizm (tekstura, haptyka, tilt) tylko natywnie (Expo Go / dev build). Web = podgląd UI.

## Kolejność budowy (z DESIGN_SYSTEM.md §11d)
1. Warstwa 0 + rama+slot + device/fullscreen (§1, §2, §2b) — postaw „martwy" korpus z pustym ekranem.
2. Kontekstowa klawiatura + kompozytor `App.tsx` (§4, §8), tryby BROWSE / VIEWER / SETTINGS (mock).
3. Siatka miniatur na `expo-media-library` (§11b.2) — pierwszy realny content (WIRTUALIZACJA!).
4. Viewer pełnoekranowy + gesty (§11c) — uwaga na konflikt pinch (zoom vs device/fullscreen).
5. Settings + **motywy parametryczne** (§11b.4).
6. AI (§11b.5) — proxy vision, per-kafel status, na końcu.

## AI + backend + publikacja — ZBUDOWANE (backend przepisany na v2 REST, 2026-07-14)
- **`server/`** — cienki backend-proxy (Node/Express) do **deAPI natywny REST v2** (`https://api.deapi.ai`).
  Endpointy: `POST /api/v1/{image-edits, image-fills, remove-background, upscale, image-erase}` + `prompt-boost`
  (passthrough) + `POST /webhooks/deapi` (odbiornik callbacków). Modele: edycja `Flux_2_Klein_4B_BF16` (img2img,
  wymaga `seed`), usuwanie tła **dedykowany `Ben2`** (alt. `RMBG-1.4`), upscale **dedykowany `RealESRGAN_x4`**.
  UI apki (EditorScreen): AI_FUNCS = MAGIC ERASE (remove-bg/erase), TEXT TO IMAGE (edit), UPSCALE, FILTERS
  (wciąż stub „SOON"). deAPI v2 jest ASYNC: submit→`request_id`→wynik przez
  **webhook (HMAC) z fallbackiem na polling** `GET /api/v2/jobs/{id}`; proxy trzyma połączenie apki synchronicznie.
- **⚠️ KLUCZ deAPI — dwa realmy auth (łatwo się pomylić)**: format `<id>|<token>` (np. `13660|…`). OpenAI-compat
  (`oai.deapi.ai/v1`, stary backend) WYMAGAŁ prefiksu `dpn-sk-`; **REST v2 (`api.deapi.ai`) prefiksu NIE przyjmuje**
  (401). Serwer odcina `dpn-sk-` na potrzeby v2, więc `DEAPI_API_KEY` może być z prefiksem lub bez.
- Klucz deAPI + `DEAPI_WEBHOOK_SECRET` TYLKO w `server/.env` (gitignored) / Railway Variables — nigdy w apce/repo/pamięci.
  **WDROŻONY**: Railway `gallery-ai-backend` (Pietrus914), URL `https://gallery-ai-backend-production.up.railway.app`,
  deploy `railway up` z `server/` (repo `marcinciupa`, więc nie GitHub-integration). Railway auto-wstrzykuje `PORT`
  i `RAILWAY_PUBLIC_DOMAIN` (→ webhook_url). Zmienne: `DEAPI_API_KEY`, `APP_KEY`, `DEAPI_MODEL`, `DEAPI_STEPS`,
  `DEAPI_BG_MODEL`, `DEAPI_WEBHOOK_SECRET`. Wszystkie 4 trasy obrazów przetestowane end-to-end (Ben2 tło, Flux edycja).
- **Apka**: `src/lib/deapi.ts` woła proxy (`EXPO_PUBLIC_API_URL` + nagłówek `X-App-Key`); `src/lib/localFile.ts` sprowadza
  zdalny wynik do `file://` (upload/zapis/edycja łańcuchowa). AI działa TYLKO gdy `EXPO_PUBLIC_API_URL` wskazuje wdrożony
  backend; bez tego `AI_STUB` (echo obrazu). Dodano `expo-file-system`.
- **⚠️ PUŁAPKA buildu EAS (powód, czemu 9240 wyszło STUB)**: `.env` jest gitignored → chmura EAS go NIE wysyła, więc
  `EXPO_PUBLIC_*` nie trafiały do AAB. Rozwiązanie: zmienne muszą być w **EAS Environment `production`**
  (`eas env:create --environment production --name EXPO_PUBLIC_API_URL --value <URL> --visibility plaintext`, tak samo
  `EXPO_PUBLIC_APP_KEY`). Ustawione 2026-07-13. NIE wpisywać ich do `eas.json` (repo jest publiczne). Lokalny `.env`
  zostaje do dev (Expo Go / web).
- **⛔ ZGŁASZANIE TREŚCI AI (REPORT, 0.9696) — nie usuwać i nie zamieniać na mail/stronę.** Google Play wymaga,
  żeby treść AI dało się zgłosić BEZ wychodzenia z apki (polityka „AI-Generated Content"; naruszenie w 9695 z terminem
  30.12.2026). Trzy wejścia, bo osoba sprawdzająca szukała w każdym: REPORT na pasku nad obrazem AI, MENU podglądu,
  SETTINGS → AI CONTENT. Panel: `src/screens/ReportPanel.tsx`, wysyłka: `src/lib/reportContent.ts`, serwer:
  `server/src/reports.ts` (katalog `REPORTS_DIR`, 60 dni, opis w `server/README.md`). Nowa funkcja AI = jej wynik
  też musi ustawiać `aiTools` w EditorScreen, inaczej REPORT się przy nim nie pokaże. **Backend wdrożyć PRZED apką.**
- **⛔ NIGDY nie dodawać `MANAGE_EXTERNAL_STORAGE` („dostęp do wszystkich plików") — usunięte w 0.969.**
  Google Play odrzuciło je DWA RAZY (2026-09-02): (1) galeria nie jest na liście dozwolonych zastosowań
  (menedżer plików, backup, antywirus, zarządzanie dokumentami, wyszukiwanie plików, szyfrowanie dysku,
  migracja urządzeń), (2) apce operującej na samych zdjęciach polityka NAKAZUJE MediaStore. Uprawnienie nigdy
  nie odblokowywało tu żadnej funkcji — służyło WYŁĄCZNIE do wyciszenia systemowego okna zgody. Nie bronić go
  deklaracją: próba przemianowania apki na „menedżer plików" w opisie sklepowym była ślepą uliczką.
  Usunięte: `src/lib/allFilesAccess.ts`, nakładka „ALLOW FILE ACCESS?", zależność `expo-intent-launcher`,
  `store_assets/all_files_access_declaration.md`.
  - Kasowanie (`mediaOps.ts` → `deleteCore`): najpierw `File.delete()` po ścieżce — przechodzi BEZ OKNA dla
    plików, których właścicielem jest apka (kopie z COPY/MOVE, zapisy po edycji AI). Reszta przez
    `Asset.delete` → `MediaStore.createDeleteRequest` = JEDNO okno na całą paczkę.
  - Odmowa w oknie to NORMALNY wynik: `deleteAssets`/`deleteItems`/`deleteForever` zwracają klucze, które
    faktycznie zniknęły. Nigdy nie czyścić stanu apki bezwarunkowo. Przy MOVE odmowa bywa CZĘŚCIOWA — rollback
    kasuje tylko kopie, których oryginał PRZEŻYŁ, inaczej traci się zdjęcie.
  - `Album.create` przy kolizji nazwy oddaje ISTNIEJĄCY album, a `Album.delete` kasuje CAŁĄ jego zawartość —
    dlatego kolizję wykrywamy przez `Album.get` przed utworzeniem, a rollback NIGDY nie kasuje albumu.
  - **„Zero okien" = `MANAGE_MEDIA` (0.970)** — „Aplikacje do zarządzania multimediami", Android 12+. Z włączonym
    przełącznikiem system sam zatwierdza trwałe DELETE i MOVE (bez okna). Nie jest ograniczone przez Play (bez
    deklaracji). Moduł natywny `modules/media-manage` + `src/lib/mediaManage.ts`; prośba „ALLOW MEDIA MANAGEMENT?"
    (ALLOW/SKIP) przed pierwszym MOVE / trwałym kasowaniem, raz na uruchomienie. Android 11 dalej pyta.
  - `READ_MEDIA_IMAGES`/`READ_MEDIA_VIDEO` zostają i mają własną deklarację „Photo and Video Permissions".
- **Google Play**: konto `pietrus914`, EAS `@pietrus914/gallery-ai`, pakiet `com.glue010.galleryai`, `eas.json` (profil
  `production` → AAB). Pierwszy AAB: v0.924 / vc 9240 (AI w trybie STUB — backend jeszcze nie na Railway). Grafiki + opisy
  EN w `store_assets/`. Polityka prywatności = publiczny Google Doc. Ikona launchera: zielony obiektyw (podmiana z placeholdera).
- **STAN 2026-09-21 (v0.970)**: w sklepie 0.969; na `main` gotowe 0.970 (`MANAGE_MEDIA` + poprawki wideo, opisy
  sklepowe i polityka zaktualizowane). Szczegóły w `CLAUDE.md`.

## Kluczowe decyzje designowe (podjęte)
- **Tryb wyświetlania ekranu = wybór użytkownika, 3 poziomy** (§11b.1): IMMERSIVE (B&W+fosfor+matryca),
  RETRO (matryca+fosfor, zdjęcia kolorowe), CLEAN (czyste zdjęcia). Filtr na realnych zdjęciach →
  potrzebny Skia (native) / CSS filter (web).
- **Motywy mocno customizowalne** — rozszerzyć `ThemeName` z enuma na parametryczny (kolor metalu/
  akcentu). Konwencja bevela (półprzezroczyste 25%) jest theme-agnostic → działa dla dowolnego koloru.

## Zależności do dołożenia w miarę potrzeb (użyj `npx expo install`, dobierze wersje pod SDK 56)
- `@react-native-async-storage/async-storage` — persystencja Settings (wzorzec `label→value`).
- `expo-media-library` — dostęp do zdjęć (uprawnienia!).
- `expo-image` — miniatury + cache w siatce.
- `@shopify/flash-list` — wirtualizacja siatki (setki/tysiące zdjęć — NIE ScrollView+map).
- `@shopify/react-native-skia` — filtr fosfor/B&W na zdjęciach (tryb IMMERSIVE/RETRO).
- `expo-sqlite` (+ `expo-file-system`) — indeks/cache mediów (store jak `useRecordings`).
- `expo-keep-awake`, `expo-sharing` — jak w rec_ai, gdy potrzebne.

## Working agreement (przeniesione z rec_ai, ustalenia użytkownika)
1. **QA po każdym etapie** — realny run/test, nie tylko „kompiluje się".
2. **Code review tylko na wyraźną prośbę** użytkownika (nie z automatu).
3. **Bugi z QA/review naprawiać od razu** — nic nie odkładać jako TODO.
4. **Commit / build tylko na prośbę** — użytkownik sam inicjuje.
5. **Sekrety tylko w `.env` (gitignored)** — nigdy w kodzie/AGENTS.md/pamięci.
6. Użytkownik jest **designerem, nie developerem** — prowadzić za rękę, decyzje techniczne
   podejmować samodzielnie i je krótko uzasadniać.

## Izolacja
`rec_ai` (siostrzany projekt w `~/projects/rec_ai`, apka w `mobile/`) traktować **domyślnie tylko do
odczytu** jako wzorzec — kodu (ekrany, komponenty, logika) nie modyfikować z tego projektu. Portować
pliki przez kopię, nie referencje.

**Wyjątek: wspólny branding/design.** Apki są bliźniacze i dzielą jeden system wizualny, więc zmiany
w assetach (ikony, splash, adaptive icon) i w tokenach designu wolno robić w obu naraz — ale tylko na
wyraźną prośbę użytkownika i zawsze symetrycznie (co w gallery, to i w rec_ai). Ustalona 2026-07-21
konwencja ikon, identyczna w obu: `icon.png` = `android-icon-foreground.png` = `splash-icon.png` =
pełnospadowy kafel 512×512 z Figmy (tło `#1A1A1A`, matryca, vignette); `android-icon-monochrome.png`
= sam glif z alfą (Android tintuje, liczy się kształt); brak `backgroundImage`;
`adaptiveIcon.backgroundColor` = `#1A1A1A`; splash `backgroundColor` = `#1A1A1A` (równe tłu kafla, bez
szwu) i `imageWidth: 128` (128 dp × 4 = 512 px → skala 1:1, bez mory na ditherze matrycy).
Figma renderuje maks `pngScale: 4`, stąd 512 px.
