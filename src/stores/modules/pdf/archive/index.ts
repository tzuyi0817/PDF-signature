import { toRaw } from 'vue';
import { IDB_KEY } from '@/constants/idb';
import { keepingOtherVersion, loadList, sanitizeFolderId, type PdfLists } from '../utils/lists';
import { prependStored, removeStored, syncStored } from '../utils/stored-list';
import { latestOf, newestPerId } from '../utils/versions';
import type { PDF } from '@/types/pdf';

export function useArchive({ PDFList, archiveList }: PdfLists) {
  function getArchive() {
    return loadList(IDB_KEY.ARCHIVE_LIST, archiveList);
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

  return { getArchive, addArchive, batchAddArchive };
}
