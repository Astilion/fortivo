import { beforeEach, describe, test, expect } from '@jest/globals';
import { useActiveWorkoutStore } from '@/store/activeWorkoutStore';
import {
  Exercise,
  WorkoutExerciseWithSets,
  WorkoutSet,
} from '@/types/training';
import { deepFreeze } from '../helpers/deepFreeze';

const exercise = (measurementType: Exercise['measurementType']): Exercise => ({
  id: `ex_${measurementType}`,
  name: 'Ćwiczenie',
  categories: [],
  muscleGroups: [],
  measurementType,
  isCustom: false,
  createdAt: new Date(2026, 8, 1),
});

const workoutSet = (id: string, overrides: Partial<WorkoutSet> = {}) => ({
  id,
  reps: 8,
  completed: false,
  ...overrides,
});

const seed = (exercises: WorkoutExerciseWithSets[]) =>
  useActiveWorkoutStore.setState({
    workoutId: 'w_1',
    workoutStartTime: Date.now(),
    exercises,
  });

const setsOf = (exerciseId: string) =>
  useActiveWorkoutStore.getState().exercises?.find((ex) => ex.id === exerciseId)
    ?.sets ?? [];

const apply = (exerciseId: string, sourceSetId: string) =>
  useActiveWorkoutStore.getState().applySetToFollowing(exerciseId, sourceSetId);

describe('activeWorkoutStore.applySetToFollowing', () => {
  beforeEach(() => {
    useActiveWorkoutStore.getState().reset();
  });

  test('copies only to later uncompleted sets', () => {
    seed([
      {
        id: 'we_1',
        exercise: exercise('reps'),
        sets: [
          workoutSet('ws_1', { actualWeight: 50, actualReps: 8 }),
          workoutSet('ws_2', { actualWeight: 60, actualReps: 10 }),
          workoutSet('ws_3', {
            actualWeight: 55,
            actualReps: 6,
            completed: true,
          }),
          workoutSet('ws_4', { actualWeight: 50, actualReps: 8 }),
        ],
      },
    ]);

    expect(apply('we_1', 'ws_2')).toBe(1);

    const [first, , completed, last] = setsOf('we_1');
    expect(first).toMatchObject({ actualWeight: 50, actualReps: 8 });
    expect(completed).toMatchObject({ actualWeight: 55, actualReps: 6 });
    expect(last).toMatchObject({ actualWeight: 60, actualReps: 10 });
  });

  test('leaves RPE and tempo of targets untouched', () => {
    seed([
      {
        id: 'we_1',
        exercise: exercise('reps'),
        sets: [
          workoutSet('ws_1', {
            actualWeight: 60,
            actualReps: 10,
            actualRpe: 9,
            tempo: '3-1-2',
          }),
          workoutSet('ws_2', {
            actualWeight: 50,
            actualReps: 8,
            actualRpe: 7,
            tempo: '2-0-1',
          }),
        ],
      },
    ]);

    apply('we_1', 'ws_1');

    expect(setsOf('we_1')[1]).toMatchObject({
      actualWeight: 60,
      actualReps: 10,
      actualRpe: 7,
      tempo: '2-0-1',
    });
  });

  test('works from a completed source set', () => {
    seed([
      {
        id: 'we_1',
        exercise: exercise('reps'),
        sets: [
          workoutSet('ws_1', {
            actualWeight: 60,
            actualReps: 10,
            completed: true,
          }),
          workoutSet('ws_2', { actualWeight: 50, actualReps: 8 }),
        ],
      },
    ]);

    expect(apply('we_1', 'ws_1')).toBe(1);
    expect(setsOf('we_1')[1]).toMatchObject({
      actualWeight: 60,
      actualReps: 10,
      completed: false,
    });
  });

  test('copies a 0 kg weight', () => {
    seed([
      {
        id: 'we_1',
        exercise: exercise('reps'),
        sets: [
          workoutSet('ws_1', { actualWeight: 0, actualReps: 12 }),
          workoutSet('ws_2', { actualWeight: 20, actualReps: 12 }),
        ],
      },
    ]);

    expect(apply('we_1', 'ws_1')).toBe(1);
    expect(setsOf('we_1')[1].actualWeight).toBe(0);
  });

  test('copies duration, not reps, for timed exercises', () => {
    seed([
      {
        id: 'we_1',
        exercise: exercise('time'),
        sets: [
          workoutSet('ws_1', { actualWeight: 0, actualDuration: 60 }),
          workoutSet('ws_2', { actualWeight: 0, actualDuration: 30 }),
        ],
      },
    ]);

    expect(apply('we_1', 'ws_1')).toBe(1);
    const target = setsOf('we_1')[1];
    expect(target.actualDuration).toBe(60);
    expect(target).not.toHaveProperty('actualReps');
  });

  test('without targets returns 0 and keeps the state reference', () => {
    seed([
      {
        id: 'we_1',
        exercise: exercise('reps'),
        sets: [
          workoutSet('ws_1', { actualWeight: 60, actualReps: 10 }),
          workoutSet('ws_2', { actualWeight: 60, actualReps: 10 }),
          workoutSet('ws_3', {
            actualWeight: 40,
            actualReps: 5,
            completed: true,
          }),
        ],
      },
    ]);
    const before = useActiveWorkoutStore.getState().exercises;

    expect(apply('we_1', 'ws_1')).toBe(0);
    expect(useActiveWorkoutStore.getState().exercises).toBe(before);
  });
});

const twoExercises = (): WorkoutExerciseWithSets[] => [
  {
    id: 'we_1',
    exercise: exercise('reps'),
    sets: [
      workoutSet('ws_1', { actualWeight: 50, actualReps: 8 }),
      workoutSet('ws_2', { actualWeight: 50, actualReps: 8 }),
    ],
  },
  {
    id: 'we_2',
    exercise: exercise('time'),
    sets: [workoutSet('ws_3', { reps: 1, actualDuration: 60 })],
  },
];

describe('activeWorkoutStore reducers', () => {
  beforeEach(() => {
    useActiveWorkoutStore.getState().reset();
  });

  test('startActiveWorkout without a start time uses the current time', () => {
    const before = Date.now();

    useActiveWorkoutStore.getState().startActiveWorkout('w_1');

    const state = useActiveWorkoutStore.getState();
    expect(state.workoutId).toBe('w_1');
    expect(state.workoutStartTime).toBeGreaterThanOrEqual(before);
    expect(state.workoutStartTime).toBeLessThanOrEqual(Date.now());
  });

  test('startActiveWorkout keeps the start time restored from the database', () => {
    useActiveWorkoutStore
      .getState()
      .startActiveWorkout('w_1', 1_700_000_000_000);

    expect(useActiveWorkoutStore.getState().workoutStartTime).toBe(
      1_700_000_000_000,
    );
  });

  test.each(['finishActiveWorkout', 'reset'] as const)(
    '%s clears the workout, exercises and rest timer',
    (action) => {
      seed(twoExercises());
      useActiveWorkoutStore.getState().startRestTimer(1_700_000_090_000);

      useActiveWorkoutStore.getState()[action]();

      expect(useActiveWorkoutStore.getState()).toMatchObject({
        workoutId: null,
        workoutStartTime: null,
        exercises: null,
        restTargetTime: null,
        isResting: false,
      });
    },
  );

  test('setExercises replaces the exercise list', () => {
    seed(twoExercises());
    const replacement = [twoExercises()[1]];

    useActiveWorkoutStore.getState().setExercises(replacement);

    expect(useActiveWorkoutStore.getState().exercises).toBe(replacement);
  });

  test('updateSetValue changes only the target set and does not mutate the previous state', () => {
    seed(deepFreeze(twoExercises()));
    const before = useActiveWorkoutStore.getState().exercises!;

    useActiveWorkoutStore
      .getState()
      .updateSetValue('we_1', 'ws_2', { actualWeight: 0, actualReps: 12 });

    const after = useActiveWorkoutStore.getState().exercises!;
    expect(after[0].sets[1]).toMatchObject({ actualWeight: 0, actualReps: 12 });
    expect(after[0].sets[0]).toBe(before[0].sets[0]);
    expect(after[1]).toBe(before[1]);
    expect(before[0].sets[1]).toMatchObject({
      actualWeight: 50,
      actualReps: 8,
    });
  });

  test('toggleSetCompleted flips the flag and returns the new value', () => {
    seed(deepFreeze(twoExercises()));

    expect(
      useActiveWorkoutStore.getState().toggleSetCompleted('we_1', 'ws_1'),
    ).toBe(true);
    expect(setsOf('we_1')[0].completed).toBe(true);

    expect(
      useActiveWorkoutStore.getState().toggleSetCompleted('we_1', 'ws_1'),
    ).toBe(false);
    expect(setsOf('we_1')[0].completed).toBe(false);
    expect(setsOf('we_1')[1].completed).toBe(false);
  });

  test('addExercise appends even before exercises are loaded', () => {
    const [first, second] = twoExercises();

    useActiveWorkoutStore.getState().addExercise(first);
    useActiveWorkoutStore.getState().addExercise(second);

    expect(
      useActiveWorkoutStore.getState().exercises?.map((ex) => ex.id),
    ).toEqual(['we_1', 'we_2']);
  });

  test('addSet appends the given set to the target exercise only', () => {
    seed(deepFreeze(twoExercises()));
    const newSet = workoutSet('ws_new', { actualWeight: 50, actualReps: 8 });

    useActiveWorkoutStore.getState().addSet('we_1', newSet);

    expect(setsOf('we_1').map((s) => s.id)).toEqual(['ws_1', 'ws_2', 'ws_new']);
    expect(setsOf('we_2').map((s) => s.id)).toEqual(['ws_3']);
  });

  test('removeSet removes only the target set', () => {
    seed(deepFreeze(twoExercises()));

    useActiveWorkoutStore.getState().removeSet('we_1', 'ws_2');

    expect(setsOf('we_1').map((s) => s.id)).toEqual(['ws_1']);
    expect(setsOf('we_2').map((s) => s.id)).toEqual(['ws_3']);
  });

  test('removeExercise removes the exercise with its sets', () => {
    seed(deepFreeze(twoExercises()));

    useActiveWorkoutStore.getState().removeExercise('we_1');

    expect(
      useActiveWorkoutStore.getState().exercises?.map((ex) => ex.id),
    ).toEqual(['we_2']);
  });

  test('startRestTimer and stopRestTimer drive the rest state', () => {
    useActiveWorkoutStore.getState().startRestTimer(1_700_000_090_000);
    expect(useActiveWorkoutStore.getState()).toMatchObject({
      restTargetTime: 1_700_000_090_000,
      isResting: true,
    });

    useActiveWorkoutStore.getState().stopRestTimer();
    expect(useActiveWorkoutStore.getState()).toMatchObject({
      restTargetTime: null,
      isResting: false,
    });
  });
});
