import { toRaw, type Ref } from 'vue';
import { requestStoredReload } from '@/utils/tab-sync';
import { transferStored } from './stored-list';
import { latestOf, replacements } from './versions';
import type { PDF } from '@/types/pdf';

export interface ListMove {
  /** 搬移前的那份 */
  original: PDF;
  /** 放進目的清單的那份；目的清單已有另一版時是新的 id */
  moved: PDF;
}

export interface MoveList {
  key: string;
  list: Ref<PDF[]>;
  /** 回滾時文件放回這份清單前的處理 */
  relist?: (item: PDF) => PDF;
}

export interface MoveOptions {
  sources: readonly MoveList[];
  target: MoveList;
  moves: readonly ListMove[];
  /** 只從來源清單移出同一版（id 與 `updateDate` 都相同），同 id 的其他版本留著 */
  isExact?: boolean;
}

const movingTo = new WeakMap<PDF, string>();
interface PendingMove {
  move: ListMove;
  keys: readonly string[];
  target: string;
  isExact: boolean;
}

const pendingMoves = new Set<PendingMove>();

/** 把文件依序排到目的清單最前面，取代同 id 的項目；`displaced` 是被取代的那幾份 */
export function moveInto(target: readonly PDF[], moves: readonly ListMove[]) {
  const ids = new Set(moves.map(({ moved }) => moved.PDFId));

  return {
    list: [...moves.map(({ moved }) => moved).toReversed(), ...target.filter(({ PDFId }) => !ids.has(PDFId))],
    displaced: target.filter(({ PDFId }) => ids.has(PDFId)).map(item => toRaw(item)),
  };
}

/**
 * 搬移寫入失敗後回滾目的清單。只處理仍在目的清單的那幾份（寫入期間被換成新物件的也算）：
 * 移出目的清單、把被取代的項目放回原位，並以搬移前的樣子列在 `relisted`（要放回來源清單最前面的順序）。
 * 已被其他動作搬走的不動
 */
export function undoMoves(target: readonly PDF[], moves: readonly ListMove[], displaced: readonly PDF[]) {
  const current = new Map(moves.map(move => [latestOf(move.moved), move]));
  const relisted = target.flatMap(entry => {
    const item = toRaw(entry);
    const move = current.get(item);

    if (!move) return [];

    const { original } = move;

    return [item === move.moved ? original : { ...item, PDFId: original.PDFId, trashDate: original.trashDate }];
  });

  return {
    relisted: relisted.toReversed(),
    target: target.flatMap(item => {
      const move = current.get(toRaw(item));

      return move ? displaced.filter(({ PDFId }) => PDFId === move.moved.PDFId) : [item];
    }),
  };
}

function takeFrom(list: readonly PDF[], moves: readonly ListMove[], isExact: boolean) {
  const isTaken = (item: PDF) => {
    return moves.some(({ original }) => {
      return item.PDFId === original.PDFId && (!isExact || item.updateDate === original.updateDate);
    });
  };

  return {
    kept: list.filter(item => !isTaken(item)),
    takenIds: new Set(list.filter(item => isTaken(item)).map(({ PDFId }) => PDFId)),
  };
}

/** 沿 `replacements` 從 `item` 往後追得到 `target`（含 `item` 自己） */
function leadsTo(item: PDF, target: PDF): boolean {
  if (item === target) return true;

  const next = replacements.get(item);

  return next !== undefined && leadsTo(next, target);
}

/** 要搬的文件是另一次還沒寫完的搬移放進去的那份時，那次的來源清單也要移出它，那次失敗時才不會留在來源清單 */
function upstreamOf(moves: readonly ListMove[]) {
  return [...pendingMoves].flatMap(({ move, keys, isExact }) => {
    const again = moves.find(({ original }) => leadsTo(move.moved, original));

    return again ? keys.map(key => ({ key, removed: [move.original], isExact, owner: again.original.PDFId })) : [];
  });
}

/** 加上把 `matched` 裡的文件放進來源清單、還沒寫完的那幾次搬移 */
function withPendingUpstream(matched: readonly PendingMove[]): readonly PendingMove[] {
  const more = [...pendingMoves].filter(entry => {
    return !matched.includes(entry) && matched.some(({ move }) => leadsTo(entry.move.moved, move.original));
  });

  return more.length === 0 ? matched : withPendingUpstream([...matched, ...more]);
}

/** 正搬往 `targetKey` 還沒寫完、要永久刪除的那幾份的來源清單（含更早還沒寫完的搬移的來源）；刪除時一併移出，那幾次搬移失敗時才不會留在來源清單 */
export function pendingSourcesOf(targetKey: string, ids: ReadonlySet<string>) {
  const deleted = [...pendingMoves].filter(({ move, target }) => {
    return target === targetKey && ids.has(latestOf(move.moved).PDFId);
  });

  return withPendingUpstream(deleted).flatMap(({ move, keys, isExact }) => {
    return keys.map(key => ({ key, removed: [move.original], isExact }));
  });
}

/** 已存的來源清單已沒有、沒放進目的清單的那幾份，畫面上也從目的清單移出（來源清單不放回，等重讀跟上已存的） */
function dropSkipped(target: MoveList, skipped: readonly ListMove[], displaced: readonly PDF[]) {
  if (skipped.length === 0) return;

  for (const { original, moved } of skipped) {
    if (replacements.get(original) === moved) replacements.delete(original);
  }

  target.list.value = undoMoves(target.list.value, skipped, displaced).target;
}

/**
 * 把文件從來源清單搬到目的清單：記憶體先改，所有清單在同一個交易內寫入。
 * 寫入失敗時 IndexedDB 不變，記憶體只回滾仍在目的清單的那幾份，放回它們原本所在的來源清單，並重讀涉及的清單。
 * 同一份文件已有搬往同一份清單的寫入進行中時略過。回傳是否每一份都放進了目的清單（其他分頁已搬走的那幾份不放；略過的視為已放進，結果以進行中的那次為準）
 */
export async function moveDocuments({ sources, target, moves: requested, isExact = false }: MoveOptions) {
  const moves = requested.filter(({ original }) => movingTo.get(original) !== target.key);

  if (moves.length === 0) return true;

  const taken = sources.map(source => {
    const { kept, takenIds } = takeFrom(source.list.value, moves, isExact);

    source.list.value = kept;

    return takenIds;
  });
  const { list, displaced } = moveInto(target.list.value, moves);

  target.list.value = list;
  for (const { original } of moves) movingTo.set(original, target.key);

  const renamed = moves.filter(({ original, moved }) => moved.PDFId !== original.PDFId);

  for (const { original, moved } of renamed) replacements.set(original, moved);

  const sourceKeys = sources.map(({ key }) => key);
  const upstream = upstreamOf(moves);
  const pending = moves.map(move => ({ move, keys: sourceKeys, target: target.key, isExact }));

  for (const entry of pending) pendingMoves.add(entry);

  try {
    const skipped = await transferStored(sourceKeys, target.key, moves, isExact, upstream);

    dropSkipped(
      target,
      moves.filter(move => skipped.includes(move)),
      displaced,
    );

    return skipped.length === 0;
  } catch (error) {
    for (const { original, moved } of renamed) {
      if (replacements.get(original) === moved) replacements.delete(original);
    }

    const undone = undoMoves(target.list.value, moves, displaced);

    target.list.value = undone.target;

    for (const [index, source] of sources.entries()) {
      const relisted = undone.relisted
        .filter(({ PDFId }) => taken[index].has(PDFId))
        .map(item => source.relist?.(item) ?? item);

      source.list.value = [...relisted, ...source.list.value];
    }

    requestStoredReload([...sourceKeys, target.key, ...upstream.map(({ key }) => key)]);

    throw error;
  } finally {
    for (const { original } of moves) movingTo.delete(original);
    for (const entry of pending) pendingMoves.delete(entry);
  }
}
