import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed } from 'vue';
import { IDB_KEY } from '@/constants/idb';
import { hasOriginalPDF, toStoredDocument } from '@/utils/pdf-document';
import { useFolderStore } from '../folder';
import { usePdfStore } from '.';
import type { PDF, StoredOverlay } from '@/types/pdf';

const idb = vi.hoisted(() => new Map<unknown, unknown>());
const setIdbValue = vi.hoisted(() =>
  vi.fn((key: unknown, value: unknown) => Promise.resolve(void idb.set(key, value))),
);

vi.mock('idb-keyval', () => ({
  get: (key: unknown) => Promise.resolve(idb.get(key)),
  set: setIdbValue,
  del: (key: unknown) => Promise.resolve(void idb.delete(key)),
}));

const DAY = 24 * 60 * 60 * 1000;

function createOriginal() {
  return new File(['%PDF-1.7 original'], 'contract.pdf', { type: 'application/pdf' });
}

function createOverlay(page: number): StoredOverlay {
  return { page, x: 0.1, y: 0.2, width: 0.3, height: 0.1, image: new Blob([`overlay-${page}`], { type: 'image/png' }) };
}

function createDocument(overrides: Partial<PDF> = {}): PDF {
  return { PDFId: 'doc-1', name: 'contract', updateDate: 1, pages: 3, data: createOriginal(), ...overrides };
}

function holdNextWrite() {
  const held: { release?: () => void } = {};

  setIdbValue.mockImplementationOnce((storeKey, value) => {
    idb.set(storeKey, value);

    return new Promise<undefined>(resolve => {
      held.release = () => resolve(undefined);
    });
  });

  return held;
}

function createLegacyDocument(): PDF {
  return {
    PDFId: 'legacy-1',
    name: 'legacy',
    updateDate: 1,
    pages: 2,
    data: null,
    canvas: [new Blob(['page-1'], { type: 'image/png' }), new Blob(['page-2'], { type: 'image/png' })],
    width: 595,
    height: 842,
    isUpdate: false,
    trashDate: 0,
  };
}

describe('pdf store：原始 PDF 與簽名 overlay', () => {
  beforeEach(() => {
    idb.clear();
    setActivePinia(createPinia());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('寫入簽署結果', () => {
    it('存下 overlay 與第一頁縮圖，原始 PDF 保留，不再產生整頁 PNG', async () => {
      const store = usePdfStore();
      const original = createOriginal();
      const thumbnail = new Blob(['thumbnail'], { type: 'image/png' });
      const overlays = [createOverlay(1), createOverlay(3)];

      await store.setCurrentPDF(createDocument({ data: original }));
      await store.setCurrentPDFSignResult({ overlays, thumbnail });

      const saved = idb.get(IDB_KEY.CURRENT_PDF) as PDF;

      expect(saved.data).toBe(original);
      expect(saved.overlays).toEqual(overlays);
      expect(saved.thumbnail).toBe(thumbnail);
      expect(saved.canvas).toBeUndefined();
    });

    it('沒有簽名的頁不會有 overlay', async () => {
      const store = usePdfStore();

      await store.setCurrentPDF(createDocument());
      await store.setCurrentPDFSignResult({ overlays: [createOverlay(2)], thumbnail: new Blob(['thumbnail']) });

      expect(store.currentPDF.overlays?.map(({ page }) => page)).toEqual([2]);
    });

    it('再次簽署時，既有 overlay 不動，新的排在後面成為額外一層', async () => {
      const store = usePdfStore();
      const first = createOverlay(1);
      const second = createOverlay(1);
      const newThumbnail = new Blob(['new-thumbnail']);

      await store.setCurrentPDF(createDocument({ overlays: [first], thumbnail: new Blob(['old-thumbnail']) }));
      await store.setCurrentPDFSignResult({ overlays: [second], thumbnail: newThumbnail });

      const saved = idb.get(IDB_KEY.CURRENT_PDF) as PDF;

      expect(saved.overlays).toHaveLength(2);
      expect(saved.overlays?.[0]?.image).toBe(first.image);
      expect(saved.overlays?.[1]?.image).toBe(second.image);
      expect(saved.thumbnail).toBe(newThumbnail);
    });

    it('寫入失敗後重試，同一批 overlay 只會存一份', async () => {
      const store = usePdfStore();
      const result = { overlays: [createOverlay(1)], thumbnail: new Blob(['thumbnail']) };

      await store.setCurrentPDF(createDocument());
      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(store.setCurrentPDFSignResult(result)).rejects.toThrow('QuotaExceededError');
      await store.setCurrentPDFSignResult(result);

      expect(store.currentPDF.overlays).toHaveLength(1);
      expect((idb.get(IDB_KEY.CURRENT_PDF) as PDF).overlays).toHaveLength(1);
    });

    it('寫入失敗時 IndexedDB 仍保留原本的目前文件', async () => {
      const store = usePdfStore();
      const result = { overlays: [createOverlay(1)], thumbnail: new Blob(['thumbnail']) };

      await store.setCurrentPDF(createDocument());
      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(store.setCurrentPDFSignResult(result)).rejects.toThrow('QuotaExceededError');

      expect((idb.get(IDB_KEY.CURRENT_PDF) as PDF | undefined)?.PDFId).toBe('doc-1');
    });

    it('還原簽名前的文件時寫入失敗，記憶體仍回到簽名前', async () => {
      const store = usePdfStore();
      const base = createDocument();

      await store.setCurrentPDF(base);
      await store.setCurrentPDFSignResult({ overlays: [createOverlay(1)], thumbnail: new Blob(['thumbnail']) });
      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(store.restoreCurrentPDF(base)).rejects.toThrow('QuotaExceededError');

      expect(store.currentPDF.overlays ?? []).toHaveLength(0);
    });
  });

  describe('編輯用底圖', () => {
    it('寫入簽署結果後，記憶體與 IndexedDB 都不帶舊底圖', async () => {
      const store = usePdfStore();

      await store.setCurrentPDF(createDocument({ overlays: [createOverlay(1)], background: createOriginal() }));
      await store.setCurrentPDFSignResult({ overlays: [createOverlay(2)], thumbnail: new Blob(['thumbnail']) });

      expect(store.currentPDF.background).toBeUndefined();
      expect((idb.get(IDB_KEY.CURRENT_PDF) as PDF).background).toBeUndefined();
      expect(store.currentPDF.overlays).toHaveLength(2);
    });

    it('同一份文件才套用底圖並寫入 IndexedDB', async () => {
      const store = usePdfStore();
      const background = createOriginal();

      await store.setCurrentPDF(createDocument({ overlays: [createOverlay(1)] }));
      await store.setCurrentPDFBackground(store.currentPDF, background);

      expect(store.currentPDF.background).toBe(background);
      expect((idb.get(IDB_KEY.CURRENT_PDF) as PDF).background).toBe(background);
    });

    it('產生底圖期間換了文件，不動新的文件', async () => {
      const store = usePdfStore();

      await store.setCurrentPDF(createDocument({ overlays: [createOverlay(1)] }));

      const stale = store.currentPDF;

      await store.setCurrentPDF(createDocument({ PDFId: 'doc-2' }));
      await store.setCurrentPDFBackground(stale, createOriginal());

      expect(store.currentPDF.PDFId).toBe('doc-2');
      expect(store.currentPDF.background).toBeUndefined();
      expect((idb.get(IDB_KEY.CURRENT_PDF) as PDF).background).toBeUndefined();
    });

    it('底圖寫入 IndexedDB 失敗時，記憶體仍有底圖', async () => {
      const store = usePdfStore();
      const background = createOriginal();

      await store.setCurrentPDF(createDocument({ overlays: [createOverlay(1)] }));
      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(store.setCurrentPDFBackground(store.currentPDF, background)).rejects.toThrow('QuotaExceededError');
      expect(store.currentPDF.background).toBe(background);
    });
  });

  describe('設定目前文件', () => {
    it('寫入失敗時記憶體與 IndexedDB 都保留原本的目前文件', async () => {
      const store = usePdfStore();

      await store.setCurrentPDF(createDocument());
      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(store.setCurrentPDF(createDocument({ PDFId: 'doc-2' }))).rejects.toThrow('QuotaExceededError');

      expect(store.currentPDF.PDFId).toBe('doc-1');
      expect((idb.get(IDB_KEY.CURRENT_PDF) as PDF).PDFId).toBe('doc-1');
    });

    it('清除失敗時記憶體仍保留目前文件', async () => {
      const store = usePdfStore();

      await store.setCurrentPDF(createDocument());
      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(store.clearCurrentPDF()).rejects.toThrow('QuotaExceededError');

      expect(store.currentPDF.PDFId).toBe('doc-1');
    });

    it('改名失敗時記憶體仍保留原本的名稱', async () => {
      const store = usePdfStore();

      await store.setCurrentPDF(createDocument());
      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(store.setCurrentPDFName('renamed')).rejects.toThrow('QuotaExceededError');

      expect(store.currentPDF.name).toBe('contract');
    });
  });

  describe('寫入清單', () => {
    const listIds = () => (idb.get(IDB_KEY.PDF_LIST) as PDF[] | undefined)?.map(({ PDFId }) => PDFId);

    it('新增失敗時清單不變，重試後只有一筆', async () => {
      const store = usePdfStore();
      const document = createDocument();

      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(store.addPDF(document)).rejects.toThrow('QuotaExceededError');
      expect(store.PDFList).toHaveLength(0);

      await store.addPDF(document);

      expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
      expect(listIds()).toEqual(['doc-1']);
    });

    it('更新失敗時清單保留原本的文件', async () => {
      const store = usePdfStore();

      await store.addPDF(createDocument());
      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(store.updatePDF(createDocument({ name: 'renamed' }), 1)).rejects.toThrow('QuotaExceededError');

      expect(store.PDFList.map(({ name }) => name)).toEqual(['contract']);
    });

    it('更新時沿用文件在清單中所在的資料夾', async () => {
      const store = usePdfStore();

      useFolderStore().folderList = [{ folderId: 'moved', name: 'M', parentId: null, createDate: 0, updateDate: 0 }];
      await store.addPDF(createDocument({ folderId: 'moved' }));
      await store.updatePDF(createDocument({ name: 'signed', folderId: 'deleted' }), 1);

      expect(store.PDFList.map(({ name, folderId }) => ({ name, folderId }))).toEqual([
        { name: 'signed', folderId: 'moved' },
      ]);
      expect((idb.get(IDB_KEY.PDF_LIST) as PDF[]).map(({ folderId }) => folderId)).toEqual(['moved']);
    });

    it('沿用資料夾的更新寫入失敗時，清單保留原本的文件', async () => {
      const store = usePdfStore();

      useFolderStore().folderList = [{ folderId: 'moved', name: 'M', parentId: null, createDate: 0, updateDate: 0 }];
      await store.addPDF(createDocument({ folderId: 'moved' }));
      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(store.updatePDF(createDocument({ name: 'signed', folderId: 'deleted' }), 1)).rejects.toThrow(
        'QuotaExceededError',
      );
      expect(store.PDFList.map(({ name, folderId }) => ({ name, folderId }))).toEqual([
        { name: 'contract', folderId: 'moved' },
      ]);
    });

    it('要更新的文件已不在清單時，以新的 id 存成另一筆', async () => {
      const store = usePdfStore();

      store.archiveList = [createDocument()];
      await store.addPDF(createDocument({ PDFId: 'other' }));
      await store.updatePDF(createDocument({ name: 'signed' }), 1);

      const [saved] = store.PDFList;

      expect(saved.name).toBe('signed');
      expect(saved.PDFId).not.toBe('doc-1');
      expect(listIds()).toEqual([saved.PDFId, 'other']);
      expect(store.archiveList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
    });

    it('目前文件已不在清單時，目前文件跟著換成存下的新 id', async () => {
      const store = usePdfStore();

      await store.setCurrentPDF(createDocument({ isUpdate: true }));
      await store.updatePDF(createDocument({ name: 'signed', isUpdate: true }), 1);

      const [saved] = store.PDFList;

      expect(saved.PDFId).not.toBe('doc-1');
      expect(store.currentPDF.PDFId).toBe(saved.PDFId);
      expect((idb.get(IDB_KEY.CURRENT_PDF) as PDF).PDFId).toBe(saved.PDFId);
    });

    it('同時新增兩份文件，兩份都會留在清單', async () => {
      const store = usePdfStore();

      await Promise.all([store.addPDF(createDocument({ PDFId: 'a' })), store.addPDF(createDocument({ PDFId: 'b' }))]);

      expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['b', 'a']);
      expect(listIds()).toEqual(['b', 'a']);
    });
  });

  describe('目前文件基於清單中的哪一版', () => {
    it.each([
      ['比清單那份舊', 100],
      ['沒有記錄', undefined],
    ])('基準版本%s時，以新的 id 另存，不覆蓋清單那份', async (_, basedOn) => {
      const store = usePdfStore();

      await store.addPDF(createDocument({ name: 'v200', updateDate: 200 }));
      await store.setCurrentPDF(createDocument({ name: 'v100', updateDate: 999, isUpdate: true }));
      await store.updatePDF(createDocument({ name: 'v100-signed', updateDate: 1000 }), basedOn);

      const [saved, kept] = store.PDFList;

      expect(store.PDFList).toHaveLength(2);
      expect(kept).toMatchObject({ PDFId: 'doc-1', name: 'v200' });
      expect(saved.PDFId).not.toBe('doc-1');
      expect(saved.name).toBe('v100-signed');
      expect(store.currentPDF.PDFId).toBe(saved.PDFId);
      expect((idb.get(IDB_KEY.PDF_LIST) as PDF[]).map(({ name }) => name)).toEqual(['v100-signed', 'v200']);
    });

    it('基準版本等於清單那份時覆蓋它', async () => {
      const store = usePdfStore();

      await store.addPDF(createDocument({ name: 'v200', updateDate: 200 }));
      await store.updatePDF(createDocument({ name: 'signed', updateDate: 1000 }), 200);

      expect(store.PDFList.map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([{ PDFId: 'doc-1', name: 'signed' }]);
    });

    it('寫入簽署結果時只蓋上存檔時間，不改動基準版本', async () => {
      const store = usePdfStore();

      await store.setCurrentPDF(createDocument({ updateDate: 100, basedOn: 100 }));
      await store.setCurrentPDFSignResult({ overlays: [createOverlay(1)], thumbnail: new Blob(['thumbnail']) }, 500);

      expect(store.currentPDF).toMatchObject({ updateDate: 500, basedOn: 100 });
      expect(idb.get(IDB_KEY.CURRENT_PDF)).toMatchObject({ updateDate: 500, basedOn: 100 });
    });

    it.each([
      ['舊版在前', [100, 200]],
      ['新版在前', [200, 100]],
    ])('升級前在%s的重複資料中開啟舊版，升級後存檔仍保留較新的那份', async (_, dates) => {
      const store = usePdfStore();
      const [first, second] = dates.map(updateDate => createDocument({ name: `v${updateDate}`, updateDate }));

      idb.set(IDB_KEY.PDF_LIST, [first, second]);
      idb.set(IDB_KEY.CURRENT_PDF, createDocument({ name: 'v100', updateDate: 999, isUpdate: true }));
      await Promise.all([store.getPDF(), store.getCurrentPDF()]);

      const base = store.currentPDF;

      await store.setCurrentPDFSignResult({ overlays: [createOverlay(1)], thumbnail: new Blob(['thumbnail']) });
      await store.updatePDF(toStoredDocument(store.currentPDF), base.basedOn);

      expect(store.PDFList.find(({ PDFId }) => PDFId === 'doc-1')?.name).toBe('v200');
      expect(store.PDFList).toHaveLength(2);
      expect((idb.get(IDB_KEY.PDF_LIST) as PDF[]).some(item => 'basedOn' in item)).toBe(false);
    });
  });

  describe('握著更新前的文件', () => {
    type Store = ReturnType<typeof usePdfStore>;

    async function updateHeldDocument() {
      const store = usePdfStore();

      await store.addPDF(createDocument());

      const [held] = store.PDFList;

      await store.updatePDF(createDocument({ name: 'signed', overlays: [createOverlay(1)] }), 1);

      return { store, held };
    }

    it.each([
      ['封存', IDB_KEY.ARCHIVE_LIST, (store: Store, pdf: PDF) => store.addArchive(pdf)],
      ['批次封存', IDB_KEY.ARCHIVE_LIST, (store: Store, pdf: PDF) => store.batchAddArchive(new Set([pdf]))],
      ['丟垃圾桶', IDB_KEY.TRASH_LIST, (store: Store, pdf: PDF) => store.addTrash(pdf, 'file')],
      ['批次丟垃圾桶', IDB_KEY.TRASH_LIST, (store: Store, pdf: PDF) => store.batchAddTrash(new Set([pdf]), 'file')],
    ])('%s時搬移的是更新後的版本', async (_, key, move) => {
      const { store, held } = await updateHeldDocument();

      await move(store, held);

      expect(store.PDFList).toHaveLength(0);
      expect((idb.get(key) as PDF[]).map(({ name, overlays }) => ({ name, overlays: overlays?.length }))).toEqual([
        { name: 'signed', overlays: 1 },
      ]);
    });

    it('取得更新後的版本', async () => {
      const { store, held } = await updateHeldDocument();

      expect(store.latestVersion(held).name).toBe('signed');
    });

    it('依 id 取出仍在來源清單中的版本', async () => {
      const { store } = await updateHeldDocument();

      await store.addPDF(createDocument({ PDFId: 'doc-2', name: 'other' }));

      expect([...store.documentsOf(new Set(['doc-1', 'missing']), 'file')].map(({ name }) => name)).toEqual(['signed']);
      expect(store.documentsOf(new Set(['doc-1']), 'archive').size).toBe(0);
    });

    it('更新寫入失敗時，封存的仍是原本的版本', async () => {
      const store = usePdfStore();

      await store.addPDF(createDocument());

      const [held] = store.PDFList;

      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));
      await expect(store.updatePDF(createDocument({ name: 'signed' }), 1)).rejects.toThrow('QuotaExceededError');
      await store.batchAddArchive(new Set([held]));

      expect((idb.get(IDB_KEY.ARCHIVE_LIST) as PDF[]).map(({ name }) => name)).toEqual(['contract']);
    });

    it('更新寫入期間移到其他資料夾、更新失敗時，文件回到原本的版本但留在新的資料夾', async () => {
      const store = usePdfStore();
      const write: { fail?: (error: Error) => void } = {};

      useFolderStore().folderList = [{ folderId: 'target', name: 'T', parentId: null, createDate: 0, updateDate: 0 }];
      await store.addPDF(createDocument());

      const [held] = store.PDFList;

      setIdbValue.mockImplementationOnce(
        () =>
          new Promise<undefined>((_, reject) => {
            write.fail = error => reject(error);
          }),
      );

      const updating = store.updatePDF(createDocument({ name: 'signed' }), 1);

      await store.moveFilesToFolder(new Set(['doc-1']), 'target');
      write.fail?.(new Error('QuotaExceededError'));

      await expect(updating).rejects.toThrow('QuotaExceededError');
      expect(store.PDFList.map(({ name, folderId }) => ({ name, folderId }))).toEqual([
        { name: 'contract', folderId: 'target' },
      ]);
      expect(store.latestVersion(held)).toMatchObject({ name: 'contract', folderId: 'target' });
    });

    it('移到資料夾寫入失敗時，文件回到原本的資料夾', async () => {
      const store = usePdfStore();

      useFolderStore().folderList = [
        { folderId: 'source', name: 'S', parentId: null, createDate: 0, updateDate: 0 },
        { folderId: 'target', name: 'T', parentId: null, createDate: 0, updateDate: 0 },
      ];
      await store.addPDF(createDocument({ folderId: 'source' }));
      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(store.moveFilesToFolder(new Set(['doc-1']), 'target')).rejects.toThrow('QuotaExceededError');
      expect(store.PDFList.map(({ folderId }) => folderId)).toEqual(['source']);
    });
  });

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
    const storedIds = (key: string) => (idb.get(key) as PDF[] | undefined)?.map(({ PDFId }) => PDFId);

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

  describe('從封存與垃圾桶還原', () => {
    const storedIds = (key: string) => (idb.get(key) as PDF[] | undefined)?.map(({ PDFId }) => PDFId);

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
    ] as const)('從%s還原時第二次寫入失敗，畫面與 IndexedDB 一致', async (_, key, listName, restore) => {
      const store = usePdfStore();
      const document = createDocument();

      store[listName] = [document];
      idb.set(key, [document]);
      setIdbValue
        .mockImplementationOnce((storeKey, value) => Promise.resolve(void idb.set(storeKey, value)))
        .mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(store[restore](new Set([document]))).rejects.toThrow('QuotaExceededError');

      expect(store[listName].map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
      expect(storedIds(key)).toEqual(['doc-1']);
      expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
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
      setIdbValue
        .mockImplementationOnce((storeKey, value) => Promise.resolve(void idb.set(storeKey, value)))
        .mockImplementationOnce(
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

  describe('原始 PDF 的生命週期', () => {
    it('從列表移到封存再移到垃圾桶，原始 PDF 與 overlay 都還在', async () => {
      const store = usePdfStore();
      const original = createOriginal();
      const document = createDocument({ data: original, overlays: [createOverlay(1)] });

      await store.addPDF(document);
      expect((idb.get(IDB_KEY.PDF_LIST) as PDF[])[0]?.data).toBe(original);

      await store.addArchive(store.PDFList[0]!);
      expect((idb.get(IDB_KEY.ARCHIVE_LIST) as PDF[])[0]?.data).toBe(original);

      await store.addTrash(store.archiveList[0]!, 'archive');

      const [trashed] = idb.get(IDB_KEY.TRASH_LIST) as PDF[];

      expect(trashed?.data).toBe(original);
      expect(trashed?.overlays).toHaveLength(1);
    });

    it('垃圾桶滿 30 天清除時，原始 PDF 隨文件一併從 IDB 刪除', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-11-16T00:00:00Z'));

      const store = usePdfStore();

      await store.addTrash(createDocument());
      vi.setSystemTime(Date.now() + 30 * DAY);
      await store.filterTrash();

      expect(store.trashList).toEqual([]);
      expect(idb.get(IDB_KEY.TRASH_LIST)).toEqual([]);
    });

    it('垃圾桶未滿 30 天時，原始 PDF 保留', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-11-16T00:00:00Z'));

      const store = usePdfStore();
      const original = createOriginal();

      await store.addTrash(createDocument({ data: original }));
      vi.setSystemTime(Date.now() + 30 * DAY - 1);
      await store.filterTrash();

      expect((idb.get(IDB_KEY.TRASH_LIST) as PDF[])[0]?.data).toBe(original);
    });
  });

  describe('此變更前儲存的文件', () => {
    it('只有 PNG 頁、沒有原始 PDF 的文件照原樣載入', async () => {
      const legacy = createLegacyDocument();

      idb.set(IDB_KEY.PDF_LIST, [legacy]);
      idb.set(IDB_KEY.CURRENT_PDF, legacy);

      const store = usePdfStore();

      await Promise.all([store.getPDF(), store.getCurrentPDF()]);

      expect(store.PDFList).toEqual([legacy]);
      expect(store.currentPDF).toEqual(legacy);
      expect(store.PDFList[0]?.canvas).toHaveLength(2);
    });

    it('以有沒有原始 PDF 區分新舊文件', () => {
      expect(hasOriginalPDF(createLegacyDocument())).toBe(false);
      expect(hasOriginalPDF(createDocument())).toBe(true);
    });
  });
});
