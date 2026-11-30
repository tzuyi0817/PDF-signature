import { expect, test, type Page } from '@playwright/test';
import { IDB_KEY } from '@/constants/idb';
import { readStoredBackgroundSize, setMockCurrentPDF, STORED_BLOB } from '../mocks/file';
import { pushRoute } from '../mocks/router';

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

function failNextStoredWrite(page: Page, key: string) {
  return page.addInitScript(failedKey => {
    const { put } = IDBObjectStore.prototype;

    IDBObjectStore.prototype.put = function (value: unknown, storeKey?: IDBValidKey) {
      if (storeKey !== failedKey) return put.call(this, value, storeKey);

      IDBObjectStore.prototype.put = put;
      console.info('stored-write-failed');
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    };
  }, key);
}

function holdOverlayReads(page: Page) {
  return page.evaluate(() => {
    const { arrayBuffer } = Blob.prototype;
    const NativeFile = File;

    Blob.prototype.arrayBuffer = function () {
      if (this.type !== 'image/png') return arrayBuffer.call(this);

      console.info('overlay-read-held');

      return new Promise<ArrayBuffer>(resolve => {
        const wait = () => {
          if (sessionStorage.getItem('overlay-read') === 'released') {
            resolve(arrayBuffer.call(this));
          } else {
            setTimeout(wait, 50);
          }
        };

        wait();
      });
    };
    Object.defineProperty(globalThis, 'File', {
      configurable: true,
      writable: true,
      value: class extends NativeFile {
        constructor(...args: ConstructorParameters<typeof File>) {
          super(...args);

          if (this.type === 'application/pdf' && sessionStorage.getItem('overlay-read') === 'released') {
            console.info('background-built');
          }
        }
      },
    });
  });
}

test.describe('signature background', { tag: [STORED_BLOB] }, () => {
  test('keeps the drawn background without an error when saving it fails', async ({ page }) => {
    test.slow();
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await setMockCurrentPDF(page, 'signed');
    await failNextStoredWrite(page, IDB_KEY.CURRENT_PDF);

    const unhandled: string[] = [];

    page.on('console', message => {
      if (/unhandled promise/i.test(message.text())) unhandled.push(message.text());
    });

    const failed = page.waitForEvent('console', message => message.text() === 'stored-write-failed');

    await page.goto('/signature');
    await failed;
    await expect(page.getByRole('button', { name: /next step/i })).toBeEnabled({ timeout: 30_000 });
    expect(unhandled).toEqual([]);
  });

  test('tells the user when the stored signatures cannot be drawn', async ({ page }) => {
    test.slow();
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await setMockCurrentPDF(page, 'broken');
    await page.goto('/signature');

    await expect(page.getByText(/existing signatures could not be displayed/i)).toBeVisible({ timeout: 30_000 });
  });

  test('draws the stored signatures when the document loads after the page', async ({ page }) => {
    test.slow();
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await setMockCurrentPDF(page, 'signed');
    await delayStoredRead(page, IDB_KEY.CURRENT_PDF);
    await page.goto('/signature');

    await expect(page.getByRole('button', { name: /next step/i })).toBeEnabled({ timeout: 30_000 });
    expect(await readStoredBackgroundSize(page, IDB_KEY.CURRENT_PDF)).not.toBeNull();
  });

  test('does not save the background after leaving the page while it is drawn', async ({ page }) => {
    test.slow();
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await setMockCurrentPDF(page, 'signed');
    await holdOverlayReads(page);

    const held = page.waitForEvent('console', message => message.text() === 'overlay-read-held');

    await pushRoute(page, '/signature');
    await held;
    await page.goBack();
    await page.waitForURL('http://localhost:8081/');

    const built = page.waitForEvent('console', message => message.text() === 'background-built');

    await page.evaluate(() => sessionStorage.setItem('overlay-read', 'released'));
    await built;

    expect(await readStoredBackgroundSize(page, IDB_KEY.CURRENT_PDF)).toBeNull();
  });

  test('opens a protected document with its kept password and no background', async ({ page }) => {
    test.slow();
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await setMockCurrentPDF(page, 'protected');
    await page.goto('/signature');

    await expect(page.getByRole('button', { name: /next step/i })).toBeEnabled({ timeout: 30_000 });
    expect(await readStoredBackgroundSize(page, IDB_KEY.CURRENT_PDF)).toBeNull();
  });

  test('disables the signature tools while the background is drawn', async ({ page }) => {
    test.slow();
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await setMockCurrentPDF(page, 'signed');
    await holdOverlayReads(page);

    const tools = page.locator('div:has(> .signature-toolbar)');
    const held = page.waitForEvent('console', message => message.text() === 'overlay-read-held');

    await pushRoute(page, '/signature');
    await held;

    await expect(tools).toHaveCSS('pointer-events', 'none');

    await page.evaluate(() => sessionStorage.setItem('overlay-read', 'released'));
    await expect(page.getByRole('button', { name: /next step/i })).toBeEnabled({ timeout: 30_000 });
    await expect(tools).toHaveCSS('pointer-events', 'auto');
  });
});
