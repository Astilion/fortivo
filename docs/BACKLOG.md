# BACKLOG — znany dług Fortivo

> Rejestr rzeczy, o których wiemy, że są nie tak, i świadomie je odkładamy.
> Nie naprawiaj mimochodem, ale nie pogłębiaj. Dopisuj na bieżąco.
> Dług spłacony → oznacz datą zamknięcia, nie kasuj wpisu.

---

## Otwarte pozycje audytu (→ M1.17)

- **D8** — `saveWorkoutExercises` = DELETE + reinsert z nowymi ID (stąd guard blokujący edycję aktywnego treningu). Docelowo UPSERT + diff-prune jak w `saveActiveWorkoutSnapshot`.
- **D11** — N+1 w `getWorkoutExercises` (do JOIN/IN).

## Reszta / drobne

- **Snapshot: typy pól nie są sprawdzane przy prefillu** (2026-12-15, PR #24). `parsePerformanceSnapshot`
  sprawdza kształt tylko do poziomu pętli (tablice i obiekty). Pole o złym typie (np. `"actualReps": "5"`)
  przechodzi dalej: `seedActualsFromLastSession` binduje je wprost do SQLite (string trafi do kolumny
  liczbowej, obiekt może rzucić przy bindowaniu i zablokować start treningu). Poprawka przy najbliższej
  zmianie prefillu: przy bindowaniu brać tylko liczby (`typeof v === 'number' ? v : null`) + test na `createTestDb()`.
- **Szczegóły historii: komunikat przy nieczytelnym snapshocie** (2026-12-15, PR #24). Uszkodzony snapshot
  otwiera wpis z pustą listą ćwiczeń i statystykami 0, bez wyjaśnienia. Propozycja: `EmptyTabState`
  „Nie udało się odczytać szczegółów tego treningu”. Wymaga flagi w `WorkoutHistoryDetails` (np.
  `snapshotUnreadable`), bo pusta lista z poprawnego snapshotu to inny przypadek.

- **Postęp ćwiczeń: `||` na liczbach** (2026-12-10, `/code-review` przy PR #17).
  `_saveProgressInTx` liczy `actualWeight || 0` i `(actualReps || 0) * (actualWeight || 0)` wbrew regule
  „`??` nie `||`” — dziś wynik ten sam, bo fallback to 0. Poprawić przy najbliższej zmianie
  `_saveProgressInTx`. Testy treści `exercise_progress` są w bloku „finishing is all-or-nothing”
  w `workoutService.test.ts`.
- **Liczniki: `count || 0`** (2026-12-15, `/code-review` przy PR #22). `workoutService` (4 metody liczące,
  m.in. `getWorkoutsThisWeek`) i `exerciseService.countWorkoutsUsingExercise` zwracają `result?.count || 0`
  wbrew regule „`??` nie `||`” — dziś wynik ten sam (`0 || 0`). Poprawić przy najbliższej zmianie tych metod.
- **`gh pr` w `/koniec` i `CLAUDE.md` nie działa w chmurze** (2026-12-15). Skill `/koniec`
  (`gh pr create --fill`) i reguła w „Git & commits” (`gh pr view --json state`) idą przez GraphQL,
  który w sesjach Claude Code w chmurze zwraca 403. Lokalnie działają. Zamiennik: `gh api` (REST).
- Reszta **D6** — pełne przejście loaderów na `useAsyncLoader`.
- **`createWorkout` zwraca `as Workout`** (2026-12-18, PR #29). `workoutService.createWorkout` zwraca
  `{ id, ...workout, exercises: [], createdAt } as Workout` — `createdAt` nie istnieje w `Workout`, a cast to
  ukrywa. Poza zakresem D12, bo to metoda zapisu (strefa tylko-plan dla autopilota). Poprawić przy najbliższej
  zmianie `createWorkout`: zwracać typ zgodny z tym, co caller naprawdę czyta (dziś `create-workout.tsx`
  bierze tylko `id`).
- Reszta **D14** — drobne.
- Import/restore danych — domyka pętlę bezpieczeństwa; zaplanowane w v0.7 razem z automatyczną kopią
  na Google Drive użytkownika (`DECISIONS.md`, 2026-12-02).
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
  (migracje na świeżej bazie, seed 272 ćwiczeń). Skutek: metryka crash-free nie obejmuje
  sesji instalacyjnych i jest lekko zawyżona. Re-init w trakcie sesji świadomie odrzucony (`DECISIONS.md`,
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
- Screenshoty w README (`assets/screenshots/`) z 2026-05-24 — ekrany od tego czasu zmienione
  (30 commitów); nazwy `current-workout.tsx.png` i `active-workout.tsx.png` są zamienione
  względem ekranów (podpisy w README są poprawne). (nowe 2026-10-17)
- **„Cofnij" dla „Zastosuj do kolejnych serii"** (2026-11-15, 0.6.7). Kopiowanie działa bez
  cofania (decyzja w `DECISIONS.md`). Wymaga: opcjonalnej akcji w `toastStore` (`showToast(message, type, action?)`)
  i przycisku w `components/Toast.tsx`, dłuższego czasu ekspozycji przy akcji, nonce'a (ten sam
  komunikat dwa razy z rzędu dziś nie restartuje toastu), cofania tylko pól dotkniętych serii —
  nie całego snapshotu `exercises`, bo nadpisałby edycje zrobione po kopiowaniu. Toast leży na
  przycisku „Zakończ trening".
- **Zalecenia Play Console dla 0.6.9** (2026-11-29).
  1. **Edge-to-edge:** SDK 54 wymusza je na Androidzie 16. Sprawdzone w codziennym użyciu
     (Android 16) i na emulatorze z nawigacją 3-przyciskową. Bez działań — **zamknięte 2026-11-29**.
  2. **Wycofane API (`setStatusBarColor` / `setNavigationBarColor`):** źródłem jest `StatusBarModule`
     z RN i `com.google.android.material`, nie nasz kod. U nas jest tylko martwy prop `backgroundColor`
     w `<StatusBar>` (`app/_layout.tsx:217`). Usunąć przy najbliższej zmianie tego pliku.
     Ostrzeżenie Play przez to nie zniknie.
  3. **R8 (optymalizacja, zoptymalizowane zmniejszanie zasobów, AGP 9):** razem z aktualizacją SDK Expo,
     w osobnym wydaniu z pełnym smoke'iem. Decyzja z pozycji R8 (sekcja „Zamknięte”, 2026-11-04:
     `-optimize` niepotrzebne) bez zmian.

## Z listy błędów bety (zweryfikowane w kodzie 2026-12-02)

Źródło: `docs/private/archiwum/milestone-beta-bugfix.md`. Zamknięte w kodzie i pominięte: B-3 (lista
ćwiczeń odświeża się na focus — `useRefreshOnFocus` w `exercises.tsx`, `6937ebc`), #7 (status dni liczony dla całego
tygodnia — `useWeeklyPlanData`), trening z planu w inny dzień (tap w dowolny dzień startuje jego trening).
Już śledzone wyżej/niżej: N+1 (D11), PR detection, multi-measurement.

- **Usuwanie wpisu z historii** — brak takiej akcji (w `services/` nie ma `DELETE FROM workout_history`).
  Przy wdrażaniu: `confirmAction` + sprawdzić skutki dla `exercise_progress` i statystyk.
- **Niedzielny ptaszek znika** (#8) — w kodzie nie widać błędu (`getCompletedWorkoutsThisWeek` +
  `getWeekStart(weekStartsOn)`); niepotwierdzone, do odtworzenia na urządzeniu.
  Od 2026-12-17 (PR #28) okno tygodnia w serwisie ma testy, także dla `weekStartsOn = 0` i tygodni ze zmianą
  czasu — przyczyny szukać poza serwisem (hook `useWeeklyPlanData`, ekran, urządzenie).
- **Duplikat nazwy po ponownym skopiowaniu gotowca** (#9) — `copyPresetWorkoutToUserWorkouts` zapisuje
  `preset.name` bez sprawdzenia; drugi trening o tej samej nazwie bez komunikatu.
- **Po skopiowaniu gotowca** `router.back()` zostaje w zakładce „Gotowe” — rozważyć przejście do
  „Moje treningi”.
- **Audyt tagów `measurementType`** ćwiczeń distance/time w `constants/exercises.json` (reszta B-1).
- Pomysły UX (P2), nic z tego nie istnieje w kodzie: słowniczek dla początkujących, filtrowanie historii,
  personalizacja (imię w profilu → powitanie na Home), teksty motywacyjne na Home, kalendarz wykonanych
  treningów po tapnięciu na Home, krótki opis tabów, bardziej „ludzkie” opisy gotowców, wygląd
  `body-measurements` wyrównany do `weight-tracking`, ćwiczenie własne bez skrótu do YouTube.

## Zaparkowane z handoffu v0.6

- PR detection rewrite (per rep-range, jeden PR/sesja, heaviest-single; E1RM → premium).
  - Rekord 0 kg (2026-12-10, `/code-review` przy PR #17): pierwsza sesja ćwiczenia bez ciężaru
    (np. pompki) dostaje w `_saveProgressInTx` `personal_record = 1` przy `max_weight = 0`. Zachowanie
    rozstrzygamy przy przepisywaniu detekcji (kandydat: rekord tylko przy `maxWeight > 0`).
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

## Zamknięte

> Archiwum spłaconego długu. Treść wpisów bez zmian, przeniesiona 2026-12-02.

- **D1–D7, D15** — zamknięte 2026-08-11 w M1.15 (`9fae822`). Szczegóły w
  `docs/private/fable-review/audyt-techniczny.md`.
- **D9** — brak testów rdzenia `workoutService` (snapshot round-trip, `seedActualsFromLastSession`, autosave
  UPSERT + diff-prune) i migracji. `__tests__/services/workoutService.test.ts` istnieje, ale na mockach pokrywa
  tylko wygasanie sesji, tydzień i szczegóły historii. Plan w `docs/private/fable-review/strategia-testow.md`
  (SQLite in-memory przez better-sqlite3). Od 2026-12-09 (PR #10) adapter `__tests__/helpers/testDb.ts`
  istnieje; testy migracji są od 2026-12-09 (PR #12, `__tests__/database/database.test.ts`) — brakuje
  testów `workoutService`.
  **Zamknięte 2026-12-10 (PR #14):** blok „WorkoutService on a real SQLite database” w
  `workoutService.test.ts` — prefill, niezmienność historii, autozapis, nakładka edycji (23 testy,
  16/16 mutacji wykrytych). Atomowość finiszu i zapisu planu zostaje w M1.17 (krok 6).
  **Atomowość zamknięta 2026-12-10 (PR #17):** finisz i zapis planu na `createTestDb()` (10 testów,
  9/9 mutacji wykrytych).
- **Odczyt snapshotu `performance_data` nie znosi uszkodzeń** (2026-12-10, `/code-review` przy PR #14).
  `getLatestPerformanceSnapshot` łapie tylko błąd `JSON.parse`. Poprawny JSON bez tablicy `exercises`
  (np. `{"version":1}` — przyszła wersja snapshotu albo częściowe uszkodzenie) rzuca w pętli
  `seedActualsFromLastSession` wewnątrz transakcji `setActiveWorkout`: treningu nie da się uruchomić,
  a edycja (`getWorkoutExercisesForEdit`) też rzuca. Z kolei `deserializePerformanceSnapshot` w
  `getWorkoutHistoryDetails` nie łapie niczego — jeden uszkodzony wpis kończy się alertem i powrotem z ekranu
  szczegółów. Poprawka: walidacja kształtu (`Array.isArray(parsed?.exercises)`) + `null`/pusta lista
  i `logger.error`; testy dopisać obok istniejących „corrupt snapshot” w `workoutService.test.ts`.
  Wiąże się z regułą „odczyt wersji snapshotu nie sprawdza” (`DECISIONS.md`). Luka w szczegółach historii
  jest w testach jako `test.failing` („an entry with a corrupt snapshot still opens, with no exercises”) —
  po poprawce zamienić na `test`.
  **Zamknięte 2026-12-15 (PR #24):** jedna walidacja kształtu (`parsePerformanceSnapshot`) dla prefillu,
  edycji i szczegółów historii; uszkodzony snapshot = brak snapshotu, bez cofania do starszego
  (`DECISIONS.md`, 2026-12-15). 16 nowych testów, `test.failing` → `test`.
- **Szkic treningu: nowa seria bez czasu i dystansu** (2026-12-15, `/code-review` przy PR #23).
  `workoutStore.addSet` kopiuje z ostatniej serii tylko `reps`, `weight`, `rpe`, `tempo` i `restTime`, a pomija
  `duration` i `distance`. Skutek: w kreatorze i edycji treningu przy ćwiczeniu na czas albo na dystans każda
  dodana seria ma puste pole. Ekran aktywnego treningu robi to dobrze, bo kopiuje oba pola. Poprawka:
  skopiować oba pola z `lastSet`. Test jest już w `__tests__/store/workoutStore.test.ts` jako `test.failing`
  („addSet copies the planned duration of a timed exercise”); po poprawce zamienić go na `test`.
  **Zamknięte 2026-12-16 (PR #25):** `addSet` kopiuje z ostatniej serii także `duration` i `distance`;
  `test.failing` → `test`, nowy test dla dystansu.
- **D10** — seed 272 ćwiczeń przy każdym boocie, bez transakcji.
  **Zamknięte 2026-12-16 (PR #26):** `seedExercises` w jednej transakcji przez `runInTransaction`; statement
  przygotowywany wewnątrz zadania, więc ponowna próba po reconnect (FORTIVO-8) nie sięga po martwe połączenie;
  błąd `finalizeAsync` nie przykrywa błędu z pętli. SQL bez zmian. 7 testów w
  `__tests__/services/exerciseService.test.ts`, 5/5 mutacji wykrytych. Wersjonowanie seedu poza zakresem.
- **D13** — polska odmiana liczebników („2 treningów"); wzorzec istnieje w `WorkoutCard.getExerciseLabel`, wynieść jako `utils/plural.ts`.
  **Zamknięte 2026-11-02 (0.6.5):** `utils/plural.ts` (`polishPlural`) + test; użyte w Historii, Moim Treningu („serie”),
  szczegółach gotowca i obu kartach treningów (stary `getExerciseLabel` mylił się dla 22–24).
- `jest-expo` wciąż w `dependencies`.
  **Zamknięte 2026-12-15 (PR #20):** `jest-expo` w `devDependencies`, `jest` zadeklarowany jawnie,
  usunięty `@testing-library/jest-native`.
- **Nieużywane zależności `react-hook-form`, `date-fns`** — **zamknięte 2026-06-10** (`d1f2de1`), obie usunięte
  z `package.json`.
- **`exerciseStore` — read errors przez `error.message` zamiast `userMessage`** — **zamknięte** (stwierdzone
  2026-12-02): `store/exerciseStore.ts` mapuje `ServiceError.userMessage`.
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
  **Zamknięte 2026-12-02:** 0.6.6 wydane, R8 działa na produkcji do 0.6.9.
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
  zostają bez ponownej próby (pozycja FORTIVO-8 w otwartych).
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
- **CI nie blokuje merge'a** (2026-12-03). Brak reguły ochrony `main` wymagającej zielonego checku `ci`
  — czerwone CI na PR-ze jest tylko ostrzeżeniem i merge da się kliknąć. Ustawienie: Settings → Rules.
  Włączyć po dodaniu do `CLAUDE.md` zasady „wszystko przez PR”, inaczej push z `/koniec` na `main`
  zostanie odrzucony.
  **Zamknięte 2026-12-03:** ruleset „Ochrona main” wymaga PR-a i zielonego checku `ci`, bez wyjątków
  (`DECISIONS.md`, 2026-12-03).
- **Okno „ten tydzień” bez testu na poziomie serwisu** (2026-12-15, `/code-review` przy PR #22).
  `getWeekStart` ma testy (`__tests__/utils/days.test.ts`), ale koniec okna (`setDate(+7)`) w
  `getWorkoutsThisWeek` i `getCompletedWorkoutsThisWeek` nie. Test na `createTestDb()`: wpis w historii tuż
  przed i tuż po granicy tygodnia, także w tygodniu ze zmianą czasu. Wiąże się z „Niedzielny ptaszek znika” (#8).
  **Zamknięte 2026-12-17 (PR #28):** blok „the "this week" window on a real SQLite database”
  w `workoutService.test.ts` — wpisy 1 ms przed/na początku i 1 ms przed/na końcu okna, `weekStartsOn`
  1, 0 i 6, tygodnie ze zmianą czasu (167 h i 169 h). Serwis liczy okno poprawnie; 11/11 mutacji wykrytych.
- **D12** — typy kłamiące na granicy serwis→UI (`WeeklyPlanDay.workout` non-null vs `null` + `as WeeklyPlan`, `{id,name} as Workout` w mailboxie).
  **Zamknięte 2026-12-18 (PR #29):** typ `WorkoutRef` (`{ id, name }`), `WeeklyPlanDay.workout: WorkoutRef | null`,
  mailbox `pendingWorkout: WorkoutRef | null`; bez castów `as Workout`/`as WeeklyPlan` w planach i w
  `select-workout.tsx`. Zachowanie bez zmian. Testy: `__tests__/components/DayCard.test.tsx` (dzień bez treningu,
  odpoczynek, brak dnia, dzień z treningiem) i odczyt planu w `weeklyPlanService.test.ts`.
