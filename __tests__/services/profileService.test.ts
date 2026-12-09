import {
  describe,
  test,
  expect,
  jest,
  beforeEach,
  afterEach,
} from '@jest/globals';
import { runMigrations } from '@/database/database';
import { ProfileService } from '@/services/profileService';
import { LOCAL_USER_ID } from '@/constants/User';
import { UserSettings } from '@/types/training';
import { ServiceError } from '@/utils/errors';
import { logger } from '@/utils/logger';
import { createTestDb, TestDb } from '../helpers/testDb';

jest.mock('@/utils/logger', () => ({
  logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn(), db: jest.fn() },
}));

const settings = (overrides: Partial<UserSettings> = {}): UserSettings => ({
  userId: LOCAL_USER_ID,
  preferredWeightUnit: 'kg',
  defaultRestTime: 120,
  trackRPE: true,
  trackTempo: false,
  trackRestTime: true,
  weekStartsOn: 1,
  ...overrides,
});

describe('ProfileService on a real SQLite database', () => {
  let t: TestDb;
  let service: ProfileService;

  beforeEach(async () => {
    jest.clearAllMocks();
    t = createTestDb();
    await runMigrations(t.db);
    service = new ProfileService(t.db);
  });

  afterEach(() => {
    t.raw.close();
  });

  test('returns default settings when nothing has been saved yet', async () => {
    const result = await service.getUserSettings(LOCAL_USER_ID);

    expect(result).toEqual(settings({ defaultRestTime: 90 }));
  });

  test('saved settings are read back unchanged', async () => {
    const saved = settings({
      preferredWeightUnit: 'lbs',
      trackRPE: false,
      trackTempo: true,
      weekStartsOn: 0,
      goalWeight: 82.5,
    });

    await service.updateUserSettings(saved);

    expect(await service.getUserSettings(LOCAL_USER_ID)).toEqual(saved);
  });

  test('zero rest time is stored as 0, not replaced by the default', async () => {
    await service.updateUserSettings(settings({ defaultRestTime: 0 }));

    const result = await service.getUserSettings(LOCAL_USER_ID);

    expect(result.defaultRestTime).toBe(0);
  });

  test('saving again updates the same row instead of adding a second one', async () => {
    await service.updateUserSettings(settings({ goalWeight: 80 }));
    await service.updateUserSettings(settings({ preferredWeightUnit: 'lbs' }));

    const rows = t.raw
      .prepare('SELECT * FROM user_settings WHERE user_id = ?')
      .all(LOCAL_USER_ID);
    expect(rows).toHaveLength(1);

    const result = await service.getUserSettings(LOCAL_USER_ID);
    expect(result.preferredWeightUnit).toBe('lbs');
    expect(result.goalWeight).toBeUndefined();
  });

  test('a value rejected by the schema surfaces as a ServiceError and keeps the old settings', async () => {
    await service.updateUserSettings(settings({ weekStartsOn: 1 }));

    const failure = service.updateUserSettings(settings({ weekStartsOn: 7 }));

    await expect(failure).rejects.toThrow(ServiceError);
    await expect(failure).rejects.toThrow('Nie udało się zapisać ustawień');
    expect(logger.error).toHaveBeenCalledWith(
      'ProfileService.updateUserSettings failed',
      expect.any(Error),
    );
    expect((await service.getUserSettings(LOCAL_USER_ID)).weekStartsOn).toBe(1);
  });
});
