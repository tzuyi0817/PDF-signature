<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { computed, defineAsyncComponent, onBeforeMount, onBeforeUnmount, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';
import { showToast, SvgIcon, Version } from '@/components/common';
import { useWarnPopup } from '@/hooks/use-warn-popup';
import { useConfigStore, usePdfStore } from '@/stores';
import { toStoredDocument } from '@/utils/pdf-document';
import CompletePreview from './CompletePreview.vue';
import type { PDF } from '@/types/pdf';

type WarnType = 'archive' | 'trash';

const warnType = ref<WarnType>('archive');
const iShowEncryptPopup = ref(false);
const isSubmitting = ref(false);
const previewRoot = useTemplateRef('previewRoot');
const { currentPDF } = storeToRefs(usePdfStore());
const { t } = useI18n();
const { isShowWarnPopup, Popup, goPage, toggleWarnPopup } = useWarnPopup();
const SignEncryption = defineAsyncComponent(() => import('@/components/biz/sign-encryption/src/index.vue'));
let archived: PDF | undefined;
let isUnmounted = false;

const warnContent = computed(() => {
  const contentMap = {
    archive: 'prompt.sure_archive_file',
    trash: 'prompt.sure_delete_file',
  };
  return contentMap[warnType.value];
});

function openWarnPopup(type: WarnType) {
  warnType.value = type;
  toggleWarnPopup(true);
}

async function warnConfirm() {
  if (isSubmitting.value) return;

  const { addArchive, addTrash } = usePdfStore();
  const isArchive = warnType.value === 'archive';
  const file = archived ?? toStoredDocument(currentPDF.value);

  if (isArchive) archived = file;

  isSubmitting.value = true;

  const isMoved = await (isArchive ? addArchive(file) : addTrash(file)).finally(() => {
    isSubmitting.value = false;
    toggleWarnPopup(false);
  });

  if (!isMoved) {
    showToast({ message: t('prompt.file_moved_elsewhere'), type: 'error' });
    return;
  }

  showToast(t(isArchive ? 'prompt.file_archived_success' : 'prompt.file_delete_success'));

  if (isArchive || isUnmounted) return;

  goPage('home');
}

function toggleEncryptPopup(isShow: boolean) {
  iShowEncryptPopup.value = isShow;
}

onBeforeMount(() => useConfigStore().updateFilePassword(''));
onBeforeUnmount(() => {
  isUnmounted = true;
  usePdfStore().clearCurrentPDF();
});
</script>

<template>
  <div class="complete-content content">
    <h5 class="title w-full text-center">
      {{ $t('sign_completed') }}
    </h5>

    <ul class="toolbar lg:absolute lg:top-5 lg:right-10">
      <li>
        <svg-icon
          name="download"
          class="h-9 w-9"
          @click="toggleEncryptPopup(true)"
        />
      </li>
      <li>
        <svg-icon
          name="archive"
          class="h-9 w-9"
          @click="openWarnPopup('archive')"
        />
      </li>
      <li>
        <svg-icon
          name="trash"
          class="h-9 w-9"
          @click="openWarnPopup('trash')"
        />
      </li>
    </ul>

    <div
      ref="previewRoot"
      class="complete-content-file"
    >
      <complete-preview
        :file="currentPDF"
        :scroll-root="previewRoot"
      />
    </div>

    <button
      class="btn btn-primary lg:absolute lg:top-7 lg:left-10"
      :disabled="false"
      @click="goPage('home')"
    >
      <span class="text-4xl font-thin">←</span>{{ $t('return_home') }}
    </button>

    <version />

    <popup
      v-if="isShowWarnPopup"
      :title="$t('warn')"
    >
      <p class="text-center">
        {{ $t(warnContent) }}
      </p>
      <div class="flex justify-between lg:justify-evenly">
        <button
          class="btn btn-base"
          :disabled="isSubmitting"
          @click="toggleWarnPopup(false)"
        >
          {{ $t('not_yet') }}
        </button>

        <button
          class="btn btn-primary"
          :disabled="isSubmitting"
          :aria-busy="isSubmitting"
          @click="warnConfirm"
        >
          <span
            v-if="isSubmitting"
            class="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
            aria-hidden="true"
          ></span>

          {{ $t('confirm') }}
        </button>
      </div>
    </popup>

    <sign-encryption
      v-if="iShowEncryptPopup"
      :file="currentPDF"
      @close-encrypt-popup="toggleEncryptPopup(false)"
    />
  </div>
</template>

<style lang="css" scoped>
.complete-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  position: relative;
}

.complete-content-file {
  margin-bottom: 20px;
  background-color: var(--color-gray-30);
  border: 2px solid var(--color-gray-30);
  overflow: auto;
  width: calc(100% - 20px);
  height: calc(100% - 178px);
  max-width: 842px;
}

@media (min-width: 1024px) {
  .complete-content-file {
    margin-top: 24px;
    height: calc(100% - 110px);
  }
}
</style>
