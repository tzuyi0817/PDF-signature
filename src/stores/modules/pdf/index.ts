import { defineStore } from 'pinia';
import { reactive, toRaw } from 'vue';
import { IDB_KEY } from '@/constants/idb';
import { getIdb, setIdb } from '@/utils/idb';
import { useFolderStore } from '../folder';
import type { MenuTab } from '@/types/menu';
import type { PDF, SignResult } from '@/types/pdf';

export interface PDFStore {
  currentPDF: PDF;
  PDFList: PDF[];
  archiveList: PDF[];
  trashList: PDF[];
}

const defaultState: PDFStore = {
  currentPDF: {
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
  },
  PDFList: [],
  archiveList: [],
  trashList: [],
};

const restoringIds = reactive(new Set<string>());
const replacements = new WeakMap<PDF, PDF>();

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

export const usePdfStore = defineStore('pdf', {
  state: (): PDFStore => ({ ...defaultState, PDFList: [], archiveList: [], trashList: [] }),
  getters: {
    isRestoring: () => (id: string) => restoringIds.has(id),
    hasRestoring: () => restoringIds.size > 0,
    latestVersion: () => (PDF: PDF) => latestOf(toRaw(PDF)),
    documentsOf: state => (ids: Set<string>, type: MenuTab) => {
      const lists = { file: state.PDFList, archive: state.archiveList, trash: state.trashList };

      return new Set(lists[type].filter(({ PDFId }) => ids.has(PDFId)));
    },
  },
  actions: {
    async getCurrentPDF() {
      const currentPDF = await getIdb<PDF>(IDB_KEY.CURRENT_PDF);

      if (!currentPDF) return;

      this.currentPDF = currentPDF;

      return currentPDF;
    },
    async setCurrentPDF(PDF: PDF) {
      const { currentFolderId } = useFolderStore();
      const next = { ...PDF, folderId: currentFolderId ?? undefined };

      await setIdb(IDB_KEY.CURRENT_PDF, next);
      this.currentPDF = next;
    },
    async clearCurrentPDF() {
      const empty: PDF = {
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
        folderId: undefined,
      };

      await setIdb(IDB_KEY.CURRENT_PDF, empty);
      this.currentPDF = empty;
    },
    async setCurrentPDFName(name: string) {
      const next = { ...this.currentPDF, name };

      await setIdb(IDB_KEY.CURRENT_PDF, next);
      this.currentPDF = next;
    },
    /** 寫入一次簽署的結果：新的 overlay 排在既有的之後（既有的不動），並更新第一頁縮圖；原始檔保留 */
    async setCurrentPDFSignResult({ overlays, thumbnail }: SignResult, updateDate = Date.now()) {
      const signed = {
        ...this.currentPDF,
        overlays: [...(this.currentPDF.overlays ?? []), ...overlays],
        thumbnail,
        background: undefined,
        updateDate,
      };

      await setIdb(IDB_KEY.CURRENT_PDF, signed);
      this.currentPDF = signed;
    },
    async restoreCurrentPDF(PDF: PDF) {
      this.currentPDF = PDF;
      await setIdb(IDB_KEY.CURRENT_PDF, PDF);
    },
    async setCurrentPDFBackground(PDF: PDF, background: File | undefined) {
      if (toRaw(this.currentPDF) !== toRaw(PDF)) return;

      const next = { ...this.currentPDF, background };

      this.currentPDF = next;
      await setIdb(IDB_KEY.CURRENT_PDF, next);
    },

    async getPDF() {
      const PDFList = await getIdb<PDF[]>(IDB_KEY.PDF_LIST);

      if (!PDFList) return;

      const unique = newestPerId(PDFList);

      this.PDFList = unique;

      return unique;
    },
    addPDF(PDF: PDF) {
      return this.addPDFs([PDF]);
    },
    async addPDFs(PDFs: PDF[]) {
      const items = PDFs.map(PDF => this.sanitizeFolderId({ ...PDF }));

      this.PDFList = items.toReversed().concat(this.PDFList);

      try {
        await this.updatePDFIdb();
      } catch (error) {
        this.PDFList = this.PDFList.filter(entry => !items.includes(toRaw(entry)));
        throw error;
      }
    },
    async updatePDF(PDF: PDF, basedOn: number | undefined) {
      const found = this.PDFList.find(item => item.PDFId === PDF.PDFId);
      const previous = found && basedOn !== undefined && found.updateDate <= basedOn ? found : undefined;

      if (!previous) {
        const PDFId = crypto.randomUUID();

        if (this.currentPDF.PDFId === PDF.PDFId) {
          const current = { ...this.currentPDF, PDFId };

          await setIdb(IDB_KEY.CURRENT_PDF, current);
          this.currentPDF = current;
        }
        await this.addPDF({ ...PDF, PDFId });

        return;
      }

      const next = { ...PDF, folderId: previous.folderId };

      this.PDFList = this.PDFList.map(item => (item === previous ? next : item));
      replacements.set(toRaw(previous), next);

      try {
        await this.updatePDFIdb();
      } catch (error) {
        const current = this.PDFList.find(item => toRaw(item) === next);

        replacements.delete(toRaw(previous));

        if (current) {
          const rolledBack = { ...toRaw(previous), folderId: current.folderId };

          replacements.set(toRaw(previous), rolledBack);
          replacements.set(next, rolledBack);
          this.PDFList = this.PDFList.map(item => (item === current ? rolledBack : item));
        }

        throw error;
      }
    },
    deletePDF(id: string) {
      this.PDFList = this.PDFList.filter(({ PDFId }) => id !== PDFId);

      return this.updatePDFIdb();
    },
    updatePDFIdb() {
      return setIdb(IDB_KEY.PDF_LIST, this.PDFList);
    },

    async getArchive() {
      const archiveList = await getIdb<PDF[]>(IDB_KEY.ARCHIVE_LIST);

      if (!archiveList) return;

      const unique = newestPerId(archiveList);

      this.archiveList = unique;

      return unique;
    },
    addArchive(PDF: PDF) {
      const latest = latestOf(toRaw(PDF));

      this.deletePDF(latest.PDFId);
      this.archiveList = [latest, ...this.archiveList.filter(({ PDFId }) => PDFId !== latest.PDFId)];

      return this.updateArchiveIdb();
    },
    async batchAddArchive(PDFList: Set<PDF>) {
      const archived = newestPerId(PDFList);
      const ids = new Set(archived.map(({ PDFId }) => PDFId));

      this.PDFList = this.PDFList.filter(({ PDFId }) => !ids.has(PDFId));
      this.archiveList = [...archived.toReversed(), ...this.archiveList.filter(({ PDFId }) => !ids.has(PDFId))];

      try {
        await this.updateArchiveIdb();
        await this.updatePDFIdb();
      } catch (error) {
        const targets = new Set(archived.map(item => latestOf(item)));
        const returned = this.archiveList
          .map(item => toRaw(item))
          .filter(item => targets.has(item) && this.PDFList.every(({ PDFId }) => PDFId !== item.PDFId));

        this.archiveList = this.archiveList.filter(item => !returned.includes(toRaw(item)));
        this.PDFList = returned
          .map(item => this.sanitizeFolderId(item))
          .toReversed()
          .concat(this.PDFList);
        await Promise.allSettled([this.updateArchiveIdb(), this.updatePDFIdb()]);

        throw error;
      }
    },
    deleteArchive(id: string) {
      this.archiveList = this.archiveList.filter(({ PDFId }) => id !== PDFId);

      return this.updateArchiveIdb();
    },
    batchReductionArchive(PDFList: Set<PDF>) {
      return this.restoreDocuments(PDFList, 'archiveList');
    },
    updateArchiveIdb() {
      return setIdb(IDB_KEY.ARCHIVE_LIST, this.archiveList);
    },

    async getTrash() {
      const trashList = await getIdb<PDF[]>(IDB_KEY.TRASH_LIST);

      if (!trashList) return;

      const unique = newestPerId(trashList);

      this.trashList = unique;

      return unique;
    },
    addTrash(PDF: PDF, type?: MenuTab) {
      const latest = latestOf(toRaw(PDF));

      if (!type || type === 'file') this.deletePDF(latest.PDFId);
      if (!type || type === 'archive') this.deleteArchive(latest.PDFId);

      this.trashList = [
        { ...latest, trashDate: Date.now() },
        ...this.trashList.filter(({ PDFId }) => PDFId !== latest.PDFId),
      ];

      return this.updateTrashIdb();
    },
    batchAddTrash(PDFList: Set<PDF>, type: MenuTab) {
      for (const PDF of newestPerId(PDFList)) {
        if (type === 'file') {
          this.PDFList = this.PDFList.filter(({ PDFId }) => PDF.PDFId !== PDFId);
        }
        if (type === 'archive') {
          this.archiveList = this.archiveList.filter(({ PDFId }) => PDF.PDFId !== PDFId);
        }
        this.trashList = [
          { ...PDF, trashDate: Date.now() },
          ...this.trashList.filter(({ PDFId }) => PDFId !== PDF.PDFId),
        ];
      }
      return Promise.all([this.updatePDFIdb(), this.updateArchiveIdb(), this.updateTrashIdb()]);
    },
    deleteTrash(id?: string) {
      if (!id) return;

      this.trashList = this.trashList.filter(({ PDFId }) => id !== PDFId);

      return this.updateTrashIdb();
    },
    batchDeleteTrash(PDFList: Set<PDF>) {
      for (const PDF of PDFList) {
        this.trashList = this.trashList.filter(({ PDFId }) => PDF.PDFId !== PDFId);
      }

      return this.updateTrashIdb();
    },
    batchReductionTrash(PDFList: Set<PDF>) {
      return this.restoreDocuments(PDFList, 'trashList');
    },
    async restoreDocuments(PDFList: Set<PDF>, source: 'archiveList' | 'trashList') {
      const requested = [...PDFList].filter(({ PDFId }) => !restoringIds.has(PDFId));
      const ids = new Set(requested.map(({ PDFId }) => PDFId));

      if (ids.size === 0) return;

      const missing = requested.filter(({ PDFId }) => this.PDFList.every(item => item.PDFId !== PDFId));
      const restoring = new Set(this[source].filter(({ PDFId }) => ids.has(PDFId)).map(item => toRaw(item)));

      for (const id of ids) restoringIds.add(id);

      try {
        if (missing.length > 0) await this.addPDFs(missing);

        const targets = new Set([...restoring].map(item => latestOf(item)));
        const removed = this[source].filter(item => targets.has(toRaw(item)));

        this[source] = this[source].filter(item => !targets.has(toRaw(item)));

        try {
          await (source === 'archiveList' ? this.updateArchiveIdb() : this.updateTrashIdb());
        } catch (error) {
          const current = this[source];
          const restored = removed.filter(({ PDFId }) => current.every(item => item.PDFId !== PDFId));

          this[source] = restored.concat(current);
          throw error;
        }
      } finally {
        for (const id of ids) restoringIds.delete(id);
      }
    },
    filterTrash() {
      const MAX_DAY = 30 * 24 * 60 * 60 * 1000;
      const now = Date.now();

      this.trashList = this.trashList.filter(({ trashDate }) => {
        if (!trashDate) return true;
        return now - trashDate < MAX_DAY;
      });

      return this.updateTrashIdb();
    },
    updateTrashIdb() {
      return setIdb(IDB_KEY.TRASH_LIST, this.trashList);
    },

    /** 檔案原資料夾已不存在時，還原至根目錄 */
    sanitizeFolderId(pdf: PDF): PDF {
      const folderStore = useFolderStore();

      if (pdf.folderId && !folderStore.getFolderById(pdf.folderId)) {
        return { ...pdf, folderId: undefined };
      }

      return pdf;
    },
    /** 將檔案移動到指定資料夾 */
    moveFilesToFolder(pdfIds: Set<string>, folderId: string | null) {
      const targetFolderId = folderId ?? undefined;
      const previous = new Map<PDF, string | undefined>();

      for (const pdf of this.PDFList) {
        if (pdfIds.has(pdf.PDFId)) {
          previous.set(pdf, pdf.folderId);
          pdf.folderId = targetFolderId;
        }
      }

      return this.updatePDFIdb().catch((error: unknown) => {
        for (const [pdf, original] of previous) {
          if (pdf.folderId === targetFolderId) pdf.folderId = original;
        }

        throw error;
      });
    },
    /** 刪除資料夾時，將其下所有檔案移入垃圾桶，並清除封存與垃圾桶內指向已刪資料夾的 folderId */
    trashFilesByFolderIds(folderIds: Set<string>) {
      const isInDeletedFolder = (pdf: PDF) => Boolean(pdf.folderId && folderIds.has(pdf.folderId));
      const clearFolderId = (pdf: PDF) => {
        if (!isInDeletedFolder(pdf)) return pdf;

        const next = { ...pdf, folderId: undefined };

        replacements.set(toRaw(pdf), next);

        return next;
      };
      const trashChanged = this.trashList.some(pdf => isInDeletedFolder(pdf));
      const archiveChanged = this.archiveList.some(pdf => isInDeletedFolder(pdf));

      if (trashChanged) this.trashList = this.trashList.map(pdf => clearFolderId(pdf));
      if (archiveChanged) this.archiveList = this.archiveList.map(pdf => clearFolderId(pdf));

      const trashedFiles = this.PDFList.filter(pdf => isInDeletedFolder(pdf)).map(pdf => ({
        ...pdf,
        folderId: undefined,
      }));

      // batchAddTrash 會一併寫入三份清單的 IDB，涵蓋上方的 folderId 清理
      if (trashedFiles.length > 0) return this.batchAddTrash(new Set(trashedFiles), 'file');

      const updates: Promise<unknown>[] = [];

      if (trashChanged) updates.push(this.updateTrashIdb());
      if (archiveChanged) updates.push(this.updateArchiveIdb());

      return Promise.all(updates);
    },
  },
});
