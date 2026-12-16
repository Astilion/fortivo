import { beforeEach, describe, test, expect } from '@jest/globals';
import { useWorkoutStore } from '@/store/workoutStore';
import {
  Exercise,
  WorkoutExerciseWithSets,
  WorkoutSet,
} from '@/types/training';
import { deepFreeze } from '../helpers/deepFreeze';

const exercise = (
  id: string,
  measurementType: Exercise['measurementType'] = 'reps',
): Exercise => ({
  id,
  name: 'Ćwiczenie',
  categories: [],
  muscleGroups: [],
  measurementType,
  isCustom: false,
  createdAt: new Date(2026, 8, 1),
});

const plannedSet = (
  id: string,
  overrides: Partial<WorkoutSet> = {},
): WorkoutSet => ({
  id,
  reps: 8,
  weight: 50,
  completed: false,
  ...overrides,
});

const threeExercises = (): WorkoutExerciseWithSets[] => [
  {
    id: 'we_1',
    exercise: exercise('ex_1'),
    sets: [plannedSet('ws_1'), plannedSet('ws_2')],
    isExpanded: false,
  },
  {
    id: 'we_2',
    exercise: exercise('ex_2'),
    sets: [plannedSet('ws_3')],
    isExpanded: true,
  },
  {
    id: 'we_3',
    exercise: exercise('ex_3'),
    sets: [plannedSet('ws_4')],
    isExpanded: false,
  },
];

const exercises = () => useWorkoutStore.getState().draft.exercises;
const exerciseIds = () => exercises().map((ex) => ex.id);
const setsOf = (exerciseId: string) =>
  exercises().find((ex) => ex.id === exerciseId)?.sets ?? [];

describe('workoutStore reducers', () => {
  beforeEach(() => {
    useWorkoutStore.getState().clearDraft();
    useWorkoutStore.getState().clearPendingExercise();
  });

  test('setWorkoutName keeps the exercises', () => {
    useWorkoutStore.getState().setExercises(threeExercises());

    useWorkoutStore.getState().setWorkoutName('Push');

    expect(useWorkoutStore.getState().draft.name).toBe('Push');
    expect(exerciseIds()).toEqual(['we_1', 'we_2', 'we_3']);
  });

  test('addExercise appends a collapsed exercise with one default set and collapses the rest', () => {
    useWorkoutStore.getState().setExercises(deepFreeze(threeExercises()));

    useWorkoutStore.getState().addExercise(exercise('ex_new'));

    const added = exercises()[3];
    expect(added.exercise.id).toBe('ex_new');
    expect(added.id).toMatch(/^we_/);
    expect(added.isExpanded).toBe(false);
    expect(added.sets).toHaveLength(1);
    expect(added.sets[0]).toMatchObject({
      reps: 8,
      weight: 0,
      completed: false,
    });
    expect(exercises().every((ex) => ex.isExpanded === false)).toBe(true);
  });

  test('removeExercise removes only the target exercise', () => {
    useWorkoutStore.getState().setExercises(deepFreeze(threeExercises()));

    useWorkoutStore.getState().removeExercise('we_2');

    expect(exerciseIds()).toEqual(['we_1', 'we_3']);
  });

  test('clearDraft empties the name and the exercises', () => {
    useWorkoutStore.getState().setWorkoutName('Push');
    useWorkoutStore.getState().setExercises(threeExercises());

    useWorkoutStore.getState().clearDraft();

    expect(useWorkoutStore.getState().draft).toEqual({
      name: '',
      exercises: [],
    });
  });

  test('setExercises replaces the list and keeps the name', () => {
    useWorkoutStore.getState().setWorkoutName('Push');
    const replacement = threeExercises();

    useWorkoutStore.getState().setExercises(replacement);

    expect(useWorkoutStore.getState().draft.name).toBe('Push');
    expect(exercises()).toBe(replacement);
  });

  test('toggleExpanded expands the target and collapses the others', () => {
    useWorkoutStore.getState().setExercises(deepFreeze(threeExercises()));

    useWorkoutStore.getState().toggleExpanded('we_3');

    expect(exercises().map((ex) => ex.isExpanded)).toEqual([
      false,
      false,
      true,
    ]);
  });

  test('toggleExpanded on the expanded exercise collapses everything', () => {
    useWorkoutStore.getState().setExercises(deepFreeze(threeExercises()));

    useWorkoutStore.getState().toggleExpanded('we_2');

    expect(exercises().map((ex) => ex.isExpanded)).toEqual([
      false,
      false,
      false,
    ]);
  });

  test('addSet copies the planned values of the last set as a new uncompleted set', () => {
    useWorkoutStore.getState().setExercises(
      deepFreeze([
        {
          id: 'we_1',
          exercise: exercise('ex_1'),
          sets: [
            plannedSet('ws_1'),
            plannedSet('ws_2', {
              reps: 5,
              weight: 0,
              rpe: 8,
              tempo: '3-1-2',
              restTime: 120,
              completed: true,
            }),
          ],
        },
      ]),
    );

    useWorkoutStore.getState().addSet('we_1');

    const sets = setsOf('we_1');
    expect(sets).toHaveLength(3);
    expect(sets[2]).toMatchObject({
      reps: 5,
      weight: 0,
      rpe: 8,
      tempo: '3-1-2',
      restTime: 120,
      completed: false,
    });
    expect(new Set(sets.map((s) => s.id)).size).toBe(3);
  });

  test('addSet on an exercise without sets falls back to 8 reps at 0 kg', () => {
    useWorkoutStore
      .getState()
      .setExercises([{ id: 'we_1', exercise: exercise('ex_1'), sets: [] }]);

    useWorkoutStore.getState().addSet('we_1');

    expect(setsOf('we_1')).toEqual([
      expect.objectContaining({ reps: 8, weight: 0, completed: false }),
    ]);
  });

  test('addSet copies the planned duration of a timed exercise', () => {
    useWorkoutStore.getState().setExercises([
      {
        id: 'we_1',
        exercise: exercise('ex_1', 'time'),
        sets: [plannedSet('ws_1', { reps: 1, weight: 0, duration: 60 })],
      },
    ]);

    useWorkoutStore.getState().addSet('we_1');

    expect(setsOf('we_1')[1].duration).toBe(60);
  });

  test('addSet copies the planned distance of a distance exercise', () => {
    useWorkoutStore.getState().setExercises([
      {
        id: 'we_1',
        exercise: exercise('ex_1', 'distance'),
        sets: [plannedSet('ws_1', { reps: 1, weight: 0, distance: 400 })],
      },
    ]);

    useWorkoutStore.getState().addSet('we_1');

    expect(setsOf('we_1')[1].distance).toBe(400);
  });

  test('removeSet removes only the target set', () => {
    useWorkoutStore.getState().setExercises(deepFreeze(threeExercises()));

    useWorkoutStore.getState().removeSet('we_1', 'ws_2');

    expect(setsOf('we_1').map((s) => s.id)).toEqual(['ws_1']);
    expect(setsOf('we_2').map((s) => s.id)).toEqual(['ws_3']);
  });

  test('updateSet changes only the target set and does not mutate the previous state', () => {
    useWorkoutStore.getState().setExercises(deepFreeze(threeExercises()));
    const before = exercises();

    useWorkoutStore.getState().updateSet('we_1', 'ws_2', { weight: 0 });

    const after = exercises();
    expect(after[0].sets[1].weight).toBe(0);
    expect(after[0].sets[0]).toBe(before[0].sets[0]);
    expect(after[1]).toBe(before[1]);
    expect(before[0].sets[1].weight).toBe(50);
  });

  test('moveExerciseUp swaps the exercise with the previous one', () => {
    useWorkoutStore.getState().setExercises(deepFreeze(threeExercises()));

    useWorkoutStore.getState().moveExerciseUp('we_3');

    expect(exerciseIds()).toEqual(['we_1', 'we_3', 'we_2']);
  });

  test.each(['we_1', 'we_missing'])(
    'moveExerciseUp on %s is a no-op that keeps the state reference',
    (exerciseId) => {
      useWorkoutStore.getState().setExercises(threeExercises());
      const before = useWorkoutStore.getState().draft;

      useWorkoutStore.getState().moveExerciseUp(exerciseId);

      expect(useWorkoutStore.getState().draft).toBe(before);
    },
  );

  test('moveExerciseDown swaps the exercise with the next one', () => {
    useWorkoutStore.getState().setExercises(deepFreeze(threeExercises()));

    useWorkoutStore.getState().moveExerciseDown('we_1');

    expect(exerciseIds()).toEqual(['we_2', 'we_1', 'we_3']);
  });

  test.each(['we_3', 'we_missing'])(
    'moveExerciseDown on %s is a no-op that keeps the state reference',
    (exerciseId) => {
      useWorkoutStore.getState().setExercises(threeExercises());
      const before = useWorkoutStore.getState().draft;

      useWorkoutStore.getState().moveExerciseDown(exerciseId);

      expect(useWorkoutStore.getState().draft).toBe(before);
    },
  );

  test('setPendingExercise and clearPendingExercise hand over one exercise', () => {
    const picked = exercise('ex_picked');

    useWorkoutStore.getState().setPendingExercise(picked);
    expect(useWorkoutStore.getState().pendingExercise).toBe(picked);

    useWorkoutStore.getState().clearPendingExercise();
    expect(useWorkoutStore.getState().pendingExercise).toBeNull();
  });
});
