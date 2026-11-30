import type { Page } from '@playwright/test';

/**
 * 攔下下一次對 `key` 的 IndexedDB 寫入，印出 `list-write-held` 後等待。
 * sessionStorage 的 `list-write` 設成 `released` 時照常寫入，設成 `failed` 時中止交易。
 */
export function holdNextListWrite(page: Page, key: string) {
  return page.evaluate(listKey => {
    const { put } = IDBObjectStore.prototype;

    IDBObjectStore.prototype.put = function (value: unknown, storeKey?: IDBValidKey) {
      if (storeKey !== listKey) return put.call(this, value, storeKey);

      IDBObjectStore.prototype.put = put;
      console.info('list-write-held');

      const spin = (request: IDBRequest) => {
        request.onsuccess = () => {
          const state = sessionStorage.getItem('list-write');

          if (state === 'released') {
            put.call(this, value, storeKey);
          } else if (state === 'failed') {
            this.transaction.abort();
          } else {
            spin(this.get('__hold'));
          }
        };
      };
      const first = this.get('__hold');

      spin(first);

      return first as unknown as IDBRequest<IDBValidKey>;
    };
  }, key);
}
