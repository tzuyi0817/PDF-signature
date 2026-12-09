import { defineStore } from 'pinia';
import { computed, ref, toRaw } from 'vue';
import { IDB_KEY } from '@/constants/idb';
import { getIdb } from '@/utils/idb';
import { watchStoredWrites } from '@/utils/tab-sync';
import { useArchive } from './archive';
import { useCurrentPDF } from './current-pdf';
import { useRestore } from './restore';
import { useTrash } from './trash';
import { loadList, sanitizeFolderId } from './utils/lists';
import { deleteStored, mapStored, moveStored, prependStored } from './utils/stored-list';
import { isRestoring, latestOf, mergeReloaded, replacements, restoringIds, StaleVersionError } from './utils/versions';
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
  const listRefs = { PDFList, archiveList, trashList };
  const { batchReductionArchive, batchReductionTrash } = useRestore(listRefs);
  const { getArchive, addArchive, batchAddArchive } = useArchive(listRefs);
  const { getTrash, addTrash, batchAddTrash, deleteTrash, batchDeleteTrash, filterTrash, trashFilesByFolderIds } =
    useTrash(listRefs);

  const hasRestoring = computed(() => restoringIds.size > 0);

  function latestVersion(PDF: PDF) {
    return latestOf(toRaw(PDF));
  }

  function documentsOf(ids: Set<string>, type: MenuTab) {
    const lists = { file: PDFList.value, archive: archiveList.value, trash: trashList.value };

    return new Set(lists[type].filter(({ PDFId }) => ids.has(PDFId)));
  }

  function getPDF() {
    return loadList(IDB_KEY.PDF_LIST, PDFList);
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

    const kept = latestOf(signed);

    removeParked(parked);
    PDFList.value = PDFList.value.filter(item => item.PDFId !== kept.PDFId || toRaw(item) === kept);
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
