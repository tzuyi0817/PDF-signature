import { toRaw } from 'vue';
import { removeStored } from './stored-list';
import { latestOf } from './versions';
import type { PDF } from '@/types/pdf';

export interface ListMove {
  /** 搬移前的那份 */
  original: PDF;
  /** 放進目的清單的那份；目的清單已有另一版時是新的 id */
  moved: PDF;
  /** 搬移前是否在來源清單 */
  isListed: boolean;
}

export interface MovedInto {
  list: PDF[];
  /** 目的清單裡被搬進去那份取代的同 id 項目 */
  displaced: PDF[];
}

/** 把文件依序排到目的清單最前面，取代同 id 的項目 */
export function moveInto(target: readonly PDF[], moves: readonly ListMove[]): MovedInto {
  const ids = new Set(moves.map(({ moved }) => moved.PDFId));

  return {
    list: [...moves.map(({ moved }) => moved).toReversed(), ...target.filter(({ PDFId }) => !ids.has(PDFId))],
    displaced: target.filter(({ PDFId }) => ids.has(PDFId)).map(item => toRaw(item)),
  };
}

/**
 * 搬移寫入失敗後回滾記憶體清單。只處理仍在目的清單的那幾份（寫入期間被換成新物件的也算）：
 * 移出目的清單、把被取代的項目放回原位，原本在來源清單的以原本的 id 列在 `relisted`（要放回來源清單最前面的順序）。
 * 已被其他動作搬走的不動，列在 `gone`
 */
export function undoMoves(target: readonly PDF[], moves: readonly ListMove[], displaced: readonly PDF[]) {
  const current = new Map(moves.map(move => [latestOf(move.moved), move]));
  const undone = target.flatMap(item => {
    const move = current.get(toRaw(item));

    return move ? [{ item: toRaw(item), move }] : [];
  });
  const settled = new Set(undone.map(({ move }) => move));
  const relisted = undone
    .filter(({ move }) => move.isListed)
    .map(({ item, move }) => (item.PDFId === move.original.PDFId ? item : { ...item, PDFId: move.original.PDFId }))
    .toReversed();

  return {
    relisted,
    target: target.flatMap(item => {
      const move = current.get(toRaw(item));

      return move ? displaced.filter(({ PDFId }) => PDFId === move.moved.PDFId) : [item];
    }),
    gone: moves.filter(move => !settled.has(move)),
  };
}

/** 寫入失敗時已被其他動作搬走的文件，已存的來源清單還留著它；記憶體的來源清單沒有它時從已存的移出 */
export function dropStoredSources(key: string, source: readonly PDF[], gone: readonly ListMove[]) {
  const stale = gone
    .filter(({ original, isListed }) => isListed && source.every(({ PDFId }) => PDFId !== original.PDFId))
    .map(({ original }) => original);

  return stale.length > 0 ? Promise.allSettled([removeStored(key, stale)]) : undefined;
}
