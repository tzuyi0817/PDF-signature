import { describe, expect, it, vi } from 'vitest';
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

vi.mock('idb-keyval', async () => (await import('@/stores/test-helpers')).idbKeyvalMock);

const SOURCES = [
  ['封存', IDB_KEY.ARCHIVE_LIST, 'archiveList'],
  ['垃圾桶', IDB_KEY.TRASH_LIST, 'trashList'],
] as const;

function holdNextWriteThenFail() {
  const held: { fail?: () => void } = {};

  setIdbValue.mockImplementationOnce(
    () =>
      new Promise<undefined>((_, reject) => {
        held.fail = () => reject(new Error('QuotaExceededError'));
      }),
  );

  return held;
}

function addFolder(folderId: string) {
  useFolderStore().folderList = [{ folderId, name: 'F', parentId: null, createDate: 0, updateDate: 0 }];
}

describe('pdf store：存回簽署期間被封存或丟進垃圾桶的文件', () => {
  setupPdfStoreTest();

  it.each(SOURCES)('文件在%s時，以同一個 id 回到檔案清單並沿用原本的資料夾', async (_, key, listName) => {
    const store = usePdfStore();
    const parked = createDocument({ folderId: 'f1', trashDate: key === IDB_KEY.TRASH_LIST ? 10 : undefined });

    addFolder('f1');
    store[listName] = [parked];
    idb.set(key, [parked]);
    await store.addPDF(createDocument({ PDFId: 'other' }));

    await store.updatePDF(createDocument({ name: 'signed', updateDate: 5, folderId: 'elsewhere' }), 1);

    expect(store.PDFList.map(({ PDFId, name, folderId }) => ({ PDFId, name, folderId }))).toEqual([
      { PDFId: 'doc-1', name: 'signed', folderId: 'f1' },
      { PDFId: 'other', name: 'contract', folderId: undefined },
    ]);
    expect(store.PDFList[0].trashDate).toBeUndefined();
    expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['doc-1', 'other']);
    expect(store[listName]).toHaveLength(0);
    expect(storedIds(key)).toEqual([]);
  });

  it.each(SOURCES)('%s那份比開啟時的版本新時，以新的 id 另存，兩份都保留', async (_, key, listName) => {
    const store = usePdfStore();
    const parked = createDocument({ updateDate: 3 });

    store[listName] = [parked];
    idb.set(key, [parked]);

    await store.updatePDF(createDocument({ name: 'signed', updateDate: 5 }), 1);

    const [saved] = store.PDFList;

    expect(saved.name).toBe('signed');
    expect(saved.PDFId).not.toBe('doc-1');
    expect(storedIds(IDB_KEY.PDF_LIST)).toEqual([saved.PDFId]);
    expect(store[listName].map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
    expect(storedIds(key)).toEqual(['doc-1']);
  });

  it('不知道文件基於哪一版時，以新的 id 另存', async () => {
    const store = usePdfStore();

    store.archiveList = [createDocument()];

    await store.updatePDF(createDocument({ name: 'signed', updateDate: 5 }), undefined);

    expect(store.PDFList.map(({ PDFId }) => PDFId)).not.toContain('doc-1');
    expect(store.archiveList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
  });

  it.each(SOURCES)('檔案清單寫入失敗時，文件仍留在%s', async (_, key, listName) => {
    const store = usePdfStore();
    const parked = createDocument();

    store[listName] = [parked];
    idb.set(key, [parked]);
    setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

    await expect(store.updatePDF(createDocument({ name: 'signed', updateDate: 5 }), 1)).rejects.toThrow(
      'QuotaExceededError',
    );

    expect(store.PDFList).toHaveLength(0);
    expect(store[listName].map(({ name }) => name)).toEqual(['contract']);
    expect(storedIds(key)).toEqual(['doc-1']);
    expect(store.isRestoring('doc-1')).toBe(false);
  });

  it.each(SOURCES)('其他分頁簽好後又移到%s時，以新的 id 另存，不蓋掉已存那份', async (_, key, listName) => {
    const store = usePdfStore();
    const parked = createDocument();

    store[listName] = [parked];
    writeFromOtherTab(key, () => [createDocument({ name: 'other tab', updateDate: 3 })]);

    await store.updatePDF(createDocument({ name: 'signed', updateDate: 5 }), 1);

    const [saved] = storedList(IDB_KEY.PDF_LIST);

    expect(saved.name).toBe('signed');
    expect(saved.PDFId).not.toBe('doc-1');
    expect(storedIds(IDB_KEY.PDF_LIST)).toEqual([saved.PDFId]);
    expect(storedList(key).map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([
      { PDFId: 'doc-1', name: 'other tab' },
    ]);
  });

  it.each(SOURCES)('其他分頁已把較新的版本存回檔案清單時，以新的 id 另存，不蓋掉已存那份', async (_, key, listName) => {
    const store = usePdfStore();
    const parked = createDocument();

    store[listName] = [parked];
    idb.set(key, [parked]);
    writeFromOtherTab(IDB_KEY.PDF_LIST, () => [createDocument({ name: 'other tab', updateDate: 3 })]);

    await store.updatePDF(createDocument({ name: 'signed', updateDate: 5 }), 1);

    const [saved, kept] = storedList(IDB_KEY.PDF_LIST);

    expect(saved.name).toBe('signed');
    expect(saved.PDFId).not.toBe('doc-1');
    expect(kept).toMatchObject({ PDFId: 'doc-1', name: 'other tab' });
    expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual([saved.PDFId]);
    expect(storedIds(key)).toEqual(['doc-1']);
  });

  it('其他分頁只把開啟時那一版還原回檔案清單時，以同一個 id 取代它', async () => {
    const store = usePdfStore();
    const parked = createDocument();

    store.archiveList = [parked];
    idb.set(IDB_KEY.ARCHIVE_LIST, [parked]);
    writeFromOtherTab(IDB_KEY.PDF_LIST, () => [createDocument({ name: 'restored' })]);

    await store.updatePDF(createDocument({ name: 'signed', updateDate: 5 }), 1);

    expect(storedList(IDB_KEY.PDF_LIST).map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([
      { PDFId: 'doc-1', name: 'signed' },
    ]);
    expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
  });

  it.each(SOURCES)('文件同時在檔案清單與%s時原地更新，停放的那份也從畫面移除', async (_, key, listName) => {
    const store = usePdfStore();
    const listed = createDocument();
    const parked = createDocument();

    store.PDFList = [listed];
    idb.set(IDB_KEY.PDF_LIST, [listed]);
    store[listName] = [parked];
    idb.set(key, [parked]);

    await store.updatePDF(createDocument({ name: 'signed', updateDate: 5 }), 1);

    expect(store.PDFList.map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([{ PDFId: 'doc-1', name: 'signed' }]);
    expect(store[listName]).toHaveLength(0);
    expect(storedIds(key)).toEqual([]);
  });

  describe('其他分頁動過這份文件、本分頁還沒重讀', () => {
    it.each(SOURCES)('從檔案清單開啟的文件被移到%s時，以同一個 id 搬回檔案清單', async (_, key) => {
      const store = usePdfStore();
      const document = createDocument();

      store.PDFList = [document];
      idb.set(IDB_KEY.PDF_LIST, []);
      idb.set(key, [document]);

      await store.updatePDF(createDocument({ name: 'signed', updateDate: 5 }), 1);

      expect(storedList(IDB_KEY.PDF_LIST).map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([
        { PDFId: 'doc-1', name: 'signed' },
      ]);
      expect(storedIds(key)).toEqual([]);
      expect(store.PDFList.map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([{ PDFId: 'doc-1', name: 'signed' }]);
    });

    it('封存那份被移到垃圾桶時，仍以同一個 id 搬回，垃圾桶那份移除', async () => {
      const store = usePdfStore();
      const document = createDocument();

      store.archiveList = [document];
      idb.set(IDB_KEY.ARCHIVE_LIST, []);
      idb.set(IDB_KEY.TRASH_LIST, [createDocument({ trashDate: 10 })]);

      await store.updatePDF(createDocument({ name: 'signed', updateDate: 5 }), 1);

      expect(storedList(IDB_KEY.PDF_LIST).map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([
        { PDFId: 'doc-1', name: 'signed' },
      ]);
      expect(storedIds(IDB_KEY.TRASH_LIST)).toEqual([]);
    });

    it('封存那份已被永久刪除時，以新的 id 另存', async () => {
      const store = usePdfStore();

      store.archiveList = [createDocument()];
      idb.set(IDB_KEY.ARCHIVE_LIST, []);

      await store.updatePDF(createDocument({ name: 'signed', updateDate: 5 }), 1);

      const [saved] = storedList(IDB_KEY.PDF_LIST);

      expect(saved.name).toBe('signed');
      expect(saved.PDFId).not.toBe('doc-1');
    });

    it('封存那份被還原後移到別的資料夾時，沿用已存那份的資料夾', async () => {
      const store = usePdfStore();

      useFolderStore().folderList = [
        { folderId: 'f1', name: 'F1', parentId: null, createDate: 0, updateDate: 0 },
        { folderId: 'f2', name: 'F2', parentId: null, createDate: 0, updateDate: 0 },
      ];
      store.archiveList = [createDocument({ folderId: 'f1' })];
      idb.set(IDB_KEY.ARCHIVE_LIST, []);
      idb.set(IDB_KEY.PDF_LIST, [createDocument({ folderId: 'f2' })]);

      await store.updatePDF(createDocument({ name: 'signed', updateDate: 5 }), 1);

      expect(storedList(IDB_KEY.PDF_LIST).map(({ PDFId, name, folderId }) => ({ PDFId, name, folderId }))).toEqual([
        { PDFId: 'doc-1', name: 'signed', folderId: 'f2' },
      ]);
    });
  });

  describe('檔案清單寫入期間', () => {
    it('文件顯示為還原中，寫入完成後解除', async () => {
      const store = usePdfStore();
      const parked = createDocument();

      store.archiveList = [parked];
      idb.set(IDB_KEY.ARCHIVE_LIST, [parked]);

      const held = holdNextWrite();
      const saving = store.updatePDF(createDocument({ name: 'signed', updateDate: 5 }), 1);

      await vi.waitFor(() => expect(held.release).toBeDefined());
      expect(store.isRestoring('doc-1')).toBe(true);

      held.release?.();
      await saving;

      expect(store.isRestoring('doc-1')).toBe(false);
    });

    it.each([
      ['封存', IDB_KEY.ARCHIVE_LIST, 'archiveList', 'addArchive'],
      ['垃圾桶', IDB_KEY.TRASH_LIST, 'trashList', 'addTrash'],
    ] as const)('簽好的那份又被移到%s，不會被當成停放的那份刪掉', async (_, key, listName, move) => {
      const store = usePdfStore();
      const parked = createDocument();

      store[listName] = [parked];
      idb.set(key, [parked]);

      const held = holdNextWrite();
      const saving = store.updatePDF(createDocument({ name: 'signed', updateDate: 5 }), 1);

      await vi.waitFor(() => expect(held.release).toBeDefined());

      const moving = store[move](store.PDFList[0]);

      held.release?.();
      await Promise.all([saving, moving]);

      const [moved] = storedList(key);

      expect(store.PDFList).toHaveLength(0);
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual([]);
      expect(storedList(key).map(({ name }) => name)).toEqual(['signed']);
      expect(store[listName].map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([
        { PDFId: moved.PDFId, name: 'signed' },
      ]);
    });

    it.each([
      ['封存', (store: ReturnType<typeof usePdfStore>) => store.addArchive(store.PDFList[0])],
      ['丟進垃圾桶', (store: ReturnType<typeof usePdfStore>) => store.addTrash(store.PDFList[0], 'file')],
    ] as const)('文件%s的寫入期間存回、那筆寫入失敗時，檔案清單只留簽好的那份', async (_, move) => {
      const store = usePdfStore();
      const document = createDocument();

      store.PDFList = [document];
      idb.set(IDB_KEY.PDF_LIST, [document]);

      const moveWrite = holdNextWriteThenFail();
      const moving = move(store);

      await vi.waitFor(() => expect(moveWrite.fail).toBeDefined());
      idb.set(IDB_KEY.PDF_LIST, [document]);
      idb.delete(IDB_KEY.ARCHIVE_LIST);
      idb.delete(IDB_KEY.TRASH_LIST);

      const saveWrite = holdNextWrite();
      const saving = store.updatePDF(createDocument({ name: 'signed', updateDate: 5 }), 1);

      await vi.waitFor(() => expect(saveWrite.release).toBeDefined());
      moveWrite.fail?.();
      await expect(moving).rejects.toThrow('QuotaExceededError');
      saveWrite.release?.();
      await saving;

      expect(store.PDFList.map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([{ PDFId: 'doc-1', name: 'signed' }]);
      expect(storedList(IDB_KEY.PDF_LIST).map(({ name }) => name)).toEqual(['signed']);
    });

    it('還原封存那份不會生效，之後寫入失敗時文件仍留在封存', async () => {
      const store = usePdfStore();
      const parked = createDocument();

      store.archiveList = [parked];
      idb.set(IDB_KEY.ARCHIVE_LIST, [parked]);

      const held = holdNextWriteThenFail();
      const saving = store.updatePDF(createDocument({ name: 'signed', updateDate: 5 }), 1);

      await vi.waitFor(() => expect(held.fail).toBeDefined());
      await store.batchReductionArchive(new Set([parked]));
      held.fail?.();

      await expect(saving).rejects.toThrow('QuotaExceededError');
      expect(store.PDFList).toHaveLength(0);
      expect(storedIds(IDB_KEY.PDF_LIST)).toBeUndefined();
      expect(store.archiveList.map(({ name }) => name)).toEqual(['contract']);
      expect(storedIds(IDB_KEY.ARCHIVE_LIST)).toEqual(['doc-1']);
    });

    it('文件所在的資料夾被刪除，只有簽好的那份留在垃圾桶', async () => {
      const store = usePdfStore();
      const folderStore = useFolderStore();
      const parked = createDocument({ folderId: 'f1' });

      addFolder('f1');
      store.archiveList = [parked];
      idb.set(IDB_KEY.ARCHIVE_LIST, [parked]);

      const held = holdNextWrite();
      const saving = store.updatePDF(createDocument({ name: 'signed', updateDate: 5 }), 1);

      await vi.waitFor(() => expect(held.release).toBeDefined());
      folderStore.folderList = [];

      const deleting = store.trashFilesByFolderIds(new Set(['f1']));

      held.release?.();
      await Promise.all([saving, deleting]);

      expect(store.PDFList).toHaveLength(0);
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual([]);
      expect(store.trashList.map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([{ PDFId: 'doc-1', name: 'signed' }]);
      expect(storedIds(IDB_KEY.TRASH_LIST)).toEqual(['doc-1']);
      expect(store.archiveList).toHaveLength(0);
      expect(storedIds(IDB_KEY.ARCHIVE_LIST)).toEqual([]);
    });

    it('垃圾桶那份被永久刪除，之後寫入失敗時不會回到垃圾桶', async () => {
      const store = usePdfStore();
      const parked = createDocument({ trashDate: 10 });

      store.trashList = [parked];
      idb.set(IDB_KEY.TRASH_LIST, [parked]);

      const held = holdNextWriteThenFail();
      const saving = store.updatePDF(createDocument({ name: 'signed', updateDate: 5 }), 1);

      await vi.waitFor(() => expect(held.fail).toBeDefined());
      await store.deleteTrash('doc-1');
      held.fail?.();

      await expect(saving).rejects.toThrow('QuotaExceededError');
      expect(store.PDFList).toHaveLength(0);
      expect(store.trashList).toHaveLength(0);
      expect(storedIds(IDB_KEY.TRASH_LIST)).toEqual([]);
    });
  });
});
