import { ref, toRaw } from 'vue';
import { IDB_KEY } from '@/constants/idb';
import { getIdb, setIdb } from '@/utils/idb';
import { useFolderStore } from '../../folder';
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

/** 正在簽署的文件，與 IndexedDB 的 CURRENT_PDF 同步 */
export function useCurrentPDF() {
  const currentPDF = ref<PDF>(createEmptyPDF());

  async function writeCurrentPDF(next: PDF) {
    await setIdb(IDB_KEY.CURRENT_PDF, next);
    currentPDF.value = next;
  }

  async function getCurrentPDF() {
    const stored = await getIdb<PDF>(IDB_KEY.CURRENT_PDF);

    if (!stored) return;

    currentPDF.value = stored;

    return stored;
  }

  function setCurrentPDF(PDF: PDF) {
    const { currentFolderId } = useFolderStore();

    return writeCurrentPDF({ ...PDF, folderId: currentFolderId ?? undefined });
  }

  function clearCurrentPDF() {
    return writeCurrentPDF({ ...createEmptyPDF(), folderId: undefined });
  }

  function setCurrentPDFName(name: string) {
    return writeCurrentPDF({ ...currentPDF.value, name });
  }

  /** 寫入一次簽署的結果：新的 overlay 排在既有的之後（既有的不動），並更新第一頁縮圖；原始檔保留 */
  function setCurrentPDFSignResult({ overlays, thumbnail }: SignResult, updateDate = Date.now()) {
    return writeCurrentPDF({
      ...currentPDF.value,
      overlays: [...(currentPDF.value.overlays ?? []), ...overlays],
      thumbnail,
      background: undefined,
      updateDate,
    });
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

  /** 正在簽署的文件另存成新的 id 時，跟著換掉 id */
  function renameCurrentPDFId(PDFId: string) {
    return writeCurrentPDF({ ...currentPDF.value, PDFId });
  }

  return {
    currentPDF,
    getCurrentPDF,
    setCurrentPDF,
    clearCurrentPDF,
    setCurrentPDFName,
    setCurrentPDFSignResult,
    restoreCurrentPDF,
    setCurrentPDFBackground,
    renameCurrentPDFId,
  };
}
