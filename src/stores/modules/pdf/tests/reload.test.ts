import { describe, expect, it, vi } from 'vitest';
import { toRaw } from 'vue';
import { IDB_KEY } from '@/constants/idb';
import { createDocument, setupPdfStoreTest, storedList, writeFromOtherTab } from '@/stores/test-helpers';
import { usePdfStore } from '..';
import { useFolderStore } from '../../folder';

vi.mock('idb-keyval', async () => (await import('@/stores/test-helpers')).idbKeyvalMock);

describe('pdf store：重讀其他分頁寫入後的清單', () => {
  setupPdfStoreTest();

  it('採用另一個分頁存下的版本、新增的文件與順序', async () => {
    const store = usePdfStore();

    await store.addPDF(createDocument());
    writeFromOtherTab(IDB_KEY.PDF_LIST, () => [
      createDocument({ PDFId: 'other-tab' }),
      createDocument({ name: 'signed-in-other-tab', updateDate: 5 }),
    ]);

    await expect(store.reloadList(IDB_KEY.PDF_LIST)).resolves.toBe(true);
    expect(store.PDFList.map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([
      { PDFId: 'other-tab', name: 'contract' },
      { PDFId: 'doc-1', name: 'signed-in-other-tab' },
    ]);
  });

  it('另一個分頁移走的文件從清單消失', async () => {
    const store = usePdfStore();

    await store.addPDF(createDocument());
    writeFromOtherTab(IDB_KEY.PDF_LIST, () => []);
    await store.reloadList(IDB_KEY.PDF_LIST);

    expect(store.PDFList).toEqual([]);
  });

  it.each([
    ['封存', IDB_KEY.ARCHIVE_LIST, 'archiveList'],
    ['垃圾桶', IDB_KEY.TRASH_LIST, 'trashList'],
  ] as const)('%s清單也能重讀', async (_, key, list) => {
    const store = usePdfStore();

    writeFromOtherTab(key, () => [createDocument({ PDFId: 'other-tab' })]);
    await store.reloadList(key);

    expect(store[list].map(({ PDFId }) => PDFId)).toEqual(['other-tab']);
  });

  it('沒變的文件沿用原本的物件', async () => {
    const store = usePdfStore();

    await store.addPDF(createDocument());

    const kept = toRaw(store.PDFList[0]);

    writeFromOtherTab(IDB_KEY.PDF_LIST, list => [createDocument({ PDFId: 'other-tab' }), ...list]);
    await store.reloadList(IDB_KEY.PDF_LIST);

    expect(toRaw(store.PDFList[1])).toBe(kept);
  });

  it('握著舊版文件的參照，重讀後指向另一個分頁存下的版本', async () => {
    const store = usePdfStore();

    await store.addPDF(createDocument());

    const [held] = store.PDFList;

    writeFromOtherTab(IDB_KEY.PDF_LIST, () => [createDocument({ name: 'signed-in-other-tab', updateDate: 5 })]);
    await store.reloadList(IDB_KEY.PDF_LIST);

    expect(store.latestVersion(held).name).toBe('signed-in-other-tab');
  });

  it('讀取期間本分頁又寫入時不套用，回傳 false', async () => {
    const store = usePdfStore();

    writeFromOtherTab(IDB_KEY.PDF_LIST, () => [createDocument({ PDFId: 'other-tab' })]);

    const reloading = store.reloadList(IDB_KEY.PDF_LIST);
    const adding = store.addPDF(createDocument());

    await expect(reloading).resolves.toBe(false);
    await adding;
    expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);

    await expect(store.reloadList(IDB_KEY.PDF_LIST)).resolves.toBe(true);
    expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['doc-1', 'other-tab']);
  });

  it('不認得的 key 不做事', async () => {
    await expect(usePdfStore().reloadList('unknown')).resolves.toBe(true);
  });

  describe('文件所在的資料夾已不存在', () => {
    it('重讀時在畫面上歸到根目錄，已存的資料不改', async () => {
      const store = usePdfStore();

      useFolderStore().folderList = [{ folderId: 'known', name: 'K', parentId: null, createDate: 0, updateDate: 0 }];
      writeFromOtherTab(IDB_KEY.PDF_LIST, () => [
        createDocument({ PDFId: 'orphan', folderId: 'deleted' }),
        createDocument({ PDFId: 'placed', folderId: 'known' }),
      ]);
      await store.reloadList(IDB_KEY.PDF_LIST);

      expect(store.PDFList.map(({ PDFId, folderId }) => ({ PDFId, folderId }))).toEqual([
        { PDFId: 'orphan', folderId: undefined },
        { PDFId: 'placed', folderId: 'known' },
      ]);
      expect(storedList(IDB_KEY.PDF_LIST).map(({ folderId }) => folderId)).toEqual(['deleted', 'known']);
    });
  });
});
