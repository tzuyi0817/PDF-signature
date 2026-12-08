import { toRaw } from 'vue';
import { IDB_KEY } from '@/constants/idb';
import { keepingOtherVersion, loadList, sanitizeFolderId, type PdfLists } from '../utils/lists';
import { dropStoredSources, moveInto, undoMoves } from '../utils/moves';
import { transferStored } from '../utils/stored-list';
import { latestOf, newestPerId } from '../utils/versions';
import type { PDF } from '@/types/pdf';

export function useArchive({ PDFList, archiveList }: PdfLists) {
  function getArchive() {
    return loadList(IDB_KEY.ARCHIVE_LIST, archiveList);
  }

  function addArchive(PDF: PDF) {
    return archiveDocuments([latestOf(toRaw(PDF))]);
  }

  function batchAddArchive(documents: Set<PDF>) {
    return archiveDocuments(newestPerId(documents));
  }

  /** 移出檔案清單與放進封存在同一個交易內寫入；失敗時只回滾記憶體裡仍在封存的那幾份 */
  async function archiveDocuments(documents: readonly PDF[]) {
    const pending = documents.filter(PDF => archiveList.value.every(item => toRaw(item) !== PDF));
    const ids = new Set(pending.map(({ PDFId }) => PDFId));
    const moves = pending.map(original => ({
      original,
      moved: keepingOtherVersion(original, archiveList.value),
      isListed: PDFList.value.some(({ PDFId }) => PDFId === original.PDFId),
    }));
    const { list, displaced } = moveInto(archiveList.value, moves);

    if (moves.length === 0) return;

    PDFList.value = PDFList.value.filter(({ PDFId }) => !ids.has(PDFId));
    archiveList.value = list;

    try {
      await transferStored(
        IDB_KEY.PDF_LIST,
        IDB_KEY.ARCHIVE_LIST,
        pending,
        moves.map(({ moved }) => moved).toReversed(),
      );
    } catch (error) {
      const undone = undoMoves(archiveList.value, moves, displaced);

      PDFList.value = [...undone.relisted.map(item => sanitizeFolderId(item)), ...PDFList.value];
      archiveList.value = undone.target;
      await dropStoredSources(IDB_KEY.PDF_LIST, PDFList.value, undone.gone);

      throw error;
    }
  }

  return { getArchive, addArchive, batchAddArchive };
}
