import { IDB_KEY } from '@/constants/idb';
import { updateIdb, updateManyIdb } from '@/utils/idb';
import { trackStoredWrite } from '@/utils/tab-sync';
import { StaleVersionError } from './versions';
import type { PDF } from '@/types/pdf';

export interface StoredRestore {
  /** 要從停放的清單移出的那份 */
  parked: PDF;
  /** `toKey` 清單沒有同 id 時放進去的那份 */
  restored: PDF;
  /** `toKey` 清單有同 id 的另一版時改放的那份（新的 id） */
  copy: PDF;
}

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

function prepended(stored: readonly PDF[], items: readonly PDF[]) {
  const incoming = byId(items);
  const newer = new Set(stored.filter(entry => isNewerThanAny(entry, incoming)).map(({ PDFId }) => PDFId));

  return [
    ...items.filter(({ PDFId }) => !newer.has(PDFId)),
    ...stored.filter(({ PDFId }) => !incoming.has(PDFId) || newer.has(PDFId)),
  ];
}

function without(stored: readonly PDF[], items: readonly PDF[]) {
  const moved = byId(items);

  return stored.filter(entry => !moved.has(entry.PDFId) || isNewerThanAny(entry, moved));
}

/** 把文件依序排在已存清單最前面，取代同 id 的舊版本 */
export function prependStored(key: string, items: readonly PDF[]) {
  return updateStored(key, stored => prepended(stored, items));
}

function withoutVersions(stored: readonly PDF[], items: readonly PDF[]) {
  const isMoved = (entry: PDF) => {
    return items.some(({ PDFId, updateDate }) => entry.PDFId === PDFId && entry.updateDate === updateDate);
  };

  return stored.filter(entry => !isMoved(entry));
}

export interface StoredRemoval {
  key: string;
  removed: readonly PDF[];
  isExact: boolean;
  /** 找到 `removed` 時算作還在來源清單的那份文件的 id；沒給時是 `removed` 自己的 id */
  owner?: string;
}

export interface StoredMove {
  original: PDF;
  moved: PDF;
}

const LIST_KEYS = [IDB_KEY.PDF_LIST, IDB_KEY.ARCHIVE_LIST, IDB_KEY.TRASH_LIST];

function hasId(list: readonly PDF[], id: string) {
  return list.some(({ PDFId }) => PDFId === id);
}

/** 已存的來源清單裡找得到的文件 id（`upstream` 找到的算在 `owner` 那份） */
function listedIds(removals: readonly StoredRemoval[], listOf: (key: string) => readonly PDF[]) {
  return new Set(
    removals.flatMap(({ key, removed, owner }) => {
      const list = listOf(key);

      return removed.filter(item => hasId(list, item.PDFId)).map(item => owner ?? item.PDFId);
    }),
  );
}

function removeAll(list: PDF[], removals: readonly StoredRemoval[]) {
  return removals.reduce((rest, { removed, isExact }) => {
    return (isExact ? withoutVersions : without)(rest, removed);
  }, list);
}

/**
 * 把每份 `original` 從 `fromKeys` 的清單移出、`moved` 依序排到 `toKey` 清單最前面，所有清單在同一個交易內寫入。
 * `isExact` 時只移出同一版（id 與 `updateDate` 都相同），同 id 的其他版本留著；`upstream` 一併在同一個交易內移出。
 * 已存的來源清單（含 `upstream`）都沒有、卻已在其他清單的那份（其他分頁搬走了）不放進 `toKey`，回傳這幾份
 */
export async function transferStored(
  fromKeys: readonly string[],
  toKey: string,
  moves: readonly StoredMove[],
  isExact = false,
  upstream: readonly StoredRemoval[] = [],
) {
  const removed = moves.map(({ original }) => original);
  const removals: StoredRemoval[] = [
    ...fromKeys.map(key => ({ key, removed, isExact })),
    ...upstream.filter(({ key }) => key !== toKey),
  ];
  const sourceKeys = [...new Set(removals.map(({ key }) => key))];
  const otherKeys = LIST_KEYS.filter(key => key !== toKey && !sourceKeys.includes(key));
  const keys = [...sourceKeys, toKey];
  let skipped: StoredMove[] = [];

  const write = () => {
    return updateManyIdb<PDF[]>([...keys, ...otherKeys], stored => {
      const lists = stored.map(list => list ?? []);
      const listOf = (key: string) => lists[sourceKeys.indexOf(key)] ?? [];
      const others = lists.slice(keys.length);
      const listed = listedIds(removals, listOf);
      const isGone = ({ original }: StoredMove) => {
        return !listed.has(original.PDFId) && others.some(list => hasId(list, original.PDFId));
      };

      skipped = moves.filter(move => isGone(move));

      const added = moves.filter(move => !skipped.includes(move)).map(({ moved }) => moved);
      const sources = sourceKeys.map(key =>
        removeAll(
          listOf(key),
          removals.filter(removal => removal.key === key),
        ),
      );

      return [...sources, prepended(lists[keys.length - 1], added.toReversed()), ...otherKeys.map(() => undefined)];
    });
  };

  await trackStoredWrites(keys, write);

  return skipped;
}

/** 寫入多份清單的同一個交易，每份清單都計入本分頁的寫入，成功後通知其他分頁 */
function trackStoredWrites(keys: readonly string[], write: () => Promise<void>) {
  return keys.reduceRight<() => Promise<void>>((next, key) => () => trackStoredWrite(key, next), write)();
}

/**
 * 把存回的文件放進 `toKey` 的清單，並從 `fromKeys` 的清單移出同 id 那份，所有清單在同一個交易內寫入。
 * `toKey` 已有同 id 時原位取代，否則排到最前面；資料夾沿用已存那份的。
 * 同 id 那份已不在任何清單、或有比 `basedOn` 新的版本（其他分頁存過）時丟出 `StaleVersionError`，都不寫入
 */
export function moveStored(fromKeys: readonly string[], toKey: string, item: PDF, basedOn: number) {
  const keys = [...fromKeys, toKey];
  const isSame = ({ PDFId }: PDF) => PDFId === item.PDFId;

  const write = () => {
    return updateManyIdb<PDF[]>(keys, stored => {
      const lists = stored.map(list => list ?? []);
      const found = lists.flatMap(list => list.filter(isSame));
      const to = lists.at(-1) ?? [];
      const listed = to.find(isSame);
      const [kept] = listed ? [listed] : found;

      if (!kept || found.some(({ updateDate }) => updateDate > basedOn)) throw new StaleVersionError();

      const moved = { ...item, folderId: kept.folderId };
      const from = lists
        .slice(0, -1)
        .map(list => (list.some(isSame) ? list.filter(entry => !isSame(entry)) : undefined));

      return [...from, listed ? to.map(entry => (entry === listed ? moved : entry)) : [moved, ...to]];
    });
  };

  return keys.reduceRight<() => Promise<void>>((next, key) => () => trackStoredWrite(key, next), write)();
}

/** 依 `toKey` 清單決定放進去的那份：沒有同 id 放原 id，同一版不放，另一版放新 id 的那份 */
export function restoredInto(list: readonly PDF[], { parked, restored, copy }: StoredRestore) {
  const listed = list.find(({ PDFId }) => PDFId === parked.PDFId);

  if (!listed) return restored;

  return listed.updateDate === parked.updateDate ? undefined : copy;
}

/**
 * 把停放的文件還原到 `toKey` 的清單，移出與放進在同一個交易內寫入；`restores` 依要排在最前面的順序傳入。
 * 放進去的那份依交易內讀到的 `toKey` 清單決定（見 `restoredInto`），回傳每一筆實際放進去的那份。
 * 停放那份已不在已存清單、或已存的是較新的版本時丟出 `StaleVersionError`，都不寫入
 */
export async function restoreStored(fromKey: string, toKey: string, restores: readonly StoredRestore[]) {
  const ids = new Set(restores.map(({ parked }) => parked.PDFId));
  let decided: (PDF | undefined)[] = [];

  const write = () => {
    return updateManyIdb<PDF[]>([fromKey, toKey], ([from = [], to = []]) => {
      const isParked = ({ parked }: StoredRestore) => {
        const versions = from.filter(({ PDFId }) => PDFId === parked.PDFId).map(({ updateDate }) => updateDate);

        return versions.includes(parked.updateDate) && Math.max(...versions) === parked.updateDate;
      };

      if (!restores.every(isParked)) throw new StaleVersionError();

      decided = restores.map(restore => restoredInto(to, restore));

      const added = decided.flatMap(item => (item ? [item] : []));

      return [from.filter(({ PDFId }) => !ids.has(PDFId)), [...added, ...to]];
    });
  };

  await trackStoredWrite(fromKey, () => trackStoredWrite(toKey, write));

  return decided;
}

/** 把搬到別份清單的文件從已存清單移出 */
export function removeStored(key: string, items: readonly PDF[]) {
  return updateStored(key, stored => without(stored, items));
}

/** 依 id 從已存清單刪除，不論版本；`upstream` 在同一個交易內一併移出 */
export function deleteStored(key: string, ids: ReadonlySet<string>, upstream: readonly StoredRemoval[] = []) {
  const sourceKeys = [...new Set(upstream.map(removal => removal.key))].filter(source => source !== key);
  const keys = [key, ...sourceKeys];

  return trackStoredWrites(keys, () => {
    return updateManyIdb<PDF[]>(keys, stored => {
      const [list = [], ...sources] = stored;

      return [
        list.filter(({ PDFId }) => !ids.has(PDFId)),
        ...sourceKeys.map((source, index) => {
          return removeAll(
            sources[index] ?? [],
            upstream.filter(removal => removal.key === source),
          );
        }),
      ];
    });
  });
}

export function filterStored(key: string, keep: (item: PDF) => boolean) {
  return updateStored(key, stored => stored.filter(item => keep(item)));
}

export function mapStored(key: string, change: (item: PDF) => PDF) {
  return updateStored(key, stored => stored.map(item => change(item)));
}
