import { expect, test, type Page } from '@playwright/test';
import { IDB_KEY } from '@/constants/idb';
import { createMockFiles, MOCK_FILES, readStoredIds } from '../mocks/file';
import { holdNextListWrite } from '../mocks/write';

/** Archive another document from the file tab, then come back to the archive tab */
async function archiveFromFileTab(page: Page, fileName: string) {
  await page.locator('li:has(img[alt="file icon"])').click();
  await page
    .locator(`li.sign-file:has-text("${fileName}")`)
    .getByTitle(/#icon-ic_archive/i)
    .click();
  await page.locator('li:has(img[alt="archive icon"])').click();
  await expect(page.locator(`li.sign-file:has-text("${fileName}")`)).toBeInViewport();
}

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
    const other = MOCK_FILES[1];
    const card = page.locator(`li.sign-file:has-text("${name}")`);
    const batchActions = page.locator('div.flex.gap-3:has([title="#icon-ic_reduction"])').first();
    const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

    await archiveFromFileTab(page, other.name);
    await card.click();
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await batchActions.getByTitle(/#icon-ic_reduction/i).click();
    await held;
    await page.locator(`li.sign-file:has-text("${other.name}")`).click();

    await expect(batchActions).toHaveCSS('pointer-events', 'none');

    await page.evaluate(() => sessionStorage.setItem('list-write', 'released'));
    await expect(card).toHaveCount(0);
  });

  test('keeps the document out of the selection while it is restored', async ({ page }) => {
    const card = page.locator(`li.sign-file:has-text("${name}")`);
    const selectAll = page.getByRole('checkbox').first();
    const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await card.getByTitle(/#icon-ic_reduction/i).click();
    await held;
    await expect(selectAll).toBeDisabled();
    await selectAll.dispatchEvent('click');

    await expect(selectAll).toHaveAttribute('aria-checked', 'false');

    await page.evaluate(() => sessionStorage.setItem('list-write', 'released'));
    await expect(card).toHaveCount(0);
  });

  test('keeps the document out of the file tab selection while it is restored', async ({ page }) => {
    const card = page.locator(`li.sign-file:has-text("${name}")`);
    const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await card.getByTitle(/#icon-ic_reduction/i).click();
    await held;
    await page.locator('li:has(img[alt="file icon"])').click();
    await expect(card).toHaveCSS('pointer-events', 'none');

    const selectAll = page.getByRole('checkbox').first();

    await expect(selectAll).toBeDisabled();
    await selectAll.dispatchEvent('click');
    await expect(selectAll).toHaveAttribute('aria-checked', 'false');

    await page.evaluate(() => sessionStorage.setItem('list-write', 'released'));
    await expect(card).not.toHaveCSS('pointer-events', 'none');
  });

  test('clears the file tab selection while a document is restored', async ({ page }) => {
    const card = page.locator(`li.sign-file:has-text("${name}")`);
    const selectAll = page.getByRole('checkbox').first();
    const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

    await page.locator('li:has(img[alt="file icon"])').click();
    await page.locator(`li.sign-file:has-text("${MOCK_FILES[1].name}")`).click();
    await expect(selectAll).not.toHaveAttribute('aria-checked', 'false');

    await page.locator('li:has(img[alt="archive icon"])').click();
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await card.getByTitle(/#icon-ic_reduction/i).click();
    await held;
    await page.locator('li:has(img[alt="file icon"])').click();

    await selectAll.click();
    await expect(selectAll).toHaveAttribute('aria-checked', 'false');

    await page.evaluate(() => sessionStorage.setItem('list-write', 'released'));
    await expect(card).not.toHaveCSS('pointer-events', 'none');
  });

  test('keeps the header checked after restoring one of the selected documents', async ({ page }) => {
    const other = MOCK_FILES[1];
    const card = page.locator(`li.sign-file:has-text("${name}")`);
    const otherCard = page.locator(`li.sign-file:has-text("${other.name}")`);
    const selectAll = page.getByRole('checkbox').first();

    await archiveFromFileTab(page, other.name);
    await selectAll.click();
    await expect(selectAll).toHaveAttribute('aria-checked', 'true');

    await card.getByTitle(/#icon-ic_reduction/i).click();

    await expect(card).toHaveCount(0);
    await expect(otherCard).toHaveClass(/active/);
    await expect(selectAll).toHaveAttribute('aria-checked', 'true');
  });

  test('removes the highlight of a document whose restore failed', async ({ page }) => {
    const other = MOCK_FILES[1];
    const card = page.locator(`li.sign-file:has-text("${name}")`);
    const otherCard = page.locator(`li.sign-file:has-text("${other.name}")`);
    const selectAll = page.getByRole('checkbox').first();
    const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

    await archiveFromFileTab(page, other.name);
    await selectAll.click();
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await card.getByTitle(/#icon-ic_reduction/i).click();
    await held;
    await page.evaluate(() => sessionStorage.setItem('list-write', 'failed'));

    await expect(card).not.toHaveCSS('pointer-events', 'none');
    await expect(card).not.toHaveClass(/active/);
    await expect(otherCard).toHaveClass(/active/);
    await expect(selectAll).toHaveAttribute('aria-checked', 'mixed');
  });

  test('drops a batch restored document from the selection', async ({ page }) => {
    const card = page.locator(`li.sign-file:has-text("${name}")`);

    await archiveFromFileTab(page, MOCK_FILES[1].name);
    await card.click();
    await page
      .locator('div.flex.gap-3:has([title="#icon-ic_reduction"])')
      .first()
      .getByTitle(/#icon-ic_reduction/i)
      .click();
    await expect(card).toHaveCount(0);
    await expect.poll(() => readStoredIds(page, IDB_KEY.ARCHIVE_LIST)).not.toContain(PDFId);

    await archiveFromFileTab(page, name);

    await expect(card).not.toHaveClass(/active/);
  });

  test('closes the mobile menu when restoring from it', async ({ page }) => {
    const card = page.locator(`li.sign-file:has-text("${name}")`);
    const menu = card.locator('.sign-file-more');
    const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

    await page.setViewportSize({ width: 390, height: 844 });
    await card.getByTitle(/#icon-ic_more/).click();
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await menu.getByTitle(/#icon-ic_reduction/).click();
    await held;

    await expect(menu).toHaveCount(0);

    await page.evaluate(() => sessionStorage.setItem('list-write', 'released'));
    await expect(card).toHaveCount(0);
  });
});
