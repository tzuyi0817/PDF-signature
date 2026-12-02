import { defineStore } from 'pinia';
import { computed, reactive, ref, toRaw, type Ref } from 'vue';
import { IDB_KEY } from '@/constants/idb';
import { getIdb, setIdb, updateIdb } from '@/utils/idb';
import { createListDelta } from '@/utils/list-delta';
import { useFolderStore } from '../folder';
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

const listDelta = createListDelta<PDF>(({ PDFId }) => PDFId);
const restoringIds = reactive(new Set<string>());
const replacements = new WeakMap<PDF, PDF>();

function isRestoring(id: string) {
  return restoringIds.has(id);
}

function latestOf(item: PDF): PDF {
  const next = replacements.get(item);

  return next ? latestOf(next) : item;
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

  function addPDF(PDF: PDF) {
    return addPDFs([PDF]);
  }

  async function addPDFs(PDFs: PDF[]) {
    const items = PDFs.map(PDF => sanitizeFolderId({ ...PDF }));

    const added = items.toReversed();

    PDFList.value = added.concat(PDFList.value);

    try {
      await updateIdb<PDF[]>(IDB_KEY.PDF_LIST, (stored = []) => listDelta.prepend(stored, added));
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
      await updateIdb<PDF[]>(IDB_KEY.PDF_LIST, (stored = []) => {
        const listed = stored.find(({ PDFId }) => PDFId === next.PDFId);

        if (!listed || listed.updateDate > basedOn) throw new StaleVersionError();

        return listDelta.replace(stored, { ...next, folderId: listed.folderId });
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

    return updateIdb<PDF[]>(IDB_KEY.PDF_LIST, (stored = []) => listDelta.remove(stored, new Set([id])));
  }

  function updatePDFIdb() {
    return setIdb(IDB_KEY.PDF_LIST, PDFList.value);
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

    deletePDF(latest.PDFId);
    archiveList.value = [latest, ...archiveList.value.filter(({ PDFId }) => PDFId !== latest.PDFId)];

    return updateArchiveIdb();
  }

  async function batchAddArchive(documents: Set<PDF>) {
    const archived = newestPerId(documents);
    const ids = new Set(archived.map(({ PDFId }) => PDFId));

    PDFList.value = PDFList.value.filter(({ PDFId }) => !ids.has(PDFId));
    archiveList.value = [...archived.toReversed(), ...archiveList.value.filter(({ PDFId }) => !ids.has(PDFId))];

    try {
      await updateArchiveIdb();
      await updatePDFIdb();
    } catch (error) {
      const targets = new Set(archived.map(item => latestOf(item)));
      const returned = archiveList.value
        .map(item => toRaw(item))
        .filter(item => targets.has(item) && PDFList.value.every(({ PDFId }) => PDFId !== item.PDFId));

      archiveList.value = archiveList.value.filter(item => !returned.includes(toRaw(item)));
      PDFList.value = returned
        .map(item => sanitizeFolderId(item))
        .toReversed()
        .concat(PDFList.value);
      await Promise.allSettled([updateArchiveIdb(), updatePDFIdb()]);

      throw error;
    }
  }

  function deleteArchive(id: string) {
    archiveList.value = archiveList.value.filter(({ PDFId }) => id !== PDFId);

    return updateArchiveIdb();
  }

  function batchReductionArchive(documents: Set<PDF>) {
    return restoreDocuments(documents, archiveList, updateArchiveIdb);
  }

  function updateArchiveIdb() {
    return setIdb(IDB_KEY.ARCHIVE_LIST, archiveList.value);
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

    if (!type || type === 'file') deletePDF(latest.PDFId);
    if (!type || type === 'archive') deleteArchive(latest.PDFId);

    trashList.value = [
      { ...latest, trashDate: Date.now() },
      ...trashList.value.filter(({ PDFId }) => PDFId !== latest.PDFId),
    ];

    return updateTrashIdb();
  }

  function batchAddTrash(documents: Set<PDF>, type: MenuTab) {
    for (const PDF of newestPerId(documents)) {
      if (type === 'file') {
        PDFList.value = PDFList.value.filter(({ PDFId }) => PDF.PDFId !== PDFId);
      }

      if (type === 'archive') {
        archiveList.value = archiveList.value.filter(({ PDFId }) => PDF.PDFId !== PDFId);
      }

      trashList.value = [
        { ...PDF, trashDate: Date.now() },
        ...trashList.value.filter(({ PDFId }) => PDFId !== PDF.PDFId),
      ];
    }

    return Promise.all([updatePDFIdb(), updateArchiveIdb(), updateTrashIdb()]);
  }

  function deleteTrash(id?: string) {
    if (!id) return;

    trashList.value = trashList.value.filter(({ PDFId }) => id !== PDFId);

    return updateTrashIdb();
  }

  function batchDeleteTrash(documents: Set<PDF>) {
    for (const PDF of documents) {
      trashList.value = trashList.value.filter(({ PDFId }) => PDF.PDFId !== PDFId);
    }

    return updateTrashIdb();
  }

  function batchReductionTrash(documents: Set<PDF>) {
    return restoreDocuments(documents, trashList, updateTrashIdb);
  }

  async function restoreDocuments(documents: Set<PDF>, list: Ref<PDF[]>, persist: () => Promise<void>) {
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
        await persist();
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

    trashList.value = trashList.value.filter(({ trashDate }) => {
      if (!trashDate) return true;
      return now - trashDate < MAX_DAY;
    });

    return updateTrashIdb();
  }

  function updateTrashIdb() {
    return setIdb(IDB_KEY.TRASH_LIST, trashList.value);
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

    const moving = updateIdb<PDF[]>(IDB_KEY.PDF_LIST, (stored = []) => {
      return listDelta.patch(stored, pdfIds, pdf => ({ ...pdf, folderId: targetFolderId }));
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

    // batchAddTrash 會一併寫入三份清單的 IDB，涵蓋上方的 folderId 清理
    if (trashedFiles.length > 0) return batchAddTrash(new Set(trashedFiles), 'file');

    const updates: Promise<unknown>[] = [];

    if (trashChanged) updates.push(updateTrashIdb());
    if (archiveChanged) updates.push(updateArchiveIdb());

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
