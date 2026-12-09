import { describe, expect, it, vi } from 'vitest';
import { IDB_KEY } from '@/constants/idb';
import { createDocument, setupPdfStoreTest, storedIds, storedList, writeFromOtherTab } from '@/stores/test-helpers';
import { usePdfStore } from '..';
import { useFolderStore } from '../../folder';
import type { PDF } from '@/types/pdf';

vi.mock('idb-keyval', async () => (await import('@/stores/test-helpers')).idbKeyvalMock);

type Store = ReturnType<typeof usePdfStore>;

const DAY = 24 * 60 * 60 * 1000;
const other = (overrides: Partial<PDF> = {}) => createDocument({ PDFId: 'other-tab', ...overrides });
const names = (key: string) => storedList(key).map(({ PDFId, name }) => ({ PDFId, name }));

const moves: [string, string, (store: Store, pdf: PDF) => Promise<unknown>][] = [
  ['封存', IDB_KEY.ARCHIVE_LIST, (store, pdf) => store.addArchive(pdf)],
  ['批次封存', IDB_KEY.ARCHIVE_LIST, (store, pdf) => store.batchAddArchive(new Set([pdf]))],
  ['丟垃圾桶', IDB_KEY.TRASH_LIST, (store, pdf) => store.addTrash(pdf, 'file')],
  ['批次丟垃圾桶', IDB_KEY.TRASH_LIST, (store, pdf) => store.batchAddTrash(new Set([pdf]), 'file')],
];

describe('pdf store：另一個分頁同時寫入（清單之間的搬移）', () => {
  setupPdfStoreTest();

  describe.each(moves)('%s', (_, key, move) => {
    it('保留另一個分頁在兩份清單新增的文件', async () => {
      const store = usePdfStore();

      await store.addPDF(createDocument());
      writeFromOtherTab(IDB_KEY.PDF_LIST, list => [other({ PDFId: 'other-file' }), ...list]);
      writeFromOtherTab(key, () => [other()]);
      await expect(move(store, store.PDFList[0])).resolves.toBe(true);

      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['other-file']);
      expect(storedIds(key)).toEqual(['doc-1', 'other-tab']);
    });

    it('另一個分頁存過較新的版本時，較新的那份留在檔案清單', async () => {
      const store = usePdfStore();

      await store.addPDF(createDocument());
      writeFromOtherTab(IDB_KEY.PDF_LIST, () => [createDocument({ name: 'signed-in-other-tab', updateDate: 5 })]);
      await move(store, store.PDFList[0]);

      expect(names(IDB_KEY.PDF_LIST)).toEqual([{ PDFId: 'doc-1', name: 'signed-in-other-tab' }]);
      expect(names(key)).toEqual([{ PDFId: 'doc-1', name: 'contract' }]);
    });

    it('另一個分頁已把文件搬到別的清單時不搬，畫面上也不留在這份清單', async () => {
      const store = usePdfStore();
      const elsewhere = key === IDB_KEY.ARCHIVE_LIST ? IDB_KEY.TRASH_LIST : IDB_KEY.ARCHIVE_LIST;
      const listName = key === IDB_KEY.ARCHIVE_LIST ? 'archiveList' : 'trashList';

      await store.addPDF(createDocument());
      writeFromOtherTab(IDB_KEY.PDF_LIST, () => []);
      writeFromOtherTab(elsewhere, () => [createDocument()]);
      await expect(move(store, store.PDFList[0])).resolves.toBe(false);

      expect(storedIds(key)).toEqual([]);
      expect(storedIds(elsewhere)).toEqual(['doc-1']);
      expect(store[listName]).toEqual([]);
      expect(store.PDFList).toEqual([]);
    });
  });

  it('從封存丟垃圾桶時，另一個分頁已把文件還原到檔案清單就不搬', async () => {
    const store = usePdfStore();

    await store.addPDF(createDocument());
    await store.addArchive(store.PDFList[0]);
    writeFromOtherTab(IDB_KEY.ARCHIVE_LIST, () => []);
    writeFromOtherTab(IDB_KEY.PDF_LIST, () => [createDocument()]);
    await store.addTrash(store.archiveList[0], 'archive');

    expect(storedIds(IDB_KEY.TRASH_LIST)).toEqual([]);
    expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['doc-1']);
    expect(store.trashList).toEqual([]);
    expect(store.archiveList).toEqual([]);
  });

  it('批次封存時只放棄另一個分頁已搬走的那份，其餘照常封存，被取代的同一版放回封存', async () => {
    const store = usePdfStore();
    const parked = createDocument({ name: 'parked' });

    await store.addPDF(createDocument({ PDFId: 'doc-2' }));
    await store.addPDF(createDocument());
    store.archiveList = [parked];
    writeFromOtherTab(IDB_KEY.ARCHIVE_LIST, () => [parked]);
    writeFromOtherTab(IDB_KEY.PDF_LIST, list => list.filter(({ PDFId }) => PDFId !== 'doc-1'));
    writeFromOtherTab(IDB_KEY.TRASH_LIST, () => [createDocument()]);
    await store.batchAddArchive(store.documentsOf(new Set(['doc-1', 'doc-2']), 'file'));

    expect(names(IDB_KEY.ARCHIVE_LIST)).toEqual([
      { PDFId: 'doc-2', name: 'contract' },
      { PDFId: 'doc-1', name: 'parked' },
    ]);
    expect(store.archiveList.map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([
      { PDFId: 'doc-2', name: 'contract' },
      { PDFId: 'doc-1', name: 'parked' },
    ]);
    expect(store.PDFList).toEqual([]);
  });

  it('從封存丟垃圾桶時，保留另一個分頁封存與丟棄的文件', async () => {
    const store = usePdfStore();

    await store.addPDF(createDocument());
    await store.addArchive(store.PDFList[0]);
    writeFromOtherTab(IDB_KEY.ARCHIVE_LIST, list => [other({ PDFId: 'other-archive' }), ...list]);
    writeFromOtherTab(IDB_KEY.TRASH_LIST, () => [other()]);
    await store.batchAddTrash(new Set(store.archiveList), 'archive');

    expect(storedIds(IDB_KEY.ARCHIVE_LIST)).toEqual(['other-archive']);
    expect(storedIds(IDB_KEY.TRASH_LIST)).toEqual(['doc-1', 'other-tab']);
  });

  describe('永久刪除', () => {
    it.each<[string, (store: Store) => unknown]>([
      ['單筆', store => store.deleteTrash('doc-1')],
      ['批次', store => store.batchDeleteTrash(new Set(store.trashList))],
    ])('%s刪除時保留另一個分頁丟進垃圾桶的文件', async (_, remove) => {
      const store = usePdfStore();

      await store.addPDF(createDocument());
      await store.addTrash(store.PDFList[0], 'file');
      writeFromOtherTab(IDB_KEY.TRASH_LIST, list => [other(), ...list]);
      await remove(store);

      expect(storedIds(IDB_KEY.TRASH_LIST)).toEqual(['other-tab']);
    });
  });

  describe.each<[string, string, (store: Store) => Promise<unknown>, (store: Store) => Promise<unknown>]>([
    [
      '從封存還原',
      IDB_KEY.ARCHIVE_LIST,
      store => store.addArchive(store.PDFList[0]),
      store => store.batchReductionArchive(new Set(store.archiveList)),
    ],
    [
      '從垃圾桶還原',
      IDB_KEY.TRASH_LIST,
      store => store.addTrash(store.PDFList[0], 'file'),
      store => store.batchReductionTrash(new Set(store.trashList)),
    ],
  ])('%s', (_, key, park, restore) => {
    it('保留另一個分頁在兩份清單新增的文件', async () => {
      const store = usePdfStore();

      await store.addPDF(createDocument());
      await park(store);
      writeFromOtherTab(IDB_KEY.PDF_LIST, () => [other({ PDFId: 'other-file' })]);
      writeFromOtherTab(key, list => [other(), ...list]);
      await restore(store);

      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['doc-1', 'other-file']);
      expect(storedIds(key)).toEqual(['other-tab']);
    });

    it('檔案清單已有另一個分頁存下的另一版時不覆蓋它，還原的那份以新的 id 保留', async () => {
      const store = usePdfStore();

      await store.addPDF(createDocument());
      await park(store);
      writeFromOtherTab(IDB_KEY.PDF_LIST, () => [createDocument({ name: 'signed-in-other-tab', updateDate: 5 })]);
      await restore(store);

      const [restored] = names(IDB_KEY.PDF_LIST);

      expect(names(IDB_KEY.PDF_LIST)).toEqual([
        { PDFId: restored.PDFId, name: 'contract' },
        { PDFId: 'doc-1', name: 'signed-in-other-tab' },
      ]);
      expect(restored.PDFId).not.toBe('doc-1');
      expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual([restored.PDFId]);
      expect(storedIds(key)).toEqual([]);
    });
  });

  it('清理過期的垃圾時，保留另一個分頁剛丟的文件，並清掉已存清單裡過期的', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(100 * DAY);

    const store = usePdfStore();

    writeFromOtherTab(IDB_KEY.TRASH_LIST, () => [
      other({ PDFId: 'fresh', trashDate: 99 * DAY }),
      other({ PDFId: 'expired', trashDate: 10 * DAY }),
    ]);
    await store.filterTrash();

    expect(storedIds(IDB_KEY.TRASH_LIST)).toEqual(['fresh']);
  });

  it('刪除資料夾時，保留另一個分頁新增的文件，並清掉已存封存清單裡指向該資料夾的 folderId', async () => {
    const store = usePdfStore();

    useFolderStore().folderList = [{ folderId: 'deleted', name: 'D', parentId: null, createDate: 0, updateDate: 0 }];
    await store.addPDF(createDocument({ folderId: 'deleted' }));
    await store.addPDF(createDocument({ PDFId: 'archived', folderId: 'deleted' }));
    await store.addArchive(store.PDFList[0]);
    writeFromOtherTab(IDB_KEY.PDF_LIST, list => [other({ PDFId: 'other-file' }), ...list]);
    writeFromOtherTab(IDB_KEY.ARCHIVE_LIST, list => [other({ PDFId: 'other-archive', folderId: 'deleted' }), ...list]);
    writeFromOtherTab(IDB_KEY.TRASH_LIST, () => [other()]);
    await store.trashFilesByFolderIds(new Set(['deleted']));

    expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['other-file']);
    expect(storedIds(IDB_KEY.TRASH_LIST)).toEqual(['doc-1', 'other-tab']);
    expect(storedList(IDB_KEY.ARCHIVE_LIST).map(({ PDFId, folderId }) => ({ PDFId, folderId }))).toEqual([
      { PDFId: 'other-archive', folderId: undefined },
      { PDFId: 'archived', folderId: undefined },
    ]);
  });
});
