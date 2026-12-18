# DECISIONS — dziennik decyzji technicznych Fortivo

Dokument **append-only**: nowe decyzje dopisujemy na końcu, starych wpisów nie edytujemy
ani nie usuwamy. Jeśli decyzja zostanie odwrócona — powstaje nowy wpis, który odwołuje się
do poprzedniego.

Treść wpisów pochodzi z uzasadnień zapisanych w `CLAUDE.md`; daty ustalone przez commit
wprowadzający zmianę.

---

## 2026-03-17 — Migracje przez `PRAGMA user_version`, każda w osobnej transakcji

**Kontekst:** Schemat bazy przestał być czymś, co można wywrócić przy każdym większym
release'ie — na urządzeniach są dane, których nikt nie odtworzy. Potrzebny był mechanizm
podnoszenia schematu, który przeżyje przerwany upgrade (kill procesu, brak miejsca, błąd SQL
w środku kroku).

**Decyzja:** Wersjonowanie schematu przez `PRAGMA user_version` + tablica migracji w
`database/database.ts`. Każda migracja idzie w **osobnej transakcji**, a `user_version`
bumpuje się dopiero **po sukcesie danego kroku** — wewnątrz tej samej transakcji co sam krok.
Runner migracji jest jedynym miejscem w kodzie, które wolno wołać `db.withTransactionAsync`
wprost (działa zanim powstanie jakikolwiek serwis; recovery musi być niezależne od stanu
współdzielonego modułu). Niepowodzenie kroku owija się w `DatabaseMigrationError`, co
podnosi ekran recovery.

**Odrzucone:** brak zapisanych alternatyw.

**Dlaczego:** Bump `user_version` po sukcesie kroku daje wznawialność: przerwana migracja
v9 zostawia bazę na v8, a nie w stanie „częściowo v9, oznaczone jako v9". Gdyby wszystkie
kroki szły w jednej wspólnej transakcji, jeden błąd w najnowszej migracji cofałby też
poprawnie wykonane starsze kroki, a diagnostyka sprowadzałaby się do „coś nie przeszło".

---

## 2026-05-20 — Presety jako read-only seed w TypeScript, nie seed do bazy

**Kontekst:** Gotowe treningi (FBW, Góra/Dół, Push/Pull) miały być dostępne od pierwszego
uruchomienia. Naturalnym odruchem było wrzucenie ich do bazy przy starcie, obok seeda 272
ćwiczeń.

**Decyzja:** Presety żyją wyłącznie w `constants/PresetWorkouts.ts` (i
`constants/PresetWeeklyPlans.ts`) jako read-only dane w TS. `presetService.copyPresetWorkoutToUserWorkouts`
robi **niezależną kopię z nowymi ID**, transakcyjnie. `validatePresets` chodzi DEV-only
w `AppProvider` (fire-and-forget). Ponieważ `reps` jest `NOT NULL`, sety time/distance
dostają fallback `1`.

**Odrzucone:** seedowanie presetów do bazy danych.

**Dlaczego:** Preset w bazie stałby się encją, którą użytkownik może zmodyfikować albo
usunąć, a którą kolejny seed musiałby „naprawiać" — czyli dokładnie ten problem, który
`seedExercises` już generował. Kopia z nowymi ID oddziela treść wzorca od treningu
użytkownika: edycja skopiowanego treningu nie zmienia presetu, a zmiana presetu w kolejnej
wersji aplikacji nie rusza tego, co użytkownik już ma u siebie.

---

## 2026-05-24 — True UPSERT (`ON CONFLICT`) zamiast `INSERT OR REPLACE`

**Kontekst:** `seedExercises` chodził przy każdym zimnym starcie i zapisywał ćwiczenia
przez `INSERT OR REPLACE`. Objaw zgłoszony przez użytkownika: „0 ćwiczeń, 0 serii" —
treningi przeżywały restart, ale ich zawartość znikała. Pierwsze podejście
(2026-03-29, `d884c9f`) zamieniło `DELETE + INSERT` na `INSERT OR REPLACE`, co problem
tylko zamaskowało.

**Decyzja:** Wszystkie upserty w warstwie serwisów idą jako
`INSERT ... ON CONFLICT(...) DO UPDATE SET ...`. `INSERT OR REPLACE` jest zakazany przy
tabelach z FK i `ON DELETE CASCADE`. W `seedExercises` dodatkowo `WHERE is_custom = 0`,
żeby seed nie dotykał ćwiczeń użytkownika.

**Odrzucone:** `INSERT OR REPLACE`.

**Dlaczego:** Przy `PRAGMA foreign_keys = ON` `REPLACE` to fizyczne DELETE + INSERT, a jego
wewnętrzny DELETE odpala `ON DELETE CASCADE` na dzieciach. W praktyce reseed ćwiczeń kasował
kaskadowo `workout_exercises` (a przez nie `workout_sets`), `template_exercises`,
`exercise_progress` i `favorite_exercises` przy **każdym** restarcie aplikacji — stąd
treningi bez ćwiczeń. `ON CONFLICT DO UPDATE` aktualizuje wiersz w miejscu: nie ma DELETE,
nie ma kaskady. Ten sam mechanizm zabiłby np. `workout_sets` przy `INSERT OR REPLACE`
na `workout_exercises`.

---

## 2026-05-26 — Active workout: SQLite jako source of truth, store in-memory bez `persist`

**Kontekst:** Trwający trening był stanem, który użytkownik buduje przez 60–90 minut,
przełączając się między ekranami i aplikacjami. Kill procesu przez system (albo agresywny
menedżer pamięci producenta) kasował całą sesję.

**Decyzja:** `activeWorkoutStore` jest **in-memory, bez `persist`**; źródłem prawdy jest
SQLite. Store hydratuje się z bazy (`started_at`) przy boocie i przy mount. Zapis idzie
przez `useActiveWorkoutAutosave` — debounce 500 ms + flush na unmount — inkrementalnie,
metodą UPSERT po **stabilnych ID** z diff-prune przez `deleteRowsNotIn`. Sesja starsza niż
`ACTIVE_WORKOUT_TIMEOUT_MS` (12 h) jest czyszczona cicho przy starcie. Okno 500 ms debounce'u
to **świadomie zaakceptowana** strata przy killu procesu — potwierdzona testem restore'u
z Auto Backup; nie tykać.

**Odrzucone:** `persist` na store (AsyncStorage jako nośnik stanu domenowego);
DELETE + reinsert zamiast UPSERT z diff-prune.

**Dlaczego:** Dwa równoległe źródła prawdy (AsyncStorage z `persist` i SQLite) rozjeżdżają
się przy każdym błędzie zapisu, a rozjazd wychodzi dopiero po restarcie — czyli w najgorszym
momencie. DELETE + reinsert nadaje wierszom nowe ID przy każdym zapisie, co niszczy tożsamość
wiersza: przy autosave co 500 ms oznacza to bezustanną rotację kluczy, a docelowo brak
podstawy pod jakikolwiek sync.

---

## 2026-06-05 — Historia treningu jako immutable snapshot `performance_data`

**Kontekst:** Szczegóły ukończonego treningu były renderowane z **żywych** `workout_sets`.
Edycja treningu po fakcie (albo kolejna sesja tego samego treningu) zmieniała wstecz to,
co użytkownik widział w historii — wpis z zeszłego miesiąca pokazywał ciężary z dzisiaj.

**Decyzja:** Finisz treningu serializuje wykonane serie do
`workout_history.performance_data` (JSON, migracja v8). Szczegóły historii czytają snapshot
per-wpis, nie żywe `workout_sets` (dla wpisów sprzed v8 zostaje legacy fallback). Na tym
samym snapshocie stoi smart prefill (helper `getLatestPerformanceSnapshot`, bierze
**najnowszy sfinalizowany** snapshot): w aktywnym treningu `seedActualsFromLastSession`
seeduje `actual_*` przy aktywacji i resetuje `completed = 0` (discard-proof), a w
edycji treningu 5 pól numerycznych jest nakładanych na wartości **planowane** przy load —
ścieżka save pozostaje nietknięta, dzięki czemu plan śledzi progresję.

**Odrzucone:** brak zapisanych alternatyw.

**Dlaczego:** Historia jest zapisem tego, co się faktycznie wydarzyło — musi być
niezmienna, inaczej traci całą wartość jako dziennik. Snapshot rozcina zależność między
„szablonem treningu, który wolno edytować" a „zapisem sesji, którego edytować nie wolno",
i przy okazji daje prefill za darmo: to, co pokazujemy w historii, jest dokładnie tym,
z czego chcemy zaproponować kolejne obciążenie.

---

## 2026-06-05 — Snapshot `performance_data` ma `version: 1`, którego odczyt nie sprawdza

**Kontekst:** Snapshot jest zserializowanym JSON-em zapisanym na stałe w bazie użytkownika.
Każda przyszła zmiana jego kształtu spotka się ze starymi wpisami, których nikt nie
zmigruje w locie.

**Decyzja:** Snapshot niesie pole `version: 1`. Świadomie **nie ma** dziś branchowania po
wersji przy odczycie — czytniki zakładają v1. Konsekwencja zapisana jako reguła:
**każda zmiana kształtu snapshotu = bump `version` + branch w deserializacji**.

**Odrzucone:** brak zapisanych alternatyw.

**Dlaczego:** Pole wersji kosztuje jeden klucz w JSON-ie dziś, a bez niego przyszła zmiana
kształtu nie miałaby się o co zaczepić — trzeba by zgadywać wersję po obecności pól.
Brak sprawdzania wersji przy odczycie jest przyznanym długiem, nie przeoczeniem: dopóki
istnieje jedna wersja, branch byłby martwym kodem, ale pierwsza zmiana kształtu musi
dodać go razem z bumpem, inaczej stare wpisy zaczną się cicho deserializować jako nowy
format.

---

## 2026-06-07 — Rebuild tabeli w migracji: `PRAGMA foreign_keys = OFF` poza transakcją

**Kontekst:** Migracja v9 odcinała historię od treningu: FK `ON DELETE SET NULL` +
denormalizowana kolumna `workout_name`. SQLite nie pozwala zmienić definicji FK przez
`ALTER TABLE`, więc jedyną drogą był rebuild tabeli (nowa tabela → kopia danych →
`DROP` starej → `RENAME`).

**Decyzja:** Rebuild przez nową tabelę + kopia + `DROP` + `RENAME` jest dopuszczalny tylko
dopóki **nikt do tabeli nie referuje** — tak było w v9 (`workout_history` nie ma dzieci).
Przy rebuildzie tabeli, która ma dzieci (np. `workouts`), obowiązkowo `PRAGMA foreign_keys = OFF`
**poza transakcją** na czas rebuildu, plus `PRAGMA foreign_key_check` na końcu.

**Odrzucone:** brak zapisanych alternatyw.

**Dlaczego:** `DROP TABLE` na tabeli, do której prowadzą FK z włączonym `foreign_keys = ON`,
albo wywali migrację, albo — przy `ON DELETE CASCADE` — zabierze ze sobą dzieci. Wyłączenie
FK musi iść **poza** transakcją, bo `PRAGMA foreign_keys` jest no-opem wewnątrz aktywnej
transakcji. `foreign_key_check` na końcu jest jedynym dowodem, że po `RENAME` referencje
faktycznie wskazują na nową tabelę, a nie zostały osierocone w czasie, gdy egzekwowanie
było wyłączone.

---

## 2026-06-09 — `??` zamiast `||` na polach liczbowych

**Kontekst:** Zapis serii używał `||` do podstawiania wartości domyślnych. Użytkownik,
który świadomie wpisał `0` (np. 0 kg przy ćwiczeniu z masą własną albo 0 powtórzeń
w nieudanej serii), tracił tę wartość.

**Decyzja:** Na polach liczbowych używamy `??`, nigdy `||`.

**Odrzucone:** `||`.

**Dlaczego:** `0` jest w JS falsy, więc `||` zamienia uczciwie zalogowane zero na wartość
domyślną albo NULL. W dzienniku treningowym `0` i „nie podano" to dwie różne informacje —
i to ta pierwsza jest częściej prawdziwa.

---

## 2026-06-10 — Eksport JSON bez importu

**Kontekst:** Aplikacja jest offline-first i bez kont: wszystkie dane leżą wyłącznie na
telefonie. Użytkownicy potrzebowali sposobu, żeby je z siebie wydostać.

**Decyzja:** `exportService.exportAllData()` buduje kopertę
`{schemaVersion, appVersion, exportedAt, tables}`, zapisuje plik w `Paths.cache` i oddaje
go przez `Sharing.shareAsync`. Ćwiczenia trafiają do eksportu tylko z `is_custom = 1`
(seed jest odtwarzalny). **Importu nie ma.**

**Odrzucone:** brak zapisanych alternatyw.

**Dlaczego:** Eksport bez importu jest ścieżką wyjścia z aplikacji i materiałem do wglądu
we własne dane, ale **nie jest backupem** — nie ma czym go przywrócić. Ma to bezpośrednią
konsekwencję dla recovery: reset bazy z `DatabaseRecoveryScreen` kasuje wszystko
nieodwracalnie, a wyeksportowany plik tego nie cofnie. Dlatego import/restore stoi wysoko
na roadmapie zaraz po becie. `schemaVersion` w kopercie jest zapisany właśnie po to, żeby
przyszły import miał po czym walidować plik.

---

## 2026-06-15 — `localDateString()` zamiast `toISOString().split('T')[0]`

**Kontekst:** Wpisy wagi (`weight-tracking.tsx`) i pomiarów ciała (`body-measurements.tsx`)
brały datę przez `new Date().toISOString().split('T')[0]`. Wpis dodany w Polsce o 00:30
lądował pod **wczorajszą** datą.

**Decyzja:** Datę lokalną bierzemy z helpera `localDateString()` w `utils/date.ts`.
`toISOString().split('T')[0]` jest zakazane w kodzie aplikacji; antywzorzec pilnowany
gretem: `grep -rn "toISOString().split" app/ services/`.

**Odrzucone:** `new Date().toISOString().split('T')[0]`.

**Dlaczego:** `toISOString()` zwraca czas UTC. W Polsce (UTC+1/+2) wszystko między północą
a 1:00 (latem 2:00) ma po konwersji jeszcze poprzednią datę. W dzienniku, w którym wpisy są
kluczowane po dniu, oznacza to ważenie się wieczorem i zobaczenie wyniku pod wczorajszą
datą — albo dwa wpisy „z tego samego dnia" rozjechane na dwa dni.

---

## 2026-06-17 — Kaskady FK pokazywane użytkownikowi przed usunięciem

**Kontekst:** Usunięcie własnego ćwiczenia wyglądało w UI jak lokalna, niegroźna operacja
(„usuwam pozycję z listy ćwiczeń"), a w bazie odpalało kaskadę po wszystkich treningach
i całej historii progresu.

**Decyzja:** Confirm przy usuwaniu ćwiczenia **liczy skutek** i pokazuje go użytkownikowi:
`exerciseService.countWorkoutsUsingExercise(id)` przed `confirmAction`. Reguła ogólna:
przy każdej nowej destrukcyjnej akcji sprawdzamy mapę kaskad w
`docs/private/fable-review/audyt-techniczny.md` §5.4.

**Odrzucone:** brak zapisanych alternatyw.

**Dlaczego:** Usunięcie własnego ćwiczenia kasuje je ze **wszystkich** treningów (razem
z ich seriami) i czyści cały `exercise_progress`. Skala tego skutku jest w UI całkowicie
niewidoczna — użytkownik nie ma jak zgadnąć, że klikając „usuń" przy jednej pozycji traci
historię progresu z kilku miesięcy. Skoro operacja jest nieodwracalna, jedyną uczciwą
obroną jest podanie liczby przed potwierdzeniem.

---

## 2026-06-29 — Guardraile Sentry: `sendDefaultPii`, `beforeBreadcrumb`, `beforeSend`, limit zdarzeń

**Kontekst:** Sentry jest **jedynym kanałem wychodzącym w całej aplikacji** — apka nie ma
backendu, kont ani analityki. Wszystko, co wypłynie z urządzenia, wypłynie tędy. Dane
są w dodatku wrażliwe (waga, pomiary ciała, historia treningów).

**Decyzja:** Zestaw guardraili, których nie wolno usuwać: `sendDefaultPii: false` jawnie ·
`beforeBreadcrumb` odsiewający parametry nawigacji i kategorię `console` · `beforeSend`
robiący `delete event.user` i egzekwujący twardy limit `MAX_EVENTS_PER_SESSION = 25`
(limit dodany 2026-08-11 wraz z opt-outem) · `no-console: error` w ESLint jako drugi zamek ·
serwerowa reguła scrubbingu `$user.geo.**`. Osobno zapisane: zmiana konfiguracji Sentry
pociąga za sobą politykę prywatności i formularz Data Safety w Play Console — to nie jest
zmiana wyłącznie techniczna.

**Odrzucone:** brak zapisanych alternatyw.

**Dlaczego:** Domyślna konfiguracja SDK zbiera więcej, niż projekt potrzebuje: breadcrumbs
z parametrów nawigacji potrafią wyciągnąć ID i nazwy encji, a przechwycone `console`
przenosi do Sentry dowolną treść, którą ktoś kiedyś zalogował. Limit 25 zdarzeń na sesję
chroni quotę przed pętlą crashów u pojedynczego testera. `no-console` w ESLint jest drugim
zamkiem do tych samych drzwi: `beforeBreadcrumb` odsiewa to, co już powstało, a lint nie
pozwala temu powstać.

---

## 2026-07-22 — `android.allowBackup: true` jako świadoma decyzja

**Kontekst:** Android Auto Backup jest domyślnie włączony. Przy aplikacji bez kont i bez
chmury to jedyny mechanizm, dzięki któremu dane wracają po reinstalacji albo zmianie
telefonu — ale oznacza też, że baza z danymi zdrowotnymi trafia do kopii Google.

**Decyzja:** `android.allowBackup: true` wpisane **jawnie** w `app.json` jako decyzja,
nie jako domyślna wartość, i opisane w polityce prywatności.

**Odrzucone:** brak zapisanych alternatyw.

**Dlaczego:** To jedyna ciągłość danych w produkcie bez kont — wyłączenie backupu oznaczałoby,
że reinstalacja aplikacji kasuje historię treningów bezpowrotnie. Jawny wpis w `app.json`
ma wartość dokumentacyjną: czyta się jako decyzja, więc nikt nie „posprząta" go przy
okazji. Zakres jest ograniczony sam z siebie — restore dzieje się **wyłącznie w momencie
instalacji** i tylko przy zgodnym kluczu podpisu.

---

## 2026-08-08 — Orkiestracja wieloetapowa należy do serwisu, nie do ekranu

**Kontekst:** Finisz treningu był czterema nieatomowymi wywołaniami składanymi z poziomu
ekranu; zapis planu tygodniowego — DELETE dni + sekwencyjne INSERT-y sterowane z
`create-weekly-plan.tsx`. Błąd w środku i ponowny klik „Zakończ" dawał **duplikat w
historii**; przerwana edycja planu zostawiała **plan bez żadnych dni**.

**Decyzja:** Ekran woła **jedną** metodę serwisu: `workoutService.finishWorkout(...)`
(snapshot + historia + progres + clear w jednej transakcji),
`weeklyPlanService.savePlanWithDays(...)` (update + replace dni w jednej transakcji).
Transakcja jest obowiązkowa dla każdego zapisu wielostanowego. Nowy wieloetapowy zapis
rozbity na kilka wywołań z ekranu = regresja D1/D2.

**Odrzucone:** składanie kroków z poziomu ekranu (stan sprzed zmiany).

**Dlaczego:** Ekran nie ma jak zapewnić atomowości — między jego kolejnymi `await` mieści
się nawigacja, unmount, kill procesu i drugi klik użytkownika. Dopiero granica transakcji
w serwisie sprawia, że retry po błędzie jest bezpieczny: albo wszystkie cztery kroki
finiszu, albo żaden. Przy okazji orkiestracja znika z komponentu, który nie powinien
wiedzieć nic o kolejności zapisów.

---

## 2026-08-08 — Sekwencyjne `for...of` zamiast `Promise.all` przy zapisach SQLite

**Kontekst:** Zapis wielu wierszy (dni planu, ćwiczenia, serie) był puszczany przez
`Promise.all`, w odruchu „równolegle będzie szybciej".

**Decyzja:** Zapisy do SQLite idą sekwencyjnie, przez `for...of`.

**Odrzucone:** `Promise.all`.

**Dlaczego:** Aplikacja ma jedno połączenie do bazy, więc i tak serializuje operacje —
`Promise.all` nic nie przyspiesza. Daje za to nieprzewidywalną kolejność błędów: przy
awarii nie wiadomo, który zapis przeszedł jako pierwszy i co dokładnie zostało w bazie,
a odrzucona obietnica nie zatrzymuje pozostałych.

---

## 2026-08-08 — Brak transakcji zagnieżdżonych w expo-sqlite → wzorzec `_...InTx`

**Kontekst:** Domknięcie finiszu treningu w jednej transakcji wymagało wywołania metod,
które **same** były już opakowane we własną transakcję (zapis snapshotu, zapis progresu).

**Decyzja:** Metody, które mają być składane w większą transakcję, wydzielamy jako
wewnętrzne `_...InTx` — bez własnego wrappera transakcyjnego. Publiczna metoda z transakcją
i wewnętrzna `_...InTx` bez niej istnieją obok siebie.

**Odrzucone:** brak zapisanych alternatyw.

**Dlaczego:** expo-sqlite nie wspiera transakcji zagnieżdżonych — `BEGIN` w `BEGIN` rzuca.
Bez rozdzielenia na wariant „z transakcją" i „w cudzej transakcji" jedyną drogą byłoby
duplikowanie SQL-a w dwóch miejscach albo warunkowy wrapper sterowany flagą — jedno i
drugie kończy się rozjazdem przy pierwszej zmianie zapytania.

---

## 2026-08-08 — `runInTransaction` z `database/writeLock.ts` zamiast `db.withTransactionAsync`

**Kontekst:** Autosave aktywnego treningu (co 500 ms) i `finishWorkout` potrafiły trafić
na siebie na jednym, współdzielonym połączeniu. Objaw: cicha utrata danych finiszu przy
**fałszywym toaście sukcesu** — użytkownik widział „zapisano", a wpis nie istniał.

**Decyzja:** Każda transakcja w warstwie serwisów idzie przez `runInTransaction` z
`database/writeLock.ts`, który serializuje wszystkie transakcje w jednym łańcuchu obietnic —
tak, że w danym momencie w locie jest tylko jedno `BEGIN..COMMIT`. `db.withTransactionAsync`
nie wolno wołać wprost **nigdzie** poza runnerem migracji (ten działa, zanim powstanie
jakikolwiek serwis; recovery musi być niezależne od stanu współdzielonego modułu).
Antywzorzec pilnowany gretem: `grep -rn "withTransactionAsync" services/ hooks/ app/`.

**Odrzucone:** `db.withTransactionAsync` wołane bezpośrednio z serwisów.

**Dlaczego:** `withTransactionAsync` w expo-sqlite **nie jest wyłączna**, a jej `catch`
wykonuje bezimienny `ROLLBACK` na jedynym, współdzielonym połączeniu. Bezimienny `ROLLBACK`
nie wie, czyją transakcję cofa — potrafi wycofać **cudzą** otwartą transakcję. W praktyce:
błąd w autosavie wycofywał trwający finisz treningu, ścieżka finiszu nie widziała żadnego
wyjątku i pokazywała toast sukcesu, a dane nie były zapisane. To najgorszy możliwy tryb
awarii — cicha utrata danych z pozytywnym potwierdzeniem.

---

## 2026-08-11 — `Sentry.init` warunkowy zamiast `enabled: false`

**Kontekst:** Do bety wchodził przełącznik „wysyłaj raporty błędów" w profilu. Oczywistą
implementacją opt-outu wyglądało przekazanie `enabled: false` do `Sentry.init`.

**Decyzja:** `app/_layout.tsx` woła `bootstrapCrashReporting()`, który dopiero **po**
odczycie flagi opt-out decyduje, czy w ogóle wywołać `Sentry.init`. Przy wyłączonych
raportach klient **nie powstaje w ogóle**. Konsekwencja obowiązująca na stałe: **każde**
nowe wywołanie API Sentry musi być odporne na brak klienta — wolno używać wyłącznie metod
z twardym guardem (`captureException`, `captureMessage`, `getClient()?.`), nigdy nie
zakładamy, że klient istnieje.

**Odrzucone:** `enabled: false` w opcjach `Sentry.init`.

**Dlaczego:** `enabled: false` nie zatrzymuje zbierania danych. `initAndBind`
(`@sentry/core`) **nie sprawdza `options.enabled`**, a `init()` klienta React Native
bezwarunkowo woła `_initNativeSdk()` — jego guard patrzy tylko na `enableNative`,
`autoInitializeNativeSdk` i `dsn`. Efekt: natywne handlery crashy zainstalowałyby się mimo
„wyłączonego" Sentry, a użytkownik, który kliknął opt-out, nadal wysyłałby raporty.
Pominięcie `init` to jedyny wariant, w którym opt-out faktycznie działa.

---

## 2026-08-11 — AsyncStorage dla `crashReportingEnabled` jako wyjątek od reguły

**Kontekst:** W projekcie obowiązuje zasada: AsyncStorage tylko na flagi UI (np. onboarding),
**nigdy** na dane domenowe — te idą do SQLite. Flaga opt-outu crash reportingu jest
ustawieniem użytkownika, więc naturalnym miejscem byłaby tabela `user_settings`.

**Decyzja:** `crashReportingEnabled` mieszka w AsyncStorage (`utils/crashReporting.ts`) —
jako jawny, jedyny wyjątek od tej reguły.

**Odrzucone:** przechowywanie flagi w tabeli `user_settings`.

**Dlaczego:** Flaga musi być czytelna **przed** inicjalizacją bazy — decyzja o wywołaniu
`Sentry.init` zapada na starcie aplikacji, zanim SQLite w ogóle wstanie. Musi też
**przeżyć reset bazy** przez `DatabaseRecoveryScreen`: gdyby siedziała w `user_settings`,
reset po cichu przywróciłby raportowanie komuś, kto je świadomie wyłączył — i to
w momencie awarii, czyli dokładnie wtedy, gdy poleci najwięcej zdarzeń.

---

## 2026-08-31 — Crash reporting przechodzi z opt-outu na opt-in

**Kontekst:** Model opt-out (`value !== 'false'`) znaczył, że tester, który nigdy nie
dotknął przełącznika w profilu, wysyłał raporty bez świadomej zgody. Sentry jest jedynym
kanałem wychodzącym w całej aplikacji, a dane są wrażliwe.

**Decyzja:** Domyślną wartością jest `false` — raportowanie startuje wyłącznie po jawnej
zgodzie. Zgoda zbierana slajdem w onboardingu; „Pomiń" na wcześniejszych slajdach przewija
do slajdu zgody zamiast kończyć onboarding (wymuszamy **zadanie pytania, nie odpowiedź**),
a na samym slajdzie zgody przycisku „Pomiń" nie ma — stoją tam dwa równorzędne przyciski.
Brak odpowiedzi = brak zgody = raportowanie wyłączone; sprzętowy „wstecz" nadal kończy
onboarding i zostawia flagę nieustawioną. Zgoda działa dopiero od kolejnego startu
aplikacji, bo `bootstrapCrashReporting()` biegnie raz przy module load `app/_layout.tsx` —
tak samo jak przełącznik w profilu.

Kształt samej flagi w AsyncStorage **nie zmienia się** — zostaje proste `'true'`/`'false'`.
Metadane zgody (`{ value, at, policyVersion, source }`) idą do osobnego klucza
`crashReportingConsentMeta`, zapisywanego fire-and-forget po udanym zapisie flagi.
`policyVersion` bierze się z `PRIVACY_POLICY_VERSION` w `constants/Links.ts`, która musi
być równa dacie w nagłówku dokumentu stojącego pod `PRIVACY_POLICY_URL`.

**Odrzucone:** re-init Sentry w trakcie sesji zaraz po zgodzie (pierwsza sesja nie
raportuje — świadomy koszt); trzymanie metadanych w tej samej wartości co flaga.

**Dlaczego:** Domyślna zgoda jest złym defaultem wobec Play Data Safety, a fail-safe musi
iść w stronę „nie wysyłamy" — dlatego również fallback w `catch` przy nieczytelnej fladze
zwraca `false`. Flaga leci w ścieżce bootu, przed inicjalizacją bazy, więc nie wolno jej
urosnąć do JSON-a wymagającego parsowania; metadane są audytem, nie stanem, i ich
wywrócony zapis nie może zrollbackować zgody, która już się zapisała.

**Konsekwencja Auto Backup:** flaga i `crashReportingConsentMeta` siedzą w AsyncStorage,
a `android.allowBackup: true`, więc wracają z kopii zapasowej razem z flagą onboardingu.
Użytkownik przywracający backup na nowym telefonie ma raportowanie włączone i **nie zobaczy
ekranu zgody ponownie**. To jest poprawne — zgoda udzielona raz trwa — ale zapisane tutaj,
bo przy następnej zmianie polityki prywatności ktoś o to zapyta.

---

## 2026-08-31 — Korekta guardraili Sentry: `__DEV__`, transakcje, breadcrumbs

**Kontekst:** Przegląd konfiguracji przed betą pokazał trzy luki. Wpis z 2026-06-29
deklarował `beforeBreadcrumb` „odsiewający parametry nawigacji" — filtra o tym działaniu
w kodzie **nie było**, hook odrzucał wyłącznie kategorię `console`. Osobno:
`tracesSampleRate = 0.1` wysyłał transakcje, których `beforeSend` w ogóle nie widzi, oraz
`Sentry.init` biegł też w developmencie.

**Decyzja:** `bootstrapCrashReporting()` wychodzi wcześniej przy `__DEV__`.
`beforeSendTransaction` robi `delete event.user` i egzekwuje własny budżet
`MAX_TRANSACTIONS_PER_SESSION = 10`. `beforeBreadcrumb` poza kategorią `console`
sanitizuje `touch` (`message` i `data` na `undefined`) oraz `navigation` (`from`/`to`
obcięte do ścieżki, bez query stringa). Ten wpis **prostuje 2026-06-29** w części
o filtrze parametrów nawigacji.

**Odrzucone:** wspólny licznik zdarzeń i transakcji.

**Dlaczego:** `beforeSend` nie jest wołany dla transakcji, więc bez `beforeSendTransaction`
próbka tracingu omijała jednocześnie scrubbing i budżet. Osobny licznik jest po to, żeby
transakcje nie zjadły budżetu błędów — to raporty o awariach są tym, po co Sentry tu stoi.
Trasy niosą ID encji w query stringu (`/workout-details?id=…`), a `TouchEventBoundary`
wkłada w `message` nazwy komponentów i etykiety a11y, czyli w tej aplikacji nazwy ćwiczeń.
Deklaracja w dzienniku decyzji bez pokrycia w kodzie jest gorsza niż jej brak — dlatego
korekta idzie osobnym wpisem, a nie cichą poprawką starego.

---

## 2026-08-31 — `android.blockedPermissions` na obu uprawnieniach STORAGE

**Kontekst:** Scalony manifest zawierał `READ_EXTERNAL_STORAGE` i `WRITE_EXTERNAL_STORAGE`
wstrzyknięte przez zależności, mimo że aplikacja z nich nie korzysta — eksport zapisuje
plik w `Paths.cache` i oddaje go przez SAF (`Sharing.shareAsync`).

**Decyzja:** Oba uprawnienia jawnie zablokowane w `android.blockedPermissions` w `app.json`.
Zweryfikowane `expo config --type introspect` — oba wchodzą do manifestu z
`tools:node="remove"`.

**Odrzucone:** brak zapisanych alternatyw.

**Dlaczego:** Nieużywane uprawnienia do pamięci masowej trzeba zadeklarować w formularzu
Data Safety i tłumaczyć w listingu, a użytkownikowi czytającemu listę uprawnień wyglądają
jak dostęp do jego plików. Blokada usuwa je u źródła, zamiast opisywać coś, czego kod
nigdy nie wywołuje.

---

## 2026-09-02 — `SYSTEM_ALERT_WINDOW` i `VIBRATE` zablokowane; weryfikacja uprawnień przenosi się na wygenerowany manifest

**Kontekst:** Weryfikacja punktu 7 polityki prywatności przeszła po raz pierwszy przez
`expo prebuild` i grep po `AndroidManifest.xml`. Scalony manifest zawierał dwa uprawnienia
spoza `app.json`: `SYSTEM_ALERT_WINDOW` (wkład manifestu zależności) i `VIBRATE` (szablon
Expo/biblioteki). Grep po `Haptics`, `Vibration` i `expo-haptics` w `app/ components/ hooks/
services/ store/` nie zwraca nic — `VIBRATE` jest martwe. Metoda z wpisu (c) z 2026-08-31
(`expo config --type introspect`) obu nie pokazywała.

**Decyzja:** Oba dopisane do `android.blockedPermissions`; manifest po ponownym prebuildzie
ma `INTERNET` bez atrybutów i cztery pozostałe z `tools:node="remove"`. Procedura weryfikacji
uprawnień przechodzi na **wygenerowany manifest** (`expo prebuild --platform android
--no-install` + grep, potem skasowanie `android/`) i w tej formie stoi w checkliście buildowej.
`VIBRATE` ma odnotowany w `BACKLOG.md` warunek odblokowania: `expo-notifications` z M2.1.

**Odrzucone:** utrzymanie `expo config --type introspect` jako metody weryfikacji.

**Dlaczego:** Introspekcja raportuje tablicę `android.permissions` z configu, a nie wkład
manifestów bibliotek i szablonu — czyli dokładnie tę część, która wnosi uprawnienia bez wiedzy
autora. Weryfikacja czegoś, co idzie do Play, musi patrzeć na artefakt, który tam trafia.
Ten wpis **uzupełnia wpis (c) z 2026-08-31** (`android.blockedPermissions` na obu uprawnieniach
STORAGE): tamta decyzja pozostaje w mocy, zmienia się wyłącznie metoda weryfikacji i lista
zablokowanych uprawnień. Idzie osobno, bo dziennik jest append-only — poprawka w starym wpisie
ukryłaby fakt, że przez jeden cykl weryfikacja opierała się na niepełnym źródle.

---

## 2026-09-04 — Natywne breadcrumby Androida: scrubbing serwerowy plus `stripVpnFlag` w kliencie

**Kontekst:** Smoke opt-in na fizycznym urządzeniu pokazał w żywych zdarzeniach Sentry
breadcrumby kategorii `network.event`, `device.event` i `app.lifecycle`, których aplikacja
nigdzie nie tworzy. Dokłada je natywny SDK Androida, a te breadcrumby **nie przechodzą przez
`beforeBreadcrumb`** w warstwie JS — hook widzi wyłącznie to, co powstało po stronie
JavaScriptu. Niosły siłę sygnału, przepustowość pobierania i wysyłania oraz `vpn_active`.

**Decyzja:** Guardrail dwuwarstwowy. Po stronie serwera: reguły Advanced Data Scrubbing
w projekcie Sentry na `$breadcrumb.data.signal_strength`, `download_bandwidth`,
`upload_bandwidth` i `vpn_active`. Po stronie klienta: helper `stripVpnFlag` w `app/_layout.tsx`,
wołany z `beforeSend` **i** `beforeSendTransaction`, kasujący `vpn_active` z breadcrumbów
`network.event` w gotowym evencie. Wpis rozszerza serwerową regułę `$user.geo.**`
z 2026-06-29 — konfiguracja projektu Sentry jest częścią guardraili, nie kosmetyką, i podlega
tej samej zasadzie „nie usuwać bez decyzji" co hooki w kodzie.

**Odrzucone:** oparcie się wyłącznie na regułach serwerowych — kasują trzy pola liczbowe, ale
boolean `vpn_active` zostaje nietknięty. Oparcie się wyłącznie na kliencie — natywne
breadcrumby omijają `beforeBreadcrumb`, więc pola liczbowe jechałyby aż do serwera, gdzie
i tak muszą je złapać reguły.

**Dlaczego:** Stan VPN, siła sygnału i przepustowość nie pomagają zdiagnozować żadnej awarii
tej aplikacji, a razem opisują sytuację użytkownika w sposób, na który nikt się nie pisał
klikając „zgadzam się" na raporty błędów. Żadna z warstw nie wystarcza sama: serwerowa nie
rusza boolean, kliencka nie widzi natywnych breadcrumbów w momencie ich powstania. Wniosek
ogólniejszy, ważny przy każdej przyszłej zmianie konfiguracji: **audyt guardraili robiony
wyłącznie przez lekturę kodu JS jest niepełny** — trzeba obejrzeć zawartość faktycznie
wysłanego zdarzenia.

---

## 2026-09-24 — Wygaśnięcie aktywnego treningu zapisuje odhaczone serie

**Kontekst:** Wpis z 2026-05-26 ustalił, że sesja starsza niż `ACTIVE_WORKOUT_TIMEOUT_MS` (12 h)
jest czyszczona cicho przy starcie. Audyt bety pokazał, że kod nie odróżnia sesji porzuconej od
takiej, w której użytkownik zrobił cały trening i zapomniał kliknąć „Zakończ”: w obu przypadkach
odhaczone serie znikały bez śladu w historii.

**Decyzja:** Ten wpis **doprecyzowuje 2026-05-26**. Wygasła sesja bez żadnej odhaczonej serii
jest czyszczona jak dotąd. Sesja z co najmniej jedną odhaczoną serią trafia do historii jedną
transakcją (`workoutService.resolveStaleActiveWorkout`, złożone z tych samych `_...InTx` co
`finishWorkout`). Wpis w historii i progres dostają datę `started_at`, a czas trwania zapisuje
się jako sentinel `-1` (`UNKNOWN_DURATION`), bo `workout_history.actual_duration` ma `NOT NULL`.
Serwis mapuje `-1` na `null`, UI pokazuje „Czas nieznany”, eksport JSON niesie surowe `-1`.
Każdy nowy odczyt `workout_history.actual_duration` (suma, średnia, sortowanie) musi pomijać
wartości `< 0`. Stan po archiwizacji jest identyczny ze stanem po `finishWorkout`, bo obie
ścieżki kończą się wspólnym `_deactivateWorkoutInTx`. Błąd zamykania sesji przy boocie jest
łapany lokalnie i nie blokuje startu — store zostaje zhydratowany, więc FAB prowadzi do ponownej
próby.

**Odrzucone:** migracja `actual_duration` na `NULL` w hotfixie (wymaga rebuildu tabeli);
czas trwania liczony od `started_at` (dałby 12+ godzin); data wpisu „teraz” (przesunęłaby
trening na następny dzień w statystykach i planie tygodnia).

**Dlaczego:** Odhaczona seria to jawna deklaracja użytkownika, że ją wykonał — skasowanie jej
jest utratą danych, a nie sprzątaniem. Sesja bez odhaczeń nie niesie niczego, co warto zapisać,
więc tam dotychczasowe zachowanie zostaje. Sentinel zamiast migracji, bo hotfix w trakcie bety
nie powinien przebudowywać tabeli historii.

---

## 2026-09-24 — Obsłużone błędy trafiają do Sentry przez `logger.error`

**Kontekst:** Audyt bety pokazał, że w buildzie release do Sentry docierały wyłącznie nieobsłużone
crashe i dwa jawne `captureException` przy boocie. `logger.error` był w release no-opem, więc
nieudany finisz treningu czy pętla błędów autosave'u kończyły się toastem i zerem sygnału.
Osobno: błędy renderu łapane przez `ErrorBoundary` expo-routera idą w React Native przez
`onCaughtError`, którego globalny handler Sentry nie widzi.

**Decyzja:** `logger.error` w release woła `Sentry.captureException(error)` z tagiem
`logger_message` (albo `captureMessage(message)`, gdy drugi argument nie jest `Error` — samego
obiektu nie wysyła). Deduplikacja raz na sesję po kluczu `message|error.message`. W DEV logger
nie woła Sentry. `app/_layout.tsx` eksportuje własny `ErrorBoundary`, który raportuje błąd i
renderuje boundary expo-routera. Oba wywołania są bezpieczne bez klienta, więc model opt-in się
nie zmienia. Reguła na przyszłość: komunikat i błąd przekazane do `logger.error` nie mogą
zawierać danych użytkownika.

**Odrzucone:** deduplikacja po samym `message` (zlewa różne przyczyny zgłaszane tym samym
komunikatem z różnych miejsc); celowane `captureException` tylko w kilku catch'ach (każdy nowy
ekran musiałby o tym pamiętać).

**Dlaczego:** Beta ma mierzyć, czy działa zapis treningu — a jego awarie były obsługiwane, więc
niewidoczne. Audyt 88 wywołań `logger.error` (2026-09-24): pierwszy argument to stała albo
interpolacja bez danych użytkownika (numer migracji, nazwa pola ustawień, ID presetu w DEV-only
`validatePresets`), drugi to złapany błąd — SQLite (nazwy kolumn i constraintów, bez wartości),
`ServiceError` (stały polski tekst), AsyncStorage albo Linking. Jedyny ślad treści to komunikat
`JSON.parse` na `performance_data`, który w Hermesie zawiera najwyżej jeden znak wejścia —
zaakceptowane. Klucz z przyczyną zwija pętlę autosave'u do jednego zdarzenia (limit
`MAX_ERRORS_PER_SESSION = 25` zostaje nietknięty), a różne awarie pokazuje osobno.

---

## 2026-09-26 — Wysyłka do Play przez `eas submit` jako wersja robocza, konto usługi bez produkcji

**Kontekst:** Buildy trafiały do Play Console ręcznym uploadem AAB. Automatyczna wysyłka z EAS
wymaga klucza konta usługi Google Cloud, przechowywanego w EAS credentials.

**Decyzja:** Wysyłka przez `eas submit` (w praktyce `eas build … --auto-submit`) na track `alpha`
z `releaseStatus: draft`. Konto usługi nie ma uprawnień do toru produkcyjnego.

**Odrzucone:** `releaseStatus: completed` (build trafiałby do testerów od razu po wysłaniu);
konto usługi z pełnymi uprawnieniami; dalszy ręczny upload AAB (wolniejszy, a nie daje żadnej
dodatkowej kontroli ponad wersję roboczą).

**Dlaczego:** Żaden build nie trafia do testerów bez ręcznej kontroli — wersja robocza czeka na
świadome „Zapisz i opublikuj”. Ograniczone uprawnienia konta sprawiają, że ewentualny wyciek
klucza nie pozwala opublikować niczego na produkcji.

---

## 2026-09-26 — Kontrola release przez test wewnętrzny, nie uniwersalny APK

**Kontekst:** Przed wdrożeniem na Alpha build trzeba sprawdzić na telefonie w postaci release —
z działającym Sentry, source mapami i finalnym zestawem uprawnień.

**Decyzja:** Kontrola release odbywa się na teście wewnętrznym Play Console (Dodaj z biblioteki →
ten sam versionCode, który potem idzie na Alpha).

**Odrzucone:** uniwersalny APK wyciągnięty z AAB i zainstalowany ręcznie; dev client.

**Dlaczego:** Automatyczna ochrona Play przekierowuje ręcznie zainstalowany APK do Sklepu Play,
więc nie da się go uczciwie przetestować. Dev client ma `__DEV__ = true`, więc Sentry w ogóle
nie startuje i ścieżka raportowania zostaje nieprzetestowana. Test wewnętrzny sprawdza dokładnie
ten plik, który trafi do testerów.

---

## 2026-09-26 — Ekran recovery bez kopii bazy; ratunek danych przez import (v0.7) i auto-backup SAF (v0.8)

**Kontekst:** Audyt bety #5: przy nieudanej migracji użytkownik widzi ogólny komunikat
i „Zresetuj bazę”, a eksport w tym stanie nie działa (brak kontekstu serwisów). Szkic poprawki
z audytu zakładał przycisk „Udostępnij plik bazy”.

**Decyzja:** W 0.6.2 ekran recovery pokazuje kod `v{N} · {cause.message}` do zrzutu ekranu,
komunikat, że dane są nadal w telefonie i poprawka przyjdzie w aktualizacji, a „Zresetuj” jest
drugorzędny, z potwierdzeniem nieodwracalności. Bez przycisku kopii bazy. Polityka prywatności
bez zmian.

**Odrzucone:** „Udostępnij plik bazy” do autora (waga i pomiary trafiałyby do administratora —
nowa ścieżka danych, prawdopodobnie art. 9 RODO, zmiana polityki i Data Safety); kopia bazy dla
samego użytkownika (aplikacja nie umie jej wczytać, więc niczego nie przywraca).

**Dlaczego:** Przy błędzie migracji dane są nietknięte (audyt #10) — tracone są dopiero przez
reset, więc najlepszą ochroną jest powstrzymanie resetu i kod do diagnozy. Trwały ratunek danych
jest już w roadmapie: import JSON (v0.7) i auto-backup przez SAF do folderu użytkownika (v0.8),
bez własnej chmury.

---

## 2026-10-03 — Wniosek o produkcję przed przeglądem kryteriów bety

**Kontekst:** Kalendarz bety zakładał przegląd kryteriów zaliczenia (M1.16) około 10.10
i dopiero potem wniosek o dostęp do produkcji w Play Console. 0.6.2 jest już na Alpha,
a rozpatrzenie wniosku przez Google trwa niezależnie od nas.

**Decyzja:** Wniosek złożony 2026-10-03, przed przeglądem. Promocja z Alpha na produkcję
zostaje ręczna i następuje dopiero po przeglądzie kryteriów.

**Odrzucone:** czekanie z wnioskiem do przeglądu ~10.10.

**Dlaczego:** Zgoda Google nie jest publikacją — daje tylko możliwość wydania na produkcję,
a o samym wydaniu nadal decydują kryteria bety. Złożenie wniosku wcześniej równolegle zużywa
czas oczekiwania na Google zamiast dokładać go po przeglądzie. Przy odmowie plan B to
rekrutacja dodatkowych testerów (Wykop, Reddit) i nacisk na zaangażowanie obecnych.

---

## 2026-10-22 — Autosave aktywnego treningu zapisuje od razu, gdy aplikacja jest w tle

**Kontekst:** Hotfix 0.6.3. Wartość wpisana w aktywnym treningu i niezatwierdzona
(klawiatura schowana strzałką, pole wciąż z fokusem) ginęła, gdy system zamknął
aplikację w tle. Po dodaniu `forceBlur()` przy przejściu w tło wartość trafiała do
store'a, ale nie do bazy: na Androidzie React Native wstrzymuje timery JS w tle,
więc debounce autosave'u nie odpalał przed zabiciem procesu. Potwierdzone logami
na emulatorze (swipe z listy ostatnich aplikacji).

**Decyzja:** Ten wpis **doprecyzowuje 2026-05-26**. Na pierwszym planie autosave
działa bez zmian (debounce 500 ms + flush przy odmontowaniu). Zmiana store'a, która
zachodzi, gdy `AppState.currentState !== 'active'`, zapisuje się natychmiast —
przez subskrypcję Zustanda w `useActiveWorkoutAutosave`, nie przez efekt Reacta.
Ekran aktywnego treningu przy przejściu w tło wymusza blur pola z fokusem, żeby
oczekująca wartość przeszła commit do store'a.

**Odrzucone:** natychmiastowy zapis wszystkich zmian (koniec debounce'u — narusza
2026-05-26); zapis całego store'a w nasłuchu `AppState` (wyścig z asynchronicznym
`onBlur` — zapis mógłby wyprzedzić commit wartości).

**Dlaczego:** Subskrypcja odpala się synchronicznie przy zmianie store'a, więc zapis
w tle zawsze następuje po commicie wartości, bez zależności od timerów i od tego, czy
React renderuje w tle. Znane ograniczenia: zabicie procesu na pierwszym planie (crash) oraz zamknięcie
aplikacji z listy ostatnich aplikacji w ułamku sekundy po wyjściu z niej nadal mogą
zgubić wartość edytowaną w tej chwili — łańcuch `onBlur` → commit → zapis SQLite jest
asynchroniczny i nie zdąża. Zawężenie: synchroniczny commit schowka bez `onBlur`
(BACKLOG).

---

## 2026-11-02 — Dev client wykluczony z buildów production hookiem EAS

**Kontekst:** AAB miał 39,6 MB nieskompresowanych DEX-ów (BACKLOG, 2026-09-11). `expo-dev-client` siedzi
w `dependencies` od `4a8d6cc` (lokalne dev buildy). `expo-dev-launcher` i `expo-dev-menu` w wariancie release
podmieniają własny kod na zaślepki (`android/src/release/`), ale ich zależności są zadeklarowane jako
`implementation` dla wszystkich wariantów: Jetpack Compose, ML Kit `barcode-scanning` (z natywnym
`libbarhopper_v3.so` w czterech ABI i trzema modelami `.tflite`), Apollo, Koin, `kotlin-reflect`. Flaga
`debugOnly` w `expo-module.config.json` działa w autolinkingu tylko na iOS.

**Decyzja:** Hook npm `eas-build-post-install` (`scripts/eas-exclude-dev-client.js`) przy
`EAS_BUILD_PROFILE=production` dopisuje na serwerze buildu do `expo.autolinking.android.exclude` siedem
paczek: `expo-dev-client`, `expo-dev-launcher`, `expo-dev-menu`, `expo-dev-menu-interface`, `expo-manifests`,
`expo-json-utils`, `expo-updates-interface` (cztery ostatnie używa wyłącznie dev client). Profile
`development` i `preview` zostają bez zmian. `package.json` w repo nie ma tej listy — hook nie odpala się
lokalnie. Wynik na 0.6.5: AAB 79,2 → 62,1 MB, DEX 37,8 → 19,7 MB, natywne arm64 23,0 → 18,3 MB.

**Odrzucone:** przeniesienie `expo-dev-client` do `devDependencies` (autolinking SDK 54 skanuje też
devDependencies, a EAS je instaluje); usunięcie paczki i doinstalowywanie na czas dev buildu (łatwo
zapomnieć w jedną albo drugą stronę); statyczne `exclude` w `package.json` (zabiłoby dev buildy).

**Dlaczego:** Najmniejsza zmiana, która dotyka wyłącznie buildu produkcyjnego. JS sięga po dev clienta
tylko opcjonalnie (`expo/src/Expo.fx.tsx`: `!!NativeModules.EXDevLauncher`; `expo-dev-menu`:
`requireOptionalNativeModule`), więc brak modułów nie wywraca aplikacji — potwierdzone smoke'iem 0.6.5.
Skutek uboczny do pamiętania: bez dev clienta Gradle rozwiązuje starszą wersję `androidx.core` (tę, której
wymagają React Native i Expo). Przy kolejnych aktualizacjach Expo sprawdzić, czy lista paczek dev clienta
się nie zmieniła — nowa paczka w drzewie dev clienta wróci do AAB po cichu. Weryfikacja: w logu EAS linia
`[exclude-dev-client] excluded…`, w AAB brak `libbarhopper_v3.so`.

---

## 2026-11-02 — Wydanie produkcyjne przez nowy build 0.6.5, nie promocję 0.6.4

**Kontekst:** Google przyznał dostęp produkcyjny 2026-11-01, na Alpha stało 0.6.4. Polityka prywatności
w wersji 2026-09-11 opisywała wyłącznie testy zamknięte, więc przed publicznym wydaniem musiała dostać
nową wersję.

**Decyzja:** Na produkcję idzie nowy build 0.6.5: polityka 2026-11-02 z `PRIVACY_POLICY_VERSION` w
`constants/Links.ts` ustawionym na tę samą datę, wykluczenie dev clienta (wpis wyżej), poprawki tekstów
(odmiana liczebników, „Objętość") i ikona adaptacyjna pomniejszona do bezpiecznej strefy. Kontrola na
teście wewnętrznym tym samym versionCode, który idzie na produkcję (zgodnie z 2026-09-26). Konto usługi
EAS nadal bez uprawnień do produkcji — wydanie dodawane ręcznie z biblioteki.

**Odrzucone:** promocja 0.6.4 z Alpha bez zmian — metadane zgody zapisywałyby `policyVersion` dokumentu,
którego użytkownik już by nie zobaczył (rozjazd zakazany wpisem 2026-08-31); zmiana polityki bez zmiany
daty — narusza zasadę z punktu 14 polityki.

**Dlaczego:** Punkt 4 polityki (raporty o błędach) się nie zmienił, więc użytkownicy, którzy zgodzili się na
wersję 2026-09-11, nie muszą jej udzielać ponownie — historia zmian w punkcie 14 to dokumentuje. Ikona: grafika
`icon.png` była jednocześnie foregroundem ikony adaptacyjnej i sięgała krawędzi płótna, więc launchery
ucinały zewnętrzne talerze. Ten sam projekt pomniejszony do 82% (`assets/images/adaptive-icon.png`); tło
grafiki to dokładnie `#1C2227` = `adaptiveIcon.backgroundColor`, więc nie ma widocznej krawędzi.

---

## 2026-11-15 — „Zastosuj do kolejnych serii" kopiuje ciężar i wartość główną, bez cofania

**Kontekst:** W aktywnym treningu użytkownik przepisywał ręcznie zmieniony ciężar / powtórzenia do
każdej kolejnej serii. 0.6.7 dodaje ikonę przy ostatnio edytowanej serii, która kopiuje jej wartości dalej.

**Decyzja:** Kopiowane są ciężar (`actualWeight`) i wartość główna zależna od typu pomiaru
(`actualReps` / `actualDuration` / `actualDistance`). Cele to wyłącznie serie późniejsze i nieodhaczone;
źródło może być odhaczone. Pole puste w źródle nie jest kopiowane (nie czyści celu), `0` jest kopiowane.
Przed kopiowaniem `flushPendingEdits()` zatwierdza synchronicznie wszystkie niezatwierdzone wpisy.
Bez „Cofnij" — toast tylko informuje, ile serii zmieniono.

**Odrzucone:** kopiowanie RPE (ocena konkretnej, wykonanej serii — nie przenosi się na kolejne) i tempa
(w aktywnym treningu to pole planu, nie wykonania); nadpisywanie serii odhaczonych lub wcześniejszych
(zmieniałoby to, co użytkownik już zalogował); „Cofnij" w tej wersji — wymaga rozbudowy wspólnego
toastu, odłożone do `BACKLOG.md`.

**Dlaczego:** Seria odhaczona to zapis faktu, a kopiowanie ma przyspieszać logowanie tego, co dopiero
przed użytkownikiem. Ikona pokazuje się tylko, gdy kopiowanie coś zmieni, więc akcja jest tania do
zignorowania, a pomyłkę naprawia się ręczną edycją jednej serii. Tap w `Pressable` nie zdejmuje fokusu z
inputu (`keyboardShouldPersistTaps="handled"`), stąd synchroniczny flush zamiast `forceBlur()`.

---

## 2026-11-22 — Przejście w tło zatwierdza niezatwierdzone wpisy synchronicznie

**Kontekst:** Znane ograniczenie z wpisu 2026-10-22: przy swipe'ie z listy ostatnich aplikacji w ułamku
sekundy po wyjściu łańcuch `forceBlur()` → `onBlur` → commit → zapis SQLite nie zdążał i wartość
wpisana bez zatwierdzenia ginęła (BACKLOG, 2026-10-22).

**Decyzja:** Ten wpis **doprecyzowuje 2026-10-22**. Listener `AppState` w `app/active-workout.tsx` przy
`state !== 'active'` najpierw woła `flushPendingEdits()` (ta sama funkcja co „Zastosuj do kolejnych
serii", wpis 2026-11-15), a dopiero potem `forceBlur()`. Commit do store'a dzieje się w tym samym ticku,
co zdarzenie `AppState`, a subskrypcja w `useActiveWorkoutAutosave` (bez zmian) od razu startuje zapis,
bo `AppState.currentState` jest już `'background'`. `forceBlur()` zostaje — `takeText` usuwa wpis ze
schowka, więc spóźniony `onBlur` nic nie robi.

**Odrzucone:** rejestr funkcji commitu per pole (kierunek z BACKLOG) — `flushPendingEdits()` już
przechodzi po wszystkich seriach ze store'a i zatwierdza każdy klucz schowka, więc rejestr byłby drugim
źródłem tej samej wiedzy.

**Dlaczego:** Zapis nie zależy już od `onBlur`, którego moment dostarczenia kontroluje platforma.
Ograniczenie, które zostaje: sam zapis SQLite (`saveActiveWorkoutSnapshot`) jest nadal asynchroniczny,
więc zabicie procesu, zanim transakcja się zatwierdzi, wciąż gubi tę wartość — okno jest dużo węższe,
ale nie zerowe. Crash na pierwszym planie bez zmian (okno debounce'u 500 ms, wpis 2026-05-26).

---

## 2026-11-17 — Fortivo bez funkcji AI; AI wyłącznie w planowanym panelu trenera

**Kontekst:** Przy rozpisywaniu kolejnych projektów (aplikacja mobilna, panel trenera) trzeba było
ustalić, w którym produkcie mogą pojawić się funkcje AI.

**Decyzja:** Aplikacja mobilna Fortivo nie dostaje funkcji AI. Funkcje AI mogą pojawić się wyłącznie
w planowanym panelu trenera (`docs/ROADMAP.md`, Faza 4). Wpis potwierdza istniejące pozycjonowanie:
„AI coach" jest w `docs/ROADMAP.md` na liście tego, czym Fortivo świadomie nie jest, a „AI cokolwiek"
— na liście czerwonych flag scope creep w roboczej roadmapie.

**Odrzucone:** „Fortivo AI Pro" — funkcje AI w aplikacji realizowane przez backend panelu. Wymagałoby
konta użytkownika, dodałoby drugi kanał wychodzący obok Sentry i wysyłałoby dane o zdrowiu (treningi,
waga, pomiary ciała) do zewnętrznego modelu, czyli przetwarzanie danych szczególnej kategorii
z art. 9 RODO.

**Dlaczego:** Fortivo to prywatny dziennik bez konta i bez chmury (pozycjonowanie w `docs/ROADMAP.md`),
a Sentry z jawną zgodą jest dziś jedynym kanałem wychodzącym z aplikacji. Każda z trzech konsekwencji
„AI Pro" łamie jedno z tych założeń. Podpowiedzi heurystyczne pozostają dozwolone (`docs/ROADMAP.md`).

---

## 2026-11-17 — `docs/private/` zostaje prywatne

**Kontekst:** `docs/` w repozytorium aplikacji jest śledzone, z wyjątkiem `docs/private/`
i `docs/scratch/`. `docs/private/` to osobne, prywatne repozytorium. Przy porządkowaniu tego, co
z dokumentacji projektu jest publiczne, trzeba było potwierdzić jego status.

**Decyzja:** `docs/private/` zostaje prywatne. Trafiają tam robocze notatki, audyty, wyjaśnienia zmian
(`explanations/`), plany komercyjne i sprawy umowne. Publiczne pozostają `docs/STATUS.md`,
`DECISIONS.md`, `BACKLOG.md` i `ROADMAP.md`.

**Odrzucone:** upublicznienie katalogu — notatki robocze i audyty powstają bez myśli o czytelniku
z zewnątrz, a plany komercyjne i sprawy umowne nie mogą być publiczne.

**Dlaczego:** Publiczne dokumenty są pisane tak, żeby dało się ich bronić przed czytelnikiem
z zewnątrz. Wersje publiczne (np. `docs/ROADMAP.md`) wyprowadza się z roboczych świadomie,
zamiast otwierać katalog roboczy.

---

## 2026-11-28 — Martwe połączenie SQLite: reconnect i jedna ponowna próba transakcji

**Kontekst:** FORTIVO-8, event 2026-11-24 na 0.6.8: `Call to function 'NativeDatabase.prepareAsync' has been
rejected → Caused by: java.lang.NullPointerException`. Natywny binding połączenia expo-sqlite zostaje zresetowany
w trakcie procesu (`sharedObjectDidRelease` → `resetNative()`), a `isClosed` zostaje `false`. Od tej chwili każde
wywołanie na połączeniu pada aż do restartu aplikacji. Autosave aktywnego treningu też padał, więc serie ginęły.
Przyczyna jest w expo. expo-sqlite 16.0.10 i expo-modules-core 3.0.30 jej nie naprawiają.

**Decyzja:** Ten wpis **doprecyzowuje 2026-08-08** (`runInTransaction`): lock oprócz serializacji ponawia teraz
transakcję po reconnect. Serwisy nie dostają połączenia, tylko proxy `db` z `database/connection.ts`, które każde
wywołanie kieruje do aktualnego połączenia. Gdy transakcja padnie błędem martwego połączenia
(`isDeadConnectionError`: `NullPointerException`, `already released`, `valid id`, `Access to closed resource`),
`runInTransaction` wywołuje `reconnect()`. Ta funkcja otwiera nowe połączenie przez
`openDatabaseAsync(DB_NAME, { useNewConnection: true })` i ustawia WAL i `foreign_keys`, bez migracji i seeda.
Potem lock loguje `Database connection lost, reconnected` i jeszcze raz wykonuje **całą** transakcję. Ponowna próba
jest jedna i odbywa się w łańcuchu locka. Po celowym zamknięciu (nieudany start w `AppProvider`) połączenie jest
czyszczone przed `closeAsync()`, a `reconnect()` przy braku połączenia odmawia.

**Odrzucone:** ponawianie pojedynczych zapytań, bo powtórzenie jednego statementu w środku transakcji zatwierdziłoby
pół zapisu. Reconnect bez `useNewConnection` też odpada: natywny moduł zwraca z cache ten sam martwy `NativeDatabase`.
Odrzucone jest także czekanie na poprawkę w expo, bo do tego czasu użytkownicy tracą serie.

**Dlaczego:** Transakcja jest najmniejszą jednostką, którą można bezpiecznie powtórzyć. Zadania w transakcjach serwisów
da się powtórzyć: ID generowane są poza zadaniem albo na nowo w środku. Proxy sprawia, że po reconnect nowe połączenie
widzą wszystkie serwisy naraz, także odczyty. Znane ryzyko: `resetNative()` nie woła `sqlite3_close`, więc natywny
uchwyt wycieka. Jeśli połączenie umrze w środku transakcji z zapisem, wyciekły uchwyt może trzymać lock zapisu WAL.
Wtedy ponowna próba dostanie `database is locked`, a taki błąd nie pasuje do wzorca. Nie ma więc pętli, a użytkownik
widzi toast jak dotąd. Bez ochrony zostają odczyty i pojedyncze `runAsync` spoza `runInTransaction` (BACKLOG, FORTIVO-8).

---

## 2026-12-02 — Wrapped dopiero w 2027

**Kontekst:** Roadmapa zakładała „Wrapped" (podsumowanie roku do udostępnienia) w sklepie do połowy listopada
2026. Termin minął bez kodu — po przyznaniu produkcji (2026-11-01) czas poszedł na wydania 0.6.5–0.6.9.

**Decyzja:** Edycja 2026 nie powstaje. Pierwszy Wrapped wychodzi w 2027; miesiąc wydania nie jest dziś ustalony.
Funkcja pozostaje darmowa.

**Odrzucone:** wydanie w grudniu 2026 w pośpiechu — kosztem testów (M1.17) i v0.7, przy bazie użytkowników
liczonej od kilku tygodni.

**Dlaczego:** Podsumowanie roku ma wartość tylko w oknie końca roku i tylko wtedy, gdy jest co podsumować.
Spóźniona edycja na świeżej bazie nie da ani zasięgu, ani materiału, a zabierze czas pracy nad retencją.

---

## 2026-12-02 — Wydanie bez Alpha: test wewnętrzny → produkcja, wdrożenie 20% lub 100%

**Kontekst:** Oba wpisy z 2026-09-26 (wysyłka przez `eas submit`, kontrola release na teście wewnętrznym)
opisywały ścieżkę zamkniętych testów: wersja robocza na Alpha, potem testerzy. Od przyznania produkcji
(2026-11-01) zamknięte testy są zakończone, a każde wydanie i tak szło: test wewnętrzny → ręczne dodanie do
produkcji. Alpha była już tylko pustym krokiem.

**Decyzja:** Ten wpis **doprecyzowuje oba wpisy z 2026-09-26**. `eas.json` wysyła build na tor `internal`
jako `draft`. Kolejność: build z `--auto-submit` → wersja robocza na teście wewnętrznym → smoke na tym samym
buildzie → produkcja przez „Dodaj z biblioteki" (ten sam versionCode). Wdrożenie stopniowe **20%** przy
zmianach buildu lub runtime'u (R8, aktualizacja SDK Expo), **100%** przy małych poprawkach. Konto usługi
nadal nie ma uprawnień do produkcji.

**Odrzucone:** dalsze wysyłanie na Alpha (krok bez testerów); wysyłka wprost na produkcję (wymaga uprawnień
produkcyjnych konta usługi — sprzeczne z 2026-09-26); wdrożenie stopniowe dla każdego wydania (spowalnia
poprawki bez zysku przy obecnej skali).

**Dlaczego:** Test wewnętrzny sprawdza dokładnie ten plik, który trafia na produkcję — ta część 2026-09-26
zostaje bez zmian. Wdrożenie 20% ogranicza zasięg zmian, które mogą zepsuć się dopiero na cudzych
urządzeniach (R8 częściej psuje biblioteki z refleksją, aktualizacja SDK podmienia natywne moduły),
i daje czas na sygnał z Sentry przed resztą użytkowników.

---

## 2026-12-02 — Analityka produktowa w v0.7 na zasadzie opt-in

**Kontekst:** v0.7 wprowadza anonimową analitykę produktową. Robocza roadmapa zakładała opt-out w profilu,
publiczna zostawiała model zgody do rozstrzygnięcia.

**Decyzja:** Analityka działa na tej samej zasadzie co raporty błędów (2026-08-31): domyślnie wyłączona,
zgoda zbierana jawnie, brak odpowiedzi = brak zgody. Polityka prywatności i formularz Data Safety
aktualizowane przed wydaniem. Granica bez zmian: dane treningowe nie są telemetrią.

**Odrzucone:** opt-out w profilu.

**Dlaczego:** Analityka, tak jak raporty błędów, zapisuje identyfikator i odczytuje parametry urządzenia,
a nie jest niezbędna do działania aplikacji — argument, który 2026-08-31 przesądził o opt-in, działa tu
tak samo. Dwa różne modele zgody w jednej aplikacji byłyby niespójne dla użytkownika i dla deklaracji
w Data Safety.

---

## 2026-12-02 — Kopia zapasowa w v0.7 na Dysku Google użytkownika, bez własnego serwera

**Kontekst:** Eksport JSON nie jest backupem (2026-06-10). Wpis 2026-09-26 planował ratunek danych przez
import JSON (v0.7) i automatyczną kopię przez SAF do folderu użytkownika (v0.8), a roadmapa — konto i kopię
w chmurze jako pierwszy etap Fazy 3. Utrata telefonu oznacza dziś utratę danych; Android Auto Backup
(2026-07-22) przywraca dane wyłącznie przy instalacji i bez kontroli użytkownika.

**Decyzja:** Ten wpis **doprecyzowuje 2026-09-26** (ratunek danych) i 2026-06-10. W v0.7 aplikacja robi
automatyczną kopię zapasową na Dysk Google użytkownika — z niewrażliwym zakresem Dysku (`drive.file` albo
`drive.appdata` — wybór w planie v0.7) i bez naszego serwera. Przywracanie przez import JSON: z kopii na Dysku albo
z pliku wskazanego ręcznie. Kopia zastępuje auto-backup SAF z v0.8. Konto użytkownika i własna chmura
powstają dopiero razem z panelem trenera. Polityka prywatności i formularz Data Safety zmieniają się przed
wydaniem; Sentry przestaje być jedynym kanałem wychodzącym, więc `CLAUDE.md` zmienia się razem z wdrożeniem.

**Odrzucone:** SAF jako główna droga kopii — wymaga od użytkownika samodzielnej konfiguracji, bez pewności,
że folder w ogóle trafia do chmury. Konto i kopia w naszej chmurze
przed panelem — backend, utrzymanie i rola administratora danych o zdrowiu (art. 9 RODO) dla funkcji,
którą Dysk użytkownika daje bez tego.

**Dlaczego:** Największe ryzyko produktu to utrata danych razem z telefonem. Dysk użytkownika usuwa je bez
budowania backendu i bez przejmowania jego danych — kopia leży w jego chmurze, nie w naszej. Import JSON
jest jedną ścieżką przywracania dla obu źródeł, a ta sama koperta (`schemaVersion`) waliduje plik niezależnie
od tego, skąd pochodzi.

---

## 2026-12-02 — Indeks wpisów zastąpionych i doprecyzowanych

**Kontekst:** Dziennik jest append-only, więc zmieniona decyzja żyje w dwóch miejscach: w starym wpisie
i w nowym, który go doprecyzowuje. Czytelnik starego wpisu nie widzi, że jest nieaktualny.

**Decyzja:** Indeks poniżej (stan na 2026-12-02). Kolejne zmiany dopisuje się nowym wpisem-indeksem albo
w treści nowego wpisu („doprecyzowuje …"), nigdy edycją starych.

| Wpis pierwotny | Zastąpiony / doprecyzowany przez | Co się zmieniło |
|---|---|---|
| 2026-05-26 Active workout (sesja > 12 h czyszczona cicho) | 2026-09-24 | Sesja z odhaczonymi seriami trafia do historii, czas trwania `-1` |
| 2026-05-26 Active workout (debounce 500 ms) | 2026-10-22 → 2026-11-22 | W tle zapis natychmiastowy; wpisy zatwierdzane synchronicznie (`flushPendingEdits()`) |
| 2026-06-10 Eksport JSON bez importu | 2026-12-02 (kopia zapasowa) | Import JSON w v0.7 jako przywracanie z Dysku albo pliku |
| 2026-06-29 Guardraile Sentry | 2026-08-31 (korekta), 2026-09-04 | Filtr nawigacji nie istniał; `beforeSendTransaction`, `__DEV__`, `stripVpnFlag`; limit to dziś `MAX_ERRORS_PER_SESSION` |
| 2026-08-08 `runInTransaction` | 2026-11-28 | Proxy `db`, reconnect i jedna ponowna próba transakcji |
| 2026-08-11 `Sentry.init` warunkowy (flaga opt-out) | 2026-08-31 (opt-in) | Mechanizm bez zmian, domyślna wartość `false` |
| 2026-08-11 AsyncStorage dla `crashReportingEnabled` | 2026-08-31 (opt-in) | Doszedł klucz `crashReportingConsentMeta` |
| 2026-08-31 `blockedPermissions` STORAGE | 2026-09-02 | Doszły `SYSTEM_ALERT_WINDOW`, `VIBRATE`; weryfikacja na wygenerowanym manifeście |
| 2026-09-26 Wysyłka przez `eas submit` (Alpha) | 2026-12-02 (wydanie bez Alpha) | Tor `internal`, potem produkcja 20% / 100% |
| 2026-09-26 Kontrola release przez test wewnętrzny | 2026-12-02 (wydanie bez Alpha) | Kontrola bez zmian; po niej produkcja zamiast Alpha |
| 2026-09-26 Ekran recovery bez kopii bazy (SAF w v0.8) | 2026-12-02 (kopia zapasowa) | Kopia na Dysku Google w v0.7 zamiast SAF w v0.8 |
| 2026-10-22 Autosave w tle | 2026-11-22 | `flushPendingEdits()` przed `forceBlur()` |

**Odrzucone:** dopisywanie „zastąpione przez …" w starych wpisach — narusza zasadę append-only i ukrywa,
kiedy decyzja się zmieniła.

**Dlaczego:** Reguły w `CLAUDE.md` odsyłają tu po uzasadnienie. Bez indeksu odesłanie może trafić na wpis,
który opisuje stan sprzed kilku miesięcy.

---

## 2026-12-03 — Ochrona `main` bez wyjątków; merge wyłącznie przez PR na GitHubie

**Kontekst:** Claude Code pushuje gałęzie i otwiera PR-y z tożsamością właściciela repo. Czerwone CI
na PR-ze było tylko ostrzeżeniem, a na `main` dało się pushować z pominięciem PR-a.

**Decyzja:** Ruleset „Ochrona main” na domyślnej gałęzi: zmiana tylko przez PR, wymagany zielony check
`ci` (gałąź aktualna względem `main`), dozwolony wyłącznie merge commit, zakaz force pusha i usunięcia
gałęzi. Lista wyjątków jest pusta — dotyczy także właściciela. Merge robi człowiek na GitHubie
(„Create a merge commit”, odpowiednik `--no-ff`); dokumentacja również idzie przez PR.

**Odrzucone:**
- Wyjątek dla właściciela repo — objąłby też agenta, bo działa z tożsamością właściciela.
- Wyłącznie reguły deny w Claude Code — działają po stronie klienta i da się je obejść innym
  wywołaniem powłoki (np. przez `cmd /c`).
- Dalszy lokalny `merge --no-ff` + push na `main` — wymagałby wyjątku w ochronie.

**Dlaczego:** To jedyna bramka po stronie serwera, niezależna od tego, co agent zrobi lokalnie.
Koszt: każda zmiana, także sama dokumentacja, wymaga gałęzi i PR-a.

---

## 2026-12-03 — Zakazy i zgody Claude Code w wersji Bash i PowerShell

**Kontekst:** Claude Code uruchamia w repo polecenia powłoki. Część z nich jest kosztowna albo
nieodwracalna: `eas build` zużywa limit buildów planu EAS i podbija zdalny `versionCode`
(`autoIncrement`), czego nie da się cofnąć.

**Decyzja:** Śledzony `.claude/settings.json` blokuje (`deny`) `eas build/submit/update` (także przez
`npx eas` / `npx eas-cli`), push na `main` i force push. Lokalny `.claude/settings.local.json` wymaga
zgody (`ask`) na każdy `git push`. Każda reguła ma dwa warianty: `Bash(...)` i `PowerShell(...)`.

**Odrzucone:**
- Tylko reguły `Bash(...)` — na Windowsie Claude Code wykonuje polecenia przez PowerShell, więc same
  reguły Bash niczego by nie blokowały.
- Tylko ochrona po stronie GitHuba (wpis wyżej) — nie chroni przed lokalnym `eas build`.

**Dlaczego:** Build z `--auto-submit` i tak trafia do Play jako wersja robocza (wpisy 2026-09-26
i 2026-12-02), więc reguły nie chronią testerów, tylko zasoby: limit buildów i ciągłość `versionCode`.
Reguły po stronie klienta da się obejść, dlatego uzupełniają ochronę `main`, a nie ją zastępują.

---

## 2026-12-03 — Praca agenta: jedno zadanie od gałęzi do PR (`/zadanie`)

**Kontekst:** Część zadań z roadmapy i backlogu da się zlecić Claude Code bez nadzoru (harmonogram,
chmura). Trzeba było rozdzielić, co agent robi sam, a o czym decyduje człowiek.

**Decyzja:** Człowiek wybiera zadanie i merguje. Agent (`/zadanie <opis | nr issue>`) zakłada gałąź
`claude/*`, koduje, uruchamia testy i kontrole, aktualizuje dokumentację w tym samym PR (akceptacja
dokumentacji = merge) i otwiera PR; nigdy nie merguje. Naraz najwyżej jeden otwarty PR agenta.
W strefach tylko-plan — zapis danych, migracje, Sentry, `app.json`/`eas.json`, polityka prywatności —
agent zamiast kodu otwiera draft PR z planem.

**Odrzucone:**
- Pętla agentów uruchamiających kolejne zadania bez końca — rosnący kontekst, limity planu, brak
  niezależnej weryfikacji.
- Agent sam wybiera zadania z roadmapy — decyzje produktowe należą do człowieka.
- `/koniec` zapisujący dokumentację bez akceptacji diffów — zostaje w sesjach interaktywnych.

**Dlaczego:** Autonomia w wykonaniu, człowiek na bramkach. PR + CI to weryfikacja niezależna od agenta,
który napisał kod.

---

## 2026-12-15 — GitHub w skillach wyłącznie przez REST (`gh api`)

**Kontekst:** `/zadanie` ma działać także w sesjach Claude Code w chmurze. Tam GitHub GraphQL zwraca
403, a `gh pr list`, `gh pr create`, `gh issue view` i `gh pr edit` chodzą przez GraphQL.

**Decyzja:** Skille rozmawiają z GitHubem wyłącznie przez REST: `gh api repos/<owner>/<repo>/...`,
z repo jawnie w ścieżce URL. PR: `gh api .../pulls -f title -f head -f base -F body=@<plik>`,
draft przez `-F draft=true`, zmiana opisu przez `-X PATCH`.

**Odrzucone:**
- Dwie ścieżki (`gh pr` lokalnie, `gh api` w chmurze) — dwa warianty do utrzymania, a REST działa
  wszędzie.
- Repo wnioskowane z katalogu roboczego — przy dwóch repo łatwo o PR albo issue w złym miejscu.

**Dlaczego:** Jedna komenda, która działa lokalnie i w chmurze. Repo w URL-u usuwa ryzyko pomyłki
między repo publicznym a prywatnym.

---

## 2026-12-15 — Kolejka zadań dla `/zadanie`: issues z etykietą `autopilot`

**Kontekst:** Harmonogram ma uruchamiać `/zadanie` bez człowieka, ale skill wymagał opisu albo
numeru issue — ktoś musiał wskazać zadanie przy każdym uruchomieniu.

**Decyzja:** Kolejka to otwarte issues z etykietą `autopilot` w repo zadań, obsługiwane od
najstarszego (`sort=created`, `direction=asc`, bez pull requestów). Harmonogram uruchamia
`/zadanie kolejka`. Bramka „otwarty PR z `claude/*`” działa przed odczytem kolejki, a pusta kolejka
kończy przebieg wiadomością „Kolejka pusta”, bez gałęzi i zmian.

**Odrzucone:**
- Kolejność według priorytetu albo etykiet — dodatkowa konwencja do utrzymania; o kolejności
  decyduje człowiek, nadając etykietę.
- Agent wybiera następne zadanie z ROADMAP — sprzeczne z wpisem 2026-12-03 (decyzje produktowe
  należą do człowieka).

**Dlaczego:** Jedna stała komenda dla harmonogramu, a wybór zadań zostaje u człowieka: etykieta
`autopilot` to jawna zgoda na pracę bez nadzoru.

## 2026-12-15 — Suita testów przypięta do strefy `Europe/Warsaw`

**Kontekst:** Testy dat lokalnych (`getWeekStart`, `localDateString`) asercjonują lokalne składowe
daty. Runner CI (`ubuntu-latest`) biegnie w UTC, gdzie czas lokalny = UTC: implementacja licząca
w UTC albo cofająca się blokami 24 h przez zmianę czasu przechodzi testy. Sprawdzone mutacją
przy PR #22 — test DST był zielony w UTC, czerwony w `Europe/Warsaw`.

**Decyzja:** `globalSetup` w konfiguracji jest (`__tests__/helpers/globalSetup.ts`) ustawia
`process.env.TZ = 'Europe/Warsaw'` przed startem workerów — każdy przebieg (CI, lokalnie, `--runInBand`)
liczy w strefie użytkowników aplikacji.

**Odrzucone:**
- `TZ` w kroku testów w `ci.yml` — lokalny przebieg na innej maszynie liczyłby inaczej niż CI.
- Ustawianie `TZ` w pojedynczym pliku testów — kruche: zmiana w trakcie przebiegu zależy od tego, jak jest
  dzieli pliki między workery.
- Bez przypinania — testy DST i „po północy” w CI byłyby dekoracją.

**Dlaczego:** Błędy dat w Fortivo (D3) brały się z rozjazdu UTC vs czas lokalny w Polsce; test, który
tego rozjazdu nie widzi w CI, nie pilnuje niczego.

## 2026-12-15 — Uszkodzony snapshot `performance_data` = brak snapshotu

**Kontekst:** Odczyt snapshotu łapał tylko błąd `JSON.parse`. Poprawny JSON o innym kształcie (np.
`{"version":1}`) blokował start treningu (rollback transakcji `setActiveWorkout`), otwarcie edycji
i otwarcie wpisu historii. Uzupełnia wpis 2026-06-05 („Snapshot `performance_data` ma `version: 1`,
którego odczyt nie sprawdza”), który zostaje bez zmian.

**Decyzja:** Jedna funkcja `parsePerformanceSnapshot` (`services/workoutService.ts`) sprawdza kształt do
poziomu, którego dotykają pętle odczytu: `exercises` jest tablicą obiektów, `sets` każdego ćwiczenia jest
tablicą obiektów. Niepoprawny snapshot traktujemy jak brak snapshotu: prefill i edycja → wartości z planu,
szczegóły historii → wpis bez ćwiczeń. `logger.error` dostaje id wpisu i stały powód, nigdy treść JSON-a ani
`SyntaxError` (w Hermesie niesie fragment wejścia). `version` dalej nie jest sprawdzane — zgodnie z wpisem
2026-06-05 branch po wersji powstaje dopiero przy zmianie kształtu.

**Odrzucone:**
- Cofanie się do starszego, poprawnego snapshotu — prefill po cichu z innej sesji niż ostatnia.
- Szczegóły historii z żywych tabel przy uszkodzonym snapshocie — pokazałyby dzisiejszy plan jako historię.
- Walidacja typów pól liczbowych — poza poziomem pętli; luka przy bindowaniu w prefillu jest w BACKLOG.

**Dlaczego:** Snapshot jest tylko podpowiedzią (prefill) albo zapisem przeszłości (historia). Jego utrata
nie może blokować treningu, a pusty wpis jest uczciwszy niż wpis z cudzymi danymi.

---

## 2026-12-16 — Plany wielotygodniowe wracają do roadmapy (v0.9)

**Kontekst:** Przegląd roadmapy z 2026-06-12 wyciął periodyzację, deload, mnożniki i bloki treningowe
„do jawnego popytu istniejących użytkowników”. Dziś aplikacja ma tylko plany tygodniowe (M1.12): jeden
tydzień powtarzany bez końca, bez śladu, który tydzień cyklu trwa i co z niego zrobiono.

**Decyzja:** Plany wielotygodniowe wchodzą do v0.9: cykl N tygodni, każdy tydzień może mieć inne treningi
albo obciążenia, widok „tydzień X z N”, odhaczanie wykonanych treningów i postęp cyklu. Odhaczanie opiera
się na powiązaniu wpisu historii z planem (`from_plan_id`), już zaplanowanym w v0.9 („zgodność z planem”).
Rdzeń (cykl, odhaczanie, postęp) jest darmowy; automatyczna progresja, deload i mnożniki — Pro. Nowe
tabele według reguły nowych tabel, migracja z testem upgrade'u z danymi; tabele cyklu wchodzą do eksportu
i importu JSON od pierwszej wersji. Przed nimi M1.17 (D8, D12 — typy i ID w kodzie planów) i v0.7 (import JSON).

**Odrzucone:** czekanie na „jawny popyt” — autor uznał plany wielotygodniowe za rdzeń planera, nie dodatek.
Cały cykl za paywallem — zasada v1.0 „nic z 0.6 za paywall”, a cykl rozszerza darmowe plany tygodniowe.

**Dlaczego:** Planer, który nie umie rozpisać kilku tygodni, nie pokrywa podstawowego sposobu planowania
treningu siłowego. Powiązanie historii z planem i tak powstaje w v0.9, więc cykl dokłada głównie model
i ekrany, nie nowy mechanizm.

---

## 2026-12-16 — Minimalne konto przed v1.0, bez danych treningowych w chmurze

**Kontekst:** Wpis 2026-12-02 („Kopia zapasowa w v0.7…”) ustalił, że konto użytkownika i własna chmura
powstają dopiero z panelem trenera, a v1.0 „Pro” wychodzi przed nimi. Zakup Pro byłby wtedy związany
wyłącznie z kontem Google Play i anonimowym ID RevenueCat.

**Decyzja:** Ten wpis **doprecyzowuje 2026-12-02** w części o koncie. Przed v1.0 powstaje osobne wydanie
z minimalnym, opcjonalnym kontem Fortivo: logowanie e-mailem albo kontem Google, backend w regionie UE.
Konto przechowuje tylko tożsamość i status Pro (RevenueCat `logIn()` przenosi zakup z anonimowego ID na
konto). **Dane treningowe, waga i pomiary zostają na telefonie**; kopia nadal idzie na Dysk Google
użytkownika (v0.7). Aplikacja działa bez konta jak dziś. Wymogi wydania: usuwanie konta w aplikacji
i formularzem WWW (wymóg Google Play), polityka prywatności, Data Safety, umowa powierzenia z dostawcą
backendu, aktualizacja `CLAUDE.md` (Sentry przestaje być jedynym kanałem wychodzącym).

**Odrzucone:**
- Tylko konto Google Play + RevenueCat — zakup przypięty do konta sklepu, nie do Fortivo; autor uznał
  to za za słabą podstawę monetyzacji.
- Konto razem z kopią danych w naszej chmurze przed v1.0 — dubluje kopię na Dysku z v0.7 i robi autora
  administratorem danych o zdrowiu (art. 9 RODO); powód z wpisu 2026-12-02 nadal aktualny.

**Dlaczego:** Konto bez danych treningowych daje trwałą tożsamość kupującego (restore, przyszły iOS, panel
trenera) przy kosztach formalnych zwykłych danych osobowych, a nie danych szczególnej kategorii.

---

## 2026-12-16 — Wizualizacje ćwiczeń z plików w aplikacji: mapa mięśni + rysunki Everkinetic

**Kontekst:** Opinie z listopada (początkujący porównujący z Hevy): miniatura ćwiczenia i modal z ruchem
i zaznaczonymi mięśniami w aktywnym treningu, na liście i przy dodawaniu ćwiczenia. Budżet: zero albo
blisko zera.

**Decyzja:** v0.8, funkcja darmowa. Dwie warstwy:
- **Mapa mięśni dla wszystkich ćwiczeń** — komponent SVG (`react-native-body-highlighter`, MIT) zasilany
  polem `muscleGroups`; zero plików graficznych.
- **Rysunki z Everkinetic** (CC BY-SA 4.0, 293 ćwiczenia, po 2 klatki: początek i koniec ruchu) tam, gdzie
  mają odpowiednik; w modalu płynne przejście między klatkami. Wstępne dopasowanie po nazwach: ok. 60–100
  z 272 ćwiczeń (77 nie ma nazwy angielskiej) — dokładną tabelę robi pierwszy krok zadania.
- Pliki w APK (WebP: klatka 360 px ≈ 9 KB, miniatura ≈ 1 KB; całość poniżej ~5 MB), bez pobierania na
  żądanie. Ekran „Licencje” z podpisem autora i licencji; przerobione rysunki zostają na CC BY-SA.

**Odrzucone:**
- free-exercise-db — opiekun nie zna pochodzenia obrazków (issue #2).
- GIF-y Gym visual (m.in. exercises-dataset) — licencja tylko od właściciela, zakaz redystrybucji.
- Pobieranie na żądanie — nowy kanał wychodzący (polityka, Data Safety) i brak obrazków offline.
- Płatne zestawy (ExerciseDB ok. 300 $ jednorazowo, WorkoutLabs na wycenę) — plan B, jeśli pokrycie
  rysunkami okaże się za małe; przed zakupem sprawdzić pochodzenie animacji.

**Dlaczego:** Mapa mięśni daje każdemu ćwiczeniu obraz za darmo i bez ryzyka licencyjnego; rysunki
dokładają technikę ruchu tam, gdzie istnieją. Pliki w APK zachowują aplikację offline i bez nowych
kanałów wychodzących.

---

## 2026-12-18 — Częściowe dane w typach jako osobny typ (`WorkoutRef`), nie cast do pełnego

**Kontekst:** D12. Dzień planu i mailbox wyboru treningu niosą tylko `id` i `name` treningu, a typy
obiecywały pełny `Workout` (casty `as Workout`/`as WeeklyPlan`). Zadanie zakładało `workout: Workout | null`.

**Decyzja:** osobny typ `WorkoutRef` (`{ id, name }`); `WeeklyPlanDay.workout: WorkoutRef | null`,
`pendingWorkout: WorkoutRef | null`.

**Odrzucone:**
- `Workout | null` — naprawia tylko `null`; cast w `buildWeeklyPlan` musiałby zostać, bo serwis nie ma
  `date`, `exercises`, `completed`.
- `Pick<Workout, 'id' | 'name'>` — to samo w praktyce, ale bez nazwy, którą można powtórzyć w kolejnych
  mailboxach i odczytach.

**Dlaczego:** Typ ma mówić, co naprawdę przychodzi z serwisu. Ekran, który sięgnie po `exercises` dnia planu,
dostaje błąd kompilacji zamiast `undefined` w runtime.
