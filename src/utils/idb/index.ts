import { createStore, get, promisifyRequest, set, update, type UseStore } from 'idb-keyval';
import { isProxy, isReactive, isRef, toRaw } from 'vue';
import { hasOwn, isArray, isPlainObject } from '../check-type';

let defaultStore: UseStore | undefined;

export function getIdb<T>(key: IDBValidKey, customStore?: UseStore): Promise<T | undefined> {
  return get(key, customStore);
}

export function setIdb<T>(key: IDBValidKey, value: T, customStore?: UseStore) {
  return set(key, deepToRaw(value), customStore);
}

export function updateIdb<T>(key: IDBValidKey, updater: (stored: T | undefined) => T, customStore?: UseStore) {
  return update<T>(key, stored => deepToRaw(updater(stored)), customStore);
}

/** idb-keyval 預設使用的資料庫與 object store */
function getDefaultStore() {
  defaultStore ??= createStore('keyval-store', 'keyval');

  return defaultStore;
}

/** 在同一個交易內讀出多個 key 的值，算出新值後一起寫回，新值為 `undefined` 的 key 不寫；`updater` 丟出錯誤時都不寫入 */
export function updateManyIdb<T>(
  keys: IDBValidKey[],
  updater: (stored: (T | undefined)[]) => (T | undefined)[],
  customStore: UseStore = getDefaultStore(),
) {
  return customStore(
    'readwrite',
    store =>
      new Promise<void>((resolve, reject) => {
        const values: (T | undefined)[] = [];
        let remaining = keys.length;

        const write = () => {
          try {
            const next = updater(values);

            keys.forEach((key, index) => {
              if (next[index] !== undefined) {
                store.put(deepToRaw(next[index]), key);
              }
            });
            resolve(promisifyRequest(store.transaction));
          } catch (error) {
            store.transaction.abort();
            reject(error);
          }
        };

        keys.forEach((key, index) => {
          const request = store.get(key);

          request.addEventListener('success', () => {
            values[index] = request.result;
            remaining -= 1;

            if (remaining === 0) write();
          });
          request.addEventListener('error', () => reject(request.error));
        });
      }),
  );
}

export function deepToRaw<T>(value: T): T {
  if (isArray(value)) return value.map(item => deepToRaw(item)) as T;

  if (isRef(value) || isProxy(value) || isReactive(value)) return deepToRaw(toRaw(value));

  if (isPlainObject(value)) {
    return Object.keys(value).reduce((obj, key) => {
      if (!hasOwn(value, key)) return obj;

      return ((obj[key] = deepToRaw(value[key])), obj);
    }, {} as T);
  }

  return value;
}
