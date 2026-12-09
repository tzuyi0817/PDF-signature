import { toRaw } from 'vue';
import { IDB_KEY } from '@/constants/idb';
import { sanitizeFolderId, type PdfLists } from '../utils/lists';
import { restoredInto, restoreStored, type StoredRestore } from '../utils/stored-list';
import { latestOf, restoringIds } from '../utils/versions';
import type { PDF } from '@/types/pdf';

export function useRestore({ PDFList, archiveList, trashList }: PdfLists) {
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

  function batchReductionArchive(documents: Set<PDF>) {
    return restoreDocuments(documents, 'archive');
  }

  function batchReductionTrash(documents: Set<PDF>) {
    return restoreDocuments(documents, 'trash');
  }

  return { batchReductionArchive, batchReductionTrash };
}
