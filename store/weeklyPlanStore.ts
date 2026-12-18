import { create } from 'zustand';
import { WeeklyPlan, WeeklyPlanWithDays, WorkoutRef } from '@/types/training';

interface WeeklyPlanStore {
  weeklyPlans: WeeklyPlanWithDays[];
  activePlan: WeeklyPlan | null;
  pendingWorkout: WorkoutRef | null;
  setWeeklyPlans: (plans: WeeklyPlanWithDays[]) => void;
  setActivePlan: (plan: WeeklyPlan | null) => void;
  setPendingWorkout: (workout: WorkoutRef | null) => void;
  clearPendingWorkout: () => void;
}

export const useWeeklyPlanStore = create<WeeklyPlanStore>((set) => ({
  weeklyPlans: [],
  activePlan: null,
  pendingWorkout: null,
  setWeeklyPlans: (plans: WeeklyPlanWithDays[]) => set({ weeklyPlans: plans }),
  setActivePlan: (plan: WeeklyPlan | null) => set({ activePlan: plan }),
  setPendingWorkout: (workout: WorkoutRef | null) =>
    set({ pendingWorkout: workout }),
  clearPendingWorkout: () => set({ pendingWorkout: null }),
}));
