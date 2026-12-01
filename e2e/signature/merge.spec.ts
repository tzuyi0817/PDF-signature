import { expect, test, type Page } from '@playwright/test';
import { IDB_KEY } from '@/constants/idb';
import { createPng } from '@/utils/pdf-export/testing/png';
import {
  archiveMockFile,
  createMockSignedFile,
  MOCK_SIGNED_FILE,
  readStoredBackgroundSize,
  readStoredIds,
  readStoredList,
  readStoredName,
  readStoredOverlayCount,
  setMockCurrentPDF,
  setStoredUpdateDate,
  STORED_BLOB,
} from '../mocks/file';
import { pushRoute } from '../mocks/router';
import { holdNextListWrite } from '../mocks/write';

const LITERAL = 'E2E signature';

function failNthWrite(page: Page, nth: number) {
  return page.evaluate(target => {
    const { put } = IDBObjectStore.prototype;
    let count = 0;

    IDBObjectStore.prototype.put = function (...args: Parameters<IDBObjectStore['put']>) {
      count += 1;
      if (count < target) return put.apply(this, args);

      IDBObjectStore.prototype.put = put;
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    };
  }, nth);
}

function watchNextWrite(page: Page, key: string) {
  return page.evaluate(watchedKey => {
    const { put } = IDBObjectStore.prototype;

    IDBObjectStore.prototype.put = function (value: unknown, storeKey?: IDBValidKey) {
      if (storeKey === watchedKey) {
        IDBObjectStore.prototype.put = put;
        console.info('write-queued');
      }

      return put.call(this, value, storeKey);
    };
  }, key);
}

function watchCompleteNavigation(page: Page) {
  return page.evaluate(() => {
    const app: unknown = Reflect.get(document.querySelector('#app') ?? {}, '__vue_app__');
    const router: unknown = Reflect.get(
      Reflect.get(Reflect.get(new Object(app), 'config') ?? {}, 'globalProperties') ?? {},
      '$router',
    );

    if (typeof router !== 'object' || router === null || !('beforeEach' in router)) {
      throw new Error('Vue router is not mounted');
    }
    if (typeof router.beforeEach !== 'function') throw new TypeError('Vue router is not mounted');

    router.beforeEach((to: { name?: unknown }) => {
      if (to.name === 'complete') sessionStorage.setItem('complete-attempted', 'true');
    });
  });
}

async function addLiteralSignature(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await popup(page, /signature file/i)
    .getByRole('button', { name: /cancel/i })
    .click();
  await useLiteral(page);
}

async function closeSignaturePopupByMask(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.mask.opacity-100').click({ position: { x: 10, y: 10 } });
}

async function useLiteral(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.signature-toolbar li', { hasText: /^text$/i }).click();

  const literalPopup = popup(page, /text library/i);

  await literalPopup.getByText(LITERAL).click();
  await literalPopup.getByRole('button', { name: /^use$/i }).click();
}

function popup(page: Page, title: RegExp) {
  return page.locator('.signature-popup', { has: page.getByRole('heading', { name: title }) });
}

test.describe('signature merge', { tag: [STORED_BLOB] }, () => {
  test.beforeEach(async ({ page }) => {
    test.slow();
    await page.addInitScript(text => {
      localStorage.setItem('pdf_signature_literal', JSON.stringify({ literalList: [text] }));
    }, LITERAL);
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await createMockSignedFile(page);
    await page
      .locator(`li:has-text("${MOCK_SIGNED_FILE.name}")`)
      .getByTitle(/#icon-ic_sign/i)
      .click();
    await page.waitForURL('http://localhost:8081/signature');
    await expect(page.getByRole('button', { name: /next step/i })).toBeEnabled({ timeout: 30_000 });
  });

  test('updates the opened document in place instead of saving a copy', async ({ page }) => {
    await addLiteralSignature(page);
    await page.getByRole('button', { name: /next step/i }).click();
    await page.getByRole('button', { name: /^confirm$/i }).click();
    await page.waitForURL('http://localhost:8081/complete');

    expect(await readStoredIds(page, IDB_KEY.PDF_LIST)).toEqual([MOCK_SIGNED_FILE.PDFId]);
  });

  test('keeps a newer listed version when saving again after a save was interrupted', async ({ page }) => {
    await addLiteralSignature(page);
    await page.getByRole('button', { name: /next step/i }).click();
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);

    const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

    await page.getByRole('button', { name: /^confirm$/i }).click();
    await held;
    await page.reload();
    await setStoredUpdateDate(page, IDB_KEY.PDF_LIST, MOCK_SIGNED_FILE.PDFId, MOCK_SIGNED_FILE.updateDate + 1);
    await page.reload();
    await expect(page.getByRole('button', { name: /next step/i })).toBeEnabled({ timeout: 30_000 });
    await useLiteral(page);
    await page.getByRole('button', { name: /next step/i }).click();
    await page.getByRole('button', { name: /^confirm$/i }).click();
    await page.waitForURL('http://localhost:8081/complete');

    const ids = await readStoredIds(page, IDB_KEY.PDF_LIST);

    expect(ids).toHaveLength(2);
    expect(ids).toContain(MOCK_SIGNED_FILE.PDFId);
  });

  test('keeps the stored document unsigned when saving to the list fails', async ({ page }) => {
    await addLiteralSignature(page);
    await failNthWrite(page, 2);
    await page.getByRole('button', { name: /next step/i }).click();
    await page.getByRole('button', { name: /^confirm$/i }).click();

    await expect(page.getByText(/operation timed out/i)).toBeVisible();
    expect(await readStoredOverlayCount(page, IDB_KEY.CURRENT_PDF)).toBe(1);
  });

  test('clears the home selection when the document saved in the background is deselected', async ({ page }) => {
    await addLiteralSignature(page);
    await page.getByRole('button', { name: /next step/i }).click();
    await holdNextListWrite(page, IDB_KEY.CURRENT_PDF);

    const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

    await page.getByRole('button', { name: /^confirm$/i }).click();
    await held;

    await page.goBack();
    await page.waitForURL('http://localhost:8081/');
    await page.setViewportSize({ width: 1280, height: 800 });

    const card = page.locator(`li.sign-file:has-text("${MOCK_SIGNED_FILE.name}")`);
    const selectAll = page.getByRole('checkbox').first();

    await card.click();
    await expect(selectAll).toHaveAttribute('aria-checked', 'true');

    await page.evaluate(() => sessionStorage.setItem('list-write', 'released'));
    await expect(page.getByText(/file created successfully/i)).toBeVisible();

    await card.click();
    await expect(selectAll).toHaveAttribute('aria-checked', 'false');
  });

  test('keeps the signature saved in the background when the document is reopened during the merge', async ({
    page,
  }) => {
    await addLiteralSignature(page);
    await page.getByRole('button', { name: /next step/i }).click();
    await holdNextListWrite(page, IDB_KEY.CURRENT_PDF);

    const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

    await page.getByRole('button', { name: /^confirm$/i }).click();
    await held;

    await page.goBack();
    await page.waitForURL('http://localhost:8081/');
    await page.setViewportSize({ width: 1280, height: 800 });
    await page
      .locator(`li:has-text("${MOCK_SIGNED_FILE.name}")`)
      .getByTitle(/#icon-ic_sign/i)
      .click();
    await page.evaluate(() => sessionStorage.setItem('list-write', 'released'));

    await page.waitForURL('http://localhost:8081/signature');
    await expect(page.getByRole('button', { name: /next step/i })).toBeEnabled({ timeout: 30_000 });
    await addLiteralSignature(page);
    await page.getByRole('button', { name: /next step/i }).click();
    await page.getByRole('button', { name: /^confirm$/i }).click();
    await page.waitForURL('http://localhost:8081/complete');

    const ids = await readStoredIds(page, IDB_KEY.PDF_LIST);

    expect(ids).toHaveLength(2);
    expect(ids).toContain(MOCK_SIGNED_FILE.PDFId);
  });

  test('stays on the page the user went back to while the merge is saving', async ({ page }) => {
    await addLiteralSignature(page);
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await watchCompleteNavigation(page);
    await page.getByRole('button', { name: /next step/i }).click();

    const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

    await page.getByRole('button', { name: /^confirm$/i }).click();
    await held;

    await page.goBack();
    await page.waitForURL('http://localhost:8081/');
    await page.evaluate(() => sessionStorage.setItem('list-write', 'released'));

    await expect(page.getByText(/file created successfully/i)).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem('complete-attempted'))).toBeNull();
  });

  test('keeps the document the user opened after leaving when the merge fails', async ({ page }) => {
    await addLiteralSignature(page);
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await page.getByRole('button', { name: /next step/i }).click();

    const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

    await page.getByRole('button', { name: /^confirm$/i }).click();
    await held;

    await page.goBack();
    await page.waitForURL('http://localhost:8081/');
    await page.getByRole('img', { name: /add file svg/i }).click();
    await page.waitForURL('http://localhost:8081/upload');
    await watchNextWrite(page, IDB_KEY.CURRENT_PDF);

    const queued = page.waitForEvent('console', message => message.text() === 'write-queued');

    await page.locator('input[type="file"]').setInputFiles({
      name: 'photo.png',
      mimeType: 'image/png',
      buffer: Buffer.from(createPng(60, 40)),
    });
    await queued;
    await page.evaluate(() => sessionStorage.setItem('list-write', 'failed'));

    await expect(page.getByText(/operation timed out/i)).toBeVisible();
    await expect(page.getByText(/file uploaded successfully/i)).toBeVisible();
    expect(await readStoredOverlayCount(page, IDB_KEY.CURRENT_PDF)).toBe(0);
    expect(await readStoredName(page, IDB_KEY.CURRENT_PDF)).toMatch(/^photo/);
  });

  test('draws the failed signature after going back and forward again', async ({ page }) => {
    const before = await readStoredBackgroundSize(page, IDB_KEY.CURRENT_PDF);

    await addLiteralSignature(page);
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await page.getByRole('button', { name: /next step/i }).click();

    const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

    await page.getByRole('button', { name: /^confirm$/i }).click();
    await held;

    await page.goBack();
    await page.waitForURL('http://localhost:8081/');
    await page.evaluate(() => sessionStorage.setItem('list-write', 'failed'));
    await expect(page.getByText(/operation timed out/i)).toBeVisible();

    await page.goForward();
    await page.waitForURL('http://localhost:8081/signature');
    await expect(page.getByRole('button', { name: /next step/i })).toBeEnabled({ timeout: 30_000 });

    expect(await readStoredOverlayCount(page, IDB_KEY.CURRENT_PDF)).toBe(2);
    await expect.poll(() => readStoredBackgroundSize(page, IDB_KEY.CURRENT_PDF)).not.toBeNull();
    expect(await readStoredBackgroundSize(page, IDB_KEY.CURRENT_PDF)).not.toBe(before);
  });
});

test.describe('signature merge of a new upload', { tag: [STORED_BLOB] }, () => {
  test.beforeEach(async ({ page }) => {
    test.slow();
    await page.addInitScript(text => {
      localStorage.setItem('pdf_signature_literal', JSON.stringify({ literalList: [text] }));
    }, LITERAL);
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await setMockCurrentPDF(page, 'signed');
    await pushRoute(page, '/signature');
    await page.waitForURL('http://localhost:8081/signature');
    await expect(page.getByRole('button', { name: /next step/i })).toBeEnabled({ timeout: 30_000 });
    await closeSignaturePopupByMask(page);
  });

  test('keeps one copy in the list when signing again after the merge saved in the background', async ({ page }) => {
    await useLiteral(page);
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await page.getByRole('button', { name: /next step/i }).click();

    const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

    await page.getByRole('button', { name: /^confirm$/i }).click();
    await held;

    await page.goBack();
    await page.waitForURL('http://localhost:8081/');
    await page.evaluate(() => sessionStorage.setItem('list-write', 'released'));
    await expect(page.getByText(/file created successfully/i)).toBeVisible();

    await page.goForward();
    await page.waitForURL('http://localhost:8081/signature');
    await expect(page.getByRole('button', { name: /next step/i })).toBeEnabled({ timeout: 30_000 });
    await useLiteral(page);
    await page.getByRole('button', { name: /next step/i }).click();
    await page.getByRole('button', { name: /^confirm$/i }).click();
    await page.waitForURL('http://localhost:8081/complete');

    expect(await readStoredList(page, IDB_KEY.PDF_LIST)).toHaveLength(1);
  });

  test('saves a separate copy when signing again after the saved document was archived', async ({ page }) => {
    await useLiteral(page);
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await page.getByRole('button', { name: /next step/i }).click();

    const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

    await page.getByRole('button', { name: /^confirm$/i }).click();
    await held;

    await page.goBack();
    await page.waitForURL('http://localhost:8081/');
    await page.evaluate(() => sessionStorage.setItem('list-write', 'released'));
    await expect(page.getByText(/file created successfully/i)).toBeVisible();
    await archiveMockFile(page, MOCK_SIGNED_FILE.PDFId);

    await page.goForward();
    await page.waitForURL('http://localhost:8081/signature');
    await expect(page.getByRole('button', { name: /next step/i })).toBeEnabled({ timeout: 30_000 });
    await useLiteral(page);
    await page.getByRole('button', { name: /next step/i }).click();
    await page.getByRole('button', { name: /^confirm$/i }).click();
    await page.waitForURL('http://localhost:8081/complete');

    const listed = await readStoredIds(page, IDB_KEY.PDF_LIST);

    expect(await readStoredIds(page, IDB_KEY.ARCHIVE_LIST)).toEqual([MOCK_SIGNED_FILE.PDFId]);
    expect(listed).toHaveLength(1);
    expect(listed).not.toContain(MOCK_SIGNED_FILE.PDFId);
  });
});
