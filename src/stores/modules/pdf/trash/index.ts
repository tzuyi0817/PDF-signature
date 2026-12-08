import { toRaw } from 'vue';
import { IDB_KEY } from '@/constants/idb';
import { keepingOtherVersion, loadList, withoutFolder, type PdfLists } from '../utils/lists';
import {
  deleteStored,
  filterStored,
  mapStored,
  prependStored,
  removeStored,
  removeStoredVersions,
} from '../utils/stored-list';
import { latestOf, newestPerId, replacements } from '../utils/versions';
import type { MenuTab } from '@/types/menu';
import type { PDF } from '@/types/pdf';

export function useTrash({ PDFList, archiveList, trashList }: PdfLists) {
  function getTrash() {
    return loadList(IDB_KEY.TRASH_LIST, trashList);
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
    const sourceIds = new Set(moved.map(({ PDFId }) => PDFId));
    const trashedIds = new Set(trashed.map(({ PDFId }) => PDFId));
    const writes: Promise<void>[] = [];

    if (type === 'file') PDFList.value = PDFList.value.filter(({ PDFId }) => !sourceIds.has(PDFId));
    if (type === 'archive') archiveList.value = archiveList.value.filter(({ PDFId }) => !sourceIds.has(PDFId));

    trashList.value = [...trashed.toReversed(), ...trashList.value.filter(({ PDFId }) => !trashedIds.has(PDFId))];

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
