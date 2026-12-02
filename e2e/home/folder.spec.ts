import { expect, test, type Locator, type Page } from '@playwright/test';
import { IDB_KEY } from '@/constants/idb';
import { createMockFiles, MOCK_FILES, MOCK_FOLDER_FILE, readStoredIds } from '../mocks/file';
import { createMockFolder, createMockFolders } from '../mocks/folder';
import { holdNextListWrite } from '../mocks/write';

/** Waiting for the homepage file list to finish rendering */
async function waitForFiles(page: Page) {
  await page.locator('li.sign-file').first().waitFor({ state: 'visible', timeout: 10_000 });
}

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

/** Create root files plus a folder containing one file, then wait for the list to render */
async function createFolderWithFile(page: Page, folderName: string) {
  await createMockFiles(page);

  const folder = await createMockFolder(page, folderName);

  await createMockFiles(page, [{ ...MOCK_FOLDER_FILE, folderId: folder.folderId }]);
  await waitForFiles(page);
}

/** Create a folder containing a file, open it, and return the locator of the file inside */
async function openFolderWithFile(page: Page, folderName: string) {
  await createFolderWithFile(page, folderName);
  await page.locator(`.folder-row:has-text("${folderName}")`).click();

  const fileItem = page.locator(`li.sign-file:has-text("${MOCK_FOLDER_FILE.name}")`);

  await expect(fileItem).toBeInViewport();

  return fileItem;
}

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

  test.describe('leaving a folder with a selection', () => {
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
  });

  test.describe('file move operations', () => {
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

  test.describe('drag and drop move', () => {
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
});
