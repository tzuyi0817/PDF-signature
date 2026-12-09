import { expect, test, type Locator } from '@playwright/test';
import { IDB_KEY } from '@/constants/idb';
import {
  archiveMockFile,
  createMockSignedFile,
  MOCK_SIGNED_FILE,
  moveStoredDocument,
  readStoredIds,
  readStoredList,
  setMockCurrentPDF,
  STORED_BLOB,
} from '../mocks/file';
import { holdNextListWrite } from '../mocks/write';

test.describe('complete page archive and trash after re-editing', { tag: [STORED_BLOB] }, () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await setMockCurrentPDF(page, 'edited');
    await page.goto('/complete', { waitUntil: 'domcontentloaded' });
  });

  for (const [icon, key] of [
    ['archive', IDB_KEY.ARCHIVE_LIST],
    ['trash', IDB_KEY.TRASH_LIST],
  ] as const) {
    test(`${icon} stores the document without the editing background`, async ({ page }) => {
      await page.getByTitle(`#icon-ic_${icon}`, { exact: true }).click();
      await page.getByRole('button', { name: /confirm/i }).click();

      await expect.poll(() => readStoredList(page, key)).toEqual([{ hasData: true, hasBackground: false }]);
    });
  }

  test('trashing right after archiving leaves the older archived version alone', async ({ page }) => {
    await createMockSignedFile(page, { ...MOCK_SIGNED_FILE, updateDate: MOCK_SIGNED_FILE.updateDate - 1000 });
    await archiveMockFile(page, MOCK_SIGNED_FILE.PDFId);

    for (const icon of ['archive', 'trash']) {
      await page.getByTitle(`#icon-ic_${icon}`, { exact: true }).click();
      await page.getByRole('button', { name: /confirm/i }).click();
    }

    await expect.poll(() => readStoredIds(page, IDB_KEY.TRASH_LIST)).toHaveLength(1);
    expect(await readStoredIds(page, IDB_KEY.ARCHIVE_LIST)).toEqual([MOCK_SIGNED_FILE.PDFId]);
  });

  test('archive shows an error instead of success when another tab already trashed the document', async ({ page }) => {
    await createMockSignedFile(page);
    await moveStoredDocument(page, MOCK_SIGNED_FILE.PDFId, IDB_KEY.PDF_LIST, IDB_KEY.TRASH_LIST);
    await page.evaluate(() => {
      new MutationObserver(() => {
        if (/archived successfully/i.test(document.body.textContent ?? '')) {
          sessionStorage.setItem('success-shown', 'true');
        }
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await page.getByTitle('#icon-ic_archive', { exact: true }).click();
    await page.getByRole('button', { name: /confirm/i }).click();

    await expect(page.getByText(/moved in another tab/i)).toBeVisible();
    expect(await isFullyShown(page.getByText(/moved in another tab/i))).toBe(true);
    expect((await page.getByRole('alert').boundingBox())?.height).toBeCloseTo(52);
    expect(await page.evaluate(() => sessionStorage.getItem('success-shown'))).toBeNull();
    expect(await readStoredIds(page, IDB_KEY.ARCHIVE_LIST)).toEqual([]);
  });

  test('the moved-elsewhere error is shown in full on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await createMockSignedFile(page);
    await moveStoredDocument(page, MOCK_SIGNED_FILE.PDFId, IDB_KEY.PDF_LIST, IDB_KEY.TRASH_LIST);
    await page.getByTitle('#icon-ic_archive', { exact: true }).click();
    await page.getByRole('button', { name: /confirm/i }).click();

    await expect(page.getByText(/moved in another tab/i)).toBeVisible();
    expect(await isFullyShown(page.getByText(/moved in another tab/i))).toBe(true);
  });

  test('trash does not pull the user back home after leaving the page during the write', async ({ page }) => {
    const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await page.getByTitle('#icon-ic_trash', { exact: true }).click();
    await page.getByRole('button', { name: /confirm/i }).click();
    await held;

    await page.getByRole('button', { name: /return to home page/i }).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('img', { name: /create file/i }).click();
    await page.waitForURL(/\/upload$/);
    await page.evaluate(() => sessionStorage.setItem('list-write', 'released'));

    await expect(page.getByText(/deleted successfully/i)).toBeVisible();
    await expect(page).toHaveURL(/\/upload$/);
  });

  for (const icon of ['archive', 'trash'] as const) {
    test(`${icon} keeps the popup busy until the write finishes`, async ({ page }) => {
      const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

      await holdNextListWrite(page, IDB_KEY.PDF_LIST);
      await page.getByTitle(`#icon-ic_${icon}`, { exact: true }).click();
      await page.getByRole('button', { name: /confirm/i }).click();
      await held;

      await expect(page.getByRole('button', { name: /confirm/i })).toBeDisabled();
      await expect(page.getByRole('button', { name: /confirm/i })).toHaveAttribute('aria-busy', 'true');
      await expect(page.getByRole('button', { name: /not yet/i })).toBeDisabled();

      await page.evaluate(() => sessionStorage.setItem('list-write', 'released'));

      await expect(page.getByText(/(?:archived|deleted) successfully/i)).toBeVisible();
      await expect(page.getByRole('button', { name: /confirm/i })).toBeHidden();
    });

    test(`${icon} shows an error and stays on the page when the write fails`, async ({ page }) => {
      await page.evaluate(() => {
        new MutationObserver(() => {
          if (/(?:archived|deleted) successfully/i.test(document.body.textContent ?? '')) {
            sessionStorage.setItem('success-shown', 'true');
          }
        }).observe(document.body, { childList: true, subtree: true, characterData: true });
      });
      await page.evaluate(() => sessionStorage.setItem('list-write', 'failed'));
      await holdNextListWrite(page, IDB_KEY.PDF_LIST);
      await page.getByTitle(`#icon-ic_${icon}`, { exact: true }).click();
      await page.getByRole('button', { name: /confirm/i }).click();

      await expect(page.getByRole('paragraph').filter({ hasText: /unknown error occurred/i })).toBeVisible();
      expect(await isFullyShown(page.getByRole('paragraph').filter({ hasText: /unknown error occurred/i }))).toBe(true);
      await expect(page).toHaveURL(/\/complete$/);
      expect(await page.evaluate(() => sessionStorage.getItem('success-shown'))).toBeNull();
    });
  }
});

function isFullyShown(text: Locator) {
  return text.evaluate(element => {
    return element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight;
  });
}
