<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Popup, showToast, SvgIcon } from '@/components/common';
import { useFolderStore, usePdfStore } from '@/stores';
import type { DragMovePayload } from '@/hooks/use-drag-move';
import type { Folder } from '@/types/folder';

interface Props {
  /** 要移動的檔案 ID 集合 */
  pdfIds: Set<string>;
  /** 要移動的資料夾 ID 集合 */
  movingFolderIds: Set<string>;
}

interface Emits {
  moved: [moved: DragMovePayload];
  close: [];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useI18n();
const folderStore = useFolderStore();
const moving = ref(false);
/** 在 modal 裡瀏覽的目標資料夾 ID */
const browsingFolderId = ref<string | null>(null);

/** 移動資料夾時需排除的 ID 集合（所有被移動的資料夾及其子資料夾） */
const excludedFolderIds = computed(() => {
  if (props.movingFolderIds.size === 0) return new Set<string>();

  const ids = new Set<string>();

  for (const folderId of props.movingFolderIds) {
    ids.add(folderId);

    for (const descendantId of folderStore.collectDescendantIds(folderId)) {
      ids.add(descendantId);
    }
  }

  return ids;
});

/** 目前瀏覽層的子資料夾（排除自己及子資料夾以防止循環） */
const currentChildren = computed(() => {
  return folderStore.folderList.filter(
    folder => folder.parentId === browsingFolderId.value && !excludedFolderIds.value.has(folder.folderId),
  );
});

/** 目前瀏覽層的麵包屑路徑 */
const modalBreadcrumbs = computed(() => {
  const result: Pick<Folder, 'folderId' | 'name'>[] = [];
  const folderMap = new Map(folderStore.folderList.map(folder => [folder.folderId, folder]));
  let currentId = browsingFolderId.value;

  while (currentId !== null) {
    const folder = folderMap.get(currentId);

    if (!folder) break;

    result.unshift({ folderId: folder.folderId, name: folder.name });
    currentId = folder.parentId;
  }

  return result;
});

function navigateTo(folderId: string | null) {
  browsingFolderId.value = folderId;
}

function close() {
  if (moving.value) return;

  emit('close');
}

async function confirmMove() {
  moving.value = true;

  const targetId = browsingFolderId.value;
  const relocatingFolderIds = [...props.movingFolderIds].filter(id => {
    return folderStore.getFolderById(id)?.parentId !== targetId;
  });
  let foldersMoved = false;

  try {
    if (props.movingFolderIds.size > 0) {
      const isInsideMovingFolder = targetId !== null && excludedFolderIds.value.has(targetId);
      const result = isInsideMovingFolder ? undefined : folderStore.batchMoveFolders(props.movingFolderIds, targetId);

      if (isInsideMovingFolder || (!result && props.pdfIds.size === 0)) {
        showToast({ message: t('folder.move_failed'), type: 'error' });
        return;
      }

      await result;
      foldersMoved = result !== undefined && relocatingFolderIds.length > 0;
    }

    if (props.pdfIds.size > 0) {
      const { moveFilesToFolder } = usePdfStore();

      await moveFilesToFolder(props.pdfIds, targetId);
    }

    showToast(t('folder.moved'));
    emit('moved', { pdfIds: [...props.pdfIds], folderIds: [...props.movingFolderIds] });
    emit('close');
  } catch {
    if (foldersMoved) {
      emit('moved', { pdfIds: [], folderIds: relocatingFolderIds });
    }

    showToast({ message: t(foldersMoved ? 'folder.move_partial' : 'folder.move_failed'), type: 'error' });
  } finally {
    moving.value = false;
  }
}

watch(
  () => folderStore.folderList,
  () => {
    if (browsingFolderId.value !== null && !folderStore.getFolderById(browsingFolderId.value)) {
      browsingFolderId.value = null;
    }
  },
);
</script>

<template>
  <popup
    :title="t('folder.move_to')"
    @close-popup="close"
  >
    <div class="flex flex-1 flex-col gap-4 py-4">
      <!-- 麵包屑導覽 -->
      <nav class="flex flex-wrap items-center gap-1 px-4 text-sm">
        <button
          class="text-breadcrumbs shrink-0 cursor-pointer font-medium hover:underline"
          @click="navigateTo(null)"
        >
          {{ t('folder.root') }}
        </button>

        <template
          v-for="crumb in modalBreadcrumbs"
          :key="crumb.folderId"
        >
          <svg-icon
            name="chevron_right"
            class="text-gray-40 h-4 w-4 shrink-0"
            disabled
          />
          <button
            :class="[
              'max-w-30 shrink-0 truncate font-medium',
              crumb.folderId === browsingFolderId
                ? 'text-surface-text'
                : 'text-breadcrumbs cursor-pointer hover:underline',
            ]"
            :disabled="crumb.folderId === browsingFolderId"
            @click="navigateTo(crumb.folderId)"
          >
            {{ crumb.name }}
          </button>
        </template>
      </nav>

      <!-- 資料夾清單 -->
      <ul class="flex max-h-60 flex-1 flex-col overflow-auto">
        <li
          v-for="folder in currentChildren"
          :key="folder.folderId"
          class="hover:bg-gray-10 dark:hover:bg-gray-70 mx-4 flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 transition-colors"
          @click="navigateTo(folder.folderId)"
        >
          <svg-icon
            name="folder"
            class="text-primary h-8 w-8 shrink-0"
          />
          <span class="flex-1 truncate">{{ folder.name }}</span>
          <svg-icon
            name="chevron_right"
            class="text-gray-40 h-4 w-4 shrink-0"
            disabled
          />
        </li>

        <li
          v-if="currentChildren.length === 0"
          class="text-gray-40 flex flex-1 items-center justify-center text-sm"
        >
          {{ t('folder.no_subfolders') }}
        </li>
      </ul>

      <!-- 操作按鈕 -->
      <div class="flex justify-between lg:justify-evenly">
        <button
          class="btn btn-base"
          :disabled="moving"
          @click="close"
        >
          {{ t('not_yet') }}
        </button>
        <button
          class="btn btn-primary"
          :disabled="moving"
          @click="confirmMove"
        >
          {{ t('folder.move_here') }}
        </button>
      </div>
    </div>
  </popup>
</template>
