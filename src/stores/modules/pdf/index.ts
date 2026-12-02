import { defineStore } from 'pinia';
import { computed, reactive, ref, toRaw } from 'vue';
import { IDB_KEY } from '@/constants/idb';
import { getIdb, setIdb } from '@/utils/idb';
import { watchStoredWrites } from '@/utils/tab-sync';
import { useFolderStore } from '../folder';
import { deleteStored, filterStored, mapStored, prependStored, removeStored, updateStored } from './stored-list';
import type { MenuTab } from '@/types/menu';
import type { PDF, SignResult } from '@/types/pdf';

function createEmptyPDF(): PDF {
  return {
    PDFId: '',
    name: '',
    updateDate: 0,
    data: null,
    pages: 0,
    canvas: [],
    trashDate: 0,
    isUpdate: false,
    width: 0,
    height: 0,
  };
}

/** 交易內發現已存的版本比這次存檔所基於的版本新，或已不在清單 */
class StaleVersionError extends Error {}

const restoringIds = reactive(new Set<string>());
const replacements = new WeakMap<PDF, PDF>();

function isRestoring(id: string) {
  return restoringIds.has(id);
}

function latestOf(item: PDF): PDF {
  const next = replacements.get(item);

  return next ? latestOf(next) : item;
}

function isSameVersion(a: PDF, b: PDF) {
  return a.updateDate === b.updateDate && a.folderId === b.folderId && a.trashDate === b.trashDate;
}

function newestPerId(items: Iterable<PDF>): PDF[] {
  const newest = new Map<string, PDF>();

  for (const item of items) {
    const PDF = latestOf(toRaw(item));
    const kept = newest.get(PDF.PDFId);

    if (!kept || PDF.updateDate > kept.updateDate) newest.set(PDF.PDFId, PDF);
  }
  return [...newest.values()];
}

export const usePdfStore = defineStore('pdf', () => {
  const currentPDF = ref<PDF>(createEmptyPDF());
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

  async function getCurrentPDF() {
    const stored = await getIdb<PDF>(IDB_KEY.CURRENT_PDF);

    if (!stored) return;

    currentPDF.value = stored;

    return stored;
  }

  async function setCurrentPDF(PDF: PDF) {
    const { currentFolderId } = useFolderStore();
    const next = { ...PDF, folderId: currentFolderId ?? undefined };

    await setIdb(IDB_KEY.CURRENT_PDF, next);
    currentPDF.value = next;
  }

  async function clearCurrentPDF() {
    const empty: PDF = { ...createEmptyPDF(), folderId: undefined };

    await setIdb(IDB_KEY.CURRENT_PDF, empty);
    currentPDF.value = empty;
  }

  async function setCurrentPDFName(name: string) {
    const next = { ...currentPDF.value, name };

    await setIdb(IDB_KEY.CURRENT_PDF, next);
    currentPDF.value = next;
  }

  /** 寫入一次簽署的結果：新的 overlay 排在既有的之後（既有的不動），並更新第一頁縮圖；原始檔保留 */
  async function setCurrentPDFSignResult({ overlays, thumbnail }: SignResult, updateDate = Date.now()) {
    const signed = {
      ...currentPDF.value,
      overlays: [...(currentPDF.value.overlays ?? []), ...overlays],
      thumbnail,
      background: undefined,
      updateDate,
    };

    await setIdb(IDB_KEY.CURRENT_PDF, signed);
    currentPDF.value = signed;
  }

  async function restoreCurrentPDF(PDF: PDF) {
    currentPDF.value = PDF;
    await setIdb(IDB_KEY.CURRENT_PDF, PDF);
  }

  async function setCurrentPDFBackground(PDF: PDF, background: File | undefined) {
    if (toRaw(currentPDF.value) !== toRaw(PDF)) return;

    const next = { ...currentPDF.value, background };

    currentPDF.value = next;
    await setIdb(IDB_KEY.CURRENT_PDF, next);
  }

  async function getPDF() {
    const stored = await getIdb<PDF[]>(IDB_KEY.PDF_LIST);

    if (!stored) return;

    const unique = newestPerId(stored);

    PDFList.value = unique;

    return unique;
  }

  /**
   * 其他分頁寫入後重讀一份清單。沒變的文件沿用記憶體裡原本的物件，
   * 換了版本的記進 `replacements`，握著舊版的地方才找得到新版。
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

    const current = new Map(list.value.map(item => [item.PDFId, toRaw(item)]));

    list.value = newestPerId(stored).map(item => {
      const next = key === IDB_KEY.PDF_LIST ? sanitizeFolderId(item) : item;
      const kept = current.get(next.PDFId);

      if (!kept) return next;
      if (isSameVersion(kept, next)) return kept;

      replacements.set(kept, next);

      return next;
    });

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

    if (currentPDF.value.PDFId === PDF.PDFId) {
      const current = { ...currentPDF.value, PDFId };

      await setIdb(IDB_KEY.CURRENT_PDF, current);
      currentPDF.value = current;
    }
    await addPDF({ ...PDF, PDFId });
  }

  /**
   * 存回一份從清單開啟的文件。清單那份（以 IndexedDB 裡的為準，可能被其他分頁改過）
   * 仍是開啟時的版本（`updateDate` 不晚於 `basedOn`）才原地更新，否則以新的 id 另存，兩份都保留。
   */
  async function updatePDF(PDF: PDF, basedOn: number | undefined) {
    const previous = PDFList.value.find(item => item.PDFId === PDF.PDFId);

    if (!previous || basedOn === undefined || previous.updateDate > basedOn) return addPDFAsCopy(PDF);

    const next = { ...PDF, folderId: previous.folderId };

    PDFList.value = PDFList.value.map(item => (item === previous ? next : item));
    replacements.set(toRaw(previous), next);

    try {
      await updateStored(IDB_KEY.PDF_LIST, stored => {
        const listed = stored.find(({ PDFId }) => PDFId === next.PDFId);

        if (!listed || listed.updateDate > basedOn) throw new StaleVersionError();

        return stored.map(item => (item === listed ? { ...next, folderId: listed.folderId } : item));
      });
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

  function addArchive(PDF: PDF) {
    const latest = latestOf(toRaw(PDF));

    PDFList.value = PDFList.value.filter(({ PDFId }) => PDFId !== latest.PDFId);
    archiveList.value = [latest, ...archiveList.value.filter(({ PDFId }) => PDFId !== latest.PDFId)];
    removeStored(IDB_KEY.PDF_LIST, [latest]);

    return prependStored(IDB_KEY.ARCHIVE_LIST, [latest]);
  }

  async function batchAddArchive(documents: Set<PDF>) {
    const archived = newestPerId(documents);
    const ids = new Set(archived.map(({ PDFId }) => PDFId));

    PDFList.value = PDFList.value.filter(({ PDFId }) => !ids.has(PDFId));
    archiveList.value = [...archived.toReversed(), ...archiveList.value.filter(({ PDFId }) => !ids.has(PDFId))];

    try {
      await prependStored(IDB_KEY.ARCHIVE_LIST, archived.toReversed());
      await removeStored(IDB_KEY.PDF_LIST, archived);
    } catch (error) {
      const targets = new Set(archived.map(item => latestOf(item)));
      const returned = archiveList.value
        .map(item => toRaw(item))
        .filter(item => targets.has(item) && PDFList.value.every(({ PDFId }) => PDFId !== item.PDFId));

      const relisted = returned.map(item => sanitizeFolderId(item)).toReversed();

      archiveList.value = archiveList.value.filter(item => !returned.includes(toRaw(item)));
      PDFList.value = relisted.concat(PDFList.value);
      await Promise.allSettled([
        ...syncStored(IDB_KEY.ARCHIVE_LIST, archiveList.value, [...targets]),
        ...syncStored(IDB_KEY.PDF_LIST, PDFList.value, [...targets]),
      ]);

      throw error;
    }
  }

  /** 寫入失敗後，讓已存清單裡這幾份文件的去留與記憶體清單一致；不動其他文件 */
  function syncStored(key: string, list: readonly PDF[], documents: readonly PDF[]) {
    const ids = new Set(documents.map(({ PDFId }) => PDFId));
    const present = list.filter(({ PDFId }) => ids.has(PDFId));
    const absent = documents.filter(({ PDFId }) => present.every(item => item.PDFId !== PDFId));
    const writes: Promise<void>[] = [];

    if (present.length > 0) writes.push(prependStored(key, present));
    if (absent.length > 0) writes.push(removeStored(key, absent));

    return writes;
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

  function addTrash(PDF: PDF, type?: MenuTab) {
    const latest = latestOf(toRaw(PDF));

    const trashed = { ...latest, trashDate: Date.now() };

    if (!type || type === 'file') {
      PDFList.value = PDFList.value.filter(({ PDFId }) => PDFId !== latest.PDFId);
      removeStored(IDB_KEY.PDF_LIST, [latest]);
    }

    if (!type || type === 'archive') {
      archiveList.value = archiveList.value.filter(({ PDFId }) => PDFId !== latest.PDFId);
      removeStored(IDB_KEY.ARCHIVE_LIST, [latest]);
    }

    trashList.value = [trashed, ...trashList.value.filter(({ PDFId }) => PDFId !== latest.PDFId)];

    return prependStored(IDB_KEY.TRASH_LIST, [trashed]);
  }

  function batchAddTrash(documents: Set<PDF>, type: MenuTab) {
    const moved = newestPerId(documents);
    const trashed = moved.map(PDF => ({ ...PDF, trashDate: Date.now() }));
    const writes: Promise<void>[] = [];

    for (const PDF of trashed) {
      if (type === 'file') {
        PDFList.value = PDFList.value.filter(({ PDFId }) => PDF.PDFId !== PDFId);
      }

      if (type === 'archive') {
        archiveList.value = archiveList.value.filter(({ PDFId }) => PDF.PDFId !== PDFId);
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
    const requested = [...documents].filter(({ PDFId }) => !restoringIds.has(PDFId));
    const ids = new Set(requested.map(({ PDFId }) => PDFId));

    if (ids.size === 0) return;

    const missing = requested.filter(({ PDFId }) => PDFList.value.every(item => item.PDFId !== PDFId));
    const restoring = new Set(list.value.filter(({ PDFId }) => ids.has(PDFId)).map(item => toRaw(item)));

    for (const id of ids) restoringIds.add(id);

    try {
      if (missing.length > 0) await addPDFs(missing);

      const targets = new Set([...restoring].map(item => latestOf(item)));
      const removed = list.value.filter(item => targets.has(toRaw(item)));

      list.value = list.value.filter(item => !targets.has(toRaw(item)));

      try {
        await removeStored(key, removed);
      } catch (error) {
        const current = list.value;
        const restored = removed.filter(({ PDFId }) => current.every(item => item.PDFId !== PDFId));

        list.value = restored.concat(current);
        throw error;
      }
    } finally {
      for (const id of ids) restoringIds.delete(id);
    }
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
