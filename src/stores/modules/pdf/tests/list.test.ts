import { describe, expect, it, vi } from 'vitest';
import { IDB_KEY } from '@/constants/idb';
import { createDocument, createOverlay, idb, setIdbValue, setupPdfStoreTest, storedIds } from '@/stores/test-helpers';
import { toStoredDocument } from '@/utils/pdf-document';
import { usePdfStore } from '..';
import { useFolderStore } from '../../folder';
import type { PDF } from '@/types/pdf';

vi.mock('idb-keyval', async () => (await import('@/stores/test-helpers')).idbKeyvalMock);

describe('pdf store：清單寫入與版本', () => {
  setupPdfStoreTest();

  describe('寫入清單', () => {
    it('新增失敗時清單不變，重試後只有一筆', async () => {
      const store = usePdfStore();
      const document = createDocument();

      setIdbValue.mockRejectedValueOnce(new Error('QuotaExceededError'));

      await expect(store.addPDF(document)).rejects.toThrow('QuotaExceededError');
      expect(store.PDFList).toHaveLength(0);

      await store.addPDF(document);

      expect(store.PDFList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']);
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['doc-1']);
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

      await store.addPDF(createDocument({ PDFId: 'other' }));
      await store.updatePDF(createDocument({ name: 'signed' }), 1);

      const [saved] = store.PDFList;

      expect(saved.name).toBe('signed');
      expect(saved.PDFId).not.toBe('doc-1');
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual([saved.PDFId, 'other']);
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
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['b', 'a']);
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

  it.each([
    ['新版在前', [200, 100]],
    ['舊版在前', [100, 200]],
  ] as const)('載入時同一 id 有兩份且%s，getPDF 只留下 updateDate 較新的那份，不改寫 IDB', async (_, dates) => {
    const store = usePdfStore();
    const [first, second] = dates.map(updateDate => createDocument({ name: `v${updateDate}`, updateDate }));

    idb.set(IDB_KEY.PDF_LIST, [first, createDocument({ PDFId: 'other' }), second]);
    await store.getPDF();

    expect(store.PDFList.map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([
      { PDFId: 'doc-1', name: 'v200' },
      { PDFId: 'other', name: 'contract' },
    ]);
    expect(idb.get(IDB_KEY.PDF_LIST)).toHaveLength(3);
  });
});
