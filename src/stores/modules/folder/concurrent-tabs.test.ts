import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IDB_KEY } from '@/constants/idb';
import { idb, readStoredList } from '@/stores/test-helpers';
import { isObject, isString } from '@/utils/check-type';
import { useFolderStore } from '.';
import type { Folder } from '@/types/folder';

vi.mock('idb-keyval', async () => (await import('@/stores/test-helpers')).idbKeyvalMock);

function folder(folderId: string, parentId: string | null = null): Folder {
  return { folderId, name: folderId, parentId, createDate: 0, updateDate: 0 };
}

function isFolder(value: unknown): value is Folder {
  return isObject(value) && isString(value.folderId);
}

function stored() {
  return readStoredList(IDB_KEY.FOLDER_LIST, isFolder) ?? [];
}

function storedParents() {
  return Object.fromEntries(stored().map(({ folderId, parentId }) => [folderId, parentId]));
}

async function loadFolders(folders: Folder[]) {
  const store = useFolderStore();

  idb.set(IDB_KEY.FOLDER_LIST, folders);
  await store.getFolders();

  return store;
}

function writeFromOtherTab(change: (list: Folder[]) => Folder[]) {
  idb.set(IDB_KEY.FOLDER_LIST, change(stored()));
}

describe('folder store：另一個分頁同時寫入', () => {
  beforeEach(() => {
    idb.clear();
    setActivePinia(createPinia());
  });

  it('建立資料夾時保留另一個分頁建立的資料夾', async () => {
    const store = await loadFolders([folder('mine')]);

    writeFromOtherTab(list => [folder('other-tab'), ...list]);

    const { folder: created, promise } = store.createFolder('new');

    await promise;

    expect(stored().map(({ folderId }) => folderId)).toEqual([created.folderId, 'other-tab', 'mine']);
  });

  it('父資料夾已被另一個分頁刪除時，新資料夾建在根目錄', async () => {
    const store = await loadFolders([folder('parent')]);

    store.navigateTo('parent');
    writeFromOtherTab(() => []);

    const { folder: created, promise } = store.createFolder('new');

    await promise;

    expect(storedParents()).toEqual({ [created.folderId]: null });
  });

  it('重新命名時保留另一個分頁建立的資料夾與搬動的位置', async () => {
    const store = await loadFolders([folder('mine'), folder('parent')]);

    writeFromOtherTab(() => [folder('other-tab'), folder('mine', 'parent'), folder('parent')]);
    await store.renameFolder('mine', 'renamed');

    expect(stored().map(({ folderId, name, parentId }) => ({ folderId, name, parentId }))).toEqual([
      { folderId: 'other-tab', name: 'other-tab', parentId: null },
      { folderId: 'mine', name: 'renamed', parentId: 'parent' },
      { folderId: 'parent', name: 'parent', parentId: null },
    ]);
  });

  it.each<[string, (store: ReturnType<typeof useFolderStore>) => Promise<void>]>([
    ['刪除', store => store.deleteFolder('mine').promise],
    ['批次刪除', store => store.batchDeleteFolders(new Set(['mine'])).promise],
  ])('%s資料夾時保留另一個分頁建立的資料夾，並一併刪除它在該資料夾下建立的子資料夾', async (_, remove) => {
    const store = await loadFolders([folder('mine'), folder('child', 'mine')]);

    writeFromOtherTab(list => [folder('other-tab'), folder('other-child', 'child'), ...list]);
    await remove(store);

    expect(stored().map(({ folderId }) => folderId)).toEqual(['other-tab']);
  });

  it('移動資料夾時保留另一個分頁建立的資料夾與改過的名稱', async () => {
    const store = await loadFolders([folder('mine'), folder('target')]);

    writeFromOtherTab(() => [folder('other-tab'), { ...folder('mine'), name: 'renamed' }, folder('target')]);
    await store.batchMoveFolders(new Set(['mine']), 'target');

    expect(stored().map(({ folderId, name, parentId }) => ({ folderId, name, parentId }))).toEqual([
      { folderId: 'other-tab', name: 'other-tab', parentId: null },
      { folderId: 'mine', name: 'renamed', parentId: 'target' },
      { folderId: 'target', name: 'target', parentId: null },
    ]);
  });

  it('另一個分頁已把目標搬進要移動的資料夾時，整批失敗且不寫入', async () => {
    const store = await loadFolders([folder('mine'), folder('target')]);

    writeFromOtherTab(() => [folder('mine'), folder('target', 'mine')]);

    await expect(store.batchMoveFolders(new Set(['mine']), 'target')).rejects.toThrow();
    expect(storedParents()).toEqual({ mine: null, target: 'mine' });
  });

  it('只有部分資料夾會形成循環時，整批失敗，其他資料夾也不寫入並回到原位', async () => {
    const store = await loadFolders([folder('first'), folder('second'), folder('target')]);

    writeFromOtherTab(() => [folder('first'), folder('second'), folder('target', 'first')]);

    await expect(store.batchMoveFolders(new Set(['first', 'second']), 'target')).rejects.toThrow();
    expect(storedParents()).toEqual({ first: null, second: null, target: 'first' });
    expect(store.folderList.map(({ folderId, parentId }) => ({ folderId, parentId }))).toEqual([
      { folderId: 'first', parentId: null },
      { folderId: 'second', parentId: null },
      { folderId: 'target', parentId: null },
    ]);
  });

  it('另一個分頁已刪除目標資料夾時，整批失敗且不寫入', async () => {
    const store = await loadFolders([folder('mine'), folder('target')]);

    writeFromOtherTab(() => [folder('mine')]);

    await expect(store.batchMoveFolders(new Set(['mine']), 'target')).rejects.toThrow();
    expect(storedParents()).toEqual({ mine: null });
  });

  it('另一個分頁已刪除其中一個要移動的資料夾時，略過它並移動其他資料夾', async () => {
    const store = await loadFolders([folder('deleted'), folder('mine'), folder('target')]);

    writeFromOtherTab(() => [folder('mine'), folder('target')]);
    await store.batchMoveFolders(new Set(['deleted', 'mine']), 'target');

    expect(storedParents()).toEqual({ mine: 'target', target: null });
  });
});

describe('folder store：重讀其他分頁寫入後的清單', () => {
  beforeEach(() => {
    idb.clear();
    setActivePinia(createPinia());
  });

  it('採用另一個分頁寫入的資料夾清單', async () => {
    const store = await loadFolders([folder('mine')]);

    writeFromOtherTab(() => [folder('other-tab'), { ...folder('mine'), name: 'renamed' }]);

    await expect(store.reloadFolders()).resolves.toBe(true);
    expect(store.folderList.map(({ folderId, name }) => ({ folderId, name }))).toEqual([
      { folderId: 'other-tab', name: 'other-tab' },
      { folderId: 'mine', name: 'renamed' },
    ]);
  });

  it('目前瀏覽的資料夾被另一個分頁刪除時回到根目錄', async () => {
    const store = await loadFolders([folder('mine')]);

    store.navigateTo('mine');
    writeFromOtherTab(() => []);
    await store.reloadFolders();

    expect(store.currentFolderId).toBeNull();
  });

  it('讀取期間本分頁又寫入時不套用，回傳 false', async () => {
    const store = await loadFolders([folder('mine')]);

    writeFromOtherTab(list => [folder('other-tab'), ...list]);

    const reloading = store.reloadFolders();
    const { promise } = store.createFolder('new');

    await expect(reloading).resolves.toBe(false);
    await promise;
    expect(store.folderList.map(({ name }) => name)).toEqual(['new', 'mine']);
  });
});
