/**
 * 依 id 對清單套用差異的函式組。每個函式都回傳新清單，不修改傳入的清單。
 *
 * 搭配 `updateIdb` 使用：對已存的清單套用這次操作的差異，而不是把整份記憶體清單寫回去。
 *
 * @param idOf 取出項目 id 的函式
 */
export function createListDelta<T>(idOf: (item: T) => string) {
  function remove(list: readonly T[], ids: ReadonlySet<string>): T[] {
    return list.filter(item => !ids.has(idOf(item)));
  }

  /** 把項目依序排在清單最前面；清單裡相同 id 的舊項目會被拿掉 */
  function prepend(list: readonly T[], items: readonly T[]): T[] {
    return [...items, ...remove(list, new Set(items.map(item => idOf(item))))];
  }

  /** 在原位置換成新的項目；清單沒有該 id 時不加入 */
  function replace(list: readonly T[], item: T): T[] {
    const id = idOf(item);

    return list.map(entry => (idOf(entry) === id ? item : entry));
  }

  function patch(list: readonly T[], ids: ReadonlySet<string>, change: (item: T) => T): T[] {
    return list.map(item => (ids.has(idOf(item)) ? change(item) : item));
  }

  return { prepend, remove, replace, patch };
}
