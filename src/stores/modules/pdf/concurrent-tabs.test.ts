import { describe, expect, it, vi } from 'vitest';
import { IDB_KEY } from '@/constants/idb';
import { createDocument, idb, setupPdfStoreTest, storedIds } from './test-helpers';
import { usePdfStore } from '.';
import type { PDF } from '@/types/pdf';

vi.mock('idb-keyval', async () => (await import('./test-helpers')).idbKeyvalMock);

function storedList(key: string) {
  return (idb.get(key) as PDF[] | undefined) ?? [];
}

function writeFromOtherTab(key: string, change: (list: PDF[]) => PDF[]) {
  idb.set(key, change(storedList(key)));
}

describe('pdf store：另一個分頁同時寫入', () => {
  setupPdfStoreTest();

  describe('檔案清單', () => {
    it('新增文件時保留另一個分頁新增的文件', async () => {
      const store = usePdfStore();

      writeFromOtherTab(IDB_KEY.PDF_LIST, () => [createDocument({ PDFId: 'other-tab' })]);
      await store.addPDF(createDocument());

      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['doc-1', 'other-tab']);
    });

    it('刪除文件時保留另一個分頁新增的文件', async () => {
      const store = usePdfStore();

      await store.addPDF(createDocument());
      writeFromOtherTab(IDB_KEY.PDF_LIST, list => [createDocument({ PDFId: 'other-tab' }), ...list]);
      await store.deletePDF('doc-1');

      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual(['other-tab']);
    });

    it('移到資料夾時保留另一個分頁存下的版本與新增的文件', async () => {
      const store = usePdfStore();

      await store.addPDF(createDocument());
      writeFromOtherTab(IDB_KEY.PDF_LIST, () => [
        createDocument({ PDFId: 'other-tab' }),
        createDocument({ name: 'signed-in-other-tab', updateDate: 5 }),
      ]);
      await store.moveFilesToFolder(new Set(['doc-1']), 'target');

      expect(storedList(IDB_KEY.PDF_LIST).map(({ PDFId, name, folderId }) => ({ PDFId, name, folderId }))).toEqual([
        { PDFId: 'other-tab', name: 'contract', folderId: undefined },
        { PDFId: 'doc-1', name: 'signed-in-other-tab', folderId: 'target' },
      ]);
    });
  });

  describe('更新文件', () => {
    it('另一個分頁存過較新的版本時，以新的 id 另存，兩份都保留', async () => {
      const store = usePdfStore();

      await store.addPDF(createDocument());
      await store.setCurrentPDF(createDocument({ isUpdate: true }));
      writeFromOtherTab(IDB_KEY.PDF_LIST, () => [createDocument({ name: 'signed-in-other-tab', updateDate: 5 })]);
      await store.updatePDF(createDocument({ name: 'signed-here', updateDate: 9 }), 1);

      const [saved, kept] = storedList(IDB_KEY.PDF_LIST);

      expect(storedList(IDB_KEY.PDF_LIST)).toHaveLength(2);
      expect(kept).toMatchObject({ PDFId: 'doc-1', name: 'signed-in-other-tab' });
      expect(saved.name).toBe('signed-here');
      expect(saved.PDFId).not.toBe('doc-1');
      expect(store.PDFList.map(({ PDFId, name }) => ({ PDFId, name }))).toEqual([
        { PDFId: saved.PDFId, name: 'signed-here' },
        { PDFId: 'doc-1', name: 'contract' },
      ]);
      expect(store.currentPDF.PDFId).toBe(saved.PDFId);
    });

    it('另一個分頁已把文件移出清單時，以新的 id 另存', async () => {
      const store = usePdfStore();

      await store.addPDF(createDocument());
      writeFromOtherTab(IDB_KEY.PDF_LIST, () => [createDocument({ PDFId: 'other-tab' })]);
      await store.updatePDF(createDocument({ name: 'signed-here' }), 1);

      const [saved] = storedList(IDB_KEY.PDF_LIST);

      expect(saved.name).toBe('signed-here');
      expect(saved.PDFId).not.toBe('doc-1');
      expect(storedIds(IDB_KEY.PDF_LIST)).toEqual([saved.PDFId, 'other-tab']);
    });

    it('握著更新前文件的參照，另存後仍指向清單裡原本那份', async () => {
      const store = usePdfStore();

      await store.addPDF(createDocument());

      const [held] = store.PDFList;

      writeFromOtherTab(IDB_KEY.PDF_LIST, () => [createDocument({ name: 'signed-in-other-tab', updateDate: 5 })]);
      await store.updatePDF(createDocument({ name: 'signed-here' }), 1);

      expect(store.latestVersion(held)).toMatchObject({ PDFId: 'doc-1', name: 'contract' });
    });

    it('原地更新時保留另一個分頁新增的文件，並沿用已存版本所在的資料夾', async () => {
      const store = usePdfStore();

      await store.addPDF(createDocument());
      writeFromOtherTab(IDB_KEY.PDF_LIST, () => [
        createDocument({ PDFId: 'other-tab' }),
        createDocument({ folderId: 'moved-in-other-tab' }),
      ]);
      await store.updatePDF(createDocument({ name: 'signed-here', updateDate: 9 }), 1);

      expect(storedList(IDB_KEY.PDF_LIST).map(({ PDFId, name, folderId }) => ({ PDFId, name, folderId }))).toEqual([
        { PDFId: 'other-tab', name: 'contract', folderId: undefined },
        { PDFId: 'doc-1', name: 'signed-here', folderId: 'moved-in-other-tab' },
      ]);
    });
  });
});
