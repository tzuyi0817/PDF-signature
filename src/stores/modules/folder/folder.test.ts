import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useFolderStore } from '.';
import type { Folder } from '@/types/folder';

const setIdbValue = vi.hoisted(() => vi.fn(() => Promise.resolve()));

vi.mock('idb-keyval', () => ({
  get: () => Promise.resolve(),
  set: setIdbValue,
  update: setIdbValue,
  del: () => Promise.resolve(),
}));

function createFolder(folderId: string, parentId: string | null): Folder {
  return { folderId, name: folderId, parentId, createDate: 0, updateDate: 0 };
}

describe('folder store：移動資料夾', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    setIdbValue.mockClear();
  });

  it('寫入失敗時，資料夾回到原本的位置', async () => {
    const store = useFolderStore();

    store.folderList = [createFolder('moving', 'source'), createFolder('source', null), createFolder('target', null)];
    setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

    await expect(store.batchMoveFolders(new Set(['moving']), 'target')).rejects.toThrow('QuotaExceededError');
    expect(store.folderList.find(({ folderId }) => folderId === 'moving')).toMatchObject({
      parentId: 'source',
      updateDate: 0,
    });
  });

  it('沒有可移動的資料夾時不寫入', () => {
    const store = useFolderStore();

    store.folderList = [createFolder('target', null)];

    expect(store.batchMoveFolders(new Set(['target']), 'target')).toBeUndefined();
    expect(setIdbValue).not.toHaveBeenCalled();
  });
});
