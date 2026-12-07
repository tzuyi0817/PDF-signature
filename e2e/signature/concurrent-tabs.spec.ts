import { expect, test, type Page } from '@playwright/test';
import { IDB_KEY } from '@/constants/idb';
import { createMockSignedFile, MOCK_SIGNED_FILE, readStoredIds, STORED_BLOB } from '../mocks/file';
import { addLiteralSignature, seedLiteral } from '../mocks/signature';

async function openListedDocument(page: Page) {
  await page
    .locator(`li:has-text("${MOCK_SIGNED_FILE.name}")`)
    .getByTitle(/#icon-ic_sign/i)
    .click();
  await page.waitForURL('http://localhost:8081/signature');
  await expect(page.getByRole('button', { name: /next step/i })).toBeEnabled({ timeout: 30_000 });
}

async function signAndSave(page: Page) {
  await addLiteralSignature(page);
  await page.getByRole('button', { name: /next step/i }).click();
  await page.getByRole('button', { name: /^confirm$/i }).click();
  await page.waitForURL('http://localhost:8081/complete');
}

test.describe('signing the same document in two tabs', { tag: [STORED_BLOB] }, () => {
  test('keeps both saves, storing the later one as a separate copy', async ({ page, context }) => {
    test.slow();
    await seedLiteral(context);
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await createMockSignedFile(page);

    const otherTab = await context.newPage();

    await otherTab.goto('/', { waitUntil: 'domcontentloaded' });
    await openListedDocument(page);
    await openListedDocument(otherTab);

    await signAndSave(page);
    await signAndSave(otherTab);

    const ids = await readStoredIds(otherTab, IDB_KEY.PDF_LIST);

    expect(ids).toHaveLength(2);
    expect(ids).toContain(MOCK_SIGNED_FILE.PDFId);

    await otherTab.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(otherTab.locator(`li.sign-file:has-text("${MOCK_SIGNED_FILE.name}")`)).toHaveCount(2);
  });
});
