import { describe, expect, it, vi } from 'vitest';
import { IDB_KEY } from '@/constants/idb';
import { createDocument, idb, setIdbValue, setupPdfStoreTest, storedIds, storedList } from '@/stores/test-helpers';
import { usePdfStore } from '..';
import type { PDF } from '@/types/pdf';

vi.mock('idb-keyval', async () => (await import('@/stores/test-helpers')).idbKeyvalMock);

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

describe('pdf store：丟垃圾桶還沒寫完就永久刪除', () => {
  setupPdfStoreTest();

  describe.each([
    ['不指定來源丟垃圾桶', 'PDFList', IDB_KEY.PDF_LIST, (store: Store, pdf: PDF) => store.addTrash(pdf)],
    ['從檔案清單丟垃圾桶', 'PDFList', IDB_KEY.PDF_LIST, (store: Store, pdf: PDF) => store.addTrash(pdf, 'file')],
    [
      '從檔案清單批次丟垃圾桶',
      'PDFList',
      IDB_KEY.PDF_LIST,
      (store: Store, pdf: PDF) => store.batchAddTrash(new Set([pdf]), 'file'),
    ],
    ['從封存丟垃圾桶', 'archiveList', IDB_KEY.ARCHIVE_LIST, (store: Store, pdf: PDF) => store.addTrash(pdf, 'archive')],
    [
      '從封存批次丟垃圾桶',
      'archiveList',
      IDB_KEY.ARCHIVE_LIST,
      (store: Store, pdf: PDF) => store.batchAddTrash(new Set([pdf]), 'archive'),
    ],
  ] as const)('%s', (_, sourceName, sourceKey, trash) => {
    const seed = (store: Store) => {
      const document = createDocument();
      const other = createDocument({ PDFId: 'other' });
      const trashed = createDocument({ PDFId: 'trashed', trashDate: 1 });

      store[sourceName] = [document, other];
      idb.set(sourceKey, [document, other]);
      store.trashList = [trashed];
      idb.set(IDB_KEY.TRASH_LIST, [trashed]);

      return store[sourceName][0];
    };

    it.each([
      ['單筆', (store: Store) => store.deleteTrash('doc-1')],
      ['批次', (store: Store) => store.batchDeleteTrash(store.documentsOf(new Set(['doc-1']), 'trash'))],
    ])('寫入期間文件已被%s永久刪除，寫入失敗後不會回到來源清單', async (_kind, remove) => {
      const store = usePdfStore();
      const listed = seed(store);
      const stored = { source: storedList(sourceKey), trash: storedList(IDB_KEY.TRASH_LIST) };
      const held = failNextWrite();
      const trashing = trash(store, listed);

      await vi.waitFor(() => expect(held.fail).toBeDefined());
      idb.set(sourceKey, stored.source);
      idb.set(IDB_KEY.TRASH_LIST, stored.trash);
      await remove(store);
      held.fail?.();

      await expect(trashing).rejects.toThrow('QuotaExceededError');
      expect(store[sourceName].map(({ PDFId }) => PDFId)).toEqual(['other']);
      expect(store.trashList.map(({ PDFId }) => PDFId)).toEqual(['trashed']);
      expect(storedIds(sourceKey)).toEqual(['other']);
      expect(storedIds(IDB_KEY.TRASH_LIST)).toEqual(['trashed']);
    });
  });

  it('封存與從封存丟垃圾桶都還沒寫完就永久刪除，兩次寫入都失敗後不會回到檔案清單', async () => {
    const store = usePdfStore();
    const document = createDocument();

    store.PDFList = [document];
    idb.set(IDB_KEY.PDF_LIST, [document]);

    const archiveWrite = failNextWrite();
    const archiving = store.addArchive(store.PDFList[0]);

    await vi.waitFor(() => expect(archiveWrite.fail).toBeDefined());

    const trashWrite = failNextWrite();
    const trashing = store.addTrash(store.archiveList[0], 'archive');

    await vi.waitFor(() => expect(trashWrite.fail).toBeDefined());
    idb.set(IDB_KEY.PDF_LIST, [document]);
    idb.delete(IDB_KEY.ARCHIVE_LIST);
    idb.delete(IDB_KEY.TRASH_LIST);
    await store.deleteTrash('doc-1');
    archiveWrite.fail?.();
    trashWrite.fail?.();

    await expect(archiving).rejects.toThrow('QuotaExceededError');
    await expect(trashing).rejects.toThrow('QuotaExceededError');
    expect(store.PDFList).toEqual([]);
    expect(store.archiveList).toEqual([]);
    expect(store.trashList).toEqual([]);
    expect(storedIds(IDB_KEY.PDF_LIST)).toEqual([]);
  });

  it('封存與從封存丟進已有另一版的垃圾桶都還沒寫完就永久刪除，兩次寫入都失敗後不會回到檔案清單', async () => {
    const store = usePdfStore();
    const document = createDocument({ updateDate: 2 });
    const trashed = createDocument({ name: 'trashed', trashDate: 1 });

    store.PDFList = [document];
    idb.set(IDB_KEY.PDF_LIST, [document]);
    store.trashList = [trashed];
    idb.set(IDB_KEY.TRASH_LIST, [trashed]);

    const archiveWrite = failNextWrite();
    const archiving = store.addArchive(store.PDFList[0]);

    await vi.waitFor(() => expect(archiveWrite.fail).toBeDefined());

    const trashWrite = failNextWrite();
    const trashing = store.addTrash(store.archiveList[0], 'archive');

    await vi.waitFor(() => expect(trashWrite.fail).toBeDefined());

    const [renamed] = store.trashList;

    idb.set(IDB_KEY.PDF_LIST, [document]);
    idb.delete(IDB_KEY.ARCHIVE_LIST);
    idb.set(IDB_KEY.TRASH_LIST, [trashed]);
    await store.deleteTrash(renamed.PDFId);
    archiveWrite.fail?.();
    trashWrite.fail?.();

    await expect(archiving).rejects.toThrow('QuotaExceededError');
    await expect(trashing).rejects.toThrow('QuotaExceededError');
    expect(store.PDFList).toEqual([]);
    expect(storedIds(IDB_KEY.PDF_LIST)).toEqual([]);
    expect(storedIds(IDB_KEY.TRASH_LIST)).toEqual(['doc-1']);
  });

  it('封存寫入期間永久刪除垃圾桶裡同 id 的另一版，封存失敗後檔案清單那份還在', async () => {
    const store = usePdfStore();
    const document = createDocument();
    const trashed = createDocument({ name: 'trashed', trashDate: 1 });

    store.PDFList = [document];
    idb.set(IDB_KEY.PDF_LIST, [document]);
    store.trashList = [trashed];
    idb.set(IDB_KEY.TRASH_LIST, [trashed]);

    const held = failNextWrite();
    const archiving = store.addArchive(store.PDFList[0]);

    await vi.waitFor(() => expect(held.fail).toBeDefined());
    idb.set(IDB_KEY.PDF_LIST, [document]);
    idb.delete(IDB_KEY.ARCHIVE_LIST);
    await store.deleteTrash('doc-1');
    held.fail?.();

    await expect(archiving).rejects.toThrow('QuotaExceededError');
    expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
    expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['doc-1']);
    expect(storedIds(IDB_KEY.TRASH_LIST)).toEqual([]);
  });
});
