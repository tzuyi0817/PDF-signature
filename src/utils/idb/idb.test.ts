import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isReactive, reactive } from 'vue';
import { updateIdb, updateManyIdb } from '.';

const stored = vi.hoisted(() => new Map<unknown, unknown>());

vi.mock('idb-keyval', () => ({
  update: (key: unknown, updater: (value: unknown) => unknown) => {
    try {
      return Promise.resolve(void stored.set(key, updater(stored.get(key))));
    } catch (error) {
      return Promise.reject(error);
    }
  },
  createStore: () => (_mode: unknown, callback: (store: unknown) => unknown) => {
    const writes = new Map<unknown, unknown>();
    const store = {
      transaction: {
        commit: () => writes.forEach((value, key) => stored.set(key, value)),
        abort: () => writes.clear(),
      },
      get: (key: unknown) => ({
        result: stored.get(key),
        addEventListener: (type: string, listener: () => void) => {
          if (type === 'success') queueMicrotask(listener);
        },
      }),
      put: (value: unknown, key: unknown) => void writes.set(key, value),
    };

    return Promise.resolve(callback(store));
  },
  promisifyRequest: (transaction: { commit: () => void }) => Promise.resolve(transaction.commit()),
}));

describe('updateIdb', () => {
  beforeEach(() => {
    stored.clear();
  });

  it('以已存的值算出新值再寫回', async () => {
    stored.set('list', ['a']);

    await updateIdb<string[]>('list', (list = []) => [...list, 'b']);

    expect(stored.get('list')).toEqual(['a', 'b']);
  });

  it('還沒有值時，updater 收到 undefined', async () => {
    await updateIdb<string[]>('list', (list = []) => [...list, 'a']);

    expect(stored.get('list')).toEqual(['a']);
  });

  it('寫入的值不帶 Vue 的 reactive proxy', async () => {
    await updateIdb('list', () => reactive([{ id: 'a' }]));

    const written = stored.get('list');

    expect(written).toEqual([{ id: 'a' }]);
    expect(isReactive(written)).toBe(false);
    expect(Array.isArray(written) && isReactive(written[0])).toBe(false);
  });

  it('updater 丟出錯誤時不寫入並 reject', async () => {
    stored.set('list', ['a']);

    await expect(
      updateIdb('list', () => {
        throw new Error('conflict');
      }),
    ).rejects.toThrow('conflict');
    expect(stored.get('list')).toEqual(['a']);
  });
});

describe('updateManyIdb', () => {
  beforeEach(() => {
    stored.clear();
  });

  it('依序讀出每個 key 的值，算出新值後一起寫回', async () => {
    stored.set('from', ['a', 'b']);

    await updateManyIdb<string[]>(['from', 'to'], ([from = [], to = []]) => [
      from.filter(item => item !== 'a'),
      ['a', ...to],
    ]);

    expect(stored.get('from')).toEqual(['b']);
    expect(stored.get('to')).toEqual(['a']);
  });

  it('寫入的值不帶 Vue 的 reactive proxy', async () => {
    await updateManyIdb(['list'], () => [reactive([{ id: 'a' }])]);

    const written = stored.get('list');

    expect(written).toEqual([{ id: 'a' }]);
    expect(isReactive(written)).toBe(false);
  });

  it('新值為 undefined 的 key 不寫入', async () => {
    await updateManyIdb<string[]>(['from', 'to'], () => [undefined, ['a']]);

    expect(stored.has('from')).toBe(false);
    expect(stored.get('to')).toEqual(['a']);
  });

  it('updater 丟出錯誤時每個 key 都不寫入並 reject', async () => {
    stored.set('from', ['a']);

    await expect(
      updateManyIdb(['from', 'to'], () => {
        throw new Error('conflict');
      }),
    ).rejects.toThrow('conflict');
    expect(stored.get('from')).toEqual(['a']);
    expect(stored.has('to')).toBe(false);
  });
});
