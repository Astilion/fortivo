import {
  describe,
  test,
  expect,
  jest,
  beforeEach,
  afterEach,
} from '@jest/globals';
import { runMigrations } from '@/database/database';
import { WeeklyPlanService } from '@/services/weeklyPlanService';
import { WorkoutService } from '@/services/workoutService';
import { PlanDayInput } from '@/types/training';
import { ServiceError } from '@/utils/errors';
import { logger } from '@/utils/logger';
import { createTestDb, TestDb } from '../helpers/testDb';

jest.mock('@/utils/logger', () => ({
  logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn(), db: jest.fn() },
}));

const SAVE_FAILED = 'Nie udało się zapisać planu tygodniowego';

describe('saving a weekly plan is all-or-nothing (savePlanWithDays)', () => {
  let t: TestDb;
  let planService: WeeklyPlanService;
  let pushId: string;
  let pullId: string;

  beforeEach(async () => {
    jest.clearAllMocks();
    t = createTestDb();
    await runMigrations(t.db);
    planService = new WeeklyPlanService(t.db);
    const workoutService = new WorkoutService(t.db);
    const create = async (name: string) =>
      (
        await workoutService.createWorkout({
          name,
          date: new Date('2026-09-20T16:00:00.000Z'),
          completed: false,
        })
      ).id;
    pushId = await create('Push');
    pullId = await create('Pull');
  });

  afterEach(() => {
    t.raw.close();
  });

  const originalDays = (): PlanDayInput[] => [
    { dayOfWeek: 0, workoutId: pushId, isRestDay: false },
    { dayOfWeek: 2, workoutId: pullId, isRestDay: false },
    { dayOfWeek: 4, dayName: 'Regeneracja', isRestDay: true },
  ];

  const dayRows = () =>
    t.raw
      .prepare(
        `SELECT id, weekly_plan_id, day_of_week, day_name, workout_id, is_rest_day
         FROM weekly_plan_days ORDER BY weekly_plan_id, day_of_week`,
      )
      .all();

  const planRows = () =>
    t.raw.prepare('SELECT id, name, is_active FROM weekly_plans').all();

  const saveError = (
    planId: string | null,
    name: string,
    days: PlanDayInput[],
  ) =>
    planService
      .savePlanWithDays(planId, name, days)
      .then(() => null)
      .catch((error: unknown) => error);

  const brokenEdits: [string, () => PlanDayInput[], string][] = [
    [
      'a day outside the week',
      () => [
        { dayOfWeek: 1, workoutId: pullId, isRestDay: false },
        { dayOfWeek: 7, isRestDay: true },
      ],
      'CHECK constraint',
    ],
    [
      'a day pointing at a missing workout',
      () => [
        { dayOfWeek: 1, workoutId: pullId, isRestDay: false },
        { dayOfWeek: 3, workoutId: 'workout_missing', isRestDay: false },
      ],
      'FOREIGN KEY',
    ],
  ];

  test.each(brokenEdits)(
    'an edit with %s keeps the old name and every old day',
    async (_, days, cause) => {
      const planId = await planService.savePlanWithDays(
        null,
        'PPL',
        originalDays(),
      );
      await planService.setWeeklyPlanActive(planId);
      const plansBefore = planRows();
      const daysBefore = dayRows();

      const error = await saveError(planId, 'PPL v2', days());

      expect(error).toBeInstanceOf(ServiceError);
      expect(error).toMatchObject({
        userMessage: SAVE_FAILED,
        originalError: expect.objectContaining({
          message: expect.stringContaining(cause),
        }),
      });
      expect(planRows()).toEqual(plansBefore);
      expect(dayRows()).toEqual(daysBefore);
      expect((await planService.getActivePlan())?.days).toHaveLength(3);
      expect(logger.error).toHaveBeenCalledWith(
        'WeeklyPlanService.savePlanWithDays failed',
        (error as ServiceError).originalError,
      );
    },
  );

  test('a failed new plan leaves no plan and no days behind', async () => {
    const existing = await planService.savePlanWithDays(
      null,
      'PPL',
      originalDays(),
    );
    const daysBefore = dayRows();

    const error = await saveError(null, 'FBW', [
      { dayOfWeek: 1, workoutId: pushId, isRestDay: false },
      { dayOfWeek: 9, isRestDay: true },
    ]);

    expect(error).toMatchObject({ userMessage: SAVE_FAILED });
    expect(planRows()).toEqual([{ id: existing, name: 'PPL', is_active: 0 }]);
    expect(dayRows()).toEqual(daysBefore);
  });

  test('a retry after a failure leaves exactly the new days', async () => {
    const planId = await planService.savePlanWithDays(
      null,
      'PPL',
      originalDays(),
    );
    await saveError(planId, 'PPL v2', [
      { dayOfWeek: 1, workoutId: pullId, isRestDay: false },
      { dayOfWeek: 7, isRestDay: true },
    ]);

    await planService.savePlanWithDays(planId, 'PPL v2', [
      { dayOfWeek: 1, workoutId: pullId, isRestDay: false },
      { dayOfWeek: 5, isRestDay: true },
    ]);

    const plan = await planService.getWeeklyPlan(planId);
    expect(plan?.name).toBe('PPL v2');
    expect(
      plan?.days.map((d) => [
        d.dayOfWeek,
        d.workout?.name ?? null,
        d.isRestDay,
      ]),
    ).toEqual([
      [1, 'Pull', false],
      [5, null, true],
    ]);
    expect(dayRows()).toHaveLength(2);
  });
});

describe('reading a weekly plan (getWeeklyPlan)', () => {
  let t: TestDb;
  let planService: WeeklyPlanService;
  let workoutService: WorkoutService;
  let pushId: string;
  let pullId: string;

  beforeEach(async () => {
    jest.clearAllMocks();
    t = createTestDb();
    await runMigrations(t.db);
    planService = new WeeklyPlanService(t.db);
    workoutService = new WorkoutService(t.db);
    const create = async (name: string) =>
      (
        await workoutService.createWorkout({
          name,
          date: new Date('2026-09-20T16:00:00.000Z'),
          completed: false,
        })
      ).id;
    pushId = await create('Push');
    pullId = await create('Pull');
  });

  afterEach(() => {
    t.raw.close();
  });

  const savePlan = () =>
    planService.savePlanWithDays(null, 'PPL', [
      { dayOfWeek: 1, workoutId: pushId, isRestDay: false },
      { dayOfWeek: 3, workoutId: pullId, isRestDay: false },
      { dayOfWeek: 5, dayName: 'Regeneracja', isRestDay: true },
    ]);

  test('a day with a workout carries only its id and name', async () => {
    const plan = await planService.getWeeklyPlan(await savePlan());

    expect(plan?.days[0]).toStrictEqual({
      id: expect.any(String),
      dayOfWeek: 1,
      dayName: undefined,
      isRestDay: false,
      workout: { id: pushId, name: 'Push' },
    });
  });

  test('a rest day has no workout', async () => {
    const plan = await planService.getWeeklyPlan(await savePlan());

    expect(plan?.days[2]).toMatchObject({
      dayOfWeek: 5,
      dayName: 'Regeneracja',
      isRestDay: true,
      workout: null,
    });
  });

  test('a day whose workout was deleted stays in the plan without a workout', async () => {
    const planId = await savePlan();
    await planService.setWeeklyPlanActive(planId);

    await workoutService.deleteWorkout(pullId);

    const plan = await planService.getActivePlan();
    expect(
      plan?.days.map((d) => [d.dayOfWeek, d.workout, d.isRestDay]),
    ).toEqual([
      [1, { id: pushId, name: 'Push' }, false],
      [3, null, false],
      [5, null, true],
    ]);
  });
});
