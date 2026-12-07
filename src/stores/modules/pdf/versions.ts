import { reactive, toRaw } from 'vue';
import type { PDF } from '@/types/pdf';

/** 交易內發現已存的版本比這次存檔所基於的版本新，或已不在清單 */
export class StaleVersionError extends Error {}

export const restoringIds = reactive(new Set<string>());
export const replacements = new WeakMap<PDF, PDF>();

export function isRestoring(id: string) {
  return restoringIds.has(id);
}

export function latestOf(item: PDF): PDF {
  const next = replacements.get(item);

  return next ? latestOf(next) : item;
}

function isSameVersion(a: PDF, b: PDF) {
  return a.updateDate === b.updateDate && a.folderId === b.folderId && a.trashDate === b.trashDate;
}

export function newestPerId(items: Iterable<PDF>): PDF[] {
  const newest = new Map<string, PDF>();

  for (const item of items) {
    const PDF = latestOf(toRaw(item));
    const kept = newest.get(PDF.PDFId);

    if (!kept || PDF.updateDate > kept.updateDate) newest.set(PDF.PDFId, PDF);
  }
  return [...newest.values()];
}

/**
 * 以重讀到的已存清單取代記憶體清單。沒變的文件沿用記憶體裡原本的物件，
 * 換了版本的記進 `replacements`，握著舊版的地方才找得到新版。
 */
export function mergeReloaded(current: readonly PDF[], stored: readonly PDF[], normalize: (item: PDF) => PDF) {
  const kept = new Map(current.map(item => [item.PDFId, toRaw(item)]));

  return newestPerId(stored).map(item => {
    const next = normalize(item);
    const previous = kept.get(next.PDFId);

    if (!previous) return next;
    if (isSameVersion(previous, next)) return previous;

    replacements.set(previous, next);

    return next;
  });
}
