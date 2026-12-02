import { defineStore } from 'pinia';
import { ref } from 'vue';

export const useLiteralStore = defineStore(
  'literal',
  () => {
    const literalList = ref<string[]>([]);

    function addLiteral(text: string) {
      literalList.value.unshift(text);
    }

    function deleteLiteral(text: string) {
      literalList.value = literalList.value.filter(literal => literal !== text);
    }

    return { literalList, addLiteral, deleteLiteral };
  },
  {
    persist: {
      storage: localStorage,
      pick: ['literalList'],
    },
  },
);
