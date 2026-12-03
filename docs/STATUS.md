# Status — 2026-12-02

**Wersja:** 0.6.9 (produkcja) · **Migracja bazy:** v10 · **main:** 023fbf3

## Zrobione ostatnio

- **0.6.9** — martwe połączenie SQLite (FORTIVO-8): proxy `db` z `database/connection.ts`,
  `reconnect()` i jedna ponowna próba całej transakcji w `runInTransaction` (DECISIONS 2026-11-28).
  Bez ochrony zostają odczyty i pojedyncze `runAsync` (BACKLOG, FORTIVO-8).
- **0.6.8** — przejście w tło zatwierdza niezatwierdzone wpisy aktywnego treningu synchronicznie
  (`flushPendingEdits()` przed `forceBlur()`, DECISIONS 2026-11-22).
- Porządki w dokumentacji wg `docs/private/audyt-docs-2026-12.md`; decyzje 2026-12-02: wydanie bez Alpha,
  analityka v0.7 opt-in, kopia zapasowa v0.7 na Dysku Google użytkownika, Wrapped w 2027.
- 0.6.5 (2026-11-04) — pierwsze publiczne wydanie w Sklepie Play (UE + EOG).

## W toku

- Gałąź `docs/cleanup-2026-12` (porządki dokumentacji) — czeka na merge.

## Czeka na zewnątrz

- FORTIVO-8 — przyczyna w expo-sqlite / expo-modules-core; issue w Sentry otwarte.

## Następny krok

- **CI** (M1.17, krok 7): lint + typecheck + testy na każdy push.
- v0.7 — kopia zapasowa na Dysku Google (DECISIONS 2026-12-02).
- Link do Sklepu Play w CV, prośba do testerów o opinie, odpowiedzi na opinie.
- Osobna sesja: odświeżenie `ARCHITEKTURA.md` i materiałów `rekrutacja/` (audyt §8).
- Plansze 04/05 (Home z „0 min") — świadomie bez zmian.
