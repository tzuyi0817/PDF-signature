import { expect, test } from '@playwright/test';
import { IDB_KEY } from '@/constants/idb';
import { createMockFiles, MOCK_FILES } from '../../mocks/file';
import { createMockFolder, createMockFolders } from '../../mocks/folder';
import { holdNextListWrite } from '../../mocks/write';
import { openFolderWithFile, waitForFiles } from './helpers';

test.describe('folder file move', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('should show move to folder option in file actions', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolder(page, 'Target Folder');
    await waitForFiles(page);

    const { name } = MOCK_FILES[0];
    const li = page.locator(`li.sign-file:has-text("${name}")`);

    await expect(li.locator('svg[title*="folder_move"]')).toBeInViewport();
  });

  test('should open move modal when clicking move icon', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolder(page, 'Destination');
    await waitForFiles(page);

    const { name } = MOCK_FILES[0];
    const li = page.locator(`li.sign-file:has-text("${name}")`);

    await li.locator('svg[title*="folder_move"]').click();

    const modal = page.locator('.sign-popup');

    await expect(modal.getByText(/move to folder/i)).toBeInViewport();
    await expect(modal.getByText('Destination')).toBeInViewport();
  });

  test('should keep the selection when a single move is cancelled', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolder(page, 'Destination');
    await waitForFiles(page);

    const [first, second] = MOCK_FILES;
    const firstItem = page.locator(`li.sign-file:has-text("${first.name}")`);

    await firstItem.click();
    await page.locator(`li.sign-file:has-text("${second.name}")`).locator('svg[title*="folder_move"]').click();
    await page
      .locator('.sign-popup')
      .getByRole('button', { name: /not yet/i })
      .click();

    await expect(firstItem).toHaveClass(/active/);
  });

  test('should keep other selections after moving a single file', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolder(page, 'Destination');
    await waitForFiles(page);

    const [first, second] = MOCK_FILES;
    const firstItem = page.locator(`li.sign-file:has-text("${first.name}")`);
    const secondItem = page.locator(`li.sign-file:has-text("${second.name}")`);
    const modal = page.locator('.sign-popup');

    await firstItem.click();
    await secondItem.locator('svg[title*="folder_move"]').click();
    await modal.getByText('Destination').click();
    await modal.getByRole('button', { name: /move here/i }).click();

    await expect(modal).toBeHidden();
    await expect(secondItem).toBeHidden();
    await expect(firstItem).toHaveClass(/active/);
  });

  test('should not close the move dialog while the move is saving', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolder(page, 'Destination');
    await waitForFiles(page);

    const modal = page.locator('.sign-popup');
    const held = page.waitForEvent('console', message => message.text() === 'list-write-held');

    await page.locator(`li.sign-file:has-text("${MOCK_FILES[0].name}")`).locator('svg[title*="folder_move"]').click();
    await modal.getByText('Destination').click();
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await modal.getByRole('button', { name: /move here/i }).click();
    await held;

    await expect(modal.getByRole('button', { name: /not yet/i })).toBeDisabled();

    await page.evaluate(() => sessionStorage.setItem('list-write', 'released'));
    await expect(modal).toBeHidden();
  });

  test('should keep the move dialog open and the selection when the move fails', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolder(page, 'Failed Target');
    await waitForFiles(page);

    const fileItem = page.locator(`li.sign-file:has-text("${MOCK_FILES[0].name}")`);
    const modal = page.locator('.sign-popup');

    await fileItem.click();
    await page
      .locator('div.flex.gap-3:has([title="#icon-ic_folder_move"])')
      .getByTitle(/#icon-ic_folder_move/i)
      .click();
    await modal.getByText('Failed Target').click();
    await page.evaluate(() => sessionStorage.setItem('list-write', 'failed'));
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await modal.getByRole('button', { name: /move here/i }).click();

    await expect(page.getByText(/move failed/i)).toBeVisible();
    await expect(modal.getByRole('button', { name: /move here/i })).toBeEnabled();
    await expect(fileItem).toBeVisible();
    await expect(fileItem).toHaveClass(/active/);
  });

  test('should keep the move dialog open and the selection when moving the last item out fails', async ({ page }) => {
    const fileItem = await openFolderWithFile(page, 'Last Item Folder');
    const modal = page.locator('.sign-popup');

    await fileItem.click();
    await page
      .locator('div.flex.gap-3:has([title="#icon-ic_folder_move"])')
      .getByTitle(/#icon-ic_folder_move/i)
      .click();
    await modal.getByRole('button', { name: /^root$/i }).click();
    await page.evaluate(() => sessionStorage.setItem('list-write', 'failed'));
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await modal.getByRole('button', { name: /move here/i }).click();

    await expect(page.getByText(/move failed/i)).toBeVisible();
    await expect(modal.getByRole('button', { name: /move here/i })).toBeEnabled();
    await expect(fileItem).toBeVisible();
    await expect(fileItem).toHaveClass(/active/);
  });

  test('should keep the move dialog open when a single move of the last item fails', async ({ page }) => {
    const fileItem = await openFolderWithFile(page, 'Last Item Folder');
    const modal = page.locator('.sign-popup');

    await fileItem.locator('svg[title*="folder_move"]').click();
    await modal.getByRole('button', { name: /^root$/i }).click();
    await page.evaluate(() => sessionStorage.setItem('list-write', 'failed'));
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await modal.getByRole('button', { name: /move here/i }).click();

    await expect(page.getByText(/move failed/i)).toBeVisible();
    await expect(modal.getByRole('button', { name: /move here/i })).toBeEnabled();
    await expect(fileItem).toBeVisible();
  });

  test('should keep the selected files in place when the folder move fails', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolders(page, ['Failed Child', 'Failed Target']);
    await waitForFiles(page);

    const fileItem = page.locator(`li.sign-file:has-text("${MOCK_FILES[0].name}")`);
    const childFolder = page.locator('.folder-row:has-text("Failed Child")');
    const modal = page.locator('.sign-popup');

    await fileItem.click();
    await childFolder.click();
    await expect(childFolder).toHaveClass(/active/);

    await page
      .locator('div.flex.gap-3:has([title="#icon-ic_folder_move"])')
      .getByTitle(/#icon-ic_folder_move/i)
      .click();
    await modal.getByText('Failed Target').click();
    await page.evaluate(() => sessionStorage.setItem('list-write', 'failed'));
    await holdNextListWrite(page, IDB_KEY.FOLDER_LIST);
    await modal.getByRole('button', { name: /move here/i }).click();

    await expect(page.getByText(/move failed/i)).toBeVisible();
    await expect(modal.getByRole('button', { name: /move here/i })).toBeEnabled();
    await expect(fileItem).toBeVisible();
    await expect(childFolder).toBeVisible();
  });

  test('should deselect the moved folder when only the file move fails', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolders(page, ['Partial Child', 'Partial Target']);
    await waitForFiles(page);

    const fileItem = page.locator(`li.sign-file:has-text("${MOCK_FILES[0].name}")`);
    const childFolder = page.locator('.folder-row:has-text("Partial Child")');
    const targetFolder = page.locator('.folder-row:has-text("Partial Target")');
    const modal = page.locator('.sign-popup');

    await fileItem.click();
    await childFolder.click();
    await expect(childFolder).toHaveClass(/active/);

    await page
      .locator('div.flex.gap-3:has([title="#icon-ic_folder_move"])')
      .getByTitle(/#icon-ic_folder_move/i)
      .click();
    await modal.getByText('Partial Target').click();
    await page.evaluate(() => sessionStorage.setItem('list-write', 'failed'));
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await modal.getByRole('button', { name: /move here/i }).click();

    await expect(page.getByText(/some items could not be moved/i)).toBeVisible();
    await modal.getByRole('button', { name: /not yet/i }).click();
    await expect(modal).toBeHidden();
    await expect(childFolder).toBeHidden();
    await expect(fileItem).toHaveClass(/active/);

    // With the file deselected nothing is left selected, so clicking navigates into the folder.
    await fileItem.click();
    await targetFolder.click();
    await expect(childFolder).toBeInViewport();
  });

  test('should not move the moved folder again when retrying the file move elsewhere', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolders(page, ['Retry Child', 'Retry Target', 'Retry Other']);
    await waitForFiles(page);

    const fileItem = page.locator(`li.sign-file:has-text("${MOCK_FILES[0].name}")`);
    const childFolder = page.locator('.folder-row:has-text("Retry Child")');
    const targetFolder = page.locator('.folder-row:has-text("Retry Target")');
    const modal = page.locator('.sign-popup');

    await fileItem.click();
    await childFolder.click();
    await expect(childFolder).toHaveClass(/active/);

    await page
      .locator('div.flex.gap-3:has([title="#icon-ic_folder_move"])')
      .getByTitle(/#icon-ic_folder_move/i)
      .click();
    await modal.getByText('Retry Target').click();
    await page.evaluate(() => sessionStorage.setItem('list-write', 'failed'));
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await modal.getByRole('button', { name: /move here/i }).click();
    await expect(page.getByText(/some items could not be moved/i)).toBeVisible();

    await modal.getByRole('button', { name: /^root$/i }).click();
    await modal.getByText('Retry Other').click();
    await modal.getByRole('button', { name: /move here/i }).click();

    await expect(page.getByText(/moved successfully/i)).toBeVisible();
    await expect(modal).toBeHidden();
    await targetFolder.click();
    await expect(childFolder).toBeInViewport();
  });

  test('should keep a folder that stays in place selected when only the file move fails', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolder(page, 'Staying Folder');
    await waitForFiles(page);

    const fileItem = page.locator(`li.sign-file:has-text("${MOCK_FILES[0].name}")`);
    const stayingFolder = page.locator('.folder-row:has-text("Staying Folder")');
    const modal = page.locator('.sign-popup');

    await fileItem.click();
    await stayingFolder.click();
    await expect(stayingFolder).toHaveClass(/active/);

    await page
      .locator('div.flex.gap-3:has([title="#icon-ic_folder_move"])')
      .getByTitle(/#icon-ic_folder_move/i)
      .click();
    await page.evaluate(() => sessionStorage.setItem('list-write', 'failed'));
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await modal.getByRole('button', { name: /move here/i }).click();

    await expect(page.getByText(/move failed/i)).toBeVisible();
    await modal.getByRole('button', { name: /not yet/i }).click();
    await expect(modal).toBeHidden();
    await expect(stayingFolder).toHaveClass(/active/);
    await expect(fileItem).toHaveClass(/active/);
  });

  test('should batch move the folders selected this time', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolders(page, ['First Folder', 'Second Folder', 'Target Folder']);
    await waitForFiles(page);

    const fileItem = page.locator(`li.sign-file:has-text("${MOCK_FILES[0].name}")`);
    const modal = page.locator('.sign-popup');
    const batchMove = page
      .locator('div.flex.gap-3:has([title="#icon-ic_folder_move"])')
      .getByTitle(/#icon-ic_folder_move/i);

    async function moveSelectedFolderToTarget(folderName: string) {
      const folderItem = page.locator(`.folder-row:has-text("${folderName}")`);

      await fileItem.click();
      await folderItem.click();
      await fileItem.click();
      await expect(folderItem).toHaveClass(/active/);
      await expect(fileItem).not.toHaveClass(/active/);

      await batchMove.click();
      await modal.getByText('Target Folder').click();
      await modal.getByRole('button', { name: /move here/i }).click();
      await expect(folderItem).toBeHidden();
    }

    await moveSelectedFolderToTarget('First Folder');
    await moveSelectedFolderToTarget('Second Folder');
  });
});
