import { toRaw } from 'vue';
import { IDB_KEY } from '@/constants/idb';
import { keepingOtherVersion, loadList, sanitizeFolderId, type PdfLists } from '../utils/lists';
import { moveDocuments } from '../utils/moves';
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

  function archiveDocuments(documents: readonly PDF[]) {
    return moveDocuments({
      sources: [{ key: IDB_KEY.PDF_LIST, list: PDFList, relist: sanitizeFolderId }],
      target: { key: IDB_KEY.ARCHIVE_LIST, list: archiveList },
      moves: documents.map(original => ({ original, moved: keepingOtherVersion(original, archiveList.value) })),
    });
  }

  return { getArchive, addArchive, batchAddArchive };
}
