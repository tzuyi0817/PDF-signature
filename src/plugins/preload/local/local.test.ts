import { describe, expect, it, vi } from 'vitest';
import { IDB_KEY } from '@/constants/idb';
import { usePdfStore } from '@/stores/modules/pdf';
import { createDocument, setupPdfStoreTest, writeFromOtherTab } from '@/stores/modules/pdf/test-helpers';
import { preloadStorage } from '.';

const afterRead = vi.hoisted(() => ({ current: (_key: unknown) => {} }));

vi.mock('@/stores', async () => ({
  usePdfStore: (await import('@/stores/modules/pdf')).usePdfStore,
  useFolderStore: (await import('@/stores/modules/folder')).useFolderStore,
}));

vi.mock('idb-keyval', async () => {
  const { idb, idbKeyvalMock } = await import('@/stores/modules/pdf/test-helpers');

  return {
    ...idbKeyvalMock,
    get: (key: unknown) => {
      const value = idb.get(key);

      afterRead.current(key);

      return Promise.resolve(value);
    },
  };
});

describe('preloadStorage', () => {
  setupPdfStoreTest();

  it('讀取期間另一個分頁寫入的封存清單，載入後會重讀', async () => {
    vi.stubGlobal('document', new EventTarget());
    afterRead.current = key => {
      if (key !== IDB_KEY.ARCHIVE_LIST) return;

      afterRead.current = () => {};
      writeFromOtherTab(IDB_KEY.ARCHIVE_LIST, () => [createDocument()]);
    };

    await preloadStorage();

    await vi.waitFor(() => expect(usePdfStore().archiveList.map(({ PDFId }) => PDFId)).toEqual(['doc-1']));
  });
});
