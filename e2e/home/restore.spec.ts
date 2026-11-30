import { expect, test } from '@playwright/test';
import { IDB_KEY } from '@/constants/idb';
import { createMockFiles, MOCK_FILES, readStoredIds } from '../mocks/file';
import { holdNextListWrite } from '../mocks/write';

test.describe('restore while the list is saving', () => {
  const { name, PDFId } = MOCK_FILES[0];

  test.beforeEach(async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await createMockFiles(page);
    await page
      .locator(`li:has-text("${name}")`)
      .getByTitle(/#icon-ic_archive/i)
      .click();
    await page.locator('li:has(img[alt="archive icon"])').click();
    await expect(page.getByText(name)).toBeInViewport();
  });

  test('disables the document card until the restore is saved', async ({ page }) => {
    const card = page.locator(`li.sign-file:has-text("${name}")`);
    const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await card.getByTitle(/#icon-ic_reduction/i).click();
    await held;

    await expect(card).toHaveCSS('pointer-events', 'none');

    await page.evaluate(() => sessionStorage.setItem('list-write', 'released'));
    await expect(card).toHaveCount(0);
    expect(await readStoredIds(page, IDB_KEY.PDF_LIST)).toContain(PDFId);
    expect(await readStoredIds(page, IDB_KEY.ARCHIVE_LIST)).not.toContain(PDFId);
  });

  test('disables the batch actions until the restore is saved', async ({ page }) => {
    const batchActions = page.locator('div.flex.gap-3:has([title="#icon-ic_reduction"])').first();
    const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

    await page.getByRole('checkbox').first().click();
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await batchActions.getByTitle(/#icon-ic_reduction/i).click();
    await held;

    await expect(batchActions).toHaveCSS('pointer-events', 'none');

    await page.evaluate(() => sessionStorage.setItem('list-write', 'released'));
    await expect(page.locator(`li.sign-file:has-text("${name}")`)).toHaveCount(0);
  });

  test('keeps the document out of the selection while it is restored', async ({ page }) => {
    const card = page.locator(`li.sign-file:has-text("${name}")`);
    const selectAll = page.getByRole('checkbox').first();
    const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await card.getByTitle(/#icon-ic_reduction/i).click();
    await held;
    await selectAll.click();

    await expect(selectAll).toHaveAttribute('aria-checked', 'false');

    await page.evaluate(() => sessionStorage.setItem('list-write', 'released'));
    await expect(card).toHaveCount(0);
  });
});
