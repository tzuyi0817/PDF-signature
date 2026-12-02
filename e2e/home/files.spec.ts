import { expect, test } from '@playwright/test';
import { IDB_KEY } from '@/constants/idb';
import { transformTimestamp } from '@/utils/common';
import { readJpegSource, withExifOrientation } from '@/utils/pdf-export/testing/source';
import {
  createMockFiles,
  createMockSignedFile,
  MOCK_FILES,
  MOCK_PAGE_IMAGE_WIDTH,
  MOCK_SIGNED_FILE,
  MOCK_THUMBNAIL_WIDTH,
  readStoredIds,
  STORED_BLOB,
} from '../mocks/file';

test.describe('files', () => {
  test.beforeEach(async ({ page }) => {
    // Simply wait for the `DOMContentLoaded` event.
    // this prevents slow static assets from blocking the `load` event and causing timeouts during parallel testing.
    await page.goto('/', { waitUntil: 'domcontentloaded' });
  });

  test('should display correct layout', async ({ page }) => {
    await expect(page.getByRole('heading', { name: /my files/i })).toBeInViewport();
    await expect(page.getByRole('img', { name: /create file/i })).toBeInViewport();
    await expect(page.getByRole('heading', { name: /come and create a new file/i })).toBeInViewport();
  });

  test('click create file button should navigate to upload page', async ({ page }) => {
    await page.getByRole('img', { name: /create file/i }).click();
    await page.waitForURL('http://localhost:8081/upload');

    expect(page.url()).toBe('http://localhost:8081/upload');
  });

  test.describe('when there are files', () => {
    test.beforeEach(async ({ page }) => {
      await createMockFiles(page);
    });

    test('should display files', async ({ page }) => {
      await expect(page.getByRole('img', { name: /create file/i })).not.toBeInViewport();
      await expect(page.getByRole('heading', { name: /come and create a new file/i })).not.toBeInViewport();
      await expect(page.getByText(/setup time/i)).toBeInViewport();
      await expect(page.getByText(/project name/i)).toBeInViewport();
      await expect(page.getByTitle(/#icon-ic_list/i)).toBeInViewport();
      await expect(page.getByTitle(/#icon-ic_list/i)).toHaveClass(/text-primary/g);
      await expect(page.getByTitle(/#icon-ic_card/i)).toBeInViewport();

      const elements = page.getByTitle(/list icon/i);

      await expect(elements).toHaveCount(MOCK_FILES.length);

      for (const file of MOCK_FILES) {
        await expect(page.getByText(file.name)).toBeInViewport();
        await expect(page.getByText(transformTimestamp(file.updateDate))).toBeInViewport();
      }
    });

    test(
      'thumbnail of a document saved before the storage change shows its first stored page',
      { tag: [STORED_BLOB] },
      async ({ page }) => {
        const legacyFile = page.getByRole('listitem').filter({ hasText: MOCK_FILES[0].name });
        const thumbnail = legacyFile.getByRole('img', { name: 'file', exact: true, includeHidden: true });

        await expect(thumbnail).toHaveJSProperty('naturalWidth', MOCK_PAGE_IMAGE_WIDTH);
      },
    );

    test(
      'thumbnail of a document with its original shows the stored first-page thumbnail',
      { tag: [STORED_BLOB] },
      async ({ page }) => {
        await createMockSignedFile(page);

        const signedFile = page.getByRole('listitem').filter({ hasText: MOCK_SIGNED_FILE.name });
        const thumbnail = signedFile.getByRole('img', { name: 'file', exact: true, includeHidden: true });

        await expect(thumbnail).toHaveJSProperty('naturalWidth', MOCK_THUMBNAIL_WIDTH);
      },
    );

    test('search files', async ({ page }) => {
      const searchbar = page.getByPlaceholder(/please enter keywords/i);

      await expect(page.getByTitle(/search icon/i)).toBeInViewport();
      await expect(searchbar).toBeInViewport();

      const { name } = MOCK_FILES[0];
      const searchValue = name.slice(0, 2);

      await searchbar.fill(searchValue);
      await expect(page.getByText(name)).toBeInViewport();
      await expect(page.getByText(MOCK_FILES[1].name)).not.toBeInViewport();
    });

    test('select all only selects the files matching the search', async ({ page }) => {
      const [shown, hidden] = MOCK_FILES;

      await page.getByPlaceholder(/please enter keywords/i).fill(shown.name.slice(0, 2));
      await expect(page.getByText(hidden.name)).toBeHidden();

      await page.getByRole('checkbox').first().click();
      await page
        .locator('div.flex.gap-3:has([title="#icon-ic_folder_move"])')
        .getByTitle(/#icon-ic_archive/i)
        .click();

      await expect.poll(() => readStoredIds(page, IDB_KEY.ARCHIVE_LIST)).toEqual([shown.PDFId]);
      expect(await readStoredIds(page, IDB_KEY.PDF_LIST)).toEqual([hidden.PDFId]);
    });

    test('select all during a search is partial once the search is cleared', async ({ page }) => {
      const [shown, hidden] = MOCK_FILES;
      const searchbar = page.getByPlaceholder(/please enter keywords/i);
      const selectAll = page.getByRole('checkbox').first();

      await searchbar.fill(shown.name.slice(0, 2));
      await expect(page.getByText(hidden.name)).toBeHidden();
      await selectAll.click();
      await expect(selectAll).toHaveAttribute('aria-checked', 'true');

      await searchbar.fill('');
      await expect(page.locator(`li.sign-file:has-text("${hidden.name}")`)).toBeVisible();
      await expect(selectAll).toHaveAttribute('aria-checked', 'mixed');
      await expect(page.locator(`li.sign-file:has-text("${shown.name}")`)).toHaveClass(/active/);
      await expect(page.locator(`li.sign-file:has-text("${hidden.name}")`)).not.toHaveClass(/active/);
    });

    test('keeps a selected file highlighted after a search hid it', async ({ page }) => {
      const [first, second] = MOCK_FILES;
      const searchbar = page.getByPlaceholder(/please enter keywords/i);
      const selectAll = page.getByRole('checkbox').first();
      const firstItem = page.locator(`li.sign-file:has-text("${first.name}")`);
      const secondItem = page.locator(`li.sign-file:has-text("${second.name}")`);

      await firstItem.click();
      await searchbar.fill(second.name.slice(0, 2));
      await expect(firstItem).toBeHidden();
      await expect(selectAll).toHaveAttribute('aria-checked', 'false');

      await searchbar.fill('');
      await expect(firstItem).toHaveClass(/active/);
      await expect(secondItem).not.toHaveClass(/active/);
      await expect(selectAll).toHaveAttribute('aria-checked', 'mixed');
    });

    test('batch actions leave a selected file hidden by the search alone', async ({ page }) => {
      const [first, second] = MOCK_FILES;
      const searchbar = page.getByPlaceholder(/please enter keywords/i);
      const firstItem = page.locator(`li.sign-file:has-text("${first.name}")`);

      await firstItem.click();
      await searchbar.fill(second.name.slice(0, 2));
      await expect(firstItem).toBeHidden();
      await page.locator(`li.sign-file:has-text("${second.name}")`).click();
      await page
        .locator('div.flex.gap-3:has([title="#icon-ic_folder_move"])')
        .getByTitle(/#icon-ic_archive/i)
        .click();

      await expect.poll(() => readStoredIds(page, IDB_KEY.ARCHIVE_LIST)).toEqual([second.PDFId]);
      expect(await readStoredIds(page, IDB_KEY.PDF_LIST)).toEqual([first.PDFId]);

      await searchbar.fill('');
      await expect(firstItem).toHaveClass(/active/);
    });

    test('unchecking the header keeps a selected file hidden by the search', async ({ page }) => {
      const [first, second] = MOCK_FILES;
      const searchbar = page.getByPlaceholder(/please enter keywords/i);
      const selectAll = page.getByRole('checkbox').first();
      const firstItem = page.locator(`li.sign-file:has-text("${first.name}")`);
      const secondItem = page.locator(`li.sign-file:has-text("${second.name}")`);

      await firstItem.click();
      await searchbar.fill(second.name.slice(0, 2));
      await expect(firstItem).toBeHidden();
      await secondItem.click();
      await expect(selectAll).toHaveAttribute('aria-checked', 'true');
      await selectAll.click();
      await expect(selectAll).toHaveAttribute('aria-checked', 'false');

      await searchbar.fill('');
      await expect(firstItem).toHaveClass(/active/);
      await expect(secondItem).not.toHaveClass(/active/);
    });

    test('select all selects nothing when the search has no results', async ({ page }) => {
      const selectAll = page.getByRole('checkbox').first();

      await page.getByPlaceholder(/please enter keywords/i).fill('no such file');
      await expect(page.getByText(/no items found matching search criteria/i)).toBeVisible();

      await selectAll.click();

      await expect(page.getByText(/no files to select/i)).toBeVisible();
      await expect(selectAll).toHaveAttribute('aria-checked', 'false');
      await expect(page.locator('div.flex.gap-3:has([title="#icon-ic_folder_move"])')).toBeHidden();
    });

    test('change to card mode', async ({ page }) => {
      const cardIcon = page.getByTitle(/#icon-ic_card/i);

      await cardIcon.click();
      await expect(cardIcon).toHaveClass(/text-primary/g);
      await expect(page.getByText(/setup time/i)).not.toBeInViewport();
      await expect(page.getByText(/project name/i)).toHaveClass(/opacity-0/);
      await expect(page.getByTitle(/list icon/i)).not.toBeInViewport();
    });

    test.describe('download file feature', () => {
      const secretPlaceholder = 'Please enter password';

      test('show encryption popup', async ({ page }) => {
        const { name } = MOCK_FILES[0];
        const li = page.locator(`li:has-text("${name}")`);

        await li.getByTitle(/#icon-ic_download/i).click();
        await expect(page.getByRole('heading', { name: /encryption/i })).toBeInViewport();
        await expect(page.getByText(/set a password to protect your pdf file/i)).toBeInViewport();
        await expect(page.getByPlaceholder('Please enter password', { exact: true })).toBeInViewport();
        await expect(page.getByPlaceholder(/please enter password again/i, { exact: true })).toBeInViewport();
      });

      test('download file', { tag: [STORED_BLOB] }, async ({ page }) => {
        const { name } = MOCK_FILES[0];
        const li = page.locator(`li:has-text("${name}")`);

        await li.getByTitle(/#icon-ic_download/i).click();

        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: /not yet/i }).click(),
        ]);

        expect(download.suggestedFilename()).toMatch(`${name}.pdf`);
      });

      test('click the eye icon to show password', async ({ page }) => {
        const { name } = MOCK_FILES[0];
        const li = page.locator(`li:has-text("${name}")`);

        await li.getByTitle(/#icon-ic_download/i).click();

        const secret = '123456';
        const secretInput = page.getByPlaceholder(secretPlaceholder, { exact: true });
        const secretConfirmInput = page.getByPlaceholder(/please enter password again/i, { exact: true });

        await secretInput.fill(secret);
        await secretConfirmInput.fill(secret);

        const iconLocator = page.getByTitle(/#icon-ic_eye_closed/i);
        const count = 2;

        await expect(iconLocator).toHaveCount(count);

        for (let index = count - 1; index >= 0; index--) {
          await iconLocator.nth(index).click();
        }

        await expect(secretInput).toHaveAttribute('type', 'text');
        await expect(secretConfirmInput).toHaveAttribute('type', 'text');
      });

      test('without password', async ({ page }) => {
        const { name } = MOCK_FILES[0];
        const li = page.locator(`li:has-text("${name}")`);

        await li.getByTitle(/#icon-ic_download/i).click();
        await page.getByRole('button', { name: /confirm/i }).click();
        await expect(page.getByText(/password is required/i)).toBeInViewport();
      });

      test('with inconsistent password', async ({ page }) => {
        const { name } = MOCK_FILES[0];
        const li = page.locator(`li:has-text("${name}")`);

        await li.getByTitle(/#icon-ic_download/i).click();
        await page.getByPlaceholder(secretPlaceholder, { exact: true }).fill('123456');
        await page.getByPlaceholder(/please enter password again/i, { exact: true }).fill('123');
        await page.getByRole('button', { name: /confirm/i }).click();
        await expect(page.getByText(/passwords are inconsistent/i)).toBeInViewport();
      });

      test('with correct password', { tag: [STORED_BLOB] }, async ({ page }) => {
        const secret = '123456';
        const { name } = MOCK_FILES[1];
        const li = page.locator(`li:has-text("${name}")`);

        await li.getByTitle(/#icon-ic_download/i).click();
        await page.getByPlaceholder(secretPlaceholder, { exact: true }).fill(secret);
        await page.getByPlaceholder(/please enter password again/i, { exact: true }).fill(secret);

        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: /confirm/i }).click(),
        ]);

        expect(download.suggestedFilename()).toMatch(`${name}.pdf`);
      });
    });

    test('click on the sign icon to redirect to signature page', { tag: [STORED_BLOB] }, async ({ page }) => {
      const { name } = MOCK_FILES[0];
      const li = page.locator(`li:has-text("${name}")`);

      await li.getByTitle(/#icon-ic_sign/i).click();
      await page.waitForURL('http://localhost:8081/signature');

      expect(page.url()).toBe('http://localhost:8081/signature');
    });

    test(
      'editing a signed photo with an EXIF orientation opens the signature page',
      { tag: [STORED_BLOB] },
      async ({ page }) => {
        await createMockSignedFile(
          page,
          { ...MOCK_SIGNED_FILE, pages: 1 },
          withExifOrientation(await readJpegSource(), 6),
          'image/jpeg',
        );

        const li = page.locator(`li:has-text("${MOCK_SIGNED_FILE.name}")`);

        await li.getByTitle(/#icon-ic_sign/i).click();
        await page.waitForURL('http://localhost:8081/signature');

        await expect(page.getByRole('button', { name: /next step/i })).toBeEnabled({ timeout: 30_000 });
      },
    );

    test('click on the archive icon to move file to archive', async ({ page }) => {
      const { name } = MOCK_FILES[0];
      const li = page.locator(`li:has-text("${name}")`);

      await li.getByTitle(/#icon-ic_archive/i).click();
      await expect(li).not.toBeInViewport();
      await page.locator('li:has(img[alt="archive icon"])').click();
      await expect(page.getByText(name)).toBeInViewport();
    });

    test('click on the trash icon to move file to trash', async ({ page }) => {
      const { name } = MOCK_FILES[0];
      const li = page.locator(`li:has-text("${name}")`);

      await li.getByTitle(/#icon-ic_trash/i).click();
      await expect(li).not.toBeInViewport();
      await page.locator('li:has(img[alt="trash icon"])').click();
      await expect(page.getByText(name)).toBeInViewport();
    });
  });
});
