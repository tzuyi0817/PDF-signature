import { defineStore } from 'pinia';
import { computed, ref, toRaw } from 'vue';
import { IDB_KEY } from '@/constants/idb';
import { getIdb } from '@/utils/idb';
import { watchStoredWrites } from '@/utils/tab-sync';
import { useFolderStore } from '../folder';
import { useCurrentPDF } from './current-pdf';
import {
  deleteStored,
  filterStored,
  mapStored,
  moveStored,
  prependStored,
  removeStored,
  removeStoredVersions,
  restoredInto,
  restoreStored,
  syncStored,
  type StoredRestore,
} from './stored-list';
import {
  isRestoring,
  latestOf,
  mergeReloaded,
  newestPerId,
  replacements,
  restoringIds,
  StaleVersionError,
} from './versions';
import type { MenuTab } from '@/types/menu';
import type { PDF } from '@/types/pdf';

const PARKED_KEYS = [IDB_KEY.ARCHIVE_LIST, IDB_KEY.TRASH_LIST];

export const usePdfStore = defineStore('pdf', () => {
  const {
    currentPDF,
    getCurrentPDF,
    setCurrentPDF,
    clearCurrentPDF,
    setCurrentPDFName,
    setCurrentPDFSignResult,
    restoreCurrentPDF,
    setCurrentPDFBackground,
    renameCurrentPDFId,
  } = useCurrentPDF();
  const PDFList = ref<PDF[]>([]);
  const archiveList = ref<PDF[]>([]);
  const trashList = ref<PDF[]>([]);

  const hasRestoring = computed(() => restoringIds.size > 0);

  function latestVersion(PDF: PDF) {
    return latestOf(toRaw(PDF));
  }

  function documentsOf(ids: Set<string>, type: MenuTab) {
    const lists = { file: PDFList.value, archive: archiveList.value, trash: trashList.value };

    return new Set(lists[type].filter(({ PDFId }) => ids.has(PDFId)));
  }

  async function getPDF() {
    const stored = await getIdb<PDF[]>(IDB_KEY.PDF_LIST);

    if (!stored) return;

    const unique = newestPerId(stored);

    PDFList.value = unique;

    return unique;
  }

  /**
   * 其他分頁寫入後重讀一份清單。
   * 檔案清單裡資料夾已不存在的文件，在記憶體中歸到根目錄（已存的資料不改）。
   *
   * @returns 讀取期間本分頁又寫入、或有還原進行中而沒有套用時為 `false`
   */
  async function reloadList(key: string) {
    const lists = new Map([
      [IDB_KEY.PDF_LIST, PDFList],
      [IDB_KEY.ARCHIVE_LIST, archiveList],
      [IDB_KEY.TRASH_LIST, trashList],
    ]);
    const list = lists.get(key);

    if (!list) return true;

    const isUnchanged = watchStoredWrites();
    const stored = (await getIdb<PDF[]>(key)) ?? [];

    if (!isUnchanged() || restoringIds.size > 0) return false;

    const normalize = key === IDB_KEY.PDF_LIST ? sanitizeFolderId : (item: PDF) => item;

    list.value = mergeReloaded(list.value, stored, normalize);

    return true;
  }

  function addPDF(PDF: PDF) {
    return addPDFs([PDF]);
  }

  async function addPDFs(PDFs: PDF[]) {
    const items = PDFs.map(PDF => sanitizeFolderId({ ...PDF }));

    const added = items.toReversed();

    PDFList.value = added.concat(PDFList.value);

    try {
      await prependStored(IDB_KEY.PDF_LIST, added);
    } catch (error) {
      PDFList.value = PDFList.value.filter(entry => !items.includes(toRaw(entry)));
      throw error;
    }
  }

  async function addPDFAsCopy(PDF: PDF) {
    const PDFId = crypto.randomUUID();

    if (currentPDF.value.PDFId === PDF.PDFId) await renameCurrentPDFId(PDFId);
    await addPDF({ ...PDF, PDFId });
  }

  /**
   * 存回一份從清單開啟的文件。清單那份（以 IndexedDB 裡的為準，可能被其他分頁改過）
   * 仍是開啟時的版本（`updateDate` 不晚於 `basedOn`）才原地更新，否則以新的 id 另存，兩份都保留。
   * 文件在簽署期間被封存或丟進垃圾桶時，同樣的條件下以原本的 id 搬回檔案清單。
   */
  async function updatePDF(PDF: PDF, basedOn: number | undefined) {
    const previous = PDFList.value.find(item => item.PDFId === PDF.PDFId);

    if (!previous) {
      const source = parkedSourceOf(PDF.PDFId, basedOn);

      if (!source || basedOn === undefined) return addPDFAsCopy(PDF);

      try {
        return await restoreSigned({ ...PDF, folderId: source.folderId }, basedOn);
      } catch (error) {
        if (error instanceof StaleVersionError) return addPDFAsCopy(PDF);

        throw error;
      }
    }

    if (basedOn === undefined || previous.updateDate > basedOn) return addPDFAsCopy(PDF);

    const next = { ...PDF, folderId: previous.folderId };
    const parked = [...archiveList.value, ...trashList.value]
      .filter(({ PDFId }) => PDFId === next.PDFId)
      .map(item => toRaw(item));

    PDFList.value = PDFList.value.map(item => (item === previous ? next : item));
    replacements.set(toRaw(previous), next);

    try {
      await moveStored(PARKED_KEYS, IDB_KEY.PDF_LIST, next, basedOn);
      removeParked(parked);
    } catch (error) {
      const current = PDFList.value.find(item => toRaw(item) === next);

      replacements.delete(toRaw(previous));

      if (current) {
        const rolledBack = { ...toRaw(previous), folderId: current.folderId };

        replacements.set(toRaw(previous), rolledBack);
        replacements.set(next, rolledBack);
        PDFList.value = PDFList.value.map(item => (item === current ? rolledBack : item));
      }

      if (error instanceof StaleVersionError) return addPDFAsCopy(PDF);

      throw error;
    }
  }

  /** 停放在封存或垃圾桶、仍是開啟時那一版、且沒有還原進行中的文件所在的清單與資料夾 */
  function parkedSourceOf(id: string, basedOn: number | undefined) {
    if (basedOn === undefined || restoringIds.has(id)) return;

    const sources = [
      { type: 'archive', list: archiveList.value },
      { type: 'trash', list: trashList.value },
    ] as const;

    for (const { type, list } of sources) {
      const parked = list.find(({ PDFId }) => PDFId === id);

      if (parked) {
        return parked.updateDate > basedOn ? undefined : { type, folderId: parked.folderId };
      }
    }
  }

  /** 以原本的 id 把簽好的文件搬回檔案清單；移出停放的清單與加入檔案清單一起寫入 */
  async function restoreSigned(PDF: PDF, basedOn: number) {
    const parked = [...archiveList.value, ...trashList.value]
      .filter(({ PDFId }) => PDFId === PDF.PDFId)
      .map(item => toRaw(item));
    const signed = sanitizeFolderId({ ...PDF });

    restoringIds.add(signed.PDFId);
    PDFList.value = [signed, ...PDFList.value];

    try {
      await moveStored(PARKED_KEYS, IDB_KEY.PDF_LIST, signed, basedOn);
    } catch (error) {
      PDFList.value = PDFList.value.filter(item => toRaw(item) !== signed);
      throw error;
    } finally {
      restoringIds.delete(signed.PDFId);
    }

    removeParked(parked);
  }

  /** 存回後，從畫面上的封存與垃圾桶移除寫入前停放的那幾份（寫入期間被換成的新物件也一併移除） */
  function removeParked(parked: readonly PDF[]) {
    const targets = new Set(parked.map(item => latestOf(item)));

    archiveList.value = archiveList.value.filter(item => !targets.has(toRaw(item)));
    trashList.value = trashList.value.filter(item => !targets.has(toRaw(item)));
  }

  function deletePDF(id: string) {
    PDFList.value = PDFList.value.filter(({ PDFId }) => id !== PDFId);

    return deleteStored(IDB_KEY.PDF_LIST, new Set([id]));
  }

  async function getArchive() {
    const stored = await getIdb<PDF[]>(IDB_KEY.ARCHIVE_LIST);

    if (!stored) return;

    const unique = newestPerId(stored);

    archiveList.value = unique;

    return unique;
  }

  /** 要搬進的清單已有同一份文件的另一版時，搬進去的那份改用新的 id，兩版都保留 */
  function keepingOtherVersion(PDF: PDF, list: readonly PDF[]): PDF {
    const other = list.find(({ PDFId }) => PDFId === PDF.PDFId);

    return other && other.updateDate !== PDF.updateDate ? { ...PDF, PDFId: crypto.randomUUID() } : PDF;
  }

  function addArchive(PDF: PDF) {
    const latest = latestOf(toRaw(PDF));
    const archived = keepingOtherVersion(latest, archiveList.value);

    PDFList.value = PDFList.value.filter(({ PDFId }) => PDFId !== latest.PDFId);
    archiveList.value = [archived, ...archiveList.value.filter(({ PDFId }) => PDFId !== archived.PDFId)];
    removeStored(IDB_KEY.PDF_LIST, [latest]);

    return prependStored(IDB_KEY.ARCHIVE_LIST, [archived]);
  }

  async function batchAddArchive(documents: Set<PDF>) {
    const archived = newestPerId(documents);
    const moved = archived.map(item => keepingOtherVersion(item, archiveList.value));
    const ids = new Set(archived.map(({ PDFId }) => PDFId));
    const movedIds = new Set(moved.map(({ PDFId }) => PDFId));

    PDFList.value = PDFList.value.filter(({ PDFId }) => !ids.has(PDFId));
    archiveList.value = [...moved.toReversed(), ...archiveList.value.filter(({ PDFId }) => !movedIds.has(PDFId))];

    try {
      await prependStored(IDB_KEY.ARCHIVE_LIST, moved.toReversed());
      await removeStored(IDB_KEY.PDF_LIST, archived);
    } catch (error) {
      const originals = new Map(moved.map((item, index) => [latestOf(item), archived[index]]));
      const returned = archiveList.value
        .map(item => toRaw(item))
        .filter(item => {
          const original = originals.get(item);

          return original !== undefined && PDFList.value.every(({ PDFId }) => PDFId !== original.PDFId);
        });

      const relisted = returned
        .map(item => {
          const original = originals.get(item);

          return sanitizeFolderId(
            original && original.PDFId !== item.PDFId ? { ...item, PDFId: original.PDFId } : item,
          );
        })
        .toReversed();

      archiveList.value = archiveList.value.filter(item => !returned.includes(toRaw(item)));
      PDFList.value = relisted.concat(PDFList.value);
      await Promise.allSettled([
        ...syncStored(IDB_KEY.ARCHIVE_LIST, archiveList.value, [...originals.keys()]),
        ...syncStored(
          IDB_KEY.PDF_LIST,
          PDFList.value,
          archived.map(item => latestOf(item)),
        ),
      ]);

      throw error;
    }
  }

  function batchReductionArchive(documents: Set<PDF>) {
    return restoreDocuments(documents, 'archive');
  }

  async function getTrash() {
    const stored = await getIdb<PDF[]>(IDB_KEY.TRASH_LIST);

    if (!stored) return;

    const unique = newestPerId(stored);

    trashList.value = unique;

    return unique;
  }

  /** 沒指定來源時只移除同一版，檔案清單或封存裡同 id 的其他版本留著 */
  function addTrash(PDF: PDF, type?: MenuTab) {
    const latest = latestOf(toRaw(PDF));
    const trashed = keepingOtherVersion({ ...latest, trashDate: Date.now() }, trashList.value);
    const isMoved = ({ PDFId, updateDate }: PDF) =>
      PDFId === latest.PDFId && (type !== undefined || updateDate === latest.updateDate);
    const remove = type ? removeStored : removeStoredVersions;

    if (!type || type === 'file') {
      PDFList.value = PDFList.value.filter(item => !isMoved(item));
      remove(IDB_KEY.PDF_LIST, [latest]);
    }

    if (!type || type === 'archive') {
      archiveList.value = archiveList.value.filter(item => !isMoved(item));
      remove(IDB_KEY.ARCHIVE_LIST, [latest]);
    }

    trashList.value = [trashed, ...trashList.value.filter(({ PDFId }) => PDFId !== trashed.PDFId)];

    return prependStored(IDB_KEY.TRASH_LIST, [trashed]);
  }

  function batchAddTrash(documents: Set<PDF>, type: MenuTab) {
    const moved = newestPerId(documents);
    const trashed = moved.map(PDF => keepingOtherVersion({ ...PDF, trashDate: Date.now() }, trashList.value));
    const writes: Promise<void>[] = [];

    for (const [index, PDF] of trashed.entries()) {
      const { PDFId: sourceId } = moved[index];

      if (type === 'file') {
        PDFList.value = PDFList.value.filter(({ PDFId }) => sourceId !== PDFId);
      }

      if (type === 'archive') {
        archiveList.value = archiveList.value.filter(({ PDFId }) => sourceId !== PDFId);
      }

      trashList.value = [PDF, ...trashList.value.filter(({ PDFId }) => PDFId !== PDF.PDFId)];
    }

    if (type === 'file') writes.push(removeStored(IDB_KEY.PDF_LIST, moved));
    if (type === 'archive') writes.push(removeStored(IDB_KEY.ARCHIVE_LIST, moved));

    return Promise.all([...writes, prependStored(IDB_KEY.TRASH_LIST, trashed.toReversed())]);
  }

  function deleteTrash(id?: string) {
    if (!id) return;

    trashList.value = trashList.value.filter(({ PDFId }) => id !== PDFId);

    return deleteStored(IDB_KEY.TRASH_LIST, new Set([id]));
  }

  function batchDeleteTrash(documents: Set<PDF>) {
    const ids = new Set([...documents].map(({ PDFId }) => PDFId));

    trashList.value = trashList.value.filter(({ PDFId }) => !ids.has(PDFId));

    return deleteStored(IDB_KEY.TRASH_LIST, ids);
  }

  function batchReductionTrash(documents: Set<PDF>) {
    return restoreDocuments(documents, 'trash');
  }

  async function restoreDocuments(documents: Set<PDF>, source: 'archive' | 'trash') {
    const list = source === 'archive' ? archiveList : trashList;
    const key = source === 'archive' ? IDB_KEY.ARCHIVE_LIST : IDB_KEY.TRASH_LIST;
    const requested = [...documents].map(item => latestOf(toRaw(item))).filter(({ PDFId }) => !restoringIds.has(PDFId));
    const ids = new Set(requested.map(({ PDFId }) => PDFId));

    if (ids.size === 0) return;

    const restores = requested
      .map(parked => {
        const restored = sanitizeFolderId({ ...parked });

        return { parked, restored, copy: { ...restored, PDFId: crypto.randomUUID() } };
      })
      .toReversed();
    const expected = restores.map(restore => restoredInto(PDFList.value, restore));
    const added = expected.flatMap(item => (item ? [item] : []));
    const restoring = new Set(list.value.filter(({ PDFId }) => ids.has(PDFId)).map(item => toRaw(item)));

    for (const id of ids) restoringIds.add(id);

    PDFList.value = [...added, ...PDFList.value];

    try {
      const actual = await restoreStored(key, IDB_KEY.PDF_LIST, restores);

      followStored(restores, expected, actual);
    } catch (error) {
      PDFList.value = PDFList.value.filter(entry => !added.includes(toRaw(entry)));
      throw error;
    } finally {
      for (const id of ids) restoringIds.delete(id);
    }

    const targets = new Set([...restoring].map(item => latestOf(item)));

    list.value = list.value.filter(item => !targets.has(toRaw(item)));
  }

  /**
   * 還原時記憶體依畫面上的檔案清單先放進去，交易依已存清單決定；兩者不同（其他分頁改過）時讓畫面跟上已存的結果。
   * 已存清單已有同一版時，先放進去的那份就代表它，留著
   */
  function followStored(
    restores: readonly StoredRestore[],
    expected: readonly (PDF | undefined)[],
    actual: readonly (PDF | undefined)[],
  ) {
    const changed = restores.flatMap((restore, index) => {
      const [shown, stored] = [expected[index], actual[index]];
      const isKept = stored === undefined && shown === restore.restored;

      return shown === stored || isKept ? [] : [{ shown, stored }];
    });

    if (changed.length === 0) return;

    const dropped = new Set(changed.flatMap(({ shown }) => (shown ? [shown] : [])));
    const added = changed.flatMap(({ stored }) => (stored ? [stored] : []));
    const ids = new Set(added.map(({ PDFId }) => PDFId));
    const isOutdated = (entry: PDF) => dropped.has(toRaw(entry)) || ids.has(entry.PDFId);

    PDFList.value = [...added, ...PDFList.value.filter(entry => !isOutdated(entry))];
  }

  function filterTrash() {
    const MAX_DAY = 30 * 24 * 60 * 60 * 1000;
    const now = Date.now();
    const isKept = ({ trashDate }: PDF) => !trashDate || now - trashDate < MAX_DAY;

    trashList.value = trashList.value.filter(pdf => isKept(pdf));

    return filterStored(IDB_KEY.TRASH_LIST, isKept);
  }

  /** 檔案原資料夾已不存在時，還原至根目錄 */
  function sanitizeFolderId(pdf: PDF): PDF {
    const folderStore = useFolderStore();

    if (pdf.folderId && !folderStore.getFolderById(pdf.folderId)) {
      return { ...pdf, folderId: undefined };
    }

    return pdf;
  }

  /** 將檔案移動到指定資料夾 */
  function moveFilesToFolder(pdfIds: Set<string>, folderId: string | null) {
    const targetFolderId = folderId ?? undefined;
    const previous = new Map<PDF, string | undefined>();

    for (const pdf of PDFList.value) {
      if (pdfIds.has(pdf.PDFId)) {
        previous.set(pdf, pdf.folderId);
        pdf.folderId = targetFolderId;
      }
    }

    const moving = mapStored(IDB_KEY.PDF_LIST, pdf => {
      return pdfIds.has(pdf.PDFId) ? { ...pdf, folderId: targetFolderId } : pdf;
    });

    return moving.catch((error: unknown) => {
      for (const [pdf, original] of previous) {
        if (pdf.folderId === targetFolderId) pdf.folderId = original;
      }

      throw error;
    });
  }

  /** 刪除資料夾時，將其下所有檔案移入垃圾桶，並清除封存與垃圾桶內指向已刪資料夾的 folderId */
  function trashFilesByFolderIds(folderIds: Set<string>) {
    const isInDeletedFolder = (pdf: PDF) => Boolean(pdf.folderId && folderIds.has(pdf.folderId));
    const clearFolderId = (pdf: PDF) => {
      if (!isInDeletedFolder(pdf)) return pdf;

      const next = { ...pdf, folderId: undefined };

      replacements.set(toRaw(pdf), next);

      return next;
    };
    const trashChanged = trashList.value.some(pdf => isInDeletedFolder(pdf));
    const archiveChanged = archiveList.value.some(pdf => isInDeletedFolder(pdf));

    if (trashChanged) trashList.value = trashList.value.map(pdf => clearFolderId(pdf));
    if (archiveChanged) archiveList.value = archiveList.value.map(pdf => clearFolderId(pdf));

    const trashedFiles = PDFList.value
      .filter(pdf => isInDeletedFolder(pdf))
      .map(pdf => ({
        ...pdf,
        folderId: undefined,
      }));

    const clearStoredFolderId = (pdf: PDF) => (isInDeletedFolder(pdf) ? { ...pdf, folderId: undefined } : pdf);
    const updates: Promise<unknown>[] = [];

    if (trashChanged) updates.push(mapStored(IDB_KEY.TRASH_LIST, clearStoredFolderId));
    if (archiveChanged) updates.push(mapStored(IDB_KEY.ARCHIVE_LIST, clearStoredFolderId));
    if (trashedFiles.length > 0) updates.push(batchAddTrash(new Set(trashedFiles), 'file'));

    return Promise.all(updates);
  }

  return {
    currentPDF,
    PDFList,
    archiveList,
    trashList,
    isRestoring,
    hasRestoring,
    latestVersion,
    documentsOf,
    getCurrentPDF,
    setCurrentPDF,
    clearCurrentPDF,
    setCurrentPDFName,
    setCurrentPDFSignResult,
    restoreCurrentPDF,
    setCurrentPDFBackground,
    getPDF,
    reloadList,
    addPDF,
    updatePDF,
    deletePDF,
    getArchive,
    addArchive,
    batchAddArchive,
    batchReductionArchive,
    getTrash,
    addTrash,
    batchAddTrash,
    deleteTrash,
    batchDeleteTrash,
    batchReductionTrash,
    filterTrash,
    moveFilesToFolder,
    trashFilesByFolderIds,
  };
});
