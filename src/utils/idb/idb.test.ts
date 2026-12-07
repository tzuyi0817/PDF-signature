import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isReactive, reactive } from 'vue';
import { updateIdb } from '.';

const stored = vi.hoisted(() => new Map<unknown, unknown>());

vi.mock('idb-keyval', () => ({
  update: (key: unknown, updater: (value: unknown) => unknown) => {
    try {
      return Promise.resolve(void stored.set(key, updater(stored.get(key))));
    } catch (error) {
      return Promise.reject(error);
    }
  },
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
