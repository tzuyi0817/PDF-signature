import { expect, type Page } from '@playwright/test';
import { createMockFiles, MOCK_FOLDER_FILE } from '../../mocks/file';
import { createMockFolder } from '../../mocks/folder';

/** Waiting for the homepage file list to finish rendering */
export async function waitForFiles(page: Page) {
  await page.locator('li.sign-file').first().waitFor({ state: 'visible', timeout: 10_000 });
}

/** Create root files plus a folder containing one file, then wait for the list to render */
export async function createFolderWithFile(page: Page, folderName: string) {
  await createMockFiles(page);

  const folder = await createMockFolder(page, folderName);

  await createMockFiles(page, [{ ...MOCK_FOLDER_FILE, folderId: folder.folderId }]);
  await waitForFiles(page);
}

/** Create a folder containing a file, open it, and return the locator of the file inside */
export async function openFolderWithFile(page: Page, folderName: string) {
  await createFolderWithFile(page, folderName);
  await page.locator(`.folder-row:has-text("${folderName}")`).click();

  const fileItem = page.locator(`li.sign-file:has-text("${MOCK_FOLDER_FILE.name}")`);

  await expect(fileItem).toBeInViewport();

  return fileItem;
}
