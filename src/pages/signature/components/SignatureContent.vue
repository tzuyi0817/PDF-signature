<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { computed, defineAsyncComponent, onBeforeUnmount, ref, shallowRef, toRaw, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { showToast, StepBtn, Version } from '@/components/common';
import { DRAG_MOVE_STEP } from '@/constants/common';
import { useLoadCanvas, type CanvasItemInstance } from '@/hooks/use-load-canvas';
import { usePointerFabric } from '@/hooks/use-pointer-fabric';
import { useWarnPopup } from '@/hooks/use-warn-popup';
import { onAfterRouteLeave } from '@/router/events';
import { useConfigStore, usePdfStore } from '@/stores';
import { sleep } from '@/utils/common';
import { createThumbnail } from '@/utils/image';
import {
  collectOverlays,
  createEditingBackground,
  hasOriginalPDF,
  toSigningFile,
  toStoredDocument,
} from '@/utils/pdf-document';
import { createDownloadFile } from '@/utils/pdf-download';
import SignatureImage from './SignatureImage.vue';
import SignatureLiteral from './SignatureLiteral.vue';
import SignatureLoading from './SignatureLoading.vue';
import SignatureMergePopup from './SignatureMergePopup.vue';
import SignaturePage from './SignaturePage.vue';
import SignaturePanel from './SignaturePanel.vue';
import SignatureSign from './SignatureSign.vue';
import SignatureToolbar from './SignatureToolbar.vue';
import type { DragOffset } from '@/types/drag';
import type { SignatureTool } from '@/types/menu';
import type { PDF } from '@/types/pdf';

const SignatureCanvasItem = defineAsyncComponent(() => import('@component-hook/pdf-canvas/vue'));
const currentTool = ref<SignatureTool | ''>('');
const isShowNextWarnPopup = ref(false);
const isShowMergePopup = ref(false);
const fileContainerRef = useTemplateRef<HTMLDivElement>('fileContainer');
const fileZoom = ref(1);
const dragOffset = ref<DragOffset>({ x: 0, y: 0, width: 0, height: 0 });
const isActivatedFabric = ref(false);
const { currentPDF } = storeToRefs(usePdfStore());
const configStore = useConfigStore();
const { t } = useI18n();
const { isShowWarnPopup, Popup, goBack, goPage, toggleWarnPopup } = useWarnPopup();
const { handlePointerDown, handlePointerMove, handlePointerUp } = usePointerFabric(fileContainerRef);
const signatureCanvasItems = useTemplateRef<CanvasItemInstance[]>('signatureCanvasItems');
const {
  currentPage,
  loadedState,
  isCompleted,
  canvasRect,
  canvasScale,
  currentCanvasItem,
  handleCanvasLoaded,
  handleCanvasReload,
} = useLoadCanvas({ currentPDF, canvasItems: signatureCanvasItems, isObserveResize: true });
const signingFile = shallowRef(toSigningFile(currentPDF.value));
const isPreparingBackground = ref(false);
const attemptedBackgrounds = new WeakSet<PDF>();

const canvasWidth = computed(() => `${canvasRect.value.width * fileZoom.value * canvasScale.value}px`);
const canvasHeight = computed(() => `${canvasRect.value.height * fileZoom.value * canvasScale.value}px`);

let isGiveUpSignature = false;
let requestFrame: number | null = null;
let mergeGeneration = 0;
let isMergeCommitting = false;
let pendingMerge: { base: PDF; file: PDF } | null = null;
let isUnmounted = false;

/** 簽署前的文件基於清單中的哪一版：清單那份就是它上次存進去的版本時取它，否則取開啟時記下的那一版 */
function baseVersionOf(base: PDF, list: PDF[]) {
  const listed = list.find(({ PDFId }) => PDFId === base.PDFId);

  return listed?.updateDate === base.updateDate ? base.updateDate : base.basedOn;
}

function needsBackground(document: PDF): document is PDF & { data: File } {
  return hasOriginalPDF(document) && Boolean(document.overlays?.length) && !document.background;
}

function syncSigningFile(document: PDF) {
  if (isMergeCommitting || isPreparingBackground.value) return;

  if (needsBackground(document) && !attemptedBackgrounds.has(toRaw(document))) {
    prepareBackground(document);

    return;
  }

  signingFile.value = toSigningFile(document);
}

async function prepareBackground(document: PDF & { data: File }) {
  attemptedBackgrounds.add(toRaw(document));
  isPreparingBackground.value = true;

  try {
    const background = await createEditingBackground(document).catch(() => createDownloadFile(document));

    if (isUnmounted) return;

    const { setCurrentPDFBackground } = usePdfStore();

    await setCurrentPDFBackground(document, background ?? undefined).catch(() => undefined);
  } catch {
    if (!isUnmounted) {
      showToast({ message: t('prompt.existing_signatures_unavailable'), type: 'error' });
    }
  } finally {
    isPreparingBackground.value = false;

    if (!isUnmounted) syncSigningFile(currentPDF.value);
  }
}

async function mergeFile() {
  const generation = ++mergeGeneration;

  toggleNextWarnPopup(false);
  toggleMergePopup(true);
  await sleep();

  requestAnimationFrame(async () => {
    let isCommitted = false;

    try {
      const firstPageCanvas = signatureCanvasItems.value?.at(0)?.canvasRef;

      if (!signatureCanvasItems.value || !firstPageCanvas) return;

      const { setCurrentPDFSignResult, restoreCurrentPDF, addPDF, updatePDF } = usePdfStore();
      const [overlays, thumbnail] = await Promise.all([
        collectOverlays(signatureCanvasItems.value),
        createThumbnail(firstPageCanvas),
      ]);

      if (generation !== mergeGeneration) return;

      isCommitted = true;
      isMergeCommitting = true;

      if (!pendingMerge) {
        const base = currentPDF.value;

        await setCurrentPDFSignResult({ overlays, thumbnail });

        // 原始檔留在文件上，下載與預覽都從「原始檔 + overlay」產生
        pendingMerge = { base, file: toStoredDocument(currentPDF.value) };
      }

      const { base, file } = pendingMerge;
      const { PDFList, archiveList, trashList } = usePdfStore();
      const isUpdate =
        file.isUpdate || [PDFList, archiveList, trashList].some(list => list.some(({ PDFId }) => PDFId === file.PDFId));

      try {
        if (isUpdate) {
          await updatePDF(file, baseVersionOf(base, PDFList));
        } else {
          await addPDF(file);
        }
      } catch (error) {
        pendingMerge = null;

        if (!isUnmounted) {
          await restoreCurrentPDF(base);
        }

        throw error;
      }

      pendingMerge = null;
      showToast(t('prompt.file_created_success'));

      if (!isUnmounted) goPage('complete');
    } catch {
      if (generation === mergeGeneration) {
        showToast({ message: t('prompt.operation_timed_out'), type: 'error' });
      }
    } finally {
      if (isCommitted) isMergeCommitting = false;

      if (generation === mergeGeneration) {
        toggleMergePopup(false);
      }
    }
  });
}

function addFabric(value: string, type?: string) {
  const canvas = currentCanvasItem.value;

  if (!canvas) return;
  const action = type === 'text' ? canvas.addText : canvas.addImage;

  action(value);
}

function usePage(page: number) {
  currentCanvasItem.value?.clearActive();
  currentPage.value = page;
  scrollTo({ top: 0, left: 0 });
}

function scrollTo(options: ScrollToOptions) {
  if (!fileContainerRef.value) return;

  fileContainerRef.value.scrollTo(options);
}

function toggleNextWarnPopup(isOpen: boolean) {
  for (const { clearActive } of signatureCanvasItems.value ?? []) {
    clearActive();
  }
  isShowNextWarnPopup.value = isOpen;
}

function toggleMergePopup(isOpen: boolean) {
  isShowMergePopup.value = isOpen;
}

function giveUpSignature() {
  isGiveUpSignature = true;
  goBack();
}

function cancelMergeFile() {
  if (isMergeCommitting) return;

  mergeGeneration++;
  toggleMergePopup(false);
}

function handleDragOver(event: DragEvent) {
  if (!fileContainerRef.value) return;
  const { clientX, clientY } = event;
  const rect = fileContainerRef.value.getBoundingClientRect();
  const { x, y, height, width } = dragOffset.value;
  const top = clientY <= rect.top + y;
  const bottom = clientY >= rect.bottom - (height - y);
  const left = clientX <= rect.left + x;
  const right = clientX >= rect.right - (width - x);
  let offsetX = 0;
  let offsetY = 0;

  cancelScrollToPerFrame();

  if (left || right) {
    offsetX = left ? -DRAG_MOVE_STEP : DRAG_MOVE_STEP;
  }

  if (top || bottom) {
    offsetY = top ? -DRAG_MOVE_STEP : DRAG_MOVE_STEP;
  }

  if (!offsetX && !offsetY) return;

  requestFrame = requestAnimationFrame(() => {
    scrollToPerFrame(offsetX, offsetY);
  });
}

function scrollToPerFrame(offsetX: number, offsetY: number) {
  if (!fileContainerRef.value) return;
  const { scrollTop, scrollLeft, scrollHeight, scrollWidth, clientHeight, clientWidth } = fileContainerRef.value;
  const top = scrollTop + offsetY;
  const left = scrollLeft + offsetX;

  if (top < 0 || left < 0 || top + clientHeight > scrollHeight || left + clientWidth > scrollWidth) {
    cancelScrollToPerFrame();
    return;
  }

  requestFrame = requestAnimationFrame(() => {
    scrollTo({ top, left });
    scrollToPerFrame(offsetX, offsetY);
  });
}

function cancelScrollToPerFrame() {
  if (!requestFrame) return;

  cancelAnimationFrame(requestFrame);
  requestFrame = null;
}

function watermarkActiveFabric() {
  currentCanvasItem.value?.setActiveFabric({ opacity: 0.3 });
}

watch(currentPDF, syncSigningFile, { immediate: true, flush: 'sync' });

onBeforeUnmount(() => {
  isUnmounted = true;

  if (!isMergeCommitting) mergeGeneration++;
});

onAfterRouteLeave(() => {
  if (!isGiveUpSignature) return;

  usePdfStore().clearCurrentPDF();
});
</script>

<template>
  <div class="signature-content content flex flex-col">
    <h5
      class="title text-center"
      :class="{ 'animate-pulse': !isCompleted }"
    >
      {{ $t('sign_file') }}
      <span
        v-if="!isCompleted"
        class="text-gray-60 text-xs lg:text-sm"
        >({{ $t('file_uploading') }})</span
      >
    </h5>

    <div class="flex min-h-0 flex-1 flex-col lg:flex-row">
      <div
        :class="[
          'lg:border-primary lg:border-r-2 lg:px-6 lg:py-4',
          { 'pointer-events-none opacity-50': isPreparingBackground },
        ]"
      >
        <signature-toolbar v-model:current-tool="currentTool" />
        <signature-sign
          v-model:current-tool="currentTool"
          v-model:drag-offset="dragOffset"
          @use-signature="addFabric"
        />
        <signature-image
          v-model:current-tool="currentTool"
          v-model:drag-offset="dragOffset"
          @use-image="addFabric"
        />
        <signature-literal
          v-model:current-tool="currentTool"
          v-model:drag-offset="dragOffset"
          @use-literal="addFabric"
        />
        <signature-page
          v-model:current-tool="currentTool"
          @use-page="usePage"
        />
      </div>

      <div class="signature-content-file">
        <div
          ref="fileContainer"
          class="relative h-full w-full touch-pan-x touch-pan-y overflow-auto px-2 pt-3 pb-11 lg:px-8 lg:pt-6"
          @dragover.stop.prevent="handleDragOver"
          @dragleave.stop.prevent="cancelScrollToPerFrame"
        >
          <div
            v-if="!isPreparingBackground"
            :style="{ width: canvasWidth, height: canvasHeight }"
          >
            <template
              v-for="page in currentPDF.pages"
              :key="page"
            >
              <template v-if="loadedState[page - 1]">
                <signature-canvas-item
                  v-show="currentPage === page"
                  ref="signatureCanvasItems"
                  class="absolute origin-top-left"
                  :file="signingFile"
                  :file-zoom="fileZoom"
                  :file-scale="6.8"
                  :page="page"
                  :canvas-scale="canvasScale"
                  :password="currentPDF.password || configStore.filePassword"
                  is-drop
                  manual-reload
                  :close-svg-options="{ src: '' }"
                  :on-destroy="onAfterRouteLeave"
                  @loaded="handleCanvasLoaded(page)"
                  @reload="handleCanvasReload"
                  @pointer-down="handlePointerDown"
                  @pointer-move="handlePointerMove"
                  @pointer-up="handlePointerUp"
                  @selection-created="isActivatedFabric = true"
                  @selection-cleared="isActivatedFabric = false"
                />
              </template>
            </template>
          </div>

          <signature-loading
            v-if="!loadedState[currentPage]"
            class="absolute"
          />
        </div>

        <signature-panel
          v-model:file-zoom="fileZoom"
          :is-activated-fabric="isActivatedFabric"
          @copy-fabric="currentCanvasItem?.copyActiveFabric"
          @delete-fabric="currentCanvasItem?.deleteActiveFabric"
          @watermark-fabric="watermarkActiveFabric"
        />
      </div>
    </div>

    <step-btn
      class="pb-2.5"
      :is-prev-disabled="!isCompleted"
      :is-next-disabled="!isCompleted"
      @next-step="toggleNextWarnPopup(true)"
      @prev-step="toggleWarnPopup(true)"
    />

    <version />

    <popup
      v-if="isShowWarnPopup"
      :title="$t('warn')"
    >
      <p class="text-center">
        {{ $t('prompt.sure_discard_edited_content') }}
      </p>
      <div class="flex justify-between lg:justify-evenly">
        <button
          class="btn btn-base"
          @click="toggleWarnPopup(false)"
        >
          {{ $t('not_yet') }}
        </button>
        <button
          class="btn btn-primary"
          @click="giveUpSignature"
        >
          {{ $t('give_up') }}
        </button>
      </div>
    </popup>

    <popup
      v-if="isShowNextWarnPopup"
      :title="$t('create_file')"
    >
      <p class="text-center">
        {{ $t('prompt.sure_completed_sign') }}
      </p>
      <div class="flex justify-between lg:justify-evenly">
        <button
          class="btn btn-base"
          @click="toggleNextWarnPopup(false)"
        >
          {{ $t('wait') }}
        </button>
        <button
          class="btn btn-primary"
          @click="mergeFile"
        >
          {{ $t('confirm') }}
        </button>
      </div>
    </popup>

    <signature-merge-popup
      :is-show-merge-popup="isShowMergePopup"
      :cancel-merge-file="cancelMergeFile"
    />
  </div>
</template>

<style lang="css" scoped>
.signature-content-file {
  margin: 0 10px 28px;
  background-color: var(--color-gray-30);
  border: 2px solid var(--color-gray-30);
  width: calc(100% - 20px);
  min-height: 0;
  flex: 1 1 0%;
  position: relative;
}

@media (min-width: 1024px) {
  .signature-content-file {
    margin: 24px 5% 0;
    min-width: 0;
    height: calc(100% - 58px);
  }
}
</style>
