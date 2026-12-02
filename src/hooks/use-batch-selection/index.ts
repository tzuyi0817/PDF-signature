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

  const visibleBatch = computed(() => new Set(toValue(options.fileIds).filter(id => batch.has(id))));
  const visibleFolderBatch = computed(() => new Set(toValue(options.folderIds).filter(id => folderBatch.has(id))));

  const isSelectAll = computed<boolean | 'mixed'>({
    get() {
      const total = toValue(options.fileIds).length + toValue(options.folderIds).length;
      const selected = visibleBatch.value.size + visibleFolderBatch.value.size;

      if (selected === 0) return false;

      return selected === total ? true : 'mixed';
    },
    set(isSelect) {
      if (!isSelect) {
        clearVisible();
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

  function clearVisible() {
    const fileIds = visibleBatch.value;
    const folderIds = visibleFolderBatch.value;

    for (const id of fileIds) batch.delete(id);
    for (const id of folderIds) folderBatch.delete(id);
  }

  return {
    batch,
    folderBatch,
    visibleBatch,
    visibleFolderBatch,
    hasSelection,
    isSelectAll,
    selectFile,
    selectFolder,
    clearBatch,
    clearVisible,
  };
}
