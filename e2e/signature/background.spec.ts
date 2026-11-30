import { expect, test, type Page } from '@playwright/test';
import { IDB_KEY } from '@/constants/idb';
import { readStoredBackgroundSize, setMockCurrentPDF, STORED_BLOB } from '../mocks/file';

function delayStoredRead(page: Page, key: string) {
  return page.addInitScript(delayedKey => {
    const { get } = IDBObjectStore.prototype;

    IDBObjectStore.prototype.get = function (query: IDBValidKey | IDBKeyRange) {
      const request = get.call(this, query);

      if (query !== delayedKey) return request;

      let handler: IDBRequest['onsuccess'] = null;

      Object.defineProperty(request, 'onsuccess', {
        get: () => handler,
        set: (value: IDBRequest['onsuccess']) => {
          handler = value;
        },
      });
      request.addEventListener('success', event => {
        setTimeout(() => handler?.call(request, event), 2000);
      });

      return request;
    };
  }, key);
}

test.describe('signature background', { tag: [STORED_BLOB] }, () => {
  test('draws the stored signatures when the document loads after the page', async ({ page }) => {
    test.slow();
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await setMockCurrentPDF(page, 'signed');
    await delayStoredRead(page, IDB_KEY.CURRENT_PDF);
    await page.goto('/signature');

    await expect(page.getByRole('button', { name: /next step/i })).toBeEnabled({ timeout: 30_000 });
    expect(await readStoredBackgroundSize(page, IDB_KEY.CURRENT_PDF)).not.toBeNull();
  });
});
