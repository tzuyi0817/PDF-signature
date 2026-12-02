import { expect, test } from '@playwright/test';
import { IDB_KEY } from '@/constants/idb';
import { createMockFiles, MOCK_FILES, MOCK_FOLDER_FILE, readStoredIds } from '../../mocks/file';
import { createMockFolder, createMockFolders } from '../../mocks/folder';
import { openFolderWithFile, waitForFiles } from './helpers';

test.describe('folder selection', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('should stay in the folder when the warning is dismissed', async ({ page }) => {
    const fileItem = await openFolderWithFile(page, 'Selected Folder');

    await fileItem.click();
    await page.getByRole('button', { name: /all files/i }).click();
    await expect(page.getByText(/switching folders will clear the current selection/i)).toBeVisible();

    await page.getByRole('button', { name: /not yet/i }).click();

    await expect(fileItem).toHaveClass(/active/);
    await expect(page.locator('nav').getByText('Selected Folder')).toBeInViewport();
  });

  test('should clear the selection before going back to the root', async ({ page }) => {
    const fileItem = await openFolderWithFile(page, 'Selected Folder');
    const selectAll = page.getByRole('checkbox').first();

    await fileItem.click();
    await page.getByRole('button', { name: /all files/i }).click();
    await page.getByRole('button', { name: /confirm/i }).click();

    const folderItem = page.locator('.folder-row:has-text("Selected Folder")');

    await expect(folderItem).toBeInViewport();
    await expect(selectAll).toHaveAttribute('aria-checked', 'false');
    await expect(folderItem).not.toHaveClass(/active/);
    await expect(page.locator('li.sign-file.active')).toHaveCount(0);

    await folderItem.click();
    await expect(fileItem).toBeInViewport();
    await expect(fileItem).not.toHaveClass(/active/);
  });

  test('should leave without a warning when nothing is selected', async ({ page }) => {
    await openFolderWithFile(page, 'Plain Folder');
    await page.getByRole('button', { name: /all files/i }).click();

    await expect(page.locator('.folder-row:has-text("Plain Folder")')).toBeInViewport();
    await expect(page.getByText(/switching folders will clear the current selection/i)).toBeHidden();
  });

  test('should open a folder without a warning after a batch archive', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolder(page, 'Target Folder');
    await waitForFiles(page);

    const fileItem = page.locator(`li.sign-file:has-text("${MOCK_FILES[0].name}")`);

    await fileItem.click();
    await page
      .locator('div.flex.gap-3:has([title="#icon-ic_folder_move"])')
      .getByTitle(/#icon-ic_archive/i)
      .click();
    await expect(fileItem).toHaveCount(0);
    await expect.poll(() => readStoredIds(page, IDB_KEY.ARCHIVE_LIST)).toContain(MOCK_FILES[0].PDFId);

    await page.locator('.folder-row:has-text("Target Folder")').click();

    await expect(page.getByText(/switching folders will clear the current selection/i)).toBeHidden();
    await expect(page.locator('nav').getByText('Target Folder')).toBeInViewport();
  });

  test('should keep a selected folder selected after a batch archive', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolder(page, 'Kept Folder');
    await waitForFiles(page);

    const fileItem = page.locator(`li.sign-file:has-text("${MOCK_FILES[0].name}")`);
    const folderItem = page.locator('.folder-row:has-text("Kept Folder")');

    await fileItem.click();
    await folderItem.click();
    await page
      .locator('div.flex.gap-3:has([title="#icon-ic_folder_move"])')
      .getByTitle(/#icon-ic_archive/i)
      .click();

    await expect(page.getByText(/folders cannot be archived/i)).toBeVisible();
    await expect(fileItem).toHaveCount(0);
    await expect(folderItem).toHaveClass(/active/);
  });

  test('should disable the batch archive when only folders are selected', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolder(page, 'Only Folder');
    await waitForFiles(page);

    const fileItem = page.locator(`li.sign-file:has-text("${MOCK_FILES[0].name}")`);
    const folderItem = page.locator('.folder-row:has-text("Only Folder")');
    const archiveIcon = page
      .locator('div.flex.gap-3:has([title="#icon-ic_folder_move"])')
      .getByTitle(/#icon-ic_archive/i);

    await fileItem.click();
    await folderItem.click();
    await fileItem.click();

    await expect(archiveIcon).toHaveClass(/cursor-not-allowed/);
    await expect(archiveIcon).toHaveClass(/opacity-50/);

    await archiveIcon.click();

    await expect(page.getByText(/folders cannot be archived/i)).toBeHidden({ timeout: 100 });
    await expect(folderItem).toHaveClass(/active/);
  });

  test('should open a folder without a warning after a batch trash', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolder(page, 'Target Folder');
    await waitForFiles(page);

    const fileItem = page.locator(`li.sign-file:has-text("${MOCK_FILES[0].name}")`);

    await fileItem.click();
    await page
      .locator('div.flex.gap-3:has([title="#icon-ic_folder_move"])')
      .getByTitle(/#icon-ic_trash/i)
      .click();
    await expect(fileItem).toHaveCount(0);
    await expect.poll(() => readStoredIds(page, IDB_KEY.TRASH_LIST)).toContain(MOCK_FILES[0].PDFId);

    await page.locator('.folder-row:has-text("Target Folder")').click();

    await expect(page.getByText(/switching folders will clear the current selection/i)).toBeHidden();
    await expect(page.locator('nav').getByText('Target Folder')).toBeInViewport();
  });

  test('select all during a search only deletes the folders matching the search', async ({ page }) => {
    await createMockFiles(page);

    const folders = await createMockFolders(page, ['Search Target', 'Kept Folder']);
    const kept = folders.find(({ name }) => name === 'Kept Folder');

    await createMockFiles(page, [{ ...MOCK_FOLDER_FILE, folderId: kept?.folderId }]);
    await waitForFiles(page);

    const searchbar = page.getByPlaceholder(/please enter keywords/i);
    const targetItem = page.locator('.folder-row:has-text("Search Target")');
    const keptItem = page.locator('.folder-row:has-text("Kept Folder")');

    await searchbar.fill('Search Target');
    await expect(keptItem).toBeHidden();
    await page.getByRole('checkbox').first().click();
    await page
      .locator('div.flex.gap-3:has([title="#icon-ic_folder_move"])')
      .getByTitle(/#icon-ic_trash/i)
      .click();
    await expect(targetItem).toBeHidden();

    await searchbar.fill('');
    await expect(keptItem).toBeVisible();
    expect(await readStoredIds(page, IDB_KEY.TRASH_LIST)).not.toContain(MOCK_FOLDER_FILE.PDFId);
  });
});
