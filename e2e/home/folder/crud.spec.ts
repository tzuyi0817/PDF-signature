import { expect, test } from '@playwright/test';
import { createMockFiles, MOCK_FILES, MOCK_FOLDER_FILE } from '../../mocks/file';
import { createMockFolder, createMockFolders } from '../../mocks/folder';
import { createFolderWithFile, waitForFiles } from './helpers';

test.describe('folder', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test.describe('folder CRUD', () => {
    test('should create a new folder via dialog', async ({ page }) => {
      await createMockFiles(page);
      await waitForFiles(page);

      const newFolderIcon = page.locator('svg[title*="folder_new"]');

      await newFolderIcon.click();
      await expect(page.getByText(/create folder/i)).toBeInViewport();

      const input = page.getByPlaceholder(/enter folder name/i);

      await input.fill('Test Folder');
      await page.getByRole('button', { name: /confirm/i }).click();

      await expect(page.getByText('Test Folder')).toBeInViewport();
    });

    test('should show folder in list before files', async ({ page }) => {
      await createMockFiles(page);
      await createMockFolder(page, 'My Documents');
      await waitForFiles(page);

      const folderItem = page.getByText('My Documents');

      await expect(folderItem).toBeInViewport();
    });

    test('should delete a folder', async ({ page }) => {
      await createMockFiles(page);
      await createMockFolder(page, 'Delete Me');
      await waitForFiles(page);

      const folderItem = page.locator('.folder-row:has-text("Delete Me")');

      await folderItem.locator('svg[title*="trash"]').click();
      await page.getByRole('button', { name: /confirm/i }).click();
      await expect(page.getByText('Delete Me')).toBeHidden();
    });

    test('should move files inside deleted folder to trash', async ({ page }) => {
      await createFolderWithFile(page, 'Folder With File');

      // The file is located inside a folder; it should not appear in the root directory.
      await expect(page.getByText(MOCK_FOLDER_FILE.name)).toBeHidden();

      const folderItem = page.locator('.folder-row:has-text("Folder With File")');

      await folderItem.locator('svg[title*="trash"]').click();
      await page.getByRole('button', { name: /confirm/i }).click();
      await expect(folderItem).toBeHidden();

      // After deleting the folder, the files should not be moved back to the root directory.
      await expect(page.getByText(MOCK_FOLDER_FILE.name)).toBeHidden();

      // The file should appear in the Trash.
      await page.locator('li:has(img[alt="trash icon"])').click();
      await expect(page.getByText(MOCK_FOLDER_FILE.name)).toBeInViewport();
    });

    test('should drop a deleted folder from the selection', async ({ page }) => {
      await createMockFiles(page, [MOCK_FILES[0]]);
      await createMockFolders(page, ['Deleted Folder', 'Kept Folder']);
      await waitForFiles(page);

      const selectAll = page.getByRole('checkbox').first();
      const fileItem = page.locator(`li.sign-file:has-text("${MOCK_FILES[0].name}")`);
      const deletedItem = page.locator('.folder-row:has-text("Deleted Folder")');
      const keptItem = page.locator('.folder-row:has-text("Kept Folder")');

      await fileItem.click();
      await deletedItem.click();
      await fileItem.click();
      await expect(deletedItem).toHaveClass(/active/);

      await deletedItem.locator('svg[title*="trash"]').click();
      await page.getByRole('button', { name: /confirm/i }).click();
      await expect(deletedItem).toBeHidden();
      await expect(selectAll).toHaveAttribute('aria-checked', 'false');

      await fileItem.click();
      await keptItem.click();
      await fileItem.click();

      await expect(selectAll).toHaveAttribute('aria-checked', 'mixed');
      await expect(keptItem).toHaveClass(/active/);
      await expect(fileItem).not.toHaveClass(/active/);
    });

    test('should keep the header checked after deleting a selected folder', async ({ page }) => {
      await createMockFiles(page, [MOCK_FILES[0]]);
      await createMockFolders(page, ['Deleted Folder', 'Kept Folder']);
      await waitForFiles(page);

      const selectAll = page.getByRole('checkbox').first();
      const deletedItem = page.locator('.folder-row:has-text("Deleted Folder")');

      await selectAll.click();
      await expect(selectAll).toHaveAttribute('aria-checked', 'true');

      await deletedItem.locator('svg[title*="trash"]').click();
      await page.getByRole('button', { name: /confirm/i }).click();
      await expect(deletedItem).toBeHidden();

      await expect(selectAll).toHaveAttribute('aria-checked', 'true');
    });
  });

  test.describe('folder navigation', () => {
    test('should navigate into folder and show breadcrumb', async ({ page }) => {
      await createMockFiles(page);
      await createMockFolder(page, 'Work Files');
      await waitForFiles(page);

      const folderItem = page.locator('.folder-row:has-text("Work Files")');

      await folderItem.click();

      await expect(page.getByRole('button', { name: /all files/i })).toBeInViewport();
      await expect(page.getByText('Work Files')).toBeInViewport();
    });

    test('should navigate back to root via breadcrumb', async ({ page }) => {
      await createMockFiles(page);
      await createMockFolder(page, 'Navigate Back');
      await waitForFiles(page);

      const folderItem = page.locator('.folder-row:has-text("Navigate Back")');

      await folderItem.click();
      await page.getByRole('button', { name: /all files/i }).click();

      await expect(page.getByText(MOCK_FILES[0].name)).toBeInViewport();
    });
  });
});
