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
} from '@/stores/test-helpers';
import { usePdfStore } from '..';
import type { PDF } from '@/types/pdf';

vi.mock('idb-keyval', async () => (await import('@/stores/test-helpers')).idbKeyvalMock);

describe('pdf store：垃圾桶', () => {
  setupPdfStoreTest();

  describe('重複移到垃圾桶', () => {
    type Store = ReturnType<typeof usePdfStore>;

    it.each([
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

      it('getTrash 只留下 updateDate 較新的那份，不改寫 IDB', async () => {
        const store = usePdfStore();

        seed(IDB_KEY.TRASH_LIST);
        await store.getTrash();

        expect(store.trashList.map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([
          { PDFId: 'doc-1', name: 'v200' },
          { PDFId: 'other', name: 'contract' },
        ]);
        expect(idb.get(IDB_KEY.TRASH_LIST)).toHaveLength(3);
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

  describe('要搬進的清單已有同一份文件的另一版', () => {
    type Store = ReturnType<typeof usePdfStore>;
    type Move = (store: Store, pdf: PDF) => Promise<unknown>;

    const moves: [string, 'trashList', string, Move][] = [
      ['丟垃圾桶', 'trashList', IDB_KEY.TRASH_LIST, (store, pdf) => store.addTrash(pdf, 'file')],
      ['批次丟垃圾桶', 'trashList', IDB_KEY.TRASH_LIST, (store, pdf) => store.batchAddTrash(new Set([pdf]), 'file')],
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

    it('從封存丟垃圾桶時，垃圾桶裡的另一版也保留', async () => {
      const store = usePdfStore();
      const trashed = createDocument({ name: 'first', trashDate: 10 });
      const archived = createDocument({ name: 'signed', updateDate: 5 });

      store.trashList = [trashed];
      idb.set(IDB_KEY.TRASH_LIST, [trashed]);
      store.archiveList = [archived];
      idb.set(IDB_KEY.ARCHIVE_LIST, [archived]);

      await store.addTrash(archived, 'archive');

      expect(storedList(IDB_KEY.TRASH_LIST).map(({ name }) => name)).toEqual(['signed', 'first']);
      expect(storedIds(IDB_KEY.ARCHIVE_LIST)).toEqual([]);
    });

    it('不指定來源丟垃圾桶時，封存裡的另一版不會一起移除', async () => {
      const store = usePdfStore();
      const archived = createDocument({ name: 'first' });
      const listed = createDocument({ name: 'signed', updateDate: 5 });

      store.archiveList = [archived];
      idb.set(IDB_KEY.ARCHIVE_LIST, [archived]);
      store.PDFList = [listed];
      idb.set(IDB_KEY.PDF_LIST, [listed]);

      await store.addTrash(listed);

      expect(store.archiveList.map(({ name }) => name)).toEqual(['first']);
      expect(storedList(IDB_KEY.ARCHIVE_LIST).map(({ name }) => name)).toEqual(['first']);
      expect(storedList(IDB_KEY.TRASH_LIST).map(({ name }) => name)).toEqual(['signed']);
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual([]);
    });

    it.each([
      ['封存寫入完成後', false],
      ['封存寫入期間', true],
    ] as const)('封存時改用新的 id，%s不指定來源丟垃圾桶，移出的是封存進去的那份', async (_, isPending) => {
      const store = usePdfStore();
      const archived = createDocument({ name: 'first' });
      const listed = createDocument({ name: 'signed', updateDate: 5 });

      store.archiveList = [archived];
      idb.set(IDB_KEY.ARCHIVE_LIST, [archived]);
      store.PDFList = [listed];
      idb.set(IDB_KEY.PDF_LIST, [listed]);

      const held = isPending ? holdNextWrite() : undefined;
      const archiving = store.addArchive(listed);

      if (!held) await archiving;
      await store.addTrash(listed);
      held?.release?.();
      await archiving;

      expect(store.archiveList.map(({ name }) => name)).toEqual(['first']);
      expect(storedList(IDB_KEY.ARCHIVE_LIST).map(({ name }) => name)).toEqual(['first']);
      expect(store.trashList.map(({ name }) => name)).toEqual(['signed']);
      expect(storedList(IDB_KEY.TRASH_LIST).map(({ name }) => name)).toEqual(['signed']);
    });

    it('封存時改用新的 id 但寫入失敗，之後不指定來源丟垃圾桶，移出的是檔案清單那份', async () => {
      const store = usePdfStore();
      const archived = createDocument({ name: 'first' });
      const listed = createDocument({ name: 'signed', updateDate: 5 });

      store.archiveList = [archived];
      idb.set(IDB_KEY.ARCHIVE_LIST, [archived]);
      store.PDFList = [listed];
      idb.set(IDB_KEY.PDF_LIST, [listed]);
      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(store.addArchive(listed)).rejects.toThrow('QuotaExceededError');
      await store.addTrash(listed);

      expect(store.PDFList).toEqual([]);
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual([]);
      expect(store.archiveList.map(({ name }) => name)).toEqual(['first']);
      expect(store.trashList.map(({ name }) => name)).toEqual(['signed']);
    });
  });

  describe('丟垃圾桶寫入失敗', () => {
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
      ['不指定來源丟垃圾桶', 'PDFList', IDB_KEY.PDF_LIST, (store: Store, pdf: PDF) => store.addTrash(pdf)],
      ['從檔案清單丟垃圾桶', 'PDFList', IDB_KEY.PDF_LIST, (store: Store, pdf: PDF) => store.addTrash(pdf, 'file')],
      [
        '從檔案清單批次丟垃圾桶',
        'PDFList',
        IDB_KEY.PDF_LIST,
        (store: Store, pdf: PDF) => store.batchAddTrash(new Set([pdf]), 'file'),
      ],
      [
        '從封存丟垃圾桶',
        'archiveList',
        IDB_KEY.ARCHIVE_LIST,
        (store: Store, pdf: PDF) => store.addTrash(pdf, 'archive'),
      ],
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

      it('來源清單與垃圾桶在同一個交易寫入，失敗時記憶體與儲存都不變', async () => {
        const store = usePdfStore();
        const listed = seed(store);

        setIdbValue.mockClear();
        setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

        await expect(trash(store, listed)).rejects.toThrow('QuotaExceededError');

        expect(setIdbValue).toHaveBeenCalledTimes(1);
        expect(store[sourceName].map(({ PDFId, trashDate }) => ({ PDFId, trashDate }))).toEqual([
          { PDFId: 'doc-1', trashDate: undefined },
          { PDFId: 'other', trashDate: undefined },
        ]);
        expect(store.trashList.map(({ PDFId }) => PDFId)).toEqual(['trashed']);
        expect(storedIds(sourceKey)).toEqual(['doc-1', 'other']);
        expect(storedIds(IDB_KEY.TRASH_LIST)).toEqual(['trashed']);
      });

      it('寫入成功時兩份清單一起更新', async () => {
        const store = usePdfStore();
        const listed = seed(store);

        setIdbValue.mockClear();
        await trash(store, listed);

        expect(setIdbValue).toHaveBeenCalledTimes(1);
        expect(storedIds(sourceKey)).toEqual(['other']);
        expect(storedIds(IDB_KEY.TRASH_LIST)).toEqual(['doc-1', 'trashed']);
      });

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

      it('連按兩次、第一次寫入失敗時，文件回到來源清單', async () => {
        const store = usePdfStore();
        const listed = seed(store);

        setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

        const results = await Promise.allSettled([trash(store, listed), trash(store, listed)]);

        expect(results.map(({ status }) => status)).toEqual(['rejected', 'fulfilled']);
        expect(store[sourceName].map(({ PDFId }) => PDFId)).toEqual(['doc-1', 'other']);
        expect(store.trashList.map(({ PDFId }) => PDFId)).toEqual(['trashed']);
        expect(storedIds(sourceKey)).toEqual(['doc-1', 'other']);
        expect(storedIds(IDB_KEY.TRASH_LIST)).toEqual(['trashed']);
      });
    });

    it('垃圾桶裡同一版的那份被取代後寫入失敗，原本那份回到垃圾桶', async () => {
      const store = usePdfStore();
      const document = createDocument({ name: 'listed' });
      const trashed = createDocument({ name: 'trashed', trashDate: 1 });

      store.PDFList = [document];
      idb.set(IDB_KEY.PDF_LIST, [document]);
      store.trashList = [trashed];
      idb.set(IDB_KEY.TRASH_LIST, [trashed]);
      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(store.addTrash(store.PDFList[0], 'file')).rejects.toThrow('QuotaExceededError');

      expect(store.PDFList.map(({ name }) => name)).toEqual(['listed']);
      expect(store.trashList.map(({ name, trashDate }) => ({ name, trashDate }))).toEqual([
        { name: 'trashed', trashDate: 1 },
      ]);
    });

    it('不指定來源時檔案清單與封存都有同一版，失敗後兩邊都放回', async () => {
      const store = usePdfStore();
      const document = createDocument();

      store.PDFList = [document];
      idb.set(IDB_KEY.PDF_LIST, [document]);
      store.archiveList = [createDocument()];
      idb.set(IDB_KEY.ARCHIVE_LIST, [createDocument()]);
      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(store.addTrash(store.PDFList[0])).rejects.toThrow('QuotaExceededError');

      expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
      expect(store.archiveList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
      expect(store.trashList).toEqual([]);
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['doc-1']);
      expect(storedIds(IDB_KEY.ARCHIVE_LIST)).toEqual(['doc-1']);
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

    it('刪除資料夾時丟垃圾桶寫入失敗，檔案回到檔案清單', async () => {
      const store = usePdfStore();
      const document = createDocument({ folderId: 'f1' });

      store.PDFList = [document];
      idb.set(IDB_KEY.PDF_LIST, [document]);
      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(store.trashFilesByFolderIds(new Set(['f1']))).rejects.toThrow('QuotaExceededError');

      expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
      expect(store.trashList).toEqual([]);
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['doc-1']);
    });
  });
});
