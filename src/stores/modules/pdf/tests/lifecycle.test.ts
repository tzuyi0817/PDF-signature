import { describe, expect, it, vi } from 'vitest';
import { IDB_KEY } from '@/constants/idb';
import { createDocument, createOriginal, createOverlay, idb, setupPdfStoreTest } from '@/stores/test-helpers';
import { hasOriginalPDF } from '@/utils/pdf-document';
import { usePdfStore } from '..';
import type { PDF } from '@/types/pdf';

vi.mock('idb-keyval', async () => (await import('@/stores/test-helpers')).idbKeyvalMock);

const DAY = 24 * 60 * 60 * 1000;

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

describe('pdf store：原始 PDF 的生命週期與舊資料', () => {
  setupPdfStoreTest();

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
