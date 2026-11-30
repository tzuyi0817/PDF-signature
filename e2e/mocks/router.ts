import type { Page } from '@playwright/test';

/** 以 app 內的 router 導頁，不重新載入頁面 */
export function pushRoute(page: Page, path: string) {
  return page.evaluate(async target => {
    const app: unknown = Reflect.get(document.querySelector('#app') ?? {}, '__vue_app__');
    const router: unknown = Reflect.get(
      Reflect.get(Reflect.get(new Object(app), 'config') ?? {}, 'globalProperties') ?? {},
      '$router',
    );

    if (typeof router !== 'object' || router === null || !('push' in router)) {
      throw new Error('Vue router is not mounted');
    }
    if (typeof router.push !== 'function') throw new TypeError('Vue router is not mounted');

    await router.push(target);
  }, path);
}
