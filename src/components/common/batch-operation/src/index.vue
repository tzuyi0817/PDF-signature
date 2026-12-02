<script lang="ts" setup>
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { showToast, SvgIcon } from '@/components/common';
import { useFolderStore, usePdfStore } from '@/stores';
import type { MenuTab } from '@/types/menu';

interface Props {
  type: MenuTab;
  batch: Set<string>;
  folderBatch: Set<string>;
}

interface Emits {
  clearBatch: [];
  deselectFiles: [pdfIds: string[]];
  openWarnPopup: [];
  batchMoveToFolder: [];
}

defineOptions({ name: 'BatchOperation' });

const { batch, folderBatch, type } = defineProps<Props>();
const emit = defineEmits<Emits>();
const { t } = useI18n();

const isRestoring = computed(() => type !== 'file' && usePdfStore().hasRestoring);
const isArchiveDisabled = computed(() => batch.size === 0 && folderBatch.size > 0);

async function batchMoveToArchive() {
  if (isArchiveDisabled.value) return;

  const { batchAddArchive, documentsOf } = usePdfStore();
  const documents = documentsOf(batch, 'file');

  if (folderBatch.size > 0) {
    showToast({ message: t('folder.cannot_archive'), type: 'warn' });
  }

  emit(
    'deselectFiles',
    [...documents].map(({ PDFId }) => PDFId),
  );

  if (documents.size > 0) {
    await batchAddArchive(documents);
  }
}

async function batchMoveToTrash() {
  const { batchAddTrash, documentsOf, trashFilesByFolderIds } = usePdfStore();
  const documents = documentsOf(batch, type);
  const folderIds = new Set(folderBatch);
  const promises: Promise<unknown>[] = [];

  emit('clearBatch');

  if (documents.size > 0) {
    promises.push(batchAddTrash(documents, type));
  }

  if (folderIds.size > 0) {
    const { batchDeleteFolders } = useFolderStore();
    const { deletedIds, promise } = batchDeleteFolders(folderIds);

    promises.push(trashFilesByFolderIds(deletedIds), promise);
  }

  await Promise.all(promises);
}

async function batchReduction() {
  const { batchReductionArchive, batchReductionTrash, documentsOf } = usePdfStore();
  const documents = documentsOf(batch, type);

  emit('clearBatch');

  if (type === 'archive') {
    await batchReductionArchive(documents);
  } else {
    await batchReductionTrash(documents);
  }
}
</script>

<template>
  <div :class="['flex gap-3', { 'pointer-events-none opacity-50': isRestoring }]">
    <!-- 批次移動到資料夾按鈕 -->
    <svg-icon
      v-if="type === 'file'"
      name="folder_move"
      class="h-6 w-6"
      @click="$emit('batchMoveToFolder')"
    />
    <svg-icon
      v-if="type === 'file'"
      name="archive"
      :class="['h-6 w-6', { 'cursor-not-allowed opacity-50': isArchiveDisabled }]"
      :disabled="isArchiveDisabled"
      @click="batchMoveToArchive"
    />
    <svg-icon
      v-if="type === 'archive' || type === 'trash'"
      name="reduction"
      class="h-6 w-6"
      @click="batchReduction"
    />
    <svg-icon
      v-if="type === 'file' || type === 'archive'"
      name="trash"
      class="h-6 w-6"
      @click="batchMoveToTrash"
    />
    <svg-icon
      v-if="type === 'trash'"
      name="trash"
      class="h-6 w-6"
      @click="$emit('openWarnPopup')"
    />
  </div>
</template>
