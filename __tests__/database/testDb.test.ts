import { describe, test, expect, beforeEach, afterEach } from '@jest/globals';
import vm from 'vm';
import { createTestDb, TestDb, toLocalError } from '../helpers/testDb';

const foreignError = (props: string) =>
  vm.runInNewContext(`Object.assign(new Error('boom'), ${props})`);

describe('toLocalError', () => {
  test('an error from another realm becomes a local Error that keeps name, message and code', () => {
    const original = foreignError(
      "{ name: 'SqliteError', code: 'SQLITE_CONSTRAINT_UNIQUE' }",
    );
    expect(original).not.toBeInstanceOf(Error);

    const local = toLocalError(original);

    expect(local).toBeInstanceOf(Error);
    expect(local).toMatchObject({
      name: 'SqliteError',
      message: 'boom',
      code: 'SQLITE_CONSTRAINT_UNIQUE',
      cause: original,
    });
  });

  test('an error without a code does not get an empty code property', () => {
    const local = toLocalError(foreignError("{ name: 'SqliteError' }"));

    expect(local).not.toHaveProperty('code');
  });

  test('a local error is passed through unchanged', () => {
    const error = new Error('local');

    expect(toLocalError(error)).toBe(error);
  });
});

describe('createTestDb errors', () => {
  let t: TestDb;

  beforeEach(() => {
    t = createTestDb();
    t.raw.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT UNIQUE)');
  });

  afterEach(() => {
    t.raw.close();
  });

  test('a UNIQUE violation is an Error with the SQLite constraint code', async () => {
    const insert = () =>
      t.db.runAsync('INSERT INTO items (name) VALUES (?)', ['Przysiad']);
    await insert();

    const error = await insert().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Error);
    expect((error as { code?: unknown }).code).toBe('SQLITE_CONSTRAINT_UNIQUE');
  });
});
