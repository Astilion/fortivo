# Status — 2026-12-03

**Wersja:** 0.6.9 (produkcja) · **Migracja bazy:** v10 · **main:** 7f9d518

## Zrobione ostatnio

- **CI na GitHub Actions** (`.github/workflows/ci.yml`, PR #4 i #5): na każdy PR i push na `main` —
  `npm ci`, `tsc`, lint, `jest --ci`, grepy antywzorców (`toISOString().split`/`.slice`,
  `withTransactionAsync`, `INSERT OR REPLACE`). Test czerwieni: run padł tylko na kroku antywzorców,
  po revercie zielony. Badge CI w README obok badge'a Google Play.
- Skill `/test` w repo (`.claude/skills/test/SKILL.md`) + `__tests__/database/connection.test.ts`:
  `isDeadConnectionError` na dosłownych błędach FORTIVO-8; mutacja wzorca złapana (99/99 testów).
- Porządki w dokumentacji wg `docs/private/audyt-docs-2026-12.md`; decyzje 2026-12-02: wydanie bez Alpha,
  analityka v0.7 opt-in, kopia zapasowa v0.7 na Dysku Google użytkownika, Wrapped w 2027.
- **0.6.9** — martwe połączenie SQLite (FORTIVO-8): proxy `db`, `reconnect()` i jedna ponowna próba
  całej transakcji w `runInTransaction` (DECISIONS 2026-11-28). Odczyty bez ochrony (BACKLOG).

## W toku

—

## Czeka na zewnątrz

- FORTIVO-8 — przyczyna w expo-sqlite / expo-modules-core; issue w Sentry otwarte.

## Następny krok

- **Decyzja:** v0.7 od razu czy najpierw M1.17 kroki 3–4 (prawdziwy SQLite w testach + testy migracji).
- M1.17 dalej: kroki 0–6 strategii testów (od kroku 0 — porządki w zależnościach jest), potem D8/D10/D12.
- v0.7 — kopia zapasowa na Dysku Google (DECISIONS 2026-12-02).
- Link do Sklepu Play w CV, prośba do testerów o opinie, odpowiedzi na opinie.
- Osobna sesja: odświeżenie `ARCHITEKTURA.md` i materiałów `rekrutacja/` (audyt §8).
- Plansze 04/05 (Home z „0 min") — świadomie bez zmian.
