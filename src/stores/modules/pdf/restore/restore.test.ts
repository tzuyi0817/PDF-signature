import { describe, expect, it, vi } from 'vitest';
import { computed } from 'vue';
import { IDB_KEY } from '@/constants/idb';
import {
  createDocument,
  holdNextWrite,
  idb,
  setIdbValue,
  setupPdfStoreTest,
  storedIds,
  storedList,
  writeFromOtherTab,
} from '@/stores/test-helpers';
import { usePdfStore } from '..';
import { useFolderStore } from '../../folder';
import type { PDF } from '@/types/pdf';

vi.mock('idb-keyval', async () => (await import('@/stores/test-helpers')).idbKeyvalMock);

describe('pdf store：從封存與垃圾桶還原', () => {
  setupPdfStoreTest();
  it.each([
    ['封存', IDB_KEY.ARCHIVE_LIST, 'archiveList', 'batchReductionArchive'],
    ['垃圾桶', IDB_KEY.TRASH_LIST, 'trashList', 'batchReductionTrash'],
  ] as const)('從%s還原時清單寫入失敗，文件仍留在原處', async (_, key, listName, restore) => {
    const store = usePdfStore();
    const document = createDocument();

    store[listName] = [document];
    idb.set(key, [document]);
    setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

    await expect(store[restore](new Set([document]))).rejects.toThrow('QuotaExceededError');

    expect(store.PDFList).toHaveLength(0);
    expect(store[listName].map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
    expect(storedIds(key)).toEqual(['doc-1']);
  });

  it.each([
    ['封存', IDB_KEY.ARCHIVE_LIST, 'archiveList', 'batchReductionArchive'],
    ['垃圾桶', IDB_KEY.TRASH_LIST, 'trashList', 'batchReductionTrash'],
  ] as const)('從%s還原多份文件，依原本順序回到清單', async (_, key, listName, restore) => {
    const store = usePdfStore();
    const documents = [createDocument({ PDFId: 'a' }), createDocument({ PDFId: 'b' })];

    store[listName] = documents;
    idb.set(key, documents);

    await store[restore](new Set(documents));

    expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['b', 'a']);
    expect(storedIds(key)).toEqual([]);
  });

  it.each([
    ['封存', IDB_KEY.ARCHIVE_LIST, 'archiveList', 'batchReductionArchive'],
    ['垃圾桶', IDB_KEY.TRASH_LIST, 'trashList', 'batchReductionTrash'],
  ] as const)('同一份文件從%s連續還原兩次，清單只有一筆', async (_, key, listName, restore) => {
    const store = usePdfStore();
    const document = createDocument();

    store[listName] = [document];
    idb.set(key, [document]);

    await Promise.all([store[restore](new Set([document])), store[restore](new Set([document]))]);

    expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['doc-1']);
    expect(storedIds(key)).toEqual([]);
  });

  it.each([
    ['封存', IDB_KEY.ARCHIVE_LIST, 'archiveList', 'batchReductionArchive'],
    ['垃圾桶', IDB_KEY.TRASH_LIST, 'trashList', 'batchReductionTrash'],
  ] as const)('文件已在清單時從%s還原，殘留的那筆仍會移除', async (_, key, listName, restore) => {
    const store = usePdfStore();
    const document = createDocument();

    store.PDFList = [document];
    idb.set(IDB_KEY.PDF_LIST, [document]);
    store[listName] = [document];
    idb.set(key, [document]);

    await store[restore](new Set([document]));

    expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['doc-1']);
    expect(store[listName]).toHaveLength(0);
    expect(storedIds(key)).toEqual([]);
  });

  it.each([
    ['封存', IDB_KEY.ARCHIVE_LIST, 'archiveList', 'batchReductionArchive'],
    ['垃圾桶', IDB_KEY.TRASH_LIST, 'trashList', 'batchReductionTrash'],
  ] as const)('清單有同一份文件的另一版時從%s還原，以新的 id 另存，兩份都保留', async (_, key, listName, restore) => {
    const store = usePdfStore();
    const listed = createDocument();
    const parked = createDocument({ name: 'signed', updateDate: 5 });

    store.PDFList = [listed];
    idb.set(IDB_KEY.PDF_LIST, [listed]);
    store[listName] = [parked];
    idb.set(key, [parked]);

    await store[restore](new Set([parked]));

    const [restored] = storedList(IDB_KEY.PDF_LIST);

    expect(restored.name).toBe('signed');
    expect(restored.PDFId).not.toBe('doc-1');
    expect(storedList(IDB_KEY.PDF_LIST).map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([
      { PDFId: restored.PDFId, name: 'signed' },
      { PDFId: 'doc-1', name: 'contract' },
    ]);
    expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual([restored.PDFId, 'doc-1']);
    expect(store[listName]).toHaveLength(0);
    expect(storedIds(key)).toEqual([]);
  });

  it('清單那份是較晚另外簽的版本時，還原的那份也以新的 id 保留', async () => {
    const store = usePdfStore();
    const listed = createDocument({ name: 'signed later', updateDate: 9 });
    const parked = createDocument({ name: 'signed', updateDate: 5 });

    store.PDFList = [listed];
    idb.set(IDB_KEY.PDF_LIST, [listed]);
    store.trashList = [parked];
    idb.set(IDB_KEY.TRASH_LIST, [parked]);

    await store.batchReductionTrash(new Set([parked]));

    expect(storedList(IDB_KEY.PDF_LIST).map(({ name }) => name)).toEqual(['signed', 'signed later']);
    expect(store.PDFList.map(({ name }) => name)).toEqual(['signed', 'signed later']);
    expect(storedIds(IDB_KEY.TRASH_LIST)).toEqual([]);
  });

  it('還原途中把清單裡同一份文件的另一版封存，兩版都保留', async () => {
    const store = usePdfStore();
    const listed = createDocument({ name: 'listed', updateDate: 5 });
    const parked = createDocument({ name: 'parked', updateDate: 9 });

    store.PDFList = [listed];
    idb.set(IDB_KEY.PDF_LIST, [listed]);
    store.archiveList = [parked];
    idb.set(IDB_KEY.ARCHIVE_LIST, [parked]);

    const held = holdNextWrite();
    const restoring = store.batchReductionArchive(new Set([parked]));

    await vi.waitFor(() => expect(held.release).toBeDefined());

    const archiving = store.batchAddArchive(store.documentsOf(new Set(['doc-1']), 'file'));

    held.release?.();
    await Promise.all([restoring, archiving]);

    expect(storedList(IDB_KEY.PDF_LIST).map(({ name }) => name)).toEqual(['parked']);
    expect(storedList(IDB_KEY.ARCHIVE_LIST).map(({ name }) => name)).toEqual(['listed']);
    expect(store.PDFList.map(({ name }) => name)).toEqual(['parked']);
    expect(store.archiveList.map(({ name }) => name)).toEqual(['listed']);
  });

  it('以重讀前的舊參照還原時，依重讀後的那版判斷', async () => {
    const store = usePdfStore();
    const listed = createDocument();
    const stale = createDocument();

    store.PDFList = [listed];
    idb.set(IDB_KEY.PDF_LIST, [listed]);
    store.archiveList = [stale];
    writeFromOtherTab(IDB_KEY.ARCHIVE_LIST, () => [createDocument({ name: 'signed', updateDate: 5 })]);
    await store.reloadList(IDB_KEY.ARCHIVE_LIST);

    await store.batchReductionArchive(new Set([stale]));

    expect(storedList(IDB_KEY.PDF_LIST).map(({ name }) => name)).toEqual(['signed', 'contract']);
    expect(storedIds(IDB_KEY.ARCHIVE_LIST)).toEqual([]);
  });

  it.each([
    ['封存', IDB_KEY.ARCHIVE_LIST, 'archiveList', 'batchReductionArchive'],
    ['垃圾桶', IDB_KEY.TRASH_LIST, 'trashList', 'batchReductionTrash'],
  ] as const)('清單有另一版、從%s還原時清單寫入失敗，兩邊都不變', async (_, key, listName, restore) => {
    const store = usePdfStore();
    const listed = createDocument();
    const parked = createDocument({ name: 'signed', updateDate: 5 });

    store.PDFList = [listed];
    idb.set(IDB_KEY.PDF_LIST, [listed]);
    store[listName] = [parked];
    idb.set(key, [parked]);
    setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

    await expect(store[restore](new Set([parked]))).rejects.toThrow('QuotaExceededError');

    expect(store.PDFList.map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([{ PDFId: 'doc-1', name: 'contract' }]);
    expect(storedList(IDB_KEY.PDF_LIST).map(({ name }) => name)).toEqual(['contract']);
    expect(store[listName].map(({ name }) => name)).toEqual(['signed']);
    expect(storedIds(key)).toEqual(['doc-1']);
  });

  it.each([
    ['封存', IDB_KEY.ARCHIVE_LIST, 'archiveList', 'batchReductionArchive'],
    ['垃圾桶', IDB_KEY.TRASH_LIST, 'trashList', 'batchReductionTrash'],
  ] as const)(
    '其他分頁已把同一份文件的另一版存進檔案清單時，從%s還原的那份以新的 id 保留',
    async (_, key, listName, restore) => {
      const store = usePdfStore();
      const document = createDocument();

      store[listName] = [document];
      idb.set(key, [document]);
      writeFromOtherTab(IDB_KEY.PDF_LIST, () => [createDocument({ name: 'other tab', updateDate: 5 })]);

      await store[restore](new Set([document]));

      const [restored] = storedList(IDB_KEY.PDF_LIST);

      expect(storedList(IDB_KEY.PDF_LIST).map(({ name }) => name)).toEqual(['contract', 'other tab']);
      expect(restored.PDFId).not.toBe('doc-1');
      expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual([restored.PDFId]);
      expect(storedIds(key)).toEqual([]);
      expect(store[listName]).toHaveLength(0);
    },
  );

  it('其他分頁已把開啟時那一版存進檔案清單時，還原只移出停放的那份', async () => {
    const store = usePdfStore();
    const document = createDocument();

    store.archiveList = [document];
    idb.set(IDB_KEY.ARCHIVE_LIST, [document]);
    writeFromOtherTab(IDB_KEY.PDF_LIST, () => [createDocument()]);

    await store.batchReductionArchive(new Set([document]));

    expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['doc-1']);
    expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
    expect(storedIds(IDB_KEY.ARCHIVE_LIST)).toEqual([]);
  });

  it.each([
    ['封存', IDB_KEY.ARCHIVE_LIST, 'archiveList', 'batchReductionArchive'],
    ['垃圾桶', IDB_KEY.TRASH_LIST, 'trashList', 'batchReductionTrash'],
  ] as const)('其他分頁已把那份移出%s時，還原不會把它寫回檔案清單', async (_, key, listName, restore) => {
    const store = usePdfStore();
    const document = createDocument();

    store[listName] = [document];
    idb.set(key, []);

    await expect(store[restore](new Set([document]))).rejects.toThrow();

    expect(storedIds(IDB_KEY.PDF_LIST)).toBeUndefined();
    expect(store.PDFList).toHaveLength(0);
  });

  it.each([
    ['封存', IDB_KEY.ARCHIVE_LIST, 'archiveList', 'batchReductionArchive'],
    ['垃圾桶', IDB_KEY.TRASH_LIST, 'trashList', 'batchReductionTrash'],
  ] as const)('從%s還原期間文件標為還原中，完成後解除', async (_, key, listName, restore) => {
    const store = usePdfStore();
    const document = createDocument();
    const isRestoring = computed(() => store.isRestoring('doc-1'));
    const hasRestoring = computed(() => store.hasRestoring);

    store[listName] = [document];
    idb.set(key, [document]);

    expect([isRestoring.value, hasRestoring.value]).toEqual([false, false]);

    const held = holdNextWrite();
    const restoring = store[restore](new Set([document]));

    await vi.waitFor(() => expect(held.release).toBeDefined());
    expect([isRestoring.value, hasRestoring.value]).toEqual([true, true]);
    expect(store.isRestoring('other')).toBe(false);

    held.release?.();
    await restoring;

    expect([isRestoring.value, hasRestoring.value]).toEqual([false, false]);
  });

  it('還原失敗後解除還原中', async () => {
    const store = usePdfStore();
    const document = createDocument();
    const isRestoring = computed(() => store.isRestoring('doc-1'));

    store.archiveList = [document];
    idb.set(IDB_KEY.ARCHIVE_LIST, [document]);
    expect(isRestoring.value).toBe(false);
    setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

    await expect(store.batchReductionArchive(new Set([document]))).rejects.toThrow('QuotaExceededError');
    expect(isRestoring.value).toBe(false);
  });

  it('同一份文件連續還原兩次、第一次清單寫入失敗時，文件仍留在封存', async () => {
    const store = usePdfStore();
    const document = createDocument();

    store.archiveList = [document];
    idb.set(IDB_KEY.ARCHIVE_LIST, [document]);
    setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

    const results = await Promise.allSettled([
      store.batchReductionArchive(new Set([document])),
      store.batchReductionArchive(new Set([document])),
    ]);

    expect(results.map(({ status }) => status)).toEqual(['rejected', 'fulfilled']);
    expect(store.archiveList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
    expect(storedIds(IDB_KEY.ARCHIVE_LIST)).toEqual(['doc-1']);
  });

  it('還原途中又封存同一份文件，寫入失敗回滾後封存只有一筆', async () => {
    const store = usePdfStore();
    const document = createDocument();
    let failArchiveWrite: (() => void) | undefined;

    store.archiveList = [document];
    idb.set(IDB_KEY.ARCHIVE_LIST, [document]);
    setIdbValue.mockImplementationOnce(
      () =>
        new Promise<undefined>((_, reject) => {
          failArchiveWrite = () => reject(new Error('QuotaExceededError'));
        }),
    );

    const restoring = store.batchReductionArchive(new Set([document]));

    await vi.waitFor(() => expect(failArchiveWrite).toBeDefined());
    await store.addArchive(createDocument());
    failArchiveWrite?.();

    await expect(restoring).rejects.toThrow('QuotaExceededError');
    expect(store.archiveList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
  });

  type Store = ReturnType<typeof usePdfStore>;

  it.each([
    ['封存', 'addArchive', IDB_KEY.ARCHIVE_LIST, 'archiveList', (store: Store, pdf: PDF) => store.addArchive(pdf)],
    [
      '封存',
      'batchAddArchive',
      IDB_KEY.ARCHIVE_LIST,
      'archiveList',
      (store: Store, pdf: PDF) => store.batchAddArchive(new Set([pdf])),
    ],
    ['垃圾桶', 'addTrash', IDB_KEY.TRASH_LIST, 'trashList', (store: Store, pdf: PDF) => store.addTrash(pdf, 'file')],
    [
      '垃圾桶',
      'batchAddTrash',
      IDB_KEY.TRASH_LIST,
      'trashList',
      (store: Store, pdf: PDF) => store.batchAddTrash(new Set([pdf]), 'file'),
    ],
  ] as const)('從%s還原途中以 %s 移回同一份文件，文件不會遺失', async (_, __, key, listName, moveBack) => {
    const store = usePdfStore();
    const document = createDocument();

    store[listName] = [document];
    idb.set(key, [document]);

    const held = holdNextWrite();
    const restoring =
      listName === 'archiveList'
        ? store.batchReductionArchive(new Set([document]))
        : store.batchReductionTrash(new Set([document]));

    await vi.waitFor(() => expect(held.release).toBeDefined());

    const restored = store.PDFList.find(({ PDFId }) => PDFId === 'doc-1');

    if (!restored) throw new Error('還原中的文件沒有出現在清單');

    const moving = moveBack(store, restored);

    held.release?.();
    await Promise.all([restoring, moving]);

    expect(store.PDFList).toHaveLength(0);
    expect(storedIds(IDB_KEY.PDF_LIST)).toEqual([]);
    expect(store[listName].map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
    expect(storedIds(key)).toEqual(['doc-1']);
  });

  it('從封存還原途中刪除文件所在資料夾，文件只留在垃圾桶', async () => {
    const store = usePdfStore();
    const folderStore = useFolderStore();
    const document = createDocument({ folderId: 'f1' });

    folderStore.folderList = [{ folderId: 'f1', name: 'F', parentId: null, createDate: 0, updateDate: 0 }];
    store.archiveList = [document];
    idb.set(IDB_KEY.ARCHIVE_LIST, [document]);

    const held = holdNextWrite();
    const restoring = store.batchReductionArchive(new Set([document]));

    await vi.waitFor(() => expect(held.release).toBeDefined());
    folderStore.folderList = [];

    const deleting = store.trashFilesByFolderIds(new Set(['f1']));

    held.release?.();
    await Promise.all([restoring, deleting]);

    expect(store.PDFList).toHaveLength(0);
    expect(store.trashList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
    expect(store.archiveList).toHaveLength(0);
    expect(storedIds(IDB_KEY.ARCHIVE_LIST)).toEqual([]);
  });
});
