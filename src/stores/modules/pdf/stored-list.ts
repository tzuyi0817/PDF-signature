import { updateIdb } from '@/utils/idb';
import { trackStoredWrite } from '@/utils/tab-sync';
import type { PDF } from '@/types/pdf';

/**
 * 對 IndexedDB 裡的文件清單套用差異。
 *
 * 每個函式都在單一交易內讀出已存的清單、套用這次操作再寫回，不會把整份記憶體清單蓋回去，
 * 其他分頁期間寫入的文件因此得以保留。已存清單裡同 id 但 `updateDate` 較新的版本
 * 是其他分頁後來存下的，加入與移出都不會動到它。
 */

/** 套用一次差異；`change` 丟出錯誤時不寫入。寫入成功後會通知其他分頁 */
export function updateStored(key: string, change: (stored: PDF[]) => PDF[]) {
  return trackStoredWrite(key, () => updateIdb<PDF[]>(key, (stored = []) => change(stored)));
}

function isNewerThanAny(stored: PDF, items: ReadonlyMap<string, PDF>) {
  const item = items.get(stored.PDFId);

  return item !== undefined && stored.updateDate > item.updateDate;
}

function byId(items: readonly PDF[]) {
  return new Map(items.map(item => [item.PDFId, item]));
}

/** 把文件依序排在已存清單最前面，取代同 id 的舊版本 */
export function prependStored(key: string, items: readonly PDF[]) {
  const incoming = byId(items);

  return updateStored(key, stored => {
    const newer = new Set(stored.filter(entry => isNewerThanAny(entry, incoming)).map(({ PDFId }) => PDFId));

    return [
      ...items.filter(({ PDFId }) => !newer.has(PDFId)),
      ...stored.filter(({ PDFId }) => !incoming.has(PDFId) || newer.has(PDFId)),
    ];
  });
}

/** 把搬到別份清單的文件從已存清單移出 */
export function removeStored(key: string, items: readonly PDF[]) {
  const moved = byId(items);

  return updateStored(key, stored => {
    return stored.filter(entry => !moved.has(entry.PDFId) || isNewerThanAny(entry, moved));
  });
}

/** 寫入失敗後，讓已存清單裡這幾份文件的去留與記憶體清單一致；不動其他文件 */
export function syncStored(key: string, list: readonly PDF[], documents: readonly PDF[]) {
  const ids = new Set(documents.map(({ PDFId }) => PDFId));
  const present = list.filter(({ PDFId }) => ids.has(PDFId));
  const absent = documents.filter(({ PDFId }) => present.every(item => item.PDFId !== PDFId));
  const writes: Promise<void>[] = [];

  if (present.length > 0) writes.push(prependStored(key, present));
  if (absent.length > 0) writes.push(removeStored(key, absent));

  return writes;
}

/** 依 id 從已存清單刪除，不論版本 */
export function deleteStored(key: string, ids: ReadonlySet<string>) {
  return filterStored(key, ({ PDFId }) => !ids.has(PDFId));
}

export function filterStored(key: string, keep: (item: PDF) => boolean) {
  return updateStored(key, stored => stored.filter(item => keep(item)));
}

export function mapStored(key: string, change: (item: PDF) => PDF) {
  return updateStored(key, stored => stored.map(item => change(item)));
}
