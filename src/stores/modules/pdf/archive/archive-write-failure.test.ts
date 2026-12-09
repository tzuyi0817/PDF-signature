import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { IDB_KEY } from '@/constants/idb';
import { createDocument, idb, setIdbValue, setupPdfStoreTest, storedIds, storedList } from '@/stores/test-helpers';
import { startStoredSync } from '@/utils/tab-sync';
import { usePdfStore } from '..';

vi.mock('idb-keyval', async () => (await import('@/stores/test-helpers')).idbKeyvalMock);

describe('pdf store：封存寫入失敗', () => {
  setupPdfStoreTest();

  type Store = ReturnType<typeof usePdfStore>;

  const failNextWrite = () => {
    const held: { fail?: () => void } = {};

    setIdbValue.mockImplementationOnce(
      () =>
        new Promise<undefined>((_, reject) => {
          held.fail = () => reject(new Error('QuotaExceededError'));
        }),
    );

    return held;
  };

  describe.each([
    ['封存', (store: Store, ids: string[]) => Promise.all(ids.map(id => store.addArchive(listedOf(store, id))))],
    ['批次封存', (store: Store, ids: string[]) => store.batchAddArchive(store.documentsOf(new Set(ids), 'file'))],
  ] as const)('%s', (_, archive) => {
    it('兩份清單在同一個交易寫入，失敗時記憶體與儲存都不變', async () => {
      const store = usePdfStore();
      const document = createDocument();
      const other = createDocument({ PDFId: 'other' });
      const parked = createDocument({ PDFId: 'parked' });

      store.PDFList = [document, other];
      idb.set(IDB_KEY.PDF_LIST, [document, other]);
      store.archiveList = [parked];
      idb.set(IDB_KEY.ARCHIVE_LIST, [parked]);
      setIdbValue.mockClear();
      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(archive(store, ['doc-1'])).rejects.toThrow('QuotaExceededError');

      expect(setIdbValue).toHaveBeenCalledTimes(1);
      expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['doc-1', 'other']);
      expect(store.archiveList.map(({ PDFId }) => PDFId)).toEqual(['parked']);
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['doc-1', 'other']);
      expect(storedIds(IDB_KEY.ARCHIVE_LIST)).toEqual(['parked']);
    });

    it('封存裡同一版的那份被取代後寫入失敗，原本那份回到封存', async () => {
      const store = usePdfStore();
      const document = createDocument({ name: 'listed' });
      const parked = createDocument({ name: 'parked' });

      store.PDFList = [document];
      idb.set(IDB_KEY.PDF_LIST, [document]);
      store.archiveList = [parked];
      idb.set(IDB_KEY.ARCHIVE_LIST, [parked]);
      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(archive(store, ['doc-1'])).rejects.toThrow('QuotaExceededError');

      expect(store.PDFList.map(({ name }) => name)).toEqual(['listed']);
      expect(store.archiveList.map(({ name }) => name)).toEqual(['parked']);
      expect(storedList(IDB_KEY.ARCHIVE_LIST).map(({ name }) => name)).toEqual(['parked']);
    });

    it('寫入期間文件已從封存丟進垃圾桶，寫入失敗後不會回到檔案清單', async () => {
      const store = usePdfStore();
      const document = createDocument();

      store.PDFList = [document];
      idb.set(IDB_KEY.PDF_LIST, [document]);

      const held = failNextWrite();
      const archiving = archive(store, ['doc-1']);

      await vi.waitFor(() => expect(held.fail).toBeDefined());
      await store.batchAddTrash(store.documentsOf(new Set(['doc-1']), 'archive'), 'archive');
      held.fail?.();

      await expect(archiving).rejects.toThrow('QuotaExceededError');
      expect(store.PDFList).toEqual([]);
      expect(store.archiveList).toEqual([]);
      expect(store.trashList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual([]);
      expect(storedIds(IDB_KEY.TRASH_LIST)).toEqual(['doc-1']);
    });

    it('寫入期間文件從封存丟進已有另一版的垃圾桶，寫入失敗後不會回到檔案清單', async () => {
      const store = usePdfStore();
      const document = createDocument({ updateDate: 2 });
      const trashed = createDocument({ name: 'trashed', trashDate: 1 });

      store.PDFList = [document];
      idb.set(IDB_KEY.PDF_LIST, [document]);
      store.trashList = [trashed];
      idb.set(IDB_KEY.TRASH_LIST, [trashed]);

      const held = failNextWrite();
      const archiving = archive(store, ['doc-1']);

      await vi.waitFor(() => expect(held.fail).toBeDefined());
      idb.set(IDB_KEY.PDF_LIST, [document]);
      idb.delete(IDB_KEY.ARCHIVE_LIST);
      await store.batchAddTrash(store.documentsOf(new Set(['doc-1']), 'archive'), 'archive');
      held.fail?.();

      await expect(archiving).rejects.toThrow('QuotaExceededError');
      expect(store.PDFList).toEqual([]);
      expect(store.trashList.map(({ name }) => name)).toEqual(['contract', 'trashed']);
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual([]);
      expect(storedList(IDB_KEY.TRASH_LIST).map(({ name }) => name)).toEqual(['contract', 'trashed']);
    });

    it('寫入期間文件從封存丟進垃圾桶、兩筆寫入都失敗時，文件仍存在檔案清單', async () => {
      const store = usePdfStore();
      const document = createDocument();

      store.PDFList = [document];
      idb.set(IDB_KEY.PDF_LIST, [document]);

      const held = failNextWrite();
      const archiving = archive(store, ['doc-1']);

      await vi.waitFor(() => expect(held.fail).toBeDefined());
      idb.set(IDB_KEY.PDF_LIST, [document]);
      idb.set(IDB_KEY.ARCHIVE_LIST, []);

      const trash = failNextWrite();
      const trashing = store.batchAddTrash(store.documentsOf(new Set(['doc-1']), 'archive'), 'archive');

      await vi.waitFor(() => expect(trash.fail).toBeDefined());
      held.fail?.();
      await expect(archiving).rejects.toThrow('QuotaExceededError');
      trash.fail?.();
      await expect(trashing).rejects.toThrow('QuotaExceededError');
      await Promise.resolve();

      const shown = [...store.PDFList, ...store.archiveList, ...store.trashList];

      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['doc-1']);
      expect(shown.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
    });

    it('兩筆寫入都失敗後重讀已存清單，畫面上文件回到檔案清單', async () => {
      const store = usePdfStore();
      const document = createDocument();

      onTestFinished(startStoredSync(key => store.reloadList(key)));
      store.PDFList = [document];
      idb.set(IDB_KEY.PDF_LIST, [document]);

      const held = failNextWrite();
      const archiving = archive(store, ['doc-1']);

      await vi.waitFor(() => expect(held.fail).toBeDefined());
      idb.set(IDB_KEY.PDF_LIST, [document]);
      idb.set(IDB_KEY.ARCHIVE_LIST, []);

      const trash = failNextWrite();
      const trashing = store.batchAddTrash(store.documentsOf(new Set(['doc-1']), 'archive'), 'archive');

      await vi.waitFor(() => expect(trash.fail).toBeDefined());
      held.fail?.();
      await expect(archiving).rejects.toThrow('QuotaExceededError');
      trash.fail?.();
      await expect(trashing).rejects.toThrow('QuotaExceededError');

      await vi.waitFor(() => {
        expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
        expect(store.archiveList).toEqual([]);
        expect(store.trashList).toEqual([]);
      });
    });

    it('封存寫入期間從封存還原同一份文件、封存寫入失敗時，文件回到檔案清單且只有一份', async () => {
      const store = usePdfStore();
      const document = createDocument();

      store.PDFList = [document];
      idb.set(IDB_KEY.PDF_LIST, [document]);

      const held = failNextWrite();
      const archiving = archive(store, ['doc-1']);

      await vi.waitFor(() => expect(held.fail).toBeDefined());
      idb.set(IDB_KEY.PDF_LIST, [document]);
      idb.set(IDB_KEY.ARCHIVE_LIST, []);
      await expect(store.batchReductionArchive(store.documentsOf(new Set(['doc-1']), 'archive'))).rejects.toThrow();
      held.fail?.();
      await expect(archiving).rejects.toThrow('QuotaExceededError');

      expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
      expect(store.archiveList).toEqual([]);
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['doc-1']);
      expect(storedIds(IDB_KEY.ARCHIVE_LIST)).toEqual([]);
    });

    it('寫入期間另一份上傳也失敗時，失敗的上傳不會被寫進檔案清單', async () => {
      const store = usePdfStore();
      const document = createDocument();

      store.PDFList = [document];
      idb.set(IDB_KEY.PDF_LIST, [document]);

      const upload = failNextWrite();
      const uploading = store.addPDF(createDocument({ PDFId: 'upload' }));

      await vi.waitFor(() => expect(upload.fail).toBeDefined());
      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));
      await expect(archive(store, ['doc-1'])).rejects.toThrow('QuotaExceededError');
      upload.fail?.();
      await expect(uploading).rejects.toThrow('QuotaExceededError');

      expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['doc-1']);
      expect(storedIds(IDB_KEY.ARCHIVE_LIST)).toBeUndefined();
    });
  });

  it('同一份文件連按兩次封存、第二次寫入失敗時，文件仍在封存', async () => {
    const store = usePdfStore();
    const document = createDocument();

    store.PDFList = [document];
    idb.set(IDB_KEY.PDF_LIST, [document]);

    const [listed] = store.PDFList;
    const first = store.addArchive(listed);

    setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

    const results = await Promise.allSettled([first, store.addArchive(listed)]);

    expect(results.map(({ status }) => status)).toContain('fulfilled');
    expect(store.PDFList).toEqual([]);
    expect(store.archiveList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
    expect(storedIds(IDB_KEY.PDF_LIST)).toEqual([]);
    expect(storedIds(IDB_KEY.ARCHIVE_LIST)).toEqual(['doc-1']);
  });

  it('同一份文件連按兩次封存、第一次寫入失敗時，文件回到檔案清單', async () => {
    const store = usePdfStore();
    const document = createDocument();

    store.PDFList = [document];
    idb.set(IDB_KEY.PDF_LIST, [document]);
    setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

    const [listed] = store.PDFList;
    const results = await Promise.allSettled([store.addArchive(listed), store.addArchive(listed)]);

    expect(results.map(({ status }) => status)).toEqual(['rejected', 'fulfilled']);
    expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
    expect(store.archiveList).toEqual([]);
    expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['doc-1']);
    expect(storedIds(IDB_KEY.ARCHIVE_LIST)).toBeUndefined();
  });

  it('不在檔案清單的文件封存失敗時，不會被放進檔案清單', async () => {
    const store = usePdfStore();

    setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

    await expect(store.addArchive(createDocument())).rejects.toThrow('QuotaExceededError');

    expect(store.PDFList).toEqual([]);
    expect(store.archiveList).toEqual([]);
  });
});

function listedOf(store: ReturnType<typeof usePdfStore>, id: string) {
  const listed = store.PDFList.find(({ PDFId }) => PDFId === id);

  if (!listed) throw new Error(`${id} 不在檔案清單`);

  return listed;
}
