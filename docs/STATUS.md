# Status — 2026-12-18

**Wersja:** 0.6.9 (produkcja) · **Migracja bazy:** v10 · **main:** 5f3033b

## Zrobione ostatnio

- **Typy planów bez kłamstw** (PR #29, D12): `WorkoutRef` (`{ id, name }`) zamiast pełnego `Workout` tam, gdzie
  serwis i wybór treningu mają tylko id i nazwę; `WeeklyPlanDay.workout: WorkoutRef | null`, mailbox
  `pendingWorkout: WorkoutRef | null`, bez castów `as Workout`/`as WeeklyPlan`. Zachowanie bez zmian (zero zmian
  w SQL i zapisie). Nowe testy: `DayCard` (dzień bez treningu, odpoczynek) i odczyt planu na `createTestDb()`
  (także dzień po usunięciu treningu). Cast w `createWorkout` (metoda zapisu) zostaje — BACKLOG. 257/257 testów.
- **Testy okna „ten tydzień”** (PR #28): `getWorkoutsThisWeek` i `getCompletedWorkoutsThisWeek` na
  `createTestDb()` — wpisy tuż przed i tuż po początku oraz końcu okna, `weekStartsOn` 1, 0 i 6, tygodnie ze
  zmianą czasu w marcu i październiku. Serwis liczy okno poprawnie (także przy niedzielnym starcie — „Niedzielny
  ptaszek” #8 nie odtwarza się w serwisie). 11/11 mutacji wykrytych; mutacja `setUTCHours` w `getWeekStart` wykazała, że
  sam licznik nie widzi okna przesuniętego o godzinę — licznik sprawdzany teraz w dwóch krokach. 250/250 testów.
- **Seed biblioteki ćwiczeń w jednej transakcji** (PR #26, D10): `seedExercises` przez `runInTransaction` zamiast
  272 osobnych commitów — błąd w środku nie zostawia biblioteki w połowie zaktualizowanej, a martwe połączenie
  (FORTIVO-8) powtarza cały seed na nowym, także gdy `finalizeAsync` rzuca inny błąd (uwaga z `/code-review`).
  Nowy `exerciseService.test.ts` (7 testów: idempotencja, własne ćwiczenie z tym samym id, powiązania po
  ponownym seedzie, atomowość wstawiania i aktualizacji, dwa warianty reconnectu); 5/5 mutacji wykrytych.
  229/229 testów.
- **Szkic treningu kopiuje czas i dystans** (PR #25): `workoutStore.addSet` kopiuje z ostatniej serii także
  `duration` i `distance`, jak ekran aktywnego treningu — w kreatorze i edycji kolejna seria ćwiczenia na czas
  albo na dystans nie ma już pustego pola. `test.failing` → `test`, nowy test dla dystansu. 222/222 testy.
- **Odporny odczyt snapshotu `performance_data`** (PR #24): jedna walidacja kształtu (`parsePerformanceSnapshot`,
  do poziomu tablic i obiektów, bez `version`) dla prefillu przy starcie, nakładki w edycji i szczegółów
  historii. Uszkodzony snapshot = brak snapshotu: trening startuje z planu, edycja otwiera plan, wpis
  historii otwiera się bez ćwiczeń; `logger.error` z id wpisu i powodem, bez treści JSON-a. 205 → 221 testów
  (16 nowych, `test.failing` → `test`). Mutacje: bez walidacji kształtu — 15 czerwonych; tylko
  `Array.isArray(exercises)` — 8 czerwonych.
- **Testy reducerów store'ów** (PR #23): `activeWorkoutStore` i `workoutStore` — co najmniej jeden test na każdą
  akcję. Brak mutacji sprawdzany głębokim zamrożeniem danych wejściowych (`__tests__/helpers/deepFreeze.ts`).
  16/17 mutacji wykrytych; jedyna, która przeżyła, jest równoważna. Wyszło, że `addSet` w szkicu gubi czas
  i dystans (BACKLOG, `test.failing`). 205/205 testów.
- **Testy `getWeekStart`** (PR #22): każdy `weekStartsOn` 0–6, granice tygodnia, miesiąca, roku i zmiany
  czasu; `localDateString` — koniec roku i domyślny argument. Suita przypięta do `Europe/Warsaw`
  (`globalSetup`), bo w UTC-owym CI testy czasu lokalnego nie mogły się wywrócić. 174/174 testów.
- **`/zadanie kolejka`** (PR #21): skill bierze najstarsze otwarte issue z etykietą `autopilot`
  z repo zadań; pusta kolejka = „Kolejka pusta”, bez gałęzi. Harmonogram uruchamia `/zadanie kolejka`.
- **Porządki w narzędziach testowych** (PR #20): `jest-expo` w `devDependencies`, `jest` jawnie,
  bez deprecated `@testing-library/jest-native`; `npm run test:coverage` liczy pokrycie tylko
  z `services/`, `database/`, `store/`, `utils/`, `hooks/` (42,4% linii). 151/151 testów.
- **`/zadanie` przez REST GitHuba** (PR #18): `gh api` zamiast `gh pr`/`gh issue` (w chmurze GraphQL
  daje 403), issue z repo zadań, krok 0 pomijany w chmurze (wykrywanej przez `test -L`).
- **Testy atomowości finiszu i zapisu planu** (PR #17): na `createTestDb()` — błąd w środku finiszu
  (trigger `RAISE(ABORT)` albo złe dane) → zero historii i postępu, trening dalej aktywny, ponowna próba
  bez duplikatu; to samo dla dni planu (CHECK, FK). Do tego treść `exercise_progress` (`workout_name`,
  rekordy) i `ServiceError` z polskim komunikatem. 151/151 testów, 9/9 mutacji wykrytych.
- **Testy rdzenia `workoutService` na prawdziwym SQLite** (PR #14): prefill przy aktywacji, niezmienność
  historii, autozapis (UPSERT po stałych ID sprawdzany przez `rowid`, przycinanie, kaskada), nakładka
  w edycji. 16/16 mutacji serwisu wykrytych; 141/141 testów. Przy okazji wyszły dwa błędy z wcześniej
  (uszkodzony snapshot blokuje start treningu albo otwarcie wpisu historii) — BACKLOG.
- **Reguły bazy w `CLAUDE.md`** (PR #13): nowa migracja = test świeżej instalacji + upgrade'u z danymi
  w `__tests__/database/database.test.ts`, starych migracji się nie edytuje; reguła nowych tabel
  (`generateId`, `created_at` + `updated_at`, `SET NULL` między agregatami).
- **Testy runnera migracji** (PR #12): `__tests__/database/database.test.ts` na `createTestDb()` — świeża
  instalacja → v10, idempotencja, atomowość kroku przy błędzie, upgrade v8→v10 z danymi (backfill
  `workout_name`, `ON DELETE SET NULL`). Od teraz każda migracja v11+ wchodzi z takim testem (113/113 testów).
- **Skille po adapterze SQLite** (PR #11): `/test` — testy serwisów domyślnie na `createTestDb()`,
  mock bazy tylko tam, gdzie test nie dotyka SQL; `/start` — SHA ze STATUS to rozjazd tylko, gdy
  commitu nie ma w historii `main` albo po nim weszło więcej niż jedno scalenie PR.
- **Testy na prawdziwym SQLite** (PR #10): adapter `__tests__/helpers/testDb.ts` (`better-sqlite3`
  in-memory), eksport `migrations`/`runMigrations`; `profileService.test.ts` przepisany z mocka na realny
  zapis i odczyt po migracjach (101/101 testów).
- **Ochrona `main` na GitHubie** (ruleset „Ochrona main”): tylko PR, wymagany zielony check `ci`,
  bez wyjątków (także dla właściciela), tylko merge commit.
- **Narzędzia Claude Code** (PR #6–#8): zakazy w `.claude/settings.json` (Bash i PowerShell) —
  bez `eas build/submit/update`, pusha na `main` i force pusha; skill `/zadanie` — jedno zadanie
  od gałęzi do PR, także bez człowieka, nigdy nie merguje; kroki AUTOPILOT mogą dotykać `docs/private/`.
- **CI na GitHub Actions** (PR #4 i #5): `npm ci`, `tsc`, lint, `jest --ci`, grepy antywzorców; badge w README.
- Skill `/test` + `__tests__/database/connection.test.ts` (błędy FORTIVO-8, 99/99 testów).
- Porządki w dokumentacji; decyzje 2026-12-02: wydanie bez Alpha, analityka v0.7 opt-in,
  kopia zapasowa v0.7 na Dysku Google, Wrapped w 2027.
- **0.6.9** — martwe połączenie SQLite (FORTIVO-8): proxy `db`, `reconnect()`, ponowna próba transakcji.

## W toku

—

## Czeka na zewnątrz

- FORTIVO-8 — przyczyna w expo-sqlite / expo-modules-core; issue w Sentry otwarte.

## Następny krok

- M1.17 dalej: D8. Następnie v0.7 (kopia na Dysku Google).
- Link do Sklepu Play w CV, prośba do testerów o opinie, odpowiedzi na opinie.
- Osobna sesja: odświeżenie `ARCHITEKTURA.md` i materiałów `rekrutacja/` (audyt §8).
