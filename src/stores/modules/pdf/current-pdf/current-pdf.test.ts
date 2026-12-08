import { describe, expect, it, vi } from 'vitest';
import { IDB_KEY } from '@/constants/idb';
import {
  createDocument,
  createOriginal,
  createOverlay,
  idb,
  setIdbValue,
  setupPdfStoreTest,
} from '@/stores/test-helpers';
import { usePdfStore } from '..';
import type { PDF } from '@/types/pdf';

vi.mock('idb-keyval', async () => (await import('@/stores/test-helpers')).idbKeyvalMock);

describe('pdf store：目前文件的簽署結果與底圖', () => {
  setupPdfStoreTest();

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
});
