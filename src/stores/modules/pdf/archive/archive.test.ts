import { describe, expect, it, vi } from 'vitest';
import { IDB_KEY } from '@/constants/idb';
import { createDocument, idb, setIdbValue, setupPdfStoreTest, storedIds, storedList } from '@/stores/test-helpers';
import { usePdfStore } from '..';
import type { PDF } from '@/types/pdf';

vi.mock('idb-keyval', async () => (await import('@/stores/test-helpers')).idbKeyvalMock);

describe('pdf store：封存', () => {
  setupPdfStoreTest();

  describe('重複移到封存', () => {
    type Store = ReturnType<typeof usePdfStore>;

    it.each([
      ['封存', IDB_KEY.ARCHIVE_LIST, 'archiveList', (store: Store, pdf: PDF) => store.addArchive(pdf)],
      [
        '批次封存',
        IDB_KEY.ARCHIVE_LIST,
        'archiveList',
        (store: Store, pdf: PDF) => store.batchAddArchive(new Set([pdf])),
      ],
    ] as const)('同一份文件%s兩次，清單只留最後那份', async (_, key, listName, move) => {
      const store = usePdfStore();

      await move(store, createDocument({ PDFId: 'other' }));
      await move(store, createDocument({ name: 'first' }));
      await move(store, createDocument({ name: 'second' }));

      const expected = [
        { PDFId: 'doc-1', name: 'second' },
        { PDFId: 'other', name: 'contract' },
      ];

      expect(store[listName].map(({ PDFId, name }) => ({ PDFId, name }))).toEqual(expected);
      expect((idb.get(key) as PDF[]).map(({ PDFId, name }) => ({ PDFId, name }))).toEqual(expected);
    });

    describe.each([
      ['新版在前', [200, 100]],
      ['舊版在前', [100, 200]],
    ] as const)('舊資料同一 id 有兩份且%s', (_order, dates) => {
      it('批次封存只留下 updateDate 較新的那份', async () => {
        const store = usePdfStore();
        const [first, second] = dates.map(updateDate => createDocument({ name: `v${updateDate}`, updateDate }));

        store.PDFList = [first, createDocument({ PDFId: 'other' }), second];
        await store.batchAddArchive(store.documentsOf(new Set(['doc-1', 'other']), 'file'));

        const namesOf = (list: PDF[]) => list.filter(({ PDFId }) => PDFId === 'doc-1').map(({ name }) => name);

        expect(namesOf(store.PDFList)).toEqual([]);
        expect(namesOf(store.archiveList)).toEqual(['v200']);
        expect(namesOf(storedList(IDB_KEY.ARCHIVE_LIST))).toEqual(['v200']);
      });
    });

    describe.each([
      ['新版在前', [200, 100]],
      ['舊版在前', [100, 200]],
    ] as const)('載入時同一 id 有兩份且%s', (_order, dates) => {
      const seed = (key: string) => {
        const [first, second] = dates.map(updateDate => createDocument({ name: `v${updateDate}`, updateDate }));

        idb.set(key, [first, createDocument({ PDFId: 'other' }), second]);
      };

      it('getArchive 只留下 updateDate 較新的那份，不改寫 IDB', async () => {
        const store = usePdfStore();

        seed(IDB_KEY.ARCHIVE_LIST);
        await store.getArchive();

        expect(store.archiveList.map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([
          { PDFId: 'doc-1', name: 'v200' },
          { PDFId: 'other', name: 'contract' },
        ]);
        expect(idb.get(IDB_KEY.ARCHIVE_LIST)).toHaveLength(3);
      });

      it('封存載入後的文件，搬走的是較新的那份', async () => {
        const store = usePdfStore();

        seed(IDB_KEY.PDF_LIST);
        await store.getPDF();
        await store.addArchive(store.PDFList[0]);

        expect(store.archiveList.map(({ name }) => name)).toEqual(['v200']);
        expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['other']);
      });
    });
  });

  describe('要搬進的清單已有同一份文件的另一版', () => {
    type Store = ReturnType<typeof usePdfStore>;
    type Move = (store: Store, pdf: PDF) => Promise<unknown>;

    const moves: [string, 'archiveList', string, Move][] = [
      ['封存', 'archiveList', IDB_KEY.ARCHIVE_LIST, (store, pdf) => store.addArchive(pdf)],
      ['批次封存', 'archiveList', IDB_KEY.ARCHIVE_LIST, (store, pdf) => store.batchAddArchive(new Set([pdf]))],
    ];

    it.each(moves)('從檔案清單%s時，搬進去的那份改用新的 id，兩版都保留', async (_, listName, key, move) => {
      const store = usePdfStore();
      const parked = createDocument({ name: 'first' });
      const listed = createDocument({ name: 'signed', updateDate: 5 });

      store[listName] = [parked];
      idb.set(key, [parked]);
      store.PDFList = [listed];
      idb.set(IDB_KEY.PDF_LIST, [listed]);

      await move(store, listed);

      const [moved, kept] = storedList(key);

      expect(moved).toMatchObject({ name: 'signed' });
      expect(moved.PDFId).not.toBe('doc-1');
      expect(kept).toMatchObject({ PDFId: 'doc-1', name: 'first' });
      expect(store[listName].map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([
        { PDFId: moved.PDFId, name: 'signed' },
        { PDFId: 'doc-1', name: 'first' },
      ]);
      expect(store.PDFList).toHaveLength(0);
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual([]);
    });

    it('批次封存成新的 id 後寫入失敗，文件以原本的 id 回到檔案清單', async () => {
      const store = usePdfStore();
      const parked = createDocument({ name: 'first' });
      const listed = createDocument({ name: 'signed', updateDate: 5 });

      store.archiveList = [parked];
      idb.set(IDB_KEY.ARCHIVE_LIST, [parked]);
      store.PDFList = [listed];
      idb.set(IDB_KEY.PDF_LIST, [listed]);
      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(store.batchAddArchive(new Set([listed]))).rejects.toThrow('QuotaExceededError');

      expect(store.PDFList.map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([{ PDFId: 'doc-1', name: 'signed' }]);
      expect(store.archiveList.map(({ name }) => name)).toEqual(['first']);
      expect(storedList(IDB_KEY.ARCHIVE_LIST).map(({ name }) => name)).toEqual(['first']);
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['doc-1']);
    });
  });

  describe('批次封存寫入失敗', () => {
    it.each([
      ['封存清單', 0],
      ['檔案清單', 1],
    ])('%s寫入失敗時，文件回到檔案清單且兩份清單的儲存一致', async (_, failedCall) => {
      const store = usePdfStore();
      const document = createDocument();
      const other = createDocument({ PDFId: 'other' });

      store.PDFList = [document, other];
      idb.set(IDB_KEY.PDF_LIST, [document, other]);
      idb.set(IDB_KEY.ARCHIVE_LIST, []);

      if (failedCall === 1) {
        setIdbValue.mockImplementationOnce((storeKey, value) => Promise.resolve(void idb.set(storeKey, value)));
      }
      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(store.batchAddArchive(new Set([document, other]))).rejects.toThrow('QuotaExceededError');

      expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['doc-1', 'other']);
      expect(store.archiveList).toEqual([]);
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['doc-1', 'other']);
      expect(storedIds(IDB_KEY.ARCHIVE_LIST)).toEqual([]);
    });

    it('寫入期間文件已從封存丟進垃圾桶，寫入失敗後不會回到檔案清單', async () => {
      const store = usePdfStore();
      const document = createDocument();
      let failArchiveWrite: (() => void) | undefined;

      store.PDFList = [document];
      idb.set(IDB_KEY.PDF_LIST, [document]);
      setIdbValue.mockImplementationOnce(
        () =>
          new Promise<undefined>((_, reject) => {
            failArchiveWrite = () => reject(new Error('QuotaExceededError'));
          }),
      );

      const archiving = store.batchAddArchive(new Set([document]));

      await vi.waitFor(() => expect(failArchiveWrite).toBeDefined());
      await store.batchAddTrash(store.documentsOf(new Set(['doc-1']), 'archive'), 'archive');
      failArchiveWrite?.();

      await expect(archiving).rejects.toThrow('QuotaExceededError');
      expect(store.PDFList).toEqual([]);
      expect(store.archiveList).toEqual([]);
      expect(store.trashList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual([]);
    });

    it('封存寫入期間從封存還原同一份文件、封存寫入失敗時，文件回到檔案清單且只有一份', async () => {
      const store = usePdfStore();
      const document = createDocument();
      let failArchive: (() => void) | undefined;

      store.PDFList = [document];
      idb.set(IDB_KEY.PDF_LIST, [document]);
      setIdbValue.mockImplementationOnce(
        () =>
          new Promise<undefined>((_, reject) => {
            failArchive = () => reject(new Error('QuotaExceededError'));
          }),
      );

      const archiving = store.batchAddArchive(new Set([document]));

      await vi.waitFor(() => expect(failArchive).toBeDefined());
      await expect(store.batchReductionArchive(store.documentsOf(new Set(['doc-1']), 'archive'))).rejects.toThrow();
      failArchive?.();
      await expect(archiving).rejects.toThrow('QuotaExceededError');

      expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
      expect(store.archiveList).toEqual([]);
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['doc-1']);
      expect(storedIds(IDB_KEY.ARCHIVE_LIST)).toEqual([]);
    });
  });
});
