import { toRaw } from 'vue';
import { IDB_KEY } from '@/constants/idb';
import { keepingOtherVersion, loadList, sanitizeFolderId, withoutFolder, type PdfLists } from '../utils/lists';
import { moveDocuments, pendingSourcesOf } from '../utils/moves';
import { deleteStored, filterStored, mapStored } from '../utils/stored-list';
import { latestOf, newestPerId, replacements } from '../utils/versions';
import type { MenuTab } from '@/types/menu';
import type { PDF } from '@/types/pdf';

export function useTrash({ PDFList, archiveList, trashList }: PdfLists) {
  function getTrash() {
    return loadList(IDB_KEY.TRASH_LIST, trashList);
  }

  /** 沒指定來源時只移除同一版，檔案清單或封存裡同 id 的其他版本留著 */
  function addTrash(PDF: PDF, type?: MenuTab) {
    return trashDocuments([latestOf(toRaw(PDF))], type);
  }

  function batchAddTrash(documents: Set<PDF>, type: MenuTab) {
    return trashDocuments(newestPerId(documents), type);
  }

  function trashDocuments(documents: readonly PDF[], type: MenuTab | undefined) {
    const files = { key: IDB_KEY.PDF_LIST, list: PDFList, relist: sanitizeFolderId };
    const archive = { key: IDB_KEY.ARCHIVE_LIST, list: archiveList };
    const sources = { file: [files], archive: [archive], trash: [] };
    const trashDate = Date.now();

    return moveDocuments({
      sources: type ? sources[type] : [files, archive],
      target: { key: IDB_KEY.TRASH_LIST, list: trashList },
      moves: documents.map(original => ({
        original,
        moved: keepingOtherVersion({ ...original, trashDate }, trashList.value),
      })),
      isExact: !type,
    });
  }

  function deleteTrash(id?: string) {
    if (!id) return;

    return deleteFromTrash(new Set([id]));
  }

  function batchDeleteTrash(documents: Set<PDF>) {
    return deleteFromTrash(new Set([...documents].map(({ PDFId }) => PDFId)));
  }

  /** 永久刪除；丟進垃圾桶還沒寫完的那幾份，一併從那次搬移的來源清單移出 */
  function deleteFromTrash(ids: ReadonlySet<string>) {
    trashList.value = trashList.value.filter(({ PDFId }) => !ids.has(PDFId));

    return deleteStored(IDB_KEY.TRASH_LIST, ids, pendingSourcesOf(IDB_KEY.TRASH_LIST, ids));
  }

  function filterTrash() {
    const MAX_DAY = 30 * 24 * 60 * 60 * 1000;
    const now = Date.now();
    const isKept = ({ trashDate }: PDF) => !trashDate || now - trashDate < MAX_DAY;

    trashList.value = trashList.value.filter(pdf => isKept(pdf));

    return filterStored(IDB_KEY.TRASH_LIST, isKept);
  }

  /** 刪除資料夾時，將其下所有檔案移入垃圾桶，並清除封存與垃圾桶內指向已刪資料夾的 folderId */
  function trashFilesByFolderIds(folderIds: Set<string>) {
    const isInDeletedFolder = (pdf: PDF) => Boolean(pdf.folderId && folderIds.has(pdf.folderId));
    const clearFolderId = (pdf: PDF) => {
      if (!isInDeletedFolder(pdf)) return pdf;

      const next = withoutFolder(pdf);

      replacements.set(toRaw(pdf), next);

      return next;
    };
    const trashChanged = trashList.value.some(pdf => isInDeletedFolder(pdf));
    const archiveChanged = archiveList.value.some(pdf => isInDeletedFolder(pdf));

    if (trashChanged) trashList.value = trashList.value.map(pdf => clearFolderId(pdf));
    if (archiveChanged) archiveList.value = archiveList.value.map(pdf => clearFolderId(pdf));

    const trashedFiles = PDFList.value.filter(pdf => isInDeletedFolder(pdf)).map(pdf => withoutFolder(pdf));
    const clearStoredFolderId = (pdf: PDF) => (isInDeletedFolder(pdf) ? withoutFolder(pdf) : pdf);
    const updates: Promise<unknown>[] = [];

    if (trashChanged) updates.push(mapStored(IDB_KEY.TRASH_LIST, clearStoredFolderId));
    if (archiveChanged) updates.push(mapStored(IDB_KEY.ARCHIVE_LIST, clearStoredFolderId));
    if (trashedFiles.length > 0) updates.push(batchAddTrash(new Set(trashedFiles), 'file'));

    return Promise.all(updates);
  }

  return {
    getTrash,
    addTrash,
    batchAddTrash,
    deleteTrash,
    batchDeleteTrash,
    filterTrash,
    trashFilesByFolderIds,
  };
}
