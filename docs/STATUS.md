# Status — 2026-12-09

**Wersja:** 0.6.9 (produkcja) · **Migracja bazy:** v10 · **main:** 0ea27b2

## Zrobione ostatnio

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

- **`/zadanie M1.17 krok 4`** — testy runnera migracji na adapterze `testDb` (decyzja 2026-12-03:
  najpierw M1.17 kroki 3–4, potem v0.7).
- M1.17 dalej: pozostałe kroki strategii testów, potem D8/D10/D12. Następnie v0.7 (kopia na Dysku Google).
- Link do Sklepu Play w CV, prośba do testerów o opinie, odpowiedzi na opinie.
- Osobna sesja: odświeżenie `ARCHITEKTURA.md` i materiałów `rekrutacja/` (audyt §8).
