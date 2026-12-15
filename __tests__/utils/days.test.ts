import { describe, test, expect } from '@jest/globals';
import { getWeekStart } from '@/utils/days';

// Assertions read local date components: comparing via toISOString() would
// shift the result into UTC — the same mechanism as the D3 date bug.
const localParts = (d: Date) => [
  d.getFullYear(),
  d.getMonth() + 1,
  d.getDate(),
  d.getHours(),
  d.getMinutes(),
  d.getSeconds(),
  d.getMilliseconds(),
];

const midnight = (year: number, month: number, day: number) => [
  year,
  month,
  day,
  0,
  0,
  0,
  0,
];

describe('getWeekStart', () => {
  const wednesday = new Date(2026, 5, 10, 12, 0);

  test.each([
    [0, 'Sunday', midnight(2026, 6, 7)],
    [1, 'Monday', midnight(2026, 6, 8)],
    [2, 'Tuesday', midnight(2026, 6, 9)],
    [3, 'Wednesday', midnight(2026, 6, 10)],
    [4, 'Thursday', midnight(2026, 6, 4)],
    [5, 'Friday', midnight(2026, 6, 5)],
    [6, 'Saturday', midnight(2026, 6, 6)],
  ])(
    'weekStartsOn=%i (%s) maps Wednesday 2026-06-10 to the most recent start day',
    (weekStartsOn, _dayName, expected) => {
      expect(localParts(getWeekStart(wednesday, weekStartsOn))).toEqual(
        expected,
      );
    },
  );

  test.each([
    [0, new Date(2026, 5, 7)],
    [1, new Date(2026, 5, 8)],
    [2, new Date(2026, 5, 9)],
    [3, new Date(2026, 5, 10)],
    [4, new Date(2026, 5, 11)],
    [5, new Date(2026, 5, 12)],
    [6, new Date(2026, 5, 13)],
  ])(
    'weekStartsOn=%i: a date on the start day begins the week that same day, from midnight to 23:59:59.999',
    (weekStartsOn, startDay) => {
      const expected = localParts(startDay);
      const atMidnight = new Date(startDay);
      const lastMoment = new Date(startDay);
      lastMoment.setHours(23, 59, 59, 999);

      expect(localParts(getWeekStart(atMidnight, weekStartsOn))).toEqual(
        expected,
      );
      expect(localParts(getWeekStart(lastMoment, weekStartsOn))).toEqual(
        expected,
      );
    },
  );

  test.each([
    [0, new Date(2026, 5, 13, 23, 59, 59, 999), midnight(2026, 6, 7)],
    [1, new Date(2026, 5, 14, 23, 59, 59, 999), midnight(2026, 6, 8)],
    [6, new Date(2026, 5, 12, 23, 59, 59, 999), midnight(2026, 6, 6)],
  ])(
    'weekStartsOn=%i: the last moment before the next start day still belongs to the previous week',
    (weekStartsOn, date, expected) => {
      expect(localParts(getWeekStart(date, weekStartsOn))).toEqual(expected);
    },
  );

  test('walks back across a month boundary', () => {
    expect(localParts(getWeekStart(new Date(2026, 6, 2, 9, 15), 1))).toEqual(
      midnight(2026, 6, 29),
    );
  });

  test('walks back across a year boundary', () => {
    expect(localParts(getWeekStart(new Date(2027, 0, 1, 8, 0), 1))).toEqual(
      midnight(2026, 12, 28),
    );
  });

  // 2026-03-29 has 23 hours in Europe/Warsaw (spring DST switch). Under that
  // timezone, stepping back in 24-hour blocks from 00:30 lands on 28 March;
  // calendar-day arithmetic must not. Under UTC the case passes trivially.
  test('a week that starts on a DST change day starts at local midnight', () => {
    expect(localParts(getWeekStart(new Date(2026, 2, 31, 0, 30), 0))).toEqual(
      midnight(2026, 3, 29),
    );
  });

  test('does not mutate the passed date', () => {
    const input = new Date(2026, 5, 10, 12, 0);
    const before = input.getTime();

    getWeekStart(input, 1);

    expect(input.getTime()).toBe(before);
  });
});
