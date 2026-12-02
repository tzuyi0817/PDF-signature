import { describe, expect, it, vi } from 'vitest';
import { IDB_KEY } from '@/constants/idb';
import { createDocument, idb, setIdbValue, setupPdfStoreTest, storedIds } from './test-helpers';
import { usePdfStore } from '.';
import type { PDF } from '@/types/pdf';

vi.mock('idb-keyval', async () => (await import('./test-helpers')).idbKeyvalMock);

describe('pdf store：封存與垃圾桶', () => {
  setupPdfStoreTest();

  describe('重複移到封存與垃圾桶', () => {
    type Store = ReturnType<typeof usePdfStore>;

    it.each([
      ['封存', IDB_KEY.ARCHIVE_LIST, 'archiveList', (store: Store, pdf: PDF) => store.addArchive(pdf)],
      [
        '批次封存',
        IDB_KEY.ARCHIVE_LIST,
        'archiveList',
        (store: Store, pdf: PDF) => store.batchAddArchive(new Set([pdf])),
      ],
      ['丟垃圾桶', IDB_KEY.TRASH_LIST, 'trashList', (store: Store, pdf: PDF) => store.addTrash(pdf)],
      [
        '批次丟垃圾桶',
        IDB_KEY.TRASH_LIST,
        'trashList',
        (store: Store, pdf: PDF) => store.batchAddTrash(new Set([pdf]), 'file'),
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
      const ids = new Set(['doc-1', 'other']);

      it.each([
        [
          '批次封存',
          'PDFList',
          'archiveList',
          IDB_KEY.ARCHIVE_LIST,
          (store: Store) => store.batchAddArchive(store.documentsOf(ids, 'file')),
        ],
        [
          '批次丟垃圾桶',
          'PDFList',
          'trashList',
          IDB_KEY.TRASH_LIST,
          (store: Store) => store.batchAddTrash(store.documentsOf(ids, 'file'), 'file'),
        ],
        [
          '從封存批次丟垃圾桶',
          'archiveList',
          'trashList',
          IDB_KEY.TRASH_LIST,
          (store: Store) => store.batchAddTrash(store.documentsOf(ids, 'archive'), 'archive'),
        ],
        [
          '刪除所在資料夾',
          'PDFList',
          'trashList',
          IDB_KEY.TRASH_LIST,
          (store: Store) => store.trashFilesByFolderIds(new Set(['f1'])),
        ],
      ] as const)('%s只留下 updateDate 較新的那份', async (_, source, listName, key, move) => {
        const store = usePdfStore();
        const [first, second] = dates.map(updateDate =>
          createDocument({ name: `v${updateDate}`, updateDate, folderId: 'f1' }),
        );

        store[source] = [first, createDocument({ PDFId: 'other', folderId: 'f1' }), second];
        await move(store);

        const namesOf = (list: PDF[]) => list.filter(({ PDFId }) => PDFId === 'doc-1').map(({ name }) => name);

        expect(namesOf(store[source])).toEqual([]);
        expect(namesOf(store[listName])).toEqual(['v200']);
        expect(namesOf(idb.get(key) as PDF[])).toEqual(['v200']);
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

      it.each([
        ['getPDF', IDB_KEY.PDF_LIST, 'PDFList', (store: Store) => store.getPDF()],
        ['getArchive', IDB_KEY.ARCHIVE_LIST, 'archiveList', (store: Store) => store.getArchive()],
        ['getTrash', IDB_KEY.TRASH_LIST, 'trashList', (store: Store) => store.getTrash()],
      ] as const)('%s 只留下 updateDate 較新的那份，不改寫 IDB', async (_, key, listName, load) => {
        const store = usePdfStore();

        seed(key);
        await load(store);

        expect(store[listName].map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([
          { PDFId: 'doc-1', name: 'v200' },
          { PDFId: 'other', name: 'contract' },
        ]);
        expect(idb.get(key)).toHaveLength(3);
      });

      it('封存載入後的文件，搬走的是較新的那份', async () => {
        const store = usePdfStore();

        seed(IDB_KEY.PDF_LIST);
        await store.getPDF();
        await store.addArchive(store.PDFList[0]);

        expect(store.archiveList.map(({ name }) => name)).toEqual(['v200']);
        expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['other']);
      });

      it('從垃圾桶還原載入後的文件，檔案清單只有一份', async () => {
        const store = usePdfStore();

        seed(IDB_KEY.TRASH_LIST);
        await store.getTrash();
        await store.batchReductionTrash(store.documentsOf(new Set(['doc-1']), 'trash'));

        expect(store.PDFList.map(({ name }) => name)).toEqual(['v200']);
        expect(store.trashList.map(({ PDFId }) => PDFId)).toEqual(['other']);
      });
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

    it('寫入期間從封存還原同一份文件且兩邊寫入都失敗，文件仍留在封存', async () => {
      const store = usePdfStore();
      const document = createDocument();
      const failures: (() => void)[] = [];
      const holdFailingWrite = () =>
        setIdbValue.mockImplementationOnce(
          () =>
            new Promise<undefined>((_, reject) => {
              failures.push(() => reject(new Error('QuotaExceededError')));
            }),
        );

      store.PDFList = [document];
      idb.set(IDB_KEY.PDF_LIST, [document]);
      holdFailingWrite();
      holdFailingWrite();

      const archiving = store.batchAddArchive(new Set([document]));
      const restoring = store.batchReductionArchive(store.documentsOf(new Set(['doc-1']), 'archive'));

      await vi.waitFor(() => expect(failures).toHaveLength(2));
      failures.shift()?.();
      await expect(archiving).rejects.toThrow('QuotaExceededError');
      failures.shift()?.();
      await expect(restoring).rejects.toThrow('QuotaExceededError');

      expect(store.PDFList).toEqual([]);
      expect(store.archiveList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
      expect(storedIds(IDB_KEY.ARCHIVE_LIST)).toEqual(['doc-1']);
    });
  });
});
