import { describe, test, expect, jest } from '@jest/globals';
import { isDeadConnectionError } from '@/database/connection';

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: jest.fn() }));

jest.mock('@/utils/logger', () => ({
  logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn(), db: jest.fn() },
}));

// Verbatim from Sentry FORTIVO-8 (0.6.8+27, autosave on 2026-11-24).
const NULL_BINDING = new Error(
  "Call to function 'NativeDatabase.execAsync' has been rejected.\n→ Caused by: java.lang.NullPointerException: java.lang.NullPointerException",
);

// Verbatim from Sentry FORTIVO-8 (0.6.7+26, weekly plan on 2026-11-17).
const RELEASED_STATEMENT = new Error(
  "Call to function 'NativeDatabase.prepareAsync' has been rejected.\n→ Caused by: The 2nd argument cannot be cast to type expo.modules.sqlite.NativeStatement (received class java.lang.Integer)\n→ Caused by: Cannot use shared object that was already released",
);

// Verbatim from the 0.6.9 emulator smoke (connection closed with closeAsync).
const CLOSED_CONNECTION = new Error(
  "Call to function 'NativeDatabase.execAsync' has been rejected.\n→ Caused by: Access to closed resource",
);

describe('isDeadConnectionError', () => {
  test.each([
    ['a reset native binding', NULL_BINDING],
    ['a released shared object', RELEASED_STATEMENT],
    ['a closed connection', CLOSED_CONNECTION],
  ])('recognises %s', (_label, error) => {
    expect(isDeadConnectionError(error)).toBe(true);
  });

  test('recognises a dead connection reported only in the error cause', () => {
    const wrapped = new Error('Transaction failed', { cause: NULL_BINDING });

    expect(isDeadConnectionError(wrapped)).toBe(true);
  });

  // A lock held by the leaked handle must surface as a normal error, not loop
  // through reconnects (DECISIONS 2026-11-28).
  test('leaves a locked database to the caller', () => {
    expect(isDeadConnectionError(new Error('database is locked'))).toBe(false);
  });

  test('leaves ordinary SQL errors to the caller', () => {
    expect(
      isDeadConnectionError(
        new Error('UNIQUE constraint failed: workout_sets.id'),
      ),
    ).toBe(false);
  });

  test('ignores values that are not errors', () => {
    expect(isDeadConnectionError('java.lang.NullPointerException')).toBe(false);
    expect(isDeadConnectionError(undefined)).toBe(false);
  });
});
