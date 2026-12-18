import {
  describe,
  test,
  expect,
  jest,
  beforeEach,
  afterEach,
} from '@jest/globals';
import { UNKNOWN_DURATION } from '@/constants/activeWorkout';
import { LOCAL_USER_ID } from '@/constants/User';
import { runMigrations } from '@/database/database';
import { hasCompletedSets, WorkoutService } from '@/services/workoutService';
import {
  Exercise,
  PerformanceSnapshot,
  PerformanceSnapshotSet,
  WorkoutExerciseWithSets,
  WorkoutSet,
} from '@/types/training';
import { ServiceError } from '@/utils/errors';
import { logger } from '@/utils/logger';
import { createTestDb, TestDb } from '../helpers/testDb';

jest.mock('@/utils/logger', () => ({
  logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn(), db: jest.fn() },
}));

const mockDb = {
  getFirstAsync: jest.fn<(...args: any[]) => Promise<any>>(),
  getAllAsync: jest.fn<(...args: any[]) => Promise<any>>(),
  runAsync: jest.fn<(...args: any[]) => Promise<any>>(),
  withTransactionAsync: jest.fn(async (task: () => Promise<void>) => task()),
};

const service = new WorkoutService(mockDb as any);

const STARTED_AT = '2026-09-20T16:00:00.000Z';

const set = (completed: boolean): WorkoutSet => ({
  id: `ws_${Math.random()}`,
  reps: 10,
  weight: 100,
  completed,
  actualReps: 10,
  actualWeight: 100,
});

const exercise = (sets: WorkoutSet[]): WorkoutExerciseWithSets => ({
  id: 'we_1',
  exercise: {
    id: 'ex_1',
    name: 'Przysiad',
    categories: [],
    muscleGroups: [],
    measurementType: 'reps',
    isCustom: false,
    createdAt: new Date(STARTED_AT),
  },
  sets,
});

const sqlCalls = () =>
  mockDb.runAsync.mock.calls.map(([sql]) => String(sql).replace(/\s+/g, ' '));

const indexOfSql = (fragment: string) =>
  sqlCalls().findIndex((sql) => sql.includes(fragment));

const mockActiveWorkout = (isActive = 1) =>
  mockDb.getFirstAsync.mockResolvedValueOnce({
    name: 'FBW A',
    started_at: STARTED_AT,
    is_active: isActive,
  });

describe('hasCompletedSets', () => {
  test('is true when at least one set was completed', () => {
    expect(hasCompletedSets([exercise([set(false), set(true)])])).toBe(true);
  });

  test('is false when no set was completed', () => {
    expect(hasCompletedSets([exercise([set(false), set(false)])])).toBe(false);
  });

  test('is false for an empty session', () => {
    expect(hasCompletedSets([])).toBe(false);
  });
});

describe('resolveStaleActiveWorkout', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  test('archives a session with completed sets, then deactivates it', async () => {
    mockActiveWorkout();
    jest
      .spyOn(service, 'getWorkoutExercises')
      .mockResolvedValue([exercise([set(true), set(false)])]);

    const outcome = await service.resolveStaleActiveWorkout('workout_1');

    expect(outcome).toBe('archived');

    const historyCall = mockDb.runAsync.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO workout_history'),
    );
    const params = historyCall?.[1] as unknown[];
    expect(params[4]).toBe(STARTED_AT);
    expect(params[5]).toBe(UNKNOWN_DURATION);

    const historyIdx = indexOfSql('INSERT INTO workout_history');
    const progressIdx = indexOfSql('INSERT INTO exercise_progress');
    const deactivateIdx = indexOfSql(
      'UPDATE workouts SET is_active = 0, started_at = NULL',
    );
    expect(historyIdx).toBeGreaterThanOrEqual(0);
    expect(progressIdx).toBeGreaterThan(historyIdx);
    expect(deactivateIdx).toBeGreaterThan(progressIdx);
    expect(indexOfSql('UPDATE workout_sets')).toBe(-1);
  });

  test('clears a session with no completed sets', async () => {
    mockActiveWorkout();
    jest
      .spyOn(service, 'getWorkoutExercises')
      .mockResolvedValue([exercise([set(false), set(false)])]);

    const outcome = await service.resolveStaleActiveWorkout('workout_1');

    expect(outcome).toBe('cleared');
    expect(indexOfSql('INSERT INTO workout_history')).toBe(-1);
    expect(indexOfSql('UPDATE workout_sets')).toBeGreaterThanOrEqual(0);
    expect(
      indexOfSql('UPDATE workouts SET is_active = 0, started_at = NULL'),
    ).toBeGreaterThanOrEqual(0);
  });

  test('writes nothing when the workout is no longer active', async () => {
    mockActiveWorkout(0);
    const spy = jest.spyOn(service, 'getWorkoutExercises');

    const outcome = await service.resolveStaleActiveWorkout('workout_1');

    expect(outcome).toBe('cleared');
    expect(spy).not.toHaveBeenCalled();
    expect(mockDb.runAsync).not.toHaveBeenCalled();
  });

  test('finishWorkout ends in the same deactivation as the archive path', async () => {
    mockActiveWorkout();
    mockDb.getFirstAsync.mockResolvedValueOnce(null);

    await service.finishWorkout('workout_1', [exercise([set(true)])]);

    const calls = sqlCalls();
    expect(calls[calls.length - 1]).toContain(
      'UPDATE workouts SET is_active = 0, started_at = NULL',
    );
    expect(indexOfSql('SET actual_reps = NULL')).toBe(-1);
  });
});

describe('getCompletedWorkoutsThisWeek', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('maps unknown duration to null', async () => {
    const row = (id: string, actualDuration: number) => ({
      id,
      workout_id: 'workout_1',
      workout_name: 'FBW A',
      user_id: 'local_user',
      completed_at: STARTED_AT,
      actual_duration: actualDuration,
      performance_notes: null,
      performance_data: null,
    });
    mockDb.getAllAsync.mockResolvedValueOnce([
      row('wh_1', UNKNOWN_DURATION),
      row('wh_2', 45),
    ]);

    const rows = await service.getCompletedWorkoutsThisWeek(1);

    expect(rows.map((r) => r.actual_duration)).toEqual([null, 45]);
  });
});

describe('getWorkoutHistoryDetails', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('counts volume only from completed sets and hides unknown duration', async () => {
    const snapshot: PerformanceSnapshot = {
      version: 1,
      exercises: [
        {
          exerciseId: 'ex_1',
          name: 'Przysiad',
          measurementType: 'reps',
          sets: [true, true, false, false].map((completed) => ({
            completed,
            reps: 10,
            weight: 100,
            rpe: null,
            tempo: null,
            duration: null,
            distance: null,
            actualReps: 10,
            actualWeight: 100,
            actualRpe: null,
            actualDuration: null,
            actualDistance: null,
          })),
        },
      ],
    };
    mockDb.getFirstAsync.mockResolvedValueOnce({
      id: 'wh_1',
      workout_id: 'workout_1',
      workout_name: 'FBW A',
      user_id: 'local_user',
      completed_at: STARTED_AT,
      actual_duration: UNKNOWN_DURATION,
      performance_notes: null,
      performance_data: JSON.stringify(snapshot),
    });

    const details = await service.getWorkoutHistoryDetails('wh_1');

    expect(details.stats.totalVolume).toBe(2000);
    expect(details.stats.completedSets).toBe(2);
    expect(details.stats.totalSets).toBe(4);
    expect(details.actualDuration).toBeNull();
  });
});

const CATALOG = {
  ex_squat: { name: 'Przysiad', measurementType: 'reps' },
  ex_bench: { name: 'Wyciskanie leżąc', measurementType: 'reps' },
  ex_plank: { name: 'Deska', measurementType: 'time' },
  ex_run: { name: 'Bieg', measurementType: 'distance' },
} as const;

type CatalogId = keyof typeof CATALOG;
type PlannedExercise = [CatalogId, Partial<WorkoutSet>[]];

interface LiveSetRow {
  id: string;
  workout_exercise_id: string;
  exercise_id: string;
  completed: number;
  actual_reps: number | null;
  actual_weight: number | null;
  actual_rpe: number | null;
  actual_duration: number | null;
  actual_distance: number | null;
}

const catalogExercise = (id: CatalogId): Exercise => ({
  id,
  name: CATALOG[id].name,
  measurementType: CATALOG[id].measurementType,
  categories: [],
  muscleGroups: [],
  isCustom: false,
  createdAt: new Date(STARTED_AT),
});

const seedCatalog = (t: TestDb) => {
  const insert = t.raw.prepare(
    `INSERT INTO exercises (id, name, categories, muscle_groups, measurement_type, created_at)
     VALUES (?, ?, '[]', '[]', ?, ?)`,
  );
  for (const [id, { name, measurementType }] of Object.entries(CATALOG)) {
    insert.run(id, name, measurementType, STARTED_AT);
  }
};

const toPlan = (plan: PlannedExercise[]): WorkoutExerciseWithSets[] =>
  plan.map(([exerciseId, sets], i) => ({
    id: `plan_${i}`,
    exercise: catalogExercise(exerciseId),
    sets: sets.map((s, j) => ({
      id: `plan_${i}_${j}`,
      reps: 8,
      completed: false,
      ...s,
    })),
  }));

const createPlannedWorkout = async (
  service: WorkoutService,
  name: string,
  plan: PlannedExercise[],
) => {
  const { id } = await service.createWorkout({
    name,
    date: new Date(STARTED_AT),
    completed: false,
  });
  await service.saveWorkoutExercises(id, toPlan(plan));
  return id;
};

const withPerformed = (
  exercises: WorkoutExerciseWithSets[],
  performed: Partial<WorkoutSet>[][],
): WorkoutExerciseWithSets[] =>
  exercises.map((ex, i) => ({
    ...ex,
    sets: ex.sets.map((s, j) => ({ ...s, ...performed[i]?.[j] })),
  }));

const performSession = async (
  service: WorkoutService,
  workoutId: string,
  performed: Partial<WorkoutSet>[][],
) => {
  await service.setActiveWorkout(workoutId);
  const exercises = await service.getWorkoutExercises(workoutId);
  await service.finishWorkout(workoutId, withPerformed(exercises, performed));
};

const liveSets = (t: TestDb, workoutId: string) =>
  t.raw
    .prepare(
      `SELECT ws.*, we.exercise_id FROM workout_sets ws
       JOIN workout_exercises we ON we.id = ws.workout_exercise_id
       WHERE we.workout_id = ?
       ORDER BY we.exercise_order, ws.set_order`,
    )
    .all(workoutId) as LiveSetRow[];

const actualsOf = (row: LiveSetRow) => ({
  reps: row.actual_reps,
  weight: row.actual_weight,
  rpe: row.actual_rpe,
  duration: row.actual_duration,
  distance: row.actual_distance,
});

const NO_ACTUALS = {
  reps: null,
  weight: null,
  rpe: null,
  duration: null,
  distance: null,
};

const snapshotSet = (
  overrides: Partial<PerformanceSnapshotSet> = {},
): PerformanceSnapshotSet => ({
  completed: true,
  reps: 8,
  weight: 60,
  rpe: null,
  tempo: null,
  duration: null,
  distance: null,
  actualReps: null,
  actualWeight: null,
  actualRpe: null,
  actualDuration: null,
  actualDistance: null,
  ...overrides,
});

const squatSnapshot = (actualWeight: number) =>
  JSON.stringify({
    version: 1,
    exercises: [
      {
        exerciseId: 'ex_squat',
        name: 'Przysiad',
        measurementType: 'reps',
        sets: [snapshotSet({ actualReps: 5, actualWeight })],
      },
    ],
  } satisfies PerformanceSnapshot);

const SECRET_NAME = 'Sekretny przysiad';

const squatWithSets = (sets: unknown) =>
  JSON.stringify({
    version: 1,
    exercises: [
      {
        exerciseId: 'ex_squat',
        name: SECRET_NAME,
        measurementType: 'reps',
        sets,
      },
    ],
  });

const CORRUPT_SNAPSHOTS: [label: string, json: string, reason: string][] = [
  ['no exercises', '{"version":1}', 'exercises is not an array'],
  [
    'exercises not an array',
    '{"version":1,"exercises":{}}',
    'exercises is not an array',
  ],
  ['sets not an array', squatWithSets(null), 'sets is not an array'],
  [
    'an exercise not an object',
    '{"version":1,"exercises":[null]}',
    'exercise is not an object',
  ],
  ['a set not an object', squatWithSets([null]), 'set is not an object'],
];

// JSON.stringify drops Error.message, so errors are flattened by hand.
const loggedErrorText = () =>
  jest
    .mocked(logger.error)
    .mock.calls.map(([message, error]) =>
      [
        message,
        error instanceof Error
          ? `${error.message} ${error.stack}`
          : JSON.stringify(error),
      ].join(' '),
    )
    .join('\n');

const insertHistory = (
  t: TestDb,
  id: string,
  workoutId: string,
  completedAt: string,
  performanceData: string | null,
) => {
  t.raw
    .prepare(
      `INSERT INTO workout_history
         (id, workout_id, workout_name, user_id, completed_at, actual_duration, performance_data)
       VALUES (?, ?, 'FBW A', ?, ?, 60, ?)`,
    )
    .run(id, workoutId, LOCAL_USER_ID, completedAt, performanceData);
};

describe('WorkoutService on a real SQLite database', () => {
  let t: TestDb;
  let workoutService: WorkoutService;

  beforeEach(async () => {
    jest.clearAllMocks();
    t = createTestDb();
    await runMigrations(t.db);
    seedCatalog(t);
    workoutService = new WorkoutService(t.db);
  });

  afterEach(() => {
    t.raw.close();
  });

  describe('activation prefills last session (setActiveWorkout)', () => {
    test('opens with the values done last time, with nothing checked off', async () => {
      const id = await createPlannedWorkout(workoutService, 'FBW A', [
        ['ex_squat', [{ weight: 60 }, { weight: 60 }]],
        ['ex_plank', [{ reps: 1, duration: 30 }]],
      ]);
      await performSession(workoutService, id, [
        [
          { completed: true, actualReps: 8, actualWeight: 100, actualRpe: 8 },
          { completed: true, actualReps: 6, actualWeight: 105 },
        ],
        [{ completed: true, actualDuration: 45 }],
      ]);

      await workoutService.setActiveWorkout(id);

      const sets = liveSets(t, id);
      expect(sets.map(actualsOf)).toEqual([
        { ...NO_ACTUALS, reps: 8, weight: 100, rpe: 8 },
        { ...NO_ACTUALS, reps: 6, weight: 105 },
        { ...NO_ACTUALS, duration: 45 },
      ]);
      expect(sets.map((s) => s.completed)).toEqual([0, 0, 0]);
    });

    test('a zero done last time is prefilled as 0, not left empty', async () => {
      const id = await createPlannedWorkout(workoutService, 'FBW A', [
        ['ex_squat', [{ weight: 20 }]],
      ]);
      await performSession(workoutService, id, [
        [{ completed: true, actualReps: 0, actualWeight: 0 }],
      ]);

      await workoutService.setActiveWorkout(id);

      expect(actualsOf(liveSets(t, id)[0])).toEqual({
        ...NO_ACTUALS,
        reps: 0,
        weight: 0,
      });
    });

    test('prefills from the most recent session that has a snapshot', async () => {
      const id = await createPlannedWorkout(workoutService, 'FBW A', [
        ['ex_squat', [{ weight: 60 }]],
      ]);
      // Inserted oldest first so that rowid order alone would pick the wrong row.
      insertHistory(
        t,
        'wh_old',
        id,
        '2026-09-03T18:00:00.000Z',
        squatSnapshot(100),
      );
      insertHistory(
        t,
        'wh_new',
        id,
        '2026-09-10T18:00:00.000Z',
        squatSnapshot(110),
      );
      insertHistory(t, 'wh_legacy', id, '2026-09-12T18:00:00.000Z', null);

      await workoutService.setActiveWorkout(id);

      expect(liveSets(t, id)[0].actual_weight).toBe(110);
    });

    test('after a plan edit only matching sets are prefilled, new ones stay empty', async () => {
      const id = await createPlannedWorkout(workoutService, 'FBW A', [
        ['ex_squat', [{ weight: 60 }]],
        ['ex_plank', [{ reps: 1, duration: 30 }]],
      ]);
      await performSession(workoutService, id, [
        [{ completed: true, actualReps: 5, actualWeight: 100 }],
        [{ completed: true, actualDuration: 45 }],
      ]);
      await workoutService.saveWorkoutExercises(
        id,
        toPlan([
          ['ex_bench', [{ weight: 40 }]],
          ['ex_squat', [{ weight: 60 }, { weight: 65 }]],
        ]),
      );

      await workoutService.setActiveWorkout(id);

      const sets = liveSets(t, id);
      expect(sets.map((s) => [s.exercise_id, actualsOf(s)])).toEqual([
        ['ex_bench', NO_ACTUALS],
        ['ex_squat', { ...NO_ACTUALS, reps: 5, weight: 100 }],
        ['ex_squat', NO_ACTUALS],
      ]);
    });

    test('the same exercise twice in a workout is prefilled in order, each from its own entry', async () => {
      const id = await createPlannedWorkout(workoutService, 'FBW A', [
        ['ex_squat', [{ weight: 60 }]],
        ['ex_bench', [{ weight: 40 }]],
        ['ex_squat', [{ weight: 50 }]],
      ]);
      await performSession(workoutService, id, [
        [{ completed: true, actualReps: 5, actualWeight: 100 }],
        [{ completed: true, actualReps: 8, actualWeight: 50 }],
        [{ completed: true, actualReps: 12, actualWeight: 70 }],
      ]);

      await workoutService.setActiveWorkout(id);

      expect(liveSets(t, id).map((s) => s.actual_weight)).toEqual([
        100, 50, 70,
      ]);
    });

    test('without a finished session leftovers of a discarded session are cleared', async () => {
      const id = await createPlannedWorkout(workoutService, 'FBW A', [
        ['ex_squat', [{ weight: 60 }]],
      ]);
      t.raw
        .prepare('UPDATE workout_sets SET actual_weight = 99, completed = 1')
        .run();

      await workoutService.setActiveWorkout(id);

      const set = liveSets(t, id)[0];
      expect(actualsOf(set)).toEqual(NO_ACTUALS);
      expect(set.completed).toBe(0);
    });

    test('the activated workout becomes the only active one, with a start time', async () => {
      const other = await createPlannedWorkout(workoutService, 'Push B', [
        ['ex_bench', [{ weight: 40 }]],
      ]);
      const id = await createPlannedWorkout(workoutService, 'FBW A', [
        ['ex_squat', [{ weight: 60 }]],
      ]);
      await workoutService.setActiveWorkout(other);

      await workoutService.setActiveWorkout(id);

      expect(
        t.raw
          .prepare('SELECT id, started_at FROM workouts WHERE is_active = 1')
          .all(),
      ).toEqual([{ id, started_at: expect.any(String) }]);
    });

    test('a corrupt snapshot falls back to planned values instead of blocking the start', async () => {
      const id = await createPlannedWorkout(workoutService, 'FBW A', [
        ['ex_squat', [{ weight: 60 }]],
      ]);
      insertHistory(t, 'wh_1', id, '2026-09-10T18:00:00.000Z', '{"version":1,');

      await workoutService.setActiveWorkout(id);

      expect(actualsOf(liveSets(t, id)[0])).toEqual(NO_ACTUALS);
      expect((await workoutService.getActiveWorkout())?.id).toBe(id);
      expect(logger.error).toHaveBeenCalledWith(
        'WorkoutService.readPerformanceSnapshot failed',
        expect.objectContaining({ message: 'wh_1: invalid JSON' }),
      );
    });

    test.each(CORRUPT_SNAPSHOTS)(
      'a snapshot with %s falls back to planned values',
      async (_label, performanceData, reason) => {
        const id = await createPlannedWorkout(workoutService, 'FBW A', [
          ['ex_squat', [{ weight: 60 }]],
        ]);
        insertHistory(
          t,
          'wh_1',
          id,
          '2026-09-10T18:00:00.000Z',
          performanceData,
        );

        await workoutService.setActiveWorkout(id);

        expect(actualsOf(liveSets(t, id)[0])).toEqual(NO_ACTUALS);
        expect((await workoutService.getActiveWorkout())?.id).toBe(id);
        expect(logger.error).toHaveBeenCalledWith(
          'WorkoutService.readPerformanceSnapshot failed',
          expect.objectContaining({ message: `wh_1: ${reason}` }),
        );
        expect(loggedErrorText()).not.toContain(SECRET_NAME);
      },
    );

    test('a corrupt latest snapshot does not fall back to an older one', async () => {
      const id = await createPlannedWorkout(workoutService, 'FBW A', [
        ['ex_squat', [{ weight: 60 }]],
      ]);
      insertHistory(
        t,
        'wh_old',
        id,
        '2026-09-03T18:00:00.000Z',
        squatSnapshot(100),
      );
      insertHistory(
        t,
        'wh_new',
        id,
        '2026-09-10T18:00:00.000Z',
        '{"version":1}',
      );

      await workoutService.setActiveWorkout(id);

      expect(actualsOf(liveSets(t, id)[0])).toEqual(NO_ACTUALS);
    });
  });

  describe('history is an immutable snapshot', () => {
    test('repeating the workout does not change an earlier history entry', async () => {
      const id = await createPlannedWorkout(workoutService, 'FBW A', [
        ['ex_squat', [{ weight: 60 }]],
      ]);
      await performSession(workoutService, id, [
        [{ completed: true, actualReps: 5, actualWeight: 100 }],
      ]);
      const [first] = await workoutService.getWorkoutHistory();

      await performSession(workoutService, id, [
        [{ completed: true, actualReps: 3, actualWeight: 120 }],
      ]);

      const details = await workoutService.getWorkoutHistoryDetails(first.id);
      expect(details.exercises[0].sets[0]).toMatchObject({
        completed: true,
        actualReps: 5,
        actualWeight: 100,
      });
      expect(details.stats.totalVolume).toBe(500);
      expect(liveSets(t, id)[0].actual_weight).toBe(120);
    });

    test('an entry stays readable after its workout is deleted', async () => {
      const id = await createPlannedWorkout(workoutService, 'FBW A', [
        ['ex_squat', [{ weight: 60 }]],
      ]);
      await performSession(workoutService, id, [
        [{ completed: true, actualReps: 5, actualWeight: 100 }],
      ]);
      const [entry] = await workoutService.getWorkoutHistory();

      await workoutService.deleteWorkout(id);

      const details = await workoutService.getWorkoutHistoryDetails(entry.id);
      expect(details.workoutId).toBeNull();
      expect(details.workoutName).toBe('FBW A');
      expect(details.exercises[0].exercise.name).toBe('Przysiad');
      expect(details.exercises[0].sets[0]).toMatchObject({
        actualReps: 5,
        actualWeight: 100,
      });
    });

    test('an entry with a corrupt snapshot still opens, with no exercises', async () => {
      const id = await createPlannedWorkout(workoutService, 'FBW A', [
        ['ex_squat', [{ weight: 60 }]],
      ]);
      insertHistory(t, 'wh_1', id, '2026-09-10T18:00:00.000Z', 'not json');

      const details = await workoutService.getWorkoutHistoryDetails('wh_1');

      expect(details.workoutName).toBe('FBW A');
      expect(details.exercises).toEqual([]);
    });

    test.each(CORRUPT_SNAPSHOTS)(
      'an entry with a snapshot with %s opens with no exercises',
      async (_label, performanceData, reason) => {
        const id = await createPlannedWorkout(workoutService, 'FBW A', [
          ['ex_squat', [{ weight: 60 }]],
        ]);
        insertHistory(
          t,
          'wh_1',
          id,
          '2026-09-10T18:00:00.000Z',
          performanceData,
        );

        const details = await workoutService.getWorkoutHistoryDetails('wh_1');

        expect(details.workoutName).toBe('FBW A');
        expect(details.exercises).toEqual([]);
        expect(details.stats).toEqual({
          totalVolume: 0,
          completedSets: 0,
          totalSets: 0,
        });
        expect(logger.error).toHaveBeenCalledWith(
          'WorkoutService.readPerformanceSnapshot failed',
          expect.objectContaining({ message: `wh_1: ${reason}` }),
        );
      },
    );
  });

  describe('autosave of the active workout (saveActiveWorkoutSnapshot)', () => {
    const startSession = async () => {
      const id = await createPlannedWorkout(workoutService, 'FBW A', [
        ['ex_squat', [{ weight: 60 }, { weight: 60 }]],
        ['ex_bench', [{ weight: 40 }]],
      ]);
      // Created later, so it owns the highest rowids: a DELETE + reinsert of
      // the session rows cannot get their old rowids back.
      const other = await createPlannedWorkout(workoutService, 'Push B', [
        ['ex_bench', [{ weight: 40 }, { weight: 40 }]],
      ]);
      await workoutService.setActiveWorkout(id);
      return {
        id,
        other,
        exercises: await workoutService.getWorkoutExercises(id),
      };
    };

    const rowIdentities = (workoutId: string) =>
      t.raw
        .prepare(
          `SELECT we.id, we.rowid FROM workout_exercises we WHERE we.workout_id = ?
           UNION ALL
           SELECT ws.id, ws.rowid FROM workout_sets ws
           JOIN workout_exercises we ON we.id = ws.workout_exercise_id
           WHERE we.workout_id = ?
           ORDER BY 1`,
        )
        .all(workoutId, workoutId) as { id: string; rowid: number }[];

    test('saving again updates the same rows instead of replacing them', async () => {
      const { id, exercises } = await startSession();
      const before = rowIdentities(id);

      await workoutService.saveActiveWorkoutSnapshot(
        id,
        withPerformed(exercises, [[{ actualWeight: 100 }]]),
      );
      await workoutService.saveActiveWorkoutSnapshot(
        id,
        withPerformed(exercises, [[{ actualWeight: 102, completed: true }]]),
      );

      expect(rowIdentities(id)).toEqual(before);
      expect(liveSets(t, id)[0]).toMatchObject({
        actual_weight: 102,
        completed: 1,
      });
    });

    test('a zero typed in during the session is stored as 0', async () => {
      const { id, exercises } = await startSession();

      await workoutService.saveActiveWorkoutSnapshot(
        id,
        withPerformed(exercises, [[{ actualReps: 0, actualWeight: 0 }]]),
      );

      expect(actualsOf(liveSets(t, id)[0])).toEqual({
        ...NO_ACTUALS,
        reps: 0,
        weight: 0,
      });
    });

    test('a removed set is deleted and the remaining rows stay untouched', async () => {
      const { id, exercises } = await startSession();
      const [squat, bench] = exercises;
      const before = rowIdentities(id);

      await workoutService.saveActiveWorkoutSnapshot(id, [
        { ...squat, sets: [squat.sets[1]] },
        bench,
      ]);

      expect(rowIdentities(id)).toEqual(
        before.filter((row) => row.id !== squat.sets[0].id),
      );
    });

    test('a removed exercise disappears together with its sets', async () => {
      const { id, exercises } = await startSession();
      const [squat, bench] = exercises;

      await workoutService.saveActiveWorkoutSnapshot(id, [bench]);

      expect(
        t.raw
          .prepare('SELECT id FROM workout_exercises WHERE workout_id = ?')
          .all(id),
      ).toEqual([{ id: bench.id }]);
      expect(
        t.raw
          .prepare('SELECT id FROM workout_sets WHERE workout_exercise_id = ?')
          .all(squat.id),
      ).toEqual([]);
    });

    test('an exercise added during the session is saved with its sets', async () => {
      const { id, exercises } = await startSession();
      const added: WorkoutExerciseWithSets = {
        id: 'we_added',
        exercise: catalogExercise('ex_plank'),
        sets: [
          {
            id: 'ws_added',
            reps: 1,
            duration: 30,
            completed: true,
            actualDuration: 40,
          },
        ],
      };

      await workoutService.saveActiveWorkoutSnapshot(id, [...exercises, added]);

      expect(liveSets(t, id).at(-1)).toMatchObject({
        id: 'ws_added',
        workout_exercise_id: 'we_added',
        exercise_id: 'ex_plank',
        completed: 1,
        actual_duration: 40,
      });
    });

    test('reordering exercises keeps their rows and stores the new order', async () => {
      const { id, exercises } = await startSession();
      const [squat, bench] = exercises;
      const before = rowIdentities(id);

      await workoutService.saveActiveWorkoutSnapshot(id, [bench, squat]);

      expect(rowIdentities(id)).toEqual(before);
      expect(
        t.raw
          .prepare(
            `SELECT id, exercise_order FROM workout_exercises
             WHERE workout_id = ? ORDER BY exercise_order`,
          )
          .all(id),
      ).toEqual([
        { id: bench.id, exercise_order: 0 },
        { id: squat.id, exercise_order: 1 },
      ]);
    });

    test.each([
      ['every exercise is removed', (): WorkoutExerciseWithSets[] => []],
      [
        'some exercises are kept',
        (exercises: WorkoutExerciseWithSets[]) => exercises.slice(1),
      ],
    ])('pruning never touches another workout when %s', async (_, keep) => {
      const { id, other, exercises } = await startSession();
      const otherBefore = rowIdentities(other);

      await workoutService.saveActiveWorkoutSnapshot(id, keep(exercises));

      expect(liveSets(t, id)).toHaveLength(
        keep(exercises).flatMap((ex) => ex.sets).length,
      );
      expect(rowIdentities(other)).toEqual(otherBefore);
    });
  });

  describe('finishing is all-or-nothing (finishWorkout)', () => {
    const FINISH_FAILED = 'Nie udało się zapisać zakończonego treningu';

    const count = (table: string) =>
      (
        t.raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as {
          n: number;
        }
      ).n;

    const workoutRow = (id: string) =>
      t.raw
        .prepare('SELECT is_active, started_at FROM workouts WHERE id = ?')
        .get(id) as { is_active: number; started_at: string | null };

    // A trigger is the only way to fail a chosen step of a real transaction
    // without mocking the service; RAISE(ABORT) fails just that statement.
    const failDeactivation = () =>
      t.raw.exec(
        `CREATE TRIGGER fail_deactivation BEFORE UPDATE OF is_active ON workouts
         WHEN NEW.is_active = 0
         BEGIN SELECT RAISE(ABORT, 'injected failure'); END`,
      );

    const finishError = (id: string, exercises: WorkoutExerciseWithSets[]) =>
      workoutService
        .finishWorkout(id, exercises)
        .then(() => null)
        .catch((error: unknown) => error);

    const startSession = async () => {
      const id = await createPlannedWorkout(workoutService, 'FBW A', [
        ['ex_squat', [{ weight: 60 }, { weight: 60 }]],
        ['ex_bench', [{ weight: 40 }, { weight: 40 }]],
        ['ex_plank', [{ reps: 1, duration: 30 }]],
      ]);
      await workoutService.setActiveWorkout(id);
      const done = withPerformed(await workoutService.getWorkoutExercises(id), [
        [
          { completed: true, actualReps: 5, actualWeight: 100 },
          { completed: true, actualReps: 5, actualWeight: 105 },
        ],
        [
          { completed: true, actualReps: 8, actualWeight: 50 },
          { completed: false, actualReps: 8, actualWeight: 80 },
        ],
        [{ completed: true, actualDuration: 60 }],
      ]);
      return { id, done, before: liveSets(t, id), started: workoutRow(id) };
    };

    test('a failure at the last step leaves no history, no progress and the session still active', async () => {
      const { id, done, before, started } = await startSession();
      failDeactivation();

      const error = await finishError(id, done);

      expect(error).toBeInstanceOf(ServiceError);
      expect(error).toMatchObject({
        userMessage: FINISH_FAILED,
        originalError: expect.objectContaining({
          message: expect.stringContaining('injected failure'),
        }),
      });
      expect(count('workout_history')).toBe(0);
      expect(count('exercise_progress')).toBe(0);
      expect(workoutRow(id)).toEqual(started);
      expect(started.is_active).toBe(1);
      expect(liveSets(t, id)).toEqual(before);
      expect(logger.error).toHaveBeenCalledWith(
        'WorkoutService.finishWorkout failed',
        (error as ServiceError).originalError,
      );
    });

    test('an exercise the database rejects undoes the sets already written', async () => {
      const { id, done, before, started } = await startSession();
      const unknown: WorkoutExerciseWithSets = {
        id: 'we_unknown',
        exercise: { ...catalogExercise('ex_squat'), id: 'ex_unknown' },
        sets: [{ id: 'ws_unknown', reps: 5, completed: true }],
      };

      const error = await finishError(id, [...done, unknown]);

      expect(error).toMatchObject({
        userMessage: FINISH_FAILED,
        originalError: expect.objectContaining({
          message: expect.stringContaining('FOREIGN KEY'),
        }),
      });
      expect(liveSets(t, id)).toEqual(before);
      expect(count('workout_history')).toBe(0);
      expect(count('exercise_progress')).toBe(0);
      expect(workoutRow(id)).toEqual(started);
    });

    test('a retry after a failure saves the session exactly once', async () => {
      const { id, done } = await startSession();
      failDeactivation();
      await finishError(id, done);
      t.raw.exec('DROP TRIGGER fail_deactivation');

      await workoutService.finishWorkout(id, done);

      const history = await workoutService.getWorkoutHistory();
      expect(history).toHaveLength(1);
      expect(count('exercise_progress')).toBe(2);
      expect(workoutRow(id)).toEqual({ is_active: 0, started_at: null });
      const details = await workoutService.getWorkoutHistoryDetails(
        history[0].id,
      );
      expect(
        details.exercises.map((ex) =>
          ex.sets.map((s) => [s.completed, s.actualWeight]),
        ),
      ).toEqual([
        [
          [true, 100],
          [true, 105],
        ],
        [
          [true, 50],
          [false, 80],
        ],
        [[true, undefined]],
      ]);
    });

    test('finishing an already finished session adds nothing', async () => {
      const { id, done } = await startSession();
      await workoutService.finishWorkout(id, done);
      const finished = liveSets(t, id);

      await workoutService.finishWorkout(
        id,
        withPerformed(done, [[{ actualWeight: 999 }]]),
      );

      expect(count('workout_history')).toBe(1);
      expect(count('exercise_progress')).toBe(2);
      expect(liveSets(t, id)).toEqual(finished);
      expect(workoutRow(id)).toEqual({ is_active: 0, started_at: null });
    });

    test('progress keeps best weight, volume of completed sets and the workout name', async () => {
      const { id, done } = await startSession();

      await workoutService.finishWorkout(id, done);

      const [entry] = await workoutService.getWorkoutHistory();
      const completedAt = (
        t.raw
          .prepare('SELECT completed_at FROM workout_history WHERE id = ?')
          .get(entry.id) as { completed_at: string }
      ).completed_at;
      expect(
        t.raw
          .prepare(
            `SELECT exercise_id, user_id, date, max_weight, total_volume,
                    personal_record, workout_name
             FROM exercise_progress ORDER BY exercise_id`,
          )
          .all(),
      ).toEqual([
        {
          exercise_id: 'ex_bench',
          user_id: LOCAL_USER_ID,
          date: completedAt,
          max_weight: 50,
          total_volume: 400,
          personal_record: 1,
          workout_name: 'FBW A',
        },
        {
          exercise_id: 'ex_squat',
          user_id: LOCAL_USER_ID,
          date: completedAt,
          max_weight: 105,
          total_volume: 1025,
          personal_record: 1,
          workout_name: 'FBW A',
        },
      ]);
    });

    test('a later session is a record only where it beats the best weight', async () => {
      const { id, done } = await startSession();
      await workoutService.finishWorkout(id, done);
      await workoutService.setActiveWorkout(id);

      await workoutService.finishWorkout(
        id,
        withPerformed(await workoutService.getWorkoutExercises(id), [
          [{ completed: true, actualReps: 5, actualWeight: 105 }],
          [{ completed: true, actualReps: 8, actualWeight: 55 }],
        ]),
      );

      expect(
        t.raw
          .prepare(
            `SELECT exercise_id, max_weight, personal_record FROM exercise_progress
             ORDER BY exercise_id, rowid`,
          )
          .all(),
      ).toEqual([
        { exercise_id: 'ex_bench', max_weight: 50, personal_record: 1 },
        { exercise_id: 'ex_bench', max_weight: 55, personal_record: 1 },
        { exercise_id: 'ex_squat', max_weight: 105, personal_record: 1 },
        { exercise_id: 'ex_squat', max_weight: 105, personal_record: 0 },
      ]);
    });
  });

  describe('edit form opens on last session values (getWorkoutExercisesForEdit)', () => {
    test('the five planned numbers come from last session, everything else from the plan', async () => {
      const id = await createPlannedWorkout(workoutService, 'FBW A', [
        [
          'ex_squat',
          [
            {
              reps: 8,
              weight: 60,
              rpe: 7,
              tempo: '3-1-1-0',
              restTime: 90,
              notes: 'pauza na dole',
            },
          ],
        ],
        ['ex_plank', [{ reps: 1, duration: 30 }]],
        ['ex_run', [{ reps: 1, distance: 1000 }]],
      ]);
      await performSession(workoutService, id, [
        [{ completed: true, actualReps: 10, actualWeight: 70, actualRpe: 9 }],
        [{ completed: true, actualDuration: 45 }],
        [{ completed: true, actualDistance: 1200 }],
      ]);
      const live = await workoutService.getWorkoutExercises(id);

      const edit = await workoutService.getWorkoutExercisesForEdit(id);

      expect(edit.map((ex) => ex.sets[0])).toEqual([
        { ...live[0].sets[0], reps: 10, weight: 70, rpe: 9 },
        { ...live[1].sets[0], duration: 45 },
        { ...live[2].sets[0], distance: 1200 },
      ]);
      expect(edit[0].sets[0]).toMatchObject({
        tempo: '3-1-1-0',
        restTime: 90,
        notes: 'pauza na dole',
      });
    });

    test('a zero done last time overlays as 0, a missing value keeps the plan', async () => {
      const id = await createPlannedWorkout(workoutService, 'FBW A', [
        ['ex_squat', [{ reps: 8, weight: 20, rpe: 7 }]],
      ]);
      await performSession(workoutService, id, [
        [{ completed: true, actualReps: 12, actualWeight: 0 }],
      ]);

      const [squat] = await workoutService.getWorkoutExercisesForEdit(id);

      expect(squat.sets[0]).toMatchObject({ reps: 12, weight: 0, rpe: 7 });
    });

    test('duplicates match in order and sets added after the session keep the plan', async () => {
      const id = await createPlannedWorkout(workoutService, 'FBW A', [
        ['ex_squat', [{ weight: 60 }]],
        ['ex_bench', [{ weight: 40 }]],
        ['ex_squat', [{ weight: 50 }]],
      ]);
      await performSession(workoutService, id, [
        [{ completed: true, actualReps: 5, actualWeight: 100 }],
        [{ completed: true, actualReps: 8, actualWeight: 50 }],
        [{ completed: true, actualReps: 12, actualWeight: 70 }],
      ]);
      await workoutService.saveWorkoutExercises(
        id,
        toPlan([
          ['ex_squat', [{ weight: 60 }, { weight: 65 }]],
          ['ex_bench', [{ weight: 40 }]],
          ['ex_squat', [{ weight: 50 }]],
        ]),
      );

      const edit = await workoutService.getWorkoutExercisesForEdit(id);

      expect(edit.map((ex) => ex.sets.map((s) => s.weight))).toEqual([
        [100, 65],
        [50],
        [70],
      ]);
    });

    test('without a finished session the plan is returned unchanged', async () => {
      const id = await createPlannedWorkout(workoutService, 'FBW A', [
        ['ex_squat', [{ weight: 60 }]],
      ]);

      expect(await workoutService.getWorkoutExercisesForEdit(id)).toEqual(
        await workoutService.getWorkoutExercises(id),
      );
    });

    test('a corrupt snapshot returns the plan unchanged', async () => {
      const id = await createPlannedWorkout(workoutService, 'FBW A', [
        ['ex_squat', [{ weight: 60 }]],
      ]);
      insertHistory(t, 'wh_1', id, '2026-09-10T18:00:00.000Z', 'not json');

      expect(await workoutService.getWorkoutExercisesForEdit(id)).toEqual(
        await workoutService.getWorkoutExercises(id),
      );
    });

    test.each(CORRUPT_SNAPSHOTS)(
      'a snapshot with %s returns the plan unchanged',
      async (_label, performanceData) => {
        const id = await createPlannedWorkout(workoutService, 'FBW A', [
          ['ex_squat', [{ weight: 60 }]],
        ]);
        insertHistory(
          t,
          'wh_1',
          id,
          '2026-09-10T18:00:00.000Z',
          performanceData,
        );

        expect(await workoutService.getWorkoutExercisesForEdit(id)).toEqual(
          await workoutService.getWorkoutExercises(id),
        );
      },
    );
  });
});

const HOUR_MS = 60 * 60 * 1000;

type WeekWindowCase = {
  label: string;
  weekStartsOn: number;
  now: Date;
  start: Date;
  end: Date;
  hours: number;
};

const WEEK_WINDOW_CASES: WeekWindowCase[] = [
  {
    label: 'a regular Monday-start week',
    weekStartsOn: 1,
    now: new Date(2026, 11, 16, 12, 0),
    start: new Date(2026, 11, 14),
    end: new Date(2026, 11, 21),
    hours: 168,
  },
  {
    label: 'a regular Sunday-start week, late on Saturday',
    weekStartsOn: 0,
    now: new Date(2026, 11, 19, 23, 30),
    start: new Date(2026, 11, 13),
    end: new Date(2026, 11, 20),
    hours: 168,
  },
  {
    label: 'a regular Saturday-start week',
    weekStartsOn: 6,
    now: new Date(2026, 11, 18, 8, 0),
    start: new Date(2026, 11, 12),
    end: new Date(2026, 11, 19),
    hours: 168,
  },
  {
    label: 'a Monday-start week with the spring DST change',
    weekStartsOn: 1,
    now: new Date(2026, 2, 29, 12, 0),
    start: new Date(2026, 2, 23),
    end: new Date(2026, 2, 30),
    hours: 167,
  },
  {
    label: 'a Monday-start week with the autumn DST change',
    weekStartsOn: 1,
    now: new Date(2026, 9, 25, 12, 0),
    start: new Date(2026, 9, 19),
    end: new Date(2026, 9, 26),
    hours: 169,
  },
  {
    label: 'a Sunday-start week opening on the spring DST change',
    weekStartsOn: 0,
    now: new Date(2026, 2, 29, 12, 0),
    start: new Date(2026, 2, 29),
    end: new Date(2026, 3, 5),
    hours: 167,
  },
  {
    label: 'a Sunday-start week opening on the autumn DST change',
    weekStartsOn: 0,
    now: new Date(2026, 9, 31, 20, 0),
    start: new Date(2026, 9, 25),
    end: new Date(2026, 10, 1),
    hours: 169,
  },
];

describe('the "this week" window on a real SQLite database', () => {
  let t: TestDb;
  let workoutService: WorkoutService;

  const insertCompletedAt = (id: string, completedAt: Date) => {
    t.raw
      .prepare(
        `INSERT INTO workout_history
           (id, workout_id, workout_name, user_id, completed_at, actual_duration)
         VALUES (?, NULL, 'FBW A', ?, ?, 60)`,
      )
      .run(id, LOCAL_USER_ID, completedAt.toISOString());
  };

  const insertInsideBoundaries = ({ start, end }: WeekWindowCase) => {
    insertCompletedAt('wh_at_start', start);
    insertCompletedAt('wh_before_end', new Date(end.getTime() - 1));
  };

  const insertOutsideBoundaries = ({ start, end }: WeekWindowCase) => {
    insertCompletedAt('wh_before_start', new Date(start.getTime() - 1));
    insertCompletedAt('wh_at_end', end);
  };

  beforeEach(async () => {
    t = createTestDb();
    await runMigrations(t.db);
    workoutService = new WorkoutService(t.db);
  });

  afterEach(() => {
    jest.useRealTimers();
    t.raw.close();
  });

  test.each(WEEK_WINDOW_CASES.map((c) => [c.label, c] as const))(
    'the fixture for %s spans the expected number of hours',
    (_label, { start, end, hours }) => {
      expect((end.getTime() - start.getTime()) / HOUR_MS).toBe(hours);
    },
  );

  test.each(WEEK_WINDOW_CASES.map((c) => [c.label, c] as const))(
    'getWorkoutsThisWeek in %s counts from local midnight of the first day up to, not including, local midnight seven days later',
    async (_label, c) => {
      jest.useFakeTimers({ now: c.now });

      // Checked in two steps: a window shifted by an hour loses one entry at the
      // start and gains one at the end, so a single count would still be 2.
      insertInsideBoundaries(c);
      expect(await workoutService.getWorkoutsThisWeek(c.weekStartsOn)).toBe(2);

      insertOutsideBoundaries(c);
      expect(await workoutService.getWorkoutsThisWeek(c.weekStartsOn)).toBe(2);
    },
  );

  test.each(WEEK_WINDOW_CASES.map((c) => [c.label, c] as const))(
    'getCompletedWorkoutsThisWeek in %s returns only entries inside the local week',
    async (_label, c) => {
      insertInsideBoundaries(c);
      insertOutsideBoundaries(c);
      jest.useFakeTimers({ now: c.now });

      const rows = await workoutService.getCompletedWorkoutsThisWeek(
        c.weekStartsOn,
      );

      expect(rows.map((row) => row.id).sort()).toEqual([
        'wh_at_start',
        'wh_before_end',
      ]);
    },
  );
});
