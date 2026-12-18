import { describe, test, expect, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { DayCard } from '@/components/ui/DayCard';
import { PlanDay } from '@/hooks/useWeeklyPlanData';
import { WeeklyPlanDay } from '@/types/training';

const planDay = (configured: WeeklyPlanDay | undefined): PlanDay => ({
  dayOfWeek: 1,
  dayName: 'Poniedziałek',
  configured,
  status: 'none',
});

const renderDay = (configured: WeeklyPlanDay | undefined) => {
  const onPress = jest.fn();
  render(
    <DayCard
      day={planDay(configured)}
      isToday={false}
      isSelected={false}
      onPress={onPress}
    />,
  );
  return onPress;
};

describe('DayCard', () => {
  test('a configured day without a workout shows a dash and cannot be pressed', () => {
    const onPress = renderDay({
      id: 'weekly_plan_day_1',
      dayOfWeek: 1,
      isRestDay: false,
      workout: null,
    });

    expect(screen.getByText('—')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Poniedziałek'));
    expect(onPress).not.toHaveBeenCalled();
  });

  test('a rest day without a workout shows the rest marker and cannot be pressed', () => {
    const onPress = renderDay({
      id: 'weekly_plan_day_1',
      dayOfWeek: 1,
      isRestDay: true,
      workout: null,
    });

    expect(screen.getByText('💤')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Poniedziałek'));
    expect(onPress).not.toHaveBeenCalled();
  });

  test('a day missing from the plan shows a dash and cannot be pressed', () => {
    const onPress = renderDay(undefined);

    expect(screen.getByText('—')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Poniedziałek'));
    expect(onPress).not.toHaveBeenCalled();
  });

  test('a day with a workout shows its name and can be pressed', () => {
    const onPress = renderDay({
      id: 'weekly_plan_day_1',
      dayOfWeek: 1,
      isRestDay: false,
      workout: { id: 'workout_push', name: 'Push' },
    });

    expect(screen.getByText('Push')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Poniedziałek'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
