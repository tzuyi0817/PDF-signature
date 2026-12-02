import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { PickPartial } from '@/types/common';
import type { Loading, Theme } from '@/types/config';

export const useConfigStore = defineStore(
  'config',
  () => {
    const loading = ref<Loading>({ isShow: false, title: '', content: '' });
    const filePassword = ref('');
    const theme = ref<Theme>('light');

    function toggleLoading({ isShow, title = '', content = '' }: PickPartial<Loading, 'title' | 'content'>) {
      loading.value = { isShow, title, content };
    }

    function updateFilePassword(password: string) {
      filePassword.value = password;
    }

    function setTheme(next: Theme) {
      theme.value = next;
    }

    return { loading, filePassword, theme, toggleLoading, updateFilePassword, setTheme };
  },
  {
    persist: {
      pick: ['theme'],
    },
  },
);
