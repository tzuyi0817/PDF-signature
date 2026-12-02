import { defineStore } from 'pinia';
import { ref } from 'vue';

export const useSignatureStore = defineStore(
  'signature',
  () => {
    const signatureList = ref<string[]>([]);

    function addSignature(signature: string) {
      signatureList.value.unshift(signature);
    }

    function deleteSignature(signature: string) {
      signatureList.value = signatureList.value.filter(sign => sign !== signature);
    }

    return { signatureList, addSignature, deleteSignature };
  },
  {
    persist: {
      storage: localStorage,
      pick: ['signatureList'],
    },
  },
);
