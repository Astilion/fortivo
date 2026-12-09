import * as SQLite from 'expo-sqlite';
import { logger } from '@/utils/logger';

export const DB_NAME = 'fortivo.db';

// Migration failure on startup; AppProvider routes to the recovery screen.
export class DatabaseMigrationError extends Error {
  readonly version: number;
  readonly cause?: unknown;

  constructor(version: number, cause?: unknown) {
    super(`Migracja v${version} nie powiodła się`);
    this.name = 'DatabaseMigrationError';
    this.version = version;
    this.cause = cause;
  }
}

export const migrations: string[] = [
  // ─── v1: Full Schema ──────────────────────────────────────────────
  `
  CREATE TABLE IF NOT EXISTS exercises (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_en TEXT,
    categories TEXT NOT NULL,
    muscle_groups TEXT NOT NULL,
    instructions TEXT,
    equipment TEXT,
    difficulty TEXT CHECK(difficulty IN ('Początkujący', 'Średniozaawansowany', 'Zaawansowany')),
    measurement_type TEXT CHECK(measurement_type IN ('reps', 'time', 'distance')) DEFAULT 'reps',
    is_custom INTEGER DEFAULT 0,
    user_id TEXT,
    photo TEXT,
    video TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS workout_templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    user_id TEXT NOT NULL,
    is_public INTEGER DEFAULT 0,
    tags TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS workouts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    date TEXT NOT NULL,
    duration INTEGER,
    notes TEXT,
    tags TEXT,
    completed INTEGER DEFAULT 0,
    template_id TEXT,
    display_order INTEGER DEFAULT 0,
    is_active INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (template_id) REFERENCES workout_templates(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS workout_exercises (
    id TEXT PRIMARY KEY,
    workout_id TEXT NOT NULL,
    exercise_id TEXT NOT NULL,
    exercise_order INTEGER NOT NULL,
    superset_group TEXT,
    notes TEXT,
    FOREIGN KEY (workout_id) REFERENCES workouts(id) ON DELETE CASCADE,
    FOREIGN KEY (exercise_id) REFERENCES exercises(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS workout_sets (
    id TEXT PRIMARY KEY,
    workout_exercise_id TEXT NOT NULL,
    set_order INTEGER NOT NULL,
    reps INTEGER NOT NULL,
    weight REAL,
    rpe REAL,
    tempo TEXT,
    rest_time INTEGER,
    completed INTEGER DEFAULT 0,
    notes TEXT,
    actual_reps INTEGER,
    actual_weight REAL,
    actual_rpe REAL,
    duration INTEGER,
    distance REAL,
    actual_duration INTEGER,
    actual_distance REAL,
    FOREIGN KEY (workout_exercise_id) REFERENCES workout_exercises(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS weekly_plans (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    week_number INTEGER,
    notes TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS weekly_plan_days (
    id TEXT PRIMARY KEY,
    weekly_plan_id TEXT NOT NULL,
    day_of_week INTEGER NOT NULL CHECK(day_of_week BETWEEN 0 AND 6),
    day_name TEXT,
    workout_id TEXT,
    is_rest_day INTEGER DEFAULT 0,
    FOREIGN KEY (weekly_plan_id) REFERENCES weekly_plans(id) ON DELETE CASCADE,
    FOREIGN KEY (workout_id) REFERENCES workouts(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS training_plans (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    user_id TEXT NOT NULL,
    is_active INTEGER DEFAULT 0,
    start_date TEXT,
    end_date TEXT,
    goal TEXT,
    tags TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS training_plan_weeks (
    id TEXT PRIMARY KEY,
    training_plan_id TEXT NOT NULL,
    week_number INTEGER NOT NULL,
    weekly_plan_id TEXT NOT NULL,
    notes TEXT,
    intensity_multiplier REAL DEFAULT 1.0,
    volume_multiplier REAL DEFAULT 1.0,
    FOREIGN KEY (training_plan_id) REFERENCES training_plans(id) ON DELETE CASCADE,
    FOREIGN KEY (weekly_plan_id) REFERENCES weekly_plans(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS template_exercises (
    id TEXT PRIMARY KEY,
    template_id TEXT NOT NULL,
    exercise_id TEXT NOT NULL,
    exercise_order INTEGER NOT NULL,
    superset_group TEXT,
    notes TEXT,
    FOREIGN KEY (template_id) REFERENCES workout_templates(id) ON DELETE CASCADE,
    FOREIGN KEY (exercise_id) REFERENCES exercises(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS template_sets (
    id TEXT PRIMARY KEY,
    template_exercise_id TEXT NOT NULL,
    set_order INTEGER NOT NULL,
    reps INTEGER NOT NULL,
    weight REAL,
    rpe REAL,
    tempo TEXT,
    rest_time INTEGER,
    notes TEXT,
    FOREIGN KEY (template_exercise_id) REFERENCES template_exercises(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS exercise_progress (
    id TEXT PRIMARY KEY,
    exercise_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    date TEXT NOT NULL,
    max_weight REAL NOT NULL,
    total_volume REAL NOT NULL,
    estimated_one_rep_max REAL,
    personal_record INTEGER DEFAULT 0,
    FOREIGN KEY (exercise_id) REFERENCES exercises(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS workout_history (
    id TEXT PRIMARY KEY,
    workout_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    completed_at TEXT NOT NULL,
    actual_duration INTEGER NOT NULL,
    performance_notes TEXT,
    FOREIGN KEY (workout_id) REFERENCES workouts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS user_settings (
    user_id TEXT PRIMARY KEY,
    preferred_weight_unit TEXT CHECK(preferred_weight_unit IN ('kg', 'lbs')) DEFAULT 'kg',
    default_rest_time INTEGER DEFAULT 90,
    track_rpe INTEGER DEFAULT 1,
    track_tempo INTEGER DEFAULT 0,
    track_rest_time INTEGER DEFAULT 1,
    week_starts_on INTEGER DEFAULT 1 CHECK(week_starts_on BETWEEN 0 AND 6)
  );

  CREATE TABLE IF NOT EXISTS periodization_blocks (
    id TEXT PRIMARY KEY,
    training_plan_id TEXT NOT NULL,
    phase TEXT CHECK(phase IN ('hypertrophy', 'strength', 'power', 'deload', 'peaking')),
    weeks INTEGER NOT NULL,
    description TEXT,
    block_order INTEGER NOT NULL,
    FOREIGN KEY (training_plan_id) REFERENCES training_plans(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS favorite_exercises (
    user_id TEXT NOT NULL,
    exercise_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, exercise_id),
    FOREIGN KEY (exercise_id) REFERENCES exercises(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_exercises_categories ON exercises(categories);
  CREATE INDEX IF NOT EXISTS idx_exercises_custom ON exercises(is_custom);
  CREATE INDEX IF NOT EXISTS idx_exercises_user ON exercises(user_id);
  CREATE INDEX IF NOT EXISTS idx_workout_exercises_workout ON workout_exercises(workout_id);
  CREATE INDEX IF NOT EXISTS idx_workout_exercises_exercise ON workout_exercises(exercise_id);
  CREATE INDEX IF NOT EXISTS idx_workout_sets_workout_exercise ON workout_sets(workout_exercise_id);
  CREATE INDEX IF NOT EXISTS idx_workouts_date ON workouts(date);
  CREATE INDEX IF NOT EXISTS idx_workouts_display_order ON workouts(display_order);
  CREATE INDEX IF NOT EXISTS idx_workouts_active ON workouts(is_active);
  CREATE INDEX IF NOT EXISTS idx_workouts_template ON workouts(template_id);
  CREATE INDEX IF NOT EXISTS idx_weekly_plan_days_plan ON weekly_plan_days(weekly_plan_id);
  CREATE INDEX IF NOT EXISTS idx_weekly_plan_days_workout ON weekly_plan_days(workout_id);
  CREATE INDEX IF NOT EXISTS idx_training_plan_weeks_plan ON training_plan_weeks(training_plan_id);
  CREATE INDEX IF NOT EXISTS idx_training_plan_weeks_weekly_plan ON training_plan_weeks(weekly_plan_id);
  CREATE INDEX IF NOT EXISTS idx_training_plans_user ON training_plans(user_id);
  CREATE INDEX IF NOT EXISTS idx_training_plans_active ON training_plans(is_active);
  CREATE INDEX IF NOT EXISTS idx_workout_templates_user ON workout_templates(user_id);
  CREATE INDEX IF NOT EXISTS idx_workout_templates_public ON workout_templates(is_public);
  CREATE INDEX IF NOT EXISTS idx_template_exercises_template ON template_exercises(template_id);
  CREATE INDEX IF NOT EXISTS idx_template_sets_template_exercise ON template_sets(template_exercise_id);
  CREATE INDEX IF NOT EXISTS idx_exercise_progress_exercise ON exercise_progress(exercise_id);
  CREATE INDEX IF NOT EXISTS idx_exercise_progress_user_date ON exercise_progress(user_id, date);
  CREATE INDEX IF NOT EXISTS idx_workout_history_workout ON workout_history(workout_id);
  CREATE INDEX IF NOT EXISTS idx_workout_history_user_date ON workout_history(user_id, completed_at);
  CREATE INDEX IF NOT EXISTS idx_favorite_exercises_user ON favorite_exercises(user_id);
  CREATE INDEX IF NOT EXISTS idx_favorite_exercises_exercise ON favorite_exercises(exercise_id);
  `,

  // ─── v2: Weight Tracking ────────────────────────────────────────────────────
  `
  CREATE TABLE IF NOT EXISTS weight_entries (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    weight REAL NOT NULL,
    date TEXT NOT NULL,
    notes TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_weight_entries_user_date ON weight_entries(user_id, date);
  `,

  // ─── v3: Weight goal ───────────────────────────────────────────────────────
  `
  ALTER TABLE user_settings ADD COLUMN goal_weight REAL;
  `,

  // ─── v4: Body measurements ────────────────────────────────────────────────────
  `
  CREATE TABLE IF NOT EXISTS body_measurements (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    date TEXT NOT NULL,
    body_part TEXT NOT NULL,
    value REAL NOT NULL,
    notes TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_body_measurements_user_date ON body_measurements(user_id, date);
  `,

  // ─── v5: Workout favourites ───────────────────────────────────────
  `
ALTER TABLE workouts ADD COLUMN is_favorite INTEGER DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_workouts_favorite ON workouts(is_favorite);
`,

  // ---- v6: Weekly plans ---------------------------------
  `ALTER TABLE weekly_plans ADD COLUMN is_active INTEGER DEFAULT 0;
 CREATE INDEX IF NOT EXISTS idx_weekly_plans_active ON weekly_plans(is_active);
`,

  // ─── v7: Active workout started_at timestamp ──────────────────────
  `
  ALTER TABLE workouts ADD COLUMN started_at TEXT;
  `,

  // ─── v8: Immutable per-session performance snapshot ───────────────
  `
  ALTER TABLE workout_history ADD COLUMN performance_data TEXT;
  `,

  // ─── v9: Decouple history from workout ────────────────────────────
  // SET NULL + denormalized name so history survives workout deletion.
  `
  CREATE TABLE workout_history_new (
    id TEXT PRIMARY KEY,
    workout_id TEXT,
    workout_name TEXT,
    user_id TEXT NOT NULL,
    completed_at TEXT NOT NULL,
    actual_duration INTEGER NOT NULL,
    performance_notes TEXT,
    performance_data TEXT,
    FOREIGN KEY (workout_id) REFERENCES workouts(id) ON DELETE SET NULL
  );
  INSERT INTO workout_history_new
    (id, workout_id, workout_name, user_id, completed_at, actual_duration, performance_notes, performance_data)
  SELECT wh.id, wh.workout_id, w.name, wh.user_id, wh.completed_at, wh.actual_duration,
         wh.performance_notes, wh.performance_data
  FROM workout_history wh
  LEFT JOIN workouts w ON wh.workout_id = w.id;
  DROP TABLE workout_history;
  ALTER TABLE workout_history_new RENAME TO workout_history;
  CREATE INDEX IF NOT EXISTS idx_workout_history_workout ON workout_history(workout_id);
  CREATE INDEX IF NOT EXISTS idx_workout_history_user_date ON workout_history(user_id, completed_at);
  `,

  // ─── v10: Denormalize workout name onto exercise_progress ─────────
  `
  ALTER TABLE exercise_progress ADD COLUMN workout_name TEXT;
  `,
];

// ─── Migration runner ─────────────────────────────────────────────────────────

export const applyConnectionPragmas = async (db: SQLite.SQLiteDatabase) => {
  await db.execAsync('PRAGMA journal_mode = WAL;');
  await db.execAsync('PRAGMA foreign_keys = ON;');
};

export const runMigrations = async (db: SQLite.SQLiteDatabase) => {
  await applyConnectionPragmas(db);

  const result = await db.getFirstAsync<{ user_version: number }>(
    'PRAGMA user_version',
  );
  const currentVersion = result?.user_version ?? 0;

  if (currentVersion >= migrations.length) return;

  for (let i = currentVersion; i < migrations.length; i++) {
    const version = i + 1;

    try {
      await db.withTransactionAsync(async () => {
        await db.execAsync(migrations[i]);
        await db.execAsync(`PRAGMA user_version = ${version}`);
      });
    } catch (error) {
      logger.error(`Migracja v${version} nie powiodła się`, error);
      throw new DatabaseMigrationError(version, error);
    }

    logger.db(`Migracja v${version} zakończona`);
  }
};

export const initDatabase = async () => {
  const db = await SQLite.openDatabaseAsync(DB_NAME);
  try {
    await runMigrations(db);
  } catch (error) {
    // deleteDatabaseAsync (recovery reset) fails on an open connection.
    if (error instanceof DatabaseMigrationError) {
      await db.closeAsync().catch(() => {});
    }
    throw error;
  }
  return db;
};

export const generateId = (prefix: string) => {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
};

export default initDatabase;
