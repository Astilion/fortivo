# BACKLOG — znany dług Fortivo

> Rejestr rzeczy, o których wiemy, że są nie tak, i świadomie je odkładamy.
> Nie naprawiaj mimochodem, ale nie pogłębiaj. Dopisuj na bieżąco.
> Dług spłacony → oznacz datą zamknięcia, nie kasuj wpisu.

---

## Otwarte pozycje audytu (→ M1.17)

- **D8** — `saveWorkoutExercises` = DELETE + reinsert z nowymi ID (stąd guard blokujący edycję aktywnego treningu). Docelowo UPSERT + diff-prune jak w `saveActiveWorkoutSnapshot`.
- **D9** — zero testów dla `workoutService` (snapshot round-trip, `seedActualsFromLastSession`) i migracji. Plan w `strategia-testow.md` (SQLite in-memory przez better-sqlite3).
- **D10** — seed 272 ćwiczeń przy każdym boocie, bez transakcji.
- **D11** — N+1 w `getWorkoutExercises` (do JOIN/IN).
- **D12** — typy kłamiące na granicy serwis→UI (`WeeklyPlanDay.workout` non-null vs `null` + `as WeeklyPlan`, `{id,name} as Workout` w mailboxie).
- **D13** — polska odmiana liczebników („2 treningów"); wzorzec istnieje w `WorkoutCard.getExerciseLabel`, wynieść jako `utils/plural.ts`.
  **Zamknięte 2026-11-02 (0.6.5):** `utils/plural.ts` (`polishPlural`) + test; użyte w Historii, Moim Treningu („serie”),
  szczegółach gotowca i obu kartach treningów (stary `getExerciseLabel` mylił się dla 22–24).

## Reszta / drobne

- Reszta **D6** — pełne przejście loaderów na `useAsyncLoader`.
- Reszta **D14** — drobne.
- `jest-expo` wciąż w `dependencies`.
- Import/restore danych — domyka pętlę bezpieczeństwa; wysoko po becie.
- `originalError` → `cause` w `ServiceError`. Od 0.6.1 obsłużone błędy docierają do Sentry
  przez `logger.error`, ale `ServiceError` niesie tylko polski komunikat — przyczyna SQLite
  widoczna jest wyłącznie w osobnym zdarzeniu z warstwy serwisu.
- `withExclusiveTransactionAsync` + przepchnięcie `txn` przez `_...InTx`. Ustalenie z 2026-10-11:
  pojedyncze `runAsync` spoza `runInTransaction` (serwisy workout, exercise, weight, measurement,
  weeklyPlan, profile) mogą wpaść w cudzą otwartą transakcję na wspólnym połączeniu i zostać
  cofnięte jej `ROLLBACK`-iem, mimo że użytkownik dostał toast sukcesu. Realny scenariusz:
  autosave aktywnego treningu + ulubione/własne ćwiczenie dodane w pickerze w tym samym oknie.
  Prawdopodobieństwo bardzo niskie (nakładka czasowa i błąd tej transakcji naraz). Alternatywa
  do oceny: pojedyncze zapisy przez ten sam łańcuch write locka.
- **Sesja instalacyjna nigdy nie raportuje** (2026-09-04). `bootstrapCrashReporting()` biegnie
  raz przy ładowaniu modułu `app/_layout.tsx`, więc zgoda udzielona w onboardingu działa
  dopiero od kolejnego startu aplikacji — a pierwsza sesja jest tą o najwyższym ryzyku
  (migracje na świeżej bazie, seed 272 ćwiczeń). Skutek dla bety: **metryka crash-free
  z kryteriów M1.16 jest lekko zawyżona**, bo nie obejmuje sesji instalacyjnych — czytać ją
  z tym zastrzeżeniem. Re-init w trakcie sesji świadomie odrzucony (`DECISIONS.md`,
  2026-08-31); ewentualne wyjście to przesunięcie decyzji o `Sentry.init` za odczyt zgody
  w tej samej sesji, nie ponowna inicjalizacja klienta.
- **Breadcrumby `network.event` znikają zamiast być przycinane** (2026-09-04). W ostatnim
  przebiegu smoke'a nie było ich w evencie w ogóle, choć `beforeBreadcrumb` przycina je do
  `action` + `network_type` i nigdzie ich nie usuwa. Podejrzenie: za szeroki selektor
  w regułach Advanced Data Scrubbing w projekcie Sentry. Nie blokuje niczego — pod obiema
  hipotezami `vpn_active` nie trafia do raportu; do sprawdzenia przy okazji następnej pracy
  przy konfiguracji Sentry.
- `VIBRATE` zablokowane w `app.json` (2026-08-31, nieużywane). `expo-notifications` z M2.1
  dokłada to uprawnienie — przy wdrażaniu przypomnień lokalnych trzeba je usunąć
  z `blockedPermissions`, inaczej powiadomienia nie zawibrują, a przyczyna będzie niewidoczna.
- **R8/ProGuard praktycznie wyłączony** (2026-09-11, build 16). Play raportuje 1% zaciemnienia
  kodu, brak pliku mapowania i optymalizację „niski"; Google sugeruje włączenie. Świadomie
  odłożone poza okno bety — to zmiana wpływająca na runtime, a kod bety jest zamrożony.
  Dodatkowo włączenie R8 wymaga wysyłania mapowań ProGuarda do Sentry, inaczej stosy natywne
  przestaną być czytelne dokładnie wtedy, gdy zaczną przychodzić. Do rozważenia w M1.17
  albo v0.7.
  **Termin (2026-11-03):** przy wydaniu 0.6.5 Play Console pokazał „Optymalizacja kodu DEX poniżej progu —
  zaciemnianie kodu 1%”. Próg 25% dotyczy aplikacji z > 10 MB DEX (0.6.5: 19,7 MB). Wg Android vitals od
  **lutego 2027** Play może obniżać widoczność i pokazywać ostrzeżenie na stronie w sklepie; publikacji nie
  blokuje. → **0.6.6, priorytet 1**, razem z wysyłką mapowań do Sentry.
  **W toku 2026-11-04 (0.6.6):** `expo-build-properties` (`enableMinifyInReleaseBuilds`, `enableShrinkResourcesInReleaseBuilds`)
  + `experimental_android.enableAndroidGradlePlugin` w pluginie Sentry (wtyczka Gradle 5.11.0, automatyczna wysyłka
  mapowań R8 i symboli natywnych). Zamknąć po smoke'u 0.6.6 i odczycie wskaźnika w Play Console.
  **Build 0.6.6 (2026-11-04):** `r8.json` w AAB — zaciemnianie ~89% (bez: 10,61%), wycinanie ~89% (bez: 10,94%),
  **optymalizacja 0%** (`isOptimizationsEnabled: false` — szablon RN/Expo używa `proguard-android.txt`, nie
  `-optimize`). DEX 19,7 → 7,9 MB, `res/` 973 → 825 plików, mapowanie `proguard.map` 26,6 MB w metadanych AAB,
  mapowanie w Sentry potwierdzone. Jeśli Play oznaczy optymalizację jako poniżej progu — osobna wersja z
  `proguard-android-optimize.txt` (własny config plugin) i pełnym smoke'iem; optymalizacja R8 częściej psuje
  biblioteki z refleksją.
  **Play Console (2026-11-04):** ostrzeżenie „Optymalizacja kodu DEX poniżej progu” zniknęło dla 0.6.6 —
  optymalizacja 0% nie jest oznaczana. `-optimize` niepotrzebne. Pozycję zamknąć po smoke'u i wydaniu 0.6.6.
- **Nieskompresowane DEX-y w AAB: 39,6 MB** (2026-09-11, build 16). Podejrzenie:
  `expo-dev-client` siedzi w `dependencies`, nie `devDependencies` (dodany `4a8d6cc`
  2026-09-04 na potrzeby lokalnego dev buildu), więc kompiluje się także do wydania
  produkcyjnego. Do sprawdzenia w Eksploratorze pakietów aplikacji przez porównanie rozmiaru
  pobierania z wersją 0.2.1 z marca (sprzed dev clienta). Jeśli potwierdzone — wykluczyć
  z buildów release. Nie blokuje bety.
  **Zamknięte 2026-11-02 (0.6.5):** potwierdzone i naprawione. Przeniesienie do `devDependencies` nie
  pomaga (autolinking SDK 54 skanuje też devDependencies); hook `scripts/eas-exclude-dev-client.js`
  wyklucza 7 paczek dev clienta z autolinkingu w profilu production. AAB 0.6.4 → 0.6.5: 79,2 → 62,1 MB,
  DEX 37,8 → 19,7 MB (4 → 3 pliki), natywne arm64 23,0 → 18,3 MB; wypadły ML Kit (`libbarhopper_v3.so`
  + 3 modele `.tflite`), Jetpack Compose, Apollo. Rozmiar pobierania w Sklepie Play (telefon autora, 0.6.5): **15 MB**; porównania z 0.6.4 nie mierzono.
- **Zgoda na raporty u aktualizujących z 0.5.x** (audyt bety #2, 2026-09-24; niski priorytet).
  Onboarding się nie powtarza, więc kto przeszedł go przed modelem opt-in, pytania o zgodę nie
  zobaczy nigdzie poza Profilem. To samo dotyczy przesunięcia palcem za slajd zgody i
  systemowego „wstecz” w onboardingu. Poprawka: jednorazowe pytanie, gdy flaga
  `crashReportingEnabled` jest pusta i brak `crashReportingConsentMeta`. Szczegóły:
  `docs/private/audyt-beta-2026-09.md` #2.
- **Nieidempotentne `ADD COLUMN` w migracjach** (audyt bety #10, 2026-09-24) — razem z **D9**.
  Stary runner (≤ 0.5.0) bumpował `user_version` poza transakcją; baza z kolumną, ale wersją
  N−1, trwale pada na kroku N i zostaje tylko reset. Poprawka: sprawdzenie
  `PRAGMA table_info` przed `ALTER TABLE … ADD COLUMN`. Szczegóły: raport #10.
- **Tworzenie i edycja treningu to dwa zapisy z ekranu** (audyt bety #11, 2026-09-24) — razem
  z **D8**. `create-workout.tsx` / `edit-workout.tsx` wołają `createWorkout`/`updateWorkout` i
  `saveWorkoutExercises` osobno; retry po błędzie duplikuje trening. Poprawka: jedna metoda
  serwisu w jednej transakcji. Szczegóły: raport #11.
  przed `saveWorkoutExercises` w `create-workout.tsx` — walidacja wyżej już
  wyklucza pustą listę (2026-10-22, zostawiony w hotfixie 0.6.3 celowo).
- **Etykieta „Zresetuj” w potwierdzeniu resetu bazy** (2026-10-03). Podczas smoke'a 0.6.2
  przypadkowe potwierdzenie skasowało bazę na emulatorze. Kod działa zgodnie z założeniem
  (reset tylko przez `confirmAction`), ale „Zresetuj” obok „Anuluj” łatwo pomylić przy
  nieodwracalnej akcji. Rozważyć jednoznaczne „Usuń wszystkie dane”.
- **Polityka pkt 7 — uprawnienie dodawane przez Google Play** (2026-11-04). Play Console pokazuje dla 0.6.6
  `com.android.vending.CHECK_LICENSE`, którego nie ma w manifeście AAB (0.6.4–0.6.6 identyczne: INTERNET,
  ACCESS_NETWORK_STATE, DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION) — dokłada je Play przy dostarczaniu, najpewniej
  ochrona automatyczna. Potwierdzone: Play Console pokazuje je też dla 0.6.5, czyli było od początku, nie z R8. Punkt 7 opisuje uprawnienia deklarowane przez aplikację, więc pozostaje prawdziwy; przy
  najbliższej zmianie polityki dopisać jedno zdanie o uprawnieniu dodawanym przez Google Play (zmiana polityki =
  nowa data = bump `PRIVACY_POLICY_VERSION` = nowy build).
- **sentry-cli używa `sentry.io` z tokenu zamiast `de.sentry.io`** (2026-11-04, build 0.6.6). Upload mapowań
  dociera do projektu w regionie UE. Przy wymianie tokenu: wygenerować token w `de.sentry.io`, żeby ostrzeżenie zniknęło.
- **Poprawki SDK 54 do nadrobienia** (2026-11-04, `expo doctor` w buildzie 0.6.6). 12 paczek w wersjach patch
  starszych niż oczekiwane przez SDK 54, m.in. `expo` 54.0.10 → ~54.0.37, `expo-sqlite` 16.0.8 → ~16.0.10,
  `expo-router` 6.0.8 → ~6.0.24, `react-native` 0.81.4 → 0.81.5. Nie blokuje buildu. Celowo **nie w 0.6.6**
  (R8 to jedna zmiana runtime na wydanie). Osobna wersja: `npx expo install --check` → pełny smoke.
  Przegląd changelogów pod FORTIVO-8 zrobiony (2026-11-28): expo-sqlite 16.0.10 i expo-modules-core 3.0.30
  nie zawierają poprawki. Aktualizacja SDK nie zamyka FORTIVO-8, więc ta pozycja to już tylko zwykłe patche.
- **FORTIVO-8: `SharedObject doesn't contain valid id` przy odczycie planu** (2026-10-11).
  1 event (0.6.2+19, ~5 s po starcie, current-workout), niepotwierdzone. Podejrzenie: wyścig
  w `SharedObjectRegistry` expo-modules-core 3.0.18 — argumenty `AsyncFunction` są konwertowane
  na wątku tła, który czyta mapę `pairs` bez synchronizacji, podczas gdy wątek JS ją modyfikuje
  (nowe statementy, finalizatory GC). Nasz `close`/`finalize` nie pasuje do objawu. W Sentry brak
  innych issue z SharedObject (90 dni) i brak „Failed to initialize app” (14 dni) — ścieżka retry
  nie jest przyczyną tego eventu. Skutek: nieudany odczyt planu (toast, kolejny focus powinien
  ładować poprawnie — niesprawdzone). Ten sam mechanizm może trafić zapisy — w transakcji kończy
  się `ROLLBACK`-iem. Do sprawdzenia changelog expo przy przeglądzie M1.16 / v0.7. Issue w Sentry
  zostaje otwarte.
  **Aktualizacja 2026-11-28:** event z 2026-11-24 (0.6.8+27) to `NullPointerException` przy `prepareAsync`.
  Binding natywny jest zresetowany w trakcie procesu i połączenie pada aż do restartu. Autosave padł, serie zginęły.
  Obejście w 0.6.9 (DECISIONS 2026-11-28): proxy `db` + `reconnect()` + jedna ponowna próba całej transakcji
  w `runInTransaction`. Issue w Sentry zostaje otwarte, bo przyczyna jest w expo. **Bez ochrony zostają** odczyty
  oraz pojedyncze `runAsync` spoza `runInTransaction` (waga, pomiary, ulubione, profil). Po reconnect wywołanym
  przez transakcję one też trafiają w nowe połączenie, ale same go nie odnawiają. Kierunek: pozycja
  „`withExclusiveTransactionAsync` + przepchnięcie `txn` przez `_...InTx`” wyżej.
- **„Spróbuj ponownie” po `initError` gubi połączenie** (2026-10-11). `providers/AppProvider.tsx:105`
  woła `initDatabase()` przy każdym `reinitNonce` (retry z `:202–207`), a poprzedni uchwyt jest
  zamykany tylko przy `DatabaseMigrationError` (`database/database.ts:363–366`). Drugie
  `openDatabaseAsync` (`database/database.ts:359`) dostaje ten sam zcache'owany natywny obiekt
  (`expo-sqlite/android/.../SQLiteModule.kt:110`, `addRef`); gdy GC zbierze stary wrapper JS,
  `NativeDatabase.sharedObjectDidRelease()` woła `ref.close()` bez patrzenia na refCount
  (`NativeDatabase.kt:28–31`) i zamyka połączenie nowego kontekstu. Poprawka: zamknąć stary
  uchwyt przed ponownym otwarciem albo zamykać go w `catch` także dla błędów spoza migracji.
  **Zamknięte 2026-11-04 (0.6.6):** `AppProvider.initializeApp` zamyka w `catch` uchwyt, który otworzył się, ale nie
  trafił do kontekstu (`database.closeAsync()` przed ponowną próbą) + test regresyjny w `AppProvider.test.tsx`.
  Jawne `closeAsync` zdejmuje natywny obiekt z cache `SQLiteModule` (refCount 1 → 0), więc retry dostaje nowe połączenie,
  a GC starego wrappera zamyka już tylko stary binding.
- Pomysł, nie teraz (2026-10-11): jedna ponowna próba po przejściowym błędzie natywnym expo-sqlite
  (`InvalidSharedObjectIdException`) dla odczytów i autosave. Wraca, jeśli FORTIVO-8 się powtórzy.
  **Zrealizowane dla transakcji 2026-11-28 (0.6.9)**, a więc także dla autosave'u. Odczyty i pojedyncze `runAsync`
  zostają bez ponownej próby (pozycja FORTIVO-8 wyżej).
- Screenshoty w README (`assets/screenshots/`) z 2026-05-24 — ekrany od tego czasu zmienione
  (30 commitów); nazwy `current-workout.tsx.png` i `active-workout.tsx.png` są zamienione
  względem ekranów (podpisy w README są poprawne). (nowe 2026-10-17)
- **Szybkie zamknięcie z listy aplikacji gubi wpisaną wartość** (2026-10-22, po
  hotfixie 0.6.3). 0.6.3 zapisuje wartość przy przejściu w tło (blur + natychmiastowy
  zapis w tle), ale swipe z listy ostatnich aplikacji w ułamku sekundy po wyjściu
  wyprzedza asynchroniczny łańcuch `onBlur` → commit → SQLite. Kierunek: przy przejściu
  w tło zatwierdzać `pendingText` synchronicznie (rejestr funkcji commitu per pole),
  bez czekania na `onBlur`. Wąski przypadek, ale to utrata danych — wysoko po becie.
  **Stan 2026-11-15 (0.6.7):** `flushPendingEdits()` w `app/active-workout.tsx` zatwierdza
  synchronicznie cały `pendingText` (każda seria, każde ćwiczenie) — dziś woła go tylko
  „Zastosuj do kolejnych serii". Fix = wywołać go w listenerze `AppState` zamiast / obok `forceBlur()`.
  **Zamknięte 2026-11-22:** listener woła `flushPendingEdits()` przed `forceBlur()`; zapis SQLite
  nadal asynchroniczny (wąskie okno zostaje). Test: `__tests__/app/active-workout.test.tsx`.
  Szczegóły: `DECISIONS.md`, wpis 2026-11-22.
- **„Cofnij" dla „Zastosuj do kolejnych serii"** (2026-11-15, 0.6.7). Kopiowanie działa bez
  cofania (decyzja w `DECISIONS.md`). Wymaga: opcjonalnej akcji w `toastStore` (`showToast(message, type, action?)`)
  i przycisku w `components/Toast.tsx`, dłuższego czasu ekspozycji przy akcji, nonce'a (ten sam
  komunikat dwa razy z rzędu dziś nie restartuje toastu), cofania tylko pól dotkniętych serii —
  nie całego snapshotu `exercises`, bo nadpisałby edycje zrobione po kopiowaniu. Toast leży na
  przycisku „Zakończ trening".
- **Zalecenia Play Console dla 0.6.9** (2026-11-29).
  1. **Edge-to-edge:** SDK 54 wymusza je na Androidzie 16. Sprawdzone w codziennym użyciu
     (Android 16) i na emulatorze z nawigacją 3-przyciskową. Bez działań.
  2. **Wycofane API (`setStatusBarColor` / `setNavigationBarColor`):** źródłem jest `StatusBarModule`
     z RN i `com.google.android.material`, nie nasz kod. U nas jest tylko martwy prop `backgroundColor`
     w `<StatusBar>` (`app/_layout.tsx:217`). Usunąć przy najbliższej zmianie tego pliku.
     Ostrzeżenie Play przez to nie zniknie.
  3. **R8 (optymalizacja, zoptymalizowane zmniejszanie zasobów, AGP 9):** razem z aktualizacją SDK Expo,
     w osobnym wydaniu z pełnym smoke'iem. Decyzja z pozycji R8 (2026-11-04: `-optimize`
     niepotrzebne) bez zmian.

## Nieużywane zależności (kandydaci do usunięcia lub zagospodarowania)

> **Zamknięte 2026-06-10** (`d1f2de1`) — obie usunięte z `package.json`; wpis niżej nieaktualny,
> odnotowane 2026-10-17.

Stan na v0.6 (zweryfikowane grepem — zero importów w kodzie):

- **`react-hook-form`** — w `package.json`, ale nigdzie nie importowane. Formularze
  (create/edit workout, create-exercise, weight, measurements) działają na własnym
  state + walidacji inline. **Decyzja (czerwiec 2026):** zostawić na razie; w
  trakcie bety przy refaktorze formularzy rozważyć, czy `react-hook-form` upraszcza
  walidację/dirty-tracking — jeśli nie, usunąć z deps.
- **`date-fns`** — w `package.json`, ale nigdzie nie importowane. Formatowanie dat
  robi `utils/date.ts` na `Intl`/`toLocale*` (locale `pl-PL`). **Decyzja:** jak
  wyżej — albo znaleźć zastosowanie przy refaktorze dat, albo usunąć.

> Obie to martwe deps na dziś (waga w bundlu, szum w `package.json`). Świadomie
> trzymane do okna refaktoru, żeby najpierw sprawdzić, czy się przydadzą, zanim
> się je wyrzuci.

## Zaparkowane z handoffu v0.6 (po becie, NIE teraz)

- PR detection rewrite (per rep-range, jeden PR/sesja, heaviest-single; E1RM → premium).
- Measurement-type UI logic (hide/show weight/RPE/tempo per typ ćwiczenia).
- Multi-measurement rendering + wykresy.
- Backfill `workout_name` w starych `exercise_progress` (zostawione null by design).
- Edycja `measurementType` ćwiczenia z historią → dziwny render (warn/disable).
- Zmiana nazwy ćwiczenia w trakcie aktywnego treningu nie dociera do sesji
  (2026-10-22, smoke 0.6.3). `activeWorkoutStore` trzyma kopię ćwiczenia z chwili
  dodania; finisz zapisuje snapshot ze starą nazwą, kolejna sesja ma już nową. Dane
  serii i powiązanie z ćwiczeniem poprawne — różni się tylko etykieta w jednym wpisie
  historii. Niski priorytet; rozważyć przy pracy nad edycją ćwiczeń z historią
  (pozycja wyżej).
- `exerciseStore` — read errors przez `error.message` (EN) zamiast `userMessage` (PL);
  niespójność z `useAsyncLoader`, do ujednolicenia.

## Zamknięte

- **D1–D7, D15** — zamknięte 2026-08-11 w M1.15 (`9fae822`). Szczegóły w
  `docs/private/fable-review/audyt-techniczny.md`.
