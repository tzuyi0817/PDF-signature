import { computed, reactive, toValue, type MaybeRefOrGetter } from 'vue';

interface BatchSelectionOptions {
  /** 目前畫面上可見（已套用搜尋）的檔案 ID */
  fileIds: MaybeRefOrGetter<string[]>;
  /** 目前畫面上可見（已套用搜尋）的資料夾 ID */
  folderIds: MaybeRefOrGetter<string[]>;
}

/** 批次選取：選取集合是唯一來源，全選狀態與各項目的選取狀態都由它推導 */
export function useBatchSelection(options: BatchSelectionOptions) {
  const batch = reactive(new Set<string>());
  const folderBatch = reactive(new Set<string>());

  const hasSelection = computed(() => batch.size + folderBatch.size > 0);

  const isSelectAll = computed<boolean | 'mixed'>({
    get() {
      const fileIds = toValue(options.fileIds);
      const folderIds = toValue(options.folderIds);
      const total = fileIds.length + folderIds.length;
      const selected = fileIds.filter(id => batch.has(id)).length + folderIds.filter(id => folderBatch.has(id)).length;

      if (selected === 0) return false;

      return selected === total ? true : 'mixed';
    },
    set(isSelect) {
      if (!isSelect) {
        clearBatch();
        return;
      }

      for (const id of toValue(options.fileIds)) batch.add(id);
      for (const id of toValue(options.folderIds)) folderBatch.add(id);
    },
  });

  function selectFile(id: string, isSelected: boolean) {
    if (isSelected) {
      batch.add(id);
    } else {
      batch.delete(id);
    }
  }

  function selectFolder(id: string, isSelected: boolean) {
    if (isSelected) {
      folderBatch.add(id);
    } else {
      folderBatch.delete(id);
    }
  }

  function clearBatch() {
    batch.clear();
    folderBatch.clear();
  }

  return { batch, folderBatch, hasSelection, isSelectAll, selectFile, selectFolder, clearBatch };
}
