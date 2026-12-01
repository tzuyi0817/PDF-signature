<script setup lang="ts">
import { loadFile } from '@component-hook/pdf-canvas/vue';
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { BlobImage, SvgIcon } from '@/components/common';
import { SvgList } from '@/components/svg';
import { useDragMove } from '@/hooks/use-drag-move';
import { useConfigStore, usePdfStore } from '@/stores';
import { sleep, transformTimestamp } from '@/utils/common';
import { createEditingBackground, hasOriginalPDF } from '@/utils/pdf-document';
import { createDownloadFile } from '@/utils/pdf-download';
import type { MenuTab } from '@/types/menu';
import type { PDF } from '@/types/pdf';

interface Props {
  file: PDF;
  index: number;
  type: MenuTab;
  isListStatus: boolean;
  keyword: string;
  isSelectAll: boolean | 'mixed';
}

interface Emits {
  openWarnPopup: [file: PDF];
  openEncryptPopup: [file: PDF];
  selectFile: [file: PDF, isSelected: boolean];
  openMoveToFolder: [file: PDF];
  startDrag: [file: PDF, event: DragEvent];
}

defineOptions({ name: 'SignFile' });

const { file, type, keyword, isSelectAll } = defineProps<Props>();
const emit = defineEmits<Emits>();
const isShowMore = ref(false);
const isSelected = ref(false);
const router = useRouter();
const { addArchive, addTrash, batchReductionArchive, batchReductionTrash, setCurrentPDF } = usePdfStore();
const { toggleLoading } = useConfigStore();
const { isDragSourceItem, endDragMove } = useDragMove();

const localTime = computed(() => transformTimestamp(file.updateDate));

const thumbnail = computed(() => file.thumbnail ?? file.canvas?.at(0));

const isRestoring = computed(() => usePdfStore().isRestoring(file.PDFId));

function onDragStart(event: DragEvent) {
  emit('startDrag', file, event);
}

const more = computed(() => {
  const moreMap = {
    file: [
      { icon: 'download', feat: () => openEncryptPopup() },
      { icon: 'sign', feat: () => editFile() },
      { icon: 'folder_move', feat: () => openMoveToFolder() },
      { icon: 'archive', feat: () => moveToArchive() },
      { icon: 'trash', feat: () => moveToTrash() },
    ],
    archive: [
      { icon: 'reduction', feat: () => reductionArchive() },
      { icon: 'trash', feat: () => moveToTrash() },
    ],
    trash: [
      { icon: 'reduction', feat: () => reductionTrash() },
      { icon: 'trash', feat: () => openWarnPopup() },
    ],
  };

  return moreMap[type];
});

function openEncryptPopup() {
  toggleMore(false);
  emit('openEncryptPopup', file);
}

function openMoveToFolder() {
  toggleMore(false);
  emit('openMoveToFolder', file);
}

async function editFile() {
  toggleLoading({ isShow: true, title: 'upload_file', content: 'file_uploading' });

  try {
    const basedOn = file.updateDate;
    const [document] = await Promise.all([hasOriginalPDF(file) ? reopenSigned(file) : reopenLegacy(), sleep(300)]);

    await setCurrentPDF({ ...document, basedOn });
    router.push({ name: 'signature' });
  } finally {
    toggleLoading({ isShow: false });
  }
}

/** 保有原始檔的文件：既有 overlay 畫進編輯用底圖固定住，原始檔與 overlay 原樣帶著，新簽名之後追加成一層 */
async function reopenSigned(document: PDF & { data: File }): Promise<PDF> {
  const background = await createEditingBackground(document).catch(() => createDownloadFile(document));

  return { ...document, background: background ?? undefined, isUpdate: true };
}

/** 此變更前儲存的文件：沒有原始檔，以整頁 PNG 重建一份 PDF 當作原始檔 */
async function reopenLegacy(): Promise<PDF> {
  const content = await loadFile(await createDownloadFile(file));

  return { ...file, ...content, PDFId: file.PDFId, canvas: [], isUpdate: true };
}

function moveToArchive() {
  addArchive(file);
  emit('selectFile', file, false);
}

function moveToTrash() {
  addTrash(file, type);
  emit('selectFile', file, false);
}

function reductionArchive() {
  toggleMore(false);
  emit('selectFile', file, false);
  return batchReductionArchive(new Set([file]));
}

function reductionTrash() {
  toggleMore(false);
  emit('selectFile', file, false);
  return batchReductionTrash(new Set([file]));
}

function openWarnPopup() {
  toggleMore(false);
  emit('openWarnPopup', file);
}

function toggleMore(isOpen: boolean) {
  isShowMore.value = isOpen;
}

function splitName(name: string) {
  const start = name.toLowerCase().indexOf(keyword.toLowerCase());
  const end = start + keyword.length;
  const spiltName = [name.slice(0, start), name.slice(start, end), name.slice(end)];

  return spiltName.reduce((html, str, index) => {
    if (!str) return html;

    return `${html}<span class="${index === 1 ? 'text-primary' : ''}">${str}</span>`;
  }, '');
}

function selectFile() {
  isSelected.value = !isSelected.value;
  emit('selectFile', file, isSelected.value);
}

watch(
  () => isSelectAll,
  isSelect => {
    if (isSelect === 'mixed') return;

    isSelected.value = isSelect;
  },
);
</script>

<template>
  <li
    :class="[
      'sign-file flex flex-col',
      isListStatus ? 'lg:flex-row' : 'lg:h-fit lg:w-79 lg:shrink-0',
      {
        active: isSelected,
        dragging: isDragSourceItem(file.PDFId),
        'pointer-events-none opacity-50': isRestoring,
      },
    ]"
    :draggable="type === 'file'"
    @click="selectFile"
    @dragstart="onDragStart"
    @dragend="endDragMove"
  >
    <div :class="['transition-opacity lg:hidden', isShowMore ? 'z-10 opacity-100' : '-z-1 opacity-0']">
      <template v-if="isShowMore">
        <div
          class="mask"
          @click.stop="toggleMore(false)"
        ></div>

        <ul class="sign-file-more dark:bg-gray-80 bg-white">
          <li
            v-for="effect in more"
            :key="effect.icon"
          >
            <svg-icon
              :name="effect.icon"
              class="h-10 w-10"
              @click.stop="effect.feat"
            />
          </li>
        </ul>
      </template>
    </div>

    <svg-icon
      v-if="more.length"
      name="more"
      :class="`absolute top-1 right-2 h-10 w-10 ${isShowMore ? 'opacity-0' : 'opacity-100'} lg:hidden`"
      @click.stop="toggleMore(true)"
    />
    <svg-icon
      v-else
      name="reduction"
      class="absolute top-1 right-2 h-10 w-10 lg:hidden"
      @click.stop="reductionTrash"
    />

    <div :class="['flex h-37.5 w-1/3 items-center justify-center', { 'lg:hidden': isListStatus }]">
      <blob-image
        :blob="thumbnail"
        class="border-gray-20 w-full border-2"
        alt="file"
        draggable="false"
      />
    </div>

    <div
      :class="[
        'sign-file-content mt-4 flex-col text-center',
        { 'lg:mt-0 lg:w-full lg:flex-row lg:items-center lg:text-start': isListStatus },
      ]"
    >
      <div :class="{ 'lg:flex lg:flex-1 lg:flex-row-reverse lg:items-center lg:gap-1': isListStatus }">
        <p
          class="flex-1"
          v-html="splitName(file.name)"
        ></p>

        <p :class="['text-gray-40', { 'lg:text-surface-text lg:w-59': isListStatus }]">
          {{ localTime }}
        </p>

        <svg-list v-if="isListStatus" />
      </div>

      <ul :class="['hidden flex-row justify-center gap-1 lg:flex', { 'mt-4': !isListStatus }]">
        <li
          v-for="effect in more"
          :key="effect.icon"
        >
          <svg-icon
            :name="effect.icon"
            class="h-10 w-10"
            @click.stop="effect.feat"
          />
        </li>
      </ul>
    </div>
  </li>
</template>

<style lang="css" scoped>
.sign-file {
  position: relative;
  background-color: var(--color-card-bg);
  border: 2px solid var(--color-card-border);
  padding: 16px;
  border-radius: 20px;
  box-shadow:
    0px 2px 6px rgba(0, 0, 0, 0.12),
    0px 2px 10px rgba(0, 0, 0, 0.08),
    inset 0px -2px 4px rgba(215, 215, 215, 0.5);
  margin-bottom: 24px;
  transition: border-color 150ms cubic-bezier(0.4, 0, 0.2, 1);
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

@media (min-width: 1024px) {
  .sign-file:hover {
    background: var(--color-card-hover);
  }
}

.sign-file.active {
  border-color: var(--color-primary);
  background: var(--color-card-hover);
}

.sign-file.dragging {
  opacity: 0.4;
}

.sign-file-more {
  position: absolute;
  right: 8px;
  top: 8px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 20px 12px;
  border: 2px solid var(--color-primary);
  box-shadow: 0 1px 3px 0 var(--color-primary);
  border-radius: 20px;
}

.sign-file:hover .sign-file-content:deep(svg rect),
.sign-file:hover .sign-file-content:deep(svg path) {
  stroke: var(--color-primary);
}

.sign-file-content {
  display: flex;
  gap: 4px;
  transition: all 150ms cubic-bezier(0.4, 0, 0.2, 1);
}
</style>
