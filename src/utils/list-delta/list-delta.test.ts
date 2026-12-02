import { describe, expect, it } from 'vitest';
import { createListDelta } from '.';

interface Item {
  id: string;
  name?: string;
}

const delta = createListDelta<Item>(({ id }) => id);
const ids = (list: Item[]) => list.map(({ id }) => id);

describe('createListDelta', () => {
  describe('prepend', () => {
    it('依序排在清單最前面', () => {
      expect(ids(delta.prepend([{ id: 'a' }], [{ id: 'b' }, { id: 'c' }]))).toEqual(['b', 'c', 'a']);
    });

    it('清單已有相同 id 時，只留新加入的那筆', () => {
      const result = delta.prepend([{ id: 'a', name: 'old' }, { id: 'b' }], [{ id: 'a', name: 'new' }]);

      expect(result).toEqual([{ id: 'a', name: 'new' }, { id: 'b' }]);
    });
  });

  describe('remove', () => {
    it('移除指定 id，其餘順序不變', () => {
      expect(ids(delta.remove([{ id: 'a' }, { id: 'b' }, { id: 'c' }], new Set(['b', 'x'])))).toEqual(['a', 'c']);
    });
  });

  describe('replace', () => {
    it('在原位置換成新的項目', () => {
      const result = delta.replace([{ id: 'a' }, { id: 'b', name: 'old' }], { id: 'b', name: 'new' });

      expect(result).toEqual([{ id: 'a' }, { id: 'b', name: 'new' }]);
    });

    it('清單沒有該 id 時不加入', () => {
      expect(ids(delta.replace([{ id: 'a' }], { id: 'b' }))).toEqual(['a']);
    });
  });

  describe('patch', () => {
    it('只改指定 id 的項目', () => {
      const result = delta.patch([{ id: 'a' }, { id: 'b' }], new Set(['b']), item => ({ ...item, name: 'moved' }));

      expect(result).toEqual([{ id: 'a' }, { id: 'b', name: 'moved' }]);
    });
  });

  it('不修改傳入的清單', () => {
    const list = [{ id: 'a' }, { id: 'b' }];

    delta.prepend(list, [{ id: 'c' }]);
    delta.remove(list, new Set(['a']));
    delta.replace(list, { id: 'a', name: 'new' });
    delta.patch(list, new Set(['a']), item => ({ ...item, name: 'new' }));

    expect(list).toEqual([{ id: 'a' }, { id: 'b' }]);
  });
});
