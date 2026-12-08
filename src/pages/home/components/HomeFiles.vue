<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { computed, ref, useTemplateRef } from 'vue';
import { Popup } from '@/components/common';
import { useDragMove } from '@/hooks/use-drag-move';
import { useRedirect } from '@/hooks/use-redirect';
import { useFolderStore, usePdfStore } from '@/stores';
import CreateFolderDialog from './CreateFolderDialog.vue';
import FolderBreadcrumb from './FolderBreadcrumb.vue';
import HomeSearch from './HomeSearch.vue';
import HomeSignFiles from './HomeSignFiles.vue';
import type { Folder } from '@/types/folder';

const { goPage } = useRedirect();
const { isDropMoving } = useDragMove();
const pdfStore = usePdfStore();
const folderStore = useFolderStore();
const { PDFList } = storeToRefs(pdfStore);
const { currentFolderId } = storeToRefs(folderStore);
const keyword = ref('');
const isShowCreateFolder = ref(false);
const renameTarget = ref<Folder>();
const signFiles = useTemplateRef<InstanceType<typeof HomeSignFiles>>('signFiles');
const pendingFolderId = ref<string | null>();

/** 目前資料夾底下的檔案 */
const filesInFolder = computed(() => {
  const fid = currentFolderId.value;

  if (fid === null) {
    return PDFList.value.filter(pdf => !pdf.folderId);
  }

  return PDFList.value.filter(pdf => pdf.folderId === fid);
});

/** 目前資料夾底下的子資料夾 */
const foldersInView = computed(() => folderStore.childFolders(currentFolderId.value));

/** 目前層級是否有項目 */
const hasItemsInFolder = computed(() => filesInFolder.value.length > 0 || foldersInView.value.length > 0);

const isShowingFiles = computed(() => {
  return hasItemsInFolder.value || Boolean(signFiles.value?.isShowMoveModal) || isDropMoving.value;
});

function openCreateFolder() {
  renameTarget.value = undefined;
  isShowCreateFolder.value = true;
}

function openRenameDialog(folder: Folder) {
  renameTarget.value = folder;
  isShowCreateFolder.value = true;
}

function closeCreateFolder() {
  isShowCreateFolder.value = false;
  renameTarget.value = undefined;
}

function navigateToFolder(folderId: string | null) {
  if (signFiles.value?.hasSelection) {
    pendingFolderId.value = folderId;
    return;
  }

  folderStore.navigateTo(folderId);
}

function cancelNavigate() {
  pendingFolderId.value = undefined;
}

function confirmNavigate() {
  if (pendingFolderId.value === undefined) return;

  signFiles.value?.clearBatch();
  folderStore.navigateTo(pendingFolderId.value);
  pendingFolderId.value = undefined;
}
</script>

<template>
  <div class="index-files index-container relative">
    <home-search
      v-if="hasItemsInFolder"
      v-model="keyword"
    />

    <folder-breadcrumb @navigate="navigateToFolder" />

    <home-sign-files
      v-if="isShowingFiles"
      v-show="hasItemsInFolder"
      ref="signFiles"
      type="file"
      :list="filesInFolder"
      :folders="foldersInView"
      :keyword
      @navigate-folder="navigateToFolder"
      @open-rename-dialog="openRenameDialog"
      @open-create-folder="openCreateFolder"
    />

    <div
      v-if="!hasItemsInFolder"
      class="flex h-full flex-col items-center justify-center gap-5"
    >
      <img
        src="@/assets/icon/ic_add_dark.svg"
        alt="create file"
        class="iconScale h-20 w-20 cursor-pointer lg:h-34 lg:w-34"
        @click="goPage('upload')"
      />

      <h3 class="text-center">{{ $t('prompt.create_file') }}</h3>

      <button
        class="index-files-create-folder"
        @click="openCreateFolder"
      >
        <img
          src="@/assets/icon/ic_folder_new_dark.svg"
          alt="create folder"
          class="h-6 w-6"
        />
        <span class="text-sm">{{ $t('folder.create') }}</span>
      </button>
    </div>

    <create-folder-dialog
      v-if="isShowCreateFolder"
      :rename-target="renameTarget"
      @close="closeCreateFolder"
    />

    <popup
      v-if="pendingFolderId !== undefined"
      :title="$t('warn')"
      @close-popup="cancelNavigate"
    >
      <p class="text-center">
        {{ $t('folder.confirm_leave_selection') }}
      </p>
      <div class="flex justify-between lg:justify-evenly">
        <button
          class="btn btn-base"
          @click="cancelNavigate"
        >
          {{ $t('not_yet') }}
        </button>
        <button
          class="btn btn-primary"
          @click="confirmNavigate"
        >
          {{ $t('confirm') }}
        </button>
      </div>
    </popup>
  </div>
</template>

<style lang="css" scoped>
.index-files-create-folder {
  margin-top: 8px;
  display: flex;
  cursor: pointer;
  align-items: center;
  gap: 8px;
  padding: 8px 16px;
  border: 1px dashed var(--color-gray-40);
  border-radius: 8px;
  transition: all 150ms cubic-bezier(0.4, 0, 0.2, 1);

  &:hover {
    background-color: var(--color-primary);
    color: black;
  }
}
</style>
