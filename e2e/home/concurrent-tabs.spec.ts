import { expect, test } from '@playwright/test';
import { archiveMockFile, createMockFiles, MOCK_FILES } from '../mocks/file';
import { createMockFolder, deleteMockFolder, moveMockFolder } from '../mocks/folder';

test.describe('home in two tabs', () => {
  test('shows what the other tab saved without reloading', async ({ page, context }) => {
    const otherTab = await context.newPage();
    const [first, second] = MOCK_FILES;

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await otherTab.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /come and create a new file/i })).toBeVisible();

    await createMockFiles(otherTab);
    await expect(page.getByText(first.name)).toBeVisible();
    await expect(page.getByText(second.name)).toBeVisible();

    await archiveMockFile(otherTab, first.PDFId);
    await expect(page.getByText(first.name)).toBeHidden();
    await expect(page.getByText(second.name)).toBeVisible();

    await createMockFolder(otherTab, 'Made in the other tab');
    await expect(page.locator('.folder-row:has-text("Made in the other tab")')).toBeVisible();
  });

  test('moves to the root when the folder open in the move dialog is deleted in the other tab', async ({
    page,
    context,
  }) => {
    const otherTab = await context.newPage();
    const [first] = MOCK_FILES;
    const fileItem = page.locator(`li.sign-file:has-text("${first.name}")`);
    const modal = page.locator('.sign-popup');

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await otherTab.goto('/', { waitUntil: 'domcontentloaded' });
    await createMockFiles(page);

    const folder = await createMockFolder(page, 'Deleted in the other tab');

    await fileItem.locator('svg[title*="folder_move"]').click();
    await modal.getByText(folder.name).click();

    await deleteMockFolder(otherTab, folder.folderId);
    await expect(page.locator(`.folder-row:has-text("${folder.name}")`)).toBeHidden();

    await modal.getByRole('button', { name: /move here/i }).click();

    await expect(modal).toBeHidden();
    await expect(fileItem).toBeVisible();
  });

  test('reports a failure when the other tab moves the folder open in the move dialog into the folder being moved', async ({
    page,
    context,
  }) => {
    const otherTab = await context.newPage();
    const modal = page.locator('.sign-popup');
    const moverRow = page.locator('.folder-row:has-text("Mover folder")');
    const targetRow = page.locator('.folder-row:has-text("Target folder")');

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await otherTab.goto('/', { waitUntil: 'domcontentloaded' });

    const mover = await createMockFolder(page, 'Mover folder');
    const target = await createMockFolder(page, 'Target folder');

    await expect(otherTab.locator('.folder-row:has-text("Target folder")')).toBeVisible();
    await moverRow.locator('svg[title*="folder_move"]').click();
    await modal.getByText(target.name).click();

    await moveMockFolder(otherTab, target.folderId, mover.folderId);
    await expect(targetRow).toBeHidden();

    await modal.getByRole('button', { name: /move here/i }).click();

    await expect(page.getByText(/move failed/i)).toBeVisible();
    await expect(modal).toBeVisible();
    await expect(moverRow).toBeVisible();
  });

  test('moves nothing when the other tab moves the move dialog target into one of the selected folders', async ({
    page,
    context,
  }) => {
    const otherTab = await context.newPage();
    const [first] = MOCK_FILES;
    const fileItem = page.locator(`li.sign-file:has-text("${first.name}")`);
    const modal = page.locator('.sign-popup');
    const firstMoverRow = page.locator('.folder-row:has-text("First mover")');
    const secondMoverRow = page.locator('.folder-row:has-text("Second mover")');
    const targetRow = page.locator('.folder-row:has-text("Target folder")');
    const batchMove = page
      .locator('div.flex.gap-3:has([title="#icon-ic_folder_move"])')
      .getByTitle(/#icon-ic_folder_move/i);

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await otherTab.goto('/', { waitUntil: 'domcontentloaded' });
    await createMockFiles(page);

    const firstMover = await createMockFolder(page, 'First mover');

    await createMockFolder(page, 'Second mover');

    const target = await createMockFolder(page, 'Target folder');

    await expect(otherTab.locator('.folder-row:has-text("Target folder")')).toBeVisible();
    await fileItem.click();
    await firstMoverRow.click();
    await secondMoverRow.click();
    await expect(fileItem).toHaveClass(/active/);
    await expect(firstMoverRow).toHaveClass(/active/);
    await expect(secondMoverRow).toHaveClass(/active/);

    await batchMove.click();
    await modal.getByText(target.name).click();

    await moveMockFolder(otherTab, target.folderId, firstMover.folderId);
    await expect(targetRow).toBeHidden();

    await modal.getByRole('button', { name: /move here/i }).click();

    await expect(page.getByText(/move failed/i)).toBeVisible();
    await expect(modal).toBeVisible();
    await expect(firstMoverRow).toBeVisible();
    await expect(secondMoverRow).toBeVisible();
    await expect(fileItem).toBeVisible();
  });

  test('still moves the selected files when the other tab deletes every selected folder', async ({ page, context }) => {
    const otherTab = await context.newPage();
    const [first] = MOCK_FILES;
    const fileItem = page.locator(`li.sign-file:has-text("${first.name}")`);
    const modal = page.locator('.sign-popup');
    const deletedRow = page.locator('.folder-row:has-text("Deleted folder")');
    const batchMove = page
      .locator('div.flex.gap-3:has([title="#icon-ic_folder_move"])')
      .getByTitle(/#icon-ic_folder_move/i);

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await otherTab.goto('/', { waitUntil: 'domcontentloaded' });
    await createMockFiles(page);

    const deleted = await createMockFolder(page, 'Deleted folder');
    const target = await createMockFolder(page, 'Target folder');

    await expect(otherTab.locator('.folder-row:has-text("Deleted folder")')).toBeVisible();
    await fileItem.click();
    await deletedRow.click();
    await expect(fileItem).toHaveClass(/active/);
    await expect(deletedRow).toHaveClass(/active/);

    await batchMove.click();
    await modal.getByText(target.name).click();

    await deleteMockFolder(otherTab, deleted.folderId);
    await expect(deletedRow).toBeHidden();

    await modal.getByRole('button', { name: /move here/i }).click();

    await expect(modal).toBeHidden();
    await expect(fileItem).toBeHidden();
    await expect(page.getByText(/moved successfully/i)).toBeVisible();
  });
});
