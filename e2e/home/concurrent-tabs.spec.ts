import { expect, test } from '@playwright/test';
import { archiveMockFile, createMockFiles, MOCK_FILES } from '../mocks/file';
import { createMockFolder } from '../mocks/folder';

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
});
