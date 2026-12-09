import {
  describe,
  test,
  expect,
  jest,
  beforeEach,
  afterEach,
} from '@jest/globals';
import {
  DatabaseMigrationError,
  migrations,
  runMigrations,
} from '@/database/database';
import { LOCAL_USER_ID } from '@/constants/User';
import { logger } from '@/utils/logger';
import { createTestDb, TestDb } from '../helpers/testDb';

jest.mock('@/utils/logger', () => ({
  logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn(), db: jest.fn() },
}));

const userVersion = (t: TestDb) =>
  t.raw.pragma('user_version', { simple: true }) as number;

const tableNames = (t: TestDb) =>
  (
    t.raw
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      )
      .all() as { name: string }[]
  ).map((row) => row.name);

const columnNames = (t: TestDb, table: string) =>
  (
    t.raw.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
  ).map((column) => column.name);

const schemaSql = (t: TestDb) =>
  t.raw
    .prepare('SELECT type, name, sql FROM sqlite_master ORDER BY name')
    .all();

// Bypasses the runner so the runner under test starts from `version`.
// Relies on migrations being append-only: an edit to an old step changes this fixture too.
const migrateTo = (t: TestDb, version: number) => {
  for (const sql of migrations.slice(0, version)) t.raw.exec(sql);
  t.raw.pragma(`user_version = ${version}`);
};

const seedV8Data = (t: TestDb) => {
  t.raw.exec(`
    INSERT INTO exercises (id, name, categories, muscle_groups, is_custom, created_at)
      VALUES ('ex_1', 'Wyciskanie', '["chest"]', '["chest"]', 1, '2026-05-01T10:00:00.000Z');
    INSERT INTO workouts (id, name, date, created_at)
      VALUES ('w_1', 'Push A', '2026-05-01', '2026-05-01T10:00:00.000Z'),
             ('w_2', 'Pull B', '2026-05-02', '2026-05-02T10:00:00.000Z');
    INSERT INTO workout_history
        (id, workout_id, user_id, completed_at, actual_duration, performance_notes, performance_data)
      VALUES ('wh_1', 'w_1', '${LOCAL_USER_ID}', '2026-05-01T11:00:00.000Z', 3600, 'dobrze', '{"version":1,"exercises":[]}'),
             ('wh_2', 'w_2', '${LOCAL_USER_ID}', '2026-05-02T11:00:00.000Z', -1, NULL, NULL);
    INSERT INTO exercise_progress (id, exercise_id, user_id, date, max_weight, total_volume)
      VALUES ('ep_1', 'ex_1', '${LOCAL_USER_ID}', '2026-05-01', 100, 1000);
  `);
};

const historyRows = (t: TestDb) =>
  t.raw
    .prepare(
      `SELECT id, workout_id, workout_name, user_id, completed_at, actual_duration,
              performance_notes, performance_data
       FROM workout_history ORDER BY id`,
    )
    .all();

describe('runMigrations on a real SQLite database', () => {
  let t: TestDb;

  beforeEach(() => {
    jest.clearAllMocks();
    t = createTestDb();
  });

  afterEach(() => {
    if (t.raw.open) t.raw.close();
  });

  describe('fresh install', () => {
    test('reaches the latest version with every table in place', async () => {
      await runMigrations(t.db);

      expect(userVersion(t)).toBe(migrations.length);
      expect(tableNames(t)).toEqual([
        'body_measurements',
        'exercise_progress',
        'exercises',
        'favorite_exercises',
        'periodization_blocks',
        'template_exercises',
        'template_sets',
        'training_plan_weeks',
        'training_plans',
        'user_settings',
        'weekly_plan_days',
        'weekly_plans',
        'weight_entries',
        'workout_exercises',
        'workout_history',
        'workout_sets',
        'workout_templates',
        'workouts',
      ]);
    });

    test('has the columns added by later migrations', async () => {
      await runMigrations(t.db);

      expect(columnNames(t, 'user_settings')).toContain('goal_weight');
      expect(columnNames(t, 'workouts')).toEqual(
        expect.arrayContaining(['is_favorite', 'started_at']),
      );
      expect(columnNames(t, 'weekly_plans')).toContain('is_active');
      expect(columnNames(t, 'workout_history')).toEqual(
        expect.arrayContaining(['workout_name', 'performance_data']),
      );
      expect(columnNames(t, 'exercise_progress')).toContain('workout_name');
    });

    test('deleting a workout keeps its history with a null link', async () => {
      await runMigrations(t.db);
      t.raw.exec(`
        INSERT INTO workouts (id, name, date, created_at)
          VALUES ('w_1', 'Push A', '2026-05-01', '2026-05-01T10:00:00.000Z');
        INSERT INTO workout_history
            (id, workout_id, workout_name, user_id, completed_at, actual_duration)
          VALUES ('wh_1', 'w_1', 'Push A', '${LOCAL_USER_ID}', '2026-05-01T11:00:00.000Z', 3600);
      `);

      t.raw.exec("DELETE FROM workouts WHERE id = 'w_1';");

      expect(
        t.raw
          .prepare('SELECT id, workout_id, workout_name FROM workout_history')
          .all(),
      ).toEqual([{ id: 'wh_1', workout_id: null, workout_name: 'Push A' }]);
    });
  });

  describe('idempotency', () => {
    test('a second start runs no migration and leaves schema and data untouched', async () => {
      await runMigrations(t.db);
      t.raw.exec(`
        INSERT INTO workouts (id, name, date, created_at)
          VALUES ('w_1', 'Push A', '2026-05-01', '2026-05-01T10:00:00.000Z');
      `);
      const schemaBefore = schemaSql(t);
      jest.clearAllMocks();

      await runMigrations(t.db);

      expect(logger.db).not.toHaveBeenCalled();
      expect(userVersion(t)).toBe(migrations.length);
      expect(schemaSql(t)).toEqual(schemaBefore);
      expect(t.raw.prepare('SELECT id, name FROM workouts').all()).toEqual([
        { id: 'w_1', name: 'Push A' },
      ]);
    });
  });

  describe('atomicity of a step', () => {
    test('a statement failing mid-step rolls back the whole step', async () => {
      // An index named like a v1 table makes v1 fail after it has already
      // created most of its tables.
      t.raw.exec(`
        CREATE TABLE obstacle (x INTEGER);
        CREATE INDEX favorite_exercises ON obstacle(x);
      `);

      await expect(runMigrations(t.db)).rejects.toMatchObject({
        name: 'DatabaseMigrationError',
        version: 1,
      });

      expect(userVersion(t)).toBe(0);
      expect(tableNames(t)).toEqual(['obstacle']);
      expect(logger.error).toHaveBeenCalledWith(
        'Migracja v1 nie powiodła się',
        expect.anything(),
      );
    });

    test('the next start retries the failed step and reaches the latest version', async () => {
      t.raw.exec(`
        CREATE TABLE obstacle (x INTEGER);
        CREATE INDEX favorite_exercises ON obstacle(x);
      `);
      await expect(runMigrations(t.db)).rejects.toBeInstanceOf(
        DatabaseMigrationError,
      );
      t.raw.exec('DROP INDEX favorite_exercises;');

      await runMigrations(t.db);

      expect(userVersion(t)).toBe(migrations.length);
      expect(tableNames(t)).toContain('favorite_exercises');
    });

    test('steps before the failing one stay committed', async () => {
      migrateTo(t, 8);
      seedV8Data(t);
      t.raw.exec('ALTER TABLE exercise_progress ADD COLUMN workout_name TEXT;');

      await expect(runMigrations(t.db)).rejects.toMatchObject({
        name: 'DatabaseMigrationError',
        version: 10,
      });

      expect(userVersion(t)).toBe(9);
      expect(columnNames(t, 'workout_history')).toContain('workout_name');
      expect(historyRows(t)).toHaveLength(2);
    });
  });

  describe('upgrade from v8 with data', () => {
    beforeEach(async () => {
      migrateTo(t, 8);
      seedV8Data(t);
      await runMigrations(t.db);
    });

    test('reaches the latest version with no foreign key violations', () => {
      expect(userVersion(t)).toBe(migrations.length);
      expect(t.raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    });

    test('history survives the table rebuild with workout names backfilled', () => {
      expect(historyRows(t)).toEqual([
        {
          id: 'wh_1',
          workout_id: 'w_1',
          workout_name: 'Push A',
          user_id: LOCAL_USER_ID,
          completed_at: '2026-05-01T11:00:00.000Z',
          actual_duration: 3600,
          performance_notes: 'dobrze',
          performance_data: '{"version":1,"exercises":[]}',
        },
        {
          id: 'wh_2',
          workout_id: 'w_2',
          workout_name: 'Pull B',
          user_id: LOCAL_USER_ID,
          completed_at: '2026-05-02T11:00:00.000Z',
          actual_duration: -1,
          performance_notes: null,
          performance_data: null,
        },
      ]);
    });

    test('deleting a workout keeps its history with the name and a null link', () => {
      t.raw.exec("DELETE FROM workouts WHERE id = 'w_1';");

      expect(
        t.raw
          .prepare(
            "SELECT workout_id, workout_name FROM workout_history WHERE id = 'wh_1'",
          )
          .get(),
      ).toEqual({ workout_id: null, workout_name: 'Push A' });
    });

    test('progress rows survive with no workout name backfilled', () => {
      expect(
        t.raw
          .prepare(
            'SELECT id, exercise_id, max_weight, total_volume, workout_name FROM exercise_progress',
          )
          .all(),
      ).toEqual([
        {
          id: 'ep_1',
          exercise_id: 'ex_1',
          max_weight: 100,
          total_volume: 1000,
          workout_name: null,
        },
      ]);
    });

    test('history indexes are recreated after the rebuild', () => {
      const indexes = (
        t.raw.prepare('PRAGMA index_list(workout_history)').all() as {
          name: string;
        }[]
      ).map((index) => index.name);

      expect(indexes).toEqual(
        expect.arrayContaining([
          'idx_workout_history_workout',
          'idx_workout_history_user_date',
        ]),
      );
    });
  });
});
