import {
  describe,
  test,
  expect,
  jest,
  beforeEach,
  afterEach,
} from '@jest/globals';
import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import { LOCAL_USER_ID } from '@/constants/User';
import { db, setConnection } from '@/database/connection';
import { runMigrations } from '@/database/database';
import { ExerciseService } from '@/services/exerciseService';
import { Exercise } from '@/types/training';
import { ServiceError } from '@/utils/errors';
import { logger } from '@/utils/logger';
import { createTestDb, TestDb } from '../helpers/testDb';

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));

jest.mock('@/utils/logger', () => ({
  logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn(), db: jest.fn() },
}));

const mockOpenDatabaseAsync = openDatabaseAsync as jest.MockedFunction<
  typeof openDatabaseAsync
>;

// Verbatim from Sentry FORTIVO-8 (0.6.8+27, dashboard stats on 2026-11-24).
const DEAD_CONNECTION_ERROR = new Error(
  "Call to function 'NativeDatabase.prepareAsync' has been rejected.\n→ Caused by: java.lang.NullPointerException: java.lang.NullPointerException",
);

const SEED_FAILED = 'Nie udało się załadować biblioteki ćwiczeń';

const libraryExercise = (n: number, name = `Ćwiczenie ${n}`): Exercise => ({
  id: `ex_seed_${n}`,
  name,
  categories: ['Siła'],
  muscleGroups: ['Klatka piersiowa'],
  measurementType: n === 5 ? 'time' : 'reps',
  isCustom: false,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
});

const library = (rename: (n: number) => string = (n) => `Ćwiczenie ${n}`) =>
  [1, 2, 3, 4, 5].map((n) => libraryExercise(n, rename(n)));

type ExerciseDbRow = {
  rowid: number;
  id: string;
  name: string;
  categories: string;
  muscle_groups: string;
  measurement_type: string;
  is_custom: number;
  user_id: string | null;
};

const exerciseRows = (raw: TestDb['raw']) =>
  raw
    .prepare(
      `SELECT rowid, id, name, categories, muscle_groups, measurement_type, is_custom, user_id
       FROM exercises ORDER BY id`,
    )
    .all() as ExerciseDbRow[];

const seedError = (service: ExerciseService, exercises: Exercise[]) =>
  service
    .seedExercises(exercises)
    .then(() => null)
    .catch((error: unknown) => error);

describe('ExerciseService.seedExercises on a real SQLite database', () => {
  let t: TestDb;
  let service: ExerciseService;

  beforeEach(async () => {
    jest.clearAllMocks();
    t = createTestDb();
    await runMigrations(t.db);
    service = new ExerciseService(t.db);
  });

  afterEach(() => {
    t.raw.close();
  });

  const count = (table: string) =>
    (t.raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number })
      .n;

  test('fills an empty database and a second seed updates the same rows', async () => {
    await service.seedExercises(library());
    const first = exerciseRows(t.raw);

    await service.seedExercises(library());

    expect(first).toHaveLength(5);
    expect(first[0]).toMatchObject({
      id: 'ex_seed_1',
      name: 'Ćwiczenie 1',
      categories: '["Siła"]',
      muscle_groups: '["Klatka piersiowa"]',
      measurement_type: 'reps',
      is_custom: 0,
      user_id: null,
    });
    expect(first[4].measurement_type).toBe('time');
    expect(exerciseRows(t.raw)).toEqual(first);
  });

  test('leaves a custom exercise untouched even when it shares an id with the library', async () => {
    t.raw
      .prepare(
        `INSERT INTO exercises (id, name, categories, muscle_groups, is_custom, user_id, created_at)
         VALUES ('ex_seed_2', 'Moje ćwiczenie', '[]', '[]', 1, ?, '2026-02-01T00:00:00.000Z')`,
      )
      .run(LOCAL_USER_ID);

    await service.seedExercises(library());

    expect(exerciseRows(t.raw)[1]).toMatchObject({
      id: 'ex_seed_2',
      name: 'Moje ćwiczenie',
      categories: '[]',
      is_custom: 1,
      user_id: LOCAL_USER_ID,
    });
  });

  test('a re-seed keeps workouts, sets, favorites and progress that use a library exercise', async () => {
    await service.seedExercises(library());
    t.raw.exec(
      `INSERT INTO workouts (id, name, date, created_at)
         VALUES ('w_1', 'FBW A', '2026-03-01', '2026-03-01T10:00:00.000Z');
       INSERT INTO workout_exercises (id, workout_id, exercise_id, exercise_order)
         VALUES ('we_1', 'w_1', 'ex_seed_1', 0);
       INSERT INTO workout_sets (id, workout_exercise_id, set_order, reps, weight)
         VALUES ('ws_1', 'we_1', 0, 5, 100);
       INSERT INTO favorite_exercises (user_id, exercise_id, created_at)
         VALUES ('${LOCAL_USER_ID}', 'ex_seed_1', '2026-03-01T10:00:00.000Z');
       INSERT INTO exercise_progress (id, exercise_id, user_id, date, max_weight, total_volume)
         VALUES ('ep_1', 'ex_seed_1', '${LOCAL_USER_ID}', '2026-03-01', 100, 500);`,
    );

    await service.seedExercises(
      library((n) => (n === 1 ? 'Przysiad ze sztangą' : `Ćwiczenie ${n}`)),
    );

    expect(exerciseRows(t.raw)[0].name).toBe('Przysiad ze sztangą');
    expect({
      workout_exercises: count('workout_exercises'),
      workout_sets: count('workout_sets'),
      favorite_exercises: count('favorite_exercises'),
      exercise_progress: count('exercise_progress'),
    }).toEqual({
      workout_exercises: 1,
      workout_sets: 1,
      favorite_exercises: 1,
      exercise_progress: 1,
    });
  });

  // A trigger is the only way to fail a chosen row of a real transaction
  // without mocking the service; RAISE(ABORT) fails just that statement.
  test('a failure in the middle of a first seed leaves the library empty', async () => {
    t.raw.exec(
      `CREATE TRIGGER fail_seed BEFORE INSERT ON exercises
       WHEN NEW.id = 'ex_seed_3'
       BEGIN SELECT RAISE(ABORT, 'injected failure'); END`,
    );

    const error = await seedError(service, library());

    expect(error).toBeInstanceOf(ServiceError);
    expect((error as ServiceError).userMessage).toBe(SEED_FAILED);
    expect(count('exercises')).toBe(0);
    expect(logger.error).toHaveBeenCalledWith(
      'ExerciseService.seedExercises failed',
      expect.any(Error),
    );
  });

  test('a failure in the middle of an update leaves every exercise as it was', async () => {
    await service.seedExercises(library());
    const before = exerciseRows(t.raw);
    t.raw.exec(
      `CREATE TRIGGER fail_seed BEFORE UPDATE ON exercises
       WHEN NEW.id = 'ex_seed_3'
       BEGIN SELECT RAISE(ABORT, 'injected failure'); END`,
    );

    const error = await seedError(
      service,
      library((n) => `Nowa nazwa ${n}`),
    );

    expect(error).toBeInstanceOf(ServiceError);
    expect(exerciseRows(t.raw)).toEqual(before);
  });
});

describe('ExerciseService.seedExercises after the connection dies', () => {
  let fresh: TestDb;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockOpenDatabaseAsync.mockReset();
    fresh = createTestDb();
    await runMigrations(fresh.db);
  });

  afterEach(() => {
    setConnection(null);
    fresh.raw.close();
  });

  test('the whole seed runs again on the new connection', async () => {
    const dead = {
      withTransactionAsync: async (task: () => Promise<void>) => task(),
      prepareAsync: async () => {
        throw DEAD_CONNECTION_ERROR;
      },
    };
    setConnection(dead as unknown as SQLiteDatabase);
    mockOpenDatabaseAsync.mockResolvedValueOnce(fresh.db);
    const service = new ExerciseService(db);

    await service.seedExercises(library());

    expect(mockOpenDatabaseAsync).toHaveBeenCalledTimes(1);
    expect(exerciseRows(fresh.raw)).toHaveLength(5);
  });

  // sqlite3_finalize returns the error of the statement's last step, so on
  // device finalizeAsync rejects after a failed executeAsync.
  test('a connection that dies mid-seed is retried even when finalizing fails differently', async () => {
    const dead = {
      withTransactionAsync: async (task: () => Promise<void>) => task(),
      prepareAsync: async () => ({
        executeAsync: async () => {
          throw DEAD_CONNECTION_ERROR;
        },
        finalizeAsync: async () => {
          throw new Error('Error code 1: SQL logic error');
        },
      }),
    };
    setConnection(dead as unknown as SQLiteDatabase);
    mockOpenDatabaseAsync.mockResolvedValueOnce(fresh.db);
    const service = new ExerciseService(db);

    await service.seedExercises(library());

    expect(mockOpenDatabaseAsync).toHaveBeenCalledTimes(1);
    expect(exerciseRows(fresh.raw)).toHaveLength(5);
  });
});
