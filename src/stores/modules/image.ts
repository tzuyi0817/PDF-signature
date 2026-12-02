import { defineStore } from 'pinia';
import { ref } from 'vue';

export const useImageStore = defineStore(
  'image',
  () => {
    const imageList = ref<string[]>([]);

    function addImage(image: string) {
      imageList.value.unshift(image);
    }

    function deleteImage(image: string) {
      imageList.value = imageList.value.filter(img => img !== image);
    }

    return { imageList, addImage, deleteImage };
  },
  {
    persist: {
      storage: localStorage,
      pick: ['imageList'],
    },
  },
);
