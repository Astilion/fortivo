---
name: test
description: Pisze testy jednostkowe i regresyjne dla Fortivo zgodnie z konwencjami repo (jest + jest-expo + @testing-library/react-native, udawana baza zamiast SQLite). Używaj zawsze, gdy powstaje albo zmienia się test, gdy naprawiamy błąd (najpierw test, który go odtwarza — czerwony, potem poprawka — zielony), gdy zmiana dotyka zapisu danych, serwisów, store'ów, hooków lub ekranów, oraz gdy użytkownik pisze „/test”, „dopisz test”, „pokryj testem”, „test regresyjny” — także jeśli nie mówi wprost o jest.
---

# Testy w Fortivo

## Po co ta kolejność

- **Błąd → najpierw test, który go odtwarza.** Test musi być czerwony *przed* poprawką. To jedyny dowód,
  że naprawdę łapie ten błąd — test napisany po fixie łatwo przechodzi przypadkiem.
- **Zmiana w zapisie danych → test regresyjny jest pierwszym krokiem** (schemat pracy).
- **Nowa czysta logika** (utils, helpery) → test od razu, razem z kodem.

## Gdzie i jak

- `__tests__/` odwzorowuje strukturę repo: `__tests__/services/workoutService.test.ts`,
  `__tests__/app/active-workout.test.tsx`, `__tests__/database/writeLock.test.ts`.
  Jeśli testowany moduł ma już plik testów — dopisz do niego.
- Nazwy testów po angielsku, opisują zachowanie, nie implementację:
  `'a dead connection is replaced and the whole transaction runs once more'`.
- Teksty UI w asercjach po polsku, dokładnie tak, jak w aplikacji.
- Importy zawsze z `@jest/globals` (konwencja typowania w repo):
  `import { describe, test, expect, jest, beforeEach } from '@jest/globals';`

## Wzorce — wybierz pasujący i otwórz wskazany plik, zanim napiszesz swój

### 1. Czysta funkcja (`utils/`, helpery)
Bez mocków: wejście → wynik. Przykład: `__tests__/utils/date.test.ts`.
Przy datach testuj granicę północy — `localDateString()`, nie UTC (DECISIONS 2026-06-15).

### 2. Serwis (`services/`)
Udawana baza z `jest.fn` zamiast SQLite — wzór w `__tests__/services/workoutService.test.ts`:

```ts
const mockDb = {
  getFirstAsync: jest.fn<(...args: any[]) => Promise<any>>(),
  getAllAsync: jest.fn<(...args: any[]) => Promise<any>>(),
  runAsync: jest.fn<(...args: any[]) => Promise<any>>(),
  withTransactionAsync: jest.fn(async (task: () => Promise<void>) => task()),
};
const service = new WorkoutService(mockDb as any);
```

- SQL porównuj po znormalizowanych białych znakach (helper `sqlCalls()` w tym pliku).
- Sprawdzaj to, co ma znaczenie dla danych: kolejność zapisów, UPSERT zamiast DELETE + INSERT,
  zero zapisane jako `0` (`??`, nie `||`), błąd owinięty w `ServiceError` z polskim komunikatem.
- **Granica tego wzorca:** udawana baza nie wykonuje SQL, więc nie sprawdzi constraintów, kaskad FK
  ani migracji. Jeśli test tego wymaga — powiedz to użytkownikowi wprost, zamiast udawać pokrycie
  (BACKLOG D9: testy na prawdziwym SQLite jeszcze nie istnieją).

### 3. Warstwa bazy (`database/`)
Fake'owe połączenia — wzór w `__tests__/database/writeLock.test.ts`. Błąd natywny z Sentry wklejaj
**dosłownie**, z komentarzem `// Verbatim from Sentry FORTIVO-N (wersja)`. Klasyfikatory błędów
(np. `isDeadConnectionError`) działają na treści komunikatu, więc przepisany „z pamięci” tekst
daje fałszywie zielony test.

### 4. Ekran / komponent (`app/`, `components/`)
`@testing-library/react-native` — wzory w `__tests__/app/active-workout.test.tsx`,
`__tests__/app/exercises.test.tsx`, `__tests__/components/DatabaseRecoveryScreen.test.tsx`:

- `jest.mock('@/providers/AppProvider', () => ({ useApp: () => ({ ... }) }))` — tylko serwisy,
  których ekran naprawdę używa,
- mocki `expo-router`, hooków z danymi, `react-native-keyboard-controller`
  (`require('react-native-keyboard-controller/jest')`),
- `SafeAreaProvider` z `initialMetrics={METRICS}`,
- stan Zustanda ustawiaj przez `useXStore.setState(...)` w `beforeEach`,
- elementy szukaj tak, jak widzi je użytkownik: `getByText`, `getByLabelText` (etykiety a11y);
  `testID` tylko, gdy inaczej się nie da.

### Zawsze
- Mock loggera — w testach nie chcemy Sentry ani konsoli, a gdy zachowanie ma zgłosić błąd,
  to właśnie na nim robisz asercję:
  ```ts
  jest.mock('@/utils/logger', () => ({
    logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn(), db: jest.fn() },
  }));
  ```
- Fabryka `jest.mock` jest wynoszona na górę pliku i nie widzi importów — potrzebny moduł weź
  przez `require` z komentarzem eslint, jak w `active-workout.test.tsx`.
- Bez `console.*` (ESLint `no-console: error`). Komentarze tylko „dlaczego” (CLAUDE.md).
- Jeden test = jedno zachowanie. Sprawdzaj skutek (co zapisano, co zobaczył użytkownik, co poszło
  do `logger.error`), nie to, którą wewnętrzną funkcję wywołano.

## Przebieg

1. Zapisz zachowanie jednym zdaniem: „gdy X, to Y”. Przy błędzie z Sentry — dosłowna treść błędu.
2. Wybierz wzorzec (1–4) i przeczytaj wskazany plik.
3. Napisz test. Przy naprawie błędu uruchom go **przed** poprawką:
   ```bash
   npx jest <ścieżka-do-testu>
   ```
   Ma być czerwony z powodu, który odpowiada błędowi — nie przez literówkę, brak importu czy zły mock.
   Pokaż użytkownikowi linię z powodem porażki.
4. Po poprawce ten sam test zielony, potem całość:
   ```bash
   npx tsc --noEmit && npm test && npm run lint
   ```
5. Raport dla użytkownika (pisz jak dla początkującego):
   - **Co sprawdza test** — jedno zdanie „gdy X, to Y”.
   - **Czerwony przed poprawką** — dlaczego padał (albo „nowy kod, bez fazy czerwonej”).
   - **Co by się zepsuło bez niego** — konkretny skutek dla użytkownika aplikacji.
   - **Czego nie pokrywa** — np. prawdziwy SQL, natywny moduł, zachowanie na urządzeniu → to idzie do smoke'u.
