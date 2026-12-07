import { expect, test } from '@playwright/test';
import { IDB_KEY } from '@/constants/idb';
import { createMockSignedFile, MOCK_SIGNED_FILE, readStoredIds, STORED_BLOB } from '../mocks/file';
import { addLiteralSignature, seedLiteral } from '../mocks/signature';

const PARKED = [
  ['archived', /#icon-ic_archive/i, 'archive icon', IDB_KEY.ARCHIVE_LIST],
  ['trashed', /#icon-ic_trash/i, 'trash icon', IDB_KEY.TRASH_LIST],
] as const;

test.describe('signing a document that was parked while open', { tag: [STORED_BLOB] }, () => {
  for (const [state, icon, tab, key] of PARKED) {
    test(`moves the signed version back to the file list when it was ${state}`, async ({ page, context }) => {
      test.slow();
      await seedLiteral(context);
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await createMockSignedFile(page);

      const card = page.locator(`li.sign-file:has-text("${MOCK_SIGNED_FILE.name}")`);

      await card.getByTitle(/#icon-ic_sign/i).click();
      await page.waitForURL('http://localhost:8081/signature');
      await expect(page.getByRole('button', { name: /next step/i })).toBeEnabled({ timeout: 30_000 });

      await page.goBack();
      await card.getByTitle(icon).click();
      await expect(card).toHaveCount(0);

      await page.goForward();
      await page.waitForURL('http://localhost:8081/signature');
      await expect(page.getByRole('button', { name: /next step/i })).toBeEnabled({ timeout: 30_000 });
      await addLiteralSignature(page);
      await page.getByRole('button', { name: /next step/i }).click();
      await page.getByRole('button', { name: /^confirm$/i }).click();
      await page.waitForURL('http://localhost:8081/complete');

      expect(await readStoredIds(page, IDB_KEY.PDF_LIST)).toEqual([MOCK_SIGNED_FILE.PDFId]);
      expect(await readStoredIds(page, key)).toEqual([]);

      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await expect(card).toHaveCount(1);
      await page.locator(`li:has(img[alt="${tab}"])`).click();
      await expect(card).toHaveCount(0);
    });
  }
});
