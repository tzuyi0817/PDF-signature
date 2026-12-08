<script setup lang="ts">
import { computed, defineAsyncComponent, readonly, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { SignFile } from '@/components/biz';
import { BatchOperation, Checkbox, showToast, SvgIcon } from '@/components/common';
import { useBatchSelection } from '@/hooks/use-batch-selection';
import { useDragMove, type DragMovePayload, type DragMovePreview } from '@/hooks/use-drag-move';
import { useWarnPopup } from '@/hooks/use-warn-popup';
import { usePdfStore } from '@/stores';
import FolderRow from './FolderRow.vue';
import MoveFolderModal from './MoveFolderModal.vue';
import type { Folder } from '@/types/folder';
import type { FileShowStatus, MenuTab } from '@/types/menu';
import type { PDF } from '@/types/pdf';

interface Props {
  type: MenuTab;
  list: PDF[];
  folders?: Folder[];
  keyword: string;
}

interface Emits {
  navigateFolder: [folderId: string];
  openRenameDialog: [folder: Folder];
  openCreateFolder: [];
}

const props = defineProps<Props>();
const emit = defineEmits<Emits>();
const showStatus = ref<FileShowStatus>('list');
const iShowEncryptPopup = ref(false);
const currentFile = ref<PDF | null>(null);
const isShowMoveModal = ref(false);
const singleMovePdfIds = ref<Set<string>>(new Set());
const movingFolderIds = ref<Set<string>>(new Set());
const { t } = useI18n();
const { deleteTrash, batchDeleteTrash } = usePdfStore();
const { isShowWarnPopup, Popup, toggleWarnPopup } = useWarnPopup();
const { startDragMove } = useDragMove();
const {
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
} = useBatchSelection({
  fileIds: () => filteredFiles.value.map(({ PDFId }) => PDFId),
  folderIds: () => filteredFolders.value.map(({ folderId }) => folderId),
});

const isRestoring = computed(() => usePdfStore().hasRestoring);

const SignEncryption = defineAsyncComponent(() => import('@/components/biz/sign-encryption/src/index.vue'));
const isListStatus = computed(() => showStatus.value === 'list');
const isShowThread = computed(() => isListStatus.value && isSelectAll.value === false);

const filteredFiles = computed(() => {
  const target = props.keyword.toLowerCase();

  return props.list.filter(({ name }) => name.toLowerCase().includes(target));
});

const filteredFolders = computed(() => {
  if (!props.folders) return [];
  if (!props.keyword) return props.folders;

  const target = props.keyword.toLowerCase();

  return props.folders.filter(({ name }) => name.toLowerCase().includes(target));
});

const hasSearchResults = computed(() => filteredFiles.value.length > 0 || filteredFolders.value.length > 0);

function changeShowStatus(status: FileShowStatus) {
  showStatus.value = status;
}

function openWarnPopup(file?: PDF) {
  toggleWarnPopup(true);

  if (!file) return;

  currentFile.value = file;
}

function closeWarnPopup() {
  toggleWarnPopup(false);
  currentFile.value = null;
}

function openEncryptPopup(file: PDF) {
  iShowEncryptPopup.value = true;
  currentFile.value = file;
}

function closeEncryptPopup() {
  iShowEncryptPopup.value = false;
  currentFile.value = null;
}

function deleteFile() {
  if (currentFile.value) {
    deleteTrash(currentFile.value.PDFId);
    selectFile(currentFile.value.PDFId, false);
  } else {
    const documents = usePdfStore().documentsOf(visibleBatch.value, props.type);

    clearVisible();
    batchDeleteTrash(documents);
  }

  closeWarnPopup();
}

function onCheckboxChange() {
  if (hasSearchResults.value) return;

  showToast({ message: t('prompt.no_files_to_select'), type: 'warn' });
}

function openMoveModal() {
  singleMovePdfIds.value = new Set(visibleBatch.value);
  movingFolderIds.value = new Set(visibleFolderBatch.value);
  isShowMoveModal.value = true;
}

function openSingleMoveModal(file: PDF) {
  singleMovePdfIds.value = new Set([file.PDFId]);
  movingFolderIds.value = new Set();
  isShowMoveModal.value = true;
}

function openFolderMoveModal(folder: Folder) {
  singleMovePdfIds.value = new Set();
  movingFolderIds.value = new Set([folder.folderId]);
  isShowMoveModal.value = true;
}

function closeMoveModal() {
  isShowMoveModal.value = false;
}

function onMovedByModal(moved: DragMovePayload) {
  deselect(moved);
  movingFolderIds.value = new Set([...movingFolderIds.value].filter(id => !moved.folderIds.includes(id)));
}

function onFileStartDrag(file: PDF, event: DragEvent) {
  startItemDrag(
    event,
    batch.has(file.PDFId),
    { pdfIds: [file.PDFId], folderIds: [] },
    { label: file.name, icon: 'file_item' },
  );
}

function onFolderStartDrag(folder: Folder, event: DragEvent) {
  startItemDrag(
    event,
    folderBatch.has(folder.folderId),
    { pdfIds: [], folderIds: [folder.folderId] },
    { label: folder.name, icon: 'folder' },
  );
}

/** 拖曳來源若在批次選取內，改為拖曳整個可見的批次選取；移動後只取消實際移走項目的勾選 */
function startItemDrag(event: DragEvent, isInBatch: boolean, single: DragMovePayload, preview: DragMovePreview) {
  const pdfIds = [...visibleBatch.value];
  const folderIds = [...visibleFolderBatch.value];
  const total = pdfIds.length + folderIds.length;

  if (!isInBatch || total <= 1) {
    startDragMove(event, single, preview, deselect);
    return;
  }

  startDragMove(
    event,
    { pdfIds, folderIds },
    { label: t('folder.items_count', { count: total }), icon: folderIds.length > 0 ? 'folder' : 'file_item' },
    deselect,
  );
}

function deselect({ pdfIds, folderIds }: DragMovePayload) {
  for (const id of pdfIds) selectFile(id, false);
  for (const id of folderIds) selectFolder(id, false);
}

defineExpose({ hasSelection, clearBatch, isShowMoveModal: readonly(isShowMoveModal) });
</script>

<template>
  <div class="sign-files">
    <div class="hidden w-full items-end px-4 py-5 lg:flex">
      <div class="flex h-6 w-75 items-center gap-5 pl-6">
        <div
          class="flex h-8 w-7 cursor-pointer items-center justify-center rounded transition-colors hover:bg-gray-50/15"
        >
          <checkbox
            v-model="isSelectAll"
            :disabled="isRestoring && isSelectAll === false"
            @change="onCheckboxChange"
          />
        </div>

        <batch-operation
          v-if="isSelectAll"
          :type
          :batch="visibleBatch"
          :folder-batch="visibleFolderBatch"
          @clear-batch="clearVisible"
          @deselect-files="pdfIds => deselect({ pdfIds, folderIds: [] })"
          @open-warn-popup="openWarnPopup"
          @batch-move-to-folder="openMoveModal"
        />

        <p :class="['text-sm', { 'opacity-0': isSelectAll }]">
          {{ $t(isShowThread ? 'setup_time' : 'batch_operation') }}
        </p>
      </div>

      <div class="flex flex-1 items-end justify-between">
        <p :class="['h-6 text-sm', { 'opacity-0': !isShowThread }]">
          {{ $t('project_name') }}
        </p>
        <div class="flex items-center gap-1">
          <!-- 新增資料夾按鈕（僅檔案頁籤） -->
          <svg-icon
            v-if="type === 'file'"
            name="folder_new"
            class="h-10 w-10"
            @click="emit('openCreateFolder')"
          />
          <svg-icon
            name="list"
            :class="['h-10 w-10', { 'text-primary': isListStatus }]"
            @click="changeShowStatus('list')"
          />
          <svg-icon
            name="card"
            :class="['h-10 w-10', { 'text-primary': showStatus === 'card' }]"
            @click="changeShowStatus('card')"
          />
        </div>
      </div>
    </div>

    <ul
      v-if="hasSearchResults"
      :class="[
        'min-h-0 w-full flex-1 gap-6 overflow-y-auto px-4',
        { 'lg:flex lg:flex-row lg:flex-wrap lg:gap-4': !isListStatus },
      ]"
    >
      <folder-row
        v-for="folder in filteredFolders"
        :key="folder.folderId"
        :folder
        :is-list-status
        :is-selected="folderBatch.has(folder.folderId)"
        :is-selecting="isSelectAll !== false"
        @navigate="emit('navigateFolder', $event)"
        @open-rename-dialog="emit('openRenameDialog', $event)"
        @open-move-folder="openFolderMoveModal"
        @select-folder="(target, isSelected) => selectFolder(target.folderId, isSelected)"
        @start-drag="onFolderStartDrag"
      />

      <sign-file
        v-for="(pdf, index) in filteredFiles"
        :key="pdf.PDFId"
        :file="pdf"
        :index
        :type
        :is-list-status
        :keyword
        :is-selected="batch.has(pdf.PDFId)"
        @open-warn-popup="openWarnPopup"
        @open-encrypt-popup="openEncryptPopup"
        @select-file="(target, isSelected) => selectFile(target.PDFId, isSelected)"
        @open-move-to-folder="openSingleMoveModal"
        @start-drag="onFileStartDrag"
      />
    </ul>

    <div
      v-else
      class="flex w-[80%] flex-1 flex-col items-center justify-center"
    >
      <img
        src="@/assets/img/img_search.svg"
        alt="Search Icon"
        class="mb-10"
      />
      <h3 class="text-gray-40 mb-3 text-center">
        {{ $t('prompt.un_found') }}
      </h3>
      <p class="text-gray-40 text-center">
        {{ $t('prompt.try_another') }}
      </p>
    </div>

    <popup
      v-if="isShowWarnPopup"
      :title="$t('warn')"
    >
      <p class="text-center">
        {{ $t('prompt.sure_delete_file') }}
      </p>
      <div class="flex justify-between lg:justify-evenly">
        <button
          class="btn btn-base"
          @click="closeWarnPopup"
        >
          {{ $t('not_yet') }}
        </button>
        <button
          class="btn btn-primary"
          @click="deleteFile"
        >
          {{ $t('confirm') }}
        </button>
      </div>
    </popup>

    <sign-encryption
      v-if="iShowEncryptPopup"
      :file="currentFile"
      @close-encrypt-popup="closeEncryptPopup"
    />

    <move-folder-modal
      v-if="isShowMoveModal"
      :pdf-ids="singleMovePdfIds"
      :moving-folder-ids="movingFolderIds"
      @moved="onMovedByModal"
      @close="closeMoveModal"
    />
  </div>
</template>

<style lang="css" scoped>
.sign-files {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  flex: 1 1 0%;
  min-height: 0;
}
</style>
