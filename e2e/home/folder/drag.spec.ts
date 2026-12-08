import { expect, test, type Locator, type Page } from '@playwright/test';
import { IDB_KEY } from '@/constants/idb';
import { createMockFiles, MOCK_FILES, MOCK_FOLDER_FILE } from '../../mocks/file';
import { createMockFolder, createMockFolders } from '../../mocks/folder';
import { holdNextListWrite } from '../../mocks/write';
import { openFolderWithFile, waitForFiles } from './helpers';

/**
 * Late-loading images/fonts can shift the layout between pointer actions and
 * make the drag grab or drop on the wrong row, so wait for assets to finish
 * loading and for the element position to stop moving first.
 */
async function waitForStableLayout(page: Page, locator: Locator) {
  await page.waitForFunction(
    () => document.fonts.status === 'loaded' && [...document.images].every(image => image.complete),
  );

  let previousBox = '';

  await expect(async () => {
    const box = JSON.stringify(await locator.boundingBox());

    if (box === previousBox) {
      return;
    }

    previousBox = box;
    throw new Error('layout is still shifting');
  }).toPass({ timeout: 10_000, intervals: [150] });
}

/** Move the pointer to the target center with two moves so drag events fire reliably in all browsers */
async function movePointerTo(page: Page, target: Locator) {
  const box = await target.boundingBox();

  if (!box) throw new Error('target is not visible');

  const centerX = box.x + box.width / 2;
  const centerY = box.y + box.height / 2;

  await page.mouse.move(centerX - 1, centerY - 1);
  await page.mouse.move(centerX, centerY);
}

/**
 * Drag source onto target with manual mouse events.
 * The drag session can start asynchronously (especially in WebKit under load),
 * so keep nudging the pointer until the app highlights the drop target,
 * and only then release the mouse.
 */
async function dragItemTo(page: Page, source: Locator, target: Locator) {
  await waitForStableLayout(page, source);
  await source.hover();
  await page.mouse.down();

  await expect(async () => {
    await movePointerTo(page, target);
    await expect(target).toHaveClass(/drop-target/, { timeout: 500 });
  }).toPass({ timeout: 10_000 });

  await page.mouse.up();
}

test.describe('folder drag and drop', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  // Use a taller viewport so every row stays fully visible: hover must not
  // auto-scroll the list container, because WebKit drag hit-testing does not
  // account for inner-container scroll offsets (Playwright limitation).
  test.use({ viewport: { width: 1280, height: 960 } });

  test('should move file into folder via drag and drop', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolder(page, 'Drop Target');
    await waitForFiles(page);

    const { name } = MOCK_FILES[0];
    const fileItem = page.locator(`li.sign-file:has-text("${name}")`);
    const folderItem = page.locator('.folder-row:has-text("Drop Target")');

    await dragItemTo(page, fileItem, folderItem);

    // After moving into the folder, the file should not appear in the root directory.
    await expect(fileItem).toBeHidden();

    await folderItem.click();
    await expect(page.locator(`li.sign-file:has-text("${name}")`)).toBeInViewport();
  });

  test('should move folder into another folder via drag and drop', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolders(page, ['Child Folder', 'Parent Folder']);
    await waitForFiles(page);

    const childItem = page.locator('.folder-row:has-text("Child Folder")');
    const parentItem = page.locator('.folder-row:has-text("Parent Folder")');

    await dragItemTo(page, childItem, parentItem);

    // After moving, the child folder should not appear in the root directory.
    await expect(childItem).toBeHidden();

    await parentItem.click();
    await expect(page.locator('.folder-row:has-text("Child Folder")')).toBeInViewport();
  });

  test('should move file back to root by dropping on breadcrumb', async ({ page }) => {
    const fileItem = await openFolderWithFile(page, 'Deep Folder');
    const rootCrumb = page.getByRole('button', { name: /all files/i });

    await dragItemTo(page, fileItem, rootCrumb);

    // After moving back to root, the file should no longer appear inside the folder.
    await expect(fileItem).toBeHidden();

    await rootCrumb.click();
    await expect(page.locator(`li.sign-file:has-text("${MOCK_FOLDER_FILE.name}")`)).toBeInViewport();
  });

  test('should move all selected items together via drag and drop', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolders(page, ['Batch Child', 'Batch Target']);
    await waitForFiles(page);

    const [fileA] = MOCK_FILES;
    const fileItem = page.locator(`li.sign-file:has-text("${fileA.name}")`);
    const childFolder = page.locator('.folder-row:has-text("Batch Child")');
    const targetFolder = page.locator('.folder-row:has-text("Batch Target")');

    // Select a file first (enters selection mode), then select a folder.
    await fileItem.click();
    await expect(fileItem).toHaveClass(/active/);
    await childFolder.click();
    await expect(childFolder).toHaveClass(/active/);

    await dragItemTo(page, fileItem, targetFolder);

    // Both selected items should move into the target folder.
    await expect(fileItem).toBeHidden();
    await expect(childFolder).toBeHidden();

    // Selection is cleared after the move, so clicking navigates into the folder.
    await targetFolder.click();
    await expect(page.locator(`li.sign-file:has-text("${fileA.name}")`)).toBeInViewport();
    await expect(page.locator('.folder-row:has-text("Batch Child")')).toBeInViewport();
  });

  test('should keep a dragged file in place and selected when the move fails', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolder(page, 'Failed Target');
    await waitForFiles(page);

    const fileItem = page.locator(`li.sign-file:has-text("${MOCK_FILES[0].name}")`);

    await fileItem.click();
    await page.evaluate(() => sessionStorage.setItem('list-write', 'failed'));
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await dragItemTo(page, fileItem, page.locator('.folder-row:has-text("Failed Target")'));

    await expect(page.getByText(/move failed/i)).toBeVisible();
    await expect(fileItem).toBeVisible();
    await expect(fileItem).toHaveClass(/active/);
  });

  test('should keep the last dragged file in place and selected when the move fails', async ({ page }) => {
    const fileItem = await openFolderWithFile(page, 'Last Item Folder');

    await fileItem.click();
    await page.evaluate(() => sessionStorage.setItem('list-write', 'failed'));
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await dragItemTo(page, fileItem, page.getByRole('button', { name: /all files/i }));

    await expect(page.getByText(/move failed/i)).toBeVisible();
    await expect(fileItem).toBeVisible();
    await expect(fileItem).toHaveClass(/active/);
  });

  test('should show the empty folder while moving its last file out is still saving', async ({ page }) => {
    const fileItem = await openFolderWithFile(page, 'Last Item Folder');

    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await dragItemTo(page, fileItem, page.getByRole('button', { name: /all files/i }));

    await expect(page.getByText(/come and create a new file/i)).toBeVisible();
    await expect(page.getByText(/no items found matching search criteria/i)).toBeHidden();

    await page.evaluate(() => sessionStorage.setItem('list-write', 'released'));
    await expect(page.getByText(/moved successfully/i)).toBeVisible();
  });

  test('should keep the dragged files in place when the folder move fails', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolders(page, ['Failed Child', 'Failed Target']);
    await waitForFiles(page);

    const fileItem = page.locator(`li.sign-file:has-text("${MOCK_FILES[0].name}")`);
    const childFolder = page.locator('.folder-row:has-text("Failed Child")');

    await fileItem.click();
    await childFolder.click();
    await expect(childFolder).toHaveClass(/active/);

    await page.evaluate(() => sessionStorage.setItem('list-write', 'failed'));
    await holdNextListWrite(page, IDB_KEY.FOLDER_LIST);
    await dragItemTo(page, fileItem, page.locator('.folder-row:has-text("Failed Target")'));

    await expect(page.getByText(/move failed/i)).toBeVisible();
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

    await fileItem.click();
    await childFolder.click();
    await expect(childFolder).toHaveClass(/active/);

    await page.evaluate(() => sessionStorage.setItem('list-write', 'failed'));
    await holdNextListWrite(page, IDB_KEY.PDF_LIST);
    await dragItemTo(page, fileItem, targetFolder);

    await expect(page.getByText(/some items could not be moved/i)).toBeVisible();
    await expect(childFolder).toBeHidden();
    await expect(fileItem).toHaveClass(/active/);

    // With the file deselected nothing is left selected, so clicking navigates into the folder.
    await fileItem.click();
    await targetFolder.click();
    await expect(childFolder).toBeInViewport();
  });

  test('should keep a selection hidden by the search after dragging the visible one', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolder(page, '2020 Target');
    await waitForFiles(page);

    const [hidden, shown] = MOCK_FILES;
    const searchbar = page.getByPlaceholder(/please enter keywords/i);
    const hiddenItem = page.locator(`li.sign-file:has-text("${hidden.name}")`);
    const shownItem = page.locator(`li.sign-file:has-text("${shown.name}")`);

    await hiddenItem.click();
    await searchbar.fill(shown.name.slice(0, 2));
    await expect(hiddenItem).toBeHidden();
    await shownItem.click();

    await dragItemTo(page, shownItem, page.locator('.folder-row:has-text("2020 Target")'));
    await expect(shownItem).toBeHidden();

    await searchbar.fill('');
    await expect(hiddenItem).toHaveClass(/active/);
  });

  test('should move only the dragged item when it is not selected', async ({ page }) => {
    await createMockFiles(page);
    await createMockFolder(page, 'Solo Target');
    await waitForFiles(page);

    const [fileA, fileB] = MOCK_FILES;
    const itemA = page.locator(`li.sign-file:has-text("${fileA.name}")`);
    const itemB = page.locator(`li.sign-file:has-text("${fileB.name}")`);
    const targetFolder = page.locator('.folder-row:has-text("Solo Target")');

    // Select file B, then drag the unselected file A.
    await itemB.click();
    await expect(itemB).toHaveClass(/active/);

    await dragItemTo(page, itemA, targetFolder);

    // Only file A moves; file B stays at the root directory and keeps its selection.
    await expect(itemA).toBeHidden();
    await expect(itemB).toBeInViewport();
    await expect(itemB).toHaveClass(/active/);

    await itemB.click();
    await targetFolder.click();
    await expect(page.locator(`li.sign-file:has-text("${fileA.name}")`)).toBeInViewport();
    await expect(page.locator(`li.sign-file:has-text("${fileB.name}")`)).toBeHidden();
  });

  test('should not react when dropping on the current folder breadcrumb', async ({ page }) => {
    const fileItem = await openFolderWithFile(page, 'Current Folder');
    const currentCrumb = page.getByRole('button', { name: 'Current Folder' });

    await waitForStableLayout(page, fileItem);
    await fileItem.hover();
    await page.mouse.down();

    await movePointerTo(page, currentCrumb);

    // The current folder crumb must not highlight as a drop target.
    await expect(currentCrumb).not.toHaveClass(/drop-target/);

    await page.mouse.up();

    // The file stays in place and no moved toast appears within the wait window.
    await expect(fileItem).toBeInViewport();
    // eslint-disable-next-line playwright/no-wait-for-timeout, sonarjs/no-fixed-wait-in-tests -- asserting a toast does NOT appear requires a fixed wait window
    await page.waitForTimeout(400);
    await expect(page.getByText(/moved successfully/i)).toBeHidden();
  });
});
