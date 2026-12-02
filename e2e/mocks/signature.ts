import type { BrowserContext, Page } from '@playwright/test';

export const LITERAL = 'E2E signature';

/** 在文字庫預先放一筆文字簽名；要在頁面載入前呼叫 */
export function seedLiteral(target: Page | BrowserContext) {
  return target.addInitScript(text => {
    localStorage.setItem('pdf_signature_literal', JSON.stringify({ literalList: [text] }));
  }, LITERAL);
}

export function popup(page: Page, title: RegExp) {
  return page.locator('.signature-popup', { has: page.getByRole('heading', { name: title }) });
}

export async function useLiteral(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.signature-toolbar li', { hasText: /^text$/i }).click();

  const literalPopup = popup(page, /text library/i);

  await literalPopup.getByText(LITERAL).click();
  await literalPopup.getByRole('button', { name: /^use$/i }).click();
}

export async function addLiteralSignature(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await popup(page, /signature file/i)
    .getByRole('button', { name: /cancel/i })
    .click();
  await useLiteral(page);
}
